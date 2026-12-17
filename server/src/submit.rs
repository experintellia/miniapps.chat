//! The developer side: inspect an upload, submit it (opens a public PR), follow it and
//! upload new versions with the private manage link. Plus the forge webhook.

use crate::db::{now, Status, Submission};
use crate::forge::{FileChange, ForgeEvent, PullRequest};
use crate::util::{bad, md_text, not_found, random_token, sha256_hex, ApiError, ApiResult};
use crate::{xdc, S};
use axum::{
    body::Bytes,
    extract::{Multipart, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

/// The store's categories (site/app.js). Keep in step when one is added there.
pub const CATEGORIES: &[(&str, &str)] = &[
    ("game", "Games"),
    ("organisation", "Lists & Tasks"),
    ("calendar", "Calendar"),
    ("office", "Docs & Notes"),
    ("poll", "Polls & Decisions"),
    ("tool", "Utilities"),
    ("media", "Music & Creative"),
    ("retro", "Emulators & Retro"),
    ("dev", "Developer tools"),
];

async fn read_xdc(s: &S, mut mp: Multipart) -> ApiResult<Vec<u8>> {
    while let Some(field) = mp.next_field().await.map_err(|e| bad(format!("Upload failed: {e}")))? {
        if field.name() == Some("xdc") {
            let data = field.bytes().await.map_err(|e| bad(format!("Upload failed: {e}")))?;
            if data.len() > s.cfg.max_xdc_bytes {
                return Err(bad(format!("The file is larger than {} MB.", s.cfg.max_xdc_bytes / 1024 / 1024)));
            }
            return Ok(data.to_vec());
        }
    }
    Err(bad("No .xdc file in the upload."))
}

fn inspect_or_400(data: &[u8]) -> ApiResult<xdc::Inspection> {
    xdc::inspect(data).map_err(|e| bad(format!("This doesn't look like a webxdc app: {e:#}")))
}

/// Step 1: upload the .xdc. Nothing is public yet; the upload is kept for a day.
pub async fn inspect(State(s): State<S>, mp: Multipart) -> ApiResult<Json<Value>> {
    let data = read_xdc(&s, mp).await?;
    let info = inspect_or_400(&data)?;
    let token = random_token(16);
    std::fs::write(s.upload_path(&token), &data).map_err(anyhow::Error::from)?;
    Ok(Json(json!({ "upload": token, "inspection": info, "size": data.len() })))
}

#[derive(Deserialize)]
pub struct SubmitForm {
    upload: String,
    app_id: String,
    name: String,
    #[serde(default)]
    subtitle: String,
    description: String,
    category: String,
    #[serde(default)]
    behaviour: Vec<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    source_code_url: String,
    #[serde(default)]
    license: String,
    author: String,
    #[serde(default)]
    notes_for_reviewer: String,
    accept_public: bool,
}

fn check_len(field: &str, v: &str, min: usize, max: usize) -> ApiResult<()> {
    let n = v.chars().count();
    if n < min || n > max {
        return Err(bad(if min > 0 && n < min {
            format!("{field} is required.")
        } else {
            format!("{field} can be at most {max} characters.")
        }));
    }
    if v.chars().any(|c| c.is_control() && c != '\n') {
        return Err(bad(format!("{field} contains control characters.")));
    }
    Ok(())
}

fn valid_slug(v: &str, max: usize, extra: &str) -> bool {
    !v.is_empty()
        && v.len() <= max
        && v.chars().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && v.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || extra.contains(c))
}

fn validate(f: &SubmitForm) -> ApiResult<()> {
    if !f.accept_public {
        return Err(bad("Please confirm that you understand the submission becomes a public pull request."));
    }
    if !valid_slug(&f.app_id, 40, "") || f.app_id.len() < 2 {
        return Err(bad("App id: 2–40 lowercase letters, digits and dashes, starting with a letter or digit."));
    }
    check_len("Name", f.name.trim(), 1, 60)?;
    check_len("Tagline", &f.subtitle, 0, 80)?;
    check_len("Description", f.description.trim(), 20, 4000)?;
    check_len("Developer name", f.author.trim(), 1, 60)?;
    check_len("License", &f.license, 0, 40)?;
    check_len("Notes for the reviewer", &f.notes_for_reviewer, 0, 2000)?;
    if !CATEGORIES.iter().any(|(id, _)| *id == f.category) {
        return Err(bad("Pick a category."));
    }
    if f.behaviour.is_empty() {
        return Err(bad("Pick at least one integration level."));
    }
    for b in &f.behaviour {
        if !xdc::BEHAVIOURS.iter().any(|(id, _, _)| id == b) {
            return Err(bad(format!("Unknown integration level: {b}")));
        }
    }
    if f.tags.len() > 5 || f.tags.iter().any(|t| !valid_slug(t, 30, ":")) {
        return Err(bad("Tags: up to 5, lowercase letters, digits, dashes and colons."));
    }
    if !f.source_code_url.is_empty() && (!f.source_code_url.starts_with("https://") || f.source_code_url.len() > 200) {
        return Err(bad("The source code link must start with https://"));
    }
    Ok(())
}

/// apps/<id>/app.json, read by scripts/build_apps.py.
fn app_json(f: &SubmitForm, info: &xdc::Inspection, submission_id: &str) -> Value {
    json!({
        "name": f.name.trim(),
        "subtitle": f.subtitle.trim(),
        "description": f.description.trim(),
        "category": f.category,
        "tags": f.tags,
        "behaviour": f.behaviour,
        "behaviour_verified": false,
        "source_code_url": if f.source_code_url.is_empty() { info.source_code_url.clone().unwrap_or_default() } else { f.source_code_url.clone() },
        "license": f.license.trim(),
        "author": f.author.trim(),
        "submitted": crate::util::date(now()),
        "submission": submission_id,
    })
}

fn pr_body(s: &S, sub: &Submission, info: &xdc::Inspection, notes: &str) -> String {
    let m = &sub.meta;
    let t = |k: &str| md_text(m[k].as_str().unwrap_or_default());
    let list = |k: &str| {
        m[k].as_array().map(|a| a.iter().filter_map(|v| v.as_str()).map(md_text).collect::<Vec<_>>().join(", ")).unwrap_or_default()
    };
    let apis = info.detection.apis.iter().cloned().collect::<Vec<_>>().join(", ");
    let mut body = format!(
        "New app submitted through the [submit form]({url}/).\n\n\
         | | |\n|---|---|\n| **Name** | {name} |\n| **App id** | `{id}` |\n| **Tagline** | {sub_t} |\n| **Category** | {cat} |\n\
         | **Integration levels (claimed)** | {beh} |\n| **Tags** | {tags} |\n| **Developer** | {author} |\n| **Source code** | {src} |\n| **License** | {lic} |\n\n\
         **Description**\n\n{desc}\n\n\
         **Detected in the code** (automatic, can be wrong): {apis}\n\n",
        url = s.cfg.public_url,
        name = t("name"),
        id = sub.app_id,
        sub_t = t("subtitle"),
        cat = t("category"),
        beh = list("behaviour"),
        tags = list("tags"),
        author = t("author"),
        src = t("source_code_url"),
        lic = t("license"),
        desc = t("description").lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n"),
        apis = if apis.is_empty() { "no webxdc API calls".into() } else { apis },
    );
    if !notes.trim().is_empty() {
        body.push_str(&format!("**Notes for the reviewer**\n\n{}\n\n", md_text(notes).lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n")));
    }
    body.push_str(
        "Checks will unpack the app, take screenshots and post an AI suspiciousness report here. \
         A human reviewer then tests it and approves or declines it.\n\n\
         <sub>This pull request was opened by the store's submission service on behalf of the developer.</sub>",
    );
    body
}

pub async fn submit(State(s): State<S>, Json(f): Json<SubmitForm>) -> ApiResult<Json<Value>> {
    validate(&f)?;
    if !f.upload.chars().all(|c| c.is_ascii_hexdigit()) || f.upload.len() != 32 {
        return Err(bad("Upload the .xdc again."));
    }
    if s.db.count_pending()? >= s.cfg.max_open_submissions {
        return Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, "Too many submissions are waiting for review. Please try again in a few days.".into()));
    }
    let data = std::fs::read(s.upload_path(&f.upload)).map_err(|_| bad("The upload expired. Please upload the .xdc again."))?;
    let info = inspect_or_400(&data)?;
    let id = random_token(8);
    let manage_token = random_token(24);
    let meta = app_json(&f, &info, &id);
    let mut sub = Submission {
        id: id.clone(),
        app_id: f.app_id.clone(),
        name: f.name.trim().to_string(),
        status: Status::Pending,
        version: 1,
        created_at: now(),
        updated_at: now(),
        meta: meta.clone(),
        inspection: serde_json::to_value(&info).map_err(anyhow::Error::from)?,
        pr_number: None,
        pr_url: None,
        branch: format!("submission/{}-{}", f.app_id, &id[..6]),
        checks_state: "missing".into(),
        checks_url: None,
        review_note: None,
        manage_token_hash: sha256_hex(&manage_token),
    };
    let dir = s.submission_dir(&id);
    std::fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
    std::fs::write(dir.join("app.xdc"), &data).map_err(anyhow::Error::from)?;

    let files = vec![
        FileChange { path: format!("apps/{}/app.xdc", f.app_id), content: Some(data) },
        FileChange {
            path: format!("apps/{}/app.json", f.app_id),
            content: Some((serde_json::to_string_pretty(&meta).map_err(anyhow::Error::from)? + "\n").into_bytes()),
        },
    ];
    let title = format!("Submit {} ({})", sub.name.replace(['@', '#'], ""), sub.app_id);
    let body = pr_body(&s, &sub, &info, &f.notes_for_reviewer);
    let pr = s
        .forge
        .open_pull_request(&sub.branch, &title, &body, &format!("Add {} ({})", sub.app_id, id), files)
        .await
        .map_err(|e| {
            tracing::error!("opening PR: {e:#}");
            ApiError(StatusCode::BAD_GATEWAY, format!("Couldn't open the pull request on {}. Please try again later.", s.forge.name()))
        })?;
    if pr.number > 0 {
        sub.pr_number = Some(pr.number as i64);
        sub.pr_url = Some(pr.url.clone());
    }
    s.db.insert(&sub)?;
    let _ = std::fs::remove_file(s.upload_path(&f.upload));
    tracing::info!("submission {id}: {} -> {}", sub.app_id, pr.url);
    Ok(Json(json!({
        "id": id,
        "pr_url": sub.pr_url,
        // the token stays in the fragment, so it never reaches server logs or referrers
        "manage_url": format!("{}/manage/{}#{}", s.cfg.public_url, id, manage_token),
    })))
}

pub fn pr_of(sub: &Submission) -> Option<PullRequest> {
    Some(PullRequest { number: sub.pr_number? as u64, url: sub.pr_url.clone().unwrap_or_default(), branch: sub.branch.clone() })
}

fn authorised(s: &S, id: &str, headers: &HeaderMap) -> ApiResult<Submission> {
    let sub = s.db.get(id)?.ok_or_else(not_found)?;
    let token = headers.get("x-manage-token").and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !crate::util::ct_eq(&sha256_hex(token), &sub.manage_token_hash) {
        return Err(ApiError(StatusCode::FORBIDDEN, "This manage link isn't valid.".into()));
    }
    Ok(sub)
}

pub async fn manage_get(State(s): State<S>, Path(id): Path<String>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let sub = authorised(&s, &id, &headers)?;
    Ok(Json(json!({
        "id": sub.id, "app_id": sub.app_id, "name": sub.name, "status": sub.status, "version": sub.version,
        "pr_url": sub.pr_url, "checks_state": sub.checks_state, "checks_url": sub.checks_url,
        "review_note": sub.review_note, "updated_at": sub.updated_at,
    })))
}

/// A new version of a pending submission: the .xdc is replaced on the PR branch, checks run again.
pub async fn manage_version(State(s): State<S>, Path(id): Path<String>, headers: HeaderMap, mp: Multipart)
    -> ApiResult<Json<Value>> {
    let mut sub = authorised(&s, &id, &headers)?;
    if sub.status != Status::Pending {
        return Err(bad("This submission is closed. Submit the app again for a new review."));
    }
    let data = read_xdc(&s, mp).await?;
    let info = inspect_or_400(&data)?;
    if let Some(pr) = pr_of(&sub) {
        s.forge
            .update_pull_request(&pr, &format!("New version of {} ({})", sub.app_id, sub.version + 1),
                vec![FileChange { path: format!("apps/{}/app.xdc", sub.app_id), content: Some(data.clone()) }])
            .await
            .map_err(|e| {
                tracing::error!("updating PR: {e:#}");
                ApiError(StatusCode::BAD_GATEWAY, "Couldn't update the pull request. Please try again later.".into())
            })?;
        let _ = s.forge.comment(&pr, &format!("The developer uploaded version {} of the app. Checks run again.", sub.version + 1)).await;
    }
    std::fs::write(s.submission_dir(&id).join("app.xdc"), &data).map_err(anyhow::Error::from)?;
    let _ = std::fs::remove_dir_all(s.submission_dir(&id).join("checks"));
    sub.version += 1;
    sub.inspection = serde_json::to_value(&info).map_err(anyhow::Error::from)?;
    sub.checks_state = "missing".into();
    sub.checks_url = None;
    s.db.save(&sub)?;
    Ok(Json(json!({ "version": sub.version })))
}

pub async fn manage_withdraw(State(s): State<S>, Path(id): Path<String>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let mut sub = authorised(&s, &id, &headers)?;
    if sub.status != Status::Pending {
        return Err(bad("This submission is already closed."));
    }
    if let Some(pr) = pr_of(&sub) {
        let _ = s.forge.comment(&pr, "The developer withdrew this submission.").await;
        s.forge.close(&pr).await?;
    }
    sub.status = Status::Withdrawn;
    s.db.save(&sub)?;
    Ok(Json(json!({ "status": sub.status })))
}

/// Fetch CI results for a submission and keep the artifact's files next to it.
pub async fn refresh_checks(s: &S, sub: &mut Submission) -> anyhow::Result<()> {
    let Some(pr) = pr_of(sub) else { return Ok(()) };
    let res = s.forge.checks(&pr).await?;
    sub.checks_state = serde_json::to_value(&res.state)?.as_str().unwrap_or("missing").to_string();
    sub.checks_url = res.url;
    if let Some(zip) = res.artifact {
        let dir = s.submission_dir(&sub.id).join("checks");
        let _ = std::fs::remove_dir_all(&dir);
        unpack_checks(&zip, &dir)?;
    }
    s.db.save(sub)?;
    Ok(())
}

/// Only the files the checks are meant to produce, flattened, with size caps.
fn unpack_checks(zip: &[u8], dir: &std::path::Path) -> anyhow::Result<()> {
    use std::io::Read;
    std::fs::create_dir_all(dir.join("screenshots"))?;
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(zip))?;
    for i in 0..z.len() {
        let f = z.by_index(i)?;
        let name = f.name().to_string();
        let file = name.rsplit('/').next().unwrap_or_default().to_string();
        let ok_name = !file.is_empty() && file.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !file.starts_with('.');
        if !ok_name || f.size() > 5 * 1024 * 1024 {
            continue;
        }
        let target = if name.contains("screenshots/") && (file.ends_with(".jpg") || file.ends_with(".png")) {
            dir.join("screenshots").join(&file)
        } else if ["report.json", "report.md", "inspect.json"].contains(&file.as_str()) {
            dir.join(&file)
        } else {
            continue;
        };
        let mut buf = Vec::new();
        f.take(5 * 1024 * 1024).read_to_end(&mut buf)?;
        std::fs::write(target, buf)?;
    }
    Ok(())
}

