//! HTTP to servers that people name (their Fediverse instance), without letting them point this
//! service at itself or the private network.
//!
//! The host is resolved once, every address must be public, and the request is pinned to the checked
//! address (so DNS can't change in between). Redirects are not followed.

use anyhow::{Context, Result, bail};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

/// A normalised instance: a lowercase host name, with a port only in insecure (test) mode.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Instance(pub String);

impl Instance {
    /// Accepts what people type: `mastodon.social`, `https://mastodon.social/`, `@me@mastodon.social`.
    pub fn parse(input: &str, insecure: bool) -> Result<Self> {
        let mut s = input.trim().to_ascii_lowercase();
        for p in ["https://", "http://"] {
            if let Some(r) = s.strip_prefix(p) {
                s = r.to_string();
            }
        }
        let s = s.split(['/', '?', '#']).next().unwrap_or("");
        // a handle: keep the part after the last @
        let s = s.rsplit('@').next().unwrap_or("").trim_end_matches('.');
        let (host, port) = match s.rsplit_once(':') {
            Some((h, p)) if insecure && p.parse::<u16>().is_ok() => (h, Some(p)),
            _ => (s, None),
        };
        let label_ok = |l: &str| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        };
        let ok = if host.parse::<IpAddr>().is_ok() {
            insecure
        } else {
            host.len() <= 253 && (host.contains('.') || insecure) && host.split('.').all(label_ok)
        };
        if !ok {
            bail!("that doesn't look like a server name, e.g. mastodon.social");
        }
        Ok(Instance(match port {
            Some(p) => format!("{host}:{p}"),
            None => host.to_string(),
        }))
    }

    pub fn host(&self) -> &str {
        self.0.split(':').next().unwrap_or(&self.0)
    }
}

/// Public unicast addresses only: no loopback, private, link-local, CGNAT, documentation or multicast.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(v.is_loopback()
                || v.is_private()
                || v.is_link_local()
                || v.is_broadcast()
                || v.is_documentation()
                || v.is_unspecified()
                || v.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (64..128).contains(&o[1]))
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || (o[0] == 198 && (18..20).contains(&o[1]))
                || o[0] >= 240)
        }
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4_mapped() {
                return is_public(IpAddr::V4(v4));
            }
            let s = v.segments();
            !(v.is_loopback()
                || v.is_unspecified()
                || v.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || s[0] == 0x2001 && s[1] == 0x0db8
                || s[0] == 0x64 && s[1] == 0xff9b)
        }
    }
}

/// A client for one instance, plus its base URL (https, or http in insecure mode).
pub async fn client_for(inst: &Instance, insecure: bool) -> Result<(reqwest::Client, String)> {
    let port: u16 = inst
        .0
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse().ok())
        .unwrap_or(if insecure { 80 } else { 443 });
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((inst.host(), port))
        .await
        .with_context(|| format!("can't find the server {}", inst.0))?
        .collect();
    let Some(addr) = addrs.first().copied() else {
        bail!("can't find the server {}", inst.0);
    };
    if !insecure && addrs.iter().any(|a| !is_public(a.ip())) {
        bail!("{} is not a public server", inst.0);
    }
    let client = reqwest::Client::builder()
        .resolve(inst.host(), addr)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .user_agent(concat!("xdcstore/", env!("CARGO_PKG_VERSION"), " (login)"))
        .build()?;
    let scheme = if insecure { "http" } else { "https" };
    Ok((client, format!("{scheme}://{}", inst.0)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_what_people_type() {
        for s in [
            "mastodon.social",
            "https://Mastodon.Social/",
            "@me@mastodon.social",
            "me@mastodon.social",
            "mastodon.social/@me",
        ] {
            assert_eq!(
                Instance::parse(s, false).unwrap().0,
                "mastodon.social",
                "{s}"
            );
        }
        for s in [
            "localhost",
            "127.0.0.1",
            "10.0.0.1",
            "a..b",
            "-x.org",
            "mastodon.social:8080",
            "",
            "x y.org",
        ] {
            assert!(Instance::parse(s, false).is_err(), "{s}");
        }
        assert_eq!(
            Instance::parse("127.0.0.1:9000", true).unwrap().0,
            "127.0.0.1:9000"
        );
    }

    #[test]
    fn only_public_addresses() {
        for s in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.1",
            "172.16.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!is_public(s.parse().unwrap()), "{s}");
        }
        for s in ["1.1.1.1", "2a01:4f8::1"] {
            assert!(is_public(s.parse().unwrap()), "{s}");
        }
    }
}
