//! Download counts: one number per app and day, and nothing about who it was.
//!
//! The static store calls `GET /api/downloads/{app}/count` when someone taps "Get". It is a GET because
//! Delta Chat's app picker on Android loads every request of the page itself, as a GET. Nobody has to be
//! signed in, so the numbers are a rough signal, not proof: see docs/SERVER.md.

use crate::AppState;
use crate::auth::Reviewer;
use crate::catalog::Known;
use crate::limits::ClientIp;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Which client was counted for which app, so a double tap or a retry counts once. In memory only, and
/// emptied every hour; the privacy policy promises that.
pub type Counted = Mutex<HashSet<(Option<IpAddr>, String)>>;

const FORGET_AFTER: Duration = Duration::from_secs(3600);
/// Stop counting until the next hour rather than use up the memory.
const MAX_COUNTED: usize = 200_000;

pub async fn forget_clients(st: Arc<AppState>) {
    loop {
        tokio::time::sleep(FORGET_AFTER).await;
        // a new set, so the memory with the addresses is given back too
        *st.counted.lock().unwrap() = HashSet::new();
    }
}

pub fn today() -> i64 {
    crate::db::now() / 86400
}

pub async fn count(
    State(st): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Path(app): Path<String>,
) -> Response {
    let code = match st.catalog.knows(&app).await {
        Known::Yes => {
            let first = {
                let mut counted = st.counted.lock().unwrap();
                counted.len() < MAX_COUNTED && counted.insert((ip, app.clone()))
            };
            match first.then(|| st.db.count_download(&app, today())) {
                Some(Err(e)) => {
                    tracing::error!("counting a download of {app}: {e:#}");
                    StatusCode::INTERNAL_SERVER_ERROR
                }
                _ => StatusCode::NO_CONTENT,
            }
        }
        Known::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        Known::No | Known::NoList => StatusCode::NOT_FOUND,
    };
    (code, [(header::CACHE_CONTROL, "no-store")]).into_response()
}

/// GET /api/downloads: the numbers, for reviewers only. The public never gets exact ones (docs/PLAN.md).
pub async fn list(_: Reviewer, State(st): State<Arc<AppState>>) -> Response {
    match st.db.downloads(today()) {
        Ok(apps) => axum::Json(serde_json::json!({
            "counting": st.cfg.apps_source.is_some(),
            "apps": apps,
        }))
        .into_response(),
        Err(e) => {
            tracing::error!("download counts: {e:#}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}
