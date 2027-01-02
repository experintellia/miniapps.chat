//! The developer pages (/developer): the apps somebody submitted or claimed, with their versions, numbers and
//! reviews, and sending apps and changes of store pages.
//!
//! They are for every signed-in account and only ever show what belongs to it. Who manages which app is in
//! `app_owners`: a claim (claims.rs), or an approved submission. Everything sent here becomes a pull request
//! (submit.rs) that CI checks and a reviewer approves, also from people who manage the app already.

use crate::AppState;
use crate::auth::SignedIn;
use crate::catalog::{App, Apps};
use crate::db::{Submission, User};
use crate::forge::PullRequest;
use crate::limits::ClientIp;
use crate::{bundles, polished};
use axum::Json;
use axum::extract::{FromRequestParts, Path, State};
use axum::http::{StatusCode, header, request::Parts};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// An error as the pages show it.
pub struct Failure(pub StatusCode, pub Value);

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

pub fn fail(code: StatusCode, msg: &str) -> Failure {
    Failure(code, json!({ "error": msg }))
}

/// Our own trouble: logged, and not explained to the visitor.
pub fn api(e: anyhow::Error) -> Failure {
    tracing::error!("developer pages: {e:#}");
    fail(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Something went wrong here. Please try again later.",
    )
}

/// The forge didn't do what we asked.
pub fn forge(e: anyhow::Error) -> Failure {
    tracing::error!("developer pages, forge: {e:#}");
    fail(
        StatusCode::BAD_GATEWAY,
        "The server with the store's submissions didn't answer. Please try again later.",
    )
}

/// Somebody signed in on this service's own pages. A store token doesn't count: one that leaked out of a browser
/// can rate and review, but not see an app's numbers or change its page.
pub struct Developer(pub User);

impl FromRequestParts<Arc<AppState>> for Developer {
    type Rejection = Response;
    async fn from_request_parts(p: &mut Parts, st: &Arc<AppState>) -> Result<Self, Response> {
        // anything else in that header, such as a proxy's password, is not ours
        let token = p.headers.get_all(header::AUTHORIZATION).iter();
        if token.into_iter().any(|v| {
            v.as_bytes()
                .get(..6)
                .is_some_and(|b| b.eq_ignore_ascii_case(b"bearer"))
        }) {
            return Err(fail(StatusCode::UNAUTHORIZED, "sign in first").into_response());
        }
        let Ok(ClientIp(ip)) = ClientIp::from_request_parts(p, st).await;
        if !st.limits.developer_ip.take(ip) {
            return Err(too_much().into_response());
        }
        let SignedIn(u) = SignedIn::from_request_parts(p, st).await?;
        Ok(Developer(u))
    }
}

/// The store's apps, or an answer that says they aren't known right now.
pub async fn listed(st: &AppState) -> Result<Apps, Failure> {
    st.catalog.apps().await.ok_or_else(|| {
        fail(
            StatusCode::SERVICE_UNAVAILABLE,
            "The store's app list can't be read right now. Please try again in a minute.",
        )
    })
}

/// The address of an app's icon on the store.
pub fn icon(st: &AppState, app: &App) -> Option<String> {
    crate::reviews::store_url(st.cfg.store_origins.first()?, app.icon.as_deref()?)
}

/// Counts one look at the forge for this account. Its hourly quota is for everyone, reviewers too.
pub fn look(st: &AppState, user: i64) -> Result<(), Failure> {
    if st.limits.looks.take(Some(user)) {
        return Ok(());
    }
    Err(too_much())
}

pub fn too_much() -> Failure {
    fail(
        StatusCode::TOO_MANY_REQUESTS,
        "That was a lot at once. Please wait a while and try again.",
    )
}

/// A pull request and the folder with its review results, if there are any yet.
type Seen = (PullRequest, Option<PathBuf>);

/// How long a page waits for the forge. It says so then, and the answer is there for the next look.
const PATIENCE: Duration = Duration::from_secs(5);
/// After the forge was too slow or failed, pages don't ask it again for this long.
const PAUSE: Duration = Duration::from_secs(15);

