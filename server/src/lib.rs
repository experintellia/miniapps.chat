//! xdcstore: the one small service of the xdc store.
//!
//! Everything people *read* in the store stays static (JSON on a CDN). This service does the parts that
//! need a server: login (Fediverse, Delta Chat), star ratings, written reviews with their moderation,
//! and the review UI for app submissions (see issue #24). If it is down, browsing the store still works.

pub mod address;
pub mod auth;
pub mod bundles;
pub mod catalog;
pub mod claims;
pub mod config;
pub mod db;
pub mod developer;
pub mod downloads;
pub mod export;
pub mod favourites;
pub mod fetch;
pub mod forge;
pub mod limits;
pub mod links;
pub mod lists;
pub mod live;
pub mod login;
pub mod passkeys;
pub mod polished;
pub mod ratings;
pub mod review;
pub mod reviews;
pub mod sandbox;
pub mod shared;
pub mod submit;
pub mod waiting;

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};

pub struct AppState {
    pub cfg: config::Config,
    pub db: db::Db,
    pub forge: Arc<dyn forge::Forge>,
    /// Sandbox capabilities: random token -> unpacked app folder and when it was made (see sandbox.rs).
    pub caps: Mutex<HashMap<String, (PathBuf, std::time::Instant)>>,
    /// The review bundle of each submission as a reviewer last opened it: pull request -> folder (see review.rs).
    pub opened: Mutex<HashMap<u64, PathBuf>>,
    pub limits: Limits,
    /// The store's app ids (see catalog.rs).
    pub catalog: catalog::Catalog,
    /// Who was counted for which app in the last hour, in memory only (see downloads.rs).
    pub counted: downloads::Counted,
    /// Logins in progress on another server (see login/mod.rs).
    pub logins: login::PendingLogins,
    /// Sign-ins that end with a typed code
    /// One-time codes that open this service's pages from the store
    pub open_codes: login::open::Codes,
    pub passkeys: passkeys::Passkeys,
    /// The static JSON files (see export.rs).
    pub export: export::Export,
    /// Pull requests the developer pages asked for just now.
    pub recent: developer::Recent,
    /// Apps being fetched and looked into right now.
    pub fetching: submit::Fetching,
    /// Open connections to the store on people's devices (see live.rs).
    pub live: Arc<live::Live>,
    /// One decision about what waits for a first look at a time.
    pub deciding: tokio::sync::Mutex<()>,
}

impl AppState {
    pub fn new(cfg: config::Config, db: db::Db, forge: Arc<dyn forge::Forge>) -> Self {
        Self {
            db,
            forge,
            caps: Default::default(),
            opened: Default::default(),
            limits: Default::default(),
            logins: Default::default(),
            open_codes: Default::default(),
            passkeys: passkeys::Passkeys::new(&cfg),
            export: export::Export::new(
                cfg.export_dir.clone(),
                std::time::Duration::from_secs(cfg.export_secs),
                cfg.export_hook.clone(),
            ),
            catalog: catalog::Catalog::new(cfg.apps_source.clone()),
            counted: Default::default(),
            recent: Default::default(),
            fetching: Default::default(),
            live: Arc::new(live::Live::new(cfg.live_max)),
            deciding: Default::default(),
            cfg,
        }
    }
}

/// Rate limits, in memory only (see limits.rs).
pub struct Limits {
    /// Started logins per 15 minutes: 20 per client, 100 per larger IPv6 network, 20000 overall.
    pub login_starts: limits::Limiter,
    pub login_sites: limits::Limiter,
    /// App registrations on Fediverse servers we haven't seen before, per hour: 5 per client and
    /// 500 overall, and 3 per domain (so wildcard DNS under one domain can't use up the overall limit).
    pub fedi_apps: limits::Limiter,
    pub fedi_app_domains: limits::Limiter<String>,
    /// Rating changes: 200 per person (by user id, no addresses) per hour.
    pub ratings: limits::Limiter<i64>,
    pub favourites: limits::Limiter<i64>,
    /// Changes of app lists: 600 per person per hour (sorting a list takes many taps).
    pub lists: limits::Limiter<i64>,
    /// New links of app lists: 50 per person per day. Reports about shared lists, which need no account: 10 per
    /// client, 2000 overall per day.
    pub list_links: limits::Limiter<i64>,
    pub list_reports: limits::Limiter,
    /// New personal store addresses: 20 per person per day.
    pub addresses: limits::Limiter<i64>,
    /// Written reviews: 20 per person per day. Reports: 50 per person per day.
    pub reviews: limits::Limiter<i64>,
    pub reports: limits::Limiter<i64>,
    /// Submissions: 5 per person per hour, 10 per address and 50 overall per day.
    pub submits: limits::Limiter<i64>,
    pub submits_ip: limits::Limiter,
    /// Submissions and changes as they come in, before anything is read: 40 per person, 60 per address per hour.
    pub forms: limits::Limiter<i64>,
    pub forms_ip: limits::Limiter,
    /// Changes of submissions: 30 per person, 100 overall per hour.
    pub edits: limits::Limiter<i64>,
    /// Checks of a claim: 20 per person, 40 per address, 300 overall per hour.
    pub claims: limits::Limiter<i64>,
    pub claims_ip: limits::Limiter,
    /// Requests to a reviewer for an app: 10 per person, 20 per address per day.
    pub asks: limits::Limiter<i64>,
    pub asks_ip: limits::Limiter,
    /// Changes of the links on a developer's page: 30 per person per day.
    pub links: limits::Limiter<i64>,
    /// Questions to the forge for the developer pages (each is up to five calls of an hourly quota that
    /// approvals need, too): 120 per person, 600 overall per hour.
    pub looks: limits::Limiter<i64>,
    /// Tries of a passkey or the backup code: 60 per person per hour.
    pub passkeys: limits::Limiter<i64>,
    /// Everything the developer pages ask the service: 600 per address per hour.
    pub developer_ip: limits::Limiter,
}

