//! Configuration, all from environment variables so the same binary runs anywhere (a VPS, a container).
//! Nothing here assumes a domain: the public URL is whatever XDCSTORE_PUBLIC_URL says.

use crate::db::Role;
use crate::forge::{Forge, forgejo, github, local};
use anyhow::{Context, Result, bail};
use std::path::PathBuf;
use std::sync::Arc;

pub struct Config {
    /// What the store is called, on this service's pages and on the permission screen of Fediverse servers:
    /// XDCSTORE_NAME, by default the host of the first store origin (see `store_name`).
    pub store_name: String,
    /// Address to listen on, e.g. 127.0.0.1:8080 behind a reverse proxy with TLS.
    pub listen: String,
    /// Public base URL of this service, e.g. https://review.store.example. Optional; when it is https,
    /// cookies are marked Secure.
    pub public_url: Option<String>,
    /// Where links that people send around begin (shared lists), when that is a host of its own for this service, e.g.
    /// `https://my.store.example`. Only those pages are served there, apart from the team's pages and their sign-in.
    pub links_url: Option<String>,
    /// SQLite database and cached review bundles live here.
    pub data_dir: PathBuf,
    /// Delta Chat login through a deltachat-loginbot instance (an OAuth2 provider). Unset = off.
    pub deltachat: Option<DeltaChatLogin>,
    /// Fediverse login (Mastodon-compatible servers and Misskey forks). On unless XDCSTORE_FEDIVERSE=0.
    pub fediverse: bool,
    /// Login identities that get the reviewer or moderator role when they sign in, e.g.
    /// `dc:1234ABCD…` or `fedi:@simon@fediverse.example`. Roles can also be given in the moderation UI.
    pub reviewers: Vec<String>,
    pub moderators: Vec<String>,
    /// Origins of the store pages a login may return to with a store token, e.g. https://apps.slothful.chat.
    /// The store is static and usually on another origin than this service.
    pub store_origins: Vec<String>,
    /// Where the static JSON (rating averages, approved reviews) is written; see export.rs.
    pub export_dir: PathBuf,
    pub export_secs: u64,
    /// Live connections at the same time, 0 for none (see live.rs).
    pub live_max: usize,
    /// Accounts nobody signed in to for this many days are deleted with everything they made
    /// (XDCSTORE_DELETE_UNUSED_DAYS, default 730, about 24 months; 0 keeps them).
    pub delete_unused_days: u64,
    pub export_hook: Option<String>,
    /// The store's apps.json (URL or file), so only real apps can be rated and counted; see catalog.rs.
    /// Default: `<first store origin>/apps.json`. With neither, downloads aren't counted.
    pub apps_source: Option<String>,
    /// Tests only: let Fediverse login talk plain http to loopback addresses (mock servers).
    pub insecure_fediverse: bool,
    /// Tests only, with the above: where claims.rs finds a stand-in for the GitHub and Forgejo APIs.
    pub claim_api: Option<String>,
    /// Serve the Monaco editor from this local directory (the package's min/vs folder) instead of the
    /// jsDelivr CDN, for instances that don't want a third-party CDN.
    pub monaco_dir: Option<PathBuf>,
    /// XDCSTORE_SUBMIT: who may send apps and changes on the developer pages; the service opens the pull request
    /// for them. Nobody by default.
    pub submit: Submit,
    /// XDCSTORE_SANDBOX_DOMAIN, e.g. sandbox.example.net: the emulator then runs each chat member on its
    /// own subdomain of it (a wildcard DNS record and certificate), so apps get real storage that survives
    /// a reload. Unset = every member runs in an opaque origin on this service's own host, with storage
    /// kept in memory. Use a separate domain, never a subdomain of this service's or the store's domain
    /// (see docs/SERVER.md).
    pub sandbox_domain: Option<SandboxDomain>,
    /// Reviewers and moderators need a passkey for the team pages (passkeys.rs). XDCSTORE_STAFF_PASSKEYS=0 turns
    /// that off; then a full sign-in on this service's own /login is enough.
    pub staff_passkeys: bool,
}

/// Where the emulator's member origins live. `https://` is assumed; `http://` (and a port) only for tests.
#[derive(Clone, Debug, PartialEq)]
pub struct SandboxDomain {
    pub scheme: String,
    pub host: String,
    pub port: Option<u16>,
}

