//! What developers send waits here, on this server only, until a reviewer has looked at it and lets it through. Only
//! then does it become a public pull request (or a commit on one), which nobody can really take back. The texts are
//! in the database, a sent file is in `waiting/` in the data folder. Turning it down deletes both. What is only linked
//! (a release, a direct link, screenshots) is fetched when it arrives (fetch.rs) and pinned when it is let through, so
//! what becomes public is what the reviewer saw.

use crate::AppState;
use crate::bundles::{safe_join, unzip_up_to};
use crate::db::{User, Waiting};
use crate::developer::{Developer, Failure, api, fail};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek};
use std::path::PathBuf;
use std::sync::Arc;

/// How much may wait at once: from accounts a reviewer let through before (or who proved an app is theirs), and from
/// all others. Apart, so that many new accounts can't take the places of developers we know.
const PLACES: i64 = 50;
const SPACE: i64 = 500 * 1024 * 1024;
/// How big an app may be unpacked.
const UNPACKED: u64 = 200 * 1024 * 1024;
/// Like scripts/review/zip.mjs, which checks the same file again.
const MAX_FILES: usize = 5000;
const MAX_NAME: usize = 300;
const MAX_DEPTH: usize = 30;
/// How long the sender sees that something was turned down.
const KEEP_ANSWER: i64 = 30 * 86_400;

fn folder(st: &AppState) -> PathBuf {
    st.cfg.data_dir.join("waiting")
}

pub fn file_of(st: &AppState, w: &Waiting) -> Option<PathBuf> {
    (w.size > 0).then(|| folder(st).join(&w.file))
}

fn shots_of(st: &AppState, w: &Waiting) -> PathBuf {
    folder(st).join(format!("{}.shots", w.file))
}

/// The screenshots that are there, in their order.
fn shot_files(st: &AppState, w: &Waiting) -> Vec<PathBuf> {
    let dir = shots_of(st, w);
    (0..)
        .map(|n: usize| dir.join(n.to_string()))
        .take_while(|file| file.exists())
        .collect()
}

/// The checksums of the screenshots, in their order.
pub async fn shot_sums(st: &AppState, w: &Waiting) -> std::io::Result<Vec<String>> {
    let mut all = vec![];
    for file in shot_files(st, w) {
        all.push(hex::encode(Sha256::digest(tokio::fs::read(file).await?)));
    }
    Ok(all)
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
    for more in ["files", "shots", "before"] {
        let _ = std::fs::remove_dir_all(all.join(format!("{name}.{more}")));
    }
}

/// Keeps what an account sent, in place of what it sent for the same app before.
pub async fn keep(
    st: &AppState,
    mut w: Waiting,
    sent: Option<PathBuf>,
    shots: Vec<Vec<u8>>,
) -> Result<i64, Failure> {
    let io = |e: std::io::Error| api(e.into());
    // not while a reviewer's decision about it is being carried out
    let _turn = st.deciding.lock().await;
    let before = st.db.waiting_for(w.user_id, &w.app_id).map_err(api)?;
    let before = before.filter(|b| b.state == "waiting");
    if sent.is_some() || !shots.is_empty() {
        w.file = format!("{:032x}", rand::random::<u128>());
    }
    w.shots_size = shots.iter().map(|s| s.len() as i64).sum();
    let known = st.db.let_through_before(w.user_id).map_err(api)?;
    let (places, space) = st
        .db
        .waiting_load(known, w.user_id, &w.app_id)
        .map_err(api)?;
    if places >= PLACES || space + w.size + w.shots_size > SPACE {
        return Err(fail(
            StatusCode::SERVICE_UNAVAILABLE,
            "Many submissions are waiting for a first look right now. Please try again in a day or two.",
        ));
    }
    if !w.file.is_empty() {
        let to = shots_of(st, &w);
        let _ = tokio::fs::remove_dir_all(&to).await;
        tokio::fs::create_dir_all(&to).await.map_err(io)?;
        for (i, data) in shots.iter().enumerate() {
            let to = to.join(i.to_string());
            tokio::fs::write(to, data).await.map_err(io)?;
        }
    }
    if let Some(from) = sent {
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
        let name = name.split('.').next().unwrap_or_default();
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
    out["accepted"] = st.db.has_accepted_app(w.user_id).map_err(api)?.into();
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
            .and_then(|data| {
                plain_names(std::io::Cursor::new(&data))?;
                unzip_up_to(std::io::Cursor::new(&data), &tmp, UNPACKED)
            });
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
            "The file can't be unpacked completely, so nobody can look into all of it. It is broken, too big, or has odd file names.",
        )
    })?;
    Ok(Some(to))
}