impl Default for Limits {
    fn default() -> Self {
        use std::time::Duration;
        const HOUR: Duration = Duration::from_secs(3600);
        const DAY: Duration = Duration::from_secs(24 * 3600);
        Self {
            login_starts: limits::Limiter::new(20, 20_000, Duration::from_secs(15 * 60)),
            login_sites: limits::Limiter::new(100, usize::MAX, Duration::from_secs(15 * 60)),
            fedi_apps: limits::Limiter::new(5, 500, Duration::from_secs(3600)),
            fedi_app_domains: limits::Limiter::new(3, usize::MAX, Duration::from_secs(3600)),
            ratings: limits::Limiter::new(200, usize::MAX, Duration::from_secs(3600)),
            favourites: limits::Limiter::new(300, usize::MAX, Duration::from_secs(3600)),
            lists: limits::Limiter::new(600, usize::MAX, Duration::from_secs(3600)),
            list_links: limits::Limiter::new(50, usize::MAX, DAY),
            list_reports: limits::Limiter::new(10, 2000, DAY),
            addresses: limits::Limiter::new(20, usize::MAX, DAY),
            reviews: limits::Limiter::new(20, usize::MAX, Duration::from_secs(24 * 3600)),
            reports: limits::Limiter::new(50, usize::MAX, Duration::from_secs(24 * 3600)),
            submits: limits::Limiter::new(5, usize::MAX, HOUR),
            submits_ip: limits::Limiter::new(10, usize::MAX, DAY),
            forms: limits::Limiter::new(40, usize::MAX, HOUR),
            forms_ip: limits::Limiter::new(60, usize::MAX, HOUR),
            edits: limits::Limiter::new(30, usize::MAX, HOUR),
            claims: limits::Limiter::new(20, 300, HOUR),
            claims_ip: limits::Limiter::new(40, usize::MAX, HOUR),
            asks: limits::Limiter::new(10, usize::MAX, DAY),
            asks_ip: limits::Limiter::new(20, usize::MAX, DAY),
            links: limits::Limiter::new(30, usize::MAX, DAY),
            looks: limits::Limiter::new(120, 600, HOUR),
            passkeys: limits::Limiter::new(60, usize::MAX, HOUR),
            developer_ip: limits::Limiter::new(600, usize::MAX, HOUR),
        }
    }
}

const REVIEW_HTML: &str = include_str!("../static/review.html");
const REVIEW_JS: &str = include_str!("../static/review.js");
const REVIEW_CSS: &str = include_str!("../static/review.css");
/// The submission rules, shared with the submit page and CI: the store page editor validates with them.
const SCHEMA_JS: &str = include_str!("../../site/submit/schema.js");
const DOWNLOADS_HTML: &str = include_str!("../static/downloads.html");
const DOWNLOADS_JS: &str = include_str!("../static/downloads.js");
const SIGNIN_HTML: &str = include_str!("../static/passkey-signin.html");
const SIGNIN_JS: &str = include_str!("../static/passkey-signin.js");
const LOGIN_HTML: &str = include_str!("../static/login.html");
const MODERATE_HTML: &str = include_str!("../static/moderate.html");
const MODERATE_JS: &str = include_str!("../static/moderate.js");
const CODE_HTML: &str = include_str!("../static/code.html");
const CODE_JS: &str = include_str!("../static/code.js");
const PASSKEY_HTML: &str = include_str!("../static/passkey.html");
const PASSKEY_PAGE_JS: &str = include_str!("../static/passkey-page.js");
const PASSKEY_NAMES_JS: &str = include_str!("../static/passkey-names.js");
const PASSKEY_JS: &str = include_str!("../static/passkey.js");
const ACCOUNT_HTML: &str = include_str!("../static/account.html");
const DEVELOPER_HTML: &str = include_str!("../static/developer.html");
const DEVELOPER_JS: &str = include_str!("../static/developer.js");
const DEVELOPER_CSS: &str = include_str!("../static/developer.css");
const CLAIMS_HTML: &str = include_str!("../static/claims.html");
const CLAIMS_JS: &str = include_str!("../static/claims.js");
const SUBMIT_HTML: &str = include_str!("../../site/submit/index.html");
const SUBMIT_JS: &str = include_str!("../../site/submit/submit.js");
const SUBMIT_CSS: &str = include_str!("../../site/submit/submit.css");
const MONACO_CDN: &str = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs";

/// sha256 of every file of that version's min/vs folder, from the npm package (npm checks its integrity).
const MONACO_FILES: &str = include_str!("../static/monaco-files.json");

const PAGE_CSP: &str = "default-src 'self'; script-src 'self'; \
style-src 'self' 'unsafe-inline'; font-src 'self' data:; \
img-src 'self' data: blob:; media-src 'self' data: blob:; frame-src 'self'; worker-src 'self' blob: data:; connect-src 'self'; \
frame-ancestors 'none'; form-action 'self'; base-uri 'none'";

