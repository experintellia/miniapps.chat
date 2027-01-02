//! A link to one app list, for somebody else: whoever opens it gets a small store with only these apps (site/list/).
//!
//! Each link has a random key of its own (128 bits), not the list's number nor the key of the owner's store address.
//! It reads that one list and nothing else, and doesn't say whose it is. One per list. Making a new one ends the old one.
//!
//! - Phones open `<store>/list/#<key>`. What is after the # never reaches the store's server; the page asks us.
//! - Delta Chat Desktop gets `<service>/list/<key>` and adds `/xdcget-lock.json`. `log_request` leaves the key out of our log.
//!
//! A list's name and note are the only text by its owner that others see. Anyone who has the link can report them, without
//! an account. Moderators then see that list, without its owner, and can turn the link off.

use crate::AppState;
use crate::auth::{self, Moderator, SignedIn};
use crate::catalog::Apps;
use crate::db::{LinkChange, ListDecision};
use crate::limits::ClientIp;
use crate::ratings::err;
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

type S = State<Arc<AppState>>;

const GONE: &str = "This list isn't shared anymore.";

/// Why somebody reports a list. The apps have their own way to be reported.
pub const REASONS: &[&str] = &["abusive", "personal-data", "spam", "other"];

fn new_key() -> String {
    let mut key = auth::random_token();
    key.truncate(32);
    key
}

