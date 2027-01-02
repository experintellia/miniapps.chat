//! Signing in where the sign-in can't come back to: the store inside Delta Chat's app picker on iPhones.
//! Every address that isn't the store's opens in the browser there, so the browser would end up signed in and
//! the picker not. Instead, the person gets a six-digit code and types it into the store that asked.
//!
//! - **Delta Chat**: we talk to the loginbot in the place of a browser. The store opens the bot's invite link,
//!   the bot sends its code into the chat, and we pass on what the person types.
//! - **Fediverse**: the login runs in the browser as usual and ends on `/auth/code`, which shows a code of ours.
//!
//! A link of such a login can be passed on. So what it gives away is only the code, never the
//! sign-in: the code counts only together with the `secret`, which never leaves the store that started. To get
//! into somebody's account, a stranger would need to be told that code, which the page and the chat warn about.
//! Until the code is right, the answers don't tell whether anybody used the link.

use super::{PENDING_TTL, S, allowed, deltachat, urlencode};
use crate::AppState;
use crate::auth;
use crate::db::{Db, Profile, Role, User};
use crate::limits::ClientIp;
use anyhow::{Context, Result, bail};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::{Form, Json};
use rand::Rng;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

/// How many of these logins can be open at once.
const MAX: usize = 2000;
/// How long a code of ours is good for.
const CODE_TTL: Duration = Duration::from_secs(10 * 60);
/// How many codes can be tried per login.
const MAX_TRIES: u8 = 5;
/// Holds the random value under which this browser may see its code (see `code_page`).
const CODE_COOKIE: &str = "xs_code";

const EXPIRED: &str = "This sign-in has expired. Please start again.";

/// What a login waits for.
enum Step<'a> {
    /// Somebody has to sign in in the browser, with the link that holds this id.
    Browser { id: &'a str },
    /// Our session with the loginbot, and the `state` it was started with.
    Bot { cookie: &'a str, state: &'a str },
}

/// Who may type the code.
#[derive(Clone, Copy)]
pub enum By<'a> {
    /// Whoever has the secret we gave out. They get a store token.
    Secret(&'a str),
    /// The phone with the private half of this key, which has to be checked before this is made. It gets a session for
    /// signed requests and never a token, as the key isn't secret.
    Key(&'a str),
}

impl<'a> By<'a> {
    fn text(self) -> &'a str {
        match self {
            By::Secret(s) | By::Key(s) => s,
        }
    }
}

/// What typing a code came to.
enum Typed {
    Right(Box<User>),
    /// Also when there is no code yet. With how many tries are left.
    Wrong(u8),
    Expired,
    /// Only the bot knows, and how many tries are left if it says no.
    Bot {
        cookie: String,
        state: String,
        left: u8,
    },
}

/// What the page for the browser shows.
pub struct Shown {
    pub who: String,
    pub code: Option<String>,
}

/// The open logins. They are in the database, by the hash of their secret, because the service restarts with every
/// update and people take minutes to get a code.
pub struct Handoffs<'a>(pub &'a Db);

