//! Claiming an app that is already in the store, for developers, and the list of claims for reviewers.
//!
//! An account gets a random code. Whoever can put it into the description of the account (on GitHub or a Forgejo server) the
//! app's source belongs to, or into a file of its repository, manages the app from then on: the developer pages
//! show its numbers, and it can send changes of its store page (which are reviewed like any other). The code is
//! not a secret, since it only works for the account it was made for.
//!
//! The name of a deleted or renamed account or repository can be taken by somebody else, also by one that is old
//! itself. So for every app that is given away, the release that the store lists must still be there and hold the
//! very file the store has, uploaded back then: the host sets that date, and nobody can change it. A repository that was renamed or given away still answers under its old address, so the
//! account only counts for repositories that are its own today. When something can't be confirmed, or a reviewer
//! took the app away from this account before, a reviewer decides.

use crate::AppState;
use crate::auth::Reviewer;
use crate::catalog::App;
use crate::developer::{Developer, Failure, api, fail};
use crate::limits::{ClientIp, take_both};
use crate::login::net::{Instance, client_for};
use anyhow::{Result, bail};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use futures_util::{StreamExt, stream};
use rand::Rng;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

/// How long a code works.
const CODE_LIFE: i64 = 7 * 86_400;
/// The file for claiming one app, at the top of its repository's default branch.
pub const FILE: &str = "xdc-claim.txt";
/// What that file has to say besides the code, so nobody merges it without knowing what it does.
/// It names the store, so a code for one store isn't taken for another's.
fn sentence(store: &str) -> String {
    format!("The {store} account that was given this code may manage this app's page in the store.")
}

/// Where an app's source is, if the store can check who it belongs to.
#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub host: Host,
    pub owner: String,
    pub repo: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Host {
    GitHub,
    /// One of the Forgejo servers on the store's list, by host name.
    Forgejo(String),
}

impl Host {
    pub fn domain(&self) -> &str {
        match self {
            Host::GitHub => "github.com",
            Host::Forgejo(server) => server,
        }
    }
    pub fn name(&self) -> &str {
        match self {
            Host::GitHub => "GitHub",
            Host::Forgejo(server) if server == "codeberg.org" => "Codeberg",
            Host::Forgejo(server) => server,
        }
    }
}

impl Source {
    /// From a link to a repository. Only GitHub and the store's Forgejo servers are ever asked.
    pub fn parse(url: &str, forgejo: &[String]) -> Option<Self> {
        let u = reqwest::Url::parse(url).ok()?;
        if u.scheme() != "https" || u.port().is_some() {
            return None;
        }
        let host = match u.host_str()? {
            "github.com" => Host::GitHub,
            h if forgejo.iter().any(|f| f == h) => Host::Forgejo(h.into()),
            _ => return None,
        };
        let mut parts = u.path_segments()?.filter(|s| !s.is_empty());
        let (owner, repo) = (parts.next()?, parts.next()?);
        let repo = repo.strip_suffix(".git").unwrap_or(repo);
        let ok = |s: &str| {
            !s.is_empty()
                && !s.starts_with('.')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        };
        (ok(owner) && ok(repo)).then(|| Source {
            host,
            owner: owner.into(),
            repo: repo.into(),
        })
    }

    pub fn of(app: &App) -> Option<Self> {
        app.source.clone()
    }

    pub fn same_account(&self, other: &Self) -> bool {
        self.host == other.host && self.owner.eq_ignore_ascii_case(&other.owner)
    }

    pub fn same_repo(&self, other: &Self) -> bool {
        self.same_account(other) && self.repo.eq_ignore_ascii_case(&other.repo)
    }

    pub fn url(&self) -> String {
        format!(
            "https://{}/{}/{}",
            self.host.domain(),
            self.owner,
            self.repo
        )
    }

    pub fn account(&self) -> String {
        format!("{}/{}", self.host.domain(), self.owner)
    }
}

/// `xdc-claim-` and 12 letters and digits that can't be mistaken for each other.
fn new_code() -> String {
    const CHARS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut rng = rand::thread_rng();
    let tail: String = (0..12)
        .map(|_| CHARS[rng.gen_range(0..CHARS.len())] as char)
        .collect();
    format!("xdc-claim-{tail}")
}

