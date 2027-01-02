//! The reviewer UI's API: list submissions, show one bundle, approve (merge) or request changes.

use crate::AppState;
use crate::auth::Reviewer;
use crate::bundles::{self, safe_join, valid_app_id};
use crate::forge::WebhookEvent;
use crate::polished;
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;

type ApiResult = Result<Response, Response>;

fn err(code: StatusCode, msg: impl ToString) -> Response {
    (code, Json(json!({ "error": msg.to_string() }))).into_response()
}
fn internal(e: anyhow::Error) -> Response {
    tracing::error!("{e:#}");
    err(StatusCode::BAD_GATEWAY, format!("{e:#}"))
}
fn read_json(p: &std::path::Path) -> Value {
    std::fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null)
}

pub async fn list(State(st): State<Arc<AppState>>, Reviewer(_): Reviewer) -> ApiResult {
    let prs = st.forge.open_submissions().await.map_err(internal)?;
    Ok(Json(json!({ "forge": st.forge.name(), "submissions": prs })).into_response())
}

/// Everything about one pull request: its bundle, per-app reports and a sandbox link for the emulator.
pub async fn detail(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Path(n): Path<u64>,
) -> ApiResult {
    let pr = st.forge.pull_request(n).await.map_err(internal)?;
    let decisions = st.db.decisions(n).map_err(internal)?;
    let Some(dir) = bundles::ensure(st.forge.as_ref(), &st.cfg.data_dir, &pr, true)
        .await
        .map_err(internal)?
    else {
        return Ok(
            Json(json!({ "pr": pr, "bundle": null, "decisions": decisions })).into_response(),
        );
    };
    st.opened.lock().unwrap().insert(n, dir.clone());
    let index = read_json(&dir.join("index.json"));
    let reviewed: Vec<&str> = index["apps"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["id"].as_str())
        .collect();
    let unreviewed = pr.not_part_of(&reviewed);
    let mut apps = vec![];
    for a in index["apps"].as_array().cloned().unwrap_or_default() {
        let Some(id) = a["id"].as_str().filter(|id| valid_app_id(id)) else {
            continue;
        };
        let app_dir = dir.join(id);
        apps.push(json!({
            "id": id,
            "report": read_json(&app_dir.join("report.json")),
            "ai": read_json(&app_dir.join("ai-report.json")),
            "screenshots": read_json(&app_dir.join("screenshots.json")),
            "changes": read_json(&app_dir.join("changes.json")),
            "polished": read_json(&app_dir.join("polished.json")),
            "sandbox": sandbox(&st, app_dir.join("files")),
            "sandbox_origin": st.cfg.sandbox_domain.as_ref().map(|d| d.origin_template()),
        }));
    }
    Ok(
        Json(json!({ "pr": pr, "bundle": index, "bundle_id": bundles::bundle_id(&dir), "apps": apps, "decisions": decisions, "unreviewed": unreviewed }))
            .into_response(),
    )
}

/// A secret address at which the emulator finds the files of an app.
pub fn sandbox(st: &AppState, files: std::path::PathBuf) -> String {
    let cap = new_cap();
    let mut caps = st.caps.lock().unwrap();
    caps.retain(|_, (_, made)| made.elapsed() < crate::sandbox::CAP_LIFE);
    caps.insert(cap.clone(), (files, std::time::Instant::now()));
    format!("/sandbox/{cap}")
}

fn new_cap() -> String {
    let mut raw = [0u8; 18];
    rand::thread_rng().fill_bytes(&mut raw);
    hex::encode(raw)
}

async fn bundle_dir(
    st: &AppState,
    n: u64,
) -> Result<(crate::forge::PullRequest, std::path::PathBuf), Response> {
    let pr = st.forge.pull_request(n).await.map_err(internal)?;
    let dir = bundles::ensure(st.forge.as_ref(), &st.cfg.data_dir, &pr, false)
        .await
        .map_err(internal)?
        .ok_or_else(|| {
            err(
                StatusCode::NOT_FOUND,
                "no review bundle for this commit yet",
            )
        })?;
    Ok((pr, dir))
}

