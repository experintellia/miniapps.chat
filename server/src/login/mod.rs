//! Signing in: identity only, no passwords and no long-lived tokens from other servers are kept.
//!
//! - **Fediverse** (`fediverse.rs`): Mastodon-compatible servers (Mastodon, Pleroma/Akkoma,
//!   GoToSocial, Pixelfed, …) through OAuth with an app registered on the fly per server, and
//!   Misskey forks (Misskey, Sharkey, Firefish, …) through MiAuth. Identity `fedi:@name@server`.
//!   MiAuth can't tie the confirmation to the browser that asked, so those logins never get staff tools.
//! - **Delta Chat** (`deltachat.rs`): through a deltachat-loginbot, which is an OAuth2 provider.
//!   Identity `dc:<OpenPGP fingerprint>`, so a profile with several relays is still one person.
//!
//! A login started from the store returns to the store with a store token in the URL fragment
//! (fragments never reach a server log or a Referer), next to the random value (`nonce`) the store made when
//! the login started, so the store only takes a token it asked for. A login started on this service's own pages
//! sets a cookie instead. Where nothing can return to the store, people type a code (`handoff.rs`).

pub mod deltachat;
pub mod fediverse;
pub mod handoff;
pub mod net;

use crate::AppState;
use crate::auth;
use crate::db::{Profile, Role, SessionKind};
use crate::limits::ClientIp;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long someone has to finish a login on the other server.
const PENDING_TTL: Duration = Duration::from_secs(15 * 60);

/// A random value that ties a login to the browser that started it (login CSRF): set when a login
/// starts, and the callback only finishes a login whose value matches. Without it, someone could send
/// a victim the callback link of their own login and so sign the victim in to the attacker's account.
/// SameSite=Lax is enough: the callback is a top-level GET navigation coming back from the other server.
const BROWSER_COOKIE: &str = "xs_login";

/// Carries an error message to the sign-in page (see `fail`).
const ERROR_COOKIE: &str = "xs_error";

/// Where to go after signing in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Return {
    /// A store page (an allowed origin) and its nonce: gets a store token in the fragment.
    Store(String, String),
    /// A path on this service: gets a cookie.
    Page(String),
    /// A store that can't be returned to (see `handoff`): the page with the code for it.
    Code(String),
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
    /// The browser that started this login (see BROWSER_COOKIE).
    browser: String,
    at: Instant,
}

/// Logins in progress, by their `state` (or MiAuth session). In memory: a restart only means
/// someone in the middle of signing in has to start again.
#[derive(Default)]
pub struct PendingLogins(Mutex<HashMap<String, Pending>>);