impl Handoffs<'_> {
    /// A new login, for `secret` or for a phone's public `key` (signed.rs). False while too many are open, or for a
    /// key that has one.
    fn open(&self, by: By, step: Step) -> Result<bool> {
        if self.full()? {
            return Ok(false);
        }
        let (link, bot) = match step {
            Step::Browser { id } => (Some(auth::hash(id)), None),
            Step::Bot { cookie, state } => (None, Some((cookie, state))),
        };
        let ttl = PENDING_TTL.as_secs() as i64;
        let signed = matches!(by, By::Key(_));
        self.0
            .open_handoff(&auth::hash(by.text()), ttl, link.as_deref(), bot, signed)
    }

    fn full(&self) -> Result<bool> {
        Ok(self.0.handoffs()? >= MAX)
    }

    /// Whether a login waits for somebody to sign in with this id.
    pub fn waits(&self, id: &str) -> Result<bool> {
        self.0.handoff_waits(&auth::hash(id))
    }

    /// Somebody signed in with the link. Returns the value for CODE_COOKIE. Only the first one counts, so
    /// nobody can swap the account behind a code. There is no code before they said that they want one: opening
    /// a link isn't enough, they may be signed in there already.
    fn signed_in(&self, id: &str, user: &User) -> Result<Option<String>> {
        let view = auth::random_token();
        let first = self
            .0
            .handoff_signed_in(&auth::hash(id), user.id, &auth::hash(&view))?;
        Ok(first.then_some(view))
    }

    /// The person wants the code. Asking again keeps it.
    fn make_code(&self, view: &str) -> Result<()> {
        let code = format!("{:06}", rand::thread_rng().gen_range(0..1_000_000));
        self.0
            .handoff_code(&auth::hash(view), &code, CODE_TTL.as_secs() as i64)
    }

    /// `view` lets their browser ask for the code and show it, also after a reload.
    fn shown(&self, view: &str) -> Result<Option<Shown>> {
        let found = self.0.handoff_seen_by(&auth::hash(view))?;
        Ok(found.map(|(user, code)| {
            let handle = auth::handle(&user.identity);
            Shown {
                who: if handle.is_empty() { user.name } else { handle },
                code,
            }
        }))
    }

    fn cancel(&self, view: &str) -> Result<()> {
        self.0.cancel_handoff(&auth::hash(view))
    }

    /// Every try counts before anything is compared, and in one go, so tries at the same time don't get around
    /// the limit.
    fn typed(&self, by: By, typed: &str) -> Result<Typed> {
        let (secret, signed) = (by.text(), matches!(by, By::Key(_)));
        let found = self.0.handoff_try(&auth::hash(secret), MAX_TRIES, signed)?;
        let Some(t) = found else {
            return Ok(Typed::Expired);
        };
        let left = MAX_TRIES.saturating_sub(t.tries);
        if let Some((cookie, state)) = t.bot {
            return Ok(Typed::Bot {
                cookie,
                state,
                left,
            });
        }
        if let Some((user, _)) = t.code.filter(|(_, code)| code == typed) {
            // only the first right one
            let user = match self.close(secret)? {
                true => self.0.user(user)?,
                false => None,
            };
            return Ok(user.map_or(Typed::Expired, |u| Typed::Right(Box::new(u))));
        }
        if left == 0 {
            self.close(secret)?;
        }
        Ok(Typed::Wrong(left))
    }

    /// Ends a login. True only for the first caller, so each one signs in once.
    fn close(&self, secret: &str) -> Result<bool> {
        self.0.close_handoff(&auth::hash(secret))
    }

    /// Keeps the loginbot's session going.
    fn keep(&self, secret: &str, new: &str) -> Result<()> {
        self.0.keep_handoff_cookie(&auth::hash(secret), new)
    }
}

/// Deletes the ones that ran out, also while nobody signs in.
pub async fn forget_expired(st: std::sync::Arc<AppState>) {
    loop {
        if let Err(e) = st.db.handoffs() {
            tracing::error!("expired sign-ins: {e:#}");
        }
        tokio::time::sleep(PENDING_TTL).await;
    }
}

pub fn no(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}

pub fn broken(e: anyhow::Error) -> Response {
    tracing::error!("a sign-in with a typed code: {e:#}");
    no(
        StatusCode::INTERNAL_SERVER_ERROR,
        "That didn't work. Please try again.",
    )
}

#[derive(Deserialize)]
pub struct Start {
    pub kind: String,
    pub instance: Option<String>,
}

/// POST /api/signin {"kind": "deltachat"} or {"kind": "fediverse", "instance": "…"}: answers
/// {"secret", "url"}. The store opens the url, keeps the secret and asks for the code.
pub async fn start(st: S, ip: ClientIp, Json(q): Json<Start>) -> Response {
    let secret = auth::random_token();
    match begin(&st, ip, &q, By::Secret(&secret)).await {
        Ok(url) => Json(json!({ "secret": secret, "url": url })).into_response(),
        Err(res) => res,
    }
}

