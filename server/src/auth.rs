//! Sessions and who may do what.
//!
//! People sign in with Delta Chat or a Fediverse account (see `login`); nobody has a password here.
//! There are two kinds of session:
//! - a cookie on this service, for its own pages (reviewing submissions, moderating reviews);
//! - a store token, which the static store keeps in localStorage and sends as `Authorization: Bearer`
//!   to rate and review. The store is on another origin, so a cookie wouldn't reach us from there.
//!
//! Staff tools (reviewer, moderator) only accept the cookie, so a store token that leaked out of a
//! browser can rate and review but never moderate or merge.

use crate::AppState;
use crate::db::{Role, SessionKind, User};
use axum::extract::{FromRequestParts, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use rand::RngCore;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub const COOKIE: &str = "xs_session";
const COOKIE_TTL: i64 = 30 * 24 * 3600;
const STORE_TTL: i64 = 180 * 24 * 3600;

pub fn hash(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

pub fn random_token() -> String {
    let mut raw = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut raw);
    hex::encode(raw)
}

fn cookie_token(headers: &HeaderMap) -> Option<String> {
    cookie(headers, COOKIE)
}

/// The value of the cookie `name`, if the request has one.
pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| {
            let (k, v) = c.trim().split_once('=')?;
            (k == name).then(|| v.to_string())
        })
}

pub fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let t = v.strip_prefix("Bearer ")?.trim();
    (!t.is_empty()).then(|| t.to_string())
}

/// A random value for the browser sessions are started in, in a cookie of this service. The store's token and this
/// service's cookie session of one browser carry the same value, so signing out on either side ends both,
/// and nothing on the person's other devices. It names nobody and is used for nothing else.
pub const BROWSER: &str = "xs_browser";

/// This browser's value, or a new one.
pub fn browser_of(headers: &HeaderMap) -> String {
    match cookie(headers, BROWSER) {
        Some(v) if v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()) => v,
        _ => random_token(),
    }
}

/// The Set-Cookie value that keeps it, as long as a store token lives.
pub fn browser_cookie(state: &AppState, browser: &str) -> HeaderValue {
    let secure = if state.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{BROWSER}={browser}; Path=/; HttpOnly; SameSite=Lax; Max-Age={STORE_TTL}{secure}"
    ))
    .expect("hex is a valid header value")
}

/// Start a cookie session for `user` and return the Set-Cookie header value. A `kind` of LimitedCookie
/// never opens the staff tools, whatever role the person has or gets later.
pub fn start_session(
    state: &AppState,
    user: &User,
    kind: SessionKind,
    browser: &str,
) -> anyhow::Result<HeaderValue> {
    let token = random_token();
    state
        .db
        .create_session_in(&hash(&token), user.id, kind, COOKIE_TTL, Some(browser))?;
    let secure = if state.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    Ok(HeaderValue::from_str(&format!(
        "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={COOKIE_TTL}{secure}"
    ))?)
}

/// Start a store session and return its token. Only the hash is stored.
pub fn start_store_session(state: &AppState, user: &User, browser: &str) -> anyhow::Result<String> {
    let token = random_token();
    state.db.create_session_in(
        &hash(&token),
        user.id,
        SessionKind::Store,
        STORE_TTL,
        Some(browser),
    )?;
    Ok(token)
}

/// A signed-in person, by store token or by cookie. Anonymous requests get 401.
pub struct SignedIn(pub User);

impl FromRequestParts<Arc<AppState>> for SignedIn {
    type Rejection = Response;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let found = if let Some(t) = bearer_token(&parts.headers) {
            state.db.session_user(&hash(&t), SessionKind::Store)
        } else if let Some(t) = cookie_token(&parts.headers) {
            // state-changing requests with the cookie need the header a cross-site form can't send
            if parts.method != Method::GET && !has_csrf_header(&parts.headers) {
                return Err((StatusCode::FORBIDDEN, "missing x-xdcstore header").into_response());
            }
            match state.db.session_user(&hash(&t), SessionKind::Cookie) {
                Ok(None) => state
                    .db
                    .session_user(&hash(&t), SessionKind::LimitedCookie)
                    .map(|u| {
                        u.map(|u| User {
                            role: Role::User,
                            ..u
                        })
                    }),
                found => found,
            }
        } else {
            Ok(None)
        };
        match found {
            Ok(Some(u)) => Ok(SignedIn(u)),
            _ => Err((
                StatusCode::UNAUTHORIZED,
                axum::Json(json!({ "error": "sign in first" })),
            )
                .into_response()),
        }
    }
}

