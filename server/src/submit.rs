//! Sending an app or a change of its store page from the developer pages.
//!
//! The form (site/submit/, also served at /developer/submit) makes the submission; the service checks the basics,
//! then opens a pull request through the forge (on GitHub: as the store's GitHub App) that adds or changes
//! catalog/<id>.json. The app comes from a repository with releases (best: updates are found by themselves), from a
//! link, or as a file, which is then added as catalog/<id>.xdc. From there it is an ordinary submission: CI checks
//! it, a reviewer approves it. The full rules live in site/submit/schema.js and run in CI; this only mirrors enough
//! of them to refuse junk before it becomes a pull request.
//!
//! Off unless XDCSTORE_SUBMIT=1, and only for signed-in people (see `Limits`).

use crate::AppState;
use crate::claims::{Host, Source};
use crate::db::{Submission, User};
use crate::developer::{Developer, Failure, api, fail, forge, look, sent};
use crate::forge::{NewPullRequest, PullRequest};
use axum::Json;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use rand::RngCore;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;

/// Largest .xdc accepted.
pub const MAX_XDC: usize = 20 * 1024 * 1024;
/// Request body limit: the .xdc plus the form.
pub const MAX_BODY: usize = MAX_XDC + 256 * 1024;

/// The order of fields in catalog files; keep in step with FIELD_ORDER in site/submit/schema.js.
pub const FIELD_ORDER: &[&str] = &[
    "repo",
    "forge",
    "asset",
    "xdc_url",
    "upload",
    "source_code_url",
    "version",
    "sha256",
    "name",
    "author",
    "author_url",
    "subtitle",
    "description",
    "before_you_start",
    "category",
    "tags",
    "behaviour",
    "license",
    "rights_confirmed",
    "screenshot_urls",
    "donate",
    "contact_note",
    "imported",
    "claimed",
];

const CATEGORIES: &[&str] = &[
    "game",
    "organisation",
    "calendar",
    "office",
    "poll",
    "tool",
    "media",
    "retro",
    "dev",
];

/// Topic tags (schema.js TOPICS); a category id other than the app's own also works as a tag.
const TOPICS: &[&str] = &[
    "finance",
    "education",
    "wellbeing",
    "reading",
    "social",
    "family",
    "travel",
    "game:puzzle",
    "game:arcade",
    "game:board",
    "game:card",
    "game:word",
    "game:strategy",
];

/// Chat behaviours (schema.js BEHAVIOURS) and the ones that mean nothing is shared.
const BEHAVIOURS: &[&str] = &[
    "collaborative",
    "realtime",
    "multiplayer",
    "game:turn-based",
    "game:realtime",
    "highscore",
    "solo",
    "this-device-only",
    "live-only",
];
const SHARES_NOTHING: &[&str] = &["solo", "this-device-only"];

/// The store page: the fields a reviewer may rewrite when approving (see review::pin).
pub const LISTING: &[&str] = &[
    "name",
    "subtitle",
    "description",
    "category",
    "tags",
    "behaviour",
    "license",
];

/// A catalog file as text: fields in FIELD_ORDER (unknown ones after), two-space indent, newline.
pub fn catalog_file(mut sub: Map<String, Value>) -> Vec<u8> {
    let mut out = Map::new();
    for k in FIELD_ORDER {
        if let Some(v) = sub.remove(*k) {
            out.insert((*k).into(), v);
        }
    }
    out.extend(sub);
    let mut text = serde_json::to_string_pretty(&Value::Object(out)).unwrap_or_default();
    text.push('\n');
    text.into_bytes()
}

pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    (3..=50).contains(&b.len())
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
        && b[0] != b'-'
        && b[b.len() - 1] != b'-'
}

pub fn https(s: &str) -> bool {
    s.starts_with("https://")
        && s.len() > 8
        && !s.contains(|c: char| c.is_whitespace() || c.is_control())
}

/// Ids of the apps in catalog.json, lowercase; a submission with one of them would replace that app. The same
/// rules as `curatedIds` in scripts/review/check.mjs and `curated_id` in scripts/build_apps.py.
pub fn curated_ids(catalog: &Value) -> Vec<String> {
    let apps = catalog["apps"].as_array().into_iter().flatten();
    apps.filter_map(curated_id).collect()
}

fn curated_id(a: &Value) -> Option<String> {
    for k in ["id", "xdcget"] {
        if let Some(s) = a[k].as_str() {
            return Some(s.to_lowercase());
        }
    }
    match a["asset"].as_str() {
        Some(f) => Some(f.strip_suffix(".xdc").unwrap_or(f).to_lowercase()),
        None => Some(a["repo"].as_str()?.split('/').nth(1)?.to_lowercase()),
    }
}

