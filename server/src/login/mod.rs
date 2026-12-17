//! Signing in: identity only, no passwords and no long-lived tokens from other servers are kept.
//!
//! - **Fediverse** (`fediverse.rs`): Mastodon-compatible servers (Mastodon, Pleroma/Akkoma,
//!   GoToSocial, Pixelfed, …) through OAuth with an app registered on the fly per server, and
//!   Misskey forks (Misskey, Sharkey, Firefish, …) through MiAuth. Identity `fedi:@name@server`.
//! - **Delta Chat** (`deltachat.rs`): through a deltachat-loginbot, which is an OAuth2 provider.
//!   Identity `dc:<OpenPGP fingerprint>`, so a profile with several relays is still one person.
//!
//! A login started from the store returns to the store with a store token in the URL fragment
//! (fragments never reach a server log or a Referer). A login started on this service's own pages
//! sets a cookie instead.

pub mod deltachat;
pub mod fediverse;
pub mod net;

use crate::AppState;
use crate::auth;
use crate::db::{Profile, Role};
use crate::limits::ClientIp;
use axum::extract::{Query, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long someone has to finish a login on the other server.
const PENDING_TTL: Duration = Duration::from_secs(15 * 60);

/// Where to go after signing in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Return {
    /// A store page (an allowed origin): gets a store token in the fragment.
    Store(String),
    /// A path on this service: gets a cookie.
    Page(String),
}

#[derive(Clone, Debug)]
pub enum Flow {
    Mastodon {
        instance: net::Instance,
        client_id: String,
        client_secret: String,
        redirect_uri: String,
        scope: &'static str,
    },
    Misskey {
        instance: net::Instance,
    },
    DeltaChat,
}

#[derive(Clone, Debug)]
pub struct Pending {
    pub flow: Flow,
    pub ret: Return,
    at: Instant,
}

/// Logins in progress, by their `state` (or MiAuth session). In memory: a restart only means
/// someone in the middle of signing in has to start again.
#[derive(Default)]
pub struct PendingLogins(Mutex<HashMap<String, Pending>>);

impl PendingLogins {
    pub fn put(&self, flow: Flow, ret: Return) -> String {
        let key = auth::random_token();
        let mut m = self.0.lock().unwrap();
        m.retain(|_, p| p.at.elapsed() < PENDING_TTL);
        m.insert(
            key.clone(),
            Pending {
                flow,
                ret,
                at: Instant::now(),
            },
        );
        key
    }

    /// Each pending login can be finished once.
    pub fn take(&self, key: &str) -> Option<Pending> {
        let p = self.0.lock().unwrap().remove(key)?;
        (p.at.elapsed() < PENDING_TTL).then_some(p)
    }
}

#[derive(Deserialize)]
pub struct StartQuery {
    /// A store page to come back to (must be on an origin in XDCSTORE_STORE_ORIGINS).
    pub return_to: Option<String>,
    /// Or a path on this service, e.g. /moderate.
    pub next: Option<String>,
    /// Fediverse only: the server, as people type it.
    pub instance: Option<String>,
}

/// Where a login may return to. Anything not allowed falls back to this service's start page.
pub fn parse_return(st: &AppState, q: &StartQuery) -> Return {
    if let Some(r) = q.return_to.as_deref()
        && let Ok(mut u) = reqwest::Url::parse(r)
        && st
            .cfg
            .store_origins
            .contains(&u.origin().ascii_serialization())
    {
        u.set_fragment(None);
        return Return::Store(u.to_string());
    }
    match q.next.as_deref() {
        // a local path only: "/x" but not "//host" or "/\host"
        Some(n) if n.starts_with('/') && !n.starts_with("//") && !n.contains('\\') => {
            Return::Page(n.to_string())
        }
        _ => Return::Page("/".into()),
    }
}

/// Send someone back with an error to show.
pub fn fail(ret: &Return, msg: &str) -> Response {
    tracing::info!("login failed: {msg}");
    let enc = urlencode(msg);
    match ret {
        Return::Store(u) => Redirect::to(&format!("{u}#xs_error={enc}")).into_response(),
        Return::Page(p) => {
            Redirect::to(&format!("/login?error={enc}&next={}", urlencode(p))).into_response()
        }
    }
}

pub fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The end of every login: remember the person, then start a session of the right kind.
pub fn finish(st: &AppState, p: &Profile, ret: &Return) -> Response {
    let role = st.cfg.configured_role(p.identity).unwrap_or(Role::User);
    let user = match st.db.login_user(p, role) {
        Ok(u) => u,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };
    tracing::info!("signed in: {} ({})", user.identity, user.role.as_str());
    match ret {
        Return::Store(url) => match auth::start_store_session(st, &user) {
            Ok(token) => Redirect::to(&format!("{url}#xs_token={token}")).into_response(),
            Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
        },
        Return::Page(path) => match auth::start_session(st, &user) {
            Ok(cookie) => {
                let to = if path == "/" {
                    home_for(user.role)
                } else {
                    path.as_str()
                };
                ([(header::SET_COOKIE, cookie)], Redirect::to(to)).into_response()
            }
            Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
        },
    }
}

/// This service's start page for a role.
pub fn home_for(role: Role) -> &'static str {
    match role {
        Role::Reviewer => "/review",
        Role::Moderator => "/moderate",
        Role::User => "/account",
    }
}

/// Rate limit for starting logins: each start may register an app on someone's server or open a
/// Delta Chat login, so it isn't free for others either.
pub fn allowed(st: &AppState, ip: ClientIp) -> bool {
    st.limits.login_starts.take(ip.0)
}

pub fn too_many() -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        [(header::RETRY_AFTER, "900")],
        "Too many sign-ins from here. Try again in 15 minutes.",
    )
        .into_response()
}

pub type Q = Query<StartQuery>;
pub type S = State<Arc<AppState>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_logins_finish_once() {
        let p = PendingLogins::default();
        let k = p.put(Flow::DeltaChat, Return::Page("/".into()));
        assert!(p.take(&k).is_some());
        assert!(p.take(&k).is_none());
        assert!(p.take("nope").is_none());
    }

    #[test]
    fn encodes() {
        assert_eq!(urlencode("a b/ü"), "a%20b%2F%C3%BC");
    }
}