/// Opens a login and gives the address to open for it.
pub async fn begin(st: &AppState, ip: ClientIp, q: &Start, by: By<'_>) -> Result<String, Response> {
    if !allowed(st, ip) {
        return Err(no(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many sign-ins from here. Try again in 15 minutes.",
        ));
    }
    let full = || {
        no(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many people are signing in right now. Please try again in a few minutes.",
        )
    };
    // before the bot makes a group for it
    let logins = Handoffs(&st.db);
    match logins.full() {
        Ok(false) => {}
        Ok(true) => return Err(full()),
        Err(e) => return Err(broken(e)),
    }
    let (id, cookie, state);
    let (step, url) = match q.kind.as_str() {
        "fediverse" => {
            id = auth::random_token();
            let url = format!(
                "{}/auth/fediverse?instance={}&handoff={id}",
                st.cfg.base_url(),
                urlencode(q.instance.as_deref().unwrap_or(""))
            );
            (Step::Browser { id: &id }, url)
        }
        "deltachat" if st.cfg.deltachat.is_none() => {
            return Err(no(
                StatusCode::NOT_FOUND,
                "Delta Chat login isn't set up on this server yet.",
            ));
        }
        "deltachat" => match invite(st).await {
            Ok((c, s, link)) => {
                (cookie, state) = (c, s);
                let step = Step::Bot {
                    cookie: &cookie,
                    state: &state,
                };
                (step, link)
            }
            Err(e) => {
                tracing::warn!("the login bot gave no invite link: {e:#}");
                return Err(no(
                    StatusCode::BAD_GATEWAY,
                    "Delta Chat sign-in doesn't work right now. Please try again in a few minutes.",
                ));
            }
        },
        _ => return Err(no(StatusCode::UNPROCESSABLE_ENTITY, "unknown kind")),
    };
    match logins.open(by, step) {
        Ok(true) => Ok(url),
        Ok(false) => Err(full()),
        Err(e) => Err(broken(e)),
    }
}

#[derive(Deserialize)]
pub struct Finish {
    secret: String,
    code: String,
}

/// POST /api/signin/finish {"secret", "code"}: answers {"token"}, a store token. Otherwise 403 with `tries_left`
/// for a wrong code, also when nobody has one yet, and 410 when it is too late.
pub async fn finish(st: S, Json(q): Json<Finish>) -> Response {
    let user = match who(&st, By::Secret(&q.secret), &q.code).await {
        Ok(u) => u,
        Err(res) => return res,
    };
    // a browser value of its own: signing out there ends this sign-in and no other
    match auth::start_store_session(&st, &user, &auth::random_token()) {
        Ok(token) => Json(json!({ "token": token })).into_response(),
        Err(e) => broken(e),
    }
}

/// Who signed in, if the code is right. That ends the login.
pub async fn who(st: &AppState, by: By<'_>, code: &str) -> Result<User, Response> {
    let code: String = code.chars().filter(char::is_ascii_digit).collect();
    if code.len() != 6 {
        return Err(no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "The code has 6 digits.",
        ));
    }
    match Handoffs(&st.db).typed(by, &code) {
        Err(e) => Err(broken(e)),
        Ok(Typed::Right(u)) => Ok(*u),
        Ok(Typed::Wrong(left)) => Err(wrong(left)),
        Ok(Typed::Expired) => Err(no(StatusCode::GONE, EXPIRED)),
        Ok(Typed::Bot {
            cookie,
            state,
            left,
        }) => match ask_bot(st, by.text(), cookie, &state, &code, left).await {
            Ok(Ok(u)) => Ok(u),
            Ok(Err(res)) => Err(res),
            Err(e) => {
                tracing::warn!("a code for the login bot: {e:#}");
                Err(no(
                    StatusCode::BAD_GATEWAY,
                    "Delta Chat sign-in didn't work. Please try again.",
                ))
            }
        },
    }
}

fn wrong(left: u8) -> Response {
    let error = if left > 0 {
        "That's not the right code. Please check it, and that you finished signing in."
    } else {
        "Too many wrong codes. Please start again."
    };
    let body = json!({ "error": error, "tries_left": left });
    (StatusCode::FORBIDDEN, Json(body)).into_response()
}