/// The bundle of a submission as it was last opened, for its files and pictures. Asking the forge again for each of
/// them would make every one wait, and use up what the forge allows. Decisions use `bundle_dir`, which does ask.
async fn opened_dir(st: &AppState, n: u64) -> Result<std::path::PathBuf, Response> {
    let opened = st.opened.lock().unwrap().get(&n).cloned();
    match opened {
        Some(dir) if dir.join("index.json").exists() => Ok(dir),
        _ => Ok(bundle_dir(st, n).await?.1), // the service started again, or the folder was cleaned up
    }
}

/// A file of the unpacked app, as plain text for the code viewer. Never rendered as HTML here.
pub async fn file(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Path((n, app, rel)): Path<(u64, String, String)>,
) -> ApiResult {
    text_file(&st, n, &app, "files", &rel).await
}

/// The same for the approved version of an update (previous/), for the diff view.
pub async fn previous_file(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Path((n, app, rel)): Path<(u64, String, String)>,
) -> ApiResult {
    text_file(&st, n, &app, "previous", &rel).await
}

async fn text_file(st: &AppState, n: u64, app: &str, folder: &str, rel: &str) -> ApiResult {
    if !valid_app_id(app) {
        return Err(err(StatusCode::BAD_REQUEST, "bad app id"));
    }
    let dir = opened_dir(st, n).await?;
    let p = safe_join(&dir.join(app).join(folder), rel)
        .ok_or_else(|| err(StatusCode::BAD_REQUEST, "bad path"))?;
    let data = std::fs::read(&p).map_err(|_| err(StatusCode::NOT_FOUND, "no such file"))?;
    Ok(file_answer(data))
}

/// A file of an app as plain text, never as HTML.
pub fn file_answer(data: Vec<u8>) -> Response {
    let binary = data.iter().take(8000).any(|&b| b == 0);
    let body = if binary {
        format!("(binary file, {} bytes)", data.len()).into_bytes()
    } else {
        data
    };
    (
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; sandbox",
            ),
        ],
        body,
    )
        .into_response()
}

/// A picture of an app. Not for SVG, which can hold scripts.
pub fn image_answer(name: &str, data: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, image_type(name)),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; sandbox",
            ),
        ],
        data,
    )
        .into_response()
}

pub async fn shot(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Path((n, app, name)): Path<(u64, String, String)>,
) -> ApiResult {
    if !valid_app_id(&app) || name.contains('/') || name.starts_with('.') {
        return Err(err(StatusCode::BAD_REQUEST, "bad name"));
    }
    let dir = opened_dir(&st, n).await?;
    let data = std::fs::read(dir.join(&app).join("screenshots").join(&name))
        .map_err(|_| err(StatusCode::NOT_FOUND, "no such screenshot"))?;
    Ok((
        [
            (header::CONTENT_TYPE, image_type(&name)),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        data,
    )
        .into_response())
}

/// The app's icon (icon.png or icon.jpg at the top of the .xdc), for the store page preview.
pub async fn icon(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Path((n, app)): Path<(u64, String)>,
) -> ApiResult {
    if !valid_app_id(&app) {
        return Err(err(StatusCode::BAD_REQUEST, "bad app id"));
    }
    let dir = opened_dir(&st, n).await?;
    for name in ["icon.png", "icon.jpg"] {
        if let Ok(data) = std::fs::read(dir.join(&app).join("files").join(name)) {
            return Ok(image_answer(name, data));
        }
    }
    Err(err(StatusCode::NOT_FOUND, "no icon"))
}

fn image_type(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/jpeg",
    }
}