/// What the forge said a moment ago, so looking at a page again doesn't ask it again: pull requests for ten
/// seconds, the list of open ones for a minute. A webhook or a change from here makes it forget.
#[derive(Default)]
pub struct Recent {
    seen: Mutex<HashMap<u64, (Instant, Seen)>>,
    open: Mutex<OpenList>,
    /// When the forge last didn't answer.
    trouble: Mutex<Option<Instant>>,
    /// Pull requests whose review results are being fetched, and since when.
    fetching: Mutex<HashMap<u64, Instant>>,
}

/// Takes a pull request off the list when its results are there, or the fetching broke off.
struct Fetching(Arc<AppState>, u64);

impl Drop for Fetching {
    fn drop(&mut self) {
        self.0.recent.fetching.lock().unwrap().remove(&self.1);
    }
}

type Answer = Option<Result<Vec<PullRequest>, ()>>;

#[derive(Default)]
struct OpenList {
    known: Option<(Instant, Vec<PullRequest>)>,
    /// The question that is on its way; everyone who wants to know waits for the same answer.
    asking: Option<tokio::sync::watch::Receiver<Answer>>,
    /// Goes up when something changed, so an answer from before isn't kept.
    changes: u64,
}

impl Recent {
    fn paused(&self) -> bool {
        let t = *self.trouble.lock().unwrap();
        t.is_some_and(|t| t.elapsed() < PAUSE)
    }

    fn failed(&self) {
        *self.trouble.lock().unwrap() = Some(Instant::now());
    }

    async fn get(&self, st: &Arc<AppState>, viewer: i64, n: u64) -> anyhow::Result<Seen> {
        let fresh = |t: &Instant| t.elapsed() < Duration::from_secs(10);
        if let Some((t, seen)) = self.seen.lock().unwrap().get(&n)
            && fresh(t)
        {
            return Ok(seen.clone());
        }
        if self.paused() {
            anyhow::bail!("the forge didn't answer a moment ago");
        }
        let since = self.fetching.lock().unwrap().get(&n).copied();
        if since.is_some_and(|t| t.elapsed() > PATIENCE) {
            anyhow::bail!("its review results are still on their way");
        }
        if look(st, viewer).is_err() {
            anyhow::bail!("account {viewer} asked too often");
        }
        // on its own, so that it isn't lost when the page doesn't wait for it
        let app = st.clone();
        let (tell, mut answered) = tokio::sync::watch::channel(false);
        let asked = tokio::spawn(async move {
            let pr = app.forge.pull_request(n).await?;
            tell.send_replace(true);
            let mut dir = None;
            if pr.state == "open" {
                let _on_its_way = {
                    let mut all = app.recent.fetching.lock().unwrap();
                    // the first one stays responsible for the entry
                    (!all.contains_key(&n)).then(|| {
                        all.insert(n, Instant::now());
                        Fetching(app.clone(), n)
                    })
                };
                dir = bundles::ensure(app.forge.as_ref(), &app.cfg.data_dir, &pr, true)
                    .await
                    .unwrap_or_else(|e| {
                        tracing::warn!("review results of #{n}: {e:#}");
                        None
                    });
            } else {
                bundles::drop_old(&app.cfg.data_dir, move |x| x == n).await;
            }
            let mut all = app.recent.seen.lock().unwrap();
            all.retain(|_, (t, _)| fresh(t));
            all.insert(n, (Instant::now(), (pr.clone(), dir.clone())));
            anyhow::Ok((pr, dir))
        });
        match tokio::time::timeout(PATIENCE, asked).await {
            Ok(done) => done?,
            // it does answer, only these results are big: no reason to stop asking about the others
            Err(_) if *answered.borrow_and_update() => {
                anyhow::bail!("its review results take a while")
            }
            Err(_) => {
                self.failed();
                anyhow::bail!("the forge is slow")
            }
        }
    }