/// The version the store has now, unpacked, to compare with. None if the app isn't in the store.
/// It comes from the store's own pages and has to match the checksum in its list.
async fn in_store(st: &AppState, w: &Waiting) -> anyhow::Result<Option<(PathBuf, Value)>> {
    let Some(apps) = st.catalog.apps().await else {
        anyhow::bail!("no app list");
    };
    let Some(app) = apps.get(&w.app_id) else {
        return Ok(None);
    };
    let sum = app.data["sha256"].as_str().unwrap_or_default();
    if sum.len() != 64 || !sum.bytes().all(|b| b.is_ascii_hexdigit()) {
        anyhow::bail!("no checksum");
    }
    let version = app.data["version"].clone();
    // named after the checksum, as the store may get another version while this waits
    let to = folder(st).join(format!("{}.before", w.file)).join(sum);
    if to.is_dir() {
        return Ok(Some((to, version)));
    }
    let data = st
        .catalog
        .file(app.data["xdc"].as_str().unwrap_or_default())
        .await?;
    if hex::encode(Sha256::digest(&data)) != sum.to_lowercase() {
        anyhow::bail!("not the file in the list");
    }
    let dir = to.clone();
    tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
        let tmp = dir.with_extension(format!("{:x}", rand::random::<u64>()));
        let done = unzip_up_to(std::io::Cursor::new(&data), &tmp, UNPACKED)
            .and_then(|()| Ok(std::fs::rename(&tmp, &dir)?));
        if done.is_err() {
            let _ = std::fs::remove_dir_all(&tmp);
        }
        // somebody else looked at the same moment
        if dir.is_dir() { Ok(()) } else { done }
    })
    .await??;
    Ok(Some((to, version)))
}

/// Notes at each file whether it is new, changed or the same as before, and returns the ones that are gone.
fn compare(now: &std::path::Path, before: &std::path::Path, files: &mut [Value]) -> Vec<Value> {
    let mut old = vec![];
    files_in(before, "", &mut old);
    for f in files {
        let name = f["name"].as_str().unwrap_or_default().to_string();
        let Some(i) = old.iter().position(|o| o["name"] == f["name"]) else {
            f["change"] = "added".into();
            continue;
        };
        let o = old.swap_remove(i);
        let read = |dir: &std::path::Path| std::fs::read(dir.join(&name)).ok();
        let same = o["size"] == f["size"] && read(now) == read(before);
        f["change"] = if same { "same" } else { "changed" }.into();
        f["before_size"] = o["size"].clone();
        f["before_kind"] = o["kind"].clone();
    }
    for o in &mut old {
        o["change"] = "removed".into();
    }
    old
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
            Ok(m) => {
                let (kind, inside) = look_at(&e.path());
                out.push(
                    json!({ "name": name, "size": m.len(), "kind": kind.0, "inside": inside }),
                );
            }
            Err(_) => {}
        }
    }
}