#[derive(Deserialize)]
pub struct Approve {
    /// The head commit the reviewer looked at; the merge is refused if the PR moved since.
    head_sha: String,
    /// The `bundle_id` the reviewer was shown; refused if the checks ran again since.
    #[serde(default)]
    bundle_id: String,
    /// Approved screenshot files per app, in the order they should appear in the store.
    #[serde(default)]
    screenshots: BTreeMap<String, Vec<String>>,
    /// The store page as the reviewer edited it, per app: only the listing fields (see
    /// `submit::LISTING`). They replace the submitted ones in the merged catalog file.
    #[serde(default)]
    listing: BTreeMap<String, Map<String, Value>>,
    /// The reviewer's answers to the Polished checklist, per app. Apps without answers get no record, so an
    /// update keeps the badge it has.
    #[serde(default)]
    polished: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    note: String,
}

/// Whether an app in a review bundle is new. One that its developer takes over has no file yet, so it isn't marked as
/// an update, but it has been in the store, and keeps the people who manage it.
fn is_new(entry: &Value, file: &Value) -> bool {
    entry["update"] != true && file["claimed"] != true
}

/// Approve: merge the pull request, commit the approved screenshots, leave a comment.
pub async fn approve(
    State(st): State<Arc<AppState>>,
    Reviewer(user): Reviewer,
    Path(n): Path<u64>,
    Json(body): Json<Approve>,
) -> ApiResult {
    let (pr, dir) = bundle_dir(&st, n).await?;
    if pr.state != "open" {
        return Err(err(
            StatusCode::CONFLICT,
            format!("the pull request is {}", pr.state),
        ));
    }
    if pr.head_sha != body.head_sha {
        return Err(err(
            StatusCode::CONFLICT,
            "the pull request has new commits since you opened it; reload and review again",
        ));
    }
    // before the list of changed files, which is relative to that branch: merging would bring along
    // everything else that is on it, such as somebody's upload that nobody reviewed
    if let Some(base) = &pr.other_base {
        return Err(err(
            StatusCode::CONFLICT,
            format!(
                "this pull request goes to the branch {base}, not to the store's; the developer has to change its base branch"
            ),
        ));
    }
    if bundles::bundle_id(&dir) != body.bundle_id {
        return Err(err(
            StatusCode::CONFLICT,
            "the checks ran again since you opened this; reload and look at the new results",
        ));
    }
    // from the forge's list of changed files, not from the bundle: approving merges the whole pull
    // request, and the review UI only shows the catalog submission
    if !pr.outside_catalog.is_empty() {
        return Err(err(
            StatusCode::CONFLICT,
            outside_catalog_message(&pr.outside_catalog),
        ));
    }
    let index = read_json(&dir.join("index.json"));
    let apps: Vec<Value> = index["apps"].as_array().cloned().unwrap_or_default();
    if apps.is_empty() {
        return Err(err(
            StatusCode::CONFLICT,
            "this pull request has no app submissions",
        ));
    }
    // the merge also lands what the review UI doesn't show, such as another app being removed or renamed
    let ids: Vec<&str> = apps.iter().filter_map(|a| a["id"].as_str()).collect();
    let others = pr.not_part_of(&ids);
    if !others.is_empty() {
        return Err(err(StatusCode::CONFLICT, unreviewed_message(&others)));
    }
    if let Some(bad) = apps.iter().find(|a| a["ok"] != true) {
        return Err(err(
            StatusCode::CONFLICT,
            format!("the automatic checks failed for {}", bad["id"]),
        ));
    }

    // Everything that lands with the merge, collected first so a bad request changes nothing: the
    // catalog file pinned to the exact .xdc that was reviewed, and the approved screenshots.
    let mut files = vec![];
    let mut chosen = BTreeMap::new();
    let mut new: Vec<String> = vec![];
    let mut edited: Vec<String> = vec![];
    let mut checklists: Vec<String> = vec![];
    if let Some(id) = body
        .listing
        .keys()
        .chain(body.polished.keys())
        .find(|id| !apps.iter().any(|a| a["id"] == id.as_str()))
    {
        return Err(err(
            StatusCode::BAD_REQUEST,
            format!("{id} is not part of this pull request"),
        ));
    }
    for a in &apps {
        let id = a["id"].as_str().unwrap_or_default();
        if !valid_app_id(id) {
            return Err(err(StatusCode::CONFLICT, format!("bad app id {id:?}")));
        }
        let report = read_json(&dir.join(id).join("report.json"));
        let edits = body.listing.get(id);
        // the checks look at this file only when the submission says that it is the app
        let beside = format!("catalog/{id}.xdc");
        if report["submission"]["upload"] != true
            && pr.touched.contains(&beside)
            && !pr.deleted.contains(&beside)
        {
            return Err(err(
                StatusCode::CONFLICT,
                format!("this pull request also changes {beside}, which the app doesn't use"),
            ));
        }
        let (pinned, changed) = pin(&report, edits).map_err(|e| match e {
            PinError::NoHash => err(
                StatusCode::CONFLICT,
                format!("the review bundle has no sha256 for {id}; re-run the checks"),
            ),
            PinError::Invalid(problems) => err(
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("{id}: {}", problems.join(" ")),
            ),
        })?;
        if !changed.is_empty() {
            edited.push(format!("{id} ({})", changed.join(", ")));
        }
        if is_new(a, &serde_json::from_slice(&pinned).unwrap_or_default()) {
            new.push(id.to_string());
        }
        files.push((format!("catalog/{id}.json"), pinned));
        if let Some(answers) = body.polished.get(id).filter(|a| !a.is_empty()) {
            let checks = read_json(&dir.join(id).join("polished.json"));
            let today = polished::date(crate::db::now());
            let record =
                polished::record(&report, &checks, answers, &today).map_err(|problems| {
                    err(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        format!("{id}: {}", problems.join(" ")),
                    )
                })?;
            checklists.push(polished_comment(id, &record, checks["listed"].as_str()));
            files.push((format!("polished/{id}.json"), record.file));
        }
        let known = read_json(&dir.join(id).join("screenshots.json"));
        let known: Vec<&str> = known["shots"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s["file"].as_str())
            .collect();
        let picked = body.screenshots.get(id).cloned().unwrap_or_default();
        for (i, name) in picked.iter().enumerate() {
            if !known.contains(&name.as_str()) {
                return Err(err(
                    StatusCode::BAD_REQUEST,
                    format!("{id} has no screenshot {name}"),
                ));
            }
            let data = std::fs::read(dir.join(id).join("screenshots").join(name))
                .map_err(|e| internal(e.into()))?;
            let ext = name.rsplit('.').next().unwrap_or("jpg");
            // the store build picks up screenshots/<app id>/ of the catalog repository
            files.push((format!("screenshots/{id}/{}.{ext}", i + 1), data));
        }
        chosen.insert(id.to_string(), picked);
    }

    let what = ids.join(", ");
    let mut steps = vec![];
    if !edited.is_empty() {
        steps.push("edit the store page");
    }
    if !checklists.is_empty() {
        steps.push("save the Polished checklist");
    }
    steps.push("add screenshots");
    land(st.forge.as_ref(), &pr, files, &what, &steps.join(", "))
        .await
        .map_err(internal)?;
    // an id of an app that left the store before: whoever managed that one doesn't manage this one
    if let Some(known) = st.catalog.apps().await {
        for id in new.iter().filter(|id| !known.contains_key(*id)) {
            st.db.new_app(id).map_err(internal)?;
        }
    }
    settle(&st, n, "merged").await;
    for (id, picked) in &chosen {
        st.db
            .record_decision(
                n,
                &pr.head_sha,
                id,
                user.id,
                "approve",
                &json!(picked),
                &body.note,
            )
            .map_err(internal)?;
    }
    let mut problems = vec![];
    let shots: usize = chosen.values().map(Vec::len).sum();
    let mut comment = format!(
        "Approved by {} in the store's review UI and merged, pinned to the reviewed .xdc. {shots} screenshot(s) added.",
        crate::db::staff_name(&user.name)
    );
    if !edited.is_empty() {
        comment.push_str(&format!(
            " Store page edited in the review: {}.",
            edited.join("; ")
        ));
    }
    for c in &checklists {
        comment.push_str(&format!("\n\n{c}"));
    }
    if !body.note.trim().is_empty() {
        comment.push_str(&format!("\n\n> {}", body.note.trim().replace('\n', "\n> ")));
    }
    if let Err(e) = st.forge.comment(n, &comment).await {
        problems.push(format!("the comment failed: {e:#}"));
    }
    Ok(Json(json!({ "merged": true, "problems": problems })).into_response())
}

