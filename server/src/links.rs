//! The website and the donation link on a developer's public page in the store.
//!
//! A page belongs to the account that an app's source is in, such as `github.com/example`. Only somebody who proved
//! that this account is theirs (claims.rs) can set its links: a file in one repository isn't enough, because others
//! can have access to that. New links wait here, and nobody but a reviewer sees them, until the reviewer accepts them
//! (at /claims). Taking a link away counts at once. What is accepted goes out as `developers.json` (export.rs).

use crate::AppState;
use crate::auth::Reviewer;
use crate::catalog::Apps;
use crate::db::{Claim, Links};
use crate::developer::{Developer, Failure, api, fail, listed, too_much};
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

const MAX: usize = 300;

/// The account an app's source is in, as `host/owner` in lowercase. Like `accountOf` in site/app.js.
pub fn account_of(data: &Value) -> Option<(String, String)> {
    let u = reqwest::Url::parse(data["source_code_url"].as_str()?).ok()?;
    let mut parts = u.path_segments()?;
    let (owner, repo) = (parts.next()?, parts.next()?);
    let ok = owner
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    if u.scheme() != "https" || u.port().is_some() || !ok || owner.is_empty() || repo.is_empty() {
        return None;
    }
    let account = format!("{}/{owner}", u.host_str()?).to_lowercase();
    Some((account, owner.to_string()))
}

/// Whether this kind of claim says something about the whole account.
fn is_proof(proof: &str) -> bool {
    matches!(proof, "profile" | "reviewer")
}

/// (user, account) for everybody who may set an account's links. An app can move to another account, and its old
/// developer didn't prove that one: so a proof only counts for the account it was made for.
fn proven(apps: &Apps, claims: &[Claim]) -> HashSet<(i64, String)> {
    claims
        .iter()
        .filter(|c| is_proof(&c.proof))
        .filter_map(|c| {
            let account = account_of(&apps.get(&c.app_id)?.data)?.0;
            (c.source.to_lowercase() == account).then_some((c.user_id, account))
        })
        .collect()
}

/// What the store shows: `{ "github.com/example": { "website", "donate" } }`.
pub fn public(st: &AppState, apps: &Apps) -> anyhow::Result<Map<String, Value>> {
    Ok(shown(apps, &st.db.claims()?, st.db.links()?))
}

fn shown(apps: &Apps, claims: &[Claim], all: Vec<Links>) -> Map<String, Value> {
    let may = proven(apps, claims);
    all.into_iter()
        .filter(|l| l.live_at.is_some() && may.contains(&(l.user_id, l.account.clone())))
        .map(|l| (l.account.clone(), both(&l)))
        .collect()
}

fn both(l: &Links) -> Value {
    json!({ "website": l.website, "donate": l.donate })
}

/// What of `old` (what the store shows) can stay while the app list can't be loaded: nothing new, but what somebody took
/// away, or what belongs to a deleted account or an ended claim, goes at once.
pub fn still_public(st: &AppState, old: Map<String, Value>) -> anyhow::Result<Map<String, Value>> {
    Ok(kept(old, &st.db.claims()?, &st.db.links()?))
}

fn kept(mut old: Map<String, Value>, claims: &[Claim], all: &[Links]) -> Map<String, Value> {
    old.retain(|account, v| {
        all.iter().any(|l| {
            l.live_at.is_some()
                && l.account == *account
                && both(l) == *v
                && claims.iter().any(|c| {
                    c.user_id == l.user_id
                        && is_proof(&c.proof)
                        && c.source.to_lowercase() == *account
                })
        })
    });
    old
}

/// Forgets the links of accounts that this person doesn't manage anymore, after a claim ended.
pub async fn tidy(st: &AppState, user: i64) {
    st.export.dirty();
    let Some(apps) = st.catalog.apps().await else {
        return; // they aren't shown anymore either way
    };
    let done = st.db.claims().and_then(|c| {
        let may = proven(&apps, &c);
        for l in st.db.links()?.into_iter().filter(|l| l.user_id == user) {
            if !may.contains(&(user, l.account.clone())) {
                st.db.forget_links(user, &l.account)?;
            }
        }
        Ok(())
    });
    if let Err(e) = done {
        tracing::warn!("links of account {user}: {e:#}");
    }
}