fn file_text(store: &str, code: &str) -> String {
    format!("{}\n{code}\n", sentence(store))
}

/// The code as a word of its own, not as the start of a longer one.
fn has_code(text: &str, code: &str) -> bool {
    text.split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .any(|w| w.eq_ignore_ascii_case(code))
}

/// The file allows the claim: our sentence (however its lines are broken) and the code.
fn file_allows(text: &str, store: &str, code: &str) -> bool {
    let words: Vec<&str> = text.split_whitespace().collect();
    words.join(" ").contains(&sentence(store)) && has_code(text, code)
}

/// The day of an ISO date, in days since 1970.
fn day(date: &str) -> Option<i64> {
    let n = |r: std::ops::Range<usize>| date.get(r)?.parse::<i64>().ok();
    let (y, m, d) = (n(0..4)?, n(5..7)?, n(8..10)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // days from civil, Howard Hinnant
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
}

/// `first` is not later than `then`, give or take the time zones.
fn not_after(first: &Value, then: &Value) -> bool {
    match (first.as_str().and_then(day), then.as_str().and_then(day)) {
        (Some(a), Some(b)) => a <= b + 1,
        _ => false,
    }
}

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("xdcstore")
        // a renamed repository answers with a redirect to its number; never leave the host
        .redirect(reqwest::redirect::Policy::custom(|a| {
            let same = a.previous().first().map(|u| u.origin()) == Some(a.url().origin());
            if same && a.previous().len() < 4 {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .build()
        .unwrap_or_default()
});

/// A repository, as GitHub and Forgejo describe it.
#[derive(Deserialize)]
struct Repo {
    full_name: String,
    created_at: Value,
}

impl Repo {
    /// It is at this address itself, not moved elsewhere.
    fn is(&self, s: &Source) -> bool {
        self.full_name
            .eq_ignore_ascii_case(&format!("{}/{}", s.owner, s.repo))
    }

    /// It was there when the listed version came out. The dates of releases can be made up, this one can't.
    fn older_than(&self, app: &App) -> bool {
        not_after(&self.created_at, &app.data["released_at"])
    }
}

/// The public API of GitHub or a Forgejo server.
struct Api<'a> {
    st: &'a AppState,
    host: Host,
    http: reqwest::Client,
    base: String,
}

impl<'a> Api<'a> {
    async fn new(st: &'a AppState, host: Host) -> Result<Self> {
        let (http, base) = match (&st.cfg.claim_api, &host) {
            (Some(mock), h) => (HTTP.clone(), format!("{mock}/{}", h.domain())),
            (None, Host::GitHub) => (HTTP.clone(), "https://api.github.com".into()),
            (None, Host::Forgejo(s)) if s == "codeberg.org" => {
                (HTTP.clone(), "https://codeberg.org/api/v1".into())
            }
            // smaller servers, and their names can come to point anywhere: only at a public address, and without
            // redirects. A repository that moved there needs a reviewer.
            (None, Host::Forgejo(s)) => {
                let server = Instance::parse(s, false)?;
                let (http, base) = client_for(&server, false).await?;
                (http, format!("{base}/api/v1"))
            }
        };
        Ok(Api {
            st,
            host,
            http,
            base,
        })
    }

    async fn get(&self, path: &[&str], raw: bool) -> Result<Option<Vec<u8>>> {
        self.get_up_to(256 * 1024, path, None, raw).await
    }

    /// The answer's body (at most `max` bytes), or None for 404.
    async fn get_up_to(
        &self,
        max: usize,
        path: &[&str],
        query: Option<&str>,
        raw: bool,
    ) -> Result<Option<Vec<u8>>> {
        let mut url = reqwest::Url::parse(&self.base)?;
        url.set_query(query);
        url.path_segments_mut()
            .map_err(|()| anyhow::anyhow!("bad address"))?
            .extend(path);
        let token = match self.host {
            Host::GitHub if self.st.cfg.claim_api.is_none() => self.st.forge.read_token().await,
            _ => None,
        };
        let ask = |token: Option<String>| {
            let accept = if raw {
                "application/vnd.github.raw"
            } else {
                "application/json"
            };
            let req = self.http.get(url.clone()).header("accept", accept);
            match token {
                Some(t) => req.bearer_auth(t),
                None => req,
            }
        };
        let with_token = token.is_some();
        // errors name the address, and that the account: it must not get into the log
        let quiet = reqwest::Error::without_url;
        let mut res = ask(token).send().await.map_err(quiet)?;
        if with_token && matches!(res.status().as_u16(), 401 | 403 | 429) {
            res = ask(None).send().await.map_err(quiet)?; // the store's own token may not read other accounts
        }
        if res.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !res.status().is_success() {
            bail!("{} answered {}", self.host.name(), res.status());
        }
        let mut body = vec![];
        while let Some(chunk) = res.chunk().await.map_err(quiet)? {
            body.extend_from_slice(&chunk);
            if body.len() > max {
                bail!("{} sent too much", self.host.name());
            }
        }
        Ok(Some(body))
    }

    async fn json(&self, path: &[&str]) -> Result<Value> {
        Ok(match self.get(path, false).await? {
            Some(b) => serde_json::from_slice(&b)?,
            None => Value::Null,
        })
    }

    /// The account's public description and when it was made.
    async fn account(&self, owner: &str) -> Result<(String, Value)> {
        let user = self.json(&["users", owner]).await?;
        let (text, made) = match self.host {
            Host::GitHub => ("bio", "created_at"),
            Host::Forgejo(_) => ("description", "created"),
        };
        let mut about = user[text].as_str().unwrap_or_default().to_string();
        // the description of an organisation is only in its own answer
        let maybe_org = match self.host {
            Host::GitHub => user["type"] == "Organization",
            Host::Forgejo(_) => about.is_empty(),
        };
        if maybe_org {
            let org = self.json(&["orgs", owner]).await?;
            about.push('\n');
            about.push_str(org["description"].as_str().unwrap_or_default());
        }
        Ok((about, user[made].clone()))
    }

    /// The public repositories that belong to this account today.
    async fn repos(&self, owner: &str) -> Result<Vec<Repo>> {
        // a Forgejo server can be set up to send fewer per page than asked for, so there only an empty page is the end
        let (size, per_page, full, pages) = match self.host {
            Host::GitHub => (100, "per_page", 100, 10),
            Host::Forgejo(_) => (50, "limit", 1, 20),
        };
        let mut all = vec![];
        for page in 1..=pages {
            let query = format!("{per_page}={size}&page={page}");
            let body = self
                .get_up_to(
                    4 * 1024 * 1024,
                    &["users", owner, "repos"],
                    Some(&query),
                    false,
                )
                .await?;
            let list: Vec<Repo> = match body {
                Some(b) => serde_json::from_slice(&b)?,
                None => vec![],
            };
            let last = list.len() < full;
            all.extend(list);
            if last {
                break;
            }
        }
        Ok(all)
    }

    async fn repo(&self, s: &Source) -> Result<Option<Repo>> {
        let body = self.get(&["repos", &s.owner, &s.repo], false).await?;
        Ok(body.map(|b| serde_json::from_slice(&b)).transpose()?)
    }

    async fn file(&self, s: &Source) -> Result<Option<String>> {
        let path = match self.host {
            Host::GitHub => ["repos", &s.owner, &s.repo, "contents", FILE],
            Host::Forgejo(_) => ["repos", &s.owner, &s.repo, "raw", FILE],
        };
        Ok(self
            .get(&path, true)
            .await?
            .map(|b| String::from_utf8_lossy(&b).into_owned()))
    }

    /// The release that the store lists is in this repository and has the store's file, since back then. Whoever
    /// took over a name can't have that: releases can get any date, but not the files in them.
    async fn has_listed_release(&self, s: &Source, app: &App) -> Result<bool> {
        let Some(tag) = app.data["version"].as_str().filter(|v| !v.is_empty()) else {
            return Ok(false);
        };
        let path = ["repos", &s.owner, &s.repo, "releases", "tags", tag];
        let body = self.get_up_to(2 * 1024 * 1024, &path, None, false).await?;
        let rel: Value = body.map_or(Ok(Value::Null), |b| serde_json::from_slice(&b))?;
        Ok(holds_listed_file(&rel, app))
    }
}

fn holds_listed_file(rel: &Value, app: &App) -> bool {
    let then = &app.data["released_at"];
    let same = |a: &Value| match a["digest"].as_str() {
        Some(d) => app.data["sha256"]
            .as_str()
            .is_some_and(|sha| d.eq_ignore_ascii_case(&format!("sha256:{sha}"))),
        // not every host gives one, and GitHub not for old files
        None => a["size"].is_u64() && a["size"] == app.data["size"],
    };
    let files = rel["assets"].as_array();
    not_after(&rel["published_at"], then)
        && files
            .into_iter()
            .flatten()
            .any(|a| not_after(&a["created_at"], then) && same(a))
}

/// What a listed app looks like on the claim page.
fn claimable(app: &App, source: &Source, st: &AppState, id: &str) -> Value {
    json!({
        "repo": source.repo,
        "id": id,
        "name": app.name,
        "icon": crate::developer::icon(st, app),
        "host": source.host.name(),
        "owner": source.owner,
        "source": format!("{}/{}", source.account(), source.repo),
        "file_url": source.url(),
        "profile_url": match &source.host {
            Host::GitHub => "https://github.com/settings/profile".into(),
            Host::Forgejo(server) => format!("https://{server}/user/settings"),
        },
    })
}

/// GET /api/dev/claim: the code of this account and the apps it could claim.
pub async fn start(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
) -> Result<Json<Value>, Failure> {
    let apps = crate::developer::listed(&st).await?;
    let (code, expires) = st
        .db
        .claim_code(u.id, CODE_LIFE, &new_code())
        .map_err(api)?;
    // an app that somebody sent can still be proven, which is worth more, and one that is theirs can be proven
    // again with the whole account, or after it moved to another one (see links.rs); the page doesn't offer that by itself
    let mine = st.db.owned(u.id).map_err(api)?;
    let asked = st.db.my_claim_requests(u.id).map_err(api)?;
    let asked: Vec<String> = asked
        .into_iter()
        .filter(|(_, state)| state == "open")
        .map(|(id, _)| id)
        .collect();
    let mut list: Vec<Value> = apps
        .iter()
        .filter(|(id, a)| {
            !mine
                .iter()
                .any(|(m, _)| m == *id && Source::of(a).is_none())
        })
        .map(|(id, a)| match Source::of(a) {
            Some(s) => {
                let mut v = claimable(a, &s, &st, id);
                v["mine"] = mine
                    .iter()
                    .any(|(m, p)| m == id && p != "submission")
                    .into();
                v
            }
            // only a reviewer can help with these
            None => json!({ "id": id, "name": a.name, "icon": crate::developer::icon(&st, a),
                "source": a.data["source_code_url"] }),
        })
        .collect();
    list.sort_by_cached_key(|a| a["name"].as_str().unwrap_or_default().to_lowercase());
    Ok(Json(
        json!({ "me": u.id, "asked": asked, "code": code, "expires": expires, "file": FILE, "file_text": file_text(&st.cfg.store_name, &code), "apps": list }),
    ))
}

#[derive(Deserialize)]
pub struct Claim {
    app: String,
    /// "profile" or "repository"
    way: String,
}

/// POST /api/dev/claim: look for the code and give the account the apps it proves.
pub async fn claim(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    ClientIp(ip): ClientIp,
    Json(c): Json<Claim>,
) -> Result<Json<Value>, Failure> {
    let profile = match c.way.as_str() {
        "profile" => true,
        "repository" => false,
        _ => return Err(fail(StatusCode::BAD_REQUEST, "unknown way")),
    };
    let apps = crate::developer::listed(&st).await?;
    let Some(app) = apps.get(&c.app) else {
        return Err(fail(StatusCode::NOT_FOUND, "This app isn't in the store."));
    };
    let Some(source) = Source::of(app) else {
        return Err(fail(
            StatusCode::CONFLICT,
            "Its source code isn't on GitHub or a Forgejo server that the store knows, so a reviewer has to look at it.",
        ));
    };
    if !take_both((&st.limits.claims, u.id), (&st.limits.claims_ip, ip)) {
        return Err(fail(
            StatusCode::TOO_MANY_REQUESTS,
            "That was a lot of tries. Please wait an hour.",
        ));
    }
    let (code, _) = st
        .db
        .claim_code(u.id, CODE_LIFE, &new_code())
        .map_err(api)?;
    let silent = |e: anyhow::Error| {
        tracing::warn!("claiming {}: {e:#}", c.app);
        fail(
            StatusCode::BAD_GATEWAY,
            &format!(
                "{} didn't answer. Please try again in a few minutes.",
                source.host.name()
            ),
        )
    };
    let host = Api::new(&st, source.host.clone()).await.map_err(silent)?;
    let made = if profile {
        let (about, made) = host.account(&source.owner).await.map_err(silent)?;
        if !has_code(&about, &code) {
            return Err(fail(
                StatusCode::UNPROCESSABLE_ENTITY,
                &format!(
                    "The code isn't in the description of {} yet.",
                    source.account()
                ),
            ));
        }
        made
    } else {
        let text = host.file(&source).await.map_err(silent)?;
        match text {
            Some(t) if file_allows(&t, &st.cfg.store_name, &code) => {}
            Some(t) if has_code(&t, &code) => {
                return Err(fail(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    &format!(
                        "{FILE} has the code, but not the sentence that says what it allows. Please copy the whole text."
                    ),
                ));
            }
            Some(_) => {
                return Err(fail(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    &format!("{FILE} is there, but with another code."),
                ));
            }
            None => {
                return Err(fail(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    &format!("There is no {FILE} at the top of {} yet.", source.url()),
                ));
            }
        }
        Value::Null
    };
    let ask = |why: &str| {
        Failure(
            StatusCode::CONFLICT,
            json!({ "ask": true, "error": format!("The code is there, but {why}. A reviewer has to look at it, so please ask one below.") }),
        )
    };
    let closed = st.db.closed_claims().map_err(api)?;
    if closed.contains(&c.app) {
        return Err(ask("a reviewer ended a claim of this app before"));
    }
    if day(app.data["released_at"].as_str().unwrap_or_default()).is_none() {
        return Err(ask(
            "the store doesn't know when this version came out, so it can't compare",
        ));
    }
    let repos = if profile {
        host.repos(&source.owner).await.map_err(silent)?
    } else {
        // moved repositories count here: the file is in the one where the releases are now
        Vec::from_iter(host.repo(&source).await.map_err(silent)?)
    };
    let proves = |s: &Source, a: &App| {
        if profile {
            s.same_account(&source)
                && not_after(&made, &a.data["released_at"])
                && repos.iter().any(|r| r.is(s) && r.older_than(a))
        } else {
            s.same_repo(&source) && repos.iter().any(|r| r.older_than(a))
        }
    };
    if !proves(&source, app) {
        return Err(ask(if profile {
            "the account or the repository is newer than the version in the store, or the repository belongs to somebody else now"
        } else {
            "the repository is newer than the version in the store"
        }));
    }
    if !host
        .has_listed_release(&source, app)
        .await
        .map_err(silent)?
    {
        return Err(ask(
            "the version in the store isn't in the releases of this repository, as the file it was then",
        ));
    }
    let proof = if profile { "profile" } else { "repository" };
    let owned = st.db.owned(u.id).map_err(api)?;
    let proven = |id: &str| {
        let known = |p: &str| p == "profile" || p == "repository";
        owned.iter().any(|(o, p)| o == id && known(p))
    };
    // the others are only looked up now that the code was found; what can't be looked up isn't given away
    let mut lookups = vec![];
    for (id, a) in apps.iter() {
        let Some(s) = Source::of(a).filter(|s| proves(s, a) && !closed.contains(id)) else {
            continue;
        };
        let (id, a, known) = (id.clone(), a.clone(), *id == c.app || proven(id));
        let host = &host;
        lookups.push(async move {
            let ok = match known {
                true => Some(true),
                false => host.has_listed_release(&s, &a).await.ok(),
            };
            (id, a, s, ok)
        });
    }
    let found: Vec<_> = stream::iter(lookups).buffer_unordered(6).collect().await;
    let (mut got, mut unsure, mut left) = (vec![], vec![], vec![]);
    for (id, a, s, ok) in found {
        match ok {
            Some(true) => {}
            Some(false) => {
                left.push(a.name);
                continue;
            }
            None => {
                unsure.push(a.name);
                continue;
            }
        }
        let what = if profile { s.account() } else { s.url() };
        if st.db.add_owner(u.id, &id, proof, &what).map_err(api)? {
            got.push((id, a.name));
        }
    }
    got.sort();
    unsure.sort();
    left.sort();
    tracing::info!("{} app(s) claimed by {proof}", got.len());
    let got: Vec<Value> = got
        .iter()
        .map(|(id, n)| json!({ "id": id, "name": n }))
        .collect();
    // the rest from the same place: no answer from the host, and ones whose release isn't what the store has
    Ok(Json(
        json!({ "claimed": got, "unsure": unsure, "left": left }),
    ))
}

#[derive(Deserialize)]
pub struct Ask {
    app: String,
    note: String,
}

/// POST /api/dev/claim/ask: a reviewer decides.
pub async fn ask(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    ClientIp(ip): ClientIp,
    Json(a): Json<Ask>,
) -> Result<StatusCode, Failure> {
    if !crate::developer::listed(&st).await?.contains_key(&a.app) {
        return Err(fail(StatusCode::NOT_FOUND, "This app isn't in the store."));
    }
    if st.db.owned_apps(u.id).map_err(api)?.contains(&a.app) {
        return Err(fail(StatusCode::CONFLICT, "You manage this app already."));
    }
    let note = a.note.trim();
    if note.is_empty() || note.chars().count() > 500 {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "Say in up to 500 characters how a reviewer can see that the app is yours.",
        ));
    }
    if !take_both((&st.limits.asks, u.id), (&st.limits.asks_ip, ip)) {
        return Err(fail(
            StatusCode::TOO_MANY_REQUESTS,
            "You asked for a lot of apps today. Please go on tomorrow.",
        ));
    }
    st.db.ask_claim(u.id, &a.app, note).map_err(api)?;
    Ok(StatusCode::NO_CONTENT)
}