fn has_csrf_header(h: &HeaderMap) -> bool {
    h.get("x-xdcstore").is_some_and(|v| v == "1")
}

/// Someone with a staff role, signed in on this service's own pages (cookie only).
/// Every state-changing request must also carry the `x-xdcstore: 1` header, which a cross-site form
/// can't set, as a second guard next to the SameSite cookie.
async fn staff(parts: &Parts, state: &AppState, ok: fn(Role) -> bool) -> Result<User, Response> {
    let token =
        cookie_token(&parts.headers).ok_or_else(|| StatusCode::UNAUTHORIZED.into_response())?;
    let u = match state.db.session_user(&hash(&token), SessionKind::Cookie) {
        Ok(Some(u)) => u,
        _ => return Err(StatusCode::UNAUTHORIZED.into_response()),
    };
    if !ok(u.role) {
        return Err((StatusCode::FORBIDDEN, "not allowed for your role").into_response());
    }
    if parts.method != Method::GET && !has_csrf_header(&parts.headers) {
        return Err((StatusCode::FORBIDDEN, "missing x-xdcstore header").into_response());
    }
    Ok(u)
}

/// Reviews app submissions (and can do everything a moderator can).
pub struct Reviewer(pub User);
/// Moderates written reviews. Reviewers count as moderators too.
pub struct Moderator(pub User);

impl FromRequestParts<Arc<AppState>> for Reviewer {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, s: &Arc<AppState>) -> Result<Self, Response> {
        staff(p, s, |r| r == Role::Reviewer).await.map(Reviewer)
    }
}

impl FromRequestParts<Arc<AppState>> for Moderator {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, s: &Arc<AppState>) -> Result<Self, Response> {
        staff(p, s, |r| matches!(r, Role::Moderator | Role::Reviewer))
            .await
            .map(Moderator)
    }
}

/// POST /logout: signs this browser out, on this service's pages and in the store (see BROWSER).
pub async fn logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let t = cookie_token(&headers).map(|t| hash(&t));
    let b = cookie(&headers, BROWSER);
    let _ = state.db.end_browser(t.as_deref(), b.as_deref());
    let gone = format!("{COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    let mut res = ([(header::SET_COOKIE, gone)], Redirect::to("/login")).into_response();
    let forget = format!("{BROWSER}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    if let Ok(v) = HeaderValue::from_str(&forget) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    res
}

/// POST /api/logout with the store token: signs this browser out, in the store and on this service's pages.
pub async fn store_logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    if let Some(t) = bearer_token(&headers) {
        let _ = state.db.end_browser(Some(&hash(&t)), None);
    }
    StatusCode::NO_CONTENT.into_response()
}

/// GET /api/me: who is signed in. The store shows the name and the handle.
pub async fn me(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
) -> axum::Json<serde_json::Value> {
    // what waits for moderators, for the store's link to the moderation page
    let queue = (u.role != Role::User)
        .then(|| st.db.queue_counts().ok())
        .flatten()
        .map(|(waiting, reported)| {
            let (claims, submissions) = match u.role {
                Role::Reviewer => (
                    st.db.open_claim_requests().map_or(0, |r| r.len()),
                    st.db.all_waiting().map_or(0, |w| w.len()),
                ),
                _ => (0, 0),
            };
            let links = match u.role {
                Role::Reviewer => st.db.links_waiting().unwrap_or(0),
                _ => 0,
            };
            json!({ "waiting": waiting, "reported": reported, "claims": claims, "links": links, "submissions": submissions })
        });
    axum::Json(json!({
        "queue": queue,
        "show_handle": st.db.show_handle(u.id).unwrap_or(false),
        // the name on reviews: null = not chosen (then `name`), "" = Anonymous
        "nickname": st.db.nickname(u.id).ok().flatten(),
        "id": u.id,
        "name": u.name,
        "handle": handle(&u.identity),
        "identity": u.identity,
        "instance": u.instance,
        "role": u.role,
    }))
}

