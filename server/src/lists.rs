//! App lists people make: a name, a note and apps in an order of their own. Private: only their owner can read them, and
//! whoever has the store address that the owner made (address.rs) or the link that shares a list (shared.rs). They are in
//! no export, and staff only see a shared list that somebody reported.
//!
//! Changes say what to do (add, remove, a new order) instead of sending a whole list, so two devices don't undo each other.

use crate::AppState;
use crate::auth::SignedIn;
use crate::db::{ListEdit, clean_text};
use crate::ratings::{err, valid_app_id};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;

/// Lists per account.
pub const MAX_LISTS: usize = 20;
/// Apps per list.
pub const MAX_APPS: usize = 100;
/// Longest name and note, in characters.
const NAME_MAX: usize = 60;
const NOTE_MAX: usize = 200;

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct List {
    pub id: i64,
    pub name: String,
    pub note: String,
    pub apps: Vec<String>,
    /// The key of the link that shares it (see shared.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// Moderators turned the link off, and there can't be another one.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub blocked: bool,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Change {
    name: Option<String>,
    note: Option<String>,
    add: Vec<String>,
    remove: Vec<String>,
    /// The apps in their new order. Apps of the list that aren't in it follow at the end.
    order: Option<Vec<String>>,
}

impl Change {
    /// What to save, or what is wrong with it.
    fn checked(self) -> Result<ListEdit, String> {
        let name = match self.name {
            Some(n) => {
                let n = clean_text(&n.replace(['\r', '\n'], " "), usize::MAX);
                if n.is_empty() {
                    return Err("Please give the list a name.".into());
                }
                if n.chars().count() > NAME_MAX {
                    return Err(format!("A name can have up to {NAME_MAX} characters."));
                }
                Some(n)
            }
            None => None,
        };
        let note = self.note.map(|n| clean_text(&n, usize::MAX));
        if note.as_ref().is_some_and(|n| n.chars().count() > NOTE_MAX) {
            return Err(format!("A note can have up to {NOTE_MAX} characters."));
        }
        let order = self.order.unwrap_or_default();
        if [&self.add, &self.remove, &order]
            .iter()
            .any(|ids| ids.len() > MAX_APPS)
        {
            return Err(full());
        }
        // no catalog check: apps may leave the store and come back
        if !self.add.iter().all(|a| valid_app_id(a)) {
            return Err("That is not an app.".into());
        }
        Ok(ListEdit {
            name,
            note,
            add: self.add,
            remove: self.remove,
            order,
        })
    }
}

fn full() -> String {
    format!("A list can have up to {MAX_APPS} apps.")
}

/// What every call answers: {"version": 3, "lists": [{"id": 1, "name": "…", "note": "", "apps": ["md-docs", …], "link"?: "key", "blocked"?: true}], "links": what a link begins with},
/// after making a list also its number as "made".
pub fn state(st: &AppState, user_id: i64, made: Option<i64>) -> Response {
    match st.db.lists(user_id) {
        Ok((version, lists)) => {
            let mut body =
                json!({ "version": version, "lists": lists, "links": st.cfg.links_base() });
            if let Some(id) = made {
                body["made"] = id.into();
            }
            Json(body).into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/lists
pub async fn get(State(st): State<Arc<AppState>>, SignedIn(u): SignedIn) -> Response {
    state(&st, u.id, None)
}

/// POST /api/lists {"name": "…", "note"?: "…", "add"?: [ids]}
pub async fn make(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Json(mut c): Json<Change>,
) -> Response {
    if let Some(r) = too_many(&st, u.id) {
        return r;
    }
    c.name.get_or_insert_default(); // it needs one
    let edit = match c.checked() {
        Ok(e) => e,
        Err(e) => return err(StatusCode::UNPROCESSABLE_ENTITY, e),
    };
    match st.db.make_list(u.id, &edit, MAX_LISTS) {
        Ok(Some(id)) => {
            st.live.wake(u.id);
            state(&st, u.id, Some(id))
        }
        Ok(None) => err(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("You can have up to {MAX_LISTS} lists."),
        ),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// PUT /api/lists/{id} {"name"?, "note"?, "add"?: [ids], "remove"?: [ids], "order"?: [ids]}
pub async fn change(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(id): Path<i64>,
    Json(c): Json<Change>,
) -> Response {
    if let Some(r) = too_many(&st, u.id) {
        return r;
    }
    let edit = match c.checked() {
        Ok(e) => e,
        Err(e) => return err(StatusCode::UNPROCESSABLE_ENTITY, e),
    };
    match st.db.change_list(u.id, id, &edit, MAX_APPS) {
        Ok(Some(true)) => {
            st.live.wake(u.id);
            state(&st, u.id, None)
        }
        Ok(Some(false)) => err(StatusCode::UNPROCESSABLE_ENTITY, full()),
        Ok(None) => err(StatusCode::NOT_FOUND, "This list doesn't exist anymore."),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// DELETE /api/lists/{id}: also fine if it is gone already
pub async fn delete(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(id): Path<i64>,
) -> Response {
    if let Some(r) = too_many(&st, u.id) {
        return r;
    }
    match st.db.delete_list(u.id, id) {
        Ok(()) => {
            st.live.wake(u.id);
            state(&st, u.id, None)
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn too_many(st: &AppState, user_id: i64) -> Option<Response> {
    (!st.limits.lists.take(Some(user_id))).then(|| {
        err(
            StatusCode::TOO_MANY_REQUESTS,
            "That's a lot of changes. Try again in a while.",
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texts_are_checked() {
        let named = |n: &str| Change {
            name: Some(n.into()),
            ..Default::default()
        };
        let name = |n: &str| named(n).checked().map(|e| e.name.unwrap());
        assert_eq!(name("  For\nGrandma\u{202E} ").unwrap(), "For Grandma");
        assert!(name(" \u{200E} ").is_err());
        assert!(name(&"ä".repeat(NAME_MAX)).is_ok());
        assert!(name(&"ä".repeat(NAME_MAX + 1)).is_err());
        let note = |n: String| Change {
            note: Some(n),
            ..Default::default()
        };
        assert_eq!(
            note("a\n\n\n\nb ".into()).checked().unwrap().note.unwrap(),
            "a\n\nb"
        );
        assert!(note("x".repeat(NOTE_MAX + 1)).checked().is_err());
        let add = |id: &str| Change {
            add: vec![id.into()],
            ..Default::default()
        };
        assert!(add("md-docs").checked().is_ok());
        assert!(add("<b>").checked().is_err());
    }
}