fn save(st: &AppState, user_id: i64, list: i64, key: Option<String>) -> Response {
    // turning a link off always works
    if key.is_some() && !st.limits.list_links.take(Some(user_id)) {
        return err(
            StatusCode::TOO_MANY_REQUESTS,
            "That's a lot of links. Try again tomorrow.",
        );
    }
    match st.db.set_list_link(user_id, list, key.as_deref()) {
        Ok(LinkChange::Done) => {
            st.live.wake(user_id);
            crate::lists::state(st, user_id, None)
        }
        Ok(LinkChange::NoList) => err(StatusCode::NOT_FOUND, "This list doesn't exist anymore."),
        Ok(LinkChange::Blocked) => err(
            StatusCode::CONFLICT,
            "Our moderators turned off sharing for this list.",
        ),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// POST /api/lists/{id}/link: a new link. The old one stops working. Answers like /api/lists.
pub async fn make(State(st): S, SignedIn(u): SignedIn, Path(id): Path<i64>) -> Response {
    save(&st, u.id, id, Some(new_key()))
}

/// DELETE /api/lists/{id}/link: none anymore.
pub async fn stop(State(st): S, SignedIn(u): SignedIn, Path(id): Path<i64>) -> Response {
    save(&st, u.id, id, None)
}

/// GET /list/{key}/list.json: {"name": "…", "note": "…", "apps": ["md-docs", …]}
pub async fn list(State(st): S, Path(key): Path<String>) -> Response {
    match st.db.shared_list(&key) {
        Ok(Some(l)) => fresh(json!({ "name": l.name, "note": l.note, "apps": l.apps })),
        Ok(None) => err(StatusCode::NOT_FOUND, GONE),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /list/{key}/xdcget-lock.json: only these apps, for Delta Chat Desktop. It sorts them by release date.
pub async fn desktop(State(st): S, Path(key): Path<String>) -> Response {
    let l = match st.db.shared_list(&key) {
        Ok(Some(l)) => l,
        Ok(None) => return err(StatusCode::NOT_FOUND, GONE),
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (Some(all), Some(apps)) = (st.catalog.desktop().await, st.catalog.apps().await) else {
        return err(
            StatusCode::SERVICE_UNAVAILABLE,
            "The list of apps can't be loaded right now.",
        );
    };
    fresh(Value::Array(only(&all, &apps, &l.apps)))
}

fn fresh(body: Value) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

/// The entries of these apps. Variants of one app (`edition`) are one app in the store: the main one stands for all.
fn only(all: &[Value], apps: &Apps, ids: &[String]) -> Vec<Value> {
    let group = |id: &str| apps.get(id)?.data["edition"]["group"].as_str();
    let chosen = |id: &str| match group(id) {
        Some(g) => {
            apps[id].data["edition"]["main"] == true
                && ids.iter().any(|i| i == g || group(i) == Some(g))
        }
        None => ids.iter().any(|i| i == id),
    };
    all.iter()
        .filter(|a| a["app_id"].as_str().is_some_and(chosen))
        .cloned()
        .collect()
}

#[derive(Deserialize)]
pub struct Report {
    reason: String,
}

/// POST /list/{key}/report {"reason"}: no account needed
pub async fn report(
    State(st): S,
    ClientIp(ip): ClientIp,
    Path(key): Path<String>,
    Json(r): Json<Report>,
) -> Response {
    if !REASONS.contains(&r.reason.as_str()) {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "unknown reason");
    }
    // made-up keys don't use up the reports of a day
    match st.db.shared_list(&key) {
        Ok(Some(_)) => {}
        Ok(None) => return err(StatusCode::NOT_FOUND, GONE),
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
    if !st.limits.list_reports.take(ip) {
        return err(StatusCode::TOO_MANY_REQUESTS, "Too many reports today.");
    }
    match st.db.report_list(&key, &r.reason) {
        Ok(true) => Json(json!({ "reported": true })).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, GONE),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/moderation/lists: shared lists that somebody reported, and those turned off (`off`). Not whose they are.
pub async fn reported(State(st): S, Moderator(m): Moderator) -> Response {
    match st.db.reported_lists(m.id) {
        Ok(lists) => Json(json!({ "lists": lists })).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct Decide {
    action: String,
}

/// POST /api/moderation/lists/{id} {"action": "keep" | "off" | "on"}. "off" turns the link off, and its owner can't make
/// another one for this list; "on" takes that back. Reports about your own list are for somebody else, if there is one.
pub async fn decide(
    State(st): S,
    Moderator(m): Moderator,
    Path(id): Path<i64>,
    Json(d): Json<Decide>,
) -> Response {
    let blocked = match d.action.as_str() {
        "keep" => None,
        "off" => Some(true),
        "on" => Some(false),
        _ => return err(StatusCode::UNPROCESSABLE_ENTITY, "unknown action"),
    };
    let alone = st.db.other_staff(m.id).map(|n| n == 0).unwrap_or(false);
    match st.db.decide_list(id, m.id, alone, blocked) {
        Ok(ListDecision::Done(owner)) => {
            tracing::info!("shared list {id}: {} (by account {})", d.action, m.id);
            st.live.wake(owner);
            Json(json!({ "id": id })).into_response()
        }
        Ok(ListDecision::Own) => err(
            StatusCode::FORBIDDEN,
            "Reports about your own list are for another moderator.",
        ),
        Ok(ListDecision::Off) => err(
            StatusCode::CONFLICT,
            "Another moderator turned this link off. Reload to see it.",
        ),
        Ok(ListDecision::NoList) => err(StatusCode::NOT_FOUND, "This list doesn't exist anymore."),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::App;

    #[test]
    fn desktop_gets_only_these_apps() {
        let app = |id: &str, edition: Value| {
            let data = json!({ "id": id, "edition": edition });
            let (name, icon, source) = (id.to_string(), None, None);
            let app = App {
                name,
                icon,
                source,
                data,
            };
            (id.to_string(), app)
        };
        let chess = |main: bool| json!({ "group": "chess", "label": "x", "main": main });
        let apps: Apps = Arc::new(
            [
                app("poll", Value::Null),
                app("notes", Value::Null),
                app("chess-small", chess(false)),
                app("chess-big", chess(true)),
            ]
            .into(),
        );
        let all = ["poll", "notes", "chess-small", "chess-big"].map(|i| json!({ "app_id": i }));
        let got = |ids: &[&str]| -> Vec<String> {
            let ids: Vec<String> = ids.iter().map(|i| i.to_string()).collect();
            only(&all, &apps, &ids)
                .iter()
                .map(|a| a["app_id"].as_str().unwrap().to_string())
                .collect()
        };
        assert_eq!(got(&["notes", "left-the-store"]), ["notes"]);
        assert_eq!(got(&["chess"]), ["chess-big"]);
        assert_eq!(got(&["chess-small", "poll"]), ["poll", "chess-big"]);
        assert!(got(&[]).is_empty());
    }

    #[test]
    fn keys() {
        assert_eq!(new_key().len(), 32);
        assert_ne!(new_key(), new_key());
    }
}