/// The names in the zip are what the reviewer sees: nothing that only leads to such a name.
pub fn plain_names(data: impl Read + Seek) -> anyhow::Result<()> {
    let mut z = zip::ZipArchive::new(data)?;
    if z.len() > MAX_FILES {
        anyhow::bail!("{} files", z.len());
    }
    for i in 0..z.len() {
        let f = z.by_index_raw(i)?;
        let name = f.name()?;
        let name = name.trim_end_matches('/');
        if name.len() > MAX_NAME || name.split('/').count() > MAX_DEPTH {
            anyhow::bail!("a file name that is too long");
        }
        let odd = |part: &str| part.is_empty() || part == "." || part == "..";
        if name.split('/').any(odd) || name.contains(['\\', '\0']) {
            anyhow::bail!("odd file name {name:?}");
        }
    }
    Ok(())
}

/// Bytes of the .xdc that belong to none of the files in its list, such as a file that is hidden behind another one.
fn unlisted(data: &[u8]) -> anyhow::Result<u64> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(data))?;
    let mut known = 22;
    for i in 0..z.len() {
        let f = z.by_index_raw(i)?;
        // its bytes, its name in both places, and room for the usual extras (times, sizes, rights)
        known += f.compressed_size() + 2 * f.name_raw().len() as u64 + 30 + 46 + 120;
    }
    Ok((data.len() as u64).saturating_sub(known))
}

/// What a file is, from its first bytes. Its name can say anything.
fn kind(head: &[u8]) -> (&'static str, &'static str) {
    let at = |i: usize, s: &[u8]| head.get(i..i + s.len()) == Some(s);
    let riff = at(0, b"RIFF");
    match () {
        _ if at(0, b"\x89PNG") => ("picture", "image/png"),
        _ if at(0, b"\xff\xd8\xff") => ("picture", "image/jpeg"),
        _ if at(0, b"GIF8") => ("picture", "image/gif"),
        _ if riff && at(8, b"WEBP") => ("picture", "image/webp"),
        _ if at(0, b"BM") && at(6, &[0, 0, 0, 0]) => ("picture", "image/bmp"),
        _ if at(0, &[0, 0, 1, 0]) => ("picture", "image/x-icon"),
        _ if at(4, b"ftypavi") => ("picture", "image/avif"),
        _ if at(4, b"ftyphei") || at(4, b"ftypmif1") => ("picture", "image/heic"),
        _ if at(4, b"ftypM4A") => ("audio", "audio/mp4"),
        _ if at(4, b"ftyp") => ("video", "video/mp4"),
        _ if at(0, b"\x1aE\xdf\xa3") => ("video", "video/webm"),
        _ if at(0, b"OggS") => ("video", "video/ogg"),
        _ if riff && at(8, b"AVI ") => ("video", "video/x-msvideo"),
        _ if riff && at(8, b"WAVE") => ("audio", "audio/wav"),
        _ if at(0, b"fLaC") => ("audio", "audio/flac"),
        _ if at(0, b"ID3") || at(0, b"\xff\xfb") || at(0, b"\xff\xf3") => ("audio", "audio/mpeg"),
        _ => {
            // the end of the part may be in the middle of a character
            let text = match std::str::from_utf8(head) {
                Ok(_) => true,
                Err(e) => e.error_len().is_none(),
            };
            if !text || head.contains(&0) {
                ("other", "application/octet-stream")
            } else if String::from_utf8_lossy(head)
                .to_lowercase()
                .contains("<svg")
            {
                ("svg", "text/plain; charset=utf-8")
            } else {
                ("text", "text/plain; charset=utf-8")
            }
        }
    }
}

pub fn is_picture(data: &[u8]) -> bool {
    kind(&data[..data.len().min(8000)]).0 == "picture"
}

/// What it is, and how many pictures, sounds and videos are written into it as text (data: addresses).
fn look_at(path: &std::path::Path) -> ((&'static str, &'static str), usize) {
    let mut head = vec![];
    let Ok(mut file) = std::fs::File::open(path) else {
        return (kind(&head), 0);
    };
    let _ = file.by_ref().take(8000).read_to_end(&mut head);
    let kind = kind(&head);
    if kind.1 != "text/plain; charset=utf-8" {
        return (kind, 0);
    }
    (kind, count_inside(std::io::Cursor::new(head).chain(file)))
}

