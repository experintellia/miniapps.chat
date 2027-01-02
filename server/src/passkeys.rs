//! Passkeys (WebAuthn): a faster way to sign in for everyone, and what the team pages need from reviewers and
//! moderators next to their sign-in. Accounts are still made with Delta Chat or the Fediverse only.
//!
//! A passkey belongs to this service's domain (the host of XDCSTORE_PUBLIC_URL), so no other page, the store's
//! included, can ask for it. What it gives is a property of the session it was used in (`auth::team`).
//!
//! We ask the device to check that it's really the person (screen lock, PIN), but don't insist: 1Password's add-on
//! can't do it on every system, and then fails. Such a passkey counts like any other, for the team pages too. That
//! was decided knowingly: whoever has somebody's unlocked password manager is in. A passkey that was checked when it
//! was added needs that every time, and so do all from before this rule (`registration_policy`). `webauthn-rs`
//! always insists, so this uses the core below it.
//!
//! - The **first** passkey of an account needs a full sign-in on /login that is only minutes old. One through MiAuth
//!   isn't full, because somebody could have been tricked into it, and a passkey would stay.
//! - Every **other** change (another passkey, removing one) needs a passkey used minutes ago. Without a role a full
//!   sign-in from minutes ago is enough too, so a person can always throw out a passkey somebody else has added.
//! - For the **team** (a role, stored or from the configuration) that isn't enough, and their last passkey stays. They
//!   have a backup code, shown once: after a full sign-in it allows adding one new passkey. Without it, whoever
//!   runs the server can start over: `xdcstore reset-passkeys <identity>`.
//! - A passkey from **before the role** doesn't open the team pages (`PasskeyRow::team`): somebody could have added it
//!   to an account they had for a moment, and waited. It counts once it was used where a new one could be added, so
//!   for the first one after a full sign-in. Until then it is removed like one of somebody without a role.

use crate::AppState;
use crate::auth::{self, needs_passkey};
use crate::config::Config;
use crate::db::{PasskeyRow, Role, Session, SessionKind, User};
use crate::limits::ClientIp;
use crate::login;
use axum::Json;
use axum::extract::{FromRequestParts, Path, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts};
use axum::response::{IntoResponse, Response};
use rand::RngCore;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use webauthn_rs::prelude::{
    Passkey, PublicKeyCredential, RegisterPublicKeyCredential, Url, Uuid, WebauthnError,
};
use webauthn_rs_core::WebauthnCore;
use webauthn_rs_core::proto::{
    AuthenticationState, Credential, CredentialID, RegistrationState, RequestChallengeResponse,
    UserVerificationPolicy,
};

/// How long a question to the browser can be answered.
const ASKED_TTL: Duration = Duration::from_secs(5 * 60);
const MAX_PASSKEYS: usize = 10;
const MAX_NAME: usize = 60;
const UNCHECKED: &str = "This passkey needs its PIN, fingerprint or screen lock here, and that was missing. Please try again.";
/// How many sign-ins with a passkey can be open at once.
const MAX_SIGNINS: usize = 10_000;
/// Ties such a sign-in to the browser that started it.
const SIGNIN_COOKIE: &str = "xs_passkey";

enum Asked {
    Add(Box<RegistrationState>),
    Confirm(Box<AuthenticationState>),
}

pub struct Passkeys {
    /// None if this service's address can't have passkeys (no https, or an IP address).
    webauthn: Option<WebauthnCore>,
    /// The open question of each session, by its hash. Each can be answered once.
    asked: Mutex<HashMap<String, (Asked, Instant)>>,
    /// The same for signing in, by the hash of SIGNIN_COOKIE.
    signins: Mutex<HashMap<String, (AuthenticationState, Instant)>>,
}

impl Passkeys {
    pub fn new(cfg: &Config) -> Self {
        let webauthn = build(cfg);
        if cfg.staff_passkeys && webauthn.is_none() {
            tracing::warn!(
                "the team pages stay closed: passkeys need XDCSTORE_PUBLIC_URL with https and a domain name (or http://localhost)"
            );
        }
        Self {
            webauthn,
            asked: Default::default(),
            signins: Default::default(),
        }
    }

    /// Whether this server's address can have passkeys.
    pub fn work(&self) -> bool {
        self.webauthn.is_some()
    }

    fn ask(&self, session: &str, q: Asked) {
        let mut m = self.asked.lock().unwrap();
        m.retain(|_, (_, at)| at.elapsed() < ASKED_TTL);
        m.insert(session.to_string(), (q, Instant::now()));
    }

    fn take(&self, session: &str) -> Option<Asked> {
        let (q, at) = self.asked.lock().unwrap().remove(session)?;
        (at.elapsed() < ASKED_TTL).then_some(q)
    }
}