pub async fn webhook(State(s): State<S>, headers: HeaderMap, body: Bytes) -> StatusCode {
    let event = match s.forge.parse_webhook(&headers, &body) {
        Ok(e) => e,
        Err(e) => {
            tracing::warn!("webhook refused: {e}");
            return StatusCode::UNAUTHORIZED;
        }
    };
    match event {
        ForgeEvent::ChecksChanged { branch } => {
            if let Ok(Some(mut sub)) = s.db.by_branch(&branch) {
                let s = s.clone();
                tokio::spawn(async move {
                    if let Err(e) = refresh_checks(&s, &mut sub).await {
                        tracing::warn!("checks for {}: {e:#}", sub.id);
                    }
                });
            }
        }
        ForgeEvent::PullRequestClosed { number, merged } => {
            if let Ok(Some(mut sub)) = s.db.by_pr(number as i64) {
                if sub.status == Status::Pending {
                    sub.status = if merged { Status::Approved } else { Status::Withdrawn };
                    let _ = s.db.save(&sub);
                }
            }
        }
        ForgeEvent::Ignored => {}
    }
    StatusCode::NO_CONTENT
}

/// Uploads that never became a submission are deleted after a day.
pub async fn clean_uploads(s: S) {
    loop {
        if let Ok(dir) = std::fs::read_dir(s.cfg.data_dir.join("uploads")) {
            for e in dir.flatten() {
                let old = e.metadata().and_then(|m| m.modified()).ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age.as_secs() > 86400);
                if old {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
    }
}