/// A login of the Fediverse kind is through: on to the page with the code.
pub fn hand_over(st: &AppState, id: &str, user: &User) -> Response {
    let to = Redirect::to("/auth/code");
    match Handoffs(&st.db).signed_in(id, user) {
        Ok(Some(view)) => ([(header::SET_COOKIE, code_cookie(st, &view))], to).into_response(),
        Ok(None) => to.into_response(),
        Err(e) => broken(e),
    }
}

fn code_cookie(st: &AppState, view: &str) -> HeaderValue {
    let secure = if st.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    let age = if view.is_empty() {
        0
    } else {
        PENDING_TTL.as_secs()
    };
    HeaderValue::from_str(&format!(
        "{CODE_COOKIE}={view}; Path=/auth/code; HttpOnly; SameSite=Lax; Max-Age={age}{secure}"
    ))
    .expect("hex is a valid header value")
}

/// GET /auth/code: the code for the browser that signed in. At an address of its own and not in the answer to
/// the callback, because phones load pages again that were in the background, and the callback works only once.
pub async fn code_page(st: S, headers: HeaderMap) -> Response {
    let shown = match auth::cookie(&headers, CODE_COOKIE).map(|v| Handoffs(&st.db).shown(&v)) {
        Some(Ok(s)) => s,
        Some(Err(e)) => return broken(e),
        None => None,
    };
    let mut res = crate::code_page(&st, shown, super::last_error(&headers));
    res.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_static("xs_error=; Path=/auth/code; HttpOnly; SameSite=Lax; Max-Age=0"),
    );
    res
}

/// The sign-in in the browser didn't work: the same page says why.
pub fn failed(msg: &str) -> Response {
    let cookie = format!(
        "{}={}; Path=/auth/code; HttpOnly; SameSite=Lax; Max-Age=60",
        super::ERROR_COOKIE,
        urlencode(msg)
    );
    ([(header::SET_COOKIE, cookie)], Redirect::to("/auth/code")).into_response()
}

#[derive(Deserialize)]
pub struct Answer {
    answer: String,
}

/// POST /auth/code with answer=yes: the person wants the code. Anything else: they didn't start this, and the
/// sign-in ends. SameSite=Lax keeps the cookie off other sites' forms, so only our page can answer.
pub async fn answer(st: S, headers: HeaderMap, Form(a): Form<Answer>) -> Response {
    let view = auth::cookie(&headers, CODE_COOKIE).unwrap_or_default();
    let to = Redirect::to("/auth/code");
    if a.answer == "yes" {
        return match Handoffs(&st.db).make_code(&view) {
            Ok(()) => to.into_response(),
            Err(e) => broken(e),
        };
    }
    if let Err(e) = Handoffs(&st.db).cancel(&view) {
        return broken(e);
    }
    ([(header::SET_COOKIE, code_cookie(&st, ""))], to).into_response()
}

// ---------- the loginbot, used in the place of a browser ----------

/// One request in our session with the bot: its answer and the session cookie from then on.
async fn bot(req: reqwest::RequestBuilder, cookie: &str) -> Result<(reqwest::Response, String)> {
    let mut req = req;
    if !cookie.is_empty() {
        req = req.header(header::COOKIE, cookie);
    }
    let res = req.send().await?;
    let new = res
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok()?.split(';').next())
        .next_back()
        .unwrap_or(cookie)
        .trim()
        .to_string();
    Ok((res, new))
}

fn there(res: reqwest::Response) -> Result<reqwest::Response> {
    if res.status().is_server_error() {
        bail!("the login bot is away: {}", res.status());
    }
    Ok(res)
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()?)
}

/// Starts a login at the bot: our session, its `state`, and the invite link for Delta Chat.
async fn invite(st: &AppState) -> Result<(String, String, String)> {
    let c = client()?;
    let state = auth::random_token();
    let (res, cookie) = bot(c.get(deltachat::authorize_url(st, &state)?), "").await?;
    if !res.status().is_success() {
        bail!("/authorize: {}", res.status());
    }
    let dc = st.cfg.deltachat.as_ref().context("not configured")?;
    let (res, cookie) = bot(c.get(format!("{}/requestQr", dc.url)), &cookie).await?;
    let v = super::net::json(res).await?;
    let link = v["link"].as_str().context("/requestQr: no link")?;
    // the store opens it, so nothing but an invite link gets through
    let ok = link.starts_with("https://i.delta.chat/")
        || link.to_ascii_lowercase().starts_with("openpgp4fpr:");
    if !ok {
        bail!("/requestQr: not an invite link");
    }
    Ok((cookie, state, link.to_string()))
}