/// The server-side subset of schema.js `validate` for what the form sends.
pub fn validate(id: &str, sub: &Map<String, Value>) -> Vec<String> {
    let mut errs = validate_listing(sub);
    if !valid_id(id) {
        errs.push("The app id must be 3 to 50 lowercase letters, digits or dashes.".into());
    }
    for k in sub.keys() {
        if !FIELD_ORDER.contains(&k.as_str()) {
            errs.push(format!("Unknown field \"{k}\"."));
        }
    }
    for k in OURS {
        if sub.contains_key(*k) {
            errs.push(format!("\"{k}\" is set by the review."));
        }
    }
    let is =
        |k: &str, ok: &dyn Fn(&str) -> bool| sub.get(k).and_then(Value::as_str).is_some_and(ok);
    let (repo, link, upload) = (
        is("repo", &|r| {
            let mut parts = r.split('/');
            let ok = |p: Option<&str>| {
                p.is_some_and(|p| {
                    !p.is_empty()
                        && !p.starts_with('.')
                        && p.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                })
            };
            ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
        }),
        is("xdc_url", &https),
        sub.get("upload") == Some(&Value::Bool(true)),
    );
    let given = ["repo", "xdc_url", "upload"]
        .iter()
        .filter(|k| sub.contains_key(**k));
    if given.count() != 1 || !(repo || link || upload) {
        errs.push(
            "Give a repository with releases (owner/name), an https link to the .xdc, or a file."
                .into(),
        );
    }
    if sub.contains_key("forge")
        && !(repo
            && is("forge", &|f| {
                f.contains('.')
                    && !f.starts_with(['.', '-'])
                    && !f.ends_with(['.', '-'])
                    && f.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-.".contains(&b))
            }))
    {
        errs.push("The host must be a name like codeberg.org.".into());
    }
    if sub.contains_key("asset")
        && !(repo
            && is("asset", &|a| {
                a.ends_with(".xdc") && a.len() <= 200 && !a.contains('/')
            }))
    {
        errs.push("The release file name must end in .xdc.".into());
    }
    if link && !sub.contains_key("source_code_url") {
        errs.push("With a direct link, the link to the source code is required.".into());
    }
    let text = |k: &str, max: usize, required: bool, errs: &mut Vec<String>| match sub.get(k) {
        None if required => errs.push(format!("\"{k}\" is required.")),
        None => {}
        Some(Value::String(s)) if !s.trim().is_empty() && s.chars().count() <= max => {}
        Some(_) => errs.push(format!("\"{k}\" must be a text of up to {max} characters.")),
    };
    text("author", 60, true, &mut errs);
    text("before_you_start", 160, false, &mut errs);
    if sub.get("rights_confirmed") != Some(&Value::Bool(true)) {
        errs.push(
            "\"rights_confirmed\" must be true: you confirm that you may publish everything in the app under its licence."
                .into(),
        );
    }
    text("contact_note", 300, false, &mut errs);
    for k in ["source_code_url", "donate", "author_url"] {
        if sub.get(k).is_some_and(|v| !v.as_str().is_some_and(https)) {
            errs.push(format!("\"{k}\" must be an https link."));
        }
    }
    match sub.get("screenshot_urls") {
        None => {}
        Some(Value::Array(a))
            if a.len() <= 5 && a.iter().all(|v| v.as_str().is_some_and(https)) => {}
        Some(_) => errs.push("\"screenshot_urls\" must be up to 5 https links.".into()),
    }
    errs
}

