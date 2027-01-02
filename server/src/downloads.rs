//! Download counts: one number per app and day, and nothing about who it was.
//!
//! The static store calls `GET /api/downloads/{app}/count` when someone taps "Get". It is a GET because
//! Delta Chat's app picker on Android loads every request of the page itself, as a GET. Nobody has to be
//! signed in, so the numbers are a rough signal, not proof: see docs/SERVER.md.
//!
//! Delta Chat Desktop shows its own list of the store's apps (`xdcget-lock.json`) instead of the page. When
//! downloads are counted, the addresses in it are `GET /api/downloads/{app}/file`, which counts and sends
//! Desktop on to the file in the store.

use crate::AppState;
use crate::auth::Reviewer;
use crate::catalog::Known;
use crate::limits::ClientIp;
use axum::extract::{Path, State};
use axum::http::{Method, StatusCode, header};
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

/// Add one for `app` if it is in the store and this client wasn't counted for it in the last hour.
async fn add_one(st: &AppState, ip: Option<IpAddr>, app: &str) -> StatusCode {
    match st.catalog.knows(app).await {
        Known::Yes => {
            let first = {
                let mut counted = st.counted.lock().unwrap();
                counted.len() < MAX_COUNTED && counted.insert((ip, app.to_string()))
            };
            match first.then(|| st.db.count_download(app, today())) {
                Some(Err(e)) => {
                    tracing::error!("counting a download of {app}: {e:#}");
                    StatusCode::INTERNAL_SERVER_ERROR
                }
                _ => StatusCode::NO_CONTENT,
            }
        }
        Known::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        Known::No | Known::NoList => StatusCode::NOT_FOUND,
    }
}

pub async fn count(
    State(st): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    Path(app): Path<String>,
) -> Response {
    let code = add_one(&st, ip, &app).await;
    (code, [(header::CACHE_CONTROL, "no-store")]).into_response()
}

/// Where the store keeps an app's file: next to its apps.json, as scripts/build_apps.py writes it. Only the
/// app id comes from the request, and a valid one can't lead out of that folder.
fn file_url(apps_source: Option<&str>, app: &str) -> Option<String> {
    let store = apps_source?.strip_suffix("/apps.json")?;
    let web = store.starts_with("https://") || store.starts_with("http://");
    (web && crate::submit::valid_id(app)).then(|| format!("{store}/apps/{app}.xdc"))
}

/// GET /api/downloads/{app}/file. The file matters more than the number: if counting fails, or the app is
/// so new that it isn't in our copy of the app list yet, Desktop still gets sent on. A HEAD request isn't
/// counted; the build uses one to see if this works before it puts these addresses into the list.
pub async fn file(
    State(st): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    method: Method,
    Path(app): Path<String>,
) -> Response {
    let Some(url) = file_url(st.cfg.apps_source.as_deref(), &app) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if method == Method::GET {
        // on its own, so loading the app list again never keeps a download waiting
        tokio::spawn(async move { add_one(&st, ip, &app).await });
    }
    let headers = [
        (header::LOCATION, url),
        (header::CACHE_CONTROL, "no-store".to_string()),
    ];
    (StatusCode::FOUND, headers).into_response()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_only_ever_the_stores_own() {
        let list = Some("https://store.example/sub/apps.json");
        assert_eq!(
            file_url(list, "md-docs").unwrap(),
            "https://store.example/sub/apps/md-docs.xdc"
        );
        for bad in [
            "../secret",
            "a/b",
            "https://evil.example/x",
            "evil.example\r\nx: y",
            "UP",
            "",
        ] {
            assert_eq!(file_url(list, bad), None, "{bad:?}");
        }
        assert_eq!(file_url(Some("/data/apps.json"), "md-docs"), None);
        assert_eq!(file_url(None, "md-docs"), None);
    }
}
