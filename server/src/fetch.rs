//! Fetches what a submission only links to (the newest release's .xdc, a direct link, screenshots), so that a reviewer
//! sees the files themselves before anything of it is public. The addresses come from whoever sends it, so only
//! public servers are asked, over https, and never more than a limit is read.

use crate::AppState;
use crate::login::net::is_public;
use anyhow::{Context, Result, bail};
use reqwest::{Response, Url};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::net::SocketAddr;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

pub struct Found {
    url: Url,
    /// The release's tag; empty for a direct link.
    pub version: String,
}

/// Only what is needed of the forge's answer, so that a long one doesn't fill the memory.
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    browser_download_url: String,
}

fn str_of<'a>(sub: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    sub.get(k).and_then(Value::as_str)
}

fn repo_url(forge: &str, repo: &str) -> Result<Url> {
    Ok(Url::parse(&match forge {
        "github.com" => format!("https://api.github.com/repos/{repo}/releases?per_page=20"),
        _ => format!("https://{forge}/api/v1/repos/{repo}/releases?limit=20"),
    })?)
}

/// The .xdc that `sub` means today, as `fetchXdc` in scripts/review/check.mjs finds it. The errors are for the sender.
pub async fn find(st: &AppState, sub: &Map<String, Value>) -> Result<Found, String> {
    if let Some(link) = str_of(sub, "xdc_url") {
        let url =
            Url::parse(link).map_err(|_| "The link to the .xdc is no address.".to_string())?;
        return Ok(Found {
            url,
            version: String::new(),
        });
    }
    let forge = str_of(sub, "forge").unwrap_or("github.com");
    let repo = str_of(sub, "repo").unwrap_or_default();
    if forge != "github.com"
        && !st
            .catalog
            .forgejo_servers()
            .await
            .iter()
            .any(|s| s == forge)
    {
        return Err(format!("This store doesn't take releases from {forge}."));
    }
    let asked = async {
        let mut res = get(st, repo_url(forge, repo)?, "application/json").await?;
        let body = read(&mut res, 4 * 1024 * 1024).await?;
        Ok::<Vec<Release>, anyhow::Error>(serde_json::from_slice(&body)?)
    };
    let releases = asked.await.map_err(|e| {
        tracing::info!("releases of a submission: {e:#}");
        format!("We couldn't read the releases of {forge}/{repo}. Is the repository public?")
    })?;
    pick(&releases, forge, str_of(sub, "asset")).ok_or_else(|| match str_of(sub, "asset") {
        Some(a) => format!("No release of {forge}/{repo} has a file {a}."),
        None => format!(
            "No release of {forge}/{repo} has exactly one .xdc file. If there are several, name the one you mean."
        ),
    })
}

/// The newest release with one .xdc (or with `asset`). Drafts don't count.
fn pick(releases: &[Release], forge: &str, asset: Option<&str>) -> Option<Found> {
    releases.iter().find_map(|r| {
        if r.draft {
            return None;
        }
        let named = |a: &&Asset| a.name.ends_with(".xdc") && asset.is_none_or(|x| x == a.name);
        let mut xdcs = r.assets.iter().filter(named);
        let (one, None) = (xdcs.next()?, xdcs.next()) else {
            return None;
        };
        // GitHub's own address of the file also works with a token; a Forgejo release may link to other servers
        let github = forge == "github.com";
        let url = if github {
            &one.url
        } else {
            &one.browser_download_url
        };
        let from = if github { "api.github.com" } else { forge };
        let url = Url::parse(url)
            .ok()
            .filter(|u| u.scheme() == "https" && u.host_str() == Some(from))?;
        Some(Found {
            url,
            version: r.tag_name.clone(),
        })
    })
}

/// Downloads into `file`. Returns the size.
pub async fn download(
    st: &AppState,
    url: &Url,
    file: &mut tokio::fs::File,
    most: usize,
) -> Result<usize> {
    let mut res = get(st, url.clone(), "application/octet-stream").await?;
    let mut size = 0;
    while let Some(part) = res.chunk().await.map_err(reqwest::Error::without_url)? {
        size += part.len();
        if size > most {
            bail!("more than {most} bytes");
        }
        file.write_all(&part).await?;
    }
    file.flush().await?;
    Ok(size)
}

impl Found {
    pub fn url(&self) -> &Url {
        &self.url
    }
}

pub async fn picture(st: &AppState, link: &str, most: usize) -> Result<Vec<u8>> {
    let mut res = get(st, Url::parse(link)?, "image/*").await?;
    read(&mut res, most).await
}

