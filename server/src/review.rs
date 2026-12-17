//! Reviewer side. Until reviewers sign in with the ratings login (user / moderator /
//! reviewer roles), one admin password from ADMIN_PASSWORD protects it.
//!
//! Session: random token in an HttpOnly, SameSite=Strict cookie; only its hash is stored.
//! Every state-changing request also needs the `x-requested-with: xdc-store` header, which a
//! cross-site form or a sandboxed app frame can't add without a CORS preflight we never allow.

use crate::db::{now, Status, Submission};
use crate::forge::FileChange;
use crate::submit::{pr_of, refresh_checks};
use crate::util::{bad, ct_eq, md_text, not_found, random_token, sha256_hex, ApiError, ApiResult};
use crate::{page, xdc, S};
use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;

const COOKIE: &str = "xs_review";
const SESSION_SECS: i64 = 12 * 3600;

/// Slows down password guessing: at most 10 failed logins per 10 minutes, for everyone.
#[derive(Default)]
pub struct LoginGuard(Mutex<(u32, i64)>);

impl LoginGuard {
    fn blocked(&self) -> bool {
        let g = self.0.lock().unwrap_or_else(|e| e.into_inner());
        g.0 >= 10 && now() - g.1 < 600
    }
    fn failed(&self) {
        let mut g = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if now() - g.1 >= 600 {
            *g = (0, now());
        }
        g.0 += 1;
    }
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|c| c.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE)
        .map(|(_, v)| v.to_string())
}

fn signed_in(s: &S, headers: &HeaderMap) -> bool {
    session_token(headers).is_some_and(|t| s.db.session_valid(&sha256_hex(&t)).unwrap_or(false))
}

/// Gate for every reviewer API call.
pub fn require(s: &S, method: &Method, headers: &HeaderMap) -> ApiResult<()> {
    if !signed_in(s, headers) {
        return Err(ApiError(StatusCode::UNAUTHORIZED, "Please sign in again.".into()));
    }
    if method != Method::GET && headers.get("x-requested-with").and_then(|v| v.to_str().ok()) != Some("xdc-store") {
        return Err(ApiError(StatusCode::FORBIDDEN, "Missing request header.".into()));
    }
    Ok(())
}

pub async fn list_page(State(s): State<S>, headers: HeaderMap) -> Response {
    if !signed_in(&s, &headers) {
        return Redirect::to("/review/login").into_response();
    }
    page(include_str!("../web/review-list.html"))
}

pub async fn detail_page(State(s): State<S>, headers: HeaderMap) -> Response {
    if !signed_in(&s, &headers) {
        return Redirect::to("/review/login").into_response();
    }
    page(include_str!("../web/review.html"))
}

#[derive(Deserialize)]
pub struct Login {
    password: String,
}

pub async fn login(State(s): State<S>, headers: HeaderMap, Json(l): Json<Login>) -> ApiResult<Response> {
    if headers.get("x-requested-with").and_then(|v| v.to_str().ok()) != Some("xdc-store") {
        return Err(ApiError(StatusCode::FORBIDDEN, "Missing request header.".into()));
    }
    if s.login_guard.blocked() {
        return Err(ApiError(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Try again in a few minutes.".into()));
    }
    if !ct_eq(&l.password, &s.cfg.admin_password) {
        s.login_guard.failed();
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        return Err(ApiError(StatusCode::UNAUTHORIZED, "Wrong password.".into()));
    }
    let token = random_token(32);
    s.db.add_session(&sha256_hex(&token), now() + SESSION_SECS)?;
    let cookie = format!(
        "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_SECS}{}",
        if s.cfg.secure_cookies() { "; Secure" } else { "" }
    );
    Ok(([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true }))).into_response())
}

pub async fn logout(State(s): State<S>, headers: HeaderMap) -> ApiResult<Response> {
    if let Some(t) = session_token(&headers) {
        s.db.drop_session(&sha256_hex(&t))?;
    }
    Ok(([(header::SET_COOKIE, format!("{COOKIE}=; Path=/; Max-Age=0"))], Json(json!({ "ok": true }))).into_response())
}

fn summary(sub: &Submission) -> Value {
    json!({
        "id": sub.id, "app_id": sub.app_id, "name": sub.name, "status": sub.status, "version": sub.version,
        "created_at": sub.created_at, "updated_at": sub.updated_at, "pr_url": sub.pr_url,
        "checks_state": sub.checks_state, "category": sub.meta["category"], "author": sub.meta["author"],
    })
}

