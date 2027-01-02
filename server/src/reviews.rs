//! Written reviews and their moderation.
//!
//! Someone who rated an app can write a review of it. It is published (in the static export) only
//! after a moderator approved it; editing sends it back to the queue. Readers can report a published
//! review, which puts it in front of a moderator again. Moderators see the account's server, age, post
//! count and review history next to each review.

use crate::AppState;
use crate::auth::{Moderator, RecentReviewer, Reviewer, SignedIn};
use crate::db::{Moderated, Queue, REJECT_REASONS, REPORT_REASONS, Role, clean_text};
use crate::ratings::{err, not_in_store, valid_app_id};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

pub const MAX_BODY: usize = 2000;

#[derive(Deserialize)]
pub struct Write {
    stars: u8,
    body: String,
}

/// PUT /api/reviews/{app} {"stars", "body"}: the rating and the review together.
pub async fn put(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(app): Path<String>,
    Json(w): Json<Write>,
) -> Response {
    if !valid_app_id(&app) {
        return err(StatusCode::BAD_REQUEST, "unknown app");
    }
    if !(1..=5).contains(&w.stars) {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "Pick 1 to 5 stars.");
    }
    let body = clean_text(&w.body, MAX_BODY);
    if body.chars().count() < 3 {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "Write a few words.");
    }
    if let Some(r) = not_in_store(&st, &app).await {
        return r;
    }
    if !st.limits.reviews.take(Some(u.id)) {
        return err(
            StatusCode::TOO_MANY_REQUESTS,
            "That's a lot of reviews today. Try again tomorrow.",
        );
    }
    let saved = st
        .db
        .rate(&u, &app, w.stars)
        .and_then(|()| st.db.save_review(u.id, &app, &body));
    match saved {
        Ok(id) => {
            st.export.dirty(); // the rating changed; an edit waits, and an earlier approved version stays in the store
            Json(json!({ "id": id, "status": "pending" })).into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// DELETE /api/reviews/{app}: delete your review (your rating stays).
pub async fn delete(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(app): Path<String>,
) -> Response {
    match st.db.delete_review(u.id, &app) {
        Ok(_) => {
            st.export.dirty();
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/reviews/mine: your reviews with their moderation status.
pub async fn mine(State(st): State<Arc<AppState>>, SignedIn(u): SignedIn) -> Response {
    match st.db.my_reviews(u.id) {
        Ok(r) => Json(json!({ "reviews": r })).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct Report {
    reason: String,
}

/// POST /api/reviews/{id}/report {"reason"}
pub async fn report(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(id): Path<i64>,
    Json(r): Json<Report>,
) -> Response {
    if !REPORT_REASONS.contains(&r.reason.as_str()) {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "unknown reason");
    }
    if !st.limits.reports.take(Some(u.id)) {
        return err(StatusCode::TOO_MANY_REQUESTS, "Too many reports today.");
    }
    match st.db.report(id, u.id, &r.reason) {
        Ok(true) => Json(json!({ "reported": true })).into_response(),
        Ok(false) => err(StatusCode::NOT_FOUND, "no such review"),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// POST /api/reviews/{id}/helpful {"on": bool}
#[derive(Deserialize)]
pub struct Helpful {
    on: bool,
}

pub async fn helpful(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Path(id): Path<i64>,
    Json(h): Json<Helpful>,
) -> Response {
    if !st.limits.ratings.take(Some(u.id)) {
        return err(StatusCode::TOO_MANY_REQUESTS, "Try again in a while.");
    }
    match st.db.set_helpful(id, u.id, h.on) {
        Ok(true) => {
            st.export.dirty();
            Json(json!({ "id": id, "helpful": h.on })).into_response()
        }
        Ok(false) => err(StatusCode::NOT_FOUND, "no such review"),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/helpful/mine: ids of the reviews you found helpful.
pub async fn my_helpful(State(st): State<Arc<AppState>>, SignedIn(u): SignedIn) -> Response {
    match st.db.my_helpful(u.id) {
        Ok(ids) => Json(json!({ "reviews": ids })).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct Settings {
    show_handle: Option<bool>,
    /// The name on your reviews; "" for Anonymous. It goes with the next review you write or edit, which a
    /// moderator reads first, so published reviews keep the name they were approved with.
    nickname: Option<String>,
}

/// Longest name on reviews, in characters.
const NICKNAME_MAX: usize = 60;

/// PUT /api/me {"show_handle"?: bool, "nickname"?: string}: link your Fediverse profile from your published
/// reviews, and the name they show.
pub async fn settings(
    State(st): State<Arc<AppState>>,
    SignedIn(u): SignedIn,
    Json(s): Json<Settings>,
) -> Response {
    if let Some(n) = &s.nickname {
        let n: String = n.chars().filter(|c| crate::shown_char(*c)).collect();
        // "Anonymous" in any spelling is Anonymous: without a link to the account
        let n = if crate::db::is_anonymous(&n) {
            ""
        } else {
            n.trim()
        };
        if n.chars().count() > NICKNAME_MAX {
            return err(
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("A name can have up to {NICKNAME_MAX} characters."),
            );
        }
        if let Err(e) = st.db.set_nickname(u.id, n) {
            return err(StatusCode::INTERNAL_SERVER_ERROR, e);
        }
    }
    if let Some(on) = s.show_handle {
        if let Err(e) = st.db.set_show_handle(u.id, on) {
            return err(StatusCode::INTERNAL_SERVER_ERROR, e);
        }
        // the link shows on reviews that are already published
        st.export.dirty();
    }
    Json(json!({
        "show_handle": st.db.show_handle(u.id).unwrap_or(false),
        "nickname": st.db.nickname(u.id).ok().flatten(),
    }))
    .into_response()
}

// ---------- moderation (cookie sessions on this service only, see auth.rs) ----------

#[derive(Deserialize)]
pub struct QueueQuery {
    #[serde(default)]
    status: String,
    /// How many reviews (at most 200). 0 for just the counts.
    limit: Option<i64>,
    /// Everything that waits from this account. Without it, the waiting list has only the first few of each person.
    user: Option<i64>,
}

/// GET /api/moderation/queue?status=waiting|reported|decided[&limit=n], or ?user=id
pub async fn queue(
    State(st): State<Arc<AppState>>,
    Moderator(m): Moderator,
    Query(q): Query<QueueQuery>,
) -> Response {
    let which = match q.status.as_str() {
        "reported" => Queue::Reported,
        "decided" => Queue::Decided,
        _ => Queue::Waiting,
    };
    let list = match q.limit.unwrap_or(200).clamp(0, 200) {
        0 => Ok(vec![]),
        _ if q.user.is_some() => st
            .db
            .waiting_of(q.user.unwrap_or_default(), MAX_AT_ONCE, m.id),
        n => st.db.queue(which, n, m.id),
    };
    let list = list.map(|mut l| {
        // the store's own name looks official too
        let store = st.cfg.store_name.to_lowercase();
        for r in &mut l {
            r.author.name_warning |= r.author.name.to_lowercase().contains(&store);
        }
        l
    });
    let counts = st.db.queue_counts();
    match (list, counts) {
        (Ok(l), Ok((waiting, reported))) => Json(json!({
            "reviews": l, "counts": { "waiting": waiting, "reported": reported, "lists": st.db.reported_lists_count().unwrap_or(0) },
            "reasons": REJECT_REASONS, "store": st.cfg.store_origins.first(),
            // nobody else can moderate: own reviews and reports about them are this moderator's too
            "alone": st.db.other_staff(m.id).map(|n| n == 0).unwrap_or(false),
        }))
        .into_response(),
        (Err(e), _) | (_, Err(e)) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/moderation/apps: names and icons, so the team pages don't show bare ids. An icon's address is
/// made complete with the store's own; icons from elsewhere are left out (the pages' CSP blocks them too).
pub async fn apps(State(st): State<Arc<AppState>>, Moderator(_): Moderator) -> Response {
    let store = st.cfg.store_origins.first();
    let list = st.catalog.apps().await.unwrap_or_default();
    let apps: serde_json::Map<_, _> = list
        .iter()
        .map(|(id, a)| {
            let icon = a
                .icon
                .as_deref()
                .zip(store)
                .and_then(|(i, s)| store_url(s, i));
            (id.clone(), json!({ "name": a.name, "icon": icon }))
        })
        .collect();
    Json(json!({ "apps": apps })).into_response()
}

/// `path` on the store at `origin`, or None if it leads somewhere else.
pub fn store_url(origin: &str, path: &str) -> Option<String> {
    let base = reqwest::Url::parse(origin).ok()?;
    let url = base.join(path).ok()?;
    (url.origin() == base.origin()).then(|| url.into())
}

/// How many reviews of one person are listed and decided at once.
const MAX_AT_ONCE: i64 = 1000;

#[derive(Deserialize)]
pub struct Decide {
    /// "approve", "reject", or "reopen" (undo your last decision on it)
    action: String,
    /// The review's updated_at as the moderator saw it (with `public`: public_at). If it changed since, nothing happens.
    updated_at: i64,
    reason: Option<String>,
    note: Option<String>,
    /// From the reported list: the decision is about the version the store shows, not a waiting edit.
    #[serde(default)]
    public: bool,
}

/// POST /api/moderation/reviews/{id} {"action", "updated_at", "reason"?, "note"?}
pub async fn decide(
    State(st): State<Arc<AppState>>,
    Moderator(m): Moderator,
    Path(id): Path<i64>,
    Json(d): Json<Decide>,
) -> Response {
    // Reviewers may decide on their own reviews (the card marks them), moderators may not. Reports about your
    // own review are for others, unless there is nobody else.
    let alone = match st.db.other_staff(m.id) {
        Ok(n) => n == 0,
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let own = (m.role == Role::Reviewer, alone);
    let approve = match d.action.as_str() {
        "approve" => true,
        "reject" => false,
        "reopen" => {
            let done = st.db.reopen(id, m.id, d.updated_at, own);
            return decided(&st, id, &d.action, m.id, done);
        }
        _ => {
            return err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "action must be approve, reject or reopen",
            );
        }
    };
    let reason = if approve {
        None
    } else {
        match d.reason.as_deref() {
            Some(r) if REJECT_REASONS.contains(&r) => Some(r),
            _ => return err(StatusCode::UNPROCESSABLE_ENTITY, "pick a reason"),
        }
    };
    let note = d
        .note
        .as_deref()
        .map(|n| clean_text(n, 500))
        .filter(|n| !n.is_empty());
    let done = st.db.moderate(
        id,
        m.id,
        d.updated_at,
        approve,
        d.public,
        own,
        reason,
        note.as_deref(),
    );
    decided(&st, id, &d.action, m.id, done)
}

#[derive(Deserialize)]
pub struct DecideAll {
    /// "reject", or "reopen" (undo it)
    action: String,
    /// The reviews the moderator saw, each with its updated_at.
    reviews: Vec<Seen>,
    reason: Option<String>,
    note: Option<String>,
}

#[derive(Deserialize)]
pub struct Seen {
    id: i64,
    updated_at: i64,
}

/// POST /api/moderation/users/{id}/reviews {"action", "reviews": [{"id", "updated_at"}], "reason"?, "note"?}:
/// turn down what one person has waiting, or undo that. Answers with the numbers it was `done` for; the others
/// changed since the moderator loaded them and stay as they are.
pub async fn decide_all(
    State(st): State<Arc<AppState>>,
    Moderator(m): Moderator,
    Path(author): Path<i64>,
    Json(d): Json<DecideAll>,
) -> Response {
    if d.reviews.len() as i64 > MAX_AT_ONCE {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "too many at once");
    }
    let own = match st.db.other_staff(m.id) {
        Ok(n) => (m.role == Role::Reviewer, n == 0),
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let seen: Vec<_> = d.reviews.iter().map(|r| (r.id, r.updated_at)).collect();
    let done = match (d.action.as_str(), d.reason.as_deref()) {
        ("reopen", _) => st.db.reopen_rejected(author, &seen, m.id, own),
        ("reject", Some(r)) if REJECT_REASONS.contains(&r) => {
            let note = d.note.as_deref().map(|n| clean_text(n, 500));
            let note = note.as_deref().filter(|n| !n.is_empty());
            st.db.reject_waiting(author, &seen, m.id, own, r, note)
        }
        ("reject", _) => return err(StatusCode::UNPROCESSABLE_ENTITY, "pick a reason"),
        _ => {
            return err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "action must be reject or reopen",
            );
        }
    };
    match done {
        Ok(done) => {
            st.export.dirty();
            tracing::info!(
                "{} reviews of account {author} {} by account {}",
                done.len(),
                d.action,
                m.id
            );
            Json(json!({ "done": done })).into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn decided(
    st: &AppState,
    id: i64,
    action: &str,
    by: i64,
    done: anyhow::Result<Moderated>,
) -> Response {
    match done {
        Ok(Moderated::Done(status)) => {
            st.export.dirty();
            tracing::info!("review {id} {action} by account {by}"); // account numbers, no names or handles in the log
            Json(json!({ "id": id, "status": status })).into_response()
        }
        Ok(Moderated::NotFound) => err(StatusCode::NOT_FOUND, "no such review"),
        Ok(Moderated::Changed) => err(
            StatusCode::CONFLICT,
            "This review changed since you opened it. Reload to see it as it is now.",
        ),
        Ok(Moderated::Own) => err(
            StatusCode::FORBIDDEN,
            "That's your own review. Another moderator decides on it (reviewers may publish their own, but reports about it are for others).",
        ),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct UsersQuery {
    #[serde(default)]
    q: String,
}

/// GET /api/moderation/users?q=…: people with a role, or a search. Reviewers only.
pub async fn users(
    State(st): State<Arc<AppState>>,
    Reviewer(_): Reviewer,
    Query(q): Query<UsersQuery>,
) -> Response {
    match st.db.users(q.q.trim(), 50) {
        Ok(u) => {
            // who still has to add a passkey: until then, their sign-in alone is enough to add one
            let since = st.cfg.staff_passkeys.then(|| st.db.passkeys_since());
            let since = since.and_then(Result::ok);
            Json(json!({ "users": u, "passkeys": since })).into_response()
        }
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct SetRole {
    role: String,
}

/// POST /api/moderation/users/{id}/role {"role": "user"|"moderator"|"reviewer"}. Reviewers only, and
/// not for themselves (so nobody locks the last reviewer out by accident).
pub async fn set_role(
    State(st): State<Arc<AppState>>,
    RecentReviewer(r): RecentReviewer,
    Path(id): Path<i64>,
    Json(s): Json<SetRole>,
) -> Response {
    if id == r.id {
        return err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "You can't change your own role.",
        );
    }
    let role = match s.role.as_str() {
        "user" => Role::User,
        "moderator" => Role::Moderator,
        "reviewer" => Role::Reviewer,
        _ => return err(StatusCode::UNPROCESSABLE_ENTITY, "unknown role"),
    };
    match st.db.set_role(id, role) {
        Ok(true) => {
            tracing::info!(
                "account {id} is now {} (by account {})",
                role.as_str(),
                r.id
            );
            // The server's configuration (XDCSTORE_REVIEWERS / XDCSTORE_MODERATORS) gives its role back
            // at every sign-in; say so instead of pretending the change sticks.
            let configured = st
                .db
                .user(id)
                .ok()
                .flatten()
                .and_then(|u| st.cfg.configured_role(&u.identity))
                .filter(|c| *c != role);
            Json(json!({ "id": id, "role": role, "configured_role": configured })).into_response()
        }
        Ok(false) => err(StatusCode::NOT_FOUND, "no such person"),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}