/// What the approval comment says about a saved checklist. `listed` is the app's result in reviews.json, which
/// the approval doesn't change.
fn polished_comment(id: &str, record: &polished::Record, listed: Option<&str>) -> String {
    let badge = record.earns_badge();
    let mut s = if badge {
        format!("{id} meets every Polished criterion that applies to it and gets the badge.")
    } else {
        let mut s = format!("Polished checklist saved for {id}, no badge yet.");
        for (label, list) in [
            ("Not met", &record.not_met),
            ("Not checked yet", &record.open),
        ] {
            if !list.is_empty() {
                s.push_str(&format!(" {label}: {}.", list.join(", ")));
            }
        }
        s
    };
    if let Some(listed) = listed.filter(|l| (*l == "badge") != badge) {
        s.push_str(&format!(
            " Its result in reviews.json is still \"{listed}\" and has to be changed too."
        ));
    }
    s
}

pub enum PinError {
    NoHash,
    Invalid(Vec<String>),
}

fn some_of(files: &[String]) -> String {
    let mut shown = files.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
    if files.len() > 5 {
        shown.push_str(&format!(" and {} more", files.len() - 5));
    }
    shown
}

fn unreviewed_message(files: &[String]) -> String {
    format!(
        "this pull request also changes, removes or renames files that are not part of the reviewed app ({}); it needs a normal code review on the forge",
        some_of(files)
    )
}