/// Characters that may be shown from someone else's text (names, reviews): no control characters and none
/// of the marks that turn text around (U+202E and friends), which could make one name look like another.
pub fn shown_char(c: char) -> bool {
    !c.is_control()
        && !matches!(c, '\u{200E}' | '\u{200F}' | '\u{061C}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// The staff pages' CSP; with a sandbox domain, the emulator's frames come from its subdomains. Pictures may
/// also come from the store, for the app icons.
fn page_csp(cfg: &config::Config) -> String {
    let mut csp = PAGE_CSP.to_string();
    if let Some(d) = &cfg.sandbox_domain {
        csp = csp.replace("frame-src 'self'", &format!("frame-src {}", d.csp_source()));
    }
    allow_store_pictures(cfg, &csp)
}

/// On the sandbox domain only the emulator's files are served: apps under review never get the review
/// UI, the API or the login on their origin.
async fn sandbox_host_guard(
    State(st): State<Arc<AppState>>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    if let Some(d) = &st.cfg.sandbox_domain {
        let host = req
            .headers()
            .get(header::HOST)
            .and_then(|h| h.to_str().ok())
            .unwrap_or_default();
        // and the other way round: an app's files never come from the service's own host, where they would
        // run with the reviewer's session (a frame can navigate itself there)
        if d.owns(host) != req.uri().path().starts_with("/sandbox/") {
            return StatusCode::NOT_FOUND.into_response();
        }
        // a service worker could answer with pages that have no CSP and so reach the network
        if req.headers().contains_key("service-worker") {
            return StatusCode::NOT_FOUND.into_response();
        }
    }
    next.run(req).await
}

/// On the host for links (XDCSTORE_LINKS_URL) there is only what they need: no team pages and none of our cookies. So the
/// store's own scripts may run there (address.rs).
async fn links_host_guard(
    State(st): State<Arc<AppState>>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let host = req.headers().get(header::HOST);
    if !host
        .and_then(|h| h.to_str().ok())
        .is_some_and(|h| st.cfg.is_links_host(h))
    {
        return next.run(req).await;
    }
    match req.uri().path() {
        "/" => match st.cfg.store_base() {
            Some(store) => Redirect::to(&format!("{store}/")).into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        },
        p if p.starts_with("/list/")
            || p.starts_with("/my/")
            || matches!(p, "/static/list.js" | "/static/viewer.js" | "/healthz") =>
        {
            next.run(req).await
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/", get(|| async { Redirect::to("/review") }))
        .route("/healthz", get(|| async { "ok" }))
        .route("/favicon.ico", get(favicon))
        .route("/apple-touch-icon.png", get(touch_icon))
        .route("/apple-touch-icon-precomposed.png", get(touch_icon))
        .route("/login", get(login_page))
        .route("/logout", post(auth::logout))
        .route("/account", get(account_page))
        .route("/auth/fediverse", get(login::fediverse::start))
        .route(
            "/auth/fediverse/callback/{server}",
            get(login::fediverse::callback),
        )
        .route("/auth/deltachat", get(login::deltachat::start))
        .route("/auth/deltachat/callback", get(login::deltachat::callback))
        .route("/auth/session", get(login::session))
        .route("/auth/open", get(login::open::redeem))
        .route(
            "/auth/code",
            get(login::handoff::code_page).post(login::handoff::answer),
        )
        .route(
            "/static/code.js",
            get(|| async { asset("text/javascript", CODE_JS) }),
        )
        .route("/review", get(review_page))
        .route(
            "/static/review.js",
            get(|| async { asset("text/javascript; charset=utf-8", REVIEW_JS) }),
        )
        .route(
            "/static/review.css",
            get(|| async { asset("text/css; charset=utf-8", REVIEW_CSS) }),
        )
        .route(
            "/static/list.js",
            get(|| async { asset("text/javascript; charset=utf-8", shared::SCRIPT) }),
        )
        .route(
            "/static/viewer.js",
            get(|| async { asset("text/javascript; charset=utf-8", shared::VIEWER) }),
        )
        .route(
            "/static/schema.js",
            get(|| async { asset("text/javascript; charset=utf-8", SCHEMA_JS) }),
        )
        .route(
            "/static/polished.json",
            get(|| async { asset("application/json", polished::CRITERIA_JSON) }),
        )
        .route("/vendor/monaco/{*path}", get(monaco))
        .merge(store_api(state.clone()))
        .route("/api/submissions", get(review::list))
        .route("/api/submissions/{n}", get(review::detail))
        .route("/api/submissions/{n}/{app}/file/{*path}", get(review::file))
        .route(
            "/api/submissions/{n}/{app}/previous/{*path}",
            get(review::previous_file),
        )
        .route("/api/submissions/{n}/{app}/shot/{name}", get(review::shot))
        .route("/api/submissions/{n}/{app}/icon", get(review::icon))
        .route("/api/submissions/{n}/approve", post(review::approve))
        .route(
            "/api/submissions/{n}/request-changes",
            post(review::request_changes),
        )
        .route("/downloads", get(downloads_page))
        .route(
            "/static/downloads.js",
            get(|| async { asset("text/javascript; charset=utf-8", DOWNLOADS_JS) }),
        )
        .route("/api/downloads", get(downloads::list))
        .route("/api/downloads/{app}/count", get(downloads::count))
        .route("/api/downloads/{app}/file", get(downloads::file))
        .route("/webhook", post(review::webhook))
        .route("/public/{*path}", get(export::serve))
        .route("/api/moderation/votes", get(ratings::votes))
        .route("/api/moderation/queue", get(reviews::queue))
        .route("/api/moderation/apps", get(reviews::apps))
        .route("/api/moderation/lists", get(shared::reported))
        .route("/api/moderation/lists/{id}", post(shared::decide))
        .route("/api/moderation/reviews/{id}", post(reviews::decide))
        .route("/api/moderation/users", get(reviews::users))
        .route(
            "/api/moderation/users/{id}/reviews",
            post(reviews::decide_all),
        )
        .route("/api/moderation/users/{id}/role", post(reviews::set_role))
        .route("/moderate", get(moderate_page))
        .route(
            "/static/moderate.js",
            get(|| async { asset("text/javascript; charset=utf-8", MODERATE_JS) }),
        )
        .merge(developer_pages())
        .merge(passkey_pages())
        .route(
            "/sandbox/{cap}/{peer}/",
            get(|s, Path((c, p)): Path<(String, usize)>| {
                sandbox::serve(s, Path((c, p, String::new())))
            }),
        )
        .route("/sandbox/{cap}/{peer}/{*path}", get(sandbox::serve))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            sandbox_host_guard,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            links_host_guard,
        ))
        .with_state(state)
        .layer(axum::middleware::from_fn(not_modified))
        .layer(axum::middleware::from_fn(log_request))
}

/// With `RUST_LOG=xdcstore::requests=debug`: each request's method and path (never the query, which can hold
/// codes, nor the key of a personal store address or a shared list) when it arrives, and its status and time when it is answered. Off by default; the tests use it to see
/// whether a request reached the service.
async fn log_request(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    if !tracing::enabled!(target: "xdcstore::requests", tracing::Level::DEBUG) {
        return next.run(req).await;
    }
    let method = req.method().clone();
    let path = match req.uri().path() {
        p if p.starts_with("/my/") => "/my/…".to_string(),
        p if p.starts_with("/list/") => "/list/…".to_string(),
        p => p.to_string(),
    };
    tracing::debug!(target: "xdcstore::requests", "{method} {path}");
    let started = std::time::Instant::now();
    let res = next.run(req).await;
    tracing::debug!(target: "xdcstore::requests", "{method} {path}: {} after {:?}", res.status().as_u16(), started.elapsed());
    res
}

fn passkey_pages() -> Router<Arc<AppState>> {
    let js = "text/javascript; charset=utf-8";
    Router::new()
        .route("/passkey", get(passkey_page))
        .route(
            "/static/passkey.js",
            get(move || async move { asset(js, PASSKEY_JS) }),
        )
        .route(
            "/static/passkey-names.js",
            get(move || async move { asset(js, PASSKEY_NAMES_JS) }),
        )
        .route(
            "/static/passkey-page.js",
            get(move || async move { asset(js, PASSKEY_PAGE_JS) }),
        )
        .route(
            "/static/passkey-signin.js",
            get(move || async move { asset(js, SIGNIN_JS) }),
        )
        .route("/auth/passkey", get(passkey_signin_page))
        .route("/api/passkeys/signin", post(passkeys::signin_start))
        .route("/api/passkeys/signin/finish", post(passkeys::signin_finish))
        .route("/api/passkeys", get(passkeys::list))
        .route(
            "/api/passkeys/{id}",
            axum::routing::delete(passkeys::remove).put(passkeys::rename),
        )
        .route("/api/passkeys/add", post(passkeys::add_start))
        .route("/api/passkeys/add/finish", post(passkeys::add_finish))
        .route("/api/passkeys/confirm", post(passkeys::confirm_start))
        .route(
            "/api/passkeys/confirm/finish",
            post(passkeys::confirm_finish),
        )
        .route("/api/passkeys/backup", post(passkeys::new_backup))
        .route("/api/passkeys/backup/use", post(passkeys::use_backup))
        .layer(axum::middleware::from_fn(no_store))
}

/// The developer pages and what they call, and the reviewers' list of claims. No CORS: they only work from here.
fn developer_pages() -> Router<Arc<AppState>> {
    let big = || axum::extract::DefaultBodyLimit::max(submit::MAX_BODY);
    let js = "text/javascript; charset=utf-8";
    let css = "text/css; charset=utf-8";
    let mut r = Router::new()
        .route("/developer/submit", get(submit_page))
        // the form's own files, with the same relative addresses as in the store
        .route(
            "/developer/submit.js",
            get(move || async move { asset(js, SUBMIT_JS) }),
        )
        .route(
            "/developer/submit.css",
            get(move || async move { asset(css, SUBMIT_CSS) }),
        )
        .route(
            "/developer/schema.js",
            get(move || async move { asset(js, SCHEMA_JS) }),
        )
        .route(
            "/static/developer.js",
            get(move || async move { asset(js, DEVELOPER_JS) }),
        )
        .route(
            "/static/developer.css",
            get(move || async move { asset(css, DEVELOPER_CSS) }),
        )
        .route(
            "/static/claims.js",
            get(move || async move { asset(js, CLAIMS_JS) }),
        )
        .route("/claims", get(claims_page))
        .route("/api/dev/apps", get(developer::overview))
        .route(
            "/api/dev/apps/{id}",
            get(developer::app).delete(developer::give_up),
        )
        .route("/api/dev/claim", get(claims::start).post(claims::claim))
        .route("/api/dev/claim/ask", post(claims::ask))
        .route("/api/dev/links", get(links::get).put(links::put))
        .route("/api/dev/form", get(submit::form))
        .route("/api/dev/submissions", post(submit::create).layer(big()))
        .route(
            "/api/dev/submissions/{n}",
            get(developer::one)
                .post(submit::change)
                .delete(developer::withdraw)
                .layer(big()),
        )
        .route("/api/dev/submissions/{n}/recheck", post(submit::recheck))
        .route(
            "/api/dev/waiting/{id}",
            get(waiting::one).delete(waiting::take_back),
        )
        .route("/api/waiting", get(waiting::list))
        .route(
            "/api/waiting/{id}",
            get(waiting::detail).post(waiting::decide),
        )
        .route("/api/waiting/{id}/file/{*rel}", get(waiting::file))
        .route("/api/waiting/{id}/before/{*rel}", get(waiting::before))
        .route("/api/waiting/{id}/shot/{i}", get(waiting::shot))
        .route("/api/claims", get(claims::list))
        .route("/api/claims/requests/{id}", post(claims::decide))
        .route("/api/claims/links", post(links::decide))
        .route(
            "/api/claims/{user}/{app}",
            axum::routing::delete(claims::remove),
        );
    for path in [
        "/developer",
        "/developer/app/{id}",
        "/developer/claim",
        "/developer/links",
        "/developer/submission/{n}",
        "/developer/waiting/{id}",
    ] {
        r = r.route(path, get(developer_page));
    }
    r.layer(axum::middleware::from_fn(no_store))
}

/// What the developer pages read is never shown again from a cache, such as with the Back button: a form with the
/// old texts would undo the last change.
async fn no_store(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let api = req.uri().path().starts_with("/api/");
    let mut res = next.run(req).await;
    if api {
        let no = axum::http::HeaderValue::from_static("no-store");
        res.headers_mut().insert(header::CACHE_CONTROL, no);
    }
    res
}

/// Signed out, a developer page leads to the sign-in and back.
async fn developer_page(
    State(st): State<Arc<AppState>>,
    user: Result<auth::SignedIn, Response>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    match user {
        Ok(_) => page(&st, team_page(&st.cfg, DEVELOPER_HTML)),
        Err(_) => to_login(&st, &headers, &uri),
    }
}

/// A page for reviewers and moderators, or the step that is missing. Without a role, the page itself says so.
fn staff_page(
    st: &AppState,
    headers: &HeaderMap,
    uri: &axum::http::Uri,
    html: impl FnOnce() -> String,
) -> Response {
    match auth::team(st, headers) {
        auth::Team::SignedOut => to_login(st, headers, uri),
        auth::Team::Confirm | auth::Team::Add => {
            let here = uri.path_and_query().map_or("/review", |p| p.as_str());
            Redirect::to(&format!("/passkey?next={}", login::urlencode(here))).into_response()
        }
        auth::Team::NoRole | auth::Team::In(_) => page(st, html()),
    }
}

async fn passkey_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    if !st.cfg.staff_passkeys && !st.passkeys.work() {
        return Redirect::to("/review").into_response();
    }
    let Some(s) = auth::cookie_session(&st, &headers) else {
        let here = uri.path_and_query().map_or("/passkey", |p| p.as_str());
        return Redirect::to(&format!("/login?next={}", login::urlencode(here))).into_response();
    };
    let (home, team) = match s.user.role {
        db::Role::User => ("/account", ""),
        _ => ("/moderate", " <span>team</span>"),
    };
    let html = team_page(&st.cfg, PASSKEY_HTML)
        .replace("__HOME__", home)
        .replace("__TEAM__", team);
    page(&st, html)
}

/// GET /auth/passkey: signing in with a passkey, for the store (`return_to` and `nonce`, like the other ways to sign
/// in). Passkeys belong to this service's domain, so it has to happen here. Afterwards /auth/session gives the store
/// its token, as it does for somebody who was signed in here already.
async fn passkey_signin_page(State(st): State<Arc<AppState>>, q: login::Q) -> Response {
    let ret = login::parse_return(&st, &q);
    if !st.passkeys.work() {
        return login::fail(&ret, "Passkeys don't work on this server.");
    }
    let (next, back) = match &ret {
        login::Return::Store(url, nonce) => (
            format!(
                "/auth/session?return_to={}&nonce={nonce}",
                login::urlencode(url)
            ),
            url.clone(),
        ),
        login::Return::Page(p) => (p.clone(), format!("/login?next={}", login::urlencode(p))),
        login::Return::Code(_) => ("/".into(), "/login".into()),
    };
    let html = SIGNIN_HTML
        .replace("__NEXT__", &esc(&next))
        .replace("__BACK__", &esc(&back));
    page(&st, html)
}

/// To the sign-in and back, or through the store if somebody is signed in there in this browser (login/open.rs).
fn to_login(st: &AppState, headers: &HeaderMap, uri: &axum::http::Uri) -> Response {
    if let Some(to) = login::open::through_store(st, headers, uri) {
        return Redirect::to(&to).into_response();
    }
    let here = uri.path_and_query().map_or("/developer", |p| p.as_str());
    let q: String = reqwest::Url::parse_with_params("http://x/", [("next", here)])
        .ok()
        .and_then(|u| u.query().map(String::from))
        .unwrap_or_default();
    Redirect::to(&format!("/login?{q}")).into_response()
}

/// The store's submit page (site/submit/), told to send to this service.
async fn submit_page(
    State(st): State<Arc<AppState>>,
    user: Result<auth::SignedIn, Response>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    if user.is_err() {
        return to_login(&st, &headers, &uri);
    }
    let policy = match st.cfg.store_origins.first() {
        Some(o) => format!("{}/?beta=1#privacy", esc(o)),
        None => "/developer".into(),
    };
    page(
        &st,
        SUBMIT_HTML
            .replace(
                "<meta name=\"xdcstore-mode\" content=\"static\">",
                "<meta name=\"xdcstore-mode\" content=\"service\">",
            )
            .replace(
                "<meta name=\"xdcstore-forgejo-servers\" content=\"codeberg.org\">",
                &format!(
                    "<meta name=\"xdcstore-forgejo-servers\" content=\"{}\">",
                    esc(&st.catalog.forgejo_servers().await.join(" "))
                ),
            )
            .replace("· xdc store</title>", "· __STORE_NAME__</title>")
            .replace("../#profile", "/developer")
            .replace("../#privacy", &policy),
    )
}

async fn claims_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    staff_page(&st, &headers, &uri, || team_page(&st.cfg, CLAIMS_HTML))
}