impl SandboxDomain {
    pub fn parse(v: &str) -> Result<Self> {
        let v = v.trim().trim_end_matches('/').to_ascii_lowercase();
        let (scheme, rest) = match v.split_once("://") {
            Some((s @ ("https" | "http"), r)) => (s.to_string(), r.to_string()),
            Some(_) => bail!("XDCSTORE_SANDBOX_DOMAIN: only https:// or http://"),
            None => ("https".to_string(), v.clone()),
        };
        let (host, port) = match rest.rsplit_once(':') {
            Some((h, p)) => (
                h.to_string(),
                Some(p.parse().context("XDCSTORE_SANDBOX_DOMAIN: bad port")?),
            ),
            None => (rest, None),
        };
        let label_ok = |l: &str| {
            !l.is_empty()
                && l.len() <= 63
                && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && !l.starts_with('-')
                && !l.ends_with('-')
        };
        if !host.contains('.') || !host.split('.').all(label_ok) {
            bail!(
                "XDCSTORE_SANDBOX_DOMAIN: {host:?} is not a domain name like sandbox.example.net"
            );
        }
        Ok(Self { scheme, host, port })
    }

    fn port_suffix(&self) -> String {
        self.port.map(|p| format!(":{p}")).unwrap_or_default()
    }

    /// `https://*.sandbox.example.net`, for the review page's frame-src.
    pub fn csp_source(&self) -> String {
        format!("{}://*.{}{}", self.scheme, self.host, self.port_suffix())
    }

    /// `https://{label}.sandbox.example.net`, filled in by the review page for each member.
    pub fn origin_template(&self) -> String {
        format!(
            "{}://{{label}}.{}{}",
            self.scheme,
            self.host,
            self.port_suffix()
        )
    }

    /// The sandbox domain is only safe apart from the service: refuse to start without XDCSTORE_PUBLIC_URL
    /// (the frames couldn't be limited to the review page) or when one host contains the other.
    pub fn check_against(&self, public_url: Option<&str>) -> Result<()> {
        let Some(url) = public_url else {
            bail!(
                "XDCSTORE_SANDBOX_DOMAIN needs XDCSTORE_PUBLIC_URL, so the emulator's frames only talk to the review page"
            );
        };
        let host = url
            .split_once("://")
            .map_or(url, |(_, r)| r)
            .split(['/', ':'])
            .next()
            .unwrap_or_default()
            .trim_end_matches('.')
            .to_ascii_lowercase();
        let inside = |a: &str, b: &str| a == b || a.ends_with(&format!(".{b}"));
        if inside(&host, &self.host) || inside(&self.host, &host) {
            bail!(
                "XDCSTORE_SANDBOX_DOMAIN ({}) must be a separate domain from the service ({host}); see docs/SERVER.md",
                self.host
            );
        }
        Ok(())
    }

    /// Whether a Host header names one of the member subdomains (or the sandbox domain itself).
    pub fn owns(&self, host_header: &str) -> bool {
        let host = host_header.trim().to_ascii_lowercase();
        let host = match host.rsplit_once(':') {
            Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) => h.to_string(),
            _ => host,
        };
        let host = host.trim_end_matches('.'); // "a.example.net." is the same host
        host == self.host || host.ends_with(&format!(".{}", self.host))
    }
}