fn build(cfg: &Config) -> Option<WebauthnCore> {
    let url = Url::parse(&cfg.base_url()).ok()?;
    let host = url.domain()?.to_string();
    if url.scheme() != "https" && host != "localhost" {
        return None;
    }
    Some(core(&cfg.store_name, &host, url))
}

/// Exactly this address, without other ports or names below it.
fn core(name: &str, host: &str, url: Url) -> WebauthnCore {
    let exact = Some(false);
    WebauthnCore::new_unsafe_experts_only(name, host, vec![url], ASKED_TTL, exact, exact)
}

/// The question for adding a passkey, like most sites ask it: password managers are only tried with the usual ones.
fn ask_new(
    w: &WebauthnCore,
    handle: Uuid,
    label: &str,
    have: Vec<CredentialID>,
) -> Result<(serde_json::Value, RegistrationState), WebauthnError> {
    let b = w
        .new_challenge_register_builder(handle.as_bytes(), label, label)?
        .user_verification_policy(UserVerificationPolicy::Preferred)
        .exclude_credentials(Some(have));
    let (q, state) = w.generate_challenge_register(b)?;
    let q = serde_json::to_value(q)?;
    Ok((usual(q), state))
}

/// The question for using one of `keys`, or any if it is empty.
fn ask_used(
    w: &WebauthnCore,
    keys: Vec<Passkey>,
) -> Result<(RequestChallengeResponse, AuthenticationState), WebauthnError> {
    let known = !keys.is_empty();
    let creds: Vec<Credential> = keys.into_iter().map(Into::into).collect();
    let strict = |c: &Credential| c.registration_policy == UserVerificationPolicy::Required;
    // where every one needs the check anyway, the browser should know
    let policy = if known && creds.iter().all(strict) {
        UserVerificationPolicy::Required
    } else {
        UserVerificationPolicy::Preferred
    };
    let b = w.new_challenge_authenticate_builder(creds, Some(policy))?;
    w.generate_challenge_authenticate(b.allow_backup_eligible_upgrade(known))
}

/// Somebody with a cookie session of any kind, before the passkey.
pub struct Member(Session);

/// Whether the strict rules count: the account has a role, or gets one from the configuration at its next sign-in.
pub fn in_team(st: &AppState, u: &User) -> bool {
    u.role != Role::User || st.cfg.configured_role(&u.identity).is_some()
}

impl FromRequestParts<Arc<AppState>> for Member {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, st: &Arc<AppState>) -> Result<Self, Response> {
        let Some(s) = auth::cookie_session(st, &p.headers) else {
            return Err(no(StatusCode::UNAUTHORIZED, "Please sign in first."));
        };
        if p.method != Method::GET {
            if !auth::has_csrf_header(&p.headers) {
                return Err(no(StatusCode::FORBIDDEN, "missing x-xdcstore header"));
            }
            if !st.limits.passkeys.take(Some(s.user.id)) {
                return Err(no(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Too many tries. Please wait an hour.",
                ));
            }
        }
        Ok(Self(s))
    }
}

fn no(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}

fn broken(e: impl std::fmt::Display) -> Response {
    tracing::error!("passkeys: {e}");
    no(
        StatusCode::INTERNAL_SERVER_ERROR,
        "That didn't work. Please try again.",
    )
}

fn webauthn(st: &AppState) -> Result<&WebauthnCore, Response> {
    st.passkeys.webauthn.as_ref().ok_or_else(|| {
        no(
            StatusCode::SERVICE_UNAVAILABLE,
            "Passkeys don't work at this server's address. Whoever runs the server finds the reason in its log.",
        )
    })
}

fn keys(rows: &[PasskeyRow]) -> Vec<Passkey> {
    rows.iter()
        .filter_map(|r| serde_json::from_str(&r.data).ok())
        .collect()
}

/// What allows adding a passkey now. `extra` seconds on top for the answer to a question asked in time.
/// `rows`: the account's passkeys.
fn may_add(s: &Session, team: bool, rows: &[PasskeyRow], extra: i64) -> Result<(), Response> {
    let none = !rows.iter().any(|r| r.team || !team);
    if none || !team {
        return if s.just_signed_in(extra) || (!team && !none && s.any_passkey_recent(extra)) {
            Ok(())
        } else if !none {
            Err(needs_passkey("confirm"))
        } else {
            let text = "Please sign in again first.";
            let body = Json(json!({ "error": text, "sign_in": true }));
            Err((StatusCode::FORBIDDEN, body).into_response())
        };
    }
    if s.backup_recent(extra) {
        return Ok(());
    }
    auth::lasting(s, extra)
}