/// The link as the browser understands it (so that a name that only looks like another one shows), or why not.
fn checked(what: &str, link: &str) -> Result<String, Failure> {
    let link = link.trim();
    if link.is_empty() {
        return Ok(String::new());
    }
    let bad = |why: &str| fail(StatusCode::UNPROCESSABLE_ENTITY, &format!("{what} {why}"));
    let u = reqwest::Url::parse(link)
        .map_err(|_| bad("isn't a complete link, such as https://ada.example."))?;
    if u.scheme() != "https" {
        return Err(bad("has to start with https://."));
    }
    if !u.host_str().is_some_and(|h| h.contains('.'))
        || !u.username().is_empty()
        || u.password().is_some()
        || link.contains(|c: char| c.is_whitespace() || c.is_control())
    {
        return Err(bad("isn't a link that visitors can open."));
    }
    let out = u.to_string();
    if out.len() > MAX {
        return Err(bad(&format!("is longer than {MAX} characters.")));
    }
    Ok(out)
}

/// The accounts behind the apps that somebody manages, for the developer pages.
pub async fn mine(st: &AppState, user: i64, apps: &Apps) -> Result<Vec<Value>, Failure> {
    let claims = st.db.claims().map_err(api)?;
    let may = proven(apps, &claims);
    let all = st.db.links().map_err(api)?;
    // account -> its name as written, and an app to prove it with
    let mut accounts = BTreeMap::new();
    for c in claims.iter().filter(|c| c.user_id == user) {
        if let Some((account, owner)) = apps.get(&c.app_id).and_then(|a| account_of(&a.data)) {
            accounts.entry(account).or_insert((owner, &c.app_id));
        }
    }
    let store = st.cfg.store_origins.first();
    Ok(accounts
        .into_iter()
        .map(|(account, (owner, app))| {
            let yes = may.contains(&(user, account.clone()));
            let live = live(&all, &may, &account);
            let own = all.iter().find(|l| yes && l.user_id == user && l.account == account);
            json!({
                "account": account, "name": owner, "proven": yes, "app": app,
                "page": store.map(|o| format!("{o}/#developer/{owner}")),
                "website": live.map_or("", |l| &l.website), "donate": live.map_or("", |l| &l.donate),
                "waiting": own.filter(|l| l.sent_at.is_some())
                    .map(|l| json!({ "website": l.new_website, "donate": l.new_donate, "at": l.sent_at })),
                "declined": own.filter(|l| l.declined_at.is_some())
                    .map(|l| json!({ "note": l.note, "at": l.declined_at })),
            })
        })
        .collect())
}

/// The links that an account's page has now, whoever of its people set them.
fn live<'a>(all: &'a [Links], may: &HashSet<(i64, String)>, account: &str) -> Option<&'a Links> {
    all.iter().find(|l| {
        l.account == account
            && l.live_at.is_some()
            && may.contains(&(l.user_id, account.to_string()))
    })
}

/// GET /api/dev/links
pub async fn get(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
) -> Result<Json<Value>, Failure> {
    let apps = listed(&st).await?;
    Ok(Json(json!({ "accounts": mine(&st, u.id, &apps).await? })))
}

#[derive(Deserialize)]
pub struct Change {
    account: String,
    website: String,
    donate: String,
}

/// PUT /api/dev/links: both links as they should be. Less than what is public counts at once (and the same as what is
/// public takes back what waits); anything new waits for a reviewer.
pub async fn put(
    State(st): State<Arc<AppState>>,
    Developer(u): Developer,
    Json(c): Json<Change>,
) -> Result<Json<Value>, Failure> {
    let apps = listed(&st).await?;
    let may = proven(&apps, &st.db.claims().map_err(api)?);
    if !may.contains(&(u.id, c.account.clone())) {
        return Err(fail(
            StatusCode::FORBIDDEN,
            "You haven't shown that this account is yours. Claim an app with the account's description first.",
        ));
    }
    let website = checked("The website", &c.website)?;
    let donate = checked("The donation link", &c.donate)?;
    if !st.limits.links.take(Some(u.id)) {
        return Err(too_much());
    }
    let all = st.db.links().map_err(api)?;
    let now = live(&all, &may, &c.account);
    let (w, d) = now.map_or(("", ""), |l| (&l.website, &l.donate));
    let known = (website.is_empty() || website == w) && (donate.is_empty() || donate == d);
    let less = (website.is_empty() && !w.is_empty()) || (donate.is_empty() && !d.is_empty());
    if known || less {
        // next to a new link, the other one still goes at once, and what the new one replaces stays until then
        let keep = |new: &str, old: &str| if new.is_empty() { "" } else { old }.to_string();
        let (w, d) = (keep(&website, w), keep(&donate, d));
        st.db
            .set_links(u.id, &c.account, now.map(|l| l.user_id), &w, &d)
            .map_err(api)?;
        st.export.dirty();
    }
    if !known {
        st.db
            .send_links(u.id, &c.account, &website, &donate)
            .map_err(api)?;
    }
    Ok(Json(json!({ "waiting": !known })))
}

