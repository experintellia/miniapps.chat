//! Registering a GitHub App for a fork, with GitHub's app-manifest flow:
//! the operator signs in as reviewer, opens /setup/github-app, GitHub creates the app with
//! exactly the permissions the service needs, and the callback shows the app id, private key
//! and webhook secret once, to be put in the environment. Nothing is stored here.

use crate::util::{bad, random_token, ApiError, ApiResult};
use crate::{page, S};
use axum::{
    extract::State,
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

const STATE_COOKIE: &str = "xs_setup_state";

/// Same gate as the reviewer API.
fn reviewer(s: &S, method: &Method, headers: &HeaderMap) -> ApiResult<()> {
    crate::review::require(s, method, headers)
}

pub async fn setup_page(State(s): State<S>, headers: HeaderMap) -> Response {
    if reviewer(&s, &Method::GET, &headers).is_err() {
        return Redirect::to("/review/login").into_response();
    }
    page(include_str!("../web/setup.html"))
}

/// GitHub redirects here after creating the app. The page itself holds nothing; its script
/// trades the code for the credentials with a same-site request that carries the session.
pub async fn callback_page() -> Response {
    crate::page(include_str!("../web/setup.html"))
}

#[derive(Deserialize)]
pub struct ManifestReq {
    /// Organisation that should own the app; empty for the signed-in user's account.
    #[serde(default)]
    org: String,
    #[serde(default)]
    name: String,
}

pub async fn manifest(State(s): State<S>, method: Method, headers: HeaderMap, Json(r): Json<ManifestReq>) -> ApiResult<Response> {
    reviewer(&s, &method, &headers)?;
    if !r.org.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(bad("Organisation names have letters, digits and dashes."));
    }
    let base = &s.cfg.public_url;
    let name = if r.name.trim().is_empty() { "xdc store submissions".to_string() } else { r.name.trim().chars().take(34).collect() };
    let manifest = json!({
        "name": name,
        "url": base,
        "hook_attributes": { "url": format!("{base}/webhook"), "active": true },
        "redirect_url": format!("{base}/setup/github-app/callback"),
        "public": false,
        // keep in step with forge::github::TOKEN_PERMISSIONS
        "default_permissions": { "contents": "write", "pull_requests": "write", "actions": "read", "metadata": "read" },
        "default_events": ["pull_request", "workflow_run"],
    });
    let state = random_token(16);
    let web = match &s.cfg.forge {
        crate::config::ForgeConfig::GitHub(g) => g.web_url.clone(),
        _ => "https://github.com".into(),
    };
    let action = if r.org.is_empty() {
        format!("{web}/settings/apps/new?state={state}")
    } else {
        format!("{web}/organizations/{}/settings/apps/new?state={state}", r.org)
    };
    // Lax, so it comes back with GitHub's redirect
    let cookie = format!("{STATE_COOKIE}={state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800{}",
        if s.cfg.secure_cookies() { "; Secure" } else { "" });
    Ok(([(header::SET_COOKIE, cookie)], Json(json!({ "action": action, "manifest": manifest.to_string() }))).into_response())
}

#[derive(Deserialize)]
pub struct Convert {
    code: String,
    state: String,
}

pub async fn convert(State(s): State<S>, method: Method, headers: HeaderMap, Json(c): Json<Convert>) -> ApiResult<Json<Value>> {
    reviewer(&s, &method, &headers)?;
    let cookie_state = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|c| c.trim().split_once('='))
        .find(|(k, _)| *k == STATE_COOKIE)
        .map(|(_, v)| v.to_string())
        .unwrap_or_default();
    if cookie_state.is_empty() || !crate::util::ct_eq(&cookie_state, &c.state) {
        return Err(bad("This setup link doesn't belong to your session. Start again from /setup/github-app."));
    }
    if !c.code.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        return Err(bad("Bad code."));
    }
    let api = match &s.cfg.forge {
        crate::config::ForgeConfig::GitHub(g) => g.api_url.clone(),
        _ => "https://api.github.com".into(),
    };
    let res = reqwest::Client::new()
        .post(format!("{api}/app-manifests/{}/conversions", c.code))
        .header("User-Agent", "xdc-store-server")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(anyhow::Error::from)?;
    if !res.status().is_success() {
        return Err(ApiError(StatusCode::BAD_GATEWAY, format!("GitHub answered {}. The code is valid for one hour and works once.", res.status())));
    }
    let v: Value = res.json().await.map_err(anyhow::Error::from)?;
    Ok(Json(json!({
        "id": v["id"], "slug": v["slug"], "html_url": v["html_url"], "owner": v["owner"]["login"],
        "pem": v["pem"], "webhook_secret": v["webhook_secret"],
    })))
}
