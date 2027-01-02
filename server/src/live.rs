//! The live connection: one open request per device, over which the service says that one of the account's lists
//! changed, so the other devices show it right away. Favourites and the lists people make (all of them as one)
//! use it; another one needs a version in the database, a field in `Versions` and a `wake` after each change.
//!
//! Only version numbers go over it, never what is in a list: the store compares them with what it has and gets
//! the list the normal way. So a lost message does no harm, and nothing has to be sent twice after a reconnect.
//!
//! An open connection costs a little memory and, every `BEAT`, one small read. That read also ends connections
//! whose sign-in is over, and finds changes another process made (while a deploy replaces this one). Nothing is
//! written per connection; who is connected, and from which address, is only in memory and only until it ends.

use crate::db::{Db, SessionKind};
use crate::limits::ClientIp;
use crate::ratings::err;
use crate::{AppState, auth};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::sse::{Event, Sse};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use std::collections::HashMap;
use std::convert::Infallible;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;

/// Connections per account. A phone that changes networks can leave some behind for a few minutes.
const PER_ACCOUNT: usize = 10;
/// Connections per network address, or one person with many accounts could take every place. Roomy, because a
/// school or a mobile network can share one address.
const PER_ADDRESS: usize = 40;
/// Proxies close a connection that is silent for a minute (nginx).
const BEAT: Duration = Duration::from_secs(25);

/// The version of each list of an account. It grows with every change.
#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Versions {
    pub favourites: i64,
    pub lists: i64,
}

pub struct Live {
    /// Connections overall; 0 turns this off.
    max: usize,
    open: Mutex<Open>,
    stop: watch::Sender<bool>,
}

#[derive(Default)]
struct Open {
    total: usize,
    accounts: HashMap<i64, watch::Sender<()>>,
    addresses: HashMap<IpAddr, usize>,
}

impl Live {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            open: Mutex::default(),
            stop: watch::Sender::new(false),
        }
    }

    /// Something of this account changed: its connections look what.
    pub fn wake(&self, user_id: i64) {
        if let Some(a) = self.open.lock().unwrap().accounts.get(&user_id) {
            a.send_replace(());
        }
    }

    /// End all connections, or the service would wait for them when it stops.
    pub fn stop(&self) {
        self.stop.send_replace(true);
    }

    fn join(self: &Arc<Self>, user_id: i64, ip: Option<IpAddr>) -> Option<Connection> {
        let mut open = self.open.lock().unwrap();
        let mine = open
            .accounts
            .get(&user_id)
            .map_or(0, |a| a.receiver_count());
        let here = ip.and_then(|ip| open.addresses.get(&ip)).copied();
        if open.total >= self.max || mine >= PER_ACCOUNT || here.unwrap_or(0) >= PER_ADDRESS {
            return None;
        }
        open.total += 1;
        if let Some(ip) = ip {
            *open.addresses.entry(ip).or_default() += 1;
        }
        let woken = open.accounts.entry(user_id).or_default().subscribe();
        Some(Connection {
            live: self.clone(),
            user_id,
            ip,
            woken,
            stop: self.stop.subscribe(),
        })
    }
}

/// Counted as long as it exists.
struct Connection {
    live: Arc<Live>,
    user_id: i64,
    ip: Option<IpAddr>,
    woken: watch::Receiver<()>,
    stop: watch::Receiver<bool>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        let mut open = self.live.open.lock().unwrap();
        open.total -= 1;
        if let Some(ip) = self.ip
            && let Some(n) = open.addresses.get_mut(&ip)
        {
            *n -= 1;
            if *n == 0 {
                open.addresses.remove(&ip);
            }
        }
        // the last one: `woken` itself still counts here
        if open
            .accounts
            .get(&self.user_id)
            .is_some_and(|a| a.receiver_count() <= 1)
        {
            open.accounts.remove(&self.user_id);
        }
    }
}

/// What the next message is, or None when the connection has to end.
async fn next(
    db: &Db,
    token: &str,
    c: &mut Connection,
    sent: &mut Option<Versions>,
) -> Option<Event> {
    loop {
        let mut beat = false;
        if sent.is_some() {
            tokio::select! {
                _ = c.woken.changed() => {}
                _ = tokio::time::sleep(BEAT) => beat = true,
                _ = c.stop.wait_for(|s| *s) => return None,
            }
        }
        // None: signed out, ran out, or the account is gone
        let now = db.versions(token).ok().flatten()?;
        if sent.as_ref() != Some(&now) {
            let e = Event::default().json_data(&now).ok()?;
            *sent = Some(now);
            return Some(e);
        }
        if beat {
            return Some(Event::default().comment(""));
        }
    }
}

