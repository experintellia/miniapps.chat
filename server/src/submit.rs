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
use crate::db::{Submission, User, Waiting};
use crate::developer::{Developer, Failure, api, fail, forge, look, sent, too_much};
use crate::forge::{NewPullRequest, PullRequest};
use crate::limits::{ClientIp, take_both};
use axum::Json;
use axum::extract::multipart::Field;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use rand::RngCore;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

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
    "screenshot_sha256",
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
    for k in ["name", "author", "subtitle"] {
        let line = sub.get(k).and_then(Value::as_str).unwrap_or_default();
        if line.contains(char::is_control) {
            errs.push(format!("\"{k}\" must be a single line."));
        }
    }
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

/// How many files an .xdc may have.
const MAX_FILES: usize = 10_000;

/// Whether the list of files in a zip is short enough to read. `ZipArchive::new` keeps all of it in memory, and looks for
/// another list when one is broken, so the count that the end of a zip states isn't enough: this counts the marks.
fn small_directory(data: &mut (impl Read + Seek)) -> std::io::Result<bool> {
    const ENTRY: u32 = u32::from_be_bytes(*b"PK\x01\x02");
    const END: u32 = u32::from_be_bytes(*b"PK\x05\x06");
    let tail = data.seek(SeekFrom::End(0))?.saturating_sub(70_000);
    data.rewind()?;
    let (mut last, mut at, mut entries, mut ends) = (0u32, 0u64, 0, 0);
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = data.read(&mut buf)?;
        if n == 0 {
            break;
        }
        for b in &buf[..n] {
            last = last << 8 | u32::from(*b);
            at += 1;
            match last {
                ENTRY => entries += 1,
                END if at > tail => ends += 1,
                _ => {}
            }
        }
        if entries > MAX_FILES || ends > 8 {
            return Ok(false);
        }
    }
    data.rewind()?;
    Ok(true)
}

/// The .xdc must be a zip with index.html at the top.
pub fn check_xdc(mut data: impl Read + Seek) -> Result<(), String> {
    match small_directory(&mut data) {
        Ok(true) => {}
        Ok(false) => return Err(format!("The .xdc has more than {MAX_FILES} files in it.")),
        Err(_) => return Err("The file can't be read.".into()),
    }
    let mut zip = zip::ZipArchive::new(data)
        .map_err(|_| "The file is not an .xdc (a zip archive).".to_string())?;
    if zip.by_name("index.html").is_err() {
        return Err("The .xdc has no index.html at the top level.".into());
    }
    Ok(())
}

/// Text from the submitter for a pull request description: no Markdown, HTML, links or mentions.
pub fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut word = String::new();
    for c in s.chars() {
        match c {
            '@' => out.push_str("@\u{2060}"),
            // GitHub makes a link of www.… without any Markdown
            '.' if word.eq_ignore_ascii_case("www") => out.push_str("\u{2060}."),
            c if c.is_ascii_punctuation() && c != '.' && c != ',' && c != '\'' && c != '-' => {
                out.push('\\');
                out.push(c);
            }
            c if c.is_control() && c != '\n' => {}
            c => out.push(c),
        }
        if c.is_alphanumeric() {
            word.push(c);
        } else {
            word.clear();
        }
    }
    out
}

