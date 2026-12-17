//! The static side: what people read is written as JSON files that a CDN (or any web server) serves,
//! so the store keeps working when this service is down.
//!
//! Files are written into XDCSTORE_EXPORT_DIR (default `<data>/public`) when something changed, at most
//! every XDCSTORE_EXPORT_SECS (default 300). XDCSTORE_EXPORT_HOOK, if set, runs after each export (with
//! `sh -c`, in the export folder), e.g. an rsync or a CDN upload. The service also serves the folder at
//! /public/ with open CORS, for setups that put the CDN straight in front of it.
//!
//! - `ratings.json`: `{ "generated_at": …, "apps": { "<id>": { "count", "average", "histogram", "reviews" } } }`
//! - `reviews/<id>.json`: `{ "generated_at": …, "reviews": [{ "id", "name", "handle", "stars", "body", "date" }] }`,
//!   published reviews only, newest first, for every app that has any.

use crate::AppState;
use crate::bundles::safe_join;
use anyhow::Result;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

pub struct Export {
    pub dir: PathBuf,
    pub every: Duration,
    pub hook: Option<String>,
    changed: AtomicBool,
}

impl Export {
    pub fn new(dir: PathBuf, every: Duration, hook: Option<String>) -> Self {
        // export once at start, so the files exist
        Self {
            dir,
            every,
            hook,
            changed: AtomicBool::new(true),
        }
    }

    /// Something people read changed; the next round writes the files.
    pub fn dirty(&self) {
        self.changed.store(true, Ordering::Relaxed);
    }

    fn take_dirty(&self) -> bool {
        self.changed.swap(false, Ordering::Relaxed)
    }
}

/// Write `name` in `dir` so readers never see half a file.
pub fn write_json(dir: &FsPath, name: &str, v: &Value) -> Result<()> {
    let path = dir.join(name);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(v)?)?;
    std::fs::rename(tmp, path)?;
    Ok(())
}

/// Write every export file now.
pub fn export_all(st: &AppState) -> Result<()> {
    let dir = &st.export.dir;
    std::fs::create_dir_all(dir)?;
    let generated_at = crate::db::now();
    let reviews = st.db.public_reviews()?;
    let mut apps: serde_json::Map<String, Value> = st
        .db
        .summaries()?
        .into_iter()
        .map(|(id, s)| (id, json!(s)))
        .collect();
    for (id, list) in &reviews {
        if let Some(a) = apps.get_mut(id) {
            a["reviews"] = json!(list.len());
        }
    }
    write_json(
        dir,
        "ratings.json",
        &json!({ "generated_at": generated_at, "apps": apps }),
    )?;
    // one file per app with published reviews; files of apps that have none left go away
    let rdir = dir.join("reviews");
    std::fs::create_dir_all(&rdir)?;
    let keep: std::collections::HashSet<String> =
        reviews.iter().map(|(id, _)| format!("{id}.json")).collect();
    for e in std::fs::read_dir(&rdir)? {
        let name = e?.file_name().to_string_lossy().to_string();
        if !keep.contains(&name) {
            let _ = std::fs::remove_file(rdir.join(name));
        }
    }
    for (id, list) in reviews {
        write_json(
            &rdir,
            &format!("{id}.json"),
            &json!({ "generated_at": generated_at, "reviews": list }),
        )?;
    }
    Ok(())
}

/// The export loop, started from main.
pub async fn run(st: Arc<AppState>) {
    loop {
        if st.export.take_dirty() {
            let s = st.clone();
            match tokio::task::spawn_blocking(move || export_all(&s)).await {
                Ok(Ok(())) => {
                    tracing::info!("exported to {}", st.export.dir.display());
                    if let Some(hook) = &st.export.hook {
                        let out = tokio::process::Command::new("sh")
                            .arg("-c")
                            .arg(hook)
                            .current_dir(&st.export.dir)
                            .status()
                            .await;
                        if !out.as_ref().is_ok_and(|s| s.success()) {
                            tracing::warn!("export hook failed: {out:?}");
                        }
                    }
                }
                Ok(Err(e)) => {
                    tracing::warn!("export failed: {e}");
                    st.export.dirty();
                }
                Err(e) => tracing::warn!("export task: {e}"),
            }
        }
        tokio::time::sleep(st.export.every).await;
    }
}

/// GET /public/{path}: the export folder, readable from any origin.
pub async fn serve(State(st): State<Arc<AppState>>, Path(rel): Path<String>) -> Response {
    let Some(p) = safe_join(&st.export.dir, &rel) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if p.extension().and_then(|e| e.to_str()) != Some("json") {
        return StatusCode::NOT_FOUND.into_response();
    }
    match tokio::fs::read(&p).await {
        Ok(d) => (
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "public, max-age=60"),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
            ],
            d,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