pub async fn list(State(s): State<S>, method: Method, headers: HeaderMap) -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    Ok(Json(json!({ "submissions": s.db.list()?.iter().map(summary).collect::<Vec<_>>() })))
}

fn get_sub(s: &S, id: &str) -> ApiResult<Submission> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(not_found());
    }
    s.db.get(id)?.ok_or_else(not_found)
}

fn screenshots(s: &S, id: &str) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(s.submission_dir(id).join("checks").join("screenshots"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    v.sort();
    v
}

pub async fn detail(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    let sub = get_sub(&s, &id)?;
    let checks = s.submission_dir(&id).join("checks");
    let read_json = |f: &str| std::fs::read_to_string(checks.join(f)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    Ok(Json(json!({
        "submission": summary(&sub),
        "meta": sub.meta,
        "inspection": sub.inspection,
        "checks_url": sub.checks_url,
        "review_note": sub.review_note,
        "report": read_json("report.json"),
        "report_md": std::fs::read_to_string(checks.join("report.md")).ok(),
        "ci_inspect": read_json("inspect.json"),
        "screenshots": screenshots(&s, &id),
        "sandbox_base": format!("{}/sandbox/{}", s.cfg.sandbox_origin, id),
        "monaco_base_url": s.cfg.monaco_base_url,
    })))
}

#[derive(Deserialize)]
pub struct SourceQuery {
    path: String,
}

/// One text file of the app, for the read-only code viewer.
pub async fn source(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<SourceQuery>)
    -> ApiResult<Response> {
    require(&s, &method, &headers)?;
    get_sub(&s, &id)?;
    if !xdc::is_text_path(&q.path) {
        return Err(ApiError(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Binary file: not shown.".into()));
    }
    let data = std::fs::read(s.submission_dir(&id).join("app.xdc")).map_err(anyhow::Error::from)?;
    let file = xdc::read_file(&data, &q.path, 3 * 1024 * 1024)?.ok_or_else(not_found)?;
    Ok(([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], String::from_utf8_lossy(&file).into_owned()).into_response())
}

pub async fn screenshot(State(s): State<S>, method: Method, headers: HeaderMap, Path((id, name)): Path<(String, String)>)
    -> ApiResult<Response> {
    require(&s, &method, &headers)?;
    get_sub(&s, &id)?;
    if !screenshots(&s, &id).contains(&name) {
        return Err(not_found());
    }
    let ty = if name.ends_with(".png") { "image/png" } else { "image/jpeg" };
    let data = std::fs::read(s.submission_dir(&id).join("checks").join("screenshots").join(&name)).map_err(anyhow::Error::from)?;
    Ok(([(header::CONTENT_TYPE, ty)], data).into_response())
}

pub async fn download(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Response> {
    require(&s, &method, &headers)?;
    let sub = get_sub(&s, &id)?;
    let data = std::fs::read(s.submission_dir(&id).join("app.xdc")).map_err(anyhow::Error::from)?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{}.xdc\"", sub.app_id)),
        ],
        data,
    )
        .into_response())
}

pub async fn refresh(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    let mut sub = get_sub(&s, &id)?;
    refresh_checks(&s, &mut sub).await.map_err(|e| {
        tracing::warn!("checks for {id}: {e:#}");
        ApiError(StatusCode::BAD_GATEWAY, format!("Couldn't fetch the checks from {}.", s.forge.name()))
    })?;
    Ok(Json(json!({ "checks_state": sub.checks_state })))
}

#[derive(Deserialize)]
pub struct Approve {
    /// Screenshot file names to publish, in order.
    screenshots: Vec<String>,
    /// Integration levels the reviewer confirmed in the emulator.
    behaviour: Vec<String>,
    #[serde(default)]
    note: String,
}