/// What the static store calls with its token: CORS for the store's origins.
fn store_api(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/api/me",
            get(auth::me)
                .put(reviews::settings)
                .delete(auth::delete_me)
                .options(|| async {}),
        )
        .route(
            "/api/helpful/mine",
            get(reviews::my_helpful).options(|| async {}),
        )
        .route(
            "/api/reviews/{id}/helpful",
            post(reviews::helpful).options(|| async {}),
        )
        .route(
            "/api/signin",
            post(login::handoff::start).options(|| async {}),
        )
        .route(
            "/api/signin/finish",
            post(login::handoff::finish).options(|| async {}),
        )
        .route("/api/open", post(login::open::ask).options(|| async {}))
        .route("/api/logout", post(auth::store_logout).options(|| async {}))
        .route("/api/ratings/mine", get(ratings::mine).options(|| async {}))
        .route(
            "/api/ratings/{app}",
            axum::routing::put(ratings::put)
                .delete(ratings::delete)
                .options(|| async {}),
        )
        .route(
            "/api/favourites",
            get(favourites::get)
                .post(favourites::change)
                .put(favourites::setting)
                .options(|| async {}),
        )
        .route(
            "/api/lists",
            get(lists::get).post(lists::make).options(|| async {}),
        )
        .route(
            "/api/lists/{id}",
            axum::routing::put(lists::change)
                .delete(lists::delete)
                .options(|| async {}),
        )
        .route(
            "/api/lists/{id}/link",
            post(shared::make).delete(shared::stop).options(|| async {}),
        )
        .route("/list/{key}", get(shared::page))
        .route("/list/{key}/", get(shared::page))
        .route("/list/{key}/list.json", get(shared::list))
        .route("/list/{key}/xdcget-lock.json", get(shared::desktop))
        .route(
            "/list/{key}/report",
            post(shared::report).options(|| async {}),
        )
        .route(
            "/api/address",
            get(address::get)
                .post(address::make)
                .delete(address::stop)
                .options(|| async {}),
        )
        .route("/my/{key}", get(address::page))
        .route("/my/{key}/", get(address::page))
        .route("/my/{key}/favourites.json", get(address::list))
        .route("/my/{key}/xdcget-lock.json", get(address::desktop))
        .route("/api/live", get(live::connect).options(|| async {}))
        .route("/api/reviews/mine", get(reviews::mine).options(|| async {}))
        .route(
            "/api/reviews/{app}",
            axum::routing::put(reviews::put)
                .delete(reviews::delete)
                .options(|| async {}),
        )
        .route(
            "/api/reviews/{id}/report",
            post(reviews::report).options(|| async {}),
        )
        .layer(axum::middleware::from_fn_with_state(
            state,
            auth::store_cors,
        ))
}