fn outside_catalog_message(files: &[String]) -> String {
    let shown = some_of(files);
    format!(
        "this pull request also changes files outside catalog/ ({shown}); the review UI only approves catalog changes, so it needs a normal code review on the forge"
    )
}

/// The submission as it was reviewed, pinned to the .xdc the checks downloaded: its sha256 always,
/// and for GitHub releases the tag. The store build only ships an .xdc with that hash, so an update
/// needs a new pull request and a new review. `edits` is the store page as the reviewer rewrote it:
/// only listing fields, checked like a submission. Returns the file and the fields that changed.
pub fn pin(
    report: &Value,
    edits: Option<&Map<String, Value>>,
) -> Result<(Vec<u8>, Vec<String>), PinError> {
    let sha = report["sha256"]
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(PinError::NoHash)?;
    let mut sub = report["submission"]
        .as_object()
        .ok_or(PinError::NoHash)?
        .clone();
    let mut changed = vec![];
    if let Some(edits) = edits {
        let bad: Vec<String> = edits
            .keys()
            .filter(|k| !crate::submit::LISTING.contains(&k.as_str()))
            .map(|k| format!("\"{k}\" can't be edited in the review."))
            .collect();
        if !bad.is_empty() {
            return Err(PinError::Invalid(bad));
        }
        for k in crate::submit::LISTING {
            let new = edits.get(*k).filter(|v| match v {
                Value::Null => false,
                Value::String(s) => !s.trim().is_empty(),
                Value::Array(a) => !a.is_empty(),
                _ => true,
            });
            if new != sub.get(*k) && (new.is_some() || edits.contains_key(*k)) {
                changed.push((*k).to_string());
                match new {
                    Some(v) => sub.insert((*k).into(), v.clone()),
                    None => sub.remove(*k),
                };
            }
        }
        let problems = crate::submit::validate_listing(&sub);
        if !problems.is_empty() {
            return Err(PinError::Invalid(problems));
        }
    }
    sub.insert("sha256".into(), sha.into());
    if sub.contains_key("repo")
        && let Some(v) = report["version"].as_str()
    {
        sub.insert("version".into(), v.into());
    }
    // When the release came out, as the forge said it then. Claims compare accounts with it (claims.rs), so it has
    // to come from the review and not from whoever has the repository later.
    sub.remove("released_at");
    if sub.contains_key("repo")
        && let Some(t) = report["released_at"].as_str()
    {
        sub.insert("released_at".into(), t.into());
    }
    // Without a link of its own, the reviewer saw the one from the .xdc's manifest. Write that one down: the
    // store build doesn't read it from the .xdc, where another parser might find something else.
    if !sub.contains_key("source_code_url")
        && !sub.contains_key("repo")
        && let Some(u) = report["manifest"]["source_code_url"].as_str()
        && crate::submit::https(u)
    {
        sub.insert("source_code_url".into(), u.into());
    }
    Ok((crate::submit::catalog_file(sub), changed))
}