/// The store page fields of a whole catalog file, with the same rules as schema.js `validate`.
pub fn validate_listing(sub: &Map<String, Value>) -> Vec<String> {
    let mut errs = vec![];
    for (k, max, required) in [
        ("name", 40, false),
        ("subtitle", 60, true),
        ("description", 1500, true),
    ] {
        match sub.get(k) {
            None if required => errs.push(format!("\"{k}\" is required.")),
            None => {}
            Some(Value::String(s)) if !s.trim().is_empty() && s.chars().count() <= max => {}
            Some(_) => errs.push(format!("\"{k}\" must be a text of up to {max} characters.")),
        }
    }
    if !sub
        .get("license")
        .and_then(Value::as_str)
        .is_some_and(|l| l.len() <= 60 && spdx_like(l))
    {
        errs.push(
            "\"license\" must be an SPDX licence id or expression, for example MIT or GPL-3.0-or-later."
                .into(),
        );
    }
    let category = sub.get("category").and_then(Value::as_str).unwrap_or("");
    if !CATEGORIES.contains(&category) {
        errs.push(format!(
            "\"category\" must be one of: {}.",
            CATEGORIES.join(", ")
        ));
    }
    let list = |k: &str, max: usize, ok: &dyn Fn(&str) -> bool, errs: &mut Vec<String>| {
        let Some(v) = sub.get(k) else { return vec![] };
        let items: Option<Vec<&str>> = v
            .as_array()
            .and_then(|a| a.iter().map(Value::as_str).collect());
        match items {
            Some(items) if items.len() <= max => {
                for x in &items {
                    if !ok(x) {
                        errs.push(format!("\"{k}\": \"{x}\" is not allowed."));
                    }
                }
                let mut seen = items.clone();
                seen.sort_unstable();
                seen.dedup();
                if seen.len() != items.len() {
                    errs.push(format!("\"{k}\" lists something twice."));
                }
                items.iter().map(|s| s.to_string()).collect()
            }
            _ => {
                errs.push(format!("\"{k}\" must be a list of up to {max} texts."));
                vec![]
            }
        }
    };
    list(
        "tags",
        5,
        &|t| TOPICS.contains(&t) || (CATEGORIES.contains(&t) && t != category),
        &mut errs,
    );
    let behaviour = list("behaviour", 6, &|b| BEHAVIOURS.contains(&b), &mut errs);
    if behaviour.iter().any(|b| b == "solo")
        && behaviour
            .iter()
            .any(|b| !SHARES_NOTHING.contains(&b.as_str()))
    {
        errs.push(
            "\"solo\" means nothing is shared, so it can't go with shared or live behaviours."
                .into(),
        );
    }
    errs
}

/// An SPDX licence id or expression such as `MIT` or `MIT OR Apache-2.0`; LICENSE_RE in schema.js.
fn spdx_like(l: &str) -> bool {
    let id = |w: &str| {
        let w = w.trim_start_matches('(').trim_end_matches(')');
        w.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
            && w.chars()
                .all(|c| c.is_ascii_alphanumeric() || ".+-".contains(c))
    };
    let words: Vec<&str> = l.split(' ').collect();
    words.iter().enumerate().all(|(i, w)| {
        if i % 2 == 1 {
            matches!(*w, "AND" | "OR" | "WITH")
        } else {
            id(w)
        }
    }) && words.len() % 2 == 1
}

/// The .xdc must be a zip with index.html at the top.
pub fn check_xdc(data: &[u8]) -> Result<(), String> {
    if data.len() > MAX_XDC {
        return Err(format!(
            "The .xdc is larger than {} MB.",
            MAX_XDC / 1024 / 1024
        ));
    }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data))
        .map_err(|_| "The file is not an .xdc (a zip archive).".to_string())?;
    if zip.by_name("index.html").is_err() {
        return Err("The .xdc has no index.html at the top level.".into());
    }
    Ok(())
}

/// Text from the submitter for a pull request description: no Markdown, HTML, links or mentions.
pub fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '@' => out.push_str("@\u{2060}"),
            c if c.is_ascii_punctuation() && c != '.' && c != ',' && c != '\'' && c != '-' => {
                out.push('\\');
                out.push(c);
            }
            c if c.is_control() && c != '\n' => {}
            c => out.push(c),
        }
    }
    out
}

/// Branches of submissions made here. The data repository's CI treats them as untrusted.
pub const BRANCH: &str = "submission/";
/// Branches on which a manager of an app takes its page over from catalog.json. Only the service makes them, and
/// CI trusts the "claimed" marker nowhere else (`provenance` in scripts/review/check.mjs).
pub const CLAIM_BRANCH: &str = "submission/claim/";
/// Submissions one account may have open at once.
const MAX_OPEN: usize = 5;

/// Fields that say where the .xdc comes from. For an app that is in the store they stay as they are, except for a
/// new file or link of an app that isn't in a repository.
const SOURCE: &[&str] = &[
    "repo",
    "forge",
    "asset",
    "xdc_url",
    "upload",
    "source_code_url",
];
/// Set by the review or the service, never by the form.
const OURS: &[&str] = &["version", "sha256", "imported", "claimed"];

/// What the form sent.
struct Sent {
    id: String,
    sub: Map<String, Value>,
    update: bool,
    xdc: Option<Vec<u8>>,
}

fn problems(list: Vec<String>) -> Failure {
    Failure(
        StatusCode::UNPROCESSABLE_ENTITY,
        json!({ "error": "The submission has problems.", "problems": list }),
    )
}