/// The ETag of a file: named after what is in it.
pub fn etag(data: &[u8]) -> String {
    format!("\"{}\"", &hex::encode(Sha256::digest(data))[..32])
}

/// A file with an ETag that the browser has already isn't sent again. The store asks for the ratings on every visit.
async fn not_modified(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let known = req.headers().get(header::IF_NONE_MATCH).cloned();
    let mut res = next.run(req).await;
    // a proxy that compresses puts W/ in front
    let same = |known: &str, tag: &str| {
        known
            .split(',')
            .any(|k| k.trim().trim_start_matches("W/") == tag)
    };
    if res.status() == StatusCode::OK
        && let (Some(known), Some(tag)) = (known, res.headers().get(header::ETAG))
        && let (Ok(known), Ok(tag)) = (known.to_str(), tag.to_str())
        && same(known, tag)
    {
        *res.status_mut() = StatusCode::NOT_MODIFIED;
        *res.body_mut() = axum::body::Body::empty();
        res.headers_mut().remove(header::CONTENT_LENGTH);
    }
    res
}

fn asset(ct: &'static str, body: &'static str) -> Response {
    (
        [
            (header::CONTENT_TYPE, ct.to_string()),
            (header::CACHE_CONTROL, "no-cache".into()),
            (header::ETAG, etag(body.as_bytes())),
        ],
        body,
    )
        .into_response()
}