/// Put `files` on top of the reviewed commit and merge. Same-repo pull requests get the commit on
/// their own branch, so the merge shows it; forks can't be pushed to, so their reviewed commit goes
/// to a review/pr-<n> branch in the catalog repository, gets the commit there and is merged from
/// there (the forge then shows the pull request as merged, because its head is on the default branch).
async fn land(
    forge: &dyn crate::forge::Forge,
    pr: &crate::forge::PullRequest,
    files: Vec<(String, Vec<u8>)>,
    what: &str,
    steps: &str,
) -> anyhow::Result<()> {
    let n = pr.number;
    let commit_msg = format!("Pin {what} to the reviewed release, {steps} (#{n})");
    let merge_msg = format!("Add {what} (#{n})");
    if pr.same_repo {
        let sha = forge
            .commit_to_branch(&pr.head_ref, &pr.head_sha, files, &commit_msg)
            .await?;
        // the forge may need a moment to see the new head
        let mut last = None;
        for wait in [0u64, 1, 2, 4] {
            tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
            match forge.merge(pr, &sha, &merge_msg).await {
                Ok(()) => return Ok(()),
                Err(e) => last = Some(e),
            }
        }
        return Err(last.unwrap());
    }
    let branch = format!("{}{n}", crate::forge::REVIEW_BRANCH);
    forge.create_branch(&branch, &pr.head_sha).await?;
    let res = async {
        forge
            .commit_to_branch(&branch, &pr.head_sha, files, &commit_msg)
            .await?;
        forge.merge_branch(pr, &branch, &merge_msg).await
    }
    .await;
    if let Err(e) = forge.delete_branch(&branch).await {
        tracing::warn!("could not delete {branch}: {e:#}");
    }
    res
}

#[derive(Deserialize)]
pub struct RequestChanges {
    head_sha: String,
    note: String,
}