/// Multipart form: `app_id`, `meta` (the submission as JSON), `accept_public` ("1": the developer agreed that the
/// submission and its review are public), `update` ("1": a change of an app in the store) and `xdc` (the file).
async fn read_form(mut form: Multipart) -> Result<Sent, Failure> {
    let (mut id, mut meta, mut accepted, mut update, mut xdc) =
        (String::new(), None, false, false, None);
    loop {
        let field = match form.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => return Err(fail(StatusCode::BAD_REQUEST, &e.body_text())),
        };
        let name = field.name().unwrap_or_default().to_string();
        let data = match field.bytes().await {
            Ok(d) => d,
            Err(e) => return Err(fail(e.status(), &e.body_text())),
        };
        match name.as_str() {
            "app_id" => id = String::from_utf8_lossy(&data).trim().to_string(),
            "meta" => meta = serde_json::from_slice::<Map<String, Value>>(&data).ok(),
            "accept_public" => accepted = &data[..] == b"1",
            "update" => update = &data[..] == b"1",
            "xdc" => xdc = Some(data.to_vec()),
            _ => {}
        }
    }
    let Some(sub) = meta else {
        return Err(fail(StatusCode::BAD_REQUEST, "meta must be a JSON object"));
    };
    let mut bad = validate(&id, &sub);
    if !accepted {
        bad.push("Please agree that the submission and its review are public.".into());
    }
    if let Some(Err(p)) = xdc.as_deref().map(check_xdc) {
        bad.push(p);
    }
    if xdc.is_some() && !sub.contains_key("upload") {
        bad.push("A file only goes with an uploaded app.".into());
    }
    if !bad.is_empty() {
        return Err(problems(bad));
    }
    Ok(Sent {
        id,
        sub,
        update,
        xdc,
    })
}

fn enabled(st: &AppState) -> Result<(), Failure> {
    if st.cfg.submit_enabled {
        return Ok(());
    }
    Err(fail(StatusCode::NOT_FOUND, "Submissions aren't open yet."))
}

async fn read_sub(st: &AppState, path: &str) -> Result<Option<Map<String, Value>>, Failure> {
    let raw = st.forge.read_file(path).await.map_err(forge)?;
    raw.map(|b| serde_json::from_slice(&b).map_err(|e| forge(e.into())))
        .transpose()
}

async fn read_value(st: &AppState, path: &str) -> Result<Value, Failure> {
    Ok(read_sub(st, path).await?.map_or(Value::Null, Value::Object))
}

/// The catalog entry an app in catalog.json would get when its manager takes the page over: where it comes from
/// and the reviewed version, from the pin, as the build checks it again (`same_source` in scripts/build_apps.py).
/// `newer` is the app's file in catalog/ if an update put one there that only moves the version.
fn take_over(
    catalog: &Value,
    pins: &Value,
    newer: Option<&Map<String, Value>>,
    id: &str,
) -> Option<Map<String, Value>> {
    let pin = pins
        .as_object()?
        .iter()
        .find(|(k, _)| k.to_lowercase() == id)?
        .1;
    let src = Source::parse(pin["source_code_url"].as_str()?)?;
    // the listed version must be a release of that very repository, or the build would find another file
    let release = format!("{}/releases/download/", src.url()).to_lowercase();
    if !pin["urls"].as_array()?.iter().any(|u| {
        u.as_str()
            .is_some_and(|u| u.to_lowercase().starts_with(&release))
    }) {
        return None;
    }
    let mut out = Map::new();
    let repo = format!("{}/{}", src.owner, src.repo);
    if let Some(n) = newer {
        let same_forge = n.contains_key("forge") == (src.host == Host::Codeberg);
        if !same_forge || !n.get("repo")?.as_str()?.eq_ignore_ascii_case(&repo) {
            return None;
        }
    }
    out.insert("repo".into(), repo.into());
    if src.host == Host::Codeberg {
        out.insert("forge".into(), "codeberg.org".into());
    }
    let entry = catalog["apps"]
        .as_array()?
        .iter()
        .find(|a| curated_id(a).as_deref() == Some(id))?;
    let asset = newer
        .and_then(|n| n.get("asset"))
        .unwrap_or(&entry["asset"]);
    if let Some(a) = asset.as_str() {
        out.insert("asset".into(), a.into());
    }
    for k in ["version", "sha256"] {
        let v = newer.map_or(Some(&pin[k]), |n| n.get(k))?;
        out.insert(k.into(), v.as_str()?.into());
    }
    out.insert("claimed".into(), true.into());
    Some(out)
}

