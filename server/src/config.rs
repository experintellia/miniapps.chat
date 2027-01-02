//! Configuration, all from environment variables so the same binary runs anywhere (a VPS, a container).
//! Nothing here assumes a domain: the public URL is whatever XDCSTORE_PUBLIC_URL says.

use crate::forge::{Forge, github, local};
use anyhow::{Context, Result, bail};
use std::path::PathBuf;
use std::sync::Arc;

pub struct Config {
    /// Address to listen on, e.g. 127.0.0.1:8080 behind a reverse proxy with TLS.
    pub listen: String,
    /// Public base URL of this service, e.g. https://review.store.example. Optional; when it is https,
    /// cookies are marked Secure.
    pub public_url: Option<String>,
    /// SQLite database and cached review bundles live here.
    pub data_dir: PathBuf,
    /// Temporary reviewer login until Fediverse and Delta Chat login exist: whoever knows this token
    /// can sign in as reviewer. Unset = nobody can sign in.
    pub reviewer_token: Option<String>,
    /// The store's apps.json (URL or file), so only real apps are counted; see catalog.rs. Unset =
    /// downloads are not counted.
    pub apps_source: Option<String>,
    /// Serve the Monaco editor from this local directory (the package's min/vs folder) instead of the
    /// jsDelivr CDN, for instances that don't want a third-party CDN.
    pub monaco_dir: Option<PathBuf>,
    /// XDCSTORE_SUBMIT=1 turns on POST /api/submit: anyone can upload an .xdc and the service opens
    /// the pull request for them. Off by default.
    pub submit_enabled: bool,
    /// Origins (comma separated) of the store pages allowed to call /api/submit from the browser,
    /// e.g. https://store.example. The store itself is static and usually on another origin.
    pub submit_origins: Vec<String>,
    /// XDCSTORE_SANDBOX_DOMAIN, e.g. sandbox.example.net: the emulator then runs each chat member on its
    /// own subdomain of it (a wildcard DNS record and certificate), so apps get real storage that survives
    /// a reload. Unset = every member runs in an opaque origin on this service's own host, with storage
    /// kept in memory. Use a separate domain, never a subdomain of this service's or the store's domain
    /// (see docs/SERVER.md).
    pub sandbox_domain: Option<SandboxDomain>,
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

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let cfg = Self {
            listen: var("XDCSTORE_LISTEN").unwrap_or_else(|| "127.0.0.1:8080".into()),
            public_url: var("XDCSTORE_PUBLIC_URL").map(|u| u.trim_end_matches('/').to_string()),
            data_dir: var("XDCSTORE_DATA")
                .map(PathBuf::from)
                .unwrap_or_else(|| "data".into()),
            reviewer_token: var("XDCSTORE_REVIEWER_TOKEN"),
            apps_source: var("XDCSTORE_APPS"),
            monaco_dir: var("XDCSTORE_MONACO_DIR").map(PathBuf::from),
            submit_enabled: var("XDCSTORE_SUBMIT").is_some_and(|v| v == "1"),
            submit_origins: var("XDCSTORE_SUBMIT_ORIGINS")
                .unwrap_or_default()
                .split(',')
                .map(|o| o.trim().trim_end_matches('/').to_string())
                .filter(|o| !o.is_empty())
                .collect(),
            sandbox_domain: var("XDCSTORE_SANDBOX_DOMAIN")
                .map(|v| SandboxDomain::parse(&v))
                .transpose()?,
        };
        if let Some(d) = &cfg.sandbox_domain {
            d.check_against(cfg.public_url.as_deref())?;
        }
        Ok(cfg)
    }

    pub fn secure_cookies(&self) -> bool {
        self.public_url
            .as_deref()
            .is_some_and(|u| u.starts_with("https://"))
    }
}

/// Pick the forge adapter. XDCSTORE_FORGE = github (default) | local. New adapters get a branch here.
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
        "local" => {
            let dir = var("XDCSTORE_LOCAL_DIR")
                .context("XDCSTORE_LOCAL_DIR is required for the local forge")?;
            Ok(Arc::new(local::Local::new(dir.into())))
        }
        other => bail!("unknown XDCSTORE_FORGE {other:?} (github or local)"),
    }
}

#[cfg(test)]
mod tests {
    use super::SandboxDomain;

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