pub struct DeltaChatLogin {
    /// Base URL of the loginbot, e.g. https://login.example.org (it serves /authorize and /token).
    pub url: String,
    pub client_id: String,
    pub client_secret: String,
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

fn list(name: &str) -> Vec<String> {
    var(name)
        .unwrap_or_default()
        .split(',')
        .map(|o| o.trim().to_string())
        .filter(|o| !o.is_empty())
        .collect()
}

/// XDCSTORE_REVIEWERS / _MODERATORS, each entry in the form logins produce. Entries that can't be an
/// identity are left out with a warning, so a typo doesn't pass silently.
fn identities(name: &str) -> Vec<String> {
    list(name)
        .into_iter()
        .filter_map(|e| {
            let n = normalize_identity(&e);
            if n.is_none() {
                tracing::warn!(
                    "{name}: {e:?} is not an identity; use dc:<key fingerprint> or fedi:@name@server"
                );
            }
            n
        })
        .collect()
}

/// One spelling per identity: `dc:` plus the fingerprint in capitals without spaces (as the bot's log
/// or Delta Chat shows it, in any case), `fedi:@name@server` in lower case (both are case-insensitive
/// on the servers). None for anything else.
pub fn normalize_identity(s: &str) -> Option<String> {
    let s = s.trim();
    if let Some(f) = s.strip_prefix("dc:") {
        let f: String = f
            .chars()
            .filter(|c| !c.is_whitespace() && *c != ':')
            .collect::<String>()
            .to_ascii_uppercase();
        let ok = (f.len() == 40 || f.len() == 64) && f.bytes().all(|b| b.is_ascii_hexdigit());
        return ok.then(|| format!("dc:{f}"));
    }
    let rest = s.strip_prefix("fedi:")?;
    let rest = rest.strip_prefix('@').unwrap_or(rest).to_ascii_lowercase();
    let (user, server) = rest.split_once('@')?;
    let user_ok = !user.is_empty()
        && user
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'));
    let server_ok = !server.is_empty()
        && server
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':'));
    (user_ok && server_ok).then(|| format!("fedi:@{user}@{server}"))
}

fn origins(name: &str) -> Vec<String> {
    list(name)
        .into_iter()
        .map(|o| o.trim_end_matches('/').to_string())
        .collect()
}

/// The configured name on one line, else the store's domain, else the neutral name the site has too
/// (scripts/set_store_name.py).
fn store_name(name: Option<String>, origins: &[String]) -> String {
    let name = name.unwrap_or_default();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if !name.is_empty() {
        return name;
    }
    origins
        .first()
        .and_then(|o| reqwest::Url::parse(o).ok())
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| "xdc store".into())
}

/// Who may send apps from the developer pages.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Submit {
    Nobody,
    /// To try it before it opens.
    Reviewers,
    Everyone,
}

impl Submit {
    fn parse(v: Option<&str>) -> Self {
        match v.map(str::trim) {
            Some("1") => Self::Everyone,
            Some("reviewers") => Self::Reviewers,
            None | Some("" | "0") => Self::Nobody,
            Some(other) => {
                tracing::warn!(
                    "XDCSTORE_SUBMIT={other} is unknown, so nobody can send apps (use 1 or reviewers)"
                );
                Self::Nobody
            }
        }
    }