/// What an app in the store has now, as the base of a change: its catalog file, or what it gets when its page is
/// taken over from catalog.json. The flag says which.
async fn base_of(st: &AppState, id: &str) -> Result<(Map<String, Value>, bool), Failure> {
    let own = read_sub(st, &format!("catalog/{id}.json")).await?;
    // "listed": an update of an app in catalog.json, which still has its store page
    let newer = match own {
        Some(own) if own.get("listed") != Some(&Value::Bool(true)) => return Ok((own, false)),
        own => own,
    };
    let catalog = read_value(st, "catalog.json").await?;
    let pins = read_value(st, "pins.json").await?;
    take_over(&catalog, &pins, newer.as_ref(), id)
        .map(|m| (m, true))
        .ok_or_else(|| {
            fail(
                StatusCode::CONFLICT,
                "The store page of this app can't be changed here, because its files don't come from releases of its own repository. Please write to the store's reviewers.",
            )
        })
}

/// `sub` with everything that isn't the form's to decide taken from `base`.
fn on_base(
    mut sub: Map<String, Value>,
    base: &Map<String, Value>,
    new_file: bool,
) -> Result<Map<String, Value>, Failure> {
    let mut same = true;
    if base.contains_key("xdc_url") {
        if !sub.contains_key("xdc_url") {
            return Err(problems(vec![
                "This app comes from a link. To move it to a repository, please write to the store's reviewers.".into(),
            ]));
        }
        for k in ["repo", "forge", "asset", "upload"] {
            sub.remove(k);
        }
        same = sub["xdc_url"] == base["xdc_url"];
    } else {
        for k in SOURCE {
            sub.remove(*k);
            if let Some(v) = base.get(*k) {
                sub.insert((*k).into(), v.clone());
            }
        }
    }
    for k in OURS {
        sub.remove(*k);
        let pin = *k == "version" || *k == "sha256";
        // another file gets its pin from the review
        if let Some(v) = base.get(*k).filter(|_| !pin || (same && !new_file)) {
            sub.insert((*k).into(), v.clone());
        }
    }
    Ok(sub)
}

fn files_of(id: &str, mut sub: Map<String, Value>, xdc: Option<Vec<u8>>) -> Vec<(String, Vec<u8>)> {
    let mut files = vec![];
    if let Some(x) = &xdc {
        sub.insert("sha256".into(), hex::encode(Sha256::digest(x)).into());
    }
    files.push((format!("catalog/{id}.json"), catalog_file(sub)));
    if let Some(x) = xdc {
        files.push((format!("catalog/{id}.xdc"), x));
    }
    files
}

/// POST /api/dev/submissions: a new app, or a change of one that this account manages.
pub async fn create(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    form: Multipart,
) -> Result<(StatusCode, Json<Value>), Failure> {
    enabled(&st)?;
    let Sent {
        id,
        sub,
        update,
        xdc,
    } = read_form(form).await?;
    let mine = st.db.submissions(u.id).map_err(api)?;
    if mine.iter().filter(|s| s.state == "open").count() >= MAX_OPEN {
        return Err(fail(
            StatusCode::CONFLICT,
            "You have five open submissions. Please wait until one is reviewed, or withdraw one.",
        ));
    }
    let file = format!("catalog/{id}.json");
    look(&st, u.id)?;
    let open = st.recent.open(&st, u.id).await?;
    if let Some(pr) = open.iter().find(|p| p.touched.contains(&file)) {
        return Err(fail(
            StatusCode::CONFLICT,
            &format!(
                "There is already an open submission for this app (#{}). It has to be decided first.",
                pr.number
            ),
        ));
    }
    let (sub, taking_over) = if update {
        if !st.db.owned_apps(u.id).map_err(api)?.contains(&id) {
            return Err(fail(
                StatusCode::FORBIDDEN,
                "You don't manage this app. Claim it first.",
            ));
        }
        let (base, taking_over) = base_of(&st, &id).await?;
        if xdc.is_some() && !base.contains_key("upload") {
            return Err(problems(vec![
                "This app comes from its repository or a link, so a file can't replace it here."
                    .into(),
            ]));
        }
        (on_base(sub, &base, xdc.is_some())?, taking_over)
    } else {
        let catalog = read_value(&st, "catalog.json").await?;
        if curated_ids(&catalog).contains(&id) || read_sub(&st, &file).await?.is_some() {
            return Err(fail(
                StatusCode::CONFLICT,
                "An app with this id is already in the store. If it is yours, claim it. Otherwise pick another id.",
            ));
        }
        if sub.contains_key("upload") && xdc.is_none() {
            return Err(problems(vec!["Choose the .xdc file.".into()]));
        }
        (sub, false)
    };
    if !st.limits.submits.take(Some(u.id)) || !st.limits.submits_total.take(Some(0)) {
        return Err(fail(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many submissions right now. Please try again later.",
        ));
    }
    let name = sub
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(&id)
        .to_string();
    let author = sub
        .get("author")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let who = if update {
        "Sent from the store's developer pages by an account that manages this app.".into()
    } else {
        format!(
            "Sent from the store's developer pages by **{}**.",
            plain(author)
        )
    };
    let upload = xdc.as_ref().map_or(String::new(), |x| {
        format!("\n- File: `catalog/{id}.xdc`, {} bytes", x.len())
    });
    let mut rnd = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut rnd);
    let prefix = if taking_over { CLAIM_BRANCH } else { BRANCH };
    let new = NewPullRequest {
        branch: format!("{prefix}{id}-{}", hex::encode(rnd)),
        title: format!(
            "{} {}",
            if update { "Update" } else { "Add" },
            name.replace(['\n', '\r'], " ")
        ),
        body: format!(
            "{who}\n\n- App id: `{id}`{upload}\n\n\
             The automatic checks and the review run as for any submission. \
             The sender agreed that the submission and its review are public."
        ),
        files: files_of(&id, sub, xdc),
    };
    let pr = st.forge.open_pull_request(new).await.map_err(forge)?;
    st.recent.forget_open().await;
    st.db
        .add_submission(&Submission {
            pr: pr.number,
            user_id: u.id,
            app_id: id,
            name,
            is_update: update,
            state: "open".into(),
            created_at: crate::db::now(),
        })
        .map_err(api)?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "number": pr.number, "url": pr.url })),
    ))
}

