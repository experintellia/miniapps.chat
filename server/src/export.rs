//! The static side: what people read is written as JSON files that a CDN (or any web server) serves,
//! so the store keeps working when this service is down.
//!
//! Files are written into XDCSTORE_EXPORT_DIR (default `<data>/public`) when something changed, at most
//! every XDCSTORE_EXPORT_SECS (default 300). XDCSTORE_EXPORT_HOOK, if set, runs after each export (with
//! `sh -c`, in the export folder), e.g. an rsync or a CDN upload; if it fails, it runs again next
//! round. The service also serves the folder at /public/ with open CORS, for setups that put the CDN
//! straight in front of it.
//!
//! - `ratings.json`: `{ "generated_at": …, "apps": { "<id>": { "count", "average", "histogram", "reviews" } } }`
//! - `reviews/<id>.json`: `{ "generated_at": …, "reviews": [{ "id", "name", "handle", "stars", "body", "date" }] }`,
//!   published reviews only, newest first, for every app that has any.
//! - `developers.json`: `{ "generated_at": …, "developers": { "github.com/<owner>": { "website", "donate" } } }`, the
//!   links that developers set for their page and a reviewer accepted (see links.rs).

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

/// Write every export file now. True if anything in them changed. Without the app list (`apps`), nobody knows whose
/// links count, so their file only loses what is certainly over.
pub fn export_all(st: &AppState, apps_now: Option<&crate::catalog::Apps>) -> Result<bool> {
    let dir = &st.export.dir;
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
    let mut changed = write_ratings(dir, apps)?;
    let links = match apps_now {
        Some(now) => Some(crate::links::public(st, now)?),
        None => match read_json(dir, "developers.json").map(|mut v| v["developers"].take()) {
            Some(Value::Object(old)) => Some(crate::links::still_public(st, old)?),
            _ => None,
        },
    };
    if let Some(links) = links {
        changed |= write_if_changed(dir, "developers.json", "developers", Value::Object(links))?;
    }
    // one file per app with published reviews; files of apps that have none left go away
    let rdir = dir.join("reviews");
    std::fs::create_dir_all(&rdir)?;
    let keep: std::collections::HashSet<String> =
        reviews.iter().map(|(id, _)| format!("{id}.json")).collect();
    for e in std::fs::read_dir(&rdir)? {
        let name = e?.file_name().to_string_lossy().to_string();
        if !keep.contains(&name) && std::fs::remove_file(rdir.join(name)).is_ok() {
            changed = true;
        }
    }
    for (id, list) in reviews {
        changed |= write_if_changed(&rdir, &format!("{id}.json"), "reviews", json!(list))?;
    }
    Ok(changed)
}

/// Write `ratings.json` unless it already has these `apps`, so `generated_at` only moves when the
/// numbers do (and an unchanged file isn't uploaded again). True if it was written.
fn write_ratings(dir: &FsPath, apps: serde_json::Map<String, Value>) -> Result<bool> {
    write_if_changed(dir, "ratings.json", "apps", Value::Object(apps))
}

fn read_json(dir: &FsPath, name: &str) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(dir.join(name)).ok()?).ok()
}

/// Write `{ "generated_at": now, key: value }` to `name` unless the file already has this `value`
/// under `key`. True if it was written.
fn write_if_changed(dir: &FsPath, name: &str, key: &str, value: Value) -> Result<bool> {
    std::fs::create_dir_all(dir)?;
    let old = read_json(dir, name);
    if old.as_ref().is_some_and(|o| o[key] == value) {
        return Ok(false);
    }
    write_json(
        dir,
        name,
        &json!({ "generated_at": crate::db::now(), key: value }),
    )?;
    Ok(true)
}

/// The export loop, started from main.
pub async fn run(st: Arc<AppState>) {
    // after a start, upload once even if the files didn't change: an earlier upload may have failed
    let mut upload = true;
    let mut seen: Option<crate::catalog::Apps> = None; // the app list of the last export
    loop {
        // without links there is nothing to compare with the app list, so it isn't asked for
        let none = st
            .db
            .links()
            .is_ok_and(|l| l.iter().all(|l| l.live_at.is_none()));
        let apps = if none {
            Some(Default::default())
        } else {
            st.catalog.apps().await
        };
        // an app that left the store or moved to another account can end somebody's links
        let same = |a: &crate::catalog::Apps| seen.as_ref().is_some_and(|s| Arc::ptr_eq(s, a));
        if !none && apps.as_ref().is_some_and(|a| !same(a)) {
            st.export.dirty();
        }
        if st.export.take_dirty() {
            let s = st.clone();
            seen = apps.clone();
            if apps.is_none() && st.cfg.apps_source.is_some() {
                st.export.dirty(); // next round, when the list is back
            }
            match tokio::task::spawn_blocking(move || export_all(&s, apps.as_ref())).await {
                Ok(Ok(changed)) => {
                    if changed {
                        tracing::info!("exported to {}", st.export.dir.display());
                        upload = true;
                    }
                }
                Ok(Err(e)) => {
                    tracing::warn!("export failed: {e}");
                    st.export.dirty();
                }
                Err(e) => {
                    tracing::warn!("export task: {e}");
                    st.export.dirty();
                }
            }
        }
        if upload {
            upload = match &st.export.hook {
                Some(hook) => {
                    let out = tokio::process::Command::new("sh")
                        .arg("-c")
                        .arg(hook)
                        .current_dir(&st.export.dir)
                        .status()
                        .await;
                    let ok = out.as_ref().is_ok_and(|s| s.success());
                    if !ok {
                        // try again next round, so the CDN copy doesn't stay stale
                        tracing::warn!("export hook failed: {out:?}");
                    }
                    !ok
                }
                None => false,
            };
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
                (header::CONTENT_TYPE, "application/json".to_string()),
                (header::CACHE_CONTROL, "public, max-age=60".into()),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".into()),
                (header::ETAG, crate::etag(&d)),
            ],
            d,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ratings_json_only_changes_with_the_numbers() {
        let dir = std::env::temp_dir().join(format!("xs-export-{}", std::process::id()));
        let apps = |n: i64| {
            let mut m = serde_json::Map::new();
            m.insert("md-docs".into(), json!({ "count": n }));
            m
        };
        assert!(write_ratings(&dir, apps(1)).unwrap());
        let read = || -> Value {
            serde_json::from_slice(&std::fs::read(dir.join("ratings.json")).unwrap()).unwrap()
        };
        let first = read();
        std::fs::write(dir.join("ratings.json"), {
            let mut v = first.clone();
            v["generated_at"] = json!(1);
            serde_json::to_vec(&v).unwrap()
        })
        .unwrap();
        assert!(!write_ratings(&dir, apps(1)).unwrap());
        assert_eq!(read()["generated_at"], json!(1));
        assert!(write_ratings(&dir, apps(2)).unwrap());
        assert_eq!(read()["apps"]["md-docs"]["count"], json!(2));
        assert_ne!(read()["generated_at"], json!(1));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
