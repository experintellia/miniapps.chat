//! What developers send waits here, on this server only, until a reviewer has looked at it and lets it through. Only
//! then does it become a public pull request (or a commit on one), which nobody can really take back. The texts are
//! in the database, a sent file is in `waiting/` in the data folder. Turning it down deletes both.

use crate::AppState;
use crate::bundles::{safe_join, unzip_up_to};
use crate::db::{User, Waiting};
use crate::developer::{Developer, Failure, api, fail};
use crate::review::{file_answer, image_answer};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::path::PathBuf;
use std::sync::Arc;

/// How much may wait at once: from accounts a reviewer let through before (or who proved an app is theirs), and from
/// all others. Apart, so that many new accounts can't take the places of developers we know.
const PLACES: i64 = 50;
const SPACE: i64 = 500 * 1024 * 1024;
/// How big an app may be unpacked.
const UNPACKED: u64 = 100 * 1024 * 1024;
/// How long the sender sees that something was turned down.
const KEEP_ANSWER: i64 = 30 * 86_400;

fn folder(st: &AppState) -> PathBuf {
    st.cfg.data_dir.join("waiting")
}

pub fn file_of(st: &AppState, w: &Waiting) -> Option<PathBuf> {
    (!w.file.is_empty()).then(|| folder(st).join(&w.file))
}

fn unpacked_of(st: &AppState, w: &Waiting) -> PathBuf {
    folder(st).join(format!("{}.files", w.file))
}

/// Deletes everything that belongs to one state of a waiting submission: when it is let through, turned down, taken
/// back or replaced by a newer one. `name` is its file, or "".
fn delete(st: &AppState, name: &str) {
    if name.is_empty() {
        return;
    }
    let all = folder(st);
    let _ = std::fs::remove_file(all.join(name));
    let _ = std::fs::remove_dir_all(all.join(format!("{name}.files")));
}

/// Keeps what an account sent, in place of what it sent for the same app before.
pub async fn keep(st: &AppState, mut w: Waiting, sent: Option<PathBuf>) -> Result<i64, Failure> {
    // not while a reviewer's decision about it is being carried out
    let _turn = st.deciding.lock().await;
    let before = st.db.waiting_for(w.user_id, &w.app_id).map_err(api)?;
    let before = before.filter(|b| b.state == "waiting");
    if let Some(b) = before.as_ref().filter(|_| sent.is_none() && w.size == 0)
        && w.sub.contains_key("upload")
    {
        // only the texts changed
        (w.file, w.size) = (b.file.clone(), b.size);
    }
    let known = st.db.let_through_before(w.user_id).map_err(api)?;
    let (places, space) = st
        .db
        .waiting_load(known, w.user_id, &w.app_id)
        .map_err(api)?;
    if places >= PLACES || space + w.size > SPACE {
        return Err(fail(
            StatusCode::SERVICE_UNAVAILABLE,
            "Many submissions are waiting for a first look right now. Please try again in a day or two.",
        ));
    }
    if let Some(from) = sent {
        let io = |e: std::io::Error| api(e.into());
        w.file = format!("{:032x}", rand::random::<u128>());
        tokio::fs::create_dir_all(folder(st)).await.map_err(io)?;
        tokio::fs::rename(from, folder(st).join(&w.file))
            .await
            .map_err(io)?;
    }
    w.rev = format!("{:016x}", rand::random::<u64>());
    let kept = st.db.keep_waiting(&w).map_err(api);
    match kept {
        Ok(Some((id, old))) => {
            if old != w.file {
                delete(st, &old);
            }
            Ok(id)
        }
        other => {
            if before.is_none_or(|b| b.file != w.file) {
                delete(st, &w.file);
            }
            other?;
            Err(fail(StatusCode::UNAUTHORIZED, "sign in first"))
        }
    }
}

/// Forgets what waits, with its file.
pub fn forget(st: &AppState, w: &Waiting) -> Result<(), Failure> {
    st.db.forget_waiting(w.id).map_err(api)?;
    delete(st, &w.file);
    Ok(())
}