    /// The open submissions. One question to the forge at a time.
    pub async fn open(&self, st: &Arc<AppState>, viewer: i64) -> Result<Vec<PullRequest>, Failure> {
        let slow = || forge(anyhow::anyhow!("no list of open pull requests"));
        let mut answer = {
            let mut open = self.open.lock().unwrap();
            if let Some((t, all)) = &open.known
                && t.elapsed() < Duration::from_secs(60)
            {
                return Ok(all.clone());
            }
            match &open.asking {
                Some(a) => a.clone(),
                None => {
                    if self.paused() {
                        return Err(slow());
                    }
                    look(st, viewer)?;
                    let (tell, answer) = tokio::sync::watch::channel(None);
                    open.asking = Some(answer.clone());
                    tokio::spawn(ask_open(st.clone(), open.changes, tell));
                    answer
                }
            }
        };
        let got = tokio::time::timeout(PATIENCE, answer.wait_for(Option::is_some)).await;
        match got {
            Ok(Ok(a)) => a.clone().and_then(Result::ok).ok_or_else(slow),
            _ => Err(slow()),
        }
    }

    pub fn forget(&self, n: u64) {
        self.seen.lock().unwrap().remove(&n);
    }

    /// Something was opened, closed or merged.
    pub fn forget_open(&self) {
        let mut open = self.open.lock().unwrap();
        open.known = None;
        open.asking = None;
        open.changes += 1;
    }
}

async fn ask_open(st: Arc<AppState>, changes: u64, tell: tokio::sync::watch::Sender<Answer>) {
    let all = tokio::time::timeout(Duration::from_secs(60), st.forge.open_submissions()).await;
    let all = all.map_err(anyhow::Error::from).and_then(|a| a);
    {
        let mut open = st.recent.open.lock().unwrap();
        if open.changes == changes {
            open.asking = None;
            open.known = all.as_ref().ok().map(|a| (Instant::now(), a.clone()));
        }
    }
    match all {
        Ok(all) => {
            tell.send_replace(Some(Ok(all.clone())));
            // what isn't open anymore doesn't need its review results (a full list may have left some out)
            if all.len() < 50 {
                let newest = all.iter().map(|p| p.number).max().unwrap_or(0);
                let open: std::collections::HashSet<u64> = all.iter().map(|p| p.number).collect();
                let over = move |n| n < newest && !open.contains(&n);
                bundles::drop_old(&st.cfg.data_dir, over).await;
            }
        }
        Err(e) => {
            tracing::warn!("list of open pull requests: {e:#}");
            st.recent.failed();
            tell.send_replace(Some(Err(())));
        }
    }
}

/// Where a submission is. `status` is one of:
/// - checking: the automatic checks haven't finished for this state of it
/// - failed: they found something that must be fixed
/// - changes: a reviewer asked for something, and nothing was sent since
/// - waiting: for a reviewer
/// - approved: the store shows it with its next build
/// - listed: it is in the store
/// - closed: turned down
/// - withdrawn
async fn progress(
    st: &Arc<AppState>,
    viewer: i64,
    n: u64,
    app: &str,
    known: &str,
) -> anyhow::Result<Value> {
    if known != "open" {
        return Ok(json!({ "status": known }));
    }
    let (pr, dir) = st.recent.get(st, viewer, n).await?;
    let mut out = json!({ "url": pr.url });
    if pr.state != "open" {
        out["status"] = pr.state.clone().into();
        return Ok(out);
    }
    let report = dir.filter(|_| bundles::valid_app_id(app)).and_then(|d| {
        let raw = std::fs::read(d.join(app).join("report.json")).ok()?;
        serde_json::from_slice::<Value>(&raw).ok()
    });
    if let Some(r) = &report {
        let texts = |level: &str| -> Vec<&str> {
            r["findings"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|f| f["level"] == level)
                .filter_map(|f| f["text"].as_str())
                .collect()
        };
        out["version"] = r["version"].clone();
        out["ok"] = (r["ok"] == true).into();
        out["errors"] = json!(texts("error"));
        out["hints"] = json!(texts("warn"));
    }
    let asked = st
        .db
        .decisions(n)?
        .into_iter()
        .rfind(|d| d.app_id == app && d.decision == "request_changes");
    if let Some(d) = &asked {
        out["asked"] = json!({ "note": d.note, "at": d.at, "answered": d.head_sha != pr.head_sha });
    }
    let waiting_for_dev = asked.is_some_and(|d| d.head_sha == pr.head_sha);
    out["status"] = match &report {
        _ if waiting_for_dev => "changes",
        None => "checking",
        Some(r) if r["ok"] == true => "waiting",
        Some(_) => "failed",
    }
    .into();
    Ok(out)
}

