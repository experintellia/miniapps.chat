//! Fediverse login. People type their server; we find out what software it runs (NodeInfo) and use
//! - OAuth for Mastodon-compatible servers, registering an app on that server the first time (cached
//!   per server in `fedi_apps`). The access token is used once to read the account, then revoked.
//! - MiAuth for Misskey and its forks. Whoever starts a MiAuth login can finish it, even when somebody else
//!   confirmed it, and nothing in the protocol lets us notice. So it never opens the staff tools.
//!
//! Every server gets a callback address of its own (…/callback/<server>), and a login only finishes on the one
//! of the server it was started with. Without that, a hostile server could forward people to the consent page
//! of their real server and then receive the code that server issued ("OAuth mix-up").
//!
//! Only the account's name, handle, creation date and post count are kept (for spam handling later).

use super::net::{self, Instance};
use super::{Browser, Flow, Q, Return, S, fail, finish, parse_return, take_pending};
use crate::db::Profile;
use crate::limits::ClientIp;
use anyhow::{Context, Result, bail};
use axum::extract::{Path, Query};
use axum::http::HeaderMap;
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Value, json};

/// Apps registered on a server are registered again after this many seconds (30 days), so a server
/// that forgot ours (reset, moved, admin cleanup) works again without anyone editing the database.
const APP_MAX_AGE: i64 = 30 * 86_400;

/// The server doesn't know the app we registered there (`invalid_client`).
#[derive(Debug)]
struct UnknownApp;
impl std::fmt::Display for UnknownApp {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("the server forgot this store. Please try again.")
    }
}
impl std::error::Error for UnknownApp {}

/// Misskey and the forks that kept its API (and MiAuth).
const MISSKEY: &[&str] = &[
    "misskey",
    "sharkey",
    "firefish",
    "iceshrimp",
    "cherrypick",
    "foundkey",
    "catodon",
    "calckey",
    "meisskey",
];

#[derive(Debug, PartialEq, Eq)]
pub enum Kind {
    Mastodon,
    Pixelfed,
    Misskey,
}

pub fn kind_of(software: &str) -> Kind {
    let s = software.to_ascii_lowercase();
    if MISSKEY.contains(&s.as_str()) {
        Kind::Misskey
    } else if s == "pixelfed" {
        Kind::Pixelfed
    } else {
        Kind::Mastodon
    }
}

/// NodeInfo's software name, or "" if the server doesn't say (then we try the Mastodon API).
async fn software(c: &reqwest::Client, base: &str) -> String {
    let get = async {
        let wk = net::json(c.get(format!("{base}/.well-known/nodeinfo")).send().await?).await?;
        let href = wk["links"]
            .as_array()
            .and_then(|l| l.iter().rev().find_map(|x| x["href"].as_str()))
            .context("no nodeinfo link")?
            .to_string();
        // only follow a link to the same server: same scheme, host and port
        let u = reqwest::Url::parse(&href)?;
        if u.origin() != reqwest::Url::parse(base)?.origin() {
            bail!("nodeinfo on another server");
        }
        let ni = net::json(c.get(u).send().await?).await?;
        Ok::<_, anyhow::Error>(ni["software"]["name"].as_str().unwrap_or("").to_string())
    };
    get.await.unwrap_or_default()
}

/// GET /auth/fediverse?instance=…: send the browser to the person's server to confirm.
pub async fn start(st: S, ip: ClientIp, headers: HeaderMap, q: Q) -> Response {
    let client = ip.0;
    let ret = parse_return(&st, &q);
    if let Some(r) = super::not_started_here(&ret, &headers, &q) {
        return r;
    }
    if let Return::Code(id) = &ret
        && !super::handoff::Handoffs(&st.db).waits(id).unwrap_or(false)
    {
        return fail(&ret, "This sign-in has expired.");
    }
    if !st.cfg.fediverse {
        return fail(&ret, "Fediverse login is turned off on this server.");
    }
    if !super::allowed(&st, ip) {
        return super::too_many();
    }
    let insecure = st.cfg.insecure_fediverse;
    let inst = match Instance::parse(q.instance.as_deref().unwrap_or(""), insecure) {
        Ok(i) => i,
        Err(e) => return fail(&ret, &e.to_string()),
    };
    let browser = Browser::of(&headers);
    match start_flow(&st, &inst, ret.clone(), &browser, client).await {
        Ok(url) => browser.redirect(&st, &url),
        Err(e) => fail(
            &ret,
            &format!("Couldn't sign in with {}: {}", inst.0, friendly(&e)),
        ),
    }
}