/// The session goes on with a new token, now with the passkey. `save` gets its hash, and says whether that worked.
fn confirmed(
    st: &AppState,
    s: &Session,
    body: serde_json::Value,
    save: impl FnOnce(&str) -> anyhow::Result<bool>,
) -> Response {
    let token = auth::random_token();
    match save(&auth::hash(&token)) {
        Ok(true) => {}
        Ok(false) => return no(StatusCode::UNAUTHORIZED, "Please sign in first."),
        Err(e) => return broken(e),
    }
    match auth::session_cookie(st, &token, s.expires_at - crate::db::now()) {
        Ok(c) => ([(header::SET_COOKIE, c)], Json(body)).into_response(),
        Err(e) => broken(e),
    }
}

/// GET /api/passkeys: this account's passkeys, and what the session may do.
pub async fn list(State(st): State<Arc<AppState>>, Member(s): Member) -> Response {
    let rows = match st.db.passkeys(s.user.id) {
        Ok(r) => r,
        Err(e) => return broken(e),
    };
    let shown: Vec<_> = rows
        .iter()
        .map(|r| json!({ "id": r.id, "name": r.name, "created_at": r.created_at, "used_at": r.used_at, "alone": r.alone, "team": r.team }))
        .collect();
    let team = in_team(&st, &s.user);
    Json(json!({
        "works": st.passkeys.work(),
        "team": team,
        // their kind of sign-in is never a full one (see the top)
        "never": s.kind == SessionKind::LimitedCookie && !s.from_store,
        "passkeys": shown,
        "open": s.passkey_ok(),
        "can_add": may_add(&s, team, &rows, 0).is_ok(),
        "just_signed_in": s.just_signed_in(0),
        "backup": st.db.has_backup_code(s.user.id).unwrap_or(false),
        "name": s.user.name,
        "role": s.user.role,
    }))
    .into_response()
}

/// What most sites ask and the library doesn't. What is checked in the answer stays the same.
fn usual(mut question: serde_json::Value) -> serde_json::Value {
    let q = &mut question["publicKey"];
    if let Some(algs) = q["pubKeyCredParams"].as_array_mut() {
        algs.sort_by_key(|a| a["alg"] != -7); // ES256 is the one everything can do
    }
    q["authenticatorSelection"]["residentKey"] = json!("preferred");
    q["extensions"] = json!({ "credProps": true });
    question
}

/// POST /api/passkeys/add: the question for navigator.credentials.create().
pub async fn add_start(State(st): State<Arc<AppState>>, Member(s): Member) -> Response {
    let (w, rows) = match (webauthn(&st), st.db.passkeys(s.user.id)) {
        (Ok(w), Ok(r)) => (w, r),
        (Err(res), _) => return res,
        (_, Err(e)) => return broken(e),
    };
    if let Err(res) = may_add(&s, in_team(&st, &s.user), &rows, 0) {
        return res;
    }
    if rows.len() >= MAX_PASSKEYS {
        return no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "That's the most passkeys an account can have. Remove one first.",
        );
    }
    let handle = match st
        .db
        .passkey_handle(s.user.id, &Uuid::new_v4().to_string())
        .and_then(|h| Ok(Uuid::parse_str(&h)?))
    {
        Ok(h) => h,
        Err(e) => return broken(e),
    };
    // what the device lists the passkey under
    let label = match (auth::handle(&s.user.identity), s.user.name.trim()) {
        (h, _) if !h.is_empty() => h,
        (_, n) if !n.is_empty() => n.to_string(),
        _ => "Delta Chat account".into(),
    };
    // a key that can't sign in by itself may be added again, to make it one that can
    let alone: Vec<_> = rows.into_iter().filter(|r| r.alone == Some(true)).collect();
    let have = keys(&alone).iter().map(|k| k.cred_id().clone()).collect();
    match ask_new(w, handle, &label, have) {
        Ok((question, state)) => {
            st.passkeys.ask(&s.hash, Asked::Add(Box::new(state)));
            Json(question).into_response()
        }
        Err(e) => broken(e),
    }
}

#[derive(Deserialize)]
pub struct Added {
    name: String,
    /// What the browser says about it (credProps); only for the list.
    #[serde(default)]
    alone: Option<bool>,
    credential: RegisterPublicKeyCredential,
}