/// Somebody who doesn't manage an app anymore can only withdraw the changes they sent.
fn still_manages(st: &AppState, s: &Submission) -> Result<(), Failure> {
    let owned = st.db.owned_apps(s.user_id).map_err(api)?;
    if !s.is_update || owned.contains(&s.app_id) {
        return Ok(());
    }
    Err(fail(
        StatusCode::FORBIDDEN,
        "You don't manage this app anymore, so you can only withdraw this.",
    ))
}

/// An open submission of this account: its pull request and its catalog file.
async fn open_one(
    st: &AppState,
    s: &Submission,
) -> Result<(PullRequest, Map<String, Value>), Failure> {
    look(st, s.user_id)?;
    st.recent.forget(s.pr);
    let pr = st.forge.pull_request(s.pr).await.map_err(forge)?;
    if s.state != "open" || pr.state != "open" {
        return Err(fail(
            StatusCode::CONFLICT,
            "This submission isn't open anymore.",
        ));
    }
    if !pr.same_repo || !pr.head_ref.starts_with(BRANCH) {
        return Err(fail(
            StatusCode::CONFLICT,
            "This submission can only be changed on the forge.",
        ));
    }
    let raw = st
        .forge
        .read_branch_file(&pr.head_ref, &format!("catalog/{}.json", s.app_id))
        .await
        .map_err(forge)?
        .ok_or_else(|| fail(StatusCode::CONFLICT, "The submission has no file anymore."))?;
    let sub = serde_json::from_slice(&raw).map_err(|e| forge(e.into()))?;
    Ok((pr, sub))
}

async fn push(
    st: &AppState,
    u: &User,
    pr: &PullRequest,
    files: Vec<(String, Vec<u8>)>,
    message: &str,
) -> Result<StatusCode, Failure> {
    if !st.limits.edits.take(Some(u.id)) {
        return Err(fail(
            StatusCode::TOO_MANY_REQUESTS,
            "That was a lot of changes. Please wait an hour.",
        ));
    }
    st.forge
        .commit_to_branch(&pr.head_ref, &pr.head_sha, files, message)
        .await
        .map_err(forge)?;
    st.recent.forget(pr.number);
    Ok(StatusCode::NO_CONTENT)
}

/// POST /api/dev/submissions/{n}: change an open submission. The checks run again.
pub async fn change(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
    form: Multipart,
) -> Result<StatusCode, Failure> {
    enabled(&st)?;
    let s = sent(&st, &u, n)?;
    still_manages(&st, &s)?;
    let Sent { id, sub, xdc, .. } = read_form(form).await?;
    if id != s.app_id {
        return Err(fail(
            StatusCode::CONFLICT,
            "The app id can't change anymore. Withdraw this and submit again.",
        ));
    }
    let (pr, now) = open_one(&st, &s).await?;
    if sub.contains_key("upload") != now.contains_key("upload") {
        return Err(problems(vec![
            "An uploaded app can't become one from a repository here, or the other way round. Withdraw this and submit again.".into(),
        ]));
    }
    let sub = if s.is_update {
        on_base(sub, &now, xdc.is_some())?
    } else {
        let mut sub = sub;
        // the file on the branch stays, and so does its checksum
        if let Some(v) = now.get("sha256").filter(|_| now.contains_key("upload")) {
            sub.insert("sha256".into(), v.clone());
        }
        sub
    };
    push(
        &st,
        &u,
        &pr,
        files_of(&id, sub, xdc),
        &format!("Change {id}"),
    )
    .await
}