/// Passes the code on to the bot. The outer error is for what shouldn't happen, the inner one is the answer to
/// give for what does.
async fn ask_bot(
    st: &AppState,
    secret: &str,
    cookie: String,
    state: &str,
    code: &str,
    left: u8,
) -> Result<Result<User, Response>> {
    let dc = st.cfg.deltachat.as_ref().context("not configured")?;
    let (c, logins) = (client()?, Handoffs(&st.db));
    // the bot answers a code before anyone joined like one that came too late
    // and while it restarts, a proxy may answer for it: that is no answer to the code
    let (res, cookie) = bot(c.get(format!("{}/checkStatus", dc.url)), &cookie).await?;
    let res = there(res)?;
    logins.keep(secret, &cookie)?;
    if super::net::json(res).await.unwrap_or_default()["waiting"] == Value::Bool(true) {
        if left == 0 {
            logins.close(secret)?;
        }
        return Ok(Err(wrong(left)));
    }
    let confirm = c
        .post(format!("{}/confirm", dc.url))
        .form(&[("code", code)]);
    let (res, cookie) = bot(confirm, &cookie).await?;
    let res = there(res)?;
    logins.keep(secret, &cookie)?;
    let v = super::net::json(res).await.unwrap_or_default();
    if v["success"] != Value::Bool(true) {
        let over = v["tries_left"].as_u64().is_none_or(|n| n == 0);
        // not when only the bot is done with it: the right code may have come twice, and the first is still at it
        if left == 0 {
            logins.close(secret)?;
        }
        return Ok(Err(if over && left > 0 {
            no(StatusCode::GONE, EXPIRED)
        } else {
            wrong(left)
        }));
    }
    if !logins.close(secret)? {
        return Ok(Err(no(StatusCode::GONE, EXPIRED)));
    }
    // like a browser that is sent back to us: the address has the code for /token
    let (res, _) = bot(c.get(deltachat::authorize_url(st, state)?), &cookie).await?;
    let to = res
        .headers()
        .get(header::LOCATION)
        .and_then(|l| l.to_str().ok())
        .context("/authorize: no way back")?;
    let to = reqwest::Url::parse(to)?;
    let param = |k: &str| to.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v);
    if param("state").as_deref() != Some(state) {
        bail!("/authorize: another login");
    }
    let code = param("code").context("/authorize: no code")?;
    let (fpr, name, confirmed) = deltachat::fingerprint(st, &code).await?;
    if !confirmed {
        bail!("this bot doesn't check codes");
    }
    let identity = format!("dc:{fpr}");
    let p = Profile {
        identity: &identity,
        name: &name,
        instance: "deltachat",
        account_created_at: None,
        post_count: None,
    };
    let role = st.cfg.configured_role(&identity).unwrap_or(Role::User);
    let user = st.db.login_user(&p, role)?;
    tracing::info!("signed in: account {} ({})", user.id, user.role.as_str());
    Ok(Ok(user))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn login(db: &Db) -> User {
        let p = Profile {
            identity: "fedi:@ann@social.example",
            name: "Ann",
            instance: "social.example",
            account_created_at: None,
            post_count: None,
        };
        db.login_user(&p, Role::User).unwrap()
    }

    fn open(h: &Handoffs, id: &str) -> String {
        let secret = auth::random_token();
        assert!(h.open(By::Secret(&secret), Step::Browser { id }).unwrap());
        secret
    }

    fn signed_in(h: &Handoffs) -> (String, String, String) {
        let secret = open(h, "x");
        let view = h.signed_in("x", &login(h.0)).unwrap().unwrap();
        let shown = || h.shown(&view).unwrap().unwrap();
        assert_eq!(shown().who, "@ann@social.example");
        assert!(shown().code.is_none(), "not before they asked for it");
        h.make_code(&view).unwrap();
        let code = shown().code.unwrap();
        h.make_code(&view).unwrap();
        assert_eq!(shown().code.unwrap(), code);
        (secret, view, code)
    }

    fn other(code: &str) -> String {
        format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
    }

    #[test]
    fn a_code_works_once_and_only_with_its_secret() {
        let db = Db::memory().unwrap();
        let h = Handoffs(&db);
        let (secret, view, code) = signed_in(&h);
        let typed = |secret: &str| h.typed(By::Secret(secret), &code).unwrap();
        // somebody else's login, such as the one of a person who was told this code
        let theirs = open(&h, "y");
        assert!(matches!(typed(&theirs), Typed::Wrong(4)));
        assert!(matches!(typed("nope"), Typed::Expired));
        assert!(matches!(typed(&secret), Typed::Right(u) if u.name == "Ann"));
        assert!(matches!(typed(&secret), Typed::Expired));
        assert!(h.shown(&view).unwrap().is_none());
    }

    #[test]
    fn five_tries() {
        let db = Db::memory().unwrap();
        let h = Handoffs(&db);
        let (secret, _, code) = signed_in(&h);
        for left in [4, 3, 2, 1, 0] {
            let t = h.typed(By::Secret(&secret), &other(&code)).unwrap();
            assert!(matches!(t, Typed::Wrong(n) if n == left));
        }
        assert!(matches!(
            h.typed(By::Secret(&secret), &code).unwrap(),
            Typed::Expired
        ));
        // the bot's too, which are counted here and compared there
        let (cookie, state) = ("c", "s");
        let secret = auth::random_token();
        let step = Step::Bot { cookie, state };
        assert!(h.open(By::Secret(&secret), step).unwrap());
        for n in [4, 3, 2, 1, 0] {
            let t = h.typed(By::Secret(&secret), &code).unwrap();
            assert!(matches!(t, Typed::Bot { left, .. } if left == n));
        }
        assert!(matches!(
            h.typed(By::Secret(&secret), &code).unwrap(),
            Typed::Expired
        ));
    }

    #[test]
    fn a_link_takes_one_person() {
        let db = Db::memory().unwrap();
        let h = Handoffs(&db);
        let (_, view, _) = signed_in(&h);
        assert!(!h.waits("x").unwrap());
        assert!(h.signed_in("x", &login(&db)).unwrap().is_none());
        h.cancel(&view).unwrap();
        assert!(h.shown(&view).unwrap().is_none());
    }

    #[test]
    fn a_key_isnt_a_secret() {
        let db = Db::memory().unwrap();
        let h = Handoffs(&db);
        let code = |id: &str| {
            let view = h.signed_in(id, &login(&db)).unwrap().unwrap();
            h.make_code(&view).unwrap();
            h.shown(&view).unwrap().unwrap().code.unwrap()
        };
        assert!(h.open(By::Key("k"), Step::Browser { id: "x" }).unwrap());
        assert!(!h.open(By::Key("k"), Step::Browser { id: "y" }).unwrap());
        let (right, secret) = (code("x"), open(&h, "z"));
        // the wrong kind is never compared, and uses up no try
        for _ in 0..9 {
            let t = h.typed(By::Secret("k"), &right).unwrap();
            assert!(matches!(t, Typed::Expired));
        }
        let t = h.typed(By::Key(&secret), &code("z")).unwrap();
        assert!(matches!(t, Typed::Expired));
        let t = h.typed(By::Key("k"), &right).unwrap();
        assert!(matches!(t, Typed::Right(_)));
    }

    #[test]
    fn too_late() {
        let db = Db::memory().unwrap();
        let h = Handoffs(&db);
        db.open_handoff(&auth::hash("s"), 0, Some(&auth::hash("x")), None, false)
            .unwrap();
        assert!(!h.waits("x").unwrap());
        assert!(h.signed_in("x", &login(&db)).unwrap().is_none());
        assert!(matches!(
            h.typed(By::Secret("s"), "123456").unwrap(),
            Typed::Expired
        ));
        assert!(!h.full().unwrap());
        assert!(!h.close("s").unwrap(), "deleted");
    }
}