/// POST /api/passkeys/add/finish: keeps the new passkey, which also counts as used. Answers {"backup_code"} if the
/// account has none.
pub async fn add_finish(
    State(st): State<Arc<AppState>>,
    Member(s): Member,
    Json(a): Json<Added>,
) -> Response {
    let w = match webauthn(&st) {
        Ok(w) => w,
        Err(res) => return res,
    };
    let Some(Asked::Add(state)) = st.passkeys.take(&s.hash) else {
        return no(StatusCode::GONE, "That took too long. Please try again.");
    };
    let have = match st.db.passkeys(s.user.id) {
        Ok(r) => r,
        Err(e) => return broken(e),
    };
    let team = in_team(&st, &s.user);
    if let Err(res) = may_add(&s, team, &have, ASKED_TTL.as_secs() as i64) {
        return res;
    }
    let (key, checked) = match w.register_credential(&a.credential, &state, None) {
        Ok(k) => (Passkey::from(k.clone()), k.user_verified),
        Err(e) => {
            tracing::info!("account {}: a passkey wasn't accepted: {e}", s.user.id);
            return no(
                StatusCode::UNPROCESSABLE_ENTITY,
                "This passkey can't be used here. Please try another one.",
            );
        }
    };
    let name = clean(&a.name).unwrap_or_else(|| "Passkey".into());
    let data = match serde_json::to_string(&key) {
        Ok(d) => d,
        Err(e) => return broken(e),
    };
    let first = team && !have.iter().any(|r| r.team);
    let id = hex::encode(key.cred_id().as_ref() as &[u8]);
    match st
        .db
        .add_passkey(s.user.id, (&id, &data, &name), (a.alone, team), first)
    {
        Ok(true) => tracing::info!("account {} added a passkey", s.user.id),
        Ok(false) => {
            return no(
                StatusCode::CONFLICT,
                "This passkey couldn't be added. Please reload the page.",
            );
        }
        Err(e) => return broken(e),
    }
    // everyone else has their usual sign-in
    let code = match team.then(|| first_backup(&st, s.user.id)).transpose() {
        Ok(c) => c.flatten(),
        Err(e) => return broken(e),
    };
    confirmed(&st, &s, json!({ "backup_code": code }), |new| {
        st.db.passkey_used(&s.hash, new, (team, checked))
    })
}

/// A passkey's name as it is kept.
fn clean(name: &str) -> Option<String> {
    let shown: String = name.chars().filter(|c| crate::shown_char(*c)).collect();
    let name: String = shown.trim().chars().take(MAX_NAME).collect();
    (!name.is_empty()).then(|| name.trim_end().to_string())
}

#[derive(Deserialize)]
pub struct Named {
    name: String,
}

/// PUT /api/passkeys/{id} {"name"}. It changes nothing about who gets in, so for the team a passkey used for
/// the team pages is enough, and for everyone else the sign-in.
pub async fn rename(
    State(st): State<Arc<AppState>>,
    Member(s): Member,
    Path(id): Path<i64>,
    Json(n): Json<Named>,
) -> Response {
    if in_team(&st, &s.user) && !s.passkey_ok() {
        return needs_passkey("confirm");
    }
    let Some(name) = clean(&n.name) else {
        return no(StatusCode::UNPROCESSABLE_ENTITY, "Please type a name.");
    };
    match st.db.rename_passkey(s.user.id, id, &name) {
        Ok(true) => Json(json!({ "name": name })).into_response(),
        Ok(false) => no(StatusCode::NOT_FOUND, "This passkey isn't there anymore."),
        Err(e) => broken(e),
    }
}

/// A backup code if the account has none.
fn first_backup(st: &AppState, user: i64) -> anyhow::Result<Option<String>> {
    (!st.db.has_backup_code(user)?)
        .then(|| make_backup(st, user))
        .transpose()
}

/// POST /api/passkeys/confirm: the question for navigator.credentials.get().
pub async fn confirm_start(State(st): State<Arc<AppState>>, Member(s): Member) -> Response {
    let (w, rows) = match (webauthn(&st), st.db.passkeys(s.user.id)) {
        (Ok(w), Ok(r)) => (w, r),
        (Err(res), _) => return res,
        (_, Err(e)) => return broken(e),
    };
    // for the team only one that opens their pages, or may do so from now on
    let team = in_team(&st, &s.user);
    let any = !team || may_add(&s, team, &rows, 0).is_ok();
    let rows: Vec<_> = rows.into_iter().filter(|r| any || r.team).collect();
    if rows.is_empty() {
        return needs_passkey("add");
    }
    match ask_used(w, keys(&rows)) {
        Ok((question, state)) => {
            st.passkeys.ask(&s.hash, Asked::Confirm(Box::new(state)));
            Json(question).into_response()
        }
        Err(e) => broken(e),
    }
}

