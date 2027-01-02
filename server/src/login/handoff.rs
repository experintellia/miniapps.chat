//! Signing in where the sign-in can't come back to: the store inside Delta Chat's app picker on iPhones.
//! Every address that isn't the store's opens in the browser there, so the browser would end up signed in and
//! the picker not. Instead, the person gets a six-digit code and types it into the store that asked.
//!
//! - **Delta Chat**: we talk to the loginbot in the place of a browser. The store opens the bot's invite link,
//!   the bot sends its code into the chat, and we pass on what the person types.
//! - **Fediverse**: the login runs in the browser as usual and ends on `/auth/code`, which shows a code of ours.
//!
//! A link of such a login can be passed on, like any other. So what it gives away is only the code, never the
//! sign-in: the code counts only together with the `secret`, which never leaves the store that started. To get
//! into somebody's account, a stranger would need to be told that code, which the page and the chat warn about.
//! Until the code is right, the answers don't tell whether anybody used the link.

use super::{PENDING_TTL, S, allowed, deltachat, urlencode};
use crate::AppState;
use crate::auth;
use crate::db::{Profile, Role, User};
use crate::limits::ClientIp;
use anyhow::{Context, Result, bail};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::{Form, Json};
use rand::Rng;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How many of these logins can be open at once.
const MAX: usize = 2000;
/// How long a code of ours is good for.
const CODE_TTL: Duration = Duration::from_secs(10 * 60);
/// How many codes can be tried per login.
const MAX_TRIES: u8 = 5;
/// Holds the random value under which this browser may see its code (see `code_page`).
const CODE_COOKIE: &str = "xs_code";

const EXPIRED: &str = "This sign-in has expired. Please start again.";

#[derive(Clone)]
enum Step {
    /// Somebody has to sign in in the browser, with the link that holds this id.
    Browser { id: String },
    /// They did. `view` lets their browser ask for the code and show it, also after a reload. There is no code
    /// before they said that they want one: opening a link isn't enough, they may be signed in there already.
    Code {
        view: String,
        code: Option<String>,
        user: Box<User>,
    },
    /// Our session with the loginbot, and the `state` it was started with.
    Bot { cookie: String, state: String },
}

struct Open {
    until: Instant,
    tries: u8,
    step: Step,
}

impl Open {
    fn waits_for(&self, i: &str) -> bool {
        Instant::now() < self.until && matches!(&self.step, Step::Browser { id } if id == i)
    }
    fn seen_by(&self, v: &str) -> bool {
        Instant::now() < self.until
            && matches!(&self.step, Step::Code { view, .. } if auth::hash(view) == auth::hash(v))
    }
}

/// Open logins by the hash of their secret. In memory: a restart only means starting again.
#[derive(Default)]
pub struct Handoffs(Mutex<HashMap<String, Open>>);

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

impl Handoffs {
    /// The secret of a new login, or None while too many are open.
    fn open(&self, step: Step) -> Option<String> {
        let secret = auth::random_token();
        let mut m = self.0.lock().unwrap();
        m.retain(|_, o| Instant::now() < o.until);
        if m.len() >= MAX {
            return None;
        }
        let open = Open {
            until: Instant::now() + PENDING_TTL,
            tries: 0,
            step,
        };
        m.insert(auth::hash(&secret), open);
        Some(secret)
    }

    fn full(&self) -> bool {
        let mut m = self.0.lock().unwrap();
        m.retain(|_, o| Instant::now() < o.until);
        m.len() >= MAX
    }

    /// Whether a login waits for somebody to sign in with this id.
    pub fn waits(&self, id: &str) -> bool {
        self.0.lock().unwrap().values().any(|o| o.waits_for(id))
    }

    /// Somebody signed in with the link. Returns the value for CODE_COOKIE. Only the first one counts, so
    /// nobody can swap the account behind a code.
    fn signed_in(&self, id: &str, user: User) -> Option<String> {
        let mut m = self.0.lock().unwrap();
        let o = m.values_mut().find(|o| o.waits_for(id))?;
        let view = auth::random_token();
        o.step = Step::Code {
            view: view.clone(),
            code: None,
            user: Box::new(user),
        };
        Some(view)
    }

    /// The person wants the code. Asking again keeps it.
    fn make_code(&self, v: &str) {
        let mut m = self.0.lock().unwrap();
        if let Some(o) = m.values_mut().find(|o| o.seen_by(v))
            && let Step::Code { code, .. } = &mut o.step
            && code.is_none()
        {
            *code = Some(format!("{:06}", rand::thread_rng().gen_range(0..1_000_000)));
            o.until = Instant::now() + CODE_TTL;
        }
    }