/// Reads it in parts, because a file can be large.
fn count_inside(mut text: impl Read) -> usize {
    const MARKS: [&[u8]; 3] = [b"data:image/", b"data:video/", b"data:audio/"];
    const LONG: usize = 11;
    let mut buf = vec![0; 64 * 1024];
    let (mut kept, mut found) = (0, 0);
    while let Ok(n) = text.read(&mut buf[kept..]) {
        if n == 0 {
            break;
        }
        let all = kept + n;
        let marks = buf[..all].windows(LONG);
        found += marks.filter(|w| w[0] == b'd' && MARKS.contains(w)).count();
        // a mark can be split between two parts
        kept = all.min(LONG - 1);
        buf.copy_within(all - kept..all, 0);
    }
    found
}

/// A file as what it is. Nothing of it stays in the browser's cache.
fn answer(data: Vec<u8>) -> Response {
    let (_, mime) = kind(&data[..data.len().min(8000)]);
    let headers = [
        (header::CONTENT_TYPE, mime),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::CACHE_CONTROL, "no-store"),
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; sandbox",
        ),
    ];
    (headers, data).into_response()
}

/// GET /api/waiting/{id}/shot/{i}: a screenshot as it was when the submission arrived.
pub async fn shot(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(_): crate::auth::Reviewer,
    Path((id, i)): Path<(i64, usize)>,
) -> Result<Response, Failure> {
    let w = found(&st, id)?;
    let missing = || fail(StatusCode::NOT_FOUND, "no such file");
    let file = shot_files(&st, &w).into_iter().nth(i).ok_or_else(missing)?;
    let data = tokio::fs::read(file).await.map_err(|_| missing())?;
    Ok(answer(data))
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
            let (at, file) = (dir.clone(), file_of(&st, &w).unwrap_or_default());
            let before = match in_store(&st, &w).await {
                Ok(b) => b,
                Err(e) => {
                    tracing::warn!("the store's version of {}: {e:#}", w.app_id);
                    out["not_compared"] = true.into();
                    None
                }
            };
            let compared = before.as_ref().map(|(_, version)| version.clone());
            let looked = tokio::task::spawn_blocking(move || {
                let mut files = vec![];
                files_in(&at, "", &mut files);
                if let Some((before, _)) = before {
                    let gone = compare(&at, &before, &mut files);
                    files.extend(gone);
                }
                (
                    files,
                    std::fs::read(file)
                        .map_err(Into::into)
                        .and_then(|d| unlisted(&d)),
                )
            });
            let (files, rest) = looked.await.map_err(|e| api(e.into()))?;
            out["files"] = json!(files);
            if let Some(version) = compared {
                out["compared"] = json!({ "version": version });
            }
            out["unlisted"] = rest.map_err(api)?.into();
            out["sandbox"] = crate::review::sandbox(&st, dir).into();
            out["sandbox_origin"] =
                json!(st.cfg.sandbox_domain.as_ref().map(|d| d.origin_template()));
        }
        Ok(None) => {}
        Err(Failure(_, why)) => out["broken"] = why["error"].clone(),
    }
    let mut shots = vec![];
    for file in shot_files(&st, &w) {
        let size = std::fs::metadata(file).map_or(0, |m| m.len());
        shots.push(json!({ "size": size, "kind": "picture" }));
    }
    out["shots"] = json!(shots);
    Ok(Json(out))
}

/// GET /api/waiting/{id}/file/{path}: what it is comes from its first bytes, never from its name.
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
    Ok(answer(data))
}