/// POST /api/passkeys/confirm/finish: opens the team pages for this session.
pub async fn confirm_finish(
    State(st): State<Arc<AppState>>,
    Member(s): Member,
    Json(c): Json<PublicKeyCredential>,
) -> Response {
    let w = match webauthn(&st) {
        Ok(w) => w,
        Err(res) => return res,
    };
    let Some(Asked::Confirm(state)) = st.passkeys.take(&s.hash) else {
        return no(StatusCode::GONE, "That took too long. Please try again.");
    };
    let wrong = || {
        no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "That passkey didn't work. Please try again.",
        )
    };
    let used = match w.authenticate_credential(&c, &state) {
        Ok(r) => r,
        Err(WebauthnError::UserNotVerified) => {
            return no(StatusCode::UNPROCESSABLE_ENTITY, UNCHECKED);
        }
        Err(e) => {
            tracing::info!("account {}: a passkey didn't work: {e}", s.user.id);
            return wrong();
        }
    };
    // only this account's own, as they are now: one may have been removed since the question
    let rows = match st.db.passkeys(s.user.id) {
        Ok(r) => r,
        Err(e) => return broken(e),
    };
    let found = rows.iter().find_map(|r| {
        let k: Passkey = serde_json::from_str(&r.data).ok()?;
        (k.cred_id() == used.cred_id()).then_some((r.id, r.team, k))
    });
    let Some((id, counts, mut key)) = found else {
        return wrong();
    };
    let team = in_team(&st, &s.user);
    let count = team && !counts;
    if count && may_add(&s, team, &rows, ASKED_TTL.as_secs() as i64).is_err() {
        return wrong();
    }
    key.update_credential(&used);
    let data = match serde_json::to_string(&key) {
        Ok(d) => d,
        Err(e) => return broken(e),
    };
    let code = match count.then(|| first_backup(&st, s.user.id)).transpose() {
        Ok(c) => c.flatten(),
        Err(e) => return broken(e),
    };
    confirmed(&st, &s, json!({ "backup_code": code }), |new| {
        st.db.passkey_confirmed(
            (s.user.id, id, &data),
            (count, used.user_verified()),
            &s.hash,
            new,
        )
    })
}

fn signin_cookie(st: &AppState, value: &str, ttl: u64) -> HeaderValue {
    let secure = if st.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{SIGNIN_COOKIE}={value}; Path=/api/passkeys; HttpOnly; SameSite=Strict; Max-Age={ttl}{secure}"
    ))
    .expect("hex is a valid header value")
}

/// POST /api/passkeys/signin: the question for signing in with a passkey alone. It names no account.
pub async fn signin_start(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    ip: ClientIp,
) -> Response {
    let w = match webauthn(&st) {
        Ok(w) => w,
        Err(res) => return res,
    };
    if !auth::has_csrf_header(&headers) {
        return no(StatusCode::FORBIDDEN, "missing x-xdcstore header");
    }
    if !login::allowed(&st, ip) {
        return no(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many sign-ins from here. Try again in 15 minutes.",
        );
    }
    let (question, state) = match ask_used(w, Vec::new()) {
        Ok(q) => q,
        Err(e) => return broken(e),
    };
    let token = auth::random_token();
    {
        let mut m = st.passkeys.signins.lock().unwrap();
        m.retain(|_, (_, at)| at.elapsed() < ASKED_TTL);
        if m.len() >= MAX_SIGNINS {
            return no(
                StatusCode::SERVICE_UNAVAILABLE,
                "Too many people are signing in. Please try again in a few minutes.",
            );
        }
        m.insert(auth::hash(&token), (state, Instant::now()));
    }
    let cookie = signin_cookie(&st, &token, ASKED_TTL.as_secs());
    ([(header::SET_COOKIE, cookie)], Json(question)).into_response()
}

#[derive(Deserialize)]
pub struct SignIn {
    next: String,
    credential: PublicKeyCredential,
}

/// The passkey `c` was made with, its account, and whether the device checked the person, if it is one of ours and the
/// answer is right.
fn who(
    st: &AppState,
    w: &WebauthnCore,
    c: &PublicKeyCredential,
    state: &AuthenticationState,
) -> Option<(User, i64, Passkey, bool)> {
    let cred_id = c.get_credential_id();
    let handle = Uuid::from_slice(c.get_user_unique_id()?).ok()?;
    let user = st.db.by_passkey_handle(&handle.to_string()).ok()??;
    // only among this account's own
    let (id, mut key) = st.db.passkeys(user.id).ok()?.iter().find_map(|r| {
        let k: Passkey = serde_json::from_str(&r.data).ok()?;
        (k.cred_id().as_ref() as &[u8] == cred_id).then_some((r.id, k))
    })?;
    let used = w
        .authenticate_single_credential(c, state, &key.clone().into())
        .ok()?;
    key.update_credential(&used);
    Some((user, id, key, used.user_verified()))
}