/// POST /api/dev/submissions/{n}/recheck: run the checks again, for example with a new release.
pub async fn recheck(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
) -> Result<StatusCode, Failure> {
    enabled(&st)?;
    let s = sent(&st, &u, n)?;
    still_manages(&st, &s)?;
    let (pr, sub) = open_one(&st, &s).await?;
    push(&st, &u, &pr, files_of(&s.app_id, sub, None), "Check again").await
}

#[derive(Deserialize)]
pub struct FormFor {
    app: Option<String>,
    pr: Option<u64>,
}

/// GET /api/dev/form: whether submissions are open, and with ?app= or ?pr= what to fill in.
pub async fn form(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Query(q): Query<FormFor>,
) -> Result<Json<Value>, Failure> {
    if !st.cfg.submit_enabled {
        return Ok(Json(json!({ "open": false })));
    }
    let (id, mut sub, update, missing) = if let Some(n) = q.pr {
        let s = sent(&st, &u, n)?;
        let (_, sub) = open_one(&st, &s).await?;
        (s.app_id, sub, s.is_update, false)
    } else if let Some(id) = q.app {
        if !st.db.owned_apps(u.id).map_err(api)?.contains(&id) {
            return Err(fail(
                StatusCode::FORBIDDEN,
                "You don't manage this app. Claim it first.",
            ));
        }
        look(&st, u.id)?;
        let (mut sub, taking_over) = base_of(&st, &id).await?;
        if taking_over {
            let apps = crate::developer::listed(&st).await?;
            if let Some(a) = apps.get(&id) {
                from_listing(&mut sub, &a.data);
            }
        }
        (id, sub, true, taking_over)
    } else {
        return Ok(Json(json!({ "open": true })));
    };
    for k in OURS {
        sub.remove(*k);
    }
    Ok(Json(
        json!({ "open": true, "id": id, "sub": sub, "update": update, "first": missing }),
    ))
}

