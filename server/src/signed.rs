//! Requests signed by a phone, for the store inside Delta Chat on Android. Delta Chat loads everything there itself: as a
//! GET without our headers, and it keeps the address and the answer for weeks and writes the address into its log. So a token
//! can't be sent, and nothing secret may be in an address or an answer.
//!
//! Instead, the store makes a key pair that can't be read out of the phone's web view, one per sign-in:
//!
//! 1. `GET /api/signin/open?key=…&kind=…` opens a sign-in with a typed code (login/handoff.rs) for the public half.
//! 2. `GET /api/signed?key=…&call=…&sig=…` is a request: `call` is base64url JSON `{"n", "t", "m", "p", "b"}` with a number that
//!    counts up, the time, and the method, path and body to call here. The first one brings the typed code.
//!
//! What can be called is in `may`: reading favourites and lists, and signing out. Nothing else can be read or changed.
//! Every answer has status 200 and says the real one inside, because Delta Chat hides answers with another status.

use crate::auth::{self, SignedBy};
use crate::db::{Role, SignedRequest, now};
use crate::limits::ClientIp;
use crate::login::handoff::{By, Start, begin, broken, no, who};
use crate::{AppState, store_api};
use axum::Json;
use axum::body::Body;
use axum::extract::{ConnectInfo, Query, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use serde::Deserialize;
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::sync::Arc;
use tower::ServiceExt;

type S = State<Arc<AppState>>;

/// How far a request's time may be off. One that never got here could otherwise be sent by whoever finds it in a log.
const MAX_AGE: u64 = 10 * 60;
/// Also below what proxies take (nginx: 8 KB for the whole line).
const MAX_CALL: usize = 4000;
const MAX_ANSWER: usize = 4 << 20;

/// Only what the store shows of the account. `p` has no query and nothing encoded, as it has to be one of these.
fn may(m: &str, p: &str) -> bool {
    matches!(
        (m, p),
        ("GET", "/api/me" | "/api/favourites" | "/api/lists") | ("POST", "/api/logout")
    )
}

/// The app sends none of these. A browser does, and any website could make its visitors open sign-ins with a plain link or
/// picture, each from an address of its own.
fn from_a_browser(h: &HeaderMap) -> bool {
    h.contains_key(header::ORIGIN)
        || h.contains_key(header::REFERER)
        || h.keys().any(|k| k.as_str().starts_with("sec-fetch-"))
}

fn only_the_app() -> Response {
    no(
        StatusCode::FORBIDDEN,
        "This is only for the store inside Delta Chat.",
    )
}

/// A P-256 public key as WebCrypto's "raw" export, in the one way to write it.
fn public_key(key: &str) -> Option<Vec<u8>> {
    let raw = B64.decode(key).ok()?;
    (raw.len() == 65 && raw[0] == 4).then_some(raw)
}

/// What the store signs: for this service and nothing else that uses such a key.
fn signed_text(st: &AppState, key: &str, call: &str) -> String {
    format!(
        "xdcstore signed request 1\n{}\n{key}\n{call}",
        st.cfg.base_url()
    )
}

/// The name of a key's session. Not a hash alone: the key is no secret, and no token may ever fit.
fn session_id(key: &str) -> String {
    format!("signed:{}", auth::hash(key))
}

/// `res` as the store gets it: {"status", "body", "now"}.
async fn packed(res: Response) -> Response {
    let status = res.status().as_u16();
    let body = axum::body::to_bytes(res.into_body(), MAX_ANSWER).await;
    let body: Value = body
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Value::Null);
    let all = Json(json!({ "status": status, "body": body, "now": now() }));
    ([(header::CACHE_CONTROL, "no-store")], all).into_response()
}

#[derive(Deserialize)]
pub struct Open {
    key: String,
    kind: String,
    instance: Option<String>,
}

/// GET /api/signin/open: answers {"url"}, the address to open for the sign-in.
pub async fn open(st: S, ip: ClientIp, headers: HeaderMap, Query(q): Query<Open>) -> Response {
    let start = Start {
        kind: q.kind,
        instance: q.instance,
    };
    let res = if from_a_browser(&headers) {
        only_the_app()
    } else if public_key(&q.key).is_none() {
        no(StatusCode::UNPROCESSABLE_ENTITY, "not a key")
    } else {
        match begin(&st, ip, &start, By::Key(&q.key)).await {
            Ok(url) => Json(json!({ "url": url })).into_response(),
            Err(res) => res,
        }
    };
    packed(res).await
}

#[derive(Deserialize)]
pub struct Signed {
    key: String,
    call: String,
    sig: String,
}

#[derive(Deserialize)]
struct Call {
    /// Counts up, so that a request works once.
    n: i64,
    /// Seconds since 1970.
    t: i64,
    m: String,
    p: String,
    #[serde(default)]
    b: Value,
}

/// GET /api/signed
pub async fn call(State(st): S, Query(q): Query<Signed>, req: Request) -> Response {
    let (parts, _) = req.into_parts();
    packed(answer(&st, &q, parts).await).await
}

/// The request in `q`, if its signature is right.
fn checked(st: &AppState, q: &Signed) -> Option<Call> {
    if q.call.len() > MAX_CALL {
        return None;
    }
    let (key, sig) = (public_key(&q.key)?, B64.decode(&q.sig).ok()?);
    use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey};
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, key)
        .verify(signed_text(st, &q.key, &q.call).as_bytes(), &sig)
        .ok()?;
    let call: Call = serde_json::from_slice(&B64.decode(&q.call).ok()?).ok()?;
    // numbers JavaScript can count
    (0..1 << 53).contains(&call.n).then_some(call)
}

/// The store tries once more with the right time and a higher number.
fn again(counter: i64) -> Response {
    let body = json!({ "error": "Please try again.", "counter": counter });
    (StatusCode::CONFLICT, Json(body)).into_response()
}