/// POST /api/passkeys/signin/finish: a full sign-in on this service's pages, with the passkey already used. Answers
/// {"url"}, where to go on.
pub async fn signin_finish(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(q): Json<SignIn>,
) -> Response {
    let w = match webauthn(&st) {
        Ok(w) => w,
        Err(res) => return res,
    };
    if !auth::has_csrf_header(&headers) {
        return no(StatusCode::FORBIDDEN, "missing x-xdcstore header");
    }
    let open = auth::cookie(&headers, SIGNIN_COOKIE)
        .and_then(|t| st.passkeys.signins.lock().unwrap().remove(&auth::hash(&t)))
        .filter(|(_, at)| at.elapsed() < ASKED_TTL);
    let Some((state, _)) = open else {
        return no(StatusCode::GONE, "That took too long. Please try again.");
    };
    // the same answer whatever was wrong, so it tells nothing about accounts
    let unknown = || {
        no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "This passkey doesn't sign in here. Maybe it was removed, or it is now shared between your devices. Please sign in another way.",
        )
    };
    let Some((user, id, key, checked)) = who(&st, w, &q.credential, &state) else {
        return unknown();
    };
    let browser = auth::browser_of(&headers);
    let token = auth::random_token();
    let role = st.cfg.configured_role(&user.identity).unwrap_or(Role::User);
    let old = auth::cookie_session(&st, &headers).map(|s| s.hash);
    let started = serde_json::to_string(&key)
        .map_err(Into::into)
        .and_then(|data| {
            let hash = auth::hash(&token);
            let sessions = (old.as_deref(), hash.as_str(), auth::COOKIE_TTL);
            st.db
                .passkey_signin((user.id, id, &data), checked, role, sessions, &browser)
        })
        .and_then(|u| Ok((u, auth::session_cookie(&st, &token, auth::COOKIE_TTL)?)));
    let (user, cookie) = match started {
        Ok((Some(u), c)) => (u, c),
        Ok((None, _)) => return unknown(),
        Err(e) => return broken(e),
    };
    tracing::info!(
        "signed in with a passkey: account {} ({})",
        user.id,
        user.role.as_str()
    );
    let next = login::local_path(&q.next).unwrap_or("/");
    let url = if next.starts_with("/auth/session?") {
        next.to_string() // back to the store
    } else {
        login::page_after(&st, user.role, next)
    };
    let mut res = Json(json!({ "url": url })).into_response();
    for c in [
        cookie,
        auth::browser_cookie(&st, &browser),
        signin_cookie(&st, "", 0),
    ] {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    res
}

/// DELETE /api/passkeys/{id}
pub async fn remove(
    State(st): State<Arc<AppState>>,
    Member(s): Member,
    Path(id): Path<i64>,
) -> Response {
    let team = in_team(&st, &s.user);
    let rows = match st.db.passkeys(s.user.id) {
        Ok(r) => r,
        Err(e) => return broken(e),
    };
    let counts = rows.iter().any(|r| r.id == id && r.team);
    // one from before the role goes like one of somebody without a role
    let easy = s.just_signed_in(0) || (!team && s.any_passkey_recent(0));
    let may = if team {
        auth::lasting(&s, 0)
    } else {
        Err(needs_passkey("confirm"))
    };
    let strict = team && may.is_err();
    if let Err(res) = may
        && !(easy && !(team && counts))
    {
        return res;
    }
    match st.db.remove_passkey(s.user.id, id, &s.hash, (team, strict)) {
        Ok(true) => {
            tracing::info!("account {} removed a passkey", s.user.id);
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(false) => no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Your only passkey for the team pages can't be removed. Add another one first.",
        ),
        Err(e) => broken(e),
    }
}

/// 32 letters and digits (160 bits) without the ones that look alike, in groups of four.
fn backup_code() -> String {
    const SIGNS: &[u8; 32] = b"abcdefghjkmnpqrstuvwxyz023456789";
    let mut raw = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut raw);
    let all: Vec<u8> = raw.iter().map(|b| SIGNS[(b % 32) as usize]).collect();
    all.chunks(4)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect::<Vec<_>>()
        .join("-")
}

/// The code as it is compared, however somebody typed it.
fn backup_hash(code: &str) -> String {
    let plain: String = code.chars().filter(char::is_ascii_alphanumeric).collect();
    auth::hash(&plain.to_ascii_lowercase())
}

fn make_backup(st: &AppState, user: i64) -> anyhow::Result<String> {
    let code = backup_code();
    st.db.set_backup_code(user, &backup_hash(&code))?;
    Ok(code)
}

/// POST /api/passkeys/backup: a new backup code; the old one stops working.
pub async fn new_backup(State(st): State<Arc<AppState>>, Member(s): Member) -> Response {
    if let Err(res) = auth::lasting(&s, 0) {
        return res;
    }
    match make_backup(&st, s.user.id) {
        Ok(code) => {
            tracing::info!("account {} made a new backup code", s.user.id);
            Json(json!({ "backup_code": code })).into_response()
        }
        Err(e) => broken(e),
    }
}

#[derive(Deserialize)]
pub struct Backup {
    code: String,
}