/// The texts the store shows now, as far as a submission may have them.
fn from_listing(sub: &mut Map<String, Value>, app: &Value) {
    for k in [
        "name",
        "subtitle",
        "description",
        "before_you_start",
        "category",
        "license",
    ] {
        if let Some(v) = app[k].as_str().filter(|v| !v.is_empty()) {
            sub.insert(k.into(), v.into());
        }
    }
    let category = app["category"].as_str().unwrap_or_default();
    let mut list = |k: &str, ok: &dyn Fn(&str) -> bool| {
        let all = app[k]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str);
        let good: Vec<&str> = all.filter(|t| ok(t)).collect();
        if !good.is_empty() {
            sub.insert(k.into(), json!(good));
        }
    };
    list("tags", &|t| {
        TOPICS.contains(&t) || (CATEGORIES.contains(&t) && t != category)
    });
    list("behaviour", &|b| BEHAVIOURS.contains(&b));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sub() -> Map<String, Value> {
        json!({ "repo": "ada/list", "name": "List", "author": "Ada", "subtitle": "A list", "description": "Shared list.", "category": "organisation",
            "license": "MIT", "rights_confirmed": true })
            .as_object()
            .unwrap()
            .clone()
    }

    #[test]
    fn validates() {
        assert!(validate("my-list", &sub()).is_empty());
        assert!(!validate("-bad", &sub()).is_empty());
        let mut s = sub();
        s.insert("upload".into(), true.into());
        s.insert("category".into(), "nope".into());
        assert_eq!(validate("my-list", &s).len(), 2);
        for (k, v) in [
            ("repo", "a"),
            ("repo", "a/../b"),
            ("repo", "a/.."),
            ("forge", "x y"),
            ("asset", "a.zip"),
            ("sha256", "00"),
            ("claimed", "x"),
        ] {
            let mut s = sub();
            s.insert(k.into(), v.into());
            assert_eq!(validate("my-list", &s).len(), 1, "{k} {v}");
        }
        let mut s = sub();
        s.insert("before_you_start".into(), "Do this first.".into());
        assert!(validate("my-list", &s).is_empty());
        s.insert("before_you_start".into(), "x".repeat(161).into());
        assert_eq!(validate("my-list", &s).len(), 1);
    }

    #[test]
    fn needs_licence_and_permission() {
        let mut s = sub();
        s.remove("license");
        s.insert("rights_confirmed".into(), false.into());
        assert_eq!(validate("my-list", &s).len(), 2);
        for ok in [
            "MIT",
            "GPL-3.0-or-later",
            "MIT OR Apache-2.0",
            "(MIT AND BSD-3-Clause)",
        ] {
            assert!(spdx_like(ok), "{ok}");
        }
        for bad in ["", "MIT OR", "my own licence", "MIT  OR Apache-2.0", "<b>"] {
            assert!(!spdx_like(bad), "{bad}");
        }
    }

    #[test]
    fn ids_of_curated_apps() {
        let catalog = json!({ "apps": [
            { "repo": "ada/Halvsies" }, { "repo": "ada/data", "asset": "data-hq.xdc" }, { "xdcget": "Some-App" } ] });
        assert_eq!(curated_ids(&catalog), ["halvsies", "data-hq", "some-app"]);
        assert!(curated_ids(&Value::Null).is_empty());
    }

    #[test]
    fn links_are_https() {
        assert!(https("https://example.org/x"));
        assert!(!https("javascript://example.org/%0aalert(1)"));
        assert!(!https("https://a b"));
    }

    #[test]
    fn file_order() {
        let mut s = sub();
        s.remove("repo");
        s.insert("upload".into(), true.into());
        let text = String::from_utf8(catalog_file(s)).unwrap();
        assert!(text.starts_with("{\n  \"upload\": true,\n  \"name\": \"List\""));
        assert!(text.ends_with("}\n"));
    }

    #[test]
    fn plain_text() {
        assert_eq!(
            plain("hi @ada [x](y) <b>"),
            "hi @\u{2060}ada \\[x\\]\\(y\\) \\<b\\>"
        );
    }

    #[test]
    fn xdc_needs_index() {
        assert!(check_xdc(b"not a zip").is_err());
    }

    #[test]
    fn taking_a_page_over() {
        let catalog = json!({ "apps": [{ "xdcget": "ada-list", "featured": true }, { "repo": "ada/data", "asset": "data-hq.xdc" }] });
        let pin = |dl: &str| json!({ "version": "v1", "sha256": "ab", "source_code_url": "https://codeberg.org/Ada/list", "urls": [dl] });
        let good = pin("https://codeberg.org/ada/list/releases/download/v1/list.xdc");
        let m = take_over(
            &catalog,
            &json!({ "ada-list": good.clone() }),
            None,
            "ada-list",
        )
        .unwrap();
        assert_eq!(
            Value::Object(m),
            json!({ "repo": "Ada/list", "forge": "codeberg.org", "version": "v1", "sha256": "ab", "claimed": true })
        );
        let other = pin("https://codeberg.org/eve/list/releases/download/v1/list.xdc");
        assert!(take_over(&catalog, &json!({ "ada-list": other }), None, "ada-list").is_none());
        assert!(take_over(&catalog, &json!({}), None, "ada-list").is_none());
        // an update moved the version since
        let newer = |repo: &str| {
            let n = json!({ "repo": repo, "forge": "codeberg.org", "asset": "list2.xdc", "version": "v2", "sha256": "cd",
                "released_at": "2027-01-01", "listed": true });
            n.as_object().unwrap().clone()
        };
        let pins = json!({ "ada-list": good });
        let m = take_over(&catalog, &pins, Some(&newer("ada/list")), "ada-list").unwrap();
        assert_eq!(
            Value::Object(m),
            json!({ "repo": "Ada/list", "forge": "codeberg.org", "asset": "list2.xdc", "version": "v2", "sha256": "cd", "claimed": true })
        );
        assert!(take_over(&catalog, &pins, Some(&newer("eve/list")), "ada-list").is_none());
    }

    #[test]
    fn changes_keep_the_source() {
        let base =
            json!({ "repo": "ada/list", "version": "v1", "sha256": "ab", "imported": "xdcget" });
        let base = base.as_object().unwrap();
        let mut s = sub();
        s.insert("repo".into(), "eve/list".into());
        let m = on_base(s, base, false).ok().unwrap();
        assert_eq!(
            (&m["repo"], &m["version"], &m["imported"]),
            (&json!("ada/list"), &json!("v1"), &json!("xdcget"))
        );
        // a new link is a new file: the review pins it
        let base = json!({ "xdc_url": "https://x.example/1.xdc", "version": "v1", "sha256": "ab" });
        let mut s = sub();
        s.remove("repo");
        s.insert("xdc_url".into(), "https://x.example/2.xdc".into());
        let m = on_base(s, base.as_object().unwrap(), false).ok().unwrap();
        assert!(!m.contains_key("sha256"));
        assert!(on_base(sub(), base.as_object().unwrap(), false).is_err());
    }
}
