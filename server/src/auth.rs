//! Sessions and who may do what.
//!
//! People sign in with Delta Chat or a Fediverse account (see `login`); nobody has a password here.
//! There are two kinds of session:
//! - a cookie on this service, for its own pages (reviewing submissions, moderating reviews);
//! - a store token, which the static store keeps in localStorage and sends as `Authorization: Bearer`
//!   to rate and review. The store is on another origin, so a cookie wouldn't reach us from there.
//!
//! Staff tools (reviewer, moderator) only accept the cookie, so a store token that leaked out of a
//! browser can rate and review but never moderate or merge. They also need a passkey, used in that session
//! within the last hours (passkeys.rs).

use crate::AppState;
use crate::db::{Role, Session, SessionKind, User, now};
use axum::extract::{FromRequestParts, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use rand::RngCore;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub const COOKIE: &str = "xs_session";
pub const COOKIE_TTL: i64 = 30 * 24 * 3600;
/// How long the team pages stay open after a passkey was used.
const PASSKEY_TTL: i64 = 12 * 3600;
/// How recent the passkey, or the sign-in, must be for what changes who gets in.
pub const RECENT: i64 = 10 * 60;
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
    session_cookie(state, &token, COOKIE_TTL)
}

/// Like `start_session`, for someone who came from the store (login/open.rs).
pub fn start_from_store(
    state: &AppState,
    user: &User,
    browser: &str,
) -> anyhow::Result<HeaderValue> {
    let token = random_token();
    let h = hash(&token);
    let kind = SessionKind::LimitedCookie;
    state
        .db
        .create_session_in(&h, user.id, kind, COOKIE_TTL, Some(browser))?;
    state.db.mark_from_store(&h)?;
    session_cookie(state, &token, COOKIE_TTL)
}

pub fn session_cookie(state: &AppState, token: &str, ttl: i64) -> anyhow::Result<HeaderValue> {
    let secure = if state.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    Ok(HeaderValue::from_str(&format!(
        "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ttl}{secure}"
    ))?)
}

/// The store session of a request with a store token.
pub fn store_session(state: &AppState, headers: &HeaderMap) -> Option<Session> {
    let s = state.db.session(&hash(&bearer_token(headers)?)).ok()??;
    (s.kind == SessionKind::Store).then_some(s)
}

/// The cookie session of a request, of either kind.
pub fn cookie_session(state: &AppState, headers: &HeaderMap) -> Option<Session> {
    let s = state.db.session(&hash(&cookie_token(headers)?)).ok()??;
    (s.kind != SessionKind::Store).then_some(s)
}

fn within(at: Option<i64>, secs: i64) -> bool {
    at.is_some_and(|t| now() - t < secs)
}

impl Session {
    /// A passkey for the team pages was used in this session in the last few minutes.
    pub fn passkey_recent(&self) -> bool {
        self.passkey_recent_plus(0)
    }
    /// With `extra` seconds on top, for the answer to a question asked in time.
    pub fn passkey_recent_plus(&self, extra: i64) -> bool {
        self.passkey_team && within(self.passkey_at, RECENT + extra)
    }
    /// The same with any passkey of the account, also one from before its role.
    pub fn any_passkey_recent(&self, extra: i64) -> bool {
        within(self.passkey_at, RECENT + extra)
    }
    pub fn passkey_ok(&self) -> bool {
        self.passkey_team && within(self.passkey_at, PASSKEY_TTL)
    }
    /// A full sign-in on this service's own pages, in the last few minutes: with Delta Chat or the Fediverse, not one
    /// that came from the store, and not one that can't prove which browser it belongs to (MiAuth).
    pub fn just_signed_in(&self, extra: i64) -> bool {
        self.kind == SessionKind::Cookie
            && !self.by_passkey
            && now() - self.created_at < RECENT + extra
    }
    pub fn backup_recent(&self, extra: i64) -> bool {
        within(self.backup_at, RECENT + extra)
    }
    /// The role this session shows and uses outside the team pages. One that came from the store has what the
    /// store's token has.
    fn plain_role(&self) -> Role {
        let limited = self.kind == SessionKind::LimitedCookie;
        if limited && !self.from_store && !self.passkey_ok() {
            Role::User
        } else {
            self.user.role
        }
    }
}

/// What a browser still needs for the team pages.
pub enum Team {
    SignedOut,
    NoRole,
    /// It has a passkey and has to use it (again).
    Confirm,
    /// It has no passkey yet.
    Add,
    In(Box<Session>),
}

pub fn team(state: &AppState, headers: &HeaderMap) -> Team {
    let Some(s) = cookie_session(state, headers) else {
        return Team::SignedOut;
    };
    if !state.cfg.staff_passkeys {
        return match (s.user.role, s.kind, s.from_store) {
            (Role::User, ..) | (_, SessionKind::LimitedCookie, false) => Team::NoRole,
            // not with a passkey from before the role
            (_, SessionKind::Cookie, _) if !s.by_passkey || s.passkey_team => Team::In(Box::new(s)),
            // from the store: it needs the sign-in of these pages
            _ => Team::SignedOut,
        };
    }
    if s.user.role == Role::User {
        return Team::NoRole;
    }
    if s.passkey_ok() {
        return Team::In(Box::new(s));
    }
    match state.db.passkeys(s.user.id) {
        Ok(p) if !p.iter().any(|k| k.team) => Team::Add,
        _ => Team::Confirm,
    }
}