async fn answer(st: &Arc<AppState>, q: &Signed, parts: Parts) -> Response {
    if from_a_browser(&parts.headers) {
        return only_the_app();
    }
    // before anything else: whoever finds the key in a log must not use up the tries for a code
    let Some(call) = checked(st, q) else {
        return no(StatusCode::FORBIDDEN, "not signed");
    };
    if now().abs_diff(call.t) > MAX_AGE {
        return again(0);
    }
    let id = session_id(&q.key);
    if (call.m.as_str(), call.p.as_str()) == ("POST", "/api/signin/finish") {
        let code = call.b["code"].as_str().unwrap_or_default();
        let user = match who(st, By::Key(&q.key), code).await {
            Ok(u) => u,
            Err(res) => return res,
        };
        return match auth::start_signed_session(st, &user, &id) {
            Ok(()) => Json(json!({})).into_response(),
            Err(e) => broken(e),
        };
    }
    if !may(&call.m, &call.p) {
        return no(
            StatusCode::FORBIDDEN,
            "That doesn't work inside Delta Chat. Please open the store in your browser.",
        );
    }
    let user = match st.db.signed_request(&id, call.n) {
        Ok(SignedRequest::New(u)) => u,
        Ok(SignedRequest::Used(counter)) => return again(counter),
        Ok(SignedRequest::SignedOut) => {
            return no(StatusCode::UNAUTHORIZED, "sign in first");
        }
        Err(e) => return broken(e),
    };
    if call.p == "/api/logout" {
        return match st.db.delete_session(&id) {
            Ok(()) => StatusCode::NO_CONTENT.into_response(),
            Err(e) => broken(e),
        };
    }
    // the same handlers as for a token, and nobody from the team: this can't show that it is them
    let user = crate::db::User {
        role: Role::User,
        ..*user
    };
    let mut inner = Request::new(Body::empty());
    // where it comes from, for the limits (see ClientIp). Nothing else: no cookie, no token
    if let Some(peer) = parts.extensions.get::<ConnectInfo<SocketAddr>>() {
        inner.extensions_mut().insert(*peer);
    }
    for v in parts.headers.get_all("x-forwarded-for") {
        inner.headers_mut().append("x-forwarded-for", v.clone());
    }
    // `may` knows only methods and paths that parse
    *inner.method_mut() = call.m.parse().unwrap_or_default();
    *inner.uri_mut() = call.p.parse().unwrap_or_default();
    inner.extensions_mut().insert(SignedBy(user));
    let router = store_api(st.clone()).with_state(st.clone());
    match router.oneshot(inner).await {
        Ok(res) if res.status() == StatusCode::OK => {
            let body = axum::body::to_bytes(res.into_body(), MAX_ANSWER).await;
            match body.map(|b| serde_json::from_slice(&b)) {
                Ok(Ok(all)) => Json(shown(&call.p, all)).into_response(),
                _ => broken(anyhow::anyhow!("no JSON from {}", call.p)),
            }
        }
        Ok(res) => res,
        Err(never) => match never {},
    }
}

/// Only what the store shows, as Delta Chat keeps answers for weeks: nothing that identifies the account better than its
/// name, and no key of a shared list.
fn shown(path: &str, mut all: Value) -> Value {
    let only = |v: &mut Value, names: &[&str]| {
        if let Some(o) = v.as_object_mut() {
            o.retain(|k, _| names.contains(&k.as_str()));
        }
    };
    match path {
        "/api/me" => only(&mut all, &["name", "handle"]),
        "/api/favourites" => only(&mut all, &["sync", "apps"]),
        _ => {
            only(&mut all, &["lists"]);
            for l in all["lists"].as_array_mut().into_iter().flatten() {
                only(l, &["id", "name", "note", "apps"]);
            }
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_reading_and_signing_out() {
        for p in ["/api/me", "/api/favourites", "/api/lists"] {
            assert!(may("GET", p));
            for m in ["POST", "PUT", "DELETE", "get", "HEAD"] {
                assert!(!may(m, p), "{m} {p}");
            }
        }
        assert!(may("POST", "/api/logout"));
        for p in [
            "/api/logout",
            "/api/address",
            "/api/open",
            "/api/signed",
            "/api/me/",
            "/api/me?x",
            "/api/%6de",
            "/api/lists/1",
            "/api/x/../me",
            "//api/me",
        ] {
            assert!(!may("GET", p), "{p}");
        }
    }

    #[test]
    fn answers_hold_only_what_is_shown() {
        let me =
            json!({ "id": 1, "name": "Ann", "handle": null, "identity": "dc:x", "role": "user" });
        assert_eq!(
            shown("/api/me", me),
            json!({ "name": "Ann", "handle": null })
        );
        let lists = json!({ "version": 2, "lists": [{ "id": 3, "name": "a", "note": "", "apps": [], "link": "key" }] });
        assert_eq!(
            shown("/api/lists", lists),
            json!({ "lists": [{ "id": 3, "name": "a", "note": "", "apps": [] }] })
        );
    }

    #[test]
    fn a_key_is_written_in_one_way() {
        let mut raw = [7u8; 65];
        raw[0] = 4;
        let key = B64.encode(raw);
        assert_eq!(public_key(&key).unwrap(), raw);
        assert!(public_key(&format!("{key}=")).is_none());
        assert!(public_key(&B64.encode(&raw[..64])).is_none());
        raw[0] = 2;
        assert!(public_key(&B64.encode(raw)).is_none());
        // 65 bytes leave bits over in the last letter, which have to be 0
        let mut other = key.clone();
        other.replace_range(key.len() - 1.., "d");
        assert!(public_key(&other).is_none());
    }
}