pub async fn request_changes(
    State(st): State<Arc<AppState>>,
    Reviewer(user): Reviewer,
    Path(n): Path<u64>,
    Json(body): Json<RequestChanges>,
) -> ApiResult {
    if body.note.trim().is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "say what should change"));
    }
    let pr = st.forge.pull_request(n).await.map_err(internal)?;
    st.forge
        .comment(
            n,
            &format!(
                "Changes requested by {} in the store's review UI:\n\n{}",
                crate::db::staff_name(&user.name),
                body.note.trim()
            ),
        )
        .await
        .map_err(internal)?;
    for f in &pr.catalog_files {
        let id = f.trim_start_matches("catalog/").trim_end_matches(".json");
        st.db
            .record_decision(
                n,
                &body.head_sha,
                id,
                user.id,
                "request_changes",
                &json!([]),
                &body.note,
            )
            .map_err(internal)?;
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// A pull request is over: what that means for who sent it, and its review results can go.
async fn settle(st: &AppState, n: u64, state: &str) {
    // it was merged just now, so the store can't show it yet
    if let Ok(Some(app)) = st.db.open_submission(n)
        && let Err(e) = (st.db).set_entry(n, &crate::developer::entry(st, &app).await)
    {
        tracing::error!("submission #{n}: {e:#}");
    }
    if let Err(e) = st.db.settle_submission(n, state) {
        tracing::error!("submission #{n} is {state}: {e:#}");
    }
    st.recent.forget(n);
    st.recent.forget_open();
    bundles::drop_old(&st.cfg.data_dir, move |x| x == n).await;
}

/// Forge webhooks. Today they are only verified and logged; this is where "new submission"
/// notifications and re-checks go later.
pub async fn webhook(State(st): State<Arc<AppState>>, headers: HeaderMap, body: Bytes) -> Response {
    match st.forge.verify_webhook(&headers, &body) {
        Ok(WebhookEvent::PullRequest(n)) => {
            tracing::info!("webhook: pull request #{n} changed");
            st.recent.forget(n);
            st.recent.forget_open();
            // so that a merge on the forge itself counts right away, not when its sender looks next
            if st.db.is_open_submission(n).unwrap_or(false) {
                let st = st.clone();
                tokio::spawn(async move {
                    match st.forge.pull_request(n).await {
                        Ok(pr) if pr.state != "open" => settle(&st, n, &pr.state).await,
                        Ok(_) => {}
                        Err(e) => tracing::warn!("pull request #{n}: {e:#}"),
                    }
                });
            }
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(ev) => {
            tracing::debug!("webhook: {ev:?}");
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => {
            tracing::warn!("webhook rejected: {e:#}");
            StatusCode::UNAUTHORIZED.into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report() -> Value {
        json!({
            "sha256": "a".repeat(64),
            "version": "v2.0",
            "submission": {
                "repo": "dev/app", "version": "v2.0", "name": "App", "subtitle": "Old one",
                "description": "Short.", "category": "tool", "license": "MIT", "imported": "xdcget"
            }
        })
    }

    #[test]
    fn a_claimed_app_is_not_new() {
        assert!(is_new(&json!({ "update": false }), &json!({ "name": "A" })));
        assert!(!is_new(&json!({ "update": true }), &json!({})));
        assert!(!is_new(
            &json!({ "update": false }),
            &json!({ "claimed": true })
        ));
    }

    #[test]
    fn pin_without_edits_keeps_the_submission() {
        let (file, changed) = pin(&report(), None).ok().unwrap();
        let v: Value = serde_json::from_slice(&file).unwrap();
        assert!(changed.is_empty());
        assert_eq!(v["subtitle"], "Old one");
        assert_eq!(v["sha256"], "a".repeat(64));
    }

    #[test]
    fn pin_writes_down_when_the_release_came_out() {
        let date = |r: &Value| {
            let (file, _) = pin(r, None).ok().unwrap();
            serde_json::from_slice::<Value>(&file).unwrap()["released_at"].clone()
        };
        let mut r = report();
        r["submission"]["released_at"] = json!("2001-01-01T00:00:00Z");
        assert_eq!(date(&r), Value::Null, "not what the submission says");
        r["released_at"] = json!("2026-12-20T10:00:00Z");
        assert_eq!(date(&r), "2026-12-20T10:00:00Z");
    }

    #[test]
    fn pin_applies_the_reviewers_store_page() {
        let edits = json!({ "subtitle": "Pick something together", "description": "Longer text.",
            "category": "poll", "behaviour": ["collaborative"], "tags": [] });
        let (file, changed) = pin(&report(), edits.as_object()).ok().unwrap();
        let v: Value = serde_json::from_slice(&file).unwrap();
        assert_eq!(
            changed,
            ["subtitle", "description", "category", "behaviour"]
        );
        assert_eq!(v["category"], "poll");
        assert_eq!(v["behaviour"], json!(["collaborative"]));
        assert!(v.get("tags").is_none());
        assert_eq!(v["repo"], "dev/app");
        assert_eq!(v["imported"], "xdcget");
    }

    #[test]
    fn pin_refuses_other_fields_and_bad_values() {
        let sneaky = json!({ "repo": "evil/app" });
        assert!(matches!(
            pin(&report(), sneaky.as_object()),
            Err(PinError::Invalid(_))
        ));
        let bad = json!({ "subtitle": "x".repeat(61), "behaviour": ["solo", "realtime"], "category": "nope" });
        let Err(PinError::Invalid(problems)) = pin(&report(), bad.as_object()) else {
            panic!("accepted")
        };
        assert_eq!(problems.len(), 3, "{problems:?}");
    }
}
