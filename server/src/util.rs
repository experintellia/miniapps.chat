use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use rand::RngCore;
use sha2::{Digest, Sha256};

/// Error answered as `{"error": "..."}`. Messages are meant for the person using the page.
pub struct ApiError(pub StatusCode, pub String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "error": self.1 }))).into_response()
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        tracing::error!("{e:#}");
        ApiError(StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong on the server. Please try again later.".into())
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

pub fn bad(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

pub fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "Not found.".into())
}

pub fn random_token(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn sha256_hex(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

pub fn ct_eq(a: &str, b: &str) -> bool {
    use subtle::ConstantTimeEq;
    // compare digests so the length doesn't leak either
    Sha256::digest(a.as_bytes()).ct_eq(&Sha256::digest(b.as_bytes())).into()
}

/// "https://x.example:8443/path" -> "https://x.example:8443"
pub fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split('/').next()?;
    (!host.is_empty()).then(|| format!("{scheme}://{host}"))
}

/// Host (with port) of an origin, for comparing with the Host header.
pub fn origin_host(origin: &str) -> Option<String> {
    origin.split_once("://").map(|(_, h)| h.trim_end_matches('/').to_string()).filter(|h| !h.is_empty())
}

/// YYYY-MM-DD for a unix time (UTC).
pub fn date(unix: i64) -> String {
    // Howard Hinnant's days-to-civil
    let z = unix.div_euclid(86400) + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Text from the form, made safe to put in a PR body or comment: markdown is escaped and
/// @mentions / #references can't ping people or link issues.
pub fn md_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '|' | '~' | '!' => {
                out.push('\\');
                out.push(c);
            }
            '@' | '#' => {
                out.push(c);
                out.push('\u{200B}');
            }
            '\r' => {}
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(1_797_465_600), "2026-12-17");
    }
    #[test]
    fn mentions_are_broken() {
        assert!(!md_text("hi @octocat #1").contains("@o"));
        assert_eq!(md_text("[x](y)"), "\\[x\\](y)");
    }
    #[test]
    fn origins() {
        assert_eq!(origin_of("https://cdn.example/a/b").as_deref(), Some("https://cdn.example"));
        assert_eq!(origin_of("/monaco"), None);
        assert_eq!(origin_host("http://127.0.0.1:8081").as_deref(), Some("127.0.0.1:8081"));
    }
}