    fn shown(&self, v: &str) -> Option<Shown> {
        let m = self.0.lock().unwrap();
        let o = m.values().find(|o| o.seen_by(v))?;
        let Step::Code { code, user, .. } = &o.step else {
            return None;
        };
        let handle = auth::handle(&user.identity);
        Some(Shown {
            who: if handle.is_empty() {
                user.name.clone()
            } else {
                handle
            },
            code: code.clone(),
        })
    }

    fn cancel(&self, v: &str) {
        self.0.lock().unwrap().retain(|_, o| !o.seen_by(v));
    }

    /// Every try counts before anything is compared, and in one go, so tries at the same time don't get around
    /// the limit.
    fn typed(&self, secret: &str, typed: &str) -> Typed {
        let key = auth::hash(secret);
        let mut m = self.0.lock().unwrap();
        m.retain(|_, o| Instant::now() < o.until);
        let Some(o) = m.get_mut(&key) else {
            return Typed::Expired;
        };
        if o.tries >= MAX_TRIES {
            return Typed::Expired;
        }
        o.tries += 1;
        let left = MAX_TRIES - o.tries;
        match &o.step {
            Step::Bot { cookie, state } => {
                return Typed::Bot {
                    cookie: cookie.clone(),
                    state: state.clone(),
                    left,
                };
            }
            Step::Code {
                code: Some(c),
                user,
                ..
            } if c == typed => {
                let user = user.clone();
                m.remove(&key);
                return Typed::Right(user);
            }
            _ => {}
        }
        if left == 0 {
            m.remove(&key);
        }
        Typed::Wrong(left)
    }

    /// Ends a login. True only for the first caller, so each one signs in once.
    fn close(&self, secret: &str) -> bool {
        self.0.lock().unwrap().remove(&auth::hash(secret)).is_some()
    }

    /// Keeps the loginbot's session going.
    fn keep(&self, secret: &str, new: &str) {
        if let Some(o) = self.0.lock().unwrap().get_mut(&auth::hash(secret))
            && let Step::Bot { cookie, .. } = &mut o.step
        {
            *cookie = new.to_string();
        }
    }
}

fn no(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}

#[derive(Deserialize)]
pub struct Start {
    kind: String,
    instance: Option<String>,
}