/// One submission with where it is now. Notes when it was merged or closed meanwhile.
async fn submission(st: &Arc<AppState>, s: &Submission, apps: &Apps) -> Result<Value, Failure> {
    let mut out = json!(s);
    let mut state = s.state.clone();
    match progress(st, s.user_id, s.pr, &s.app_id, &state).await {
        Ok(p) => {
            let now = p["status"].as_str().unwrap_or_default();
            if state == "open" && (now == "merged" || now == "closed") {
                st.db.settle_submission(s.pr, now).map_err(api)?;
                state = now.into();
            }
            if let (Some(o), Value::Object(p)) = (out.as_object_mut(), p) {
                o.extend(p);
            }
        }
        Err(e) => {
            tracing::warn!("submission #{}: {e:#}", s.pr);
            out["status"] = "unknown".into();
        }
    }
    let app = apps.get(&s.app_id);
    if state == "merged" {
        out["status"] = if app.is_some() { "listed" } else { "approved" }.into();
    }
    out["icon"] = json!(app.and_then(|a| icon(st, a)));
    out["forge"] = st.forge.name().into();
    Ok(out)
}

/// GET /api/dev/apps: the start page.
pub async fn overview(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
) -> Result<Json<Value>, Failure> {
    let apps = listed(&st).await?;
    let mut subs = vec![];
    for (i, s) in st.db.submissions(u.id).map_err(api)?.iter().enumerate() {
        // what is over stays in the list for a while, but doesn't push the rest away
        if s.state == "open" || i < 10 {
            subs.push(submission(&st, s, &apps).await?);
        }
    }
    let ratings: HashMap<_, _> = st.db.summaries().map_err(api)?.into_iter().collect();
    let day = crate::downloads::today();
    let mut mine = vec![];
    // after the submissions: one that was just merged adds an app
    for id in st.db.owned_apps(u.id).map_err(api)? {
        let Some(a) = apps.get(&id) else {
            mine.push(json!({ "id": id, "name": id, "gone": true }));
            continue;
        };
        let (days, total) = st.db.app_downloads(&id, day - 30).map_err(api)?;
        mine.push(json!({
            "id": id, "name": a.name, "icon": icon(&st, a), "version": a.data["version"],
            "rating": ratings.get(&id),
            "downloads": { "month": days.iter().map(|d| d.1).sum::<i64>(), "total": total },
        }));
    }
    mine.sort_by_cached_key(|a| a["name"].as_str().unwrap_or_default().to_lowercase());
    let requests: Vec<Value> = st
        .db
        .my_claim_requests(u.id)
        .map_err(api)?
        .into_iter()
        .map(|(id, state)| {
            let a = apps.get(&id);
            json!({ "id": id, "name": a.map_or(&id, |a| &a.name), "icon": a.and_then(|a| icon(&st, a)), "state": state,
                "provable": a.is_some_and(|a| crate::claims::Source::of(a).is_some()) })
        })
        .collect();
    Ok(Json(json!({
        "name": u.name, "apps": mine, "submissions": subs, "requests": requests,
        "first_look": st.db.my_waiting(u.id).map_err(api)?,
        "open": st.cfg.submit.allows(u.role), "counting": st.cfg.apps_source.is_some(),
        "store": st.cfg.store_origins.first(),
    })))
}