async fn start_flow(
    st: &crate::AppState,
    inst: &Instance,
    ret: Return,
    browser: &Browser,
    ip: Option<std::net::IpAddr>,
) -> Result<String> {
    let (c, base) = net::client_for(inst, st.cfg.insecure_fediverse).await?;
    let kind = kind_of(&software(&c, &base).await);
    let callback = format!("{}/auth/fediverse/callback/{}", st.cfg.base_url(), inst.0);
    if kind == Kind::Misskey {
        let session = st.logins.put(
            Flow::Misskey {
                instance: inst.clone(),
            },
            ret,
            browser,
        );
        return Ok(format!(
            "{base}/miauth/{session}?name={}&callback={}&permission=read:account",
            super::urlencode(&st.cfg.store_name),
            super::urlencode(&callback)
        ));
    }
    // Pixelfed only knows the coarse scopes
    let scope = if kind == Kind::Pixelfed {
        "read"
    } else {
        "read:accounts"
    };
    let (client_id, client_secret) = match st.db.fedi_app(
        &inst.0,
        &callback,
        &st.cfg.store_name,
        APP_MAX_AGE,
    )? {
        Some(app) => app,
        None => {
            let (by_ip, by_domain) = (&st.limits.fedi_apps, &st.limits.fedi_app_domains);
            let domain = inst.domain();
            if !by_ip.allowed(ip.as_ref()) || !by_domain.allowed(Some(&domain)) {
                bail!("too many new servers at once, try again later");
            }
            by_ip.record(ip);
            by_domain.record(Some(domain));
            let res = c
                .post(format!("{base}/api/v1/apps"))
                .json(&json!({ "client_name": st.cfg.store_name, "redirect_uris": callback, "scopes": scope, "website": st.cfg.base_url() }))
                .send()
                .await?;
            if !res.status().is_success() {
                bail!(
                    "the server didn't accept the app registration ({})",
                    res.status()
                );
            }
            let v = net::json(res).await?;
            let id = v["client_id"].as_str().context("no client_id")?.to_string();
            let secret = v["client_secret"]
                .as_str()
                .context("no client_secret")?
                .to_string();
            st.db
                .save_fedi_app(&inst.0, &callback, &st.cfg.store_name, &id, &secret)?;
            (id, secret)
        }
    };
    let state = st.logins.put(
        Flow::Mastodon {
            instance: inst.clone(),
            client_id: client_id.clone(),
            client_secret,
            redirect_uri: callback.clone(),
            scope,
        },
        ret,
        browser,
    );
    Ok(format!(
        "{base}/oauth/authorize?response_type=code&client_id={}&redirect_uri={}&scope={}&state={state}",
        super::urlencode(&client_id),
        super::urlencode(&callback),
        super::urlencode(scope)
    ))
}

#[derive(Deserialize)]
pub struct Callback {
    state: Option<String>,
    code: Option<String>,
    /// MiAuth appends the session id we chose.
    session: Option<String>,
    error: Option<String>,
}

/// GET /auth/fediverse/callback/{server}: that server sent the browser back.
pub async fn callback(
    st: S,
    headers: HeaderMap,
    Path(from): Path<String>,
    Query(cb): Query<Callback>,
) -> Response {
    let key = cb.state.as_deref().or(cb.session.as_deref()).unwrap_or("");
    let p = match take_pending(&st, key, &headers) {
        Ok(p) => p,
        Err(res) => return res,
    };
    // before anything is sent anywhere: a code from one server must never reach another
    let (instance, bound) = match &p.flow {
        Flow::Mastodon { instance, .. } => (instance, true),
        Flow::Misskey { instance } => (instance, false),
        Flow::DeltaChat => return fail(&p.ret, "Wrong sign-in."),
    };
    if instance.0 != from {
        tracing::warn!("login mix-up: the answer came from another server");
        return fail(
            &p.ret,
            "The answer came from another server than the one you signed in with. If somebody sent you a sign-in link, don't use it; start again here.",
        );
    }
    if cb.error.is_some() {
        return fail(&p.ret, "Sign-in was cancelled.");
    }
    let insecure = st.cfg.insecure_fediverse;
    let got = match &p.flow {
        Flow::Mastodon {
            instance,
            client_id,
            client_secret,
            redirect_uri,
            scope,
        } => {
            let Some(code) = cb.code.as_deref() else {
                return fail(&p.ret, "The server sent no code.");
            };
            mastodon_account(
                instance,
                insecure,
                client_id,
                client_secret,
                redirect_uri,
                scope,
                code,
            )
            .await
        }
        Flow::Misskey { instance } => misskey_account(instance, insecure, key).await,
        Flow::DeltaChat => return fail(&p.ret, "Wrong sign-in."),
    };
    match got {
        Ok(a) => {
            let identity = format!("fedi:@{}@{}", a.username, a.instance);
            finish(
                &st,
                &Profile {
                    identity: &identity,
                    name: if a.name.trim().is_empty() {
                        &a.username
                    } else {
                        a.name.trim()
                    },
                    instance: &a.instance,
                    account_created_at: a.created_at,
                    post_count: a.posts,
                },
                &p.ret,
                bound,
                &headers,
            )
        }
        Err(e) => {
            if let (Some(UnknownApp), Flow::Mastodon { client_id, .. }) =
                (e.downcast_ref::<UnknownApp>(), &p.flow)
            {
                let _ = st.db.forget_fedi_app(&instance.0, client_id);
            }
            fail(
                &p.ret,
                &format!("Couldn't read your account: {}", friendly(&e)),
            )
        }
    }
}