/// GET /api/claims: what waits for a reviewer, and every claim that counts.
pub async fn list(State(st): State<Arc<AppState>>, _: Reviewer) -> Result<Json<Value>, Failure> {
    let apps = st.catalog.apps().await;
    let claims = st.db.claims().map_err(api)?;
    let requests = st.db.open_claim_requests().map_err(api)?;
    // what a reviewer needs to decide: where the source is, and who has the app already
    let requests: Vec<Value> = requests
        .iter()
        .map(|q| {
            let app = apps.as_ref().and_then(|a| a.get(&q.app_id));
            let mut v = json!(q);
            v["source"] = app.map_or(Value::Null, |a| a.data["source_code_url"].clone());
            v["managers"] = claims
                .iter()
                .filter(|c| c.app_id == q.app_id)
                .map(|c| json!({ "name": c.name, "identity": c.identity, "proof": c.proof }))
                .collect();
            v
        })
        .collect();
    let links = crate::links::for_reviewers(&st, apps.as_ref(), &claims).map_err(api)?;
    Ok(Json(
        json!({ "requests": requests, "claims": claims, "links": links }),
    ))
}

#[derive(Deserialize)]
pub struct Decide {
    grant: bool,
}

/// POST /api/claims/requests/{id}
pub async fn decide(
    State(st): State<Arc<AppState>>,
    Reviewer(me): Reviewer,
    Path(id): Path<i64>,
    Json(d): Json<Decide>,
) -> Result<StatusCode, Failure> {
    let apps = match d.grant {
        true => crate::developer::listed(&st).await?,
        false => Default::default(),
    };
    let account = |app: &str| {
        let a = apps
            .get(app)
            .and_then(|a| crate::links::account_of(&a.data));
        a.map_or_else(String::new, |a| a.0)
    };
    let done = st.db.decide_claim(id, d.grant, account).map_err(api)?;
    let Some((user, app)) = done else {
        return Err(fail(
            StatusCode::CONFLICT,
            "Somebody else decided this already, or it was withdrawn.",
        ));
    };
    tracing::info!(
        "account {} decided account {user}'s claim of {app}: {}",
        me.id,
        d.grant
    );
    Ok(StatusCode::NO_CONTENT)
}