/// The sign-in page's forms go to /auth/…, which redirects to the person's own server; CSP's
/// form-action also covers those redirects, so here it can't be limited to 'self'.
const LOGIN_CSP: &str = "default-src 'self'; style-src 'self'; img-src 'self' data:; \
frame-ancestors 'none'; base-uri 'none'";

/// The page with the store's icon for the browser tab and a phone's Home Screen, when the store's address is known. So a store with
/// its own icon has it here too.
fn with_icon(cfg: &config::Config, html: &str) -> String {
    match cfg.store_origins.first() {
        Some(o) => html.replacen(
            "</head>",
            &format!(
                "<link rel=\"icon\" href=\"{0}/icons/favicon.png\">\n\
                <link rel=\"apple-touch-icon\" href=\"{0}/icons/apple-touch-icon.png\">\n</head>",
                esc(o)
            ),
            1,
        ),
        None => html.to_string(),
    }
}

/// The same for browsers and password managers that only look at the usual addresses, like /favicon.ico.
fn store_icon(st: &AppState, file: &str) -> Response {
    match st.cfg.store_origins.first() {
        Some(o) => Redirect::temporary(&format!("{o}/icons/{file}")).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn favicon(State(st): State<Arc<AppState>>) -> Response {
    store_icon(&st, "favicon.png")
}

async fn touch_icon(State(st): State<Arc<AppState>>) -> Response {
    store_icon(&st, "apple-touch-icon.png")
}

/// Pictures may also come from the store: the app icons and the store's own.
fn allow_store_pictures(cfg: &config::Config, csp: &str) -> String {
    match cfg.store_origins.first() {
        Some(store) => csp.replace("img-src 'self'", &format!("img-src 'self' {store}")),
        None => csp.to_string(),
    }
}

fn page(st: &AppState, html: String) -> Response {
    page_with(named(st, with_icon(&st.cfg, &html)), page_csp(&st.cfg))
}

/// Puts the store's own name into a page (static/*.html never name one store).
fn named(st: &AppState, html: String) -> String {
    html.replace("__STORE_NAME__", &esc(&st.cfg.store_name))
}

fn page_with(html: String, csp: String) -> Response {
    (
        [
            (header::CONTENT_SECURITY_POLICY, csp),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::REFERRER_POLICY, "same-origin".into()),
            // never for the apps under review in the emulator's frames
            (
                header::HeaderName::from_static("permissions-policy"),
                "publickey-credentials-get=(self), publickey-credentials-create=(self)".into(),
            ),
        ],
        Html(html),
    )
        .into_response()
}

async fn review_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    staff_page(&st, &headers, &uri, || {
        team_page(&st.cfg, REVIEW_HTML).replace("__MONACO__", "/vendor/monaco/vs")
    })
}

#[derive(serde::Deserialize)]
struct LoginQuery {
    next: Option<String>,
}

