//! xdc store submission and review service.
//!
//! One binary with SQLite: a guided submit form that opens a pull request on the store
//! repository, a page where developers follow their submission and upload new versions,
//! and a reviewer UI (two-peer emulator, CI screenshots, code viewer, AI report) whose
//! "Approve" merges the PR. Everything people browse stays static; if this service is down,
//! the store still works, only submitting and reviewing wait.
//!
//! Configuration is read from the environment, see `config.rs` and `server/README.md`.

mod config;
mod db;
mod forge;
mod review;
mod sandbox;
mod setup;
mod submit;
mod util;
mod xdc;

use anyhow::Context;
use axum::{
    extract::{DefaultBodyLimit, Request, State},
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use std::sync::Arc;

pub struct AppState {
    pub cfg: config::Config,
    pub db: db::Db,
    pub forge: Arc<dyn forge::Forge>,
    pub login_guard: review::LoginGuard,
}

pub type S = Arc<AppState>;

impl AppState {
    pub fn submission_dir(&self, id: &str) -> std::path::PathBuf {
        self.cfg.data_dir.join("submissions").join(id)
    }
    pub fn upload_path(&self, token: &str) -> std::path::PathBuf {
        self.cfg.data_dir.join("uploads").join(format!("{token}.xdc"))
    }
}

/// Embedded web assets: (path, content type, body).
const ASSETS: &[(&str, &str, &str)] = &[
    ("style.css", "text/css", include_str!("../web/style.css")),
    ("common.js", "text/javascript", include_str!("../web/common.js")),
    ("submit.js", "text/javascript", include_str!("../web/submit.js")),
    ("manage.js", "text/javascript", include_str!("../web/manage.js")),
    ("review-list.js", "text/javascript", include_str!("../web/review-list.js")),
    ("review.js", "text/javascript", include_str!("../web/review.js")),
    ("emulator.js", "text/javascript", include_str!("../web/emulator.js")),
    ("login.js", "text/javascript", include_str!("../web/login.js")),
    ("setup.js", "text/javascript", include_str!("../web/setup.js")),
];

async fn asset(axum::extract::Path(name): axum::extract::Path<String>) -> Response {
    match ASSETS.iter().find(|(n, _, _)| *n == name) {
        Some((_, ty, body)) => ([(header::CONTENT_TYPE, *ty), (header::CACHE_CONTROL, "no-cache")], *body).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

pub fn page(body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-cache")], body).into_response()
}

/// Public settings the pages need.
async fn public_config(State(s): State<S>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "store_url": s.cfg.store_url,
        "forge": s.forge.name(),
        "max_xdc_mb": s.cfg.max_xdc_bytes / 1024 / 1024,
        "behaviours": xdc::BEHAVIOURS.iter().map(|(id, label, help)| serde_json::json!({"id": id, "label": label, "help": help})).collect::<Vec<_>>(),
        "categories": submit::CATEGORIES.iter().map(|(id, label)| serde_json::json!({"id": id, "label": label})).collect::<Vec<_>>(),
    }))
}

/// Security headers for the service's own pages, and the split between the main host and
/// the sandbox host when SANDBOX_ORIGIN is a separate origin.
async fn headers(State(s): State<S>, req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let is_sandbox_path = path.starts_with("/sandbox/");
    if let Some(sandbox_host) = util::origin_host(&s.cfg.sandbox_origin) {
        let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or_default();
        if (host == sandbox_host) != is_sandbox_path {
            return StatusCode::NOT_FOUND.into_response();
        }
    }
    let mut res = next.run(req).await;
    if is_sandbox_path {
        return res; // sandbox.rs sets its own policy
    }
    let monaco = util::origin_of(&s.cfg.monaco_base_url).unwrap_or_default();
    let frames = if s.cfg.sandbox_origin.is_empty() { "'self'".to_string() } else { s.cfg.sandbox_origin.clone() };
    let csp = format!(
        "default-src 'self'; script-src 'self' {monaco}; style-src 'self' 'unsafe-inline' {monaco}; font-src 'self' data: {monaco}; \
         img-src 'self' data: blob:; frame-src {frames}; worker-src 'self' blob: data:; connect-src 'self' {monaco}; \
         form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'"
    );
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&csp) {
        h.insert(header::CONTENT_SECURITY_POLICY, v);
    }
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let cfg = config::Config::from_env()?;
    std::fs::create_dir_all(cfg.data_dir.join("uploads"))?;
    std::fs::create_dir_all(cfg.data_dir.join("submissions"))?;
    let db = db::Db::open(&cfg.data_dir.join("store.db")).context("opening the database")?;
    let forge: Arc<dyn forge::Forge> = match &cfg.forge {
        config::ForgeConfig::GitHub(g) => Arc::new(forge::github::GitHub::new(g.clone())?),
        config::ForgeConfig::None => {
            tracing::warn!("FORGE=none: submissions stay local, no pull requests are opened");
            Arc::new(forge::NoForge)
        }
    };
    let listen = cfg.listen.clone();
    let state: S = Arc::new(AppState { cfg, db, forge, login_guard: Default::default() });
    tokio::spawn(submit::clean_uploads(state.clone()));

    let max_body = state.cfg.max_xdc_bytes + 1024 * 1024;
    let app = Router::new()
        // developers
        .route("/", get(|| async { page(include_str!("../web/submit.html")) }))
        .route("/manage/{id}", get(|| async { page(include_str!("../web/manage.html")) }))
        .route("/api/config", get(public_config))
        .route("/api/inspect", post(submit::inspect))
        .route("/api/submit", post(submit::submit))
        .route("/api/manage/{id}", get(submit::manage_get))
        .route("/api/manage/{id}/version", post(submit::manage_version))
        .route("/api/manage/{id}/withdraw", post(submit::manage_withdraw))
        .route("/webhook", post(submit::webhook))
        // reviewers
        .route("/review/login", get(|| async { page(include_str!("../web/login.html")) }))
        .route("/review", get(review::list_page))
        .route("/review/{id}", get(review::detail_page))
        .route("/api/review/login", post(review::login))
        .route("/api/review/logout", post(review::logout))
        .route("/api/review/submissions", get(review::list))
        .route("/api/review/submissions/{id}", get(review::detail))
        .route("/api/review/submissions/{id}/source", get(review::source))
        .route("/api/review/submissions/{id}/screenshots/{name}", get(review::screenshot))
        .route("/api/review/submissions/{id}/xdc", get(review::download))
        .route("/api/review/submissions/{id}/refresh", post(review::refresh))
        .route("/api/review/submissions/{id}/approve", post(review::approve))
        .route("/api/review/submissions/{id}/reject", post(review::reject))
        .route("/api/review/submissions/{id}/comment", post(review::comment))
        // forks: register a GitHub App with the manifest flow
        .route("/setup/github-app", get(setup::setup_page))
        .route("/setup/github-app/callback", get(setup::callback_page))
        .route("/api/setup/github-app/manifest", post(setup::manifest))
        .route("/api/setup/github-app/convert", post(setup::convert))
        // submitted apps, for the emulator
        .route("/sandbox/{id}/{peer}/{*path}", get(sandbox::serve))
        .route("/monaco/{*path}", get(review::monaco))
        .route("/assets/{name}", get(asset))
        .route("/healthz", get(|| async { "ok" }))
        .layer(DefaultBodyLimit::max(max_body))
        .layer(middleware::from_fn_with_state(state.clone(), headers))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!("listening on {listen}");
    axum::serve(listener, app).await?;
    Ok(())
}