/// DELETE /api/claims/{user}/{app}: take a claim away. Only a reviewer can give it back.
pub async fn remove(
    State(st): State<Arc<AppState>>,
    Reviewer(me): Reviewer,
    Path((user, app)): Path<(i64, String)>,
) -> Result<StatusCode, Failure> {
    if !st.db.take_away(user, &app).map_err(api)? {
        return Err(fail(StatusCode::NOT_FOUND, "This claim is gone already."));
    }
    crate::links::tidy(&st, user).await;
    tracing::info!(
        "account {} took account {user}'s claim of {app} away",
        me.id
    );
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources() {
        let servers = ["codeberg.org".to_string(), "forge.example".into()];
        let parse = |u: &str| Source::parse(u, &servers);
        let s = parse("https://github.com/Ada/list.git").unwrap();
        assert_eq!(
            (s.host.clone(), &*s.owner, &*s.repo),
            (Host::GitHub, "Ada", "list")
        );
        assert!(s.same_repo(&parse("https://github.com/ada/List/").unwrap()));
        assert!(!s.same_account(&parse("https://codeberg.org/ada/list").unwrap()));
        let f = parse("https://forge.example/ada/list").unwrap();
        assert_eq!(
            (f.host.name(), f.account()),
            ("forge.example", "forge.example/ada".into())
        );
        assert!(!f.same_account(&s));
        for bad in [
            "https://forge.example:8443/a/b",
            "https://forge.example.evil.example/a/b",
            "http://github.com/a/b",
            "https://github.com/a",
            "https://github.com.evil.example/a/b",
            "https://github.com/a/..",
            "https://github.com/a%2Fx/b",
            "https://git.example/a/b",
        ] {
            assert_eq!(parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn codes() {
        let c = new_code();
        assert_eq!(c.len(), 22);
        assert!(
            has_code(&format!("I make games.{c}."), &c)
                || has_code(&format!("I make games. {c}."), &c)
        );
        assert!(!has_code(&format!("{c}x"), &c));
        assert!(!has_code("", &c));
        assert!(file_allows(&file_text("My store", &c), "My store", &c));
        assert!(file_allows(
            &file_text("My store", &c).replace(" may ", "\r\nmay "),
            "My store",
            &c
        ));
        assert!(
            !file_allows(&c, "My store", &c),
            "the file has to say what it does"
        );
    }

    #[test]
    fn the_listed_file_is_the_proof() {
        let app = App {
            name: "List".into(),
            icon: None,
            source: None,
            data: json!({ "released_at": "2024-05-02T10:00:00Z", "sha256": "ab12", "size": 1000 }),
        };
        let rel = |made: &str, digest: Value, size: u64| {
            json!({ "published_at": "2024-05-02T10:00:00Z", "assets": [
                { "name": "notes.txt", "created_at": "2024-05-02T10:00:00Z", "size": 3 },
                { "name": "list.xdc", "created_at": made, "digest": digest, "size": size } ] })
        };
        let then = "2024-05-02T10:05:00Z";
        assert!(holds_listed_file(
            &rel(then, json!("sha256:AB12"), 1000),
            &app
        ));
        assert!(holds_listed_file(&rel(then, Value::Null, 1000), &app));
        // a release with an old date, but the file came later
        assert!(!holds_listed_file(
            &rel("2026-12-30T00:00:00Z", json!("sha256:ab12"), 1000),
            &app
        ));
        // an old release that was given the tag, with another file
        assert!(!holds_listed_file(
            &rel(then, json!("sha256:cd34"), 1000),
            &app
        ));
        assert!(!holds_listed_file(&rel(then, Value::Null, 999), &app));
        assert!(!holds_listed_file(&Value::Null, &app));
    }

    #[test]
    fn dates() {
        assert_eq!(day("1970-01-01"), Some(0));
        assert_eq!(day("2026-12-31T20:00:00Z"), Some(20_818));
        assert_eq!(day("soon"), None);
        let j = |s: &str| json!(s);
        assert!(not_after(
            &j("2026-03-01T00:00:00Z"),
            &j("2026-03-01T01:00:00+01:00")
        ));
        assert!(!not_after(&j("2026-03-05"), &j("2026-03-01")));
        assert!(
            !not_after(&Value::Null, &j("2026-03-01")),
            "unknown is not proven"
        );
    }
}