/// The origin of an address, for a page's policy.
fn origin_of(url: &str) -> String {
    reqwest::Url::parse(url).map_or_else(|_| url.to_string(), |u| u.origin().ascii_serialization())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// The sign-in page of this service (reviewers, moderators). The store has its own sign-in sheet that
/// goes straight to /auth/….
async fn downloads_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    staff_page(&st, &headers, &uri, || team_page(&st.cfg, DOWNLOADS_HTML))
}

async fn login_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<LoginQuery>,
) -> Response {
    let next = q
        .next
        .as_deref()
        .and_then(login::local_path)
        .unwrap_or("/")
        .to_string();
    let note = login::last_error(&headers)
        .map(|e| format!("<p class=\"notice bad\" role=alert>{}</p>", esc(&e)))
        .unwrap_or_default();
    let start = login::start_value(&headers);
    let dc = if st.cfg.deltachat.is_some() {
        ""
    } else {
        " disabled title=\"Not set up on this server (XDCSTORE_DELTACHAT_URL)\""
    };
    let mut res = page_with(
        named(&st, with_icon(&st.cfg, LOGIN_HTML))
            .replace("__NOTE__", &note)
            .replace("__NEXT__", &esc(&next))
            .replace("__START__", &start)
            .replace("__DC__", dc)
            .replace(
                "__PASSKEY__",
                if st.passkeys.work() { "" } else { " hidden" },
            )
            .replace("__FEDI__", if st.cfg.fediverse { "" } else { " hidden" })
            .replace("__PRIVACY__", &privacy_link(&st.cfg)),
        allow_store_pictures(&st.cfg, LOGIN_CSP),
    );
    let clear = header::HeaderValue::from_static(login::CLEAR_ERROR);
    res.headers_mut().insert(header::SET_COOKIE, clear);
    res.headers_mut()
        .append(header::SET_COOKIE, login::start_cookie(&st, &start));
    res
}

/// The page a sign-in for the store inside Delta Chat ends on (login/handoff.rs): first whether the person wants
/// a code, then the code. Without a sign-in of this browser it says what happened.
pub fn code_page(
    st: &AppState,
    shown: Option<login::handoff::Shown>,
    error: Option<String>,
) -> Response {
    let body = match shown {
        Some(login::handoff::Shown { who, code }) => {
            let who = if who.is_empty() {
                "your Delta Chat account"
            } else {
                &who
            };
            let no = r#"<form method="post" class="stack"><input type="hidden" name="answer" value="no"><button class="btn big">I didn't start this</button></form>"#;
            match code {
                Some(c) => format!(
                    r#"<h1>Your code</h1>
<p class="muted">Go back to Delta Chat, open the apps again and type this code.</p>
<section class="auth-card"><p class="signin-code" id="code">{} {}</p><button class="btn primary big" id="copy" type="button">Copy code</button><p class="fine">Works once, for 10 minutes. Signs in <b>{}</b>.</p></section>
<p class="visually-hidden" role="status" id="said"></p>
<p class="notice bad"><b>Never send this code to anyone.</b> Whoever has it can sign in as you. Type it only in Delta Chat on your own device.</p>
{no}"#,
                    &c[..3],
                    &c[3..],
                    esc(who)
                ),
                None => format!(
                    r#"<h1>Sign in inside Delta Chat?</h1>
<p class="muted">You are <b>{}</b>. If you just tapped “Sign in” in the store inside Delta Chat, get a code for it here.</p>
<form method="post" class="stack"><input type="hidden" name="answer" value="yes"><button class="btn primary big">Show my code</button></form>
{no}
<p class="fine after">If somebody sent you a link to this page, don't go on: they want to sign in as you.</p>"#,
                    esc(who)
                ),
            }
        }
        None => format!(
            r#"<h1>{}</h1>
<p class="muted">{} To sign in, go back to the store inside Delta Chat and start again.</p>"#,
            if error.is_some() {
                "That didn't work"
            } else {
                "No code here"
            },
            esc(error.as_deref().unwrap_or(
                "There is no open sign-in in this browser. It was used, cancelled, or took too long."
            ))
        ),
    };
    // with_icon and the name first, so nothing in a person's name is taken for a placeholder
    let html = named(st, with_icon(&st.cfg, CODE_HTML)).replace("__BODY__", &body);
    let mut res = page_with(html, page_csp(&st.cfg));
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    res
}

async fn moderate_page(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    staff_page(&st, &headers, &uri, || team_page(&st.cfg, MODERATE_HTML))
}

/// A page for the team or for developers, with the way back to the store in its header, when the store's address is known.
fn team_page(cfg: &config::Config, html: &str) -> String {
    let link = cfg.store_origins.first().map(|o| {
        format!(
            "<a class=\"to-store\" href=\"{}/#xs_continue=quiet\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M14.71 6.71a.996.996 0 0 0-1.41 0L8.71 11.3a.996.996 0 0 0 0 1.41l4.59 4.59a.996.996 0 1 0 1.41-1.41L10.83 12l3.88-3.88c.39-.39.38-1.03 0-1.41z\"/></svg>Store</a>",
            esc(o)
        )
    });
    let passkey = if cfg.staff_passkeys {
        "<a class=\"link\" href=\"/passkey\">Passkeys</a>"
    } else {
        ""
    };
    html.replace("__STORE__", &link.unwrap_or_default())
        .replace("__PASSKEYS__", passkey)
}

/// " More in the privacy policy." with a link to the store's policy, when the store's address is known.
fn privacy_link(cfg: &config::Config) -> String {
    match cfg.store_origins.first() {
        Some(o) => format!(
            " More in the <a href=\"{}/#privacy\">privacy policy</a>.",
            esc(o)
        ),
        None => String::new(),
    }
}