async fn read(res: &mut Response, most: usize) -> Result<Vec<u8>> {
    let mut body = vec![];
    while let Some(part) = res.chunk().await.map_err(reqwest::Error::without_url)? {
        if body.len() + part.len() > most {
            bail!("more than {most} bytes");
        }
        body.extend_from_slice(&part);
    }
    Ok(body)
}

/// A stand-in's address in tests: <mock>/<host>/<path>, with the APIs as in claims.rs.
fn in_test(mock: &str, url: &Url) -> Result<Url> {
    let host = url.host_str().unwrap_or_default();
    let host = if host == "api.github.com" {
        "github.com"
    } else {
        host
    };
    let path = url.path().trim_start_matches("/api/v1");
    Ok(Url::parse(&format!("{mock}/{host}{path}"))?)
}

/// Asks for it, and follows redirects, each only to a public server.
async fn get(st: &AppState, mut url: Url, accept: &str) -> Result<Response> {
    let mut token = None;
    if url.host_str() == Some("api.github.com") && st.cfg.claim_api.is_none() {
        token = st.forge.read_token().await;
    }
    for _ in 0..6 {
        if url.scheme() != "https" {
            bail!("only https");
        }
        let (client, to) = match &st.cfg.claim_api {
            Some(mock) => (client(None)?, in_test(mock, &url)?),
            None => (client(Some(public(&url).await?))?, url.clone()),
        };
        let quiet = reqwest::Error::without_url;
        let ask = |token: Option<&String>| {
            let req = client.get(to.clone()).header("accept", accept);
            match token {
                Some(t) => req.bearer_auth(t),
                None => req,
            }
        };
        // the token is for the first address only, and may not be allowed to read other accounts
        let token = token.take();
        let mut res = ask(token.as_ref()).send().await.map_err(quiet)?;
        if token.is_some() && matches!(res.status().as_u16(), 401 | 403 | 429) {
            res = ask(None).send().await.map_err(quiet)?;
        }
        if res.status().is_redirection() {
            let next = res.headers().get("location").and_then(|l| l.to_str().ok());
            url = url.join(next.context("a redirect to nowhere")?)?;
            continue;
        }
        if !res.status().is_success() {
            bail!("the server answered {}", res.status());
        }
        return Ok(res);
    }
    bail!("too many redirects")
}

/// The host's addresses, if all of them are public. The client uses exactly these, so the name can't lead elsewhere
/// a moment later.
async fn public(url: &Url) -> Result<(String, Vec<SocketAddr>)> {
    let host = url.host_str().context("no host")?.to_string();
    let port = url.port_or_known_default().unwrap_or(443);
    let all: Vec<_> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .context("can't find the server")?
        .collect();
    if all.is_empty() || all.iter().any(|a| !is_public(a.ip())) {
        bail!("not a public server");
    }
    Ok((host, all))
}

fn client(at: Option<(String, Vec<SocketAddr>)>) -> Result<reqwest::Client> {
    let mut c = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(90))
        .user_agent("xdcstore");
    if let Some((host, all)) = at {
        c = c.resolve_to_addrs(&host, &all);
    }
    Ok(c.build()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_the_release_the_checks_would_pick() {
        let file = |name: &str, host: &str| json!({ "name": name, "url": format!("https://api.github.com/{name}"), "browser_download_url": format!("https://{host}/{name}") });
        let all = json!([
            { "tag_name": "v4", "draft": true, "assets": [file("a.xdc", "git.example")] },
            { "tag_name": "v3", "assets": [file("a.xdc", "git.example"), file("b.xdc", "git.example")] },
            { "tag_name": "v2", "assets": [file("a.xdc", "elsewhere.example"), file("notes.txt", "git.example")] },
            { "tag_name": "v1", "assets": [file("a.xdc", "git.example")] },
        ]);
        let all: Vec<Release> = serde_json::from_value(all).unwrap();
        let tag = |forge: &str, asset: Option<&str>| pick(&all, forge, asset).map(|f| f.version);
        assert_eq!(tag("github.com", None).unwrap(), "v2");
        assert_eq!(tag("github.com", Some("b.xdc")).unwrap(), "v3");
        assert_eq!(tag("git.example", None).unwrap(), "v1");
        assert!(tag("git.example", Some("c.xdc")).is_none());
    }

    #[tokio::test]
    async fn only_public_servers_are_asked() {
        for bad in [
            "https://127.0.0.1/x",
            "https://10.0.0.7/x",
            "https://169.254.169.254/latest",
            "https://[::1]/x",
            "https://localhost/x",
        ] {
            assert!(public(&Url::parse(bad).unwrap()).await.is_err(), "{bad}");
        }
        assert!(
            public(&Url::parse("https://1.1.1.1/").unwrap())
                .await
                .is_ok()
        );
    }
}