/// For the reviewers' page: the links that wait, and the ones that are public.
pub fn for_reviewers(
    st: &AppState,
    apps: Option<&Apps>,
    claims: &[Claim],
) -> anyhow::Result<Value> {
    let may = apps.map(|a| proven(a, claims)).unwrap_or_default();
    let all = st.db.links()?;
    let show = |l: &Links, website: &str, donate: &str, at: Option<i64>| {
        let now = live(&all, &may, &l.account);
        let who = claims.iter().find(|c| c.user_id == l.user_id);
        let proof = claims.iter().find(|c| {
            c.user_id == l.user_id && is_proof(&c.proof) && c.source.to_lowercase() == l.account
        });
        json!({
            "user_id": l.user_id, "account": l.account, "website": website, "donate": donate, "at": at,
            "name": who.map(|c| &c.name), "identity": who.map_or("", |c| &c.identity),
            "proof": proof.map(|c| &c.proof),
            "now": now.map(|n| json!({ "website": n.website, "donate": n.donate })),
        })
    };
    let waiting: Vec<Value> = all
        .iter()
        .filter(|l| l.sent_at.is_some())
        .map(|l| show(l, &l.new_website, &l.new_donate, l.sent_at))
        .collect();
    let public: Vec<Value> = all
        .iter()
        .filter(|l| l.live_at.is_some() && may.contains(&(l.user_id, l.account.clone())))
        .map(|l| show(l, &l.website, &l.donate, l.live_at))
        .collect();
    Ok(json!({ "waiting": waiting, "public": public }))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Accept,
    Decline,
    /// Take links that are public off the page.
    Remove,
}

#[derive(Deserialize)]
pub struct Decide {
    user_id: i64,
    account: String,
    action: Action,
    /// What the reviewer saw.
    website: String,
    donate: String,
    #[serde(default)]
    note: String,
}