/// Where a plain user lands after signing in on this service: who they are, and the way back.
async fn account_page(
    State(st): State<Arc<AppState>>,
    user: Result<auth::SignedIn, Response>,
) -> Response {
    let Ok(auth::SignedIn(u)) = user else {
        return Redirect::to("/login?next=/account").into_response();
    };
    page(
        &st,
        ACCOUNT_HTML
            .replace(
                "__NAME__",
                &esc(if u.name.is_empty() {
                    "Your Delta Chat account"
                } else {
                    &u.name
                }),
            )
            .replace("__HANDLE__", &esc(&auth::handle(&u.identity)))
            .replace("__IDENTITY__", &esc(&u.identity))
            .replace(
                "__STORE__",
                &login::store_continue(&st)
                    .map(|to| {
                        format!(
                            "<a class=\"btn primary\" href=\"{}\">Back to the store</a>",
                            esc(&to)
                        )
                    })
                    .unwrap_or_default(),
            ),
    )
}

/// A file of the pinned Monaco version, from the copy in `cache` or else from `cdn`. Its sha256 must be the known
/// one either way, so whoever controls the CDN can't run code in the reviewer's session.
async fn monaco_file(cdn: &str, cache: &std::path::Path, rel: &str) -> anyhow::Result<Vec<u8>> {
    static FILES: LazyLock<HashMap<String, String>> =
        LazyLock::new(|| serde_json::from_str(MONACO_FILES).unwrap_or_default());
    let want = FILES
        .get(rel)
        .ok_or_else(|| anyhow::anyhow!("not a Monaco file"))?;
    let good = |d: &[u8]| hex::encode(Sha256::digest(d)) == *want;
    // named by content, so neither the path nor an older version can clash
    let kept = cache.join(want);
    if let Ok(d) = tokio::fs::read(&kept).await
        && good(&d)
    {
        return Ok(d);
    }
    static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap_or_default()
    });
    let res = HTTP
        .get(format!("{cdn}/{rel}"))
        .send()
        .await?
        .error_for_status()?;
    let d = res.bytes().await?.to_vec();
    if !good(&d) {
        anyhow::bail!("{rel} from the CDN is not the known file");
    }
    tokio::fs::create_dir_all(cache).await?;
    let tmp = cache.join(format!("{want}.{:x}", rand::random::<u64>()));
    tokio::fs::write(&tmp, &d).await?;
    tokio::fs::rename(&tmp, &kept).await?;
    Ok(d)
}

/// The Monaco editor: from XDCSTORE_MONACO_DIR (the package's min/ folder) if set, else fetched once from the
/// CDN, checked and kept in the data folder. Without it the review page shows plain text.
async fn monaco(State(st): State<Arc<AppState>>, Path(rel): Path<String>) -> Response {
    let rel = rel.trim_start_matches('/'); // Monaco's workers ask for "//vs/..."
    let p = PathBuf::from(rel);
    let data = match st.cfg.monaco_dir.as_ref() {
        Some(dir) => match bundles::safe_join(dir, rel) {
            Some(p) => tokio::fs::read(&p).await.map_err(Into::into),
            None => return StatusCode::BAD_REQUEST.into_response(),
        },
        None => {
            let name = rel.strip_prefix("vs/").unwrap_or_default();
            monaco_file(MONACO_CDN, &st.cfg.data_dir.join("monaco"), name).await
        }
    };
    let ct = match p.extension().and_then(|e| e.to_str()) {
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    };
    match data {
        Ok(d) => (
            [
                (header::CONTENT_TYPE, ct.to_string()),
                (header::CACHE_CONTROL, "max-age=86400".into()),
                (header::ETAG, etag(&d)), // after a day the browser asks, and needn't load 10 MB again
            ],
            d,
        )
            .into_response(),
        Err(e) => {
            tracing::warn!("code editor: {rel}: {e:#}");
            StatusCode::NOT_FOUND.into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_file_the_browser_has_is_not_sent_again() {
        use tower::ServiceExt;
        let files = Router::new()
            .route("/a", get(|| async { asset("text/css", "a {}") }))
            .layer(axum::middleware::from_fn(not_modified));
        let ask = |known: Option<String>| {
            let mut req = axum::http::Request::get("/a");
            if let Some(known) = known {
                req = req.header(header::IF_NONE_MATCH, known);
            }
            let res = files
                .clone()
                .oneshot(req.body(axum::body::Body::empty()).unwrap());
            async {
                let (head, body) = res.await.unwrap().into_parts();
                let body = axum::body::to_bytes(body, 99).await.unwrap();
                (head.status.as_u16(), head.headers, body.len())
            }
        };
        let (status, headers, size) = ask(None).await;
        let tag = headers[header::ETAG].to_str().unwrap().to_string();
        assert_eq!((status, size), (200, 4));
        for known in [tag.clone(), format!("\"x\", W/{tag}")] {
            let (status, headers, size) = ask(Some(known)).await;
            assert_eq!((status, size), (304, 0));
            assert_eq!(headers[header::CACHE_CONTROL], "no-cache");
        }
        assert_eq!(ask(Some("\"x\"".into())).await.0, 200);
    }

    /// Every store has its own name: pages use __STORE_NAME__, scripts read it from the page's title.
    #[test]
    fn static_pages_name_no_store() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/static");
        for f in std::fs::read_dir(dir).unwrap() {
            let f = f.unwrap().path();
            let text = std::fs::read_to_string(&f).unwrap().to_lowercase();
            assert!(!text.contains("xdc store"), "{}", f.display());
        }
    }

    #[tokio::test]
    async fn only_the_known_monaco_files() {
        // a "CDN" that answers everything with its own script
        let cdn = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", cdn.local_addr().unwrap());
        let evil = Router::new().fallback(|| async { "alert(1)" });
        tokio::spawn(async { axum::serve(cdn, evil).await });
        let cache = std::env::temp_dir().join(format!("xs-monaco-{:x}", rand::random::<u64>()));
        let e = monaco_file(&base, &cache, "loader.js").await.unwrap_err();
        assert!(e.to_string().contains("not the known file"), "{e}");
        assert!(monaco_file(&base, &cache, "../x.js").await.is_err());
        assert!(!cache.exists(), "nothing is kept");
    }
}