/// Errors as people should read them: no URLs or library wording.
fn friendly(e: &anyhow::Error) -> String {
    match e.downcast_ref::<reqwest::Error>() {
        Some(r) if r.is_timeout() => "the server took too long to answer.".into(),
        Some(r) if r.is_status() => format!(
            "the server said {}.",
            r.status().map(|s| s.as_u16()).unwrap_or(0)
        ),
        Some(_) => "the server didn't answer.".into(),
        None => e.to_string(),
    }
}

pub struct Account {
    pub username: String,
    pub name: String,
    pub instance: String,
    pub created_at: Option<i64>,
    pub posts: Option<i64>,
}

fn ts(v: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(v.as_str()?)
        .ok()
        .map(|d| d.timestamp())
}

fn username(v: &Value) -> Result<String> {
    let u = v.as_str().context("no username")?;
    // what Mastodon, Misskey and friends allow: ASCII letters, digits and _ . -
    if u.is_empty()
        || u.len() > 100
        || !u
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    {
        bail!("unexpected username");
    }
    Ok(u.to_string())
}

fn clip(s: &str, n: usize) -> String {
    s.chars()
        .filter(|c| crate::shown_char(*c))
        .take(n)
        .collect()
}

#[allow(clippy::too_many_arguments)]
async fn mastodon_account(
    inst: &Instance,
    insecure: bool,
    client_id: &str,
    client_secret: &str,
    redirect_uri: &str,
    scope: &str,
    code: &str,
) -> Result<Account> {
    let (c, base) = net::client_for(inst, insecure).await?;
    let res = c
        .post(format!("{base}/oauth/token"))
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("redirect_uri", redirect_uri),
            ("scope", scope),
        ])
        .send()
        .await?;
    if res.status() == reqwest::StatusCode::UNAUTHORIZED {
        let v = net::json(res).await.unwrap_or_default();
        if v["error"].as_str() == Some("invalid_client") {
            return Err(UnknownApp.into());
        }
        bail!("the server said 401.");
    }
    let tok = net::json(res.error_for_status()?).await?;
    let token = tok["access_token"].as_str().context("no access token")?;
    let me = net::json(
        c.get(format!("{base}/api/v1/accounts/verify_credentials"))
            .bearer_auth(token)
            .send()
            .await?
            .error_for_status()?,
    )
    .await?;
    // identity only: we don't keep the token, so give it back
    let _ = c
        .post(format!("{base}/oauth/revoke"))
        .form(&[
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("token", token),
        ])
        .send()
        .await;
    Ok(Account {
        username: username(&me["username"])?,
        name: clip(me["display_name"].as_str().unwrap_or(""), 80),
        instance: inst.0.clone(),
        created_at: ts(&me["created_at"]),
        posts: me["statuses_count"].as_i64(),
    })
}

async fn misskey_account(inst: &Instance, insecure: bool, session: &str) -> Result<Account> {
    let (c, base) = net::client_for(inst, insecure).await?;
    let v = net::json(
        c.post(format!("{base}/api/miauth/{session}/check"))
            .json(&json!({}))
            .send()
            .await?
            .error_for_status()?,
    )
    .await?;
    if v["ok"] != json!(true) {
        bail!("the server didn't confirm the sign-in");
    }
    let u = &v["user"];
    Ok(Account {
        username: username(&u["username"])?,
        name: clip(u["name"].as_str().unwrap_or(""), 80),
        instance: inst.0.clone(),
        created_at: ts(&u["createdAt"]),
        posts: u["notesCount"].as_i64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn software_kinds() {
        assert_eq!(kind_of("mastodon"), Kind::Mastodon);
        assert_eq!(kind_of("gotosocial"), Kind::Mastodon);
        assert_eq!(kind_of("akkoma"), Kind::Mastodon);
        assert_eq!(kind_of(""), Kind::Mastodon);
        assert_eq!(kind_of("Sharkey"), Kind::Misskey);
        assert_eq!(kind_of("pixelfed"), Kind::Pixelfed);
    }

    #[test]
    fn usernames_are_checked() {
        assert!(username(&json!("ann")).is_ok());
        assert!(username(&json!("Ann_B.c-1")).is_ok());
        assert_eq!(clip("x\u{202E}y\u{2066}z", 10), "xyz");
        for bad in [
            json!("a@b"),
            json!(""),
            json!("a b"),
            json!(null),
            json!("../x"),
            json!("a\u{202E}b"),
            json!("аnn"),
            json!("a<i>"),
        ] {
            assert!(username(&bad).is_err(), "{bad}");
        }
        assert_eq!(ts(&json!("2016-03-16T00:00:00.000Z")), Some(1458086400));
    }
}
