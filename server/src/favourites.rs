//! Favourites that follow an account from device to device. Private: only their owner can read them, and whoever has
//! the store address that the owner made; they
//! are in no export and on no staff page. Stored as plain app ids per account, in the order they were added,
//! so the personal store address (address.rs) can show them.
//!
//! Syncing is a setting of the account, on by default. Turning it off deletes the favourites here; the
//! store keeps the copy on the device.

use crate::AppState;
use crate::auth::SignedIn;
use crate::ratings::{err, valid_app_id};
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

/// Favourites per account, and ids per change.
pub const MAX: usize = 1000;

#[derive(Deserialize)]
pub struct Change {
    #[serde(default)]
    add: Vec<String>,
    #[serde(default)]
    remove: Vec<String>,
}

#[derive(Deserialize)]
pub struct Setting {
    sync: bool,
}

/// What every call answers: {"sync": true, "version": 12, "apps": ["md-docs", …]}
fn state(st: &AppState, user_id: i64) -> Response {
    match st.db.favourites(user_id) {
        Ok((sync, version, apps)) => {
            Json(json!({ "sync": sync, "version": version, "apps": apps })).into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/favourites
pub async fn get(State(st): State<Arc<AppState>>, SignedIn(u): SignedIn) -> Response {
    state(&st, u.id)
}

/// POST /api/favourites {"add": [ids], "remove": [ids]}: changes instead of the whole list, so two devices
/// don't undo each other. While syncing is off nothing is saved, and the answer says so.
pub async fn change(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Json(mut c): Json<Change>,
) -> Response {
    if c.add.len() > MAX || c.remove.len() > MAX {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "too many favourites");
    }
    if let Some(r) = too_many(&st, u.id) {
        return r;
    }
    // no catalog check: apps may leave the store and come back. Ids that can't be an app are left out, so
    // one broken entry on a device doesn't block the rest.
    c.add.retain(|a| valid_app_id(a));
    match st.db.change_favourites(u.id, &c.add, &c.remove, MAX) {
        Ok(true) => {
            st.live.wake(u.id);
            state(&st, u.id)
        }
        Ok(false) => err(StatusCode::UNPROCESSABLE_ENTITY, "too many favourites"),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// PUT /api/favourites {"sync": bool}: off also deletes the saved favourites.
pub async fn setting(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Json(s): Json<Setting>,
) -> Response {
    if let Some(r) = too_many(&st, u.id) {
        return r;
    }
    match st.db.set_favourites_sync(u.id, s.sync) {
        Ok(()) => {
            st.live.wake(u.id);
            state(&st, u.id)
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn too_many(st: &AppState, user_id: i64) -> Option<Response> {
    (!st.limits.favourites.take(Some(user_id))).then(|| {
        err(
            StatusCode::TOO_MANY_REQUESTS,
            "That's a lot of changes. Try again in a while.",
        )
    })
}
