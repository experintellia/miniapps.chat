//! The personal store address, for where nobody can sign in: Delta Chat's app picker on Android, which turns every
//! request into a plain GET, and Delta Chat Desktop, which only loads a list of apps (docs/delta-chat-xdc-handling.md).
//!
//! It holds a long random key of its own. Whoever has it can read the account's favourites and app lists and nothing else: not whose
//! they are, and it can't change or sign in to anything. One per account. Making a new one ends the old one. The key is
//! saved as it is, so the store can show the address again. Somebody with an old backup could therefore read later
//! favourites and lists too, until the key is replaced; backups are kept for 7 days.
//!
//! - Phones open `<store>/#my=<key>`. What is after the # never reaches the store's server; the store asks us.
//! - Desktop gets `<service>/my/<key>` and adds `/xdcget-lock.json`, so there the key is part of the path. `log_request`
//!   leaves it out of our log.

use crate::AppState;
use crate::auth::{self, SignedIn};
use crate::lists::List;
use crate::ratings::err;
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use std::sync::Arc;

type S = State<Arc<AppState>>;

const GONE: &str = "This address doesn't work anymore.";

fn shown(key: Option<String>) -> Response {
    let body = Json(json!({ "key": key }));
    ([(header::CACHE_CONTROL, "no-store")], body).into_response()
}

fn save(st: &AppState, user_id: i64, key: Option<String>) -> Response {
    if !st.limits.addresses.take(Some(user_id)) {
        return err(
            StatusCode::TOO_MANY_REQUESTS,
            "That's a lot of addresses. Try again in a while.",
        );
    }
    match st.db.set_address_key(user_id, key.as_deref()) {
        Ok(()) => shown(key),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/address: {"key": "…"} or {"key": null}
pub async fn get(State(st): S, SignedIn(u): SignedIn) -> Response {
    match st.db.address_key(u.id) {
        Ok(key) => shown(key),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// POST /api/address: a new one. The old one stops working.
pub async fn make(State(st): S, SignedIn(u): SignedIn) -> Response {
    save(&st, u.id, Some(auth::random_token()))
}

/// DELETE /api/address: none anymore.
pub async fn stop(State(st): S, SignedIn(u): SignedIn) -> Response {
    save(&st, u.id, None)
}

/// The favourites and lists behind a key. While syncing favourites is off, the service has none.
fn shows(st: &AppState, key: &str) -> Result<(Vec<String>, Vec<List>), Response> {
    match st.db.address_shows(key) {
        Ok(Some(all)) => Ok(all),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, GONE)),
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, e)),
    }
}

/// GET /my/{key}/favourites.json: {"apps": ["md-docs", …], "lists": [{"id": 1, "name": "…", "note": "", "apps": […]}]},
/// for the store on a phone. One request for both, because Delta Chat on Android keeps each answer for a while.
pub async fn list(State(st): S, Path(key): Path<String>) -> Response {
    match shows(&st, &key) {
        Ok((apps, lists)) => {
            let body = Json(json!({ "apps": apps, "lists": lists }));
            ([(header::CACHE_CONTROL, "no-store")], body).into_response()
        }
        Err(res) => res,
    }
}

/// GET /my/{key}/xdcget-lock.json: the store's list for Delta Chat Desktop, with the favourites on top. It can't show
/// people's lists, as Desktop knows no groups. Desktop sorts by release date, whatever the order in the file, so they get a later one (see `on_top`).
pub async fn desktop(State(st): S, Path(key): Path<String>) -> Response {
    let favs = match shows(&st, &key) {
        Ok((favs, _)) => favs,
        Err(res) => return res,
    };
    let Some(all) = st.catalog.desktop().await else {
        return err(
            StatusCode::SERVICE_UNAVAILABLE,
            "The list of apps can't be loaded right now.",
        );
    };
    let now = chrono::DateTime::from_timestamp(crate::db::now(), 0).unwrap_or_default();
    let body = Json(on_top(&all, &favs, now));
    ([(header::CACHE_CONTROL, "no-store")], body).into_response()
}

/// How far ahead the made-up dates are: later than any release, also in a list that Delta Chat kept for a while.
const AHEAD: chrono::TimeDelta = chrono::TimeDelta::days(365);

/// The whole list, in which the favourites have a ♥ and a date in the future, so they come first. Among themselves they
/// stay in the order of their releases. Desktop uses the date for its order and shows it as "Published", so the
/// description says what it is about and has the real one.
fn on_top(all: &[Value], favs: &[String], now: chrono::DateTime<chrono::Utc>) -> Vec<Value> {
    let (mut mine, others): (Vec<Value>, Vec<Value>) = all.iter().cloned().partition(|a| {
        let id = a["app_id"].as_str();
        favs.iter().any(|f| Some(f.as_str()) == id)
    });
    mine.sort_by(|a, b| b["date"].as_str().cmp(&a["date"].as_str()));
    for (i, a) in mine.iter_mut().enumerate() {
        let text = |k: &str| a[k].as_str().unwrap_or_default().to_string();
        let (name, released, description) = (text("name"), text("date"), text("description"));
        let released = match released.get(..10) {
            Some(day) => format!(" It was released on {day}."),
            None => String::new(),
        };
        // the first line is the subtitle
        let (subtitle, rest) = description.split_once('\n').unwrap_or((&description, ""));
        a["name"] = format!("♥ {name}").into();
        a["description"] = format!(
            "{subtitle}\n♥ One of your favourites. Its date is made up, so that it comes first.{released} {rest}"
        )
        .trim_end()
        .into();
        let date = now + AHEAD - chrono::TimeDelta::minutes(i as i64);
        a["date"] = date.format("%Y-%m-%dT%H:%M:%SZ").to_string().into();
    }
    mine.extend(others);
    mine
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_shows_favourites_first() {
        let app = |id: &str, date: &str| json!({"app_id": id, "name": id, "date": date, "url": "u", "description": format!("Tagline\nAbout {id}")});
        let all = [
            app("old", "2024-05-06T07:08:09Z"),
            app("new", "2026-12-31T00:00:00Z"),
            app("newer-favourite", "2025-01-02T00:00:00Z"),
            app("undated", ""),
        ];
        let now = "2027-01-02T12:00:00Z".parse().unwrap();
        let favs = ["undated", "old", "left-the-store", "newer-favourite"].map(String::from);
        let mut list = on_top(&all, &favs, now);
        // as Desktop does it
        list.sort_by(|a, b| b["date"].as_str().cmp(&a["date"].as_str()));
        let names: Vec<_> = list.iter().map(|a| a["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["♥ newer-favourite", "♥ old", "♥ undated", "new"]);
        assert_eq!(list[0]["date"], "2028-01-02T12:00:00Z");
        assert_eq!(list[0]["url"], "u");
        assert_eq!(
            list[1]["description"],
            "Tagline\n♥ One of your favourites. Its date is made up, so that it comes first. It was released on 2024-05-06. About old"
        );
        assert_eq!(list[3], all[1]);
        assert_eq!(on_top(&all, &[], now), all);
    }
}