    pub fn allows(self, role: Role) -> bool {
        match self {
            Self::Nobody => false,
            Self::Reviewers => role == Role::Reviewer,
            Self::Everyone => true,
        }
    }
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let data_dir: PathBuf = var("XDCSTORE_DATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| "data".into());
        let cfg = Self {
            store_name: store_name(var("XDCSTORE_NAME"), &origins("XDCSTORE_STORE_ORIGINS")),
            export_dir: var("XDCSTORE_EXPORT_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| data_dir.join("public")),
            export_secs: var("XDCSTORE_EXPORT_SECS")
                .and_then(|v| v.parse().ok())
                .unwrap_or(300),
            live_max: var("XDCSTORE_LIVE_MAX")
                .and_then(|v| v.parse().ok())
                .unwrap_or(300),
            delete_unused_days: var("XDCSTORE_DELETE_UNUSED_DAYS")
                .and_then(|v| v.parse().ok())
                .unwrap_or(730),
            export_hook: var("XDCSTORE_EXPORT_HOOK"),
            listen: var("XDCSTORE_LISTEN").unwrap_or_else(|| "127.0.0.1:8080".into()),
            public_url: var("XDCSTORE_PUBLIC_URL").map(|u| u.trim_end_matches('/').to_string()),
            links_url: links_url(var("XDCSTORE_LINKS_URL"), var("XDCSTORE_PUBLIC_URL"))?,
            data_dir,
            deltachat: match (
                var("XDCSTORE_DELTACHAT_URL"),
                var("XDCSTORE_DELTACHAT_CLIENT_ID"),
                var("XDCSTORE_DELTACHAT_CLIENT_SECRET"),
            ) {
                (Some(url), Some(client_id), Some(client_secret)) => Some(DeltaChatLogin {
                    url: url.trim_end_matches('/').to_string(),
                    client_id,
                    client_secret,
                }),
                (None, None, None) => None,
                _ => bail!(
                    "Delta Chat login needs all of XDCSTORE_DELTACHAT_URL, _CLIENT_ID and _CLIENT_SECRET"
                ),
            },
            fediverse: var("XDCSTORE_FEDIVERSE").is_none_or(|v| v != "0"),
            reviewers: identities("XDCSTORE_REVIEWERS"),
            moderators: identities("XDCSTORE_MODERATORS"),
            apps_source: var("XDCSTORE_APPS").or_else(|| {
                origins("XDCSTORE_STORE_ORIGINS")
                    .first()
                    .map(|o| format!("{o}/apps.json"))
            }),
            store_origins: origins("XDCSTORE_STORE_ORIGINS"),
            insecure_fediverse: var("XDCSTORE_INSECURE_FEDIVERSE").is_some_and(|v| v == "1"),
            claim_api: var("XDCSTORE_TEST_CLAIM_API")
                .filter(|_| var("XDCSTORE_INSECURE_FEDIVERSE").is_some_and(|v| v == "1")),
            monaco_dir: var("XDCSTORE_MONACO_DIR").map(PathBuf::from),
            submit: Submit::parse(var("XDCSTORE_SUBMIT").as_deref()),
            staff_passkeys: var("XDCSTORE_STAFF_PASSKEYS").is_none_or(|v| v.trim() != "0"),
            sandbox_domain: var("XDCSTORE_SANDBOX_DOMAIN")
                .map(|v| SandboxDomain::parse(&v))
                .transpose()?,
        };
        if let Some(d) = &cfg.sandbox_domain {
            d.check_against(cfg.public_url.as_deref())?;
        }
        Ok(cfg)
    }

    /// The public URL, or a guess from the listen address for local runs. Login callbacks go here.
    pub fn base_url(&self) -> String {
        self.public_url
            .clone()
            .unwrap_or_else(|| format!("http://{}", self.listen))
    }

    /// Where the store is, without a last slash. Origins say nothing about a store in a subfolder, but the address of its
    /// app list does.
    pub fn store_base(&self) -> Option<String> {
        let apps = self.apps_source.as_deref().and_then(|a| {
            let origin = reqwest::Url::parse(a).ok()?.origin().ascii_serialization();
            let (folder, _) = a.split(['?', '#']).next()?.rsplit_once('/')?;
            self.store_origins
                .contains(&origin)
                .then(|| folder.to_string())
        });
        apps.or_else(|| self.store_origins.first().cloned())
    }

    /// What links that people send around begin with.
    pub fn links_base(&self) -> String {
        self.links_url.clone().unwrap_or_else(|| self.base_url())
    }

    /// Whether the store's page may call us from `origin`. The host for links shows the store too, at personal store addresses.
    pub fn is_store_origin(&self, origin: &str) -> bool {
        self.store_origins.iter().any(|o| o == origin) || self.links_url.as_deref() == Some(origin)
    }

    /// Whether a sign-in may return to `url`, with a token after its #. On the host for links only the store's page may get
    /// one: a shared list has texts by somebody else, who could ask for the address with the token in it.
    pub fn may_return_to(&self, url: &reqwest::Url) -> bool {
        let origin = url.origin().ascii_serialization();
        if self.store_origins.contains(&origin) {
            return true;
        }
        let key = url.path().strip_prefix("/my/").unwrap_or_default();
        let key = key.strip_suffix('/').unwrap_or(key);
        self.links_url.as_deref() == Some(origin.as_str())
            && key.len() == 64
            && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }

    /// Whether a Host header names the host that is only for those links.
    pub fn is_links_host(&self, host_header: &str) -> bool {
        self.links_url
            .as_deref()
            .is_some_and(|u| host_name(u) == host_name(host_header))
    }

    /// The role configuration gives `identity`, if any.
    pub fn configured_role(&self, identity: &str) -> Option<Role> {
        let identity = normalize_identity(identity)?;
        if self.reviewers.contains(&identity) {
            Some(Role::Reviewer)
        } else if self.moderators.contains(&identity) {
            Some(Role::Moderator)
        } else {
            None
        }
    }

    pub fn secure_cookies(&self) -> bool {
        self.public_url
            .as_deref()
            .is_some_and(|u| u.starts_with("https://"))
    }
}

/// The name in a Host header or an address, without its port.
fn host_name(host: &str) -> String {
    let host = host
        .trim()
        .split_once("://")
        .map_or(host.trim(), |(_, h)| h);
    let name = host.split(['/', ':']).next().unwrap_or_default();
    name.trim_end_matches('.').to_ascii_lowercase()
}

/// An address with nothing after its host, and another host than the service's own.
fn links_url(links: Option<String>, public: Option<String>) -> Result<Option<String>> {
    let Some(links) = links else { return Ok(None) };
    let links = links.trim().trim_end_matches('/').to_ascii_lowercase();
    // browsers leave these out of an origin
    let links = match links.split_once("://") {
        Some(("https", h)) => format!("https://{}", h.trim_end_matches(":443")),
        Some(("http", h)) => format!("http://{}", h.trim_end_matches(":80")),
        _ => links,
    };
    let host = links
        .strip_prefix("https://")
        .or_else(|| links.strip_prefix("http://"))
        .unwrap_or_default();
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':');
    if host.is_empty() || !host.chars().all(plain) {
        bail!("XDCSTORE_LINKS_URL must look like https://my.store.example");
    }
    let Some(public) = public else {
        bail!("XDCSTORE_LINKS_URL needs XDCSTORE_PUBLIC_URL");
    };
    if public.trim_end_matches('/').eq_ignore_ascii_case(&links) {
        return Ok(None); // not a host of its own
    }
    if host_name(&public) == host_name(&links) {
        bail!(
            "XDCSTORE_LINKS_URL needs another host than XDCSTORE_PUBLIC_URL, not only another port"
        );
    }
    Ok(Some(links))
}