/// An app this account manages, and why it does.
fn own<'a>(
    st: &AppState,
    u: &User,
    apps: &'a Apps,
    id: &str,
) -> Result<(&'a App, String), Failure> {
    let gone = || {
        fail(
            StatusCode::NOT_FOUND,
            "You don't manage an app with this id.",
        )
    };
    let owned = st.db.owned(u.id).map_err(api)?;
    let (_, proof) = owned.into_iter().find(|(a, _)| a == id).ok_or_else(gone)?;
    Ok((apps.get(id).ok_or_else(gone)?, proof))
}

/// What the public review results say is missing for the Polished badge: title and remark for each rule.
fn missing(review: &Value, polished: &Value) -> Value {
    let badge = polished.is_object();
    if !badge && review.is_null() {
        return Value::Null;
    }
    let list = |k: &str| -> Vec<Value> {
        review[k]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(rule, text)| {
                json!({ "title": polished::title(rule).unwrap_or(rule), "text": text, "details": review["details"][rule] })
            })
            .collect()
    };
    json!({
        "badge": badge, "version": review["version"], "summary": review["summary"],
        "big": list("big"), "small": list("small"), "ideas": review["ideas"],
    })
}

/// GET /api/dev/apps/{id}
pub async fn app(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(id): Path<String>,
) -> Result<Json<Value>, Failure> {
    let apps = listed(&st).await?;
    let (a, proof) = own(&st, &u, &apps, &id)?;
    let file = format!("catalog/{id}.json");
    // everything open about this app, also the updates the store found by itself; null: not known right now.
    // Anybody can open a pull request from a fork, so those come last, and only a few.
    let waiting = match st.recent.open(&st, u.id).await {
        Ok(all) => {
            let mut ours: Vec<_> = all
                .iter()
                .filter(|p| p.catalog_files.contains(&file))
                .collect();
            ours.sort_by_key(|p| !p.same_repo);
            let mut waiting = vec![];
            for pr in ours.into_iter().take(5) {
                let mut p = match progress(&st, u.id, pr.number, &id, "open").await {
                    Ok(p) => p,
                    Err(e) => {
                        tracing::warn!("submission #{}: {e:#}", pr.number);
                        json!({ "status": "unknown" })
                    }
                };
                let mine = st.db.submission(pr.number, u.id).map_err(api)?.is_some();
                p["pr"] = pr.number.into();
                p["mine"] = mine.into();
                // what a reviewer wrote is for whoever sent it
                if !mine && let Some(p) = p.as_object_mut() {
                    p.remove("asked");
                }
                waiting.push(p);
            }
            json!(waiting)
        }
        Err(_) => Value::Null,
    };
    let day = crate::downloads::today();
    let (days, total) = st.db.app_downloads(&id, day - 30).map_err(api)?;
    let mut per_day = vec![0; 30];
    for (d, n) in days {
        if let Some(slot) = per_day.get_mut((d - (day - 29)).max(0) as usize) {
            *slot += n;
        }
    }
    let reviews = st
        .db
        .public_reviews()
        .map_err(api)?
        .into_iter()
        .find(|(app, _)| *app == id)
        .map(|(_, r)| r)
        .unwrap_or_default();
    let review = st.catalog.review(&id).await;
    Ok(Json(json!({
        "id": id, "name": a.name, "icon": icon(&st, a), "forge": st.forge.name(),
        "version": a.data["version"], "released_at": a.data["released_at"],
        "source": a.data["source_code_url"],
        // nobody has shown yet that the source is theirs, and they could
        "unproven": proof == "submission" && crate::claims::Source::of(a).is_some(),
        "store": st.cfg.store_origins.first().map(|o| format!("{o}/#app/{id}")),
        "waiting": waiting, "first_look": waits(&st, u.id, &id)?,
        "downloads": { "first_day": day - 29, "days": per_day, "total": total },
        "counting": st.cfg.apps_source.is_some(),
        "rating": st.db.summaries().map_err(api)?.into_iter().find(|(a, _)| *a == id).map(|(_, s)| s),
        "reviews": reviews,
        "polished": missing(&review, &a.data["polished"]),
        "open": st.cfg.submit.allows(u.role),
    })))
}