/// DELETE /api/me: delete the signed-in account and everything it made (see `Db::delete_account`).
/// The published files are written again in the next export round, within XDCSTORE_EXPORT_SECS.
pub async fn delete_me(State(st): State<Arc<AppState>>, SignedIn(u): SignedIn) -> Response {
    // not while a reviewer's decision about something they sent is being carried out
    let _turn = st.deciding.lock().await;
    let sent = st.db.my_waiting(u.id).unwrap_or_default();
    match st.db.delete_account(u.id) {
        Ok(published) => {
            let files: Vec<String> = sent.into_iter().map(|w| w.file).collect();
            crate::waiting::delete_files(&st, &files);
            if published {
                st.export.dirty();
            }
            st.live.wake(u.id);
            tracing::info!("account {} deleted", u.id);
            let gone = format!("{COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
            ([(header::SET_COOKIE, gone)], StatusCode::NO_CONTENT).into_response()
        }
        Err(e) => {
            tracing::error!("deleting account {}: {e:#}", u.id);
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                axum::Json(json!({ "error": "Couldn't delete the account. Please try again." })),
            )
                .into_response()
        }
    }
}

/// Once a day: delete accounts nobody signed in to for `delete_unused_days` (see `Db::delete_account`).
pub async fn delete_unused_accounts(st: Arc<AppState>) {
    if st.cfg.delete_unused_days == 0 {
        return;
    }
    loop {
        let before = crate::db::now() - (st.cfg.delete_unused_days * 86_400) as i64;
        let db = st.clone();
        let done = tokio::task::spawn_blocking(move || -> anyhow::Result<(usize, bool)> {
            let mut published = false;
            let ids = db.db.unused_accounts(before)?;
            for id in &ids {
                published |= db.db.delete_account(*id)?;
            }
            Ok((ids.len(), published))
        })
        .await;
        match done {
            Ok(Ok((n, published))) => {
                if published {
                    st.export.dirty();
                }
                if n > 0 {
                    tracing::info!(
                        "deleted {n} account(s) unused for {} days",
                        st.cfg.delete_unused_days
                    );
                }
            }
            Ok(Err(e)) => tracing::error!("deleting unused accounts: {e:#}"),
            Err(e) => tracing::error!("deleting unused accounts: {e}"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(86_400)).await;
    }
}

/// The handle next to someone's name: `@name@instance` for the Fediverse. Delta Chat has no handle,
/// only a display name (the key fingerprint is never shown), so it is empty there.
pub fn handle(identity: &str) -> String {
    match identity.split_once(':') {
        Some(("fedi", h)) => h.to_string(),
        _ => String::new(),
    }
}

/// CORS for the store's API calls (rating, reviewing): only the origins in XDCSTORE_STORE_ORIGINS,
/// no cookies (the store sends its token in a header).
pub async fn store_cors(State(st): State<Arc<AppState>>, req: Request, next: Next) -> Response {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|o| o.to_str().ok())
        .filter(|o| st.cfg.store_origins.iter().any(|a| a == o))
        .and_then(|o| HeaderValue::from_str(o).ok());
    let preflight = req.method() == Method::OPTIONS;
    let mut res = if preflight {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };
    let h = res.headers_mut();
    h.append(header::VARY, HeaderValue::from_static("Origin"));
    if let Some(o) = origin {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
        if preflight {
            h.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("GET, POST, PUT, DELETE"),
            );
            h.insert(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                HeaderValue::from_static("authorization, content-type"),
            );
            h.insert(
                header::ACCESS_CONTROL_MAX_AGE,
                HeaderValue::from_static("600"),
            );
        }
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles() {
        assert_eq!(handle("fedi:@ann@social.example"), "@ann@social.example");
        assert_eq!(handle("dc:ABCDEF0123"), "");
    }
}