/// POST /api/claims/links
pub async fn decide(
    State(st): State<Arc<AppState>>,
    Reviewer(me): Reviewer,
    Json(d): Json<Decide>,
) -> Result<StatusCode, Failure> {
    let note: String = d.note.trim().chars().take(500).collect();
    let (user, seen) = (d.user_id, (d.website.as_str(), d.donate.as_str()));
    let done = match d.action {
        Action::Accept => {
            let apps = listed(&st).await?;
            if !proven(&apps, &st.db.claims().map_err(api)?).contains(&(user, d.account.clone())) {
                return Err(fail(
                    StatusCode::CONFLICT,
                    "They don't manage this account's apps anymore, so this can only be declined.",
                ));
            }
            st.db.accept_links(user, &d.account, seen)
        }
        Action::Decline => st.db.decline_links(user, &d.account, seen, &note),
        Action::Remove => st.db.remove_links(user, &d.account, seen, &note),
    };
    if !done.map_err(api)? {
        return Err(fail(
            StatusCode::CONFLICT,
            "These links changed since you opened this page. Please reload and look again.",
        ));
    }
    st.export.dirty();
    let what = match d.action {
        Action::Accept => "accepted",
        Action::Decline => "declined",
        Action::Remove => "removed",
    };
    tracing::info!("account {} {what} links of account {user}", me.id);
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts() {
        let of = |u: &str| account_of(&json!({ "source_code_url": u })).map(|a| a.0);
        assert_eq!(
            of("https://github.com/Ada/list").as_deref(),
            Some("github.com/ada")
        );
        assert_eq!(
            of("https://codeberg.org/ada/list").as_deref(),
            Some("codeberg.org/ada"),
            "the same name elsewhere is somebody else"
        );
        for bad in [
            "http://github.com/ada/list",
            "https://github.com/ada",
            "https://github.com/ada/",
            "https://github.com//list",
            "https://github.com:8443/ada/list",
            "https://github.com/a%2Fb/list",
        ] {
            assert_eq!(of(bad), None, "{bad}");
        }
    }

    #[test]
    fn an_app_that_moved_proves_nothing_about_its_new_account() {
        let app = crate::catalog::parse(
            br#"{"apps": [{"id": "list", "source_code_url": "https://github.com/New/list"}]}"#,
        );
        let apps = Arc::new(app.unwrap().0);
        let claim = |user_id, proof: &str, source: &str| Claim {
            app_id: "list".into(),
            user_id,
            name: String::new(),
            identity: String::new(),
            proof: proof.into(),
            source: source.into(),
            created_at: 0,
        };
        let may = proven(
            &apps,
            &[
                claim(1, "profile", "github.com/old"),
                claim(2, "profile", "github.com/New"),
                claim(3, "repository", "https://github.com/New/list"),
                claim(4, "reviewer", "github.com/new"),
                claim(5, "reviewer", "github.com/old"),
                claim(6, "reviewer", ""),
            ],
        );
        let mut who: Vec<i64> = may.iter().map(|(u, _)| *u).collect();
        who.sort();
        assert_eq!(who, [2, 4]);
    }

    #[test]
    fn links_end_with_the_app_the_claim_or_the_account() {
        let claim = |proof: &str, source: &str| Claim {
            app_id: "list".into(),
            user_id: 1,
            name: String::new(),
            identity: String::new(),
            proof: proof.into(),
            source: source.into(),
            created_at: 0,
        };
        let link = || Links {
            user_id: 1,
            account: "github.com/ada".into(),
            donate: "https://pay.example/".into(),
            live_at: Some(1),
            ..Default::default()
        };
        let apps =
            |list: &str| -> Apps { Arc::new(crate::catalog::parse(list.as_bytes()).unwrap().0) };
        let (own, file) = (
            claim("profile", "github.com/Ada"),
            claim("repository", "https://github.com/Ada/list"),
        );
        let all = shown(
            &apps(
                r#"{"apps": [{"id": "list", "source_code_url": "https://github.com/Ada/list"}]}"#,
            ),
            std::slice::from_ref(&own),
            vec![link()],
        );
        assert_eq!(all.len(), 1);
        let moved =
            r#"{"apps": [{"id": "list", "source_code_url": "https://github.com/new/list"}]}"#;
        for gone in [r#"{"apps": [{"id": "other"}]}"#, moved] {
            assert!(shown(&apps(gone), std::slice::from_ref(&own), vec![link()]).is_empty());
        }
        // without the app list
        assert_eq!(
            kept(all.clone(), std::slice::from_ref(&own), &[link()]),
            all
        );
        assert!(kept(all.clone(), std::slice::from_ref(&own), &[]).is_empty());
        assert!(kept(all.clone(), &[file], &[link()]).is_empty());
        let other = Links {
            donate: String::new(),
            website: "https://ada.example/".into(),
            ..link()
        };
        assert!(kept(all, &[own], &[other]).is_empty());
    }

    #[test]
    fn only_https_links() {
        let ok = |l: &str| checked("It", l).map_err(|f| f.1["error"].to_string());
        assert_eq!(ok(" https://ada.example ").unwrap(), "https://ada.example/");
        assert_eq!(ok("").unwrap(), "");
        // a Cyrillic letter that looks like a Latin one
        assert!(ok("https://\u{430}da.example").unwrap().contains("xn--"));
        for bad in [
            "ada.example",
            "http://ada.example",
            "javascript:alert(1)",
            "https://github.com@ada.example",
            "https://localhost/x",
            "https://ada.example/a b",
        ] {
            assert!(ok(bad).is_err(), "{bad}");
        }
        assert!(ok(&format!("https://ada.example/{}", "x".repeat(300))).is_err());
    }
}
