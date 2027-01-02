//! xdcstore: the one small service of the xdc store.
//!
//! Everything people *read* in the store stays static (JSON on a CDN). This service does the parts that
//! need a server: today the review UI for app submissions and download counts; next login (Fediverse, Delta Chat), star
//! ratings and moderated text reviews (see issue #24). If it is down, browsing the store still works.

pub mod auth;
pub mod bundles;
pub mod catalog;
pub mod config;
pub mod db;
pub mod downloads;
pub mod forge;
pub mod limits;
pub mod polished;
pub mod review;
pub mod sandbox;
pub mod submit;

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header};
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
    pub limits: Limits,
    /// The store's app ids (see catalog.rs).
    pub catalog: catalog::Catalog,
    /// Who was counted for which app in the last hour, in memory only (see downloads.rs).
    pub counted: downloads::Counted,
}

/// Rate limits, in memory only (see limits.rs).
pub struct Limits {
    /// Failed reviewer logins: 10 per client per 15 minutes. No overall cap: it would let anyone lock
    /// the reviewers out, and the token is long and random (docs/SERVER.md), so per-client limits are
    /// enough. Clients whose address isn't known share one budget.
    pub login_failures: limits::Limiter,
    /// Anonymous app uploads: 5 per client per hour, 50 overall per day.
    pub submit_client: limits::Limiter,
    pub submit_total: limits::Limiter,
}

impl Default for Limits {
    fn default() -> Self {
        use std::time::Duration;
        Self {
            login_failures: limits::Limiter::new(10, usize::MAX, Duration::from_secs(15 * 60)),
            submit_client: limits::Limiter::new(5, usize::MAX, Duration::from_secs(3600)),
            submit_total: limits::Limiter::new(usize::MAX, 50, Duration::from_secs(24 * 3600)),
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
const LOGIN_HTML: &str = include_str!("../static/login.html");
const MONACO_CDN: &str = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs";

/// sha256 of every file of that version's min/vs folder, from the npm package (npm checks its integrity).
const MONACO_FILES: &str = include_str!("../static/monaco-files.json");

const PAGE_CSP: &str = "default-src 'self'; script-src 'self'; \
style-src 'self' 'unsafe-inline'; font-src 'self' data:; \
img-src 'self' data: blob:; frame-src 'self'; worker-src 'self' blob: data:; connect-src 'self'; \
frame-ancestors 'none'; form-action 'self'; base-uri 'none'";

/// The staff pages' CSP; with a sandbox domain, the emulator's frames come from its subdomains.
fn page_csp(cfg: &config::Config) -> String {
    match &cfg.sandbox_domain {
        Some(d) => PAGE_CSP.replace("frame-src 'self'", &format!("frame-src {}", d.csp_source())),
        None => PAGE_CSP.to_string(),
    }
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

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/", get(|| async { Redirect::to("/review") }))
        .route("/healthz", get(|| async { "ok" }))
        .route("/login", get(login_page).post(auth::login))
        .route("/logout", post(auth::logout))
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
            "/static/schema.js",
            get(|| async { asset("text/javascript; charset=utf-8", SCHEMA_JS) }),
        )
        .route(
            "/static/polished.json",
            get(|| async { asset("application/json", polished::CRITERIA_JSON) }),
        )
        .route("/vendor/monaco/{*path}", get(monaco))
        .route("/api/me", get(auth::me))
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
        .route("/webhook", post(review::webhook))
        .route(
            "/api/submit",
            post(submit::submit)
                .options(submit::preflight)
                .layer(axum::extract::DefaultBodyLimit::max(submit::MAX_BODY)),
        )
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
        .with_state(state)
}

fn asset(ct: &'static str, body: &'static str) -> Response {
    (
        [
            (header::CONTENT_TYPE, ct),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        body,
    )
        .into_response()
}

fn page(st: &AppState, html: String) -> Response {
    (
        [
            (header::CONTENT_SECURITY_POLICY, page_csp(&st.cfg)),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::REFERRER_POLICY, "same-origin".into()),
        ],
        Html(html),
    )
        .into_response()
}

async fn review_page(State(st): State<Arc<AppState>>) -> Response {
    page(&st, REVIEW_HTML.replace("__MONACO__", "/vendor/monaco/vs"))
}

async fn downloads_page(State(st): State<Arc<AppState>>) -> Response {
    page(&st, DOWNLOADS_HTML.into())
}

async fn login_page(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let note = if st.cfg.reviewer_token.is_none() {
        "<p class=warn>Reviewer login is not set up on this server (XDCSTORE_REVIEWER_TOKEN).</p>"
    } else if q.contains_key("failed") {
        "<p class=warn role=alert id=login-error>That token didn't work.</p>"
    } else {
        ""
    };
    page(&st, LOGIN_HTML.replace("__NOTE__", note))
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
                (header::CONTENT_TYPE, ct),
                (header::CACHE_CONTROL, "max-age=86400"),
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