/// POST /api/passkeys/backup/use {"code"}: this session may then add one passkey.
pub async fn use_backup(
    State(st): State<Arc<AppState>>,
    Member(s): Member,
    Json(b): Json<Backup>,
) -> Response {
    if !s.just_signed_in(0) {
        let body = Json(json!({ "error": "Please sign in again first.", "sign_in": true }));
        return (StatusCode::FORBIDDEN, body).into_response();
    }
    match st
        .db
        .use_backup_code(s.user.id, &backup_hash(&b.code), &s.hash)
    {
        Ok(true) => {
            tracing::info!("account {} used its backup code", s.user.id);
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(false) => no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "That's not your current backup code.",
        ),
        Err(e) => broken(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{Db, Profile, SessionKind, now};

    #[test]
    fn backup_codes() {
        let c = backup_code();
        assert_eq!(c.len(), 39);
        assert_ne!(c, backup_code());
        let typed = format!(" {} ", c.to_uppercase().replace('-', " "));
        assert_eq!(backup_hash(&typed), backup_hash(&c));
    }

    fn db() -> (Db, i64) {
        let db = Db::memory().unwrap();
        let p = Profile {
            identity: "fedi:@rey@social.example",
            name: "Rey",
            instance: "social.example",
            account_created_at: None,
            post_count: None,
        };
        let u = db.login_user(&p, Role::Reviewer).unwrap();
        (db, u.id)
    }

    /// Passkeys as `may_add` sees them: whether each opens the team pages.
    fn some(team: &[bool]) -> Vec<PasskeyRow> {
        let row = |&team| PasskeyRow {
            id: 1,
            name: String::new(),
            created_at: 0,
            used_at: None,
            data: String::new(),
            alone: None,
            team,
        };
        team.iter().map(row).collect()
    }

    #[test]
    fn names() {
        assert_eq!(clean("  My\n key ").as_deref(), Some("My key"));
        assert_eq!(clean(" \u{200e} "), None);
        assert_eq!(clean(&"é".repeat(99)).unwrap().chars().count(), MAX_NAME);
        let (db, u) = db();
        assert!(
            db.add_passkey(u, ("a", "{}", "Key"), (None, true), true)
                .unwrap()
        );
        let id = db.passkeys(u).unwrap()[0].id;
        assert!(!db.rename_passkey(u + 1, id, "x").unwrap(), "not theirs");
        assert!(db.rename_passkey(u, id, "Blue one").unwrap());
        assert_eq!(db.passkeys(u).unwrap()[0].name, "Blue one");
    }

    #[test]
    fn who_may_add_a_passkey() {
        let (db, u) = db();
        for (h, kind, ok) in [
            ("full", SessionKind::Cookie, true),
            ("limited", SessionKind::LimitedCookie, false),
            ("store", SessionKind::Store, false),
        ] {
            db.create_session(h, u, kind, 3600).unwrap();
            let s = db.session(h).unwrap().unwrap();
            let may = |team, keys: &[bool]| may_add(&s, team, &some(keys), 0).is_ok();
            assert_eq!(may(true, &[]), ok, "{h}");
            assert_eq!(may(false, &[]), ok, "{h}");
            assert_eq!(may(false, &[false]), ok, "{h}");
            // one from before the role is like none
            assert_eq!(may(true, &[false]), ok, "{h}");
            // with a passkey there already, a sign-in alone is never enough for the team
            assert!(!may(true, &[true]) && !may(true, &[false, true]), "{h}");
        }
        let mut s = db.session("full").unwrap().unwrap();
        s.by_passkey = true;
        assert!(may_add(&s, true, &[], 0).is_err(), "not a full sign-in");
        s.by_passkey = false;
        s.created_at = now() - auth::RECENT;
        for (team, have) in [(true, vec![]), (false, vec![]), (false, vec![false])] {
            assert!(may_add(&s, team, &some(&have), 0).is_err(), "too long ago");
        }
        (s.passkey_at, s.passkey_team) = (Some(now()), false);
        assert!(may_add(&s, false, &some(&[false]), 0).is_ok());
        assert!(may_add(&s, true, &some(&[true]), 0).is_err());
        db.set_backup_code(u, "h").unwrap();
        assert!(!db.use_backup_code(u, "x", "full").unwrap());
        assert!(db.use_backup_code(u, "h", "full").unwrap());
        assert!(!db.use_backup_code(u, "h", "full").unwrap(), "once");
        let s = db.session("full").unwrap().unwrap();
        assert!(may_add(&s, true, &some(&[true]), 0).is_ok());
        // the permission goes with the first passkey
        assert!(db.passkey_used("full", "new", (true, true)).unwrap());
        assert!(db.session("full").unwrap().is_none(), "the old token ended");
        let s = db.session("new").unwrap().unwrap();
        assert!(s.passkey_ok() && !s.backup_recent(0));
        // one without the device's check opens the pages, and changes passkeys only next to a new full sign-in
        db.passkey_used("new", "new", (true, false)).unwrap();
        let mut s = db.session("new").unwrap().unwrap();
        let may = |s: &Session| may_add(s, true, &some(&[true]), 0).is_ok();
        assert!(s.passkey_ok() && may(&s));
        s.created_at = now() - auth::RECENT;
        assert!(s.passkey_ok() && !may(&s));
        s.passkey_checked = true;
        assert!(may(&s));
    }

    #[test]
    fn signing_in_with_one() {
        let (db, u) = db();
        let old = (None, false);
        assert!(db.add_passkey(u, ("a", "{}", "Mac"), old, false).unwrap());
        let k = db.passkeys(u).unwrap()[0].id;
        db.create_session_in("was", u, SessionKind::Cookie, 60, Some("B"))
            .unwrap();
        let sign_in = |key, new| {
            let sessions = (Some("was"), new, 60);
            db.passkey_signin((u, key, "{}"), true, Role::Reviewer, sessions, "B")
                .unwrap()
        };
        assert!(sign_in(k + 1, "x").is_none() && db.session("was").unwrap().is_some());
        assert_eq!(sign_in(k, "s").unwrap().role, Role::Reviewer);
        assert!(db.session("was").unwrap().is_none());
        let s = db.session("s").unwrap().unwrap();
        // not a full sign-in, and a passkey from before the role opens nothing
        assert!(!s.just_signed_in(0) && !s.passkey_ok() && s.any_passkey_recent(0));
        assert!(db.passkeys_since().unwrap().is_empty());
        // used where it may count from now on
        let used = |count, new| {
            db.passkey_confirmed((u, k, "{}"), (count, true), "s", new)
                .unwrap()
        };
        assert!(used(true, "t"));
        assert!(!used(true, "x"), "that session is gone");
        assert!(db.session("t").unwrap().unwrap().passkey_ok());
        assert!(sign_in(k, "n").is_some());
        assert!(db.session("n").unwrap().unwrap().passkey_ok());
        db.reset_passkeys("fedi:@rey@social.example").unwrap();
        assert!(sign_in(k, "late").is_none(), "removed meanwhile");
        assert!(db.session("late").unwrap().is_none());
    }

    #[test]
    fn asks_like_other_sites() {
        let url = Url::parse("https://api.store.example").unwrap();
        let w = core("Store", "api.store.example", url);
        let (q, _) = ask_new(&w, Uuid::new_v4(), "a", Vec::new()).unwrap();
        let q = &q["publicKey"];
        assert_eq!(q["pubKeyCredParams"][0]["alg"], -7);
        assert!(q["pubKeyCredParams"].as_array().unwrap().len() > 1);
        assert_eq!(
            q["authenticatorSelection"],
            json!({ "residentKey": "preferred", "requireResidentKey": false, "userVerification": "preferred" })
        );
        assert_eq!(q["extensions"], json!({ "credProps": true }));
    }

    #[test]
    fn first_last_and_reset() {
        let (db, u) = db();
        let add = |id, team, first| {
            db.add_passkey(u, (id, "{}", "Key"), (Some(true), team), first)
                .unwrap()
        };
        let (team, only_others) = ((true, false), (true, true));
        assert!(add("before", false, false) && add("a", true, true));
        assert!(!add("b", true, true), "not the first");
        let ids = || -> Vec<_> { db.passkeys(u).unwrap().iter().map(|k| k.id).collect() };
        let (before, a) = (ids()[0], ids()[1]);
        let remove = |id, how| db.remove_passkey(u, id, "s", how).unwrap();
        db.create_session_in("s", u, SessionKind::Cookie, 60, Some("B"))
            .unwrap();
        assert!(!remove(a, team), "the only one for the team pages");
        assert!(add("b", true, false));
        assert!(!remove(a, only_others), "needs a passkey");
        // the store in the same browser, and two somewhere else
        db.create_session("t", u, SessionKind::Cookie, 60).unwrap();
        for (h, b) in [("here", "B"), ("there", "C")] {
            db.create_session_in(h, u, SessionKind::Store, 60, Some(b))
                .unwrap();
        }
        assert!(
            !db.remove_passkey(u + 1, a, "s", team).unwrap(),
            "not theirs"
        );
        assert!(remove(before, only_others));
        let on = |h| db.session(h).unwrap().is_some();
        assert!(on("s") && on("here") && !on("t") && !on("there"));
        db.passkey_used("s", "s", (true, true)).unwrap();
        assert!(remove(a, team));
        assert!(db.session("s").unwrap().unwrap().passkey_ok());
        // the last one, without a role: then none counts as used anymore
        assert!(remove(ids()[0], (false, false)));
        assert!(!db.session("s").unwrap().unwrap().passkey_ok());
        assert!(add("c", true, true));
        // kept although unused: the configuration would give the role back, without the passkeys
        assert!(db.unused_accounts(now() + 10).unwrap().is_empty());
        let n = db.reset_passkeys("fedi:@rey@social.example").unwrap();
        assert_eq!(n, Some(1));
        assert!(db.session("s").unwrap().is_none());
        assert_eq!(db.reset_passkeys("fedi:@no@social.example").unwrap(), None);
    }
}