/// Pick the forge adapter. XDCSTORE_FORGE = github (default) | forgejo | local. New adapters get a branch here.
pub fn forge_from_env() -> Result<Arc<dyn Forge>> {
    match var("XDCSTORE_FORGE").as_deref().unwrap_or("github") {
        "github" => {
            let repo = var("GITHUB_REPO")
                .context("GITHUB_REPO (owner/name of the catalog repository) is required")?;
            let branch = var("GITHUB_BRANCH").unwrap_or_else(|| "main".into());
            let auth = if let Some(app_id) = var("GITHUB_APP_ID") {
                let pem = match var("GITHUB_APP_PRIVATE_KEY") {
                    Some(k) => k.replace("\\n", "\n"),
                    None => std::fs::read_to_string(
                        var("GITHUB_APP_PRIVATE_KEY_FILE")
                            .context("GITHUB_APP_PRIVATE_KEY or _FILE is required")?,
                    )?,
                };
                github::Auth::App {
                    app_id,
                    key: github::GitHub::app_key(&pem)?,
                }
            } else if let Some(t) = var("GITHUB_TOKEN") {
                tracing::warn!(
                    "using GITHUB_TOKEN instead of a GitHub App; fine for development only"
                );
                github::Auth::Token(t)
            } else {
                bail!(
                    "set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY (or GITHUB_TOKEN for development)"
                );
            };
            Ok(Arc::new(github::GitHub::new(
                repo,
                branch,
                auth,
                var("GITHUB_WEBHOOK_SECRET"),
            )?))
        }
        "forgejo" => {
            let need = |name: &str, what: &str| {
                var(name).with_context(|| format!("{name} ({what}) is required"))
            };
            Ok(Arc::new(forgejo::Forgejo::new(
                &need(
                    "FORGEJO_URL",
                    "address of the Forgejo server, e.g. https://forge.example",
                )?,
                &need("FORGEJO_REPO", "owner/name of the data repository")?,
                var("FORGEJO_BRANCH").unwrap_or_else(|| "main".into()),
                need("FORGEJO_TOKEN", "access token of the store's bot account")?,
                var("FORGEJO_WEBHOOK_SECRET"),
            )?))
        }
        "local" => {
            let dir = var("XDCSTORE_LOCAL_DIR")
                .context("XDCSTORE_LOCAL_DIR is required for the local forge")?;
            Ok(Arc::new(local::Local::new(dir.into())))
        }
        other => bail!("unknown XDCSTORE_FORGE {other:?} (github, forgejo or local)"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn who_may_send_apps() {
        let may = |v, r| Submit::parse(v).allows(r);
        for closed in [None, Some(""), Some("0"), Some("yes"), Some("reviewer")] {
            assert!(!may(closed, Role::Reviewer), "{closed:?}");
        }
        assert!(may(Some("reviewers"), Role::Reviewer));
        assert!(!may(Some("reviewers"), Role::Moderator) && !may(Some("reviewers"), Role::User));
        assert!(may(Some("1"), Role::User));
    }

    #[test]
    fn identities_match_however_they_are_written() {
        let f = "dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567";
        for w in [
            f,
            "dc:8a1d2c3b4e5f60718293a4b5c6d7e8f901234567",
            " dc:8A1D 2C3B 4E5F 6071 8293  A4B5 C6D7 E8F9 0123 4567 ",
        ] {
            assert_eq!(normalize_identity(w).as_deref(), Some(f), "{w:?}");
        }
        let m = "fedi:@simon@fediverse.example";
        for w in [
            m,
            "fedi:@Simon@Fediverse.Example",
            "fedi:simon@fediverse.example",
        ] {
            assert_eq!(normalize_identity(w).as_deref(), Some(m), "{w:?}");
        }
        for bad in [
            "simon@fediverse.example",
            "dc:123",
            "dc:simon@relay.example",
            "fedi:@simon",
            "fedi:@si mon@x.example",
            "",
        ] {
            assert_eq!(normalize_identity(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn store_name_is_set_or_the_domain() {
        let o = ["https://store.example".to_string()];
        assert_eq!(store_name(Some(" My\n store ".into()), &o), "My store");
        assert_eq!(store_name(None, &o), "store.example");
        assert_eq!(store_name(None, &[]), "xdc store");
    }

    #[test]
    fn links_host() {
        let url = |l: &str| {
            links_url(
                Some(l.to_string()),
                Some("https://api.store.example".into()),
            )
        };
        let ok = url("https://My.store.example/").unwrap();
        assert_eq!(ok.as_deref(), Some("https://my.store.example"));
        assert_eq!(url("https://api.store.example").unwrap(), None);
        assert_eq!(url("https://api.store.example:443").unwrap(), None);
        let port = url("https://my.store.example:443").unwrap();
        assert_eq!(port.as_deref(), Some("https://my.store.example"));
        for bad in [
            "my.store.example",
            "https://",
            "https://a.example/list",
            "https://api.store.example:444",
            "http://api.store.example",
        ] {
            assert!(url(bad).is_err(), "{bad}");
        }
        assert!(links_url(Some("https://my.store.example".into()), None).is_err());
        for h in [
            "my.store.example",
            "MY.store.example.",
            "my.store.example.:443",
        ] {
            assert_eq!(host_name(h), host_name("https://my.store.example"), "{h}");
        }
        assert_ne!(
            host_name("api.store.example"),
            host_name("my.store.example")
        );
    }

    #[test]
    fn sandbox_domain() {
        let d = SandboxDomain::parse("Sandbox.Example.NET/").unwrap();
        assert_eq!(d.csp_source(), "https://*.sandbox.example.net");
        assert_eq!(d.origin_template(), "https://{label}.sandbox.example.net");
        assert!(d.owns("a1-0.sandbox.example.net"));
        assert!(d.owns("A1-0.sandbox.example.net:443"));
        assert!(!d.owns("sandbox.example.net.evil.example"));
        assert!(!d.owns("xsandbox.example.net"));
        assert!(!d.owns("review.example.net"));
        let t = SandboxDomain::parse("http://sandbox.localhost:8187").unwrap();
        assert_eq!(t.origin_template(), "http://{label}.sandbox.localhost:8187");
        assert!(t.owns("x-1.sandbox.localhost:8187"));
        for bad in [
            "localhost",
            "ftp://sandbox.example.net",
            "*.example.net",
            "a..example.net",
            "sandbox.example.net:x",
        ] {
            assert!(SandboxDomain::parse(bad).is_err(), "{bad}");
        }
    }
}
