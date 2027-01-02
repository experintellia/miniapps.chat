//! Opening this service's pages for somebody who is signed in in the store, without signing in again.
//!
//! The store asks with its token (`POST /api/open`) and gets an address with a one-time code, which starts a cookie
//! session here. The code works only in the browser the store's sign-in was made in (auth::BROWSER), for a minute
//! and once, so a link with somebody else's code signs nobody in. Such a session is never enough for the team pages:
//! they also need a passkey (passkeys.rs), and it can't add the first one.
//!
//! Our pages opened some other way (a bookmark, a new tab) lead through the store when this browser is signed in
//! there: `#xs_open=<page>` makes the store ask for a code.

use super::{S, urlencode};
use crate::AppState;
use crate::auth;
use axum::Json;
use axum::extract::Query;
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse, Redirect, Response};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const TTL: Duration = Duration::from_secs(60);
const MAX: usize = 10_000;
/// The longest address of a page of ours that is opened.
const MAX_NEXT: usize = 512;

struct Open {
    /// Hash of the store token that asked.
    store: String,
    next: String,
    at: Instant,
}

/// By the hash of the code. In memory: after a restart people sign in instead.
#[derive(Default)]
pub struct Codes(Mutex<HashMap<String, Open>>);

impl Codes {
    fn put(&self, store: String, next: String) -> Option<String> {
        let code = auth::random_token();
        let mut m = self.0.lock().unwrap();
        // one per sign-in: a new one replaces the last
        m.retain(|_, o| o.at.elapsed() < TTL && o.store != store);
        if m.len() >= MAX {
            return None;
        }
        let at = Instant::now();
        m.insert(auth::hash(&code), Open { store, next, at });
        Some(code)
    }

    fn take(&self, code: &str) -> Option<Open> {
        let o = self.0.lock().unwrap().remove(&auth::hash(code))?;
        (o.at.elapsed() < TTL).then_some(o)
    }
}

/// `next` if it is one of our pages. Anyone can link to the store's `#xs_open=`, so nothing else is opened.
fn page(next: &str) -> Option<&str> {
    let next = super::local_path(next).filter(|n| n.len() <= MAX_NEXT)?;
    let path = next.split(['?', '#']).next()?;
    let known = [
        "/account",
        "/claims",
        "/developer",
        "/downloads",
        "/moderate",
        "/review",
    ];
    (known.contains(&path) || (path.starts_with("/developer/") && !path.contains(['.', '%'])))
        .then_some(next)
}

fn login(next: &str) -> String {
    format!("/login?next={}", urlencode(next))
}

#[derive(Deserialize)]
pub struct Ask {
    next: String,
}

/// POST /api/open {"next": "/developer"} with the store token: answers {"url"}, the address to go to.
pub async fn ask(st: S, headers: HeaderMap, Json(q): Json<Ask>) -> Response {
    let Some(s) = auth::store_session(&st, &headers) else {
        let body = Json(json!({ "error": "sign in first" }));
        return (StatusCode::UNAUTHORIZED, body).into_response();
    };
    let Some(next) = page(&q.next) else {
        let body = Json(json!({ "error": "no such page" }));
        return (StatusCode::UNPROCESSABLE_ENTITY, body).into_response();
    };
    // a sign-in from before browser values can't be matched with one
    let code = s
        .browser
        .as_ref()
        .and_then(|_| st.open_codes.put(s.hash, next.to_string()));
    let to = code.map_or_else(|| login(next), |c| format!("/auth/open?code={c}"));
    Json(json!({ "url": format!("{}{to}", st.cfg.base_url()) })).into_response()
}

#[derive(Deserialize)]
pub struct Code {
    #[serde(default)]
    code: String,
}

/// GET /auth/open?code=…
pub async fn redeem(st: S, headers: HeaderMap, Query(q): Query<Code>) -> Response {
    let Some(open) = st.open_codes.take(&q.code) else {
        return Redirect::to("/login").into_response();
    };
    let next = &open.next;
    // looked up again, so signing out in the store in the meantime counts
    let here = auth::cookie(&headers, auth::BROWSER);
    let from = match (st.db.session(&open.store), here) {
        (Ok(Some(s)), Some(b)) if s.browser.as_deref() == Some(&b) => (s.user, b),
        _ => return Redirect::to(&login(next)).into_response(),
    };
    let (user, browser) = from;
    let done = match auth::cookie_session(&st, &headers) {
        // signed in here already, maybe with more rights than the store's sign-in gives
        Some(s) if s.user.id == user.id => st.db.set_browser(&s.hash, &browser).map(|()| None),
        other => other
            .map_or(Ok(()), |s| st.db.delete_session(&s.hash))
            .and_then(|()| auth::start_from_store(&st, &user, &browser))
            .map(Some),
    };
    match done {
        Ok(Some(c)) => ([(header::SET_COOKIE, c)], Redirect::to(next)).into_response(),
        Ok(None) => Redirect::to(next).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

/// Where a page of ours leads that somebody opened signed out, if this browser is signed in in the store.
/// The store never leads back here without a session: it goes to /login if it has no token.
pub fn through_store(st: &AppState, headers: &HeaderMap, uri: &Uri) -> Option<String> {
    // signed in here already, but not enough for this page: the store could only send them back
    if auth::cookie_session(st, headers).is_some() {
        return None;
    }
    let browser = auth::cookie(headers, auth::BROWSER)?;
    let store = st.cfg.store_origins.first()?;
    let next = page(uri.path_and_query()?.as_str())?;
    let there = st.db.store_session_in(&browser).unwrap_or(false);
    there.then(|| format!("{store}/#xs_open={}", urlencode(next)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_pages() {
        for ok in [
            "/developer",
            "/developer/app/md-docs",
            "/developer/submit?x=1",
            "/review?pr=3",
            "/moderate",
        ] {
            assert_eq!(page(ok), Some(ok));
        }
        for bad in [
            "/",
            "/auth/session?return_to=x",
            "/login",
            "/logout",
            "/developer/../auth/deltachat",
            "/developer/%2e%2e/auth/deltachat",
            "/developerx",
            "//evil.example/review",
            "https://evil.example/review",
            "/sandbox/x/0/",
            "/passkey",
        ] {
            assert_eq!(page(bad), None, "{bad}");
        }
        assert_eq!(page(&format!("/review?{}", "x".repeat(MAX_NEXT))), None);
    }

    #[test]
    fn codes_work_once() {
        let c = Codes::default();
        let code = c.put("s".into(), "/developer".into()).unwrap();
        assert!(c.take("nope").is_none());
        assert_eq!(c.take(&code).unwrap().store, "s");
        assert!(c.take(&code).is_none());
        let old = c.put("s".into(), "/developer".into()).unwrap();
        let other = c.put("t".into(), "/developer".into()).unwrap();
        let new = c.put("s".into(), "/review".into()).unwrap();
        assert!(c.take(&old).is_none(), "one per sign-in");
        assert!(c.take(&other).is_some() && c.take(&new).is_some());
    }
}