impl PendingLogins {
    pub fn put(&self, flow: Flow, ret: Return, browser: &Browser) -> String {
        let key = auth::random_token();
        let mut m = self.0.lock().unwrap();
        m.retain(|_, p| p.at.elapsed() < PENDING_TTL);
        m.insert(
            key.clone(),
            Pending {
                flow,
                ret,
                browser: browser.0.clone(),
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

/// The browser a login is started in: its BROWSER_COOKIE value, or a new one.
pub struct Browser(String);

impl Browser {
    /// Keeps the value the browser already has, so logins in two tabs at once both work.
    pub fn of(headers: &HeaderMap) -> Self {
        match auth::cookie(headers, BROWSER_COOKIE) {
            Some(v) if v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()) => Browser(v),
            _ => Browser(auth::random_token()),
        }
    }

    /// The Set-Cookie value, with a fresh expiry, to send along with the redirect to the other server.
    pub fn cookie(&self, st: &AppState) -> HeaderValue {
        let secure = if st.cfg.secure_cookies() {
            "; Secure"
        } else {
            ""
        };
        HeaderValue::from_str(&format!(
            "{BROWSER_COOKIE}={}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age={}{secure}",
            self.0,
            PENDING_TTL.as_secs()
        ))
        .expect("hex is a valid header value")
    }

    /// Redirect to the other server, remembering this browser.
    pub fn redirect(&self, st: &AppState, to: &str) -> Response {
        ([(header::SET_COOKIE, self.cookie(st))], Redirect::to(to)).into_response()
    }
}

/// The pending login `key`, if it was started in this browser. Otherwise the response to send.
pub fn take_pending(st: &AppState, key: &str, headers: &HeaderMap) -> Result<Pending, Response> {
    let Some(p) = st.logins.take(key) else {
        return Err(fail(
            &Return::Page("/".into()),
            "That sign-in link expired. Please start again.",
        ));
    };
    let mine = auth::cookie(headers, BROWSER_COOKIE)
        .is_some_and(|c| auth::hash(&c) == auth::hash(&p.browser));
    if !mine {
        // not the ret of this login: whoever sent the link chose it
        return Err(fail(
            &Return::Page("/".into()),
            "That sign-in was started in another browser. Please start again here.",
        ));
    }
    Ok(p)
}

#[derive(Deserialize)]
pub struct StartQuery {
    /// A store page to come back to (must be on an origin in XDCSTORE_STORE_ORIGINS).
    pub return_to: Option<String>,
    /// Or a path on this service, e.g. /moderate.
    pub next: Option<String>,
    /// With return_to: a random value of the store's, sent back in the fragment.
    pub nonce: Option<String>,
    /// Fediverse only: the server, as people type it.
    pub instance: Option<String>,
    /// Fediverse only, instead of return_to: the id of a login that ends with a code (see `handoff`).
    pub handoff: Option<String>,
    /// Without return_to: the value our /login page put into its forms and into START_COOKIE.
    pub start: Option<String>,
}

/// Set by /login, sent only with requests from this service's own pages (SameSite=Strict).
pub const START_COOKIE: &str = "xs_start";

/// The START_COOKIE value for /login's forms: the browser's own if it has one (two tabs), else a new one.
pub fn start_value(headers: &HeaderMap) -> String {
    match auth::cookie(headers, START_COOKIE) {
        Some(v) if v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()) => v,
        _ => auth::random_token(),
    }
}

pub fn start_cookie(st: &AppState, value: &str) -> HeaderValue {
    let secure = if st.cfg.secure_cookies() {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{START_COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600{secure}"
    ))
    .expect("hex is a valid header value")
}

/// A login that ends with a session on this service's pages must have been started on our own /login. Otherwise a
/// link from anywhere could start a login with the sender's own server, which approves at once, and the person
/// who clicks would be signed in to the sender's account: here, and through `session` in the store too. Logins
/// for the store don't need this: the store only takes a token next to the random value its own tab made.
pub fn not_started_here(ret: &Return, headers: &HeaderMap, q: &StartQuery) -> Option<Response> {
    let Return::Page(p) = ret else { return None };
    let ok = matches!(
        (auth::cookie(headers, START_COOKIE), q.start.as_deref()),
        (Some(c), Some(s)) if c.len() == 64 && c == s
    );
    (!ok).then(|| Redirect::to(&format!("/login?next={}", urlencode(p))).into_response())
}

/// Where a login may return to. Anything not allowed falls back to this service's start page.
pub fn parse_return(st: &AppState, q: &StartQuery) -> Return {
    if let Some(id) = &q.handoff {
        return Return::Code(id.clone());
    }
    if let Some(r) = q.return_to.as_deref()
        && let Ok(mut u) = reqwest::Url::parse(r)
        && st
            .cfg
            .store_origins
            .contains(&u.origin().ascii_serialization())
    {
        u.set_fragment(None);
        let nonce = q.nonce.as_deref().unwrap_or("");
        let ok = nonce.len() <= 64 && nonce.bytes().all(|b| b.is_ascii_alphanumeric());
        return Return::Store(u.to_string(), if ok { nonce } else { "" }.to_string());
    }
    if let Some(r) = q.return_to.as_deref() {
        // a store whose address XDCSTORE_STORE_ORIGINS doesn't list (www, http, another port): its sign-ins
        // would end on this service's pages instead. The store's address names nobody, so it may be logged.
        let origin = reqwest::Url::parse(r).map(|u| u.origin().ascii_serialization());
        tracing::warn!(
            "a sign-in asked to return to {}, which XDCSTORE_STORE_ORIGINS doesn't list",
            origin.as_deref().unwrap_or("an address that isn't a URL")
        );
    }
    Return::Page(
        q.next
            .as_deref()
            .and_then(local_path)
            .unwrap_or("/")
            .to_string(),
    )
}

/// `next` if it is a path on this service, else None. Strict, because browsers are lenient with
/// `Location`: they drop tabs and newlines and read `\` as `/`, so `/\t/evil.example` or
/// `/\\evil.example` would leave the site. Only printable ASCII without `\` is allowed, the path
/// must start with a single `/`, and it must still be on this origin once resolved.
pub fn local_path(n: &str) -> Option<&str> {
    let printable = n.bytes().all(|b| (0x21..=0x7e).contains(&b) && b != b'\\');
    if !printable || !n.starts_with('/') || n.starts_with("//") {
        return None;
    }
    let base = reqwest::Url::parse("http://service.invalid/").ok()?;
    let u = base.join(n).ok()?;
    (u.origin() == base.origin()).then_some(n)
}

/// Send someone back with an error to show.
pub fn fail(ret: &Return, msg: &str) -> Response {
    // not the message: it can name the person's server, which for a one-person server names the person
    tracing::info!("a login failed");
    let enc = urlencode(msg);
    match ret {
        Return::Store(u, nonce) => {
            Redirect::to(&format!("{u}#xs_error={enc}&n={nonce}")).into_response()
        }
        Return::Code(_) => handoff::failed(msg),
        // in a cookie, not in the address: otherwise a link could make our sign-in page say anything
        Return::Page(p) => (
            [(
                header::SET_COOKIE,
                format!("{ERROR_COOKIE}={enc}; Path=/login; HttpOnly; SameSite=Lax; Max-Age=60"),
            )],
            Redirect::to(&format!("/login?next={}", urlencode(p))),
        )
            .into_response(),
    }
}

/// The message `fail` left for the sign-in page, if any.
pub fn last_error(headers: &HeaderMap) -> Option<String> {
    let v = auth::cookie(headers, ERROR_COOKIE)?;
    let u = reqwest::Url::parse(&format!("http://service.invalid/?e={v}")).ok()?;
    let msg = u.query_pairs().next()?.1.into_owned();
    (!msg.is_empty()).then_some(msg)
}

/// Clears that message once it was shown.
pub const CLEAR_ERROR: &str = "xs_error=; Path=/login; HttpOnly; SameSite=Lax; Max-Age=0";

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

/// The end of every login: remember the person, then start a session of the right kind. `bound` says
/// whether the login method proves that this browser is the one that confirmed; without that, someone could
/// have been tricked into confirming the login of another browser, so it never opens the staff tools.
pub fn finish(
    st: &AppState,
    p: &Profile,
    ret: &Return,
    bound: bool,
    headers: &HeaderMap,
) -> Response {
    let browser = auth::browser_of(headers);
    let mut res = finish_in(st, p, ret, bound, &browser);
    // only when a session started: a token for the store, or this service's cookie
    let started = res
        .headers()
        .get(header::LOCATION)
        .and_then(|l| l.to_str().ok())
        .is_some_and(|l| l.contains("#xs_token="))
        || res.headers().get_all(header::SET_COOKIE).iter().any(|c| {
            c.as_bytes()
                .starts_with(format!("{}=", auth::COOKIE).as_bytes())
        });
    if started {
        res.headers_mut()
            .append(header::SET_COOKIE, auth::browser_cookie(st, &browser));
    }
    res
}

fn finish_in(st: &AppState, p: &Profile, ret: &Return, bound: bool, browser: &str) -> Response {
    let role = st.cfg.configured_role(p.identity).unwrap_or(Role::User);
    let user = match st.db.login_user(p, role) {
        Ok(u) => u,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };
    // the account number only: the log keeps no names, handles or key fingerprints
    tracing::info!("signed in: account {} ({})", user.id, user.role.as_str());
    match ret {
        Return::Store(url, nonce) => match auth::start_store_session(st, &user, browser) {
            Ok(token) => Redirect::to(&format!("{url}#xs_token={token}&n={nonce}")).into_response(),
            Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
        },
        Return::Code(id) => handoff::hand_over(st, id, user),
        Return::Page(_) if !bound && user.role != Role::User => fail(
            ret,
            "Reviewers and moderators can't use this kind of sign-in, because it isn't safe enough for these tools. Please sign in with a Fediverse account on a Mastodon-type server (Mastodon, Pleroma, Akkoma, GoToSocial, Pixelfed), or with Delta Chat where this server's login bot confirms the sign-in.",
        ),
        Return::Page(path) => match auth::start_session(
            st,
            &user,
            if bound {
                SessionKind::Cookie
            } else {
                SessionKind::LimitedCookie
            },
            browser,
        ) {
            Ok(cookie) => {
                let to = match (user.role, path.as_str()) {
                    // no staff role: back to the store, which then asks for a token of this session
                    // (`session`), so the person is signed in there too
                    (Role::User, "/") => store_continue(st).unwrap_or_else(|| "/account".into()),
                    (Role::User, p)
                        if p.strip_prefix("/developer")
                            .is_some_and(|r| r.is_empty() || r.starts_with(['/', '?'])) =>
                    {
                        p.into()
                    }
                    // sent here from a staff page: /account says that this account has no role
                    (Role::User, _) => "/account".into(),
                    (role, "/") => home_for(role).into(),
                    (_, p) => p.into(),
                };
                ([(header::SET_COOKIE, cookie)], Redirect::to(&to)).into_response()
            }
            Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
        },
    }
}

/// The store's address that signs a tab in with this service's session, if the store is known.
pub fn store_continue(st: &AppState) -> Option<String> {
    st.cfg
        .store_origins
        .first()
        .map(|o| format!("{o}/#xs_continue"))
}

/// GET /auth/session?return_to=…&nonce=…: someone signed in on this service's own pages gets a store token
/// for the store tab that asked, like at the end of a login started there. It goes only to a store origin,
/// in the fragment next to the store's random value, so no other site can get it, and a link made by someone
/// else only hands people their own session. Without a session, the store shows the sign-in sheet.
///
/// Only the cookie counts, never a store token, so a token can't be swapped for new ones. For someone without a
/// role the cookie session ends here: from now on they are signed in in the store only, and signing out there
/// is enough, also on a shared computer.
pub async fn session(
    st: S,
    headers: HeaderMap,
    user: Result<auth::SignedIn, Response>,
    q: Q,
) -> Response {
    let ret = parse_return(&st, &q);
    let Return::Store(url, nonce) = &ret else {
        return Redirect::to("/account").into_response();
    };
    let cookie = auth::cookie(&headers, auth::COOKIE);
    let user = match user {
        Ok(auth::SignedIn(u))
            if cookie.is_some() && !headers.contains_key(header::AUTHORIZATION) =>
        {
            u
        }
        _ => return fail(&ret, "You're signed out here. Please sign in again."),
    };
    let browser = auth::browser_of(&headers);
    let token = match auth::start_store_session(&st, &user, &browser) {
        Ok(t) => t,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };
    let to = (
        [(header::SET_COOKIE, auth::browser_cookie(&st, &browser))],
        Redirect::to(&format!("{url}#xs_token={token}&n={nonce}")),
    );
    if user.role != Role::User {
        return to.into_response();
    }
    if let Some(c) = cookie {
        let _ = st.db.delete_session(&auth::hash(&c));
    }
    let gone = format!(
        "{}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        auth::COOKIE
    );
    let mut res = to.into_response();
    if let Ok(v) = HeaderValue::from_str(&gone) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    res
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
    let l = &st.limits;
    let site = ip.0.and_then(crate::limits::site);
    if site.is_some_and(|s| !l.login_sites.allowed(Some(&s))) || !l.login_starts.take(ip.0) {
        return false;
    }
    if site.is_some() {
        l.login_sites.record(site);
    }
    true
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
        let b = Browser(auth::random_token());
        let k = p.put(Flow::DeltaChat, Return::Page("/".into()), &b);
        assert!(p.take(&k).is_some());
        assert!(p.take(&k).is_none());
        assert!(p.take("nope").is_none());
    }

    #[test]
    fn next_is_a_local_path_only() {
        for ok in ["/", "/account", "/moderate?x=1#y", "/review/12", "/a%2Fb"] {
            assert_eq!(local_path(ok), Some(ok), "{ok}");
        }
        for bad in [
            "//evil.example/x",
            "/\t/evil.example/x",
            "/\t//evil.example/x",
            "/\n/evil.example/x",
            "/\r\n/evil.example",
            "/\\evil.example/x",
            "/\\/evil.example",
            "\\/evil.example",
            "/ /evil.example",
            "/\u{0}/evil.example",
            "https://evil.example/",
            "evil.example",
            "",
            "/é",
        ] {
            assert_eq!(local_path(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn encodes() {
        assert_eq!(urlencode("a b/ü"), "a%20b%2F%C3%BC");
    }
}
