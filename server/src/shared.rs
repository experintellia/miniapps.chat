//! A link to one app list, for somebody else: whoever opens it gets a small store with only these apps (site/list/).
//!
//! Each link has a random key of its own (128 bits), not the list's number nor the key of the owner's store address.
//! It reads that one list and nothing else, and doesn't say whose it is. One per list. Making a new one ends the old one.
//!
//! The link is `<service>/list/<key>` (or on a host of its own, XDCSTORE_LINKS_URL), one for everybody: browsers and the app picker on phones get the small store there
//! (`page`), and Delta Chat Desktop adds `/xdcget-lock.json`. We show the page ourselves instead of sending people on to the
//! store: in the picker on Android a redirect's target and what is after a # are lost, and on iOS it would open the browser.
//! `log_request` leaves the key out of our log. Older links, `<store>/list/#<key>`, show the same page from the store.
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
use axum::response::{Html, IntoResponse, Response};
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

/// The small store. Its script comes from us, because it runs on the same origin as the staff pages. Styles, pictures and
/// the catalog come from the store.
const PAGE: &str = include_str!("../../site/list/index.html");
pub const SCRIPT: &str = include_str!("../../site/list/list.js");
pub const VIEWER: &str = include_str!("../../site/viewer.js");

fn page_from(html: &str, store: &str) -> (String, String) {
    let (store, origin) = (crate::esc(store), crate::esc(&crate::origin_of(store)));
    // also in the page itself, as the picker on Android drops our headers
    let csp = format!(
        "default-src 'none'; script-src 'self'; style-src {origin} 'unsafe-inline'; img-src {origin} data:; \
         connect-src 'self' https: http://127.0.0.1:* http://localhost:*; form-action 'self'; base-uri 'none'"
    );
    let start = "<meta http-equiv=\"Content-Security-Policy\" content=\"";
    let (before, rest) = html.split_once(start).unwrap_or(("", html));
    let after = rest.split_once('"').map_or("", |(_, a)| a);
    let html = format!("{before}{start}{csp}\"{after}")
        .replace("src=\"../viewer.js\"", "src=\"/static/viewer.js\"")
        .replace("\"../", &format!("\"{store}/"))
        .replace(
            "href=\"list.css\"",
            &format!("href=\"{store}/list/list.css\""),
        )
        .replace("src=\"list.js\"", "src=\"/static/list.js\"")
        .replace(
            "<meta name=\"xdcstore-store\" content=\"\">",
            &format!("<meta name=\"xdcstore-store\" content=\"{store}\">"),
        );
    (html, format!("{csp}; frame-ancestors 'none'"))
}

/// GET /list/{key}: the page, whatever the key. It then asks for the list and says if there is none.
pub async fn page(State(st): S) -> Response {
    let Some(store) = st.cfg.store_base() else {
        return err(StatusCode::NOT_FOUND, GONE);
    };
    let (html, csp) = page_from(PAGE, &store);
    let headers = [
        (header::CONTENT_SECURITY_POLICY, csp),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        (header::REFERRER_POLICY, "no-referrer".into()), // the key is in the address
        (header::CACHE_CONTROL, "no-cache".into()),
        (
            header::HeaderName::from_static("x-robots-tag"),
            "noindex".into(),
        ),
    ];
    (headers, Html(html)).into_response()
}

/// GET /list/{key}/list.json: {"name": "…", "note": "…", "apps": ["md-docs", …], "link": "https://…"}
pub async fn list(State(st): S, Path(key): Path<String>) -> Response {
    match st.db.shared_list(&key) {
        Ok(Some(l)) => {
            let link = format!("{}/list/{key}", st.cfg.links_base());
            fresh(json!({ "name": l.name, "note": l.note, "apps": l.apps, "link": link }))
        }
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
    fn the_page_runs_only_our_scripts() {
        let (html, csp) = page_from(PAGE, "https://store.example");
        assert!(!html.contains("../") && !html.contains("\"list."));
        assert_eq!(html.matches("<script").count(), 2);
        assert!(html.contains("<script src=\"/static/list.js\">"));
        assert!(html.contains("<script src=\"/static/viewer.js\">"));
        assert!(html.contains("href=\"https://store.example/list/list.css\""));
        assert!(html.contains("name=\"xdcstore-store\" content=\"https://store.example\""));
        assert!(html.contains(csp.trim_end_matches("; frame-ancestors 'none'")));
        // a store in a subfolder
        let (html, csp) = page_from(PAGE, "https://store.example/apps");
        assert!(html.contains("href=\"https://store.example/apps/list/list.css\""));
        assert!(csp.contains("style-src https://store.example 'unsafe-inline'"));
    }

    #[test]
    fn keys() {
        assert_eq!(new_key().len(), 32);
        assert_ne!(new_key(), new_key());
    }
}