/// Deletes files that belong to nothing anymore (such as a deleted account's), and old answers.
pub fn tidy(st: &AppState) -> anyhow::Result<()> {
    st.db.forget_answers(crate::db::now() - KEEP_ANSWER)?;
    // listed before the rows are read, so a file that arrives meanwhile isn't taken for a leftover
    let there: Vec<_> = std::fs::read_dir(folder(st))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            let old = e.metadata().and_then(|m| m.created().or(m.modified()));
            old.is_ok_and(|t| t.elapsed().is_ok_and(|a| a.as_secs() > 60))
        })
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    let known = st.db.waiting_files()?;
    for name in there {
        let name = name.trim_end_matches(".files");
        if !known.iter().any(|k| k == name) {
            delete(st, name);
        }
    }
    Ok(())
}

pub async fn tidy_daily(st: Arc<AppState>) {
    loop {
        let app = st.clone();
        match tokio::task::spawn_blocking(move || tidy(&app)).await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => tracing::error!("waiting submissions: {e:#}"),
            Err(e) => tracing::error!("waiting submissions: {e}"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(86_400)).await;
    }
}

/// Deletes the files of an account that was just deleted.
pub fn delete_files(st: &AppState, files: &[String]) {
    for f in files {
        delete(st, f);
    }
}

// ---------- the sender ----------

fn mine(st: &AppState, u: &User, id: i64) -> Result<Waiting, Failure> {
    let w = st.db.waiting(id).map_err(api)?;
    w.filter(|w| w.user_id == u.id).ok_or_else(|| {
        fail(
            StatusCode::NOT_FOUND,
            "You didn't send anything like this, or it isn't waiting anymore.",
        )
    })
}

/// GET /api/dev/waiting/{id}
pub async fn one(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(id): Path<i64>,
) -> Result<Json<Value>, Failure> {
    Ok(Json(json!(mine(&st, &u, id)?)))
}

/// What to fill into the form again.
pub fn to_change(st: &AppState, u: &User, id: i64) -> Result<Waiting, Failure> {
    let w = mine(st, u, id)?;
    if w.state != "waiting" {
        return Err(fail(StatusCode::CONFLICT, "This isn't waiting anymore."));
    }
    Ok(w)
}

/// DELETE /api/dev/waiting/{id}: take it back, or take the answer off the list. Nothing of it was public.
pub async fn take_back(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(id): Path<i64>,
) -> Result<StatusCode, Failure> {
    let _turn = st.deciding.lock().await;
    forget(&st, &mine(&st, &u, id)?)?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- reviewers ----------

fn found(st: &AppState, id: i64) -> Result<Waiting, Failure> {
    let w = st.db.waiting(id).map_err(api)?;
    w.filter(|w| w.state == "waiting").ok_or_else(|| {
        fail(
            StatusCode::NOT_FOUND,
            "This isn't waiting anymore. Somebody decided it, or the sender took it back.",
        )
    })
}

fn summary(st: &AppState, w: &Waiting) -> Result<Value, Failure> {
    let mut out = json!(w);
    let who = st.db.user(w.user_id).map_err(api)?;
    out["who"] = json!(who.as_ref().map(|u| &u.name));
    out["handle"] = json!(who.map(|u| crate::auth::handle(&u.identity)));
    out["known"] = st.db.let_through_before(w.user_id).map_err(api)?.into();
    Ok(out)
}

/// GET /api/waiting
pub async fn list(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(_): crate::auth::Reviewer,
) -> Result<Json<Value>, Failure> {
    let all = st.db.all_waiting().map_err(api)?;
    let all: Vec<Value> = all
        .iter()
        .map(|w| summary(&st, w))
        .collect::<Result<_, _>>()?;
    Ok(Json(json!({ "waiting": all })))
}

/// Unpacks the sent file, once. None if there is none.
async fn unpack(st: &AppState, w: &Waiting) -> Result<Option<PathBuf>, Failure> {
    let Some(file) = file_of(st, w) else {
        return Ok(None);
    };
    let _turn = st.deciding.lock().await;
    let to = unpacked_of(st, w);
    if to.is_dir() {
        return Ok(Some(to));
    }
    let dir = to.clone();
    let done = tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
        let tmp = dir.with_extension("partial.files");
        let _ = std::fs::remove_dir_all(&tmp);
        let unpacked = std::fs::read(file)
            .map_err(anyhow::Error::from)
            .and_then(|data| unzip_up_to(&data, &tmp, UNPACKED));
        if let Err(e) = unpacked {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(e);
        }
        Ok(std::fs::rename(&tmp, &dir)?)
    });
    done.await.map_err(|e| api(e.into()))?.map_err(|e| {
        tracing::warn!("unpacking a waiting file: {e:#}");
        fail(
            StatusCode::UNPROCESSABLE_ENTITY,
            "The file can't be unpacked. It is broken, or too big.",
        )
    })?;
    Ok(Some(to))
}