/// POST /api/signin {"kind": "deltachat"} or {"kind": "fediverse", "instance": "…"}: answers
/// {"secret", "url"}. The store opens the url, keeps the secret and asks for the code.
pub async fn start(st: S, ip: ClientIp, Json(q): Json<Start>) -> Response {
    if !allowed(&st, ip) {
        return no(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many sign-ins from here. Try again in 15 minutes.",
        );
    }
    let full = || {
        no(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many people are signing in right now. Please try again in a few minutes.",
        )
    };
    // before the bot makes a group for it
    if st.handoffs.full() {
        return full();
    }
    let (step, url) = match q.kind.as_str() {
        "fediverse" => {
            let id = auth::random_token();
            let url = format!(
                "{}/auth/fediverse?instance={}&handoff={id}",
                st.cfg.base_url(),
                urlencode(q.instance.as_deref().unwrap_or(""))
            );
            (Step::Browser { id }, url)
        }
        "deltachat" if st.cfg.deltachat.is_none() => {
            return no(
                StatusCode::NOT_FOUND,
                "Delta Chat login isn't set up on this server yet.",
            );
        }
        "deltachat" => match invite(&st).await {
            Ok((cookie, state, link)) => (Step::Bot { cookie, state }, link),
            Err(e) => {
                tracing::warn!("the login bot gave no invite link: {e:#}");
                return no(
                    StatusCode::BAD_GATEWAY,
                    "Delta Chat sign-in doesn't work right now. Please try again in a few minutes.",
                );
            }
        },
        _ => return no(StatusCode::UNPROCESSABLE_ENTITY, "unknown kind"),
    };
    match st.handoffs.open(step) {
        Some(secret) => Json(json!({ "secret": secret, "url": url })).into_response(),
        None => full(),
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
    let code: String = q.code.chars().filter(char::is_ascii_digit).collect();
    if code.len() != 6 {
        return no(StatusCode::UNPROCESSABLE_ENTITY, "The code has 6 digits.");
    }
    let user = match st.handoffs.typed(&q.secret, &code) {
        Typed::Right(u) => u,
        Typed::Wrong(left) => return wrong(left),
        Typed::Expired => return no(StatusCode::GONE, EXPIRED),
        Typed::Bot {
            cookie,
            state,
            left,
        } => match ask_bot(&st, &q.secret, cookie, &state, &code, left).await {
            Ok(Ok(u)) => Box::new(u),
            Ok(Err(res)) => return res,
            Err(e) => {
                tracing::warn!("a code for the login bot: {e:#}");
                return no(
                    StatusCode::BAD_GATEWAY,
                    "Delta Chat sign-in didn't work. Please try again.",
                );
            }
        },
    };
    // a browser value of its own: signing out there ends this sign-in and no other
    match auth::start_store_session(&st, &user, &auth::random_token()) {
        Ok(token) => Json(json!({ "token": token })).into_response(),
        Err(e) => no(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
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
pub fn hand_over(st: &AppState, id: &str, user: User) -> Response {
    let to = Redirect::to("/auth/code");
    match st.handoffs.signed_in(id, user) {
        Some(view) => ([(header::SET_COOKIE, code_cookie(st, &view))], to).into_response(),
        None => to.into_response(),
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
    let shown = auth::cookie(&headers, CODE_COOKIE).and_then(|v| st.handoffs.shown(&v));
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
        st.handoffs.make_code(&view);
        return to.into_response();
    }
    st.handoffs.cancel(&view);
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
    let c = client()?;
    // the bot answers a code before anyone joined like one that came too late
    let (res, cookie) = bot(c.get(format!("{}/checkStatus", dc.url)), &cookie).await?;
    st.handoffs.keep(secret, &cookie);
    if super::net::json(res).await.unwrap_or_default()["waiting"] == Value::Bool(true) {
        if left == 0 {
            st.handoffs.close(secret);
        }
        return Ok(Err(wrong(left)));
    }
    let confirm = c
        .post(format!("{}/confirm", dc.url))
        .form(&[("code", code)]);
    let (res, cookie) = bot(confirm, &cookie).await?;
    st.handoffs.keep(secret, &cookie);
    let v = super::net::json(res).await.unwrap_or_default();
    if v["success"] != Value::Bool(true) {
        let over = v["tries_left"].as_u64().is_none_or(|n| n == 0);
        // not when only the bot is done with it: the right code may have come twice, and the first is still at it
        if left == 0 {
            st.handoffs.close(secret);
        }
        return Ok(Err(if over && left > 0 {
            no(StatusCode::GONE, EXPIRED)
        } else {
            wrong(left)
        }));
    }
    if !st.handoffs.close(secret) {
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

    fn user() -> User {
        User {
            id: 7,
            identity: "fedi:@ann@social.example".into(),
            name: "Ann".into(),
            role: Role::User,
            instance: "social.example".into(),
            account_created_at: None,
            post_count: None,
        }
    }

    fn signed_in(h: &Handoffs) -> (String, String, String) {
        let secret = h.open(Step::Browser { id: "x".into() }).unwrap();
        let view = h.signed_in("x", user()).unwrap();
        let s = h.shown(&view).unwrap();
        assert_eq!(s.who, "@ann@social.example");
        assert!(s.code.is_none(), "not before they asked for it");
        h.make_code(&view);
        let code = h.shown(&view).unwrap().code.unwrap();
        h.make_code(&view);
        assert_eq!(h.shown(&view).unwrap().code.unwrap(), code);
        (secret, view, code)
    }

    fn other(code: &str) -> String {
        format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
    }

    #[test]
    fn a_code_works_once_and_only_with_its_secret() {
        let h = Handoffs::default();
        let (secret, view, code) = signed_in(&h);
        // somebody else's login, such as the one of a person who was told this code
        let theirs = h.open(Step::Browser { id: "y".into() }).unwrap();
        assert!(matches!(h.typed(&theirs, &code), Typed::Wrong(4)));
        assert!(matches!(h.typed("nope", &code), Typed::Expired));
        assert!(matches!(h.typed(&secret, &code), Typed::Right(u) if u.id == 7));
        assert!(matches!(h.typed(&secret, &code), Typed::Expired));
        assert!(h.shown(&view).is_none());
    }

    #[test]
    fn five_tries() {
        let h = Handoffs::default();
        let (secret, _, code) = signed_in(&h);
        for left in [4, 3, 2, 1, 0] {
            assert!(matches!(h.typed(&secret, &other(&code)), Typed::Wrong(n) if n == left));
        }
        assert!(matches!(h.typed(&secret, &code), Typed::Expired));
    }

    #[test]
    fn a_link_takes_one_person() {
        let h = Handoffs::default();
        let (_, view, _) = signed_in(&h);
        assert!(!h.waits("x"));
        assert!(h.signed_in("x", user()).is_none());
        h.cancel(&view);
        assert!(h.shown(&view).is_none());
    }
}
