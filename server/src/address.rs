//! The personal store address, for where nobody can sign in: Delta Chat's app picker on Android, which turns every
//! request into a plain GET, and Delta Chat Desktop, which only loads a list of apps (docs/delta-chat-xdc-handling.md).
//!
//! It holds a long random key of its own. Whoever has it can read the account's favourites and nothing else: not whose
//! they are, and it can't change or sign in to anything. One per account. Making a new one ends the old one. The key is
//! saved as it is, so the store can show the address again. Somebody with an old backup could therefore read later
//! favourites too, until the key is replaced; backups are kept for 7 days.
//!
//! - Phones open `<store>/#my=<key>`. What is after the # never reaches the store's server; the store asks us.
//! - Desktop gets `<service>/my/<key>` and adds `/xdcget-lock.json`, so there the key is part of the path. `log_request`
//!   leaves it out of our log.

use crate::AppState;
use crate::auth::{self, SignedIn};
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

/// The favourites behind a key. While syncing is off, the service has none.
fn favourites(st: &AppState, key: &str) -> Result<Vec<String>, Response> {
    match st.db.address_favourites(key) {
        Ok(Some(apps)) => Ok(apps),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, GONE)),
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, e)),
    }
}

/// GET /my/{key}/favourites.json: {"apps": ["md-docs", …]}, for the store on a phone
pub async fn list(State(st): S, Path(key): Path<String>) -> Response {
    match favourites(&st, &key) {
        Ok(apps) => {
            let body = Json(json!({ "apps": apps }));
            ([(header::CACHE_CONTROL, "no-store")], body).into_response()
        }
        Err(res) => res,
    }
}

/// GET /my/{key}/xdcget-lock.json: the store's list for Delta Chat Desktop, with the favourites only. Desktop sorts by
/// release date, so they can't be put on top of the others. Without any favourites it is the whole list.
pub async fn desktop(State(st): S, Path(key): Path<String>) -> Response {
    let favs = match favourites(&st, &key) {
        Ok(f) => f,
        Err(res) => return res,
    };
    let Some(all) = st.catalog.desktop().await else {
        return err(
            StatusCode::SERVICE_UNAVAILABLE,
            "The list of apps can't be loaded right now.",
        );
    };
    let body = Json(only(&all, &favs));
    ([(header::CACHE_CONTROL, "no-store")], body).into_response()
}

fn only(all: &[Value], favs: &[String]) -> Vec<Value> {
    let mine: Vec<Value> = all
        .iter()
        .filter(|a| {
            a["app_id"]
                .as_str()
                .is_some_and(|id| favs.iter().any(|f| f == id))
        })
        .cloned()
        .collect();
    // also if all of them left the store
    if mine.is_empty() { all.to_vec() } else { mine }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_gets_the_favourites_or_everything() {
        let all = [json!({"app_id": "a"}), json!({"app_id": "b"})];
        let ids = |favs: &[&str]| {
            let favs: Vec<String> = favs.iter().map(|f| f.to_string()).collect();
            only(&all, &favs)
                .iter()
                .map(|a| a["app_id"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(ids(&["b", "left-the-store"]), ["b"]);
        assert_eq!(ids(&[]), ["a", "b"]);
        assert_eq!(ids(&["left-the-store"]), ["a", "b"]);
    }
}
