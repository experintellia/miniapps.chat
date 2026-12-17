//! Serves a submitted app's files to the reviewer's emulator.
//!
//! The reviewer page loads each peer in an `<iframe sandbox="allow-scripts ...">` without
//! `allow-same-origin`, so the app runs in an opaque origin: it can't read the reviewer's
//! cookies or call the reviewer API, even when served from the same host. With SANDBOX_ORIGIN
//! set to another host it doesn't even share a site. Like in a messenger, the app may only load
//! its own files: the CSP blocks every other address.

use crate::S;
use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};

const SHIM: &str = include_str!("../web/emulator-shim.js");

pub fn mime(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    let ext = p.rsplit('.').next().unwrap_or_default();
    match ext {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "txt" | "md" | "toml" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn with_headers(s: &S, mut res: Response) -> Response {
    let own = if s.cfg.sandbox_origin.is_empty() { s.cfg.public_url.clone() } else { s.cfg.sandbox_origin.clone() };
    let csp = format!(
        "default-src {own} data: blob:; script-src {own} 'unsafe-inline' 'unsafe-eval' blob:; style-src {own} 'unsafe-inline'; \
         img-src {own} data: blob:; media-src {own} data: blob:; font-src {own} data:; connect-src {own} data: blob:; \
         worker-src {own} blob:; frame-src {own} blob: data:; form-action 'none'; base-uri 'none'; frame-ancestors {}",
        s.cfg.public_url
    );
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&csp) {
        h.insert(header::CONTENT_SECURITY_POLICY, v);
    }
    // the app runs in an opaque origin, so its own fetches of its files are cross-origin
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    h.insert("cross-origin-resource-policy", HeaderValue::from_static("cross-origin"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}

/// Put the emulator's webxdc stand-in first in every HTML page, before the app's own scripts.
fn inject(html: &str, id: &str, peer: &str) -> String {
    let tag = format!("<script src=\"/sandbox/{id}/{peer}/__emulator/webxdc.js\"></script>");
    let lower = html.to_ascii_lowercase();
    for marker in ["<head>", "<head "] {
        if let Some(i) = lower.find(marker) {
            let end = i + lower[i..].find('>').unwrap_or(0) + 1;
            return format!("{}{tag}{}", &html[..end], &html[end..]);
        }
    }
    format!("{tag}{html}")
}

pub async fn serve(State(s): State<S>, Path((id, peer, path)): Path<(String, String, String)>) -> Response {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) || !["1", "2"].contains(&peer.as_str()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let path = if path.is_empty() || path.ends_with('/') { format!("{path}index.html") } else { path };
    // messengers serve their own webxdc.js; so does the emulator, wherever the app asks for it
    if path == "__emulator/webxdc.js" || path == "webxdc.js" || path.ends_with("/webxdc.js") {
        return with_headers(&s, ([(header::CONTENT_TYPE, "text/javascript; charset=utf-8")], SHIM).into_response());
    }
    let Ok(data) = std::fs::read(s.submission_dir(&id).join("app.xdc")) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let file = match crate::xdc::read_file(&data, &path, 64 * 1024 * 1024) {
        Ok(Some(f)) => f,
        _ => return with_headers(&s, StatusCode::NOT_FOUND.into_response()),
    };
    let ty = mime(&path);
    let body = if ty.starts_with("text/html") { inject(&String::from_utf8_lossy(&file), &id, &peer).into_bytes() } else { file };
    with_headers(&s, ([(header::CONTENT_TYPE, ty)], body).into_response())
}

#[cfg(test)]
mod tests {
    #[test]
    fn injects_after_head() {
        let out = super::inject("<!doctype html><html><HEAD lang=x><script src=webxdc.js></script>", "ab", "1");
        assert!(out.starts_with("<!doctype html><html><HEAD lang=x><script src=\"/sandbox/ab/1/__emulator/webxdc.js\">"));
    }
}