/// GET /api/live with the store token: server-sent events, `data: {"favourites": 12, "lists": 3}`, at once and after every
/// change. 503 when there are too many connections: the store then looks now and then instead.
pub async fn connect(
    State(st): State<Arc<AppState>>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
) -> Response {
    let token = auth::bearer_token(&headers).map(|t| auth::hash(&t));
    let user = token
        .as_deref()
        .and_then(|t| st.db.session_user(t, SessionKind::Store).ok().flatten());
    let (Some(token), Some(user)) = (token, user) else {
        return err(StatusCode::UNAUTHORIZED, "sign in first");
    };
    let Some(c) = st.live.join(user.id, ip) else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "too many live connections");
    };
    let events =
        futures_util::stream::unfold((st, token, c, None), |(st, token, mut c, mut sent)| async {
            let e = next(&st.db, &token, &mut c, &mut sent).await?;
            Some((Ok::<_, Infallible>(e), (st, token, c, sent)))
        });
    (
        [
            // no-transform: a proxy that compresses would hold messages back, and need memory for each connection
            (header::CACHE_CONTROL, "no-store, no-transform"),
            (header::HeaderName::from_static("x-accel-buffering"), "no"),
        ],
        Sse::new(events),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counted_and_forgotten() {
        let live = Arc::new(Live::new(PER_ACCOUNT + 1));
        let mut ann: Vec<_> = (0..PER_ACCOUNT)
            .map(|_| live.join(1, None).unwrap())
            .collect();
        assert!(live.join(1, None).is_none(), "enough for one account");
        let bo = live.join(2, None).unwrap();
        assert!(live.join(3, None).is_none(), "enough overall");
        ann.pop();
        live.wake(1);
        live.wake(9);
        assert!(ann.iter().all(|c| c.woken.has_changed().unwrap()));
        assert!(!bo.woken.has_changed().unwrap(), "somebody else's change");
        drop((ann, bo));
        let open = live.open.lock().unwrap();
        assert!(open.total == 0 && open.accounts.is_empty());
    }

    #[test]
    fn many_accounts_of_one_address() {
        let live = Arc::new(Live::new(PER_ADDRESS + 9));
        let ip = |s: &str| Some(s.parse().unwrap());
        let (here, there) = (ip("192.0.2.1"), ip("192.0.2.2"));
        let mut all: Vec<_> = (0..PER_ADDRESS as i64)
            .map(|user| live.join(user, here).unwrap())
            .collect();
        assert!(
            live.join(99, here).is_none(),
            "a fresh account, the same address"
        );
        assert!(live.join(99, there).is_some());
        all.pop();
        assert!(live.join(99, here).is_some(), "a place is free again");
        drop(all);
        assert!(
            live.open.lock().unwrap().addresses.is_empty(),
            "no address is kept"
        );
    }

    #[tokio::test]
    async fn messages() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@a.example", "Ann", crate::db::Role::User)
            .unwrap();
        db.create_session("t", ann.id, SessionKind::Store, 60)
            .unwrap();
        let live = Arc::new(Live::new(9));
        let (mut c, mut sent) = (live.join(ann.id, None).unwrap(), None);
        let first = next(&db, "t", &mut c, &mut sent).await;
        assert!(
            first.is_some()
                && sent
                    == Some(Versions {
                        favourites: 1,
                        lists: 1
                    })
        );
        // several changes at once are one message
        for app in ["a", "b"] {
            db.change_favourites(ann.id, &[app.into()], &[], 9).unwrap();
            live.wake(ann.id);
        }
        assert!(next(&db, "t", &mut c, &mut sent).await.is_some());
        assert_eq!(
            sent,
            Some(Versions {
                favourites: 3,
                lists: 1
            })
        );
        assert!(!c.woken.has_changed().unwrap());
        // signed out
        db.delete_session("t").unwrap();
        live.wake(ann.id);
        assert!(next(&db, "t", &mut c, &mut sent).await.is_none());
        // the service stops
        db.create_session("t", ann.id, SessionKind::Store, 60)
            .unwrap();
        live.stop();
        assert!(next(&db, "t", &mut c, &mut sent).await.is_none());
    }
}