/// Commit the approved screenshots and verified levels to the PR, then merge it.
pub async fn approve(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>, Json(a): Json<Approve>)
    -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    let mut sub = get_sub(&s, &id)?;
    if sub.status != Status::Pending {
        return Err(bad("This submission is already closed."));
    }
    if a.behaviour.is_empty() || a.behaviour.iter().any(|b| !xdc::BEHAVIOURS.iter().any(|(id, _, _)| id == b)) {
        return Err(bad("Confirm at least one integration level."));
    }
    let available = screenshots(&s, &id);
    if a.screenshots.iter().any(|n| !available.contains(n)) || a.screenshots.len() > 6 {
        return Err(bad("Unknown screenshot."));
    }
    let mut meta = sub.meta.clone();
    meta["behaviour"] = json!(a.behaviour);
    meta["behaviour_verified"] = json!(true);
    meta["reviewed"] = json!(crate::util::date(now()));
    let mut files = vec![FileChange {
        path: format!("apps/{}/app.json", sub.app_id),
        content: Some((serde_json::to_string_pretty(&meta).map_err(anyhow::Error::from)? + "\n").into_bytes()),
    }];
    let shots = s.submission_dir(&id).join("checks").join("screenshots");
    for (i, name) in a.screenshots.iter().enumerate() {
        let ext = if name.ends_with(".png") { "png" } else { "jpg" };
        files.push(FileChange {
            path: format!("apps/{}/screenshots/{}.{ext}", sub.app_id, i + 1),
            content: Some(std::fs::read(shots.join(name)).map_err(anyhow::Error::from)?),
        });
    }
    if let Some(pr) = pr_of(&sub) {
        let fail = |e: anyhow::Error| {
            tracing::error!("approve {id}: {e:#}");
            ApiError(StatusCode::BAD_GATEWAY, format!("{} refused: {}", s.forge.name(), e.to_string().chars().take(300).collect::<String>()))
        };
        s.forge.update_pull_request(&pr, &format!("Review: screenshots and verified levels for {}", sub.app_id), files).await.map_err(fail)?;
        let note = if a.note.trim().is_empty() { String::new() } else { format!("\n\n> {}", md_text(a.note.trim())) };
        s.forge.comment(&pr, &format!("Approved by a reviewer. Verified integration levels: {}.{note}", a.behaviour.join(", "))).await.map_err(fail)?;
        s.forge.merge(&pr, &format!("Add {} to the store", sub.app_id)).await.map_err(fail)?;
    }
    sub.meta = meta;
    sub.status = Status::Approved;
    sub.review_note = Some(a.note);
    s.db.save(&sub)?;
    Ok(Json(json!({ "status": sub.status })))
}

#[derive(Deserialize)]
pub struct Note {
    note: String,
}

pub async fn reject(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>, Json(n): Json<Note>)
    -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    let mut sub = get_sub(&s, &id)?;
    if sub.status != Status::Pending {
        return Err(bad("This submission is already closed."));
    }
    if n.note.trim().len() < 10 {
        return Err(bad("Tell the developer why, in a sentence or two."));
    }
    if let Some(pr) = pr_of(&sub) {
        s.forge.comment(&pr, &format!("Declined by a reviewer:\n\n> {}", md_text(n.note.trim()))).await?;
        s.forge.close(&pr).await?;
    }
    sub.status = Status::Rejected;
    sub.review_note = Some(n.note);
    s.db.save(&sub)?;
    Ok(Json(json!({ "status": sub.status })))
}

#[derive(Deserialize)]
pub struct Comment {
    body: String,
}

/// Ask the developer for changes without closing anything.
pub async fn comment(State(s): State<S>, method: Method, headers: HeaderMap, Path(id): Path<String>, Json(c): Json<Comment>)
    -> ApiResult<Json<Value>> {
    require(&s, &method, &headers)?;
    let mut sub = get_sub(&s, &id)?;
    if c.body.trim().is_empty() || c.body.len() > 4000 {
        return Err(bad("Write a comment (up to 4000 characters)."));
    }
    if let Some(pr) = pr_of(&sub) {
        s.forge.comment(&pr, &format!("A reviewer asks for changes:\n\n> {}", md_text(c.body.trim()))).await?;
    }
    sub.review_note = Some(c.body);
    s.db.save(&sub)?;
    Ok(Json(json!({ "ok": true })))
}

/// Optional local copy of Monaco (MONACO_DIR, served at /monaco), so the reviewer page needs no CDN.
pub async fn monaco(Path(path): Path<String>) -> Response {
    let Ok(dir) = std::env::var("MONACO_DIR") else { return StatusCode::NOT_FOUND.into_response() };
    if path.split('/').any(|seg| seg == ".." || seg.is_empty()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match std::fs::read(std::path::Path::new(&dir).join(&path)) {
        Ok(data) => ([(header::CONTENT_TYPE, crate::sandbox::mime(&path))], data).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