fn files_in(dir: &std::path::Path, under: &str, out: &mut Vec<Value>) {
    let mut all: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .collect();
    all.sort_by_key(|e| e.file_name());
    for e in all {
        let name = format!("{under}{}", e.file_name().to_string_lossy());
        match e.metadata() {
            Ok(m) if m.is_dir() => files_in(&e.path(), &format!("{name}/"), out),
            Ok(m) => out.push(json!({ "name": name, "size": m.len() })),
            Err(_) => {}
        }
    }
}

/// GET /api/waiting/{id}: everything there is to look at. `rev` names exactly this state of it.
pub async fn detail(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(_): crate::auth::Reviewer,
    Path(id): Path<i64>,
) -> Result<Json<Value>, Failure> {
    let w = found(&st, id)?;
    let mut out = summary(&st, &w)?;
    out["rev"] = w.rev.clone().into();
    out["sub"] = Value::Object(w.sub.clone());
    out["before"] = Value::Object(w.before.clone());
    match unpack(&st, &w).await {
        Ok(Some(dir)) => {
            let mut files = vec![];
            files_in(&dir, "", &mut files);
            out["files"] = json!(files);
            out["sandbox"] = crate::review::sandbox(&st, dir).into();
            out["sandbox_origin"] =
                json!(st.cfg.sandbox_domain.as_ref().map(|d| d.origin_template()));
        }
        Ok(None) => {}
        Err(Failure(_, why)) => out["broken"] = why["error"].clone(),
    }
    Ok(Json(out))
}

/// GET /api/waiting/{id}/file/{path}: a picture as such, anything else as plain text.
pub async fn file(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(_): crate::auth::Reviewer,
    Path((id, rel)): Path<(i64, String)>,
) -> Result<Response, Failure> {
    let w = found(&st, id)?;
    let gone = || fail(StatusCode::NOT_FOUND, "no such file");
    let dir = unpack(&st, &w).await?.ok_or_else(gone)?;
    let path = safe_join(&dir, &rel).ok_or_else(gone)?;
    let data = std::fs::read(path).map_err(|_| gone())?;
    let end = rel.rsplit('.').next().unwrap_or_default().to_lowercase();
    Ok(match end.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" => image_answer(&rel.to_lowercase(), data),
        _ => file_answer(data),
    })
}

#[derive(Deserialize)]
pub struct Decision {
    /// What the reviewer looked at.
    rev: String,
    ok: bool,
    #[serde(default)]
    note: String,
}

/// POST /api/waiting/{id}: let it through, which makes it public, or turn it down, which deletes it.
pub async fn decide(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(me): crate::auth::Reviewer,
    Path(id): Path<i64>,
    Json(d): Json<Decision>,
) -> Result<Json<Value>, Failure> {
    // on its own, so that it is finished and remembered also when the browser is gone meanwhile
    let done = tokio::spawn(async move {
        let _turn = st.deciding.lock().await;
        let w = found(&st, id)?;
        if w.rev != d.rev {
            return Err(fail(
                StatusCode::CONFLICT,
                "The sender changed it since you opened it. Please reload and look again.",
            ));
        }
        if !d.ok {
            let note: String = d.note.trim().chars().take(500).collect();
            st.db.turn_down(w.id, &note).map_err(api)?;
            delete(&st, &w.file);
            tracing::info!("waiting submission {id} turned down by account {}", me.id);
            return Ok(Json(json!({ "pr": null })));
        }
        let pr = crate::submit::publish(&st, &me, &w).await?;
        forget(&st, &w)?;
        tracing::info!(
            "waiting submission {id} let through by account {} (#{pr})",
            me.id
        );
        Ok(Json(json!({ "pr": pr })))
    });
    done.await.map_err(|e| api(e.into()))?
}

/// The texts of an app as they are now, to compare with.
pub fn texts(mut sub: Map<String, Value>) -> Map<String, Value> {
    for k in ["sha256", "version", "claimed", "imported", "listed"] {
        sub.remove(k);
    }
    sub
}