/// DELETE /api/dev/apps/{id}: stop managing an app. It stays in the store.
pub async fn give_up(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(id): Path<String>,
) -> Result<StatusCode, Failure> {
    if !st.db.remove_owner(u.id, &id).map_err(api)? {
        return Err(fail(
            StatusCode::NOT_FOUND,
            "You don't manage an app with this id.",
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The submission with this number, if this account sent it.
pub fn sent(st: &AppState, u: &User, n: u64) -> Result<Submission, Failure> {
    st.db.submission(n, u.id).map_err(api)?.ok_or_else(|| {
        fail(
            StatusCode::NOT_FOUND,
            "You didn't send a submission with this number.",
        )
    })
}

/// GET /api/dev/submissions/{n}
pub async fn one(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
) -> Result<Json<Value>, Failure> {
    let apps = listed(&st).await?;
    let s = sent(&st, &u, n)?;
    let mut out = submission(&st, &s, &apps).await?;
    out["first_look"] = json!(first_look(&st, &s)?);
    if s.state == "open"
        && let Ok((pr, _)) = st.recent.get(&st, u.id, n).await
        && look(&st, u.id).is_ok()
        && let Ok(Some(f)) = st
            .forge
            .read_branch_file(&pr.head_ref, &format!("catalog/{}.json", s.app_id))
            .await
    {
        let f: Map<String, Value> = serde_json::from_slice(&f).unwrap_or_default();
        out["upload"] = f.contains_key("upload").into();
    }
    Ok(Json(out))
}

/// What this account sent for an app and waits for a first look.
fn waits(st: &AppState, user: i64, app: &str) -> Result<Option<crate::db::Waiting>, Failure> {
    let w = st.db.waiting_for(user, app).map_err(api)?;
    Ok(w.filter(|w| w.state == "waiting"))
}

/// A change of this submission that waits for a first look.
fn first_look(st: &AppState, s: &Submission) -> Result<Option<crate::db::Waiting>, Failure> {
    Ok(waits(st, s.user_id, &s.app_id)?.filter(|w| w.pr == Some(s.pr)))
}

/// DELETE /api/dev/submissions/{n}: take it back. The pull request is closed; it stays public.
pub async fn withdraw(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Path(n): Path<u64>,
) -> Result<StatusCode, Failure> {
    let s = sent(&st, &u, n)?;
    look(&st, u.id)?;
    let pr = st.forge.pull_request(n).await.map_err(forge)?;
    st.recent.forget(n);
    if s.state != "open" || pr.state != "open" {
        return Err(fail(
            StatusCode::CONFLICT,
            "This submission isn't open anymore.",
        ));
    }
    st.forge.close_pull_request(n).await.map_err(forge)?;
    st.db.settle_submission(n, "withdrawn").map_err(api)?;
    let _turn = st.deciding.lock().await;
    if let Some(w) = first_look(&st, &s)? {
        crate::waiting::forget(&st, &w)?;
    }
    st.recent.forget_open();
    bundles::drop_old(&st.cfg.data_dir, move |x| x == n).await;
    if pr.same_repo
        && pr.head_ref.starts_with(crate::submit::BRANCH)
        && let Err(e) = st.forge.delete_branch(&pr.head_ref).await
    {
        tracing::warn!("deleting {}: {e:#}", pr.head_ref);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_missing() {
        assert_eq!(missing(&Value::Null, &Value::Null), Value::Null);
        assert_eq!(
            missing(&Value::Null, &json!({ "version": "v1" }))["badge"],
            true
        );
        let m = missing(
            &json!({ "version": "v1", "summary": "Close.", "big": { "dark": "The list stays white." }, "small": { "made-up": "x" } }),
            &Value::Null,
        );
        assert_eq!(
            m["big"][0],
            json!({ "title": "Dark mode", "text": "The list stays white.", "details": null })
        );
        assert_eq!(m["small"][0]["title"], "made-up");
    }
}