/// What allows somebody from the team to do what lasts: changing passkeys or the backup code, giving roles, deleting
/// the account. A minute at their unlocked password manager isn't enough, or somebody could take over for good:
/// without the device's check (`Session::passkey_checked`) it also needs a new full sign-in.
pub fn lasting(s: &Session, extra: i64) -> Result<(), Response> {
    if !s.passkey_recent_plus(extra) {
        return Err(needs_passkey("confirm"));
    }
    if s.passkey_checked || s.just_signed_in(extra) {
        return Ok(());
    }
    let text = "Your passkey didn't check that it's you. Please sign in again first.";
    let body = axum::Json(json!({ "error": text, "passkey": "sign-in" }));
    Err((StatusCode::FORBIDDEN, [("x-passkey", "sign-in")], body).into_response())
}

/// 403 with a header that tells our pages (static/passkey.js) what to do about it: `confirm` or `add`.
pub fn needs_passkey(what: &'static str) -> Response {
    (
        StatusCode::FORBIDDEN,
        [("x-passkey", what)],
        axum::Json(json!({ "error": "Please confirm with your passkey first.", "passkey": what })),
    )
        .into_response()
}

/// Start a session for a phone that signs its requests (signed.rs).
pub fn start_signed_session(state: &AppState, user: &User, id: &str) -> anyhow::Result<()> {
    state.db.create_signed_session(id, user.id, STORE_TTL)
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

/// The person a signed request is from (signed.rs). Only this service puts it into a request's extensions.
#[derive(Clone)]
pub struct SignedBy(pub User);

/// A signed-in person, by store token, by cookie or by a signed request. Anonymous requests get 401.
pub struct SignedIn(pub User);

impl FromRequestParts<Arc<AppState>> for SignedIn {
    type Rejection = Response;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        if let Some(SignedBy(u)) = parts.extensions.get() {
            return Ok(SignedIn(u.clone()));
        }
        let found = if let Some(t) = bearer_token(&parts.headers) {
            state.db.session_user(&hash(&t), SessionKind::Store)
        } else if let Some(t) = cookie_token(&parts.headers) {
            // state-changing requests with the cookie need the header a cross-site form can't send
            if parts.method != Method::GET && !has_csrf_header(&parts.headers) {
                return Err((StatusCode::FORBIDDEN, "missing x-xdcstore header").into_response());
            }
            state.db.session(&hash(&t)).map(|s| {
                s.filter(|s| s.kind != SessionKind::Store).map(|s| User {
                    role: s.plain_role(),
                    ..s.user
                })
            })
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

pub fn has_csrf_header(h: &HeaderMap) -> bool {
    h.get("x-xdcstore").is_some_and(|v| v == "1")
}

/// Someone with a staff role, signed in on this service's own pages (cookie only).
/// Every state-changing request must also carry the `x-xdcstore: 1` header, which a cross-site form
/// can't set, as a second guard next to the SameSite cookie.
async fn staff(parts: &Parts, state: &AppState, ok: fn(Role) -> bool) -> Result<Session, Response> {
    let s = match team(state, &parts.headers) {
        Team::In(s) => s,
        Team::SignedOut => return Err(StatusCode::UNAUTHORIZED.into_response()),
        Team::NoRole => {
            return Err((StatusCode::FORBIDDEN, "not allowed for your role").into_response());
        }
        Team::Confirm => return Err(needs_passkey("confirm")),
        Team::Add => return Err(needs_passkey("add")),
    };
    if !ok(s.user.role) {
        return Err((StatusCode::FORBIDDEN, "not allowed for your role").into_response());
    }
    if parts.method != Method::GET && !has_csrf_header(&parts.headers) {
        return Err((StatusCode::FORBIDDEN, "missing x-xdcstore header").into_response());
    }
    Ok(*s)
}

/// Reviews app submissions (and can do everything a moderator can).
pub struct Reviewer(pub User);
/// The same, as `lasting` wants it: for what changes who gets in.
pub struct RecentReviewer(pub User);
/// Moderates written reviews. Reviewers count as moderators too.
pub struct Moderator(pub User);

impl FromRequestParts<Arc<AppState>> for Reviewer {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, s: &Arc<AppState>) -> Result<Self, Response> {
        let r = staff(p, s, |r| r == Role::Reviewer).await?;
        Ok(Reviewer(r.user))
    }
}

impl FromRequestParts<Arc<AppState>> for RecentReviewer {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, s: &Arc<AppState>) -> Result<Self, Response> {
        let r = staff(p, s, |r| r == Role::Reviewer).await?;
        if s.cfg.staff_passkeys {
            lasting(&r, 0)?;
        }
        Ok(RecentReviewer(r.user))
    }
}

impl FromRequestParts<Arc<AppState>> for Moderator {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, s: &Arc<AppState>) -> Result<Self, Response> {
        staff(p, s, |r| matches!(r, Role::Moderator | Role::Reviewer))
            .await
            .map(|s| Moderator(s.user))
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
/// Somebody from the team who has passkeys needs one of them for this. Otherwise a role from the configuration would
/// come back at the next sign-in without them. The role is the stored one: a limited session shows none.
pub async fn delete_me(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    SignedIn(u): SignedIn,
) -> Response {
    let stored = st.db.user(u.id).ok().flatten().map(|u| u.role);
    let team = stored != Some(Role::User) || st.cfg.configured_role(&u.identity).is_some();
    if st.cfg.staff_passkeys
        && team
        && st
            .db
            .passkeys(u.id)
            .map_or(true, |p| p.iter().any(|k| k.team))
    {
        let here = bearer_token(&headers)
            .is_none()
            .then(|| cookie_session(&st, &headers))
            .flatten();
        let may = here.map_or_else(|| Err(needs_passkey("confirm")), |s| lasting(&s, 0));
        if let Err(res) = may {
            return res;
        }
    }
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
        .filter(|o| st.cfg.is_store_origin(o))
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