/// An app's name for a title and a commit message, where nothing can be escaped: letters, digits and harmless
/// signs, so it can't mention anybody, close an issue or hold a link.
fn for_title(name: &str) -> String {
    let kept: String = name
        .chars()
        .map(|c| match c {
            c if c.is_alphanumeric() => c,
            '\'' | '!' | '?' | '&' | '+' | ',' | '’' | '–' => c,
            _ => ' ',
        })
        .collect();
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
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
const OURS: &[&str] = &[
    "version",
    "sha256",
    "screenshot_sha256",
    "imported",
    "claimed",
];
/// Largest .xdc fetched from a release or a link, as in scripts/review/check.mjs; uploads have to be smaller.
const MAX_FETCHED: usize = 50 * 1024 * 1024;
const MAX_SHOT: usize = 5_000_000;

/// What the form sent.
struct Sent {
    id: String,
    sub: Map<String, Value>,
    update: bool,
    xdc: Option<Upload>,
}

/// Uploads are kept on the disk while they arrive, and only as many as fit; looking into them and sending them on
/// needs them in memory, so that happens to two at a time.
#[derive(Clone)]
pub struct Uploads {
    arriving: Arc<Semaphore>,
    working: Arc<Semaphore>,
    /// How many are arriving from each account and each address.
    from: Arc<Mutex<HashMap<Sender, usize>>>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Sender {
    Account(i64),
    Address(IpAddr),
}

/// A place among the arriving files.
struct Place {
    _place: OwnedSemaphorePermit,
    from: Arc<Mutex<HashMap<Sender, usize>>>,
    who: Vec<Sender>,
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut from = self.from.lock().unwrap();
        for w in &self.who {
            if let Some(n) = from.get_mut(w) {
                *n -= 1;
            }
        }
        from.retain(|_, n| *n > 0);
    }
}

impl Default for Uploads {
    fn default() -> Self {
        Self {
            arriving: Arc::new(Semaphore::new(10)),
            working: Arc::new(Semaphore::new(2)),
            from: Default::default(),
        }
    }
}

impl Uploads {
    fn place(&self, user: i64, ip: Option<IpAddr>) -> Result<Place, Failure> {
        let who: Vec<Sender> = [Some(Sender::Account(user)), ip.map(Sender::Address)]
            .into_iter()
            .flatten()
            .collect();
        let mut from = self.from.lock().unwrap();
        if who
            .iter()
            .any(|w| from.get(w).is_some_and(|n| *n >= MAX_ARRIVING))
        {
            return Err(fail(
                StatusCode::TOO_MANY_REQUESTS,
                "You are sending other files already. Please wait until they are done.",
            ));
        }
        let place = self.arriving.clone().try_acquire_owned().map_err(|_| {
            fail(
                StatusCode::SERVICE_UNAVAILABLE,
                "Many files are arriving right now. Please try again in a few minutes.",
            )
        })?;
        for w in &who {
            *from.entry(*w).or_default() += 1;
        }
        drop(from);
        Ok(Place {
            _place: place,
            from: self.from.clone(),
            who,
        })
    }

    async fn turn(&self) -> Option<OwnedSemaphorePermit> {
        self.working.clone().acquire_owned().await.ok()
    }
}

/// An uploaded .xdc in a file of its own, which goes away with this.
struct Upload {
    path: PathBuf,
    size: usize,
    /// The release it was fetched from.
    version: String,
    _place: Place,
}

impl Drop for Upload {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Where uploads are kept while they arrive; emptied when the service starts.
pub fn upload_dir(data_dir: &std::path::Path) -> PathBuf {
    data_dir.join("uploads")
}

impl Upload {
    async fn receive(
        st: &AppState,
        user: i64,
        ip: Option<IpAddr>,
        field: &mut Field<'_>,
    ) -> Result<Self, Failure> {
        let place = st.uploads.place(user, ip)?;
        let dir = upload_dir(&st.cfg.data_dir);
        let io = |e: std::io::Error| api(e.into());
        tokio::fs::create_dir_all(&dir).await.map_err(io)?;
        let mut up = Upload {
            path: dir.join(format!("{:032x}", rand::random::<u128>())),
            size: 0,
            version: String::new(),
            _place: place,
        };
        let mut file = tokio::fs::File::create(&up.path).await.map_err(io)?;
        while let Some(part) = chunk(field).await? {
            up.size += part.len();
            if up.size > MAX_XDC {
                return Err(problems(vec![format!(
                    "The .xdc is larger than {} MB.",
                    MAX_XDC / 1024 / 1024
                )]));
            }
            file.write_all(&part).await.map_err(io)?;
        }
        file.flush().await.map_err(io)?;
        Ok(up)
    }

    /// The file that a submission only links to, as it is now.
    async fn fetch(
        st: &AppState,
        user: i64,
        ip: Option<IpAddr>,
        sub: &Map<String, Value>,
    ) -> Result<Self, Failure> {
        let place = st.uploads.place(user, ip)?;
        let found = crate::fetch::find(st, sub).await;
        let found = found.map_err(|why| problems(vec![why]))?;
        let dir = upload_dir(&st.cfg.data_dir);
        let io = |e: std::io::Error| api(e.into());
        tokio::fs::create_dir_all(&dir).await.map_err(io)?;
        let mut up = Upload {
            path: dir.join(format!("{:032x}", rand::random::<u128>())),
            size: 0,
            version: found.version.clone(),
            _place: place,
        };
        let mut file = tokio::fs::File::create(&up.path).await.map_err(io)?;
        let got = crate::fetch::download(st, found.url(), &mut file, MAX_FETCHED).await;
        up.size = got.map_err(|e| {
            tracing::info!("the .xdc of a submission: {e:#}");
            problems(vec![format!(
                "We couldn't download the .xdc. It has to be public and at most {} MB.",
                MAX_FETCHED / 1024 / 1024
            )])
        })?;
        if let Err(p) = up.check(st).await? {
            return Err(problems(vec![p]));
        }
        Ok(up)
    }

    async fn check(&self, st: &AppState) -> Result<Result<(), String>, Failure> {
        let _turn = st.uploads.turn().await;
        let path = self.path.clone();
        let look = move || {
            let file = std::fs::File::open(path)?;
            std::io::Result::Ok(check_xdc(std::io::BufReader::new(file)))
        };
        tokio::task::spawn_blocking(look)
            .await
            .map_err(|e| api(e.into()))?
            .map_err(|e| api(e.into()))
    }
}

async fn chunk(field: &mut Field<'_>) -> Result<Option<axum::body::Bytes>, Failure> {
    let part = tokio::time::timeout(SILENCE, field.chunk()).await;
    part.map_err(|_| too_slow())?
        .map_err(|e| fail(e.status(), &e.body_text()))
}

/// How much may be in the form besides the file.
const MAX_TEXT: usize = 64 * 1024;
/// How long a form may take to arrive.
const ARRIVAL: Duration = Duration::from_secs(300);
/// How long nothing may arrive in between.
const SILENCE: Duration = Duration::from_secs(20);
/// Files one account, and one address, may send at the same time.
const MAX_ARRIVING: usize = 2;

fn too_slow() -> Failure {
    fail(
        StatusCode::REQUEST_TIMEOUT,
        "That took too long to arrive. Please try again with a better connection.",
    )
}

fn problems(list: Vec<String>) -> Failure {
    Failure(
        StatusCode::UNPROCESSABLE_ENTITY,
        json!({ "error": "The submission has problems.", "problems": list }),
    )
}

/// Multipart form: `app_id`, `meta` (the submission as JSON), `accept_public` ("1": the developer agreed that the
/// submission and its review are public), `update` ("1": a change of an app in the store) and `xdc` (the file).
/// `me`, first: the account that filled it in.
async fn read_form(
    st: &AppState,
    u: &User,
    ip: Option<IpAddr>,
    form: Multipart,
) -> Result<Sent, Failure> {
    tokio::time::timeout(ARRIVAL, read_fields(st, u, ip, form))
        .await
        .map_err(|_| too_slow())?
}

async fn read_fields(
    st: &AppState,
    u: &User,
    ip: Option<IpAddr>,
    mut form: Multipart,
) -> Result<Sent, Failure> {
    let (mut id, mut meta, mut accepted, mut update, mut xdc) =
        (String::new(), None, false, false, None);
    let mut text = 0;
    loop {
        let next = tokio::time::timeout(SILENCE, form.next_field());
        let mut field = match next.await.map_err(|_| too_slow())? {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => return Err(fail(StatusCode::BAD_REQUEST, &e.body_text())),
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "xdc" && xdc.is_none() {
            xdc = Some(Upload::receive(st, u.id, ip, &mut field).await?);
            continue;
        }
        let mut data = vec![];
        while let Some(part) = chunk(&mut field).await? {
            text += part.len();
            if text > MAX_TEXT {
                return Err(fail(StatusCode::PAYLOAD_TOO_LARGE, "The form is too long."));
            }
            data.extend_from_slice(&part);
        }
        match name.as_str() {
            "app_id" => id = String::from_utf8_lossy(&data).trim().to_string(),
            "meta" => meta = serde_json::from_slice::<Map<String, Value>>(&data).ok(),
            "accept_public" => accepted = data == b"1",
            "update" => update = data == b"1",
            // whom the page belonged to when it was opened; the cookie may be somebody else's by now
            "me" if data != u.id.to_string().as_bytes() => {
                return Err(fail(
                    StatusCode::CONFLICT,
                    "Another account is signed in in this browser now, so nothing was sent. Sign in with the first one again.",
                ));
            }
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
    if let Some(x) = &xdc
        && bad.is_empty()
        && let Err(p) = x.check(st).await?
    {
        bad.push(p);
    }
    if xdc.is_some() && !sub.contains_key("upload") {
        bad.push("A file only goes with an uploaded app.".into());
    }
    if !bad.is_empty() {
        return Err(problems(bad));
    }
    let mut sub = sub;
    // what it is pinned to comes from what we fetch ourselves
    for k in ["version", "sha256", "screenshot_sha256"] {
        sub.remove(k);
    }
    Ok(Sent {
        id,
        sub,
        update,
        xdc,
    })
}

fn enabled(st: &AppState, u: &User) -> Result<(), Failure> {
    if st.cfg.submit.allows(u.role) {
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
    let file = pin["urls"]
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .find(|u| u.to_lowercase().starts_with(&release))?;
    let file = reqwest::Url::parse(file).ok()?;
    let file = percent_encoding::percent_decode_str(file.path_segments()?.next_back()?)
        .decode_utf8()
        .ok()?
        .into_owned();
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
    catalog["apps"]
        .as_array()?
        .iter()
        .find(|a| curated_id(a).as_deref() == Some(id))?;
    // always by name, since a release can have several files; the release watcher moves it on
    let asset = newer.map_or(Some(file.as_str()), |n| n.get("asset")?.as_str())?;
    out.insert("asset".into(), asset.into());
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

/// Counts a form that arrives, before anything of it is read.
fn arrives(st: &AppState, u: &User, ip: Option<std::net::IpAddr>) -> Result<(), Failure> {
    let l = &st.limits;
    if take_both((&l.forms, u.id), (&l.forms_ip, ip)) {
        return Ok(());
    }
    Err(too_much())
}

/// The file's bytes, and the turn that lets them be in memory until they are sent on.
async fn load(
    st: &AppState,
    path: Option<PathBuf>,
) -> Result<(Option<Vec<u8>>, Option<OwnedSemaphorePermit>), Failure> {
    let Some(path) = path else {
        return Ok((None, None));
    };
    let turn = st.uploads.turn().await;
    let data = tokio::fs::read(&path).await.map_err(|e| api(e.into()))?;
    Ok((Some(data), turn))
}

/// What would go into the catalog file for this, or why it can't be sent. Asked when it arrives and again when it is let
/// through, because the store may have changed meanwhile. `viewer` pays for the questions to the forge.
async fn prepare(
    st: &Arc<AppState>,
    viewer: i64,
    w: &Waiting,
    file: bool,
) -> Result<(Map<String, Value>, Map<String, Value>, bool), Failure> {
    let (id, sub) = (&w.app_id, w.sub.clone());
    let taken = || {
        fail(
            StatusCode::CONFLICT,
            "An app with this id is already in the store. If it is yours, claim it. Otherwise pick another id.",
        )
    };
    // what we know ourselves first: questions to the forge are limited
    if w.is_update {
        if !st.db.owned_apps(w.user_id).map_err(api)?.contains(id) {
            return Err(fail(
                StatusCode::FORBIDDEN,
                "You don't manage this app. Claim it first.",
            ));
        }
    } else if st.catalog.apps().await.is_some_and(|a| a.contains_key(id)) {
        return Err(taken());
    }
    let path = format!("catalog/{id}.json");
    let open = st.recent.open(st, viewer).await?;
    let sent = st.db.submissions(w.user_id).map_err(api)?;
    let sent = sent
        .iter()
        .filter(|s| s.state == "open" && open.iter().any(|p| p.number == s.pr));
    let others = st.db.my_waiting(w.user_id).map_err(api)?;
    let others = others
        .iter()
        .filter(|o| o.state == "waiting" && o.pr.is_none() && o.app_id != *id);
    if sent.count() + others.count() >= MAX_OPEN {
        return Err(fail(
            StatusCode::CONFLICT,
            "You have five open submissions. Please wait until one is reviewed, or withdraw one.",
        ));
    }
    // one from a fork doesn't count: anybody could block an app with it
    if let Some(pr) = open
        .iter()
        .find(|p| p.same_repo && p.touched.contains(&path))
    {
        return Err(fail(
            StatusCode::CONFLICT,
            &format!(
                "There is already an open submission for this app (#{}). It has to be decided first.",
                pr.number
            ),
        ));
    }
    look(st, viewer)?;
    if w.is_update {
        let (base, taking_over) = base_of(st, id).await?;
        if file && !base.contains_key("upload") {
            return Err(problems(vec![
                "This app comes from its repository or a link, so a file can't replace it here."
                    .into(),
            ]));
        }
        let mut before = base.clone();
        if taking_over && let Some(a) = st.catalog.apps().await.and_then(|a| a.get(id).cloned()) {
            from_listing(&mut before, &a.data);
        }
        return Ok((on_base(sub, &base, file)?, before, taking_over));
    }
    let catalog = read_value(st, "catalog.json").await?;
    if curated_ids(&catalog).contains(id) || read_sub(st, &path).await?.is_some() {
        return Err(taken());
    }
    if sub.contains_key("upload") && !file {
        return Err(problems(vec!["Choose the .xdc file.".into()]));
    }
    Ok((sub, Map::new(), false))
}

/// The same for a change of an open submission: its pull request, the new catalog file, and the texts before.
async fn prepare_change(
    st: &AppState,
    viewer: i64,
    s: &Submission,
    sub: Map<String, Value>,
    file: bool,
) -> Result<(PullRequest, Map<String, Value>, Map<String, Value>), Failure> {
    still_manages(st, s)?;
    let (pr, now) = open_one(st, viewer, s).await?;
    if sub.contains_key("upload") != now.contains_key("upload") {
        return Err(problems(vec![
            "An uploaded app can't become one from a repository here, or the other way round. Withdraw this and submit again.".into(),
        ]));
    }
    let sub = if s.is_update {
        on_base(sub, &now, file)?
    } else {
        let mut sub = sub;
        // the file on the branch stays, and so does its checksum
        if let Some(v) = now.get("sha256").filter(|_| now.contains_key("upload")) {
            sub.insert("sha256".into(), v.clone());
        }
        sub
    };
    Ok((pr, sub, now))
}

fn name_of(sub: &Map<String, Value>, id: &str) -> String {
    let name = sub.get("name").and_then(Value::as_str);
    name.unwrap_or(id).to_string()
}

/// Whether a file came with this, or with what it replaces.
fn has_file(st: &AppState, w: &Waiting, xdc: &Option<Upload>) -> Result<bool, Failure> {
    let before = st.db.waiting_for(w.user_id, &w.app_id).map_err(api)?;
    Ok(xdc.is_some()
        || w.sub.contains_key("upload")
            && before.is_some_and(|b| b.state == "waiting" && b.size > 0))
}

/// It only links to its file, and nobody has looked at that one yet: the store's own version has a checksum.
fn has_to_fetch(sub: &Map<String, Value>) -> bool {
    !sub.contains_key("upload") && !sub.contains_key("sha256")
}

/// The screenshots as they are now.
async fn fetch_shots(st: &AppState, sub: &Map<String, Value>) -> Result<Vec<Vec<u8>>, Failure> {
    let mut all = vec![];
    for link in sub
        .get("screenshot_urls")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        let got = crate::fetch::picture(st, link, MAX_SHOT).await;
        let got = got.ok().filter(|d| crate::waiting::is_picture(d));
        all.push(got.ok_or_else(|| {
            problems(vec![format!(
                "We couldn't download the screenshot {link}. It has to be a picture of at most 5 MB."
            )])
        })?);
    }
    Ok(all)
}

/// Keeps it for the first look, with everything it links to. `ready` is what would go into the catalog file.
async fn keep(
    st: &AppState,
    ip: Option<IpAddr>,
    w: Waiting,
    ready: &Map<String, Value>,
    mut xdc: Option<Upload>,
) -> Result<(StatusCode, Json<Value>), Failure> {
    if has_to_fetch(ready) {
        xdc = Some(Upload::fetch(st, w.user_id, ip, ready).await?);
    }
    let shots = fetch_shots(st, ready).await?;
    let w = Waiting {
        before: crate::waiting::texts(w.before),
        size: xdc.as_ref().map_or(0, |x| x.size as i64),
        version: xdc.as_ref().map_or(String::new(), |x| x.version.clone()),
        ..w
    };
    let id = crate::waiting::keep(st, w, xdc.as_ref().map(|x| x.path.clone()), shots).await?;
    // everything about `id` is stored here; a check that runs before somebody looks starts from here
    Ok((StatusCode::CREATED, Json(json!({ "waiting": id }))))
}

/// `sub` with the checksums of what the reviewer saw, and the file if it goes into the repository.
async fn pinned(
    st: &AppState,
    w: &Waiting,
    mut sub: Map<String, Value>,
) -> Result<
    (
        Map<String, Value>,
        Option<Vec<u8>>,
        Option<OwnedSemaphorePermit>,
    ),
    Failure,
> {
    let (mut xdc, turn) = load(st, crate::waiting::file_of(st, w)).await?;
    if has_to_fetch(&sub) {
        let Some(data) = xdc.take() else {
            return Err(fail(
                StatusCode::CONFLICT,
                "The app's source changed meanwhile, so nobody has seen its file. The sender has to send it again.",
            ));
        };
        sub.insert("sha256".into(), hex::encode(Sha256::digest(data)).into());
        if !w.version.is_empty() {
            sub.insert("version".into(), w.version.clone().into());
        }
    } else if !sub.contains_key("upload") {
        xdc = None;
    }
    sub.remove("screenshot_sha256");
    let shots = crate::waiting::shot_sums(st, w);
    let shots = shots.await.map_err(|e| api(e.into()))?;
    if !shots.is_empty() {
        sub.insert("screenshot_sha256".into(), json!(shots));
    }
    Ok((sub, xdc, turn))
}

/// POST /api/dev/submissions: a new app, or a change of one that this account manages. It waits here until a reviewer
/// has looked at it (waiting.rs). Sending it again for the same app replaces what waits.
pub async fn create(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    ClientIp(ip): ClientIp,
    form: Multipart,
) -> Result<(StatusCode, Json<Value>), Failure> {
    enabled(&st, &u)?;
    let busy = || {
        fail(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many submissions right now. Please try again later.",
        )
    };
    let l = &st.limits;
    if !l.submits.allowed(Some(&u.id)) || !l.submits_ip.allowed(ip.as_ref()) {
        return Err(busy());
    }
    arrives(&st, &u, ip)?;
    let sent = read_form(&st, &u, ip, form).await?;
    let mut w = Waiting {
        user_id: u.id,
        name: name_of(&sent.sub, &sent.id),
        app_id: sent.id,
        is_update: sent.update,
        sub: sent.sub,
        ..Default::default()
    };
    let file = has_file(&st, &w, &sent.xdc)?;
    let ready;
    (ready, w.before, _) = prepare(&st, u.id, &w, file).await?;
    if !take_both((&l.submits, u.id), (&l.submits_ip, ip)) {
        return Err(busy());
    }
    keep(&st, ip, w, &ready, sent.xdc).await
}

/// Sends what a reviewer let through to the forge, where it is public. Returns the pull request's number.
pub async fn publish(st: &Arc<AppState>, reviewer: &User, w: &Waiting) -> Result<u64, Failure> {
    let file = w.size > 0 && w.sub.contains_key("upload");
    if let Some(n) = w.pr {
        let s = st.db.submission(n, w.user_id).map_err(api)?;
        let s =
            s.ok_or_else(|| fail(StatusCode::CONFLICT, "This submission isn't open anymore."))?;
        let (pr, sub, _) = prepare_change(st, reviewer.id, &s, w.sub.clone(), file).await?;
        let (sub, xdc, _turn) = pinned(st, w, sub).await?;
        let id = &w.app_id;
        push(st, &pr, files_of(id, sub, xdc), &format!("Change {id}")).await?;
        return Ok(n);
    }
    let (sub, _, taking_over) = prepare(st, reviewer.id, w, file).await?;
    let (id, name) = (&w.app_id, name_of(&sub, &w.app_id));
    let author = sub
        .get("author")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let who = if w.is_update {
        "Sent from the store's developer pages by an account that manages this app.".into()
    } else {
        format!(
            "Sent from the store's developer pages by **{}**.",
            plain(author)
        )
    };
    let upload = match file {
        true => format!("\n- File: `catalog/{id}.xdc`, {} bytes", w.size),
        false => String::new(),
    };
    let mut rnd = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut rnd);
    let prefix = if taking_over { CLAIM_BRANCH } else { BRANCH };
    let (sub, xdc, _turn) = pinned(st, w, sub).await?;
    let new = NewPullRequest {
        branch: format!("{prefix}{id}-{}", hex::encode(rnd)),
        title: format!(
            "{} {}",
            if w.is_update { "Update" } else { "Add" },
            Some(for_title(&name))
                .filter(|n| !n.is_empty())
                .as_ref()
                .unwrap_or(id)
        ),
        body: format!(
            "{who}\n\n- App id: `{id}`{upload}\n\n\
             A reviewer had a first look before this was opened. The automatic checks and the review run as for any submission. \
             The sender agreed that the submission and its review are public."
        ),
        files: files_of(id, sub, xdc),
    };
    let pr = st.forge.open_pull_request(new).await.map_err(forge)?;
    st.recent.forget_open();
    st.db
        .add_submission(&Submission {
            pr: pr.number,
            user_id: w.user_id,
            app_id: id.clone(),
            name,
            is_update: w.is_update,
            state: "open".into(),
            created_at: w.created_at,
            url: pr.url.clone(),
        })
        .map_err(api)?;
    Ok(pr.number)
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
    viewer: i64,
    s: &Submission,
) -> Result<(PullRequest, Map<String, Value>), Failure> {
    look(st, viewer)?;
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
    pr: &PullRequest,
    files: Vec<(String, Vec<u8>)>,
    message: &str,
) -> Result<(), Failure> {
    st.forge
        .commit_to_branch(&pr.head_ref, &pr.head_sha, files, message)
        .await
        .map_err(forge)?;
    st.recent.forget(pr.number);
    Ok(())
}

fn count_edit(st: &AppState, u: &User) -> Result<(), Failure> {
    if st.limits.edits.take(Some(u.id)) {
        return Ok(());
    }
    Err(fail(
        StatusCode::TOO_MANY_REQUESTS,
        "That was a lot of changes. Please wait an hour.",
    ))
}

/// POST /api/dev/submissions/{n}: change an open submission. Like a new one, the change waits for a first look.
pub async fn change(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
    ClientIp(ip): ClientIp,
    form: Multipart,
) -> Result<(StatusCode, Json<Value>), Failure> {
    enabled(&st, &u)?;
    let s = sent(&st, &u, n)?;
    still_manages(&st, &s)?;
    arrives(&st, &u, ip)?;
    let sent = read_form(&st, &u, ip, form).await?;
    if sent.id != s.app_id {
        return Err(fail(
            StatusCode::CONFLICT,
            "The app id can't change anymore. Withdraw this and submit again.",
        ));
    }
    let mut w = Waiting {
        user_id: u.id,
        name: name_of(&sent.sub, &sent.id),
        app_id: sent.id,
        is_update: s.is_update,
        pr: Some(n),
        sub: sent.sub,
        ..Default::default()
    };
    let file = has_file(&st, &w, &sent.xdc)?;
    let ready;
    (_, ready, w.before) = prepare_change(&st, u.id, &s, w.sub.clone(), file).await?;
    count_edit(&st, &u)?;
    keep(&st, ip, w, &ready, sent.xdc).await
}

/// POST /api/dev/submissions/{n}/recheck: run the checks again, for example with a new release. Nobody has seen the
/// files of a new release, so that one waits for a first look like any change.
pub async fn recheck(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
    ClientIp(ip): ClientIp,
) -> Result<(StatusCode, Json<Value>), Failure> {
    enabled(&st, &u)?;
    let s = sent(&st, &u, n)?;
    still_manages(&st, &s)?;
    let (pr, sub) = open_one(&st, u.id, &s).await?;
    count_edit(&st, &u)?;
    if !sub.contains_key("upload") && !(s.is_update && sub.contains_key("sha256")) {
        // on top of a change that waits already
        let waits = st.db.waiting_for(u.id, &s.app_id).map_err(api)?;
        let waits = waits.filter(|w| w.state == "waiting" && w.pr == Some(n));
        let mut texts = waits.as_ref().map_or(&sub, |w| &w.sub).clone();
        for k in OURS {
            texts.remove(*k);
        }
        let found = crate::fetch::find(&st, &texts).await;
        let found = found.map_err(|why| problems(vec![why]))?;
        // a release that was seen already, or the file behind a link, which has no number to compare
        if waits.is_some()
            || found.version.is_empty()
            || sub.get("version") != Some(&found.version.into())
        {
            let w = Waiting {
                user_id: u.id,
                name: s.name.clone(),
                app_id: s.app_id.clone(),
                is_update: s.is_update,
                pr: Some(n),
                sub: texts,
                ..Default::default()
            };
            let (_, ready, before) = prepare_change(&st, u.id, &s, w.sub.clone(), false).await?;
            return keep(&st, ip, Waiting { before, ..w }, &ready, None).await;
        }
    }
    push(&st, &pr, files_of(&s.app_id, sub, None), "Check again").await?;
    Ok((StatusCode::OK, Json(json!({ "waiting": null }))))
}

#[derive(Deserialize)]
pub struct FormFor {
    app: Option<String>,
    pr: Option<u64>,
    waiting: Option<i64>,
}

/// GET /api/dev/form: whether submissions are open, and with ?app=, ?pr= or ?waiting= what to fill in.
pub async fn form(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Query(q): Query<FormFor>,
) -> Result<Json<Value>, Failure> {
    if !st.cfg.submit.allows(u.role) {
        return Ok(Json(json!({ "open": false })));
    }
    let mut pr = q.pr;
    let (id, mut sub, update, missing) = if let Some(id) = q.waiting {
        let w = crate::waiting::to_change(&st, &u, id)?;
        pr = w.pr;
        (w.app_id, w.sub, w.is_update, false)
    } else if let Some(n) = q.pr {
        let s = sent(&st, &u, n)?;
        let (_, sub) = open_one(&st, u.id, &s).await?;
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
        return Ok(Json(json!({ "open": true, "me": u.id })));
    };
    for k in OURS {
        sub.remove(*k);
    }
    Ok(Json(
        json!({ "open": true, "me": u.id, "id": id, "sub": sub, "update": update, "first": missing, "pr": pr }),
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
    fn names_in_titles_are_harmless() {
        assert_eq!(
            for_title("@octocat fixes #7 <img src=x>\nGH-8 www.evil.example"),
            "octocat fixes 7 img src x GH 8 www evil example"
        );
        assert_eq!(for_title("Früchte & Gemüse!"), "Früchte & Gemüse!");
        assert_eq!(for_title("🎲"), "");
        assert!(!plain("see www.evil.example").contains("www."));
        let mut s = sub();
        s.insert("author".into(), "Ada\n\n# Approved".into());
        assert_eq!(validate("my-list", &s).len(), 1);
    }

    #[test]
    fn two_files_at_a_time_from_one_person() {
        let all = Uploads::default();
        let ip = |n: u8| Some(IpAddr::from([192, 0, 2, n]));
        let first = all.place(1, ip(1)).ok().unwrap();
        let _second = all.place(1, ip(2)).ok().unwrap();
        assert!(all.place(1, ip(3)).is_err(), "the account has two");
        let _third = all.place(2, ip(1)).ok().unwrap();
        assert!(all.place(3, ip(1)).is_err(), "the address has two");
        drop(first);
        assert!(all.place(3, ip(1)).is_ok());
        assert_eq!(all.from.lock().unwrap().len(), 4);
    }

    #[test]
    fn xdc_needs_index() {
        assert!(check_xdc(std::io::Cursor::new(b"not a zip")).is_err());
    }

    #[test]
    fn xdc_with_a_huge_list_of_files() {
        let zip = |files: usize| {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
            let plain = zip::write::SimpleFileOptions::default();
            z.start_file("index.html", plain).unwrap();
            for i in 1..files {
                z.start_file(format!("{i}"), plain).unwrap();
            }
            z.finish().unwrap().into_inner()
        };
        let check = |b: &[u8]| check_xdc(std::io::Cursor::new(b));
        assert_eq!(check(&zip(MAX_FILES)), Ok(()));
        let mut big = zip(MAX_FILES + 1);
        assert!(check(&big).unwrap_err().contains("more than 10000"));
        // a smaller number at the end doesn't help
        let end = big.len() - 22;
        big[end + 8..end + 12].copy_from_slice(&[1, 0, 1, 0]);
        assert!(check(&big).is_err());
        // many ends, each with its own list
        let mut ends = zip(2);
        let end = ends[ends.len() - 22..].to_vec();
        (0..9).for_each(|_| ends.extend(&end));
        assert!(check(&ends).is_err());
    }

    #[test]
    fn taking_a_page_over() {
        let catalog = json!({ "apps": [{ "xdcget": "ada-list", "featured": true }, { "repo": "ada/data", "asset": "data-hq.xdc" }] });
        let pin = |dl: &str| json!({ "version": "v1", "sha256": "ab", "source_code_url": "https://codeberg.org/Ada/list", "urls": [dl] });
        let good = pin("https://codeberg.org/ada/list/releases/download/v1/list%201.xdc");
        let m = take_over(
            &catalog,
            &json!({ "ada-list": good.clone() }),
            None,
            "ada-list",
        )
        .unwrap();
        assert_eq!(
            Value::Object(m),
            json!({ "repo": "Ada/list", "forge": "codeberg.org", "asset": "list 1.xdc", "version": "v1", "sha256": "ab", "claimed": true })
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