/// GET /api/waiting/{id}/before/{path}: a file of the version the store has, which the sent one is compared with.
pub async fn before(
    State(st): State<Arc<AppState>>,
    crate::auth::Reviewer(_): crate::auth::Reviewer,
    Path((id, rel)): Path<(i64, String)>,
) -> Result<Response, Failure> {
    let w = found(&st, id)?;
    let gone = || fail(StatusCode::NOT_FOUND, "no such file");
    file_of(&st, &w).ok_or_else(gone)?;
    let (dir, _) = in_store(&st, &w).await.map_err(api)?.ok_or_else(gone)?;
    let path = safe_join(&dir, &rel).ok_or_else(gone)?;
    Ok(answer(std::fs::read(path).map_err(|_| gone())?))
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
    for k in [
        "sha256",
        "version",
        "screenshot_sha256",
        "claimed",
        "imported",
        "listed",
    ] {
        sub.remove(k);
    }
    sub
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_marks_across_parts() {
        let mut text = vec![b'd'; 64 * 1024 - 5];
        text.extend(b"data:image/png data:audio/x");
        text.extend(vec![0xff; 200_000]);
        text.extend(b"data:video/");
        assert_eq!(count_inside(&text[..]), 3);
        assert_eq!(count_inside(&b"data:"[..]), 0);
    }

    #[test]
    fn refuses_deep_and_long_names() {
        let zip = |name: &str| {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
            z.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.finish().unwrap()
        };
        assert!(plain_names(zip("js/lib/app.js")).is_ok());
        assert!(plain_names(zip(&format!("{}x", "a/".repeat(40)))).is_err());
        assert!(plain_names(zip(&"a".repeat(400))).is_err());
    }

    use std::io::Write;

    fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        for (name, data) in files {
            z.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(data).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    #[test]
    fn files_are_what_their_first_bytes_say() {
        assert_eq!(kind(b"\x89PNG\r\n").0, "picture");
        assert_eq!(kind(b"RIFF1234WEBPVP8 ").0, "picture");
        assert_eq!(kind(b"\0\0\0 ftypisom").0, "video");
        assert_eq!(kind(b"ID3\x04").0, "audio");
        assert_eq!(kind(b"<?xml version='1.0'?><svg>").0, "svg");
        assert_eq!(kind("h\u{e4}".as_bytes()).0, "text");
        assert_eq!(kind(b"h\xc3").0, "text", "cut in the middle");
        assert_eq!(kind(b"PK\x03\x04\0").0, "other");
        assert_eq!(kind(b"").0, "text");
    }

    #[test]
    fn nothing_hides_in_the_zip() {
        let data = zip(&[("index.html", b"hi"), ("a/b.txt", b"there")]);
        plain_names(std::io::Cursor::new(&data)).unwrap();
        assert_eq!(unlisted(&data).unwrap(), 0);
        let mut more = vec![7; 5000];
        more.extend_from_slice(&data);
        assert!(unlisted(&more).unwrap() > 4000, "something in front of it");
        assert!(plain_names(std::io::Cursor::new(zip(&[("a/../b.txt", b"x")]))).is_err());
        assert!(plain_names(std::io::Cursor::new(zip(&[("a\\b.txt", b"x")]))).is_err());
    }

    #[test]
    fn says_what_changed_in_the_files() {
        let dir = std::env::temp_dir().join(format!("xs-compare-{:x}", rand::random::<u64>()));
        for (file, text) in [
            ("old/index.html", "one"),
            ("old/js/app.js", "same"),
            ("old/gone.txt", "x"),
            ("new/index.html", "two"),
            ("new/js/app.js", "same"),
            ("new/js/more.js", "y"),
        ] {
            let to = dir.join(file);
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::write(to, text).unwrap();
        }
        let mut files = vec![];
        files_in(&dir.join("new"), "", &mut files);
        let gone = compare(&dir.join("new"), &dir.join("old"), &mut files);
        files.extend(gone);
        let all: Vec<_> = files
            .iter()
            .map(|f| (f["name"].as_str().unwrap(), f["change"].as_str().unwrap()))
            .collect();
        assert_eq!(
            all,
            [
                ("index.html", "changed"), // of the same size
                ("js/app.js", "same"),
                ("js/more.js", "added"),
                ("gone.txt", "removed")
            ]
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
