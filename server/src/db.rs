//! SQLite storage. One file, no server. People, sessions, review decisions and the OAuth apps this
//! service registered on Fediverse servers; ratings and reviews join them (see issue #24 for the order).

use crate::lists::List;
use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

/// What someone may do. One login for everybody; the role decides which tools they see.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Rates and reviews apps.
    User,
    /// Moderates written reviews.
    Moderator,
    /// Reviews app submissions in the store.
    Reviewer,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Moderator => "moderator",
            Role::Reviewer => "reviewer",
        }
    }
    pub fn parse(s: &str) -> Role {
        match s {
            "moderator" => Role::Moderator,
            "reviewer" => Role::Reviewer,
            _ => Role::User,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct User {
    pub id: i64,
    /// Stable login identity, e.g. "dc:<openpgp fingerprint>" or "fedi:@name@instance".
    pub identity: String,
    pub name: String,
    pub role: Role,
    /// Where the account lives: a Fediverse domain, or "deltachat".
    pub instance: String,
    /// When the account was created on its server (Unix time), if the server says.
    pub account_created_at: Option<i64>,
    /// Posts on its server at the last login, if the server says.
    pub post_count: Option<i64>,
}

/// What a login found out about someone. Only identity, no passwords and no tokens are kept.
pub struct Profile<'a> {
    pub identity: &'a str,
    pub name: &'a str,
    pub instance: &'a str,
    pub account_created_at: Option<i64>,
    pub post_count: Option<i64>,
}

/// A session is either a browser cookie on this service (review and moderation pages), or a token the
/// static store keeps and sends as `Authorization: Bearer` (rating and reviewing).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SessionKind {
    Cookie,
    /// A cookie session from a login that can't prove which browser it belongs to (MiAuth): never staff.
    LimitedCookie,
    Store,
}

/// A session with everything that decides what it may do (see auth.rs).
pub struct Session {
    pub hash: String,
    pub user: User,
    pub kind: SessionKind,
    pub from_store: bool,
    pub created_at: i64,
    pub expires_at: i64,
    pub passkey_at: Option<i64>,
    /// The passkey used then is one that opens the team pages.
    pub passkey_team: bool,
    /// The device checked the person then (PIN, fingerprint, screen lock).
    pub passkey_checked: bool,
    pub backup_at: Option<i64>,
    /// It began with a passkey alone, not with Delta Chat or the Fediverse.
    pub by_passkey: bool,
    pub browser: Option<String>,
}

pub struct PasskeyRow {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    pub used_at: Option<i64>,
    pub data: String,
    /// Can sign in by itself, without the account being known first. None: not known.
    pub alone: Option<bool>,
    /// Opens the team pages.
    pub team: bool,
}

const USER_COLS: &str =
    "u.id, u.identity, u.name, u.role, u.instance, u.account_created_at, u.post_count";

fn user_row(r: &rusqlite::Row) -> rusqlite::Result<User> {
    Ok(User {
        id: r.get(0)?,
        identity: r.get(1)?,
        name: r.get(2)?,
        role: Role::parse(&r.get::<_, String>(3)?),
        instance: r.get(4)?,
        account_created_at: r.get(5)?,
        post_count: r.get(6)?,
    })
}

pub struct Db(Mutex<Connection>);

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  identity TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'reviewer')),
  instance TEXT NOT NULL DEFAULT '',
  account_created_at INTEGER,
  post_count INTEGER,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER,
  -- 1 while the role comes from XDCSTORE_REVIEWERS / _MODERATORS, so taking someone off those lists
  -- takes the role away again; 0 for roles given in the moderation UI, which stay.
  role_from_config INTEGER NOT NULL DEFAULT 0,
  -- show the Fediverse handle next to published reviews; off by default (moderators always see it)
  show_handle INTEGER NOT NULL DEFAULT 0,
  -- the name on their reviews: NULL = not chosen (their Delta Chat or Fediverse name), '' = Anonymous
  nickname TEXT,
  -- save this person's favourites here, so they are the same on every device; off also deletes them
  favourites_sync INTEGER NOT NULL DEFAULT 1,
  -- grows with every change of the favourites or that setting (see live.rs)
  favourites_version INTEGER NOT NULL DEFAULT 1,
  -- grows with every change of the app lists (see live.rs)
  lists_version INTEGER NOT NULL DEFAULT 1,
  -- the key of the personal store address (see address.rs), NULL: there is none
  address_key TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'cookie' CHECK (kind IN ('cookie', 'limited', 'store')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
-- OAuth apps this service registered on Mastodon-compatible servers, one per server and callback URL.
CREATE TABLE IF NOT EXISTS fedi_apps (
  instance TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (instance, redirect_uri)
);
-- Passkeys (passkeys.rs); data is the public key as webauthn-rs keeps it.
CREATE TABLE IF NOT EXISTS passkeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cred_id TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
-- Hashes of login codes already taken (the Delta Chat bot would accept them again).
CREATE TABLE IF NOT EXISTS used_codes (
  hash TEXT PRIMARY KEY,
  used_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY,
  pr INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  app_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'request_changes')),
  screenshots TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS decisions_pr ON decisions(pr);
-- One star rating per account per app. Next to the stars it keeps what was known about the account when
-- it voted (its server, and its age and post count as of its latest sign-in), so spam can be weighed
-- later. No IP addresses.
CREATE TABLE IF NOT EXISTS ratings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  instance TEXT NOT NULL,
  account_created_at INTEGER,
  post_count INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, app_id)
);
-- with the stars, so that the averages need only the index
CREATE INDEX IF NOT EXISTS ratings_app_stars ON ratings(app_id, stars);
DROP INDEX IF EXISTS ratings_app;
-- Favourite apps, in the order they were added (rowid). Only their owner sees them.
CREATE TABLE IF NOT EXISTS favourites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  PRIMARY KEY (user_id, app_id)
);
-- App lists people make (lists.rs): `apps` is a JSON array of app ids in the owner's order. Numbers are never given
-- out twice, so a page opened before a delete can't change another list.
CREATE TABLE IF NOT EXISTS lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  apps TEXT NOT NULL DEFAULT '[]',
  -- the key of the link that shares it (see shared.rs), NULL: there is none
  link_key TEXT,
  -- moderators turned the link off
  link_blocked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lists_user ON lists(user_id);
-- How often a shared list was reported, by reason, until a moderator decides. Nobody knows by whom.
CREATE TABLE IF NOT EXISTS list_reports (
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (list_id, reason)
);
-- Written reviews, one per account per app. Nothing is public until a moderator approved it; editing
-- sends it back to the queue, and until the edit is approved the store keeps showing the approved version
-- (pub_*). body/status/author_name/updated_at are always the latest text and its moderation.
CREATE TABLE IF NOT EXISTS reviews (
  -- AUTOINCREMENT: an id is never given out twice, so a page opened before a delete can't mark, report or
  -- moderate another review that got the old id
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reason TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  moderated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  moderated_at INTEGER,
  -- the author's name when they wrote this text: moderators see it and it is what gets published, so a
  -- name changed later (names come from the Fediverse or Delta Chat at every sign-in) needs a new review
  author_name TEXT NOT NULL DEFAULT '',
  UNIQUE (user_id, app_id)
);
CREATE INDEX IF NOT EXISTS reviews_status ON reviews(status, updated_at);
CREATE INDEX IF NOT EXISTS reviews_app ON reviews(app_id);
-- the newest decisions, for moderators
CREATE INDEX IF NOT EXISTS reviews_decided ON reviews(moderated_at);
-- Helpful votes on published reviews, one per reader. Also a trust signal: real people interact.
CREATE TABLE IF NOT EXISTS helpful (
  review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (review_id, user_id)
);
CREATE INDEX IF NOT EXISTS helpful_user ON helpful(user_id);
-- Reports of published reviews by readers. Open (resolved_at NULL) until a moderator decided on the
-- review again; resolved_at is then that decision's moderated_at, so Undo can reopen them. Editing the
-- review deletes its reports: they were about the old text.
CREATE TABLE IF NOT EXISTS reports (
  review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  PRIMARY KEY (review_id, user_id)
);
CREATE TABLE IF NOT EXISTS downloads (
  app_id TEXT NOT NULL,
  day INTEGER NOT NULL, -- days since 1970-01-01, UTC
  count INTEGER NOT NULL,
  PRIMARY KEY (app_id, day)
) WITHOUT ROWID;
-- Who may manage an app on the developer pages, and how they showed that it is theirs (see claims.rs).
CREATE TABLE IF NOT EXISTS app_owners (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  proof TEXT NOT NULL CHECK (proof IN ('profile', 'repository', 'reviewer', 'submission')),
  -- where the proof was found, such as github.com/owner/repo
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, app_id)
);
CREATE INDEX IF NOT EXISTS app_owners_app ON app_owners(app_id);
-- The code each account has to place with its source code. One at a time, for a week.
CREATE TABLE IF NOT EXISTS claim_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Claims a reviewer has to decide, because there was no automatic proof.
CREATE TABLE IF NOT EXISTS claim_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  note TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'granted', 'declined')),
  -- asked again after a no
  again INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, app_id)
);
-- Apps where a reviewer ended a claim. From then on only a reviewer gives them to anybody, also after the account
-- was deleted, so this names no account.
CREATE TABLE IF NOT EXISTS claims_closed (app_id TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
-- The accounts they were taken from.
CREATE TABLE IF NOT EXISTS claims_taken (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  PRIMARY KEY (user_id, app_id)
);
-- Which account sent which pull request. state is 'open' until the forge says otherwise.
CREATE TABLE IF NOT EXISTS submissions (
  pr INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_update INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'merged', 'closed', 'withdrawn')),
  created_at INTEGER NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  entry TEXT NOT NULL DEFAULT '',
  settled_at INTEGER NOT NULL DEFAULT 0,
  live_at INTEGER
);
CREATE INDEX IF NOT EXISTS submissions_user ON submissions(user_id);
-- The website and donation link of a developer's page (see links.rs): what is public (live_at set), what waits for a
-- reviewer (sent_at set), and the last no with its note. At most one row per account is public.
CREATE TABLE IF NOT EXISTS developer_links (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account TEXT NOT NULL, -- such as github.com/owner, in lowercase
  website TEXT NOT NULL DEFAULT '',
  donate TEXT NOT NULL DEFAULT '',
  live_at INTEGER,
  new_website TEXT NOT NULL DEFAULT '',
  new_donate TEXT NOT NULL DEFAULT '',
  sent_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  declined_at INTEGER,
  PRIMARY KEY (user_id, account)
);
-- Sign-ins that wait for a code typed into the store (login/handoff.rs), for some minutes. Here and not in memory,
-- so that an update of the service doesn't end them. `secret`, `link` and `view` are hashes.
CREATE TABLE IF NOT EXISTS handoffs (
  secret TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  -- in the browser: waits for somebody to open the link, then has who did and the code they were shown
  link TEXT,
  view TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  code TEXT,
  -- with the login bot: our session there
  bot_cookie TEXT,
  bot_state TEXT
) WITHOUT ROWID;
-- What developers sent and no reviewer has looked at yet (waiting.rs). Nothing of it is public.
CREATE TABLE IF NOT EXISTS waiting (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_update INTEGER NOT NULL,
  -- the open pull request it changes; NULL: it makes a new one
  pr INTEGER,
  sub TEXT NOT NULL,
  -- the texts before, for a change
  before TEXT NOT NULL DEFAULT '{}',
  file TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  -- the release it was fetched from, if it wasn't uploaded
  version TEXT NOT NULL DEFAULT '',
  -- how big its screenshots are together
  shots_size INTEGER NOT NULL DEFAULT 0,
  rev TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'rejected')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, app_id)
);
";

fn kind_str(k: SessionKind) -> &'static str {
    match k {
        SessionKind::Cookie => "cookie",
        SessionKind::LimitedCookie => "limited",
        SessionKind::Store => "store",
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// What `Db::signed_request` found.
pub enum SignedRequest {
    New(Box<User>),
    /// The number was used before, or is too old. With the highest one used.
    Used(i64),
    SignedOut,
}

/// A code was typed for a sign-in (login/handoff.rs).
pub struct HandoffTry {
    /// This one included.
    pub tries: u8,
    /// Who signed in in the browser, and the right code.
    pub code: Option<(i64, String)>,
    /// Our cookie and state at the login bot, which knows the code.
    pub bot: Option<(String, String)>,
}

#[derive(Serialize)]
pub struct Decision {
    pub app_id: String,
    pub head_sha: String,
    pub decision: String,
    pub screenshots: serde_json::Value,
    pub note: String,
    pub by: String,
    pub at: i64,
}

/// Columns added after a table was first created: (table, column, definition). CREATE TABLE IF NOT
/// EXISTS leaves an existing table as it is, so a database from an older version gets them here.
const ADDED_COLUMNS: &[(&str, &str, &str)] = &[
    ("users", "instance", "TEXT NOT NULL DEFAULT ''"),
    ("users", "account_created_at", "INTEGER"),
    ("users", "post_count", "INTEGER"),
    ("users", "last_login_at", "INTEGER"),
    ("users", "role_from_config", "INTEGER NOT NULL DEFAULT 0"),
    ("users", "show_handle", "INTEGER NOT NULL DEFAULT 0"),
    ("reviews", "author_name", "TEXT NOT NULL DEFAULT ''"),
    ("users", "nickname", "TEXT"),
    ("users", "favourites_sync", "INTEGER NOT NULL DEFAULT 1"),
    ("users", "favourites_version", "INTEGER NOT NULL DEFAULT 1"),
    ("users", "lists_version", "INTEGER NOT NULL DEFAULT 1"),
    ("users", "address_key", "TEXT"),
    ("lists", "link_key", "TEXT"),
    ("lists", "link_blocked", "INTEGER NOT NULL DEFAULT 0"),
    ("reports", "resolved_at", "INTEGER"),
    // the name an app was registered under; '' (from before this column) means "register again"
    ("fedi_apps", "client_name", "TEXT NOT NULL DEFAULT ''"),
    // sessions from before store tokens were all cookie sessions
    ("sessions", "kind", "TEXT NOT NULL DEFAULT 'cookie'"),
    // the browser a session was started in (auth::BROWSER), so signing out on one side ends the other too
    ("sessions", "browser", "TEXT"),
    // only for sessions of a key on a phone that signs its requests (signed.rs), else NULL: the highest number used, and
    // a bit for each of the ones just below
    ("sessions", "counter", "INTEGER"),
    ("sessions", "counters_used", "INTEGER NOT NULL DEFAULT 0"),
    // 1: started with the public half of a phone's key, and gives a signed session, never a token
    ("handoffs", "signed", "INTEGER NOT NULL DEFAULT 0"),
    // opened from the store with a one-time code (login/open.rs)
    ("sessions", "from_store", "INTEGER NOT NULL DEFAULT 0"),
    // when a passkey, or the backup code, was last used in this session (passkeys.rs)
    ("sessions", "passkey_at", "INTEGER"),
    ("sessions", "backup_at", "INTEGER"),
    // whether the device can offer this passkey without being told whose it is, if known
    ("passkeys", "alone", "INTEGER"),
    // whether it opens the team pages (passkeys.rs). The ones from before this column were all added with a role
    ("passkeys", "team", "INTEGER NOT NULL DEFAULT 1"),
    // whether the passkey used last in this session does, and whether the session began with a passkey
    ("sessions", "passkey_team", "INTEGER NOT NULL DEFAULT 1"),
    ("sessions", "by_passkey", "INTEGER NOT NULL DEFAULT 0"),
    // whether the device checked the person then. Before this column it always did
    ("sessions", "passkey_checked", "INTEGER NOT NULL DEFAULT 1"),
    // the account's number for passkeys, which says nothing about it, and the hash of its backup code
    ("users", "passkey_handle", "TEXT"),
    ("users", "backup_hash", "TEXT"),
    // the version the store shows (NULL: nothing), and what it was before the last decision, for Undo
    ("reviews", "pub_body", "TEXT"),
    ("reviews", "pub_name", "TEXT"),
    ("reviews", "pub_at", "INTEGER"),
    ("reviews", "undo_status", "TEXT"),
    ("reviews", "undo_body", "TEXT"),
    ("reviews", "undo_name", "TEXT"),
    ("reviews", "undo_at", "INTEGER"),
    ("reviews", "undo_reason", "TEXT"),
    ("reviews", "undo_note", "TEXT"),
    // why the shown version was taken down while an edit waited (the author sees it)
    ("reviews", "down_reason", "TEXT"),
    ("reviews", "down_note", "TEXT"),
    ("claim_requests", "again", "INTEGER NOT NULL DEFAULT 0"),
    ("submissions", "url", "TEXT NOT NULL DEFAULT ''"),
    ("submissions", "entry", "TEXT NOT NULL DEFAULT ''"),
    ("submissions", "settled_at", "INTEGER NOT NULL DEFAULT 0"),
    ("submissions", "live_at", "INTEGER"),
];

/// What the developer pages keep about an account.
const DEVELOPER_TABLES: &[&str] = &[
    "app_owners",
    "claim_codes",
    "claim_requests",
    "claims_taken",
    "submissions",
    "developer_links",
    "waiting",
];
/// For INSERT … SELECT …: nothing is kept for an account that was deleted meanwhile (?1).
const ACCOUNT_EXISTS: &str =
    "WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1 AND identity NOT LIKE 'deleted:%')";

fn migrate(c: &Connection) -> Result<()> {
    let mut new_pub = false;
    for (table, col, def) in ADDED_COLUMNS {
        let has: bool = c.query_row(
            &format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1"),
            [col],
            |r| r.get::<_, i64>(0).map(|n| n > 0),
        )?;
        if !has {
            c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}"))?;
            // reviews from before author_name: their name as it is now ('' later means Anonymous)
            if (*table, *col) == ("reviews", "author_name") {
                c.execute(
                    "UPDATE reviews SET author_name = (SELECT name FROM users WHERE users.id = reviews.user_id)",
                    [],
                )?;
            }
            new_pub |= (*table, *col) == ("reviews", "pub_body");
        }
    }
    // here and not in SCHEMA: an older database gets the column only above
    c.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS users_address ON users(address_key) WHERE address_key IS NOT NULL;
         CREATE UNIQUE INDEX IF NOT EXISTS lists_link ON lists(link_key) WHERE link_key IS NOT NULL;
         CREATE UNIQUE INDEX IF NOT EXISTS users_passkey_handle ON users(passkey_handle) WHERE passkey_handle IS NOT NULL",
    )?;
    // reviews published before pub_body: their text is the published one
    if new_pub {
        c.execute(
            "UPDATE reviews SET pub_body = body, pub_name = author_name, pub_at = updated_at WHERE status = 'approved'",
            [],
        )?;
    }
    // Delta Chat profiles without a name used to get "Delta Chat " and the first 8 digits of their key, which
    // reviews published. Now they have no name, and their reviews show Anonymous.
    c.execute_batch(
        "UPDATE reviews SET author_name = '' WHERE author_name IN
           (SELECT 'Delta Chat ' || substr(identity, 4, 8) FROM users WHERE users.id = reviews.user_id AND identity LIKE 'dc:%');
         UPDATE reviews SET pub_name = '' WHERE pub_name IN
           (SELECT 'Delta Chat ' || substr(identity, 4, 8) FROM users WHERE users.id = reviews.user_id AND identity LIKE 'dc:%');
         UPDATE reviews SET undo_name = '' WHERE undo_name IN
           (SELECT 'Delta Chat ' || substr(identity, 4, 8) FROM users WHERE users.id = reviews.user_id AND identity LIKE 'dc:%');
         UPDATE users SET name = '' WHERE identity LIKE 'dc:%' AND name = 'Delta Chat ' || substr(identity, 4, 8);",
    )?;
    // what arrived while its account was being deleted
    for of_review in ["helpful", "reports"] {
        c.execute(
            &format!("DELETE FROM {of_review} WHERE review_id IN (SELECT id FROM reviews WHERE user_id IN (SELECT id FROM users WHERE identity LIKE 'deleted:%'))"),
            [],
        )?;
    }
    for table in DEVELOPER_TABLES.iter().chain(&[
        "helpful",
        "reports",
        "reviews",
        "ratings",
        "favourites",
        "lists",
    ]) {
        c.execute(
            &format!("DELETE FROM {table} WHERE user_id IN (SELECT id FROM users WHERE identity LIKE 'deleted:%')"),
            [],
        )?;
    }
    Ok(())
}

/// How often an app was downloaded (see downloads.rs).
#[derive(Debug, PartialEq, Serialize)]
pub struct Downloads {
    pub app: String,
    pub last30: i64,
    pub total: i64,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;",
        )?;
        // what was deleted before secure_delete was on, once
        if conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 1 {
            conn.execute_batch(
                "VACUUM; PRAGMA user_version = 1; PRAGMA wal_checkpoint(TRUNCATE);",
            )?;
        }
        Self::init(conn)
    }

    pub fn memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        Ok(Db(Mutex::new(conn)))
    }

    /// Find or create the user for a login identity, and refresh what the login told us.
    /// `role` is the role configuration gives them ("user" if none). It replaces the stored role; when
    /// configuration gives none, a role that came from configuration is taken away and a role given
    /// with `set_role` stays. Logging in never raises a role by itself.
    pub fn upsert_user(&self, identity: &str, name: &str, role: Role) -> Result<User> {
        self.login_user(
            &Profile {
                identity,
                name,
                instance: identity.split('@').next_back().unwrap_or(""),
                account_created_at: None,
                post_count: None,
            },
            role,
        )
    }

    pub fn login_user(&self, p: &Profile, role: Role) -> Result<User> {
        let c = self.0.lock().unwrap();
        c.execute(
            "INSERT INTO users (identity, name, role, instance, account_created_at, post_count, created_at, last_login_at, role_from_config)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8)
             ON CONFLICT(identity) DO UPDATE SET name = excluded.name, instance = excluded.instance,
               account_created_at = COALESCE(excluded.account_created_at, users.account_created_at),
               post_count = COALESCE(excluded.post_count, users.post_count),
               last_login_at = excluded.last_login_at,
               role = CASE WHEN excluded.role != 'user' THEN excluded.role
                           WHEN users.role_from_config = 1 THEN 'user'
                           ELSE users.role END,
               role_from_config = excluded.role_from_config",
            params![p.identity, p.name, role.as_str(), p.instance, p.account_created_at, p.post_count, now(), role != Role::User],
        )?;
        Ok(c.query_row(
            &format!("SELECT {USER_COLS} FROM users u WHERE u.identity = ?1"),
            [p.identity],
            user_row,
        )?)
    }

    pub fn user(&self, id: i64) -> Result<Option<User>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!("SELECT {USER_COLS} FROM users u WHERE u.id = ?1"),
            [id],
            user_row,
        )
        .optional()?)
    }

    /// People with a role, then everyone else matching `q` (name or identity), newest login first.
    pub fn users(&self, q: &str, limit: i64) -> Result<Vec<User>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!(
            "SELECT {USER_COLS} FROM users u
             WHERE (?1 = '' AND u.role != 'user') OR (?1 != '' AND (u.name LIKE '%' || ?1 || '%' OR u.identity LIKE '%' || ?1 || '%'))
             ORDER BY u.role = 'user', u.last_login_at DESC LIMIT ?2"
        ))?;
        let rows = st.query_map(params![q, limit], user_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Give someone a role by hand (moderation UI). It stays until changed again by hand; configuration
    /// still wins at their next login if it lists them.
    pub fn set_role(&self, user_id: i64, role: Role) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "UPDATE users SET role = ?1, role_from_config = 0 WHERE id = ?2",
            params![role.as_str(), user_id],
        )?;
        Ok(n == 1)
    }

    /// At startup: roles that came from configuration follow the configuration now, so taking someone
    /// off XDCSTORE_REVIEWERS / _MODERATORS ends their role right away, open sessions included.
    /// Returns how many people changed.
    pub fn apply_config_roles(&self, configured: impl Fn(&str) -> Option<Role>) -> Result<usize> {
        let c = self.0.lock().unwrap();
        let rows: Vec<(i64, String, String)> = c
            .prepare("SELECT id, identity, role FROM users WHERE role_from_config = 1")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let mut changed = 0;
        for (id, identity, role) in rows {
            let now = configured(&identity).unwrap_or(Role::User);
            if now.as_str() != role {
                c.execute(
                    "UPDATE users SET role = ?1, role_from_config = ?2 WHERE id = ?3",
                    params![now.as_str(), now != Role::User, id],
                )?;
                changed += 1;
            }
        }
        Ok(changed)
    }

    /// True the first time a code is seen, false after that.
    pub fn use_code(&self, hash: &str) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "INSERT OR IGNORE INTO used_codes (hash, used_at) VALUES (?1, ?2)",
            params![hash, now()],
        )?;
        Ok(n == 1)
    }

    /// The app registered on a server as `name`, unless it is older than `max_age` seconds: servers may forget
    /// apps, so they are registered again now and then. Also after the store was renamed, because servers show
    /// the name people registered with.
    pub fn fedi_app(
        &self,
        instance: &str,
        redirect_uri: &str,
        name: &str,
        max_age: i64,
    ) -> Result<Option<(String, String)>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT client_id, client_secret FROM fedi_apps WHERE instance = ?1 AND redirect_uri = ?2 AND created_at > ?3 AND client_name = ?4",
            params![instance, redirect_uri, now() - max_age, name],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
    }

    /// After the server said it doesn't know the app: the next login registers a new one.
    pub fn forget_fedi_app(&self, instance: &str, client_id: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "DELETE FROM fedi_apps WHERE instance = ?1 AND client_id = ?2",
            params![instance, client_id],
        )?;
        Ok(())
    }

    pub fn save_fedi_app(
        &self,
        instance: &str,
        redirect_uri: &str,
        name: &str,
        id: &str,
        secret: &str,
    ) -> Result<()> {
        self.0.lock().unwrap().execute(
            "INSERT OR REPLACE INTO fedi_apps (instance, redirect_uri, client_id, client_secret, created_at, client_name)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![instance, redirect_uri, id, secret, now(), name],
        )?;
        Ok(())
    }

    pub fn create_session(
        &self,
        token_hash: &str,
        user_id: i64,
        kind: SessionKind,
        ttl_secs: i64,
    ) -> Result<()> {
        self.create_session_in(token_hash, user_id, kind, ttl_secs, None)
    }

    /// A session started in `browser` (see auth::BROWSER).
    pub fn create_session_in(
        &self,
        token_hash: &str,
        user_id: i64,
        kind: SessionKind,
        ttl_secs: i64,
        browser: Option<&str>,
    ) -> Result<()> {
        let c = self.0.lock().unwrap();
        c.execute("DELETE FROM sessions WHERE expires_at < ?1", [now()])?;
        c.execute(
            "INSERT INTO sessions (token_hash, user_id, kind, created_at, expires_at, browser) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![token_hash, user_id, kind_str(kind), now(), now() + ttl_secs, browser],
        )?;
        Ok(())
    }

    /// Sign a browser out: the session with this hash, and every session started in the same browser (the
    /// store's and this service's pages), or in `browser` if given. Sessions on other devices stay.
    pub fn end_browser(&self, token_hash: Option<&str>, browser: Option<&str>) -> Result<()> {
        let c = self.0.lock().unwrap();
        let of_session: Option<String> = match token_hash {
            Some(h) => c
                .query_row(
                    "SELECT browser FROM sessions WHERE token_hash = ?1",
                    [h],
                    |r| r.get(0),
                )
                .optional()?
                .flatten(),
            None => None,
        };
        if let Some(h) = token_hash {
            c.execute("DELETE FROM sessions WHERE token_hash = ?1", [h])?;
        }
        for b in [of_session.as_deref(), browser].into_iter().flatten() {
            c.execute("DELETE FROM sessions WHERE browser = ?1", [b])?;
        }
        Ok(())
    }

    pub fn session_user(&self, token_hash: &str, kind: SessionKind) -> Result<Option<User>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!(
                "SELECT {USER_COLS} FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.kind = ?2 AND s.expires_at >= ?3 AND u.identity NOT LIKE 'deleted:%'"
            ),
            params![token_hash, kind_str(kind), now()],
            user_row,
        )
        .optional()?)
    }

    /// Everything about a session of any kind, or None if it ran out.
    pub fn session(&self, token_hash: &str) -> Result<Option<Session>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!(
                "SELECT {USER_COLS}, s.kind, s.from_store, s.created_at, s.expires_at, s.passkey_at, s.backup_at, s.browser, s.passkey_team, s.by_passkey, s.passkey_checked
                 FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.expires_at >= ?2 AND u.identity NOT LIKE 'deleted:%'"
            ),
            params![token_hash, now()],
            |r| {
                Ok(Session {
                    hash: token_hash.to_string(),
                    user: user_row(r)?,
                    kind: match r.get::<_, String>(7)?.as_str() {
                        "cookie" => SessionKind::Cookie,
                        "store" => SessionKind::Store,
                        _ => SessionKind::LimitedCookie,
                    },
                    from_store: r.get(8)?,
                    created_at: r.get(9)?,
                    expires_at: r.get(10)?,
                    passkey_at: r.get(11)?,
                    backup_at: r.get(12)?,
                    browser: r.get(13)?,
                    passkey_team: r.get(14)?,
                    by_passkey: r.get(15)?,
                    passkey_checked: r.get(16)?,
                })
            },
        )
        .optional()?)
    }

    /// Notes that this cookie session came from the store.
    pub fn mark_from_store(&self, token_hash: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE sessions SET from_store = 1 WHERE token_hash = ?1",
            [token_hash],
        )?;
        Ok(())
    }

    /// Ties a session to this browser value, so signing out in the store ends it too. Sessions from before
    /// these values have none.
    pub fn set_browser(&self, token_hash: &str, browser: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE sessions SET browser = ?2 WHERE token_hash = ?1",
            params![token_hash, browser],
        )?;
        Ok(())
    }

    /// Whether somebody is signed in in the store with this browser value.
    pub fn store_session_in(&self, browser: &str) -> Result<bool> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE browser = ?1 AND kind = 'store' AND expires_at >= ?2)",
            params![browser, now()],
            |r| r.get(0),
        )?)
    }

    /// After a sign-in as `user_id`: nobody else stays signed in in this browser.
    pub fn end_others_in(&self, browser: &str, user_id: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "DELETE FROM sessions WHERE browser = ?1 AND user_id != ?2",
            params![browser, user_id],
        )?;
        Ok(())
    }

    // ---------- signed requests (signed.rs) ----------

    /// `id` is the key's name there. It is no hash, so no token or cookie fits this session.
    pub fn create_signed_session(&self, id: &str, user_id: i64, ttl_secs: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "INSERT INTO sessions (token_hash, user_id, kind, created_at, expires_at, counter) VALUES (?1, ?2, ?3, ?4, ?5, 0)",
            params![id, user_id, kind_str(SessionKind::Store), now(), now() + ttl_secs],
        )?;
        Ok(())
    }

    /// Who a signed session belongs to, if its request `n` is a new one. In one go with noting `n` as used, so each
    /// counts once. Numbers may come out of order, but not by much: requests are sent at the same time.
    pub fn signed_request(&self, session: &str, n: i64) -> Result<SignedRequest> {
        let c = self.0.lock().unwrap();
        let user: Option<i64> = c
            .query_row(
                "UPDATE sessions SET
                   counters_used = CASE
                     WHEN ?2 - counter >= 62 THEN 1
                     WHEN ?2 > counter THEN ((counters_used << (?2 - counter)) | 1) & ((1 << 62) - 1)
                     ELSE counters_used | (1 << (counter - ?2)) END,
                   counter = MAX(counter, ?2)
                 WHERE token_hash = ?1 AND counter IS NOT NULL AND expires_at >= ?3
                   AND (?2 > counter OR (counter - ?2 < 62 AND counters_used & (1 << (counter - ?2)) = 0))
                 RETURNING user_id",
                params![session, n, now()],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(id) = user {
            let found = c
                .query_row(
                    &format!("SELECT {USER_COLS} FROM users u WHERE u.id = ?1 AND u.identity NOT LIKE 'deleted:%'"),
                    [id],
                    user_row,
                )
                .optional()?;
            return Ok(found.map_or(SignedRequest::SignedOut, |u| {
                SignedRequest::New(Box::new(u))
            }));
        }
        let counter = c
            .query_row(
                "SELECT counter FROM sessions WHERE token_hash = ?1 AND counter IS NOT NULL AND expires_at >= ?2",
                params![session, now()],
                |r| r.get(0),
            )
            .optional()?;
        Ok(counter.map_or(SignedRequest::SignedOut, SignedRequest::Used))
    }

    // ---------- sign-ins with a typed code (login/handoff.rs) ----------

    /// How many are open. Deletes the ones that ran out.
    pub fn handoffs(&self) -> Result<usize> {
        let c = self.0.lock().unwrap();
        c.execute("DELETE FROM handoffs WHERE until <= ?1", [now()])?;
        Ok(c.query_row("SELECT COUNT(*) FROM handoffs", [], |r| r.get(0))?)
    }

    /// A new one: for the browser with the hash of its link's id, or for the login bot with our cookie and state there.
    /// False if there is one with this secret.
    pub fn open_handoff(
        &self,
        secret: &str,
        ttl_secs: i64,
        link: Option<&str>,
        bot: Option<(&str, &str)>,
        signed: bool,
    ) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "INSERT OR IGNORE INTO handoffs (secret, until, link, bot_cookie, bot_state, signed) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![secret, now() + ttl_secs, link, bot.map(|b| b.0), bot.map(|b| b.1), signed],
        )?;
        Ok(n == 1)
    }

    /// Whether one waits for somebody to sign in with this link.
    pub fn handoff_waits(&self, link: &str) -> Result<bool> {
        Ok(self.0.lock().unwrap().query_row(
            "SELECT EXISTS (SELECT 1 FROM handoffs WHERE link = ?1 AND user_id IS NULL AND until > ?2)",
            params![link, now()],
            |r| r.get(0),
        )?)
    }

    /// Somebody signed in with the link. Only the first one counts.
    pub fn handoff_signed_in(&self, link: &str, user_id: i64, view: &str) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "UPDATE handoffs SET user_id = ?2, view = ?3 WHERE link = ?1 AND user_id IS NULL AND until > ?4",
            params![link, user_id, view, now()],
        )?;
        Ok(n == 1)
    }

    /// Sets the code, if there is none yet, and how long it is good for.
    pub fn handoff_code(&self, view: &str, code: &str, ttl_secs: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE handoffs SET code = ?2, until = ?3 WHERE view = ?1 AND code IS NULL AND until > ?4",
            params![view, code, now() + ttl_secs, now()],
        )?;
        Ok(())
    }

    /// Who signed in, and the code if they asked for it.
    pub fn handoff_seen_by(&self, view: &str) -> Result<Option<(User, Option<String>)>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!(
                "SELECT {USER_COLS}, h.code FROM handoffs h JOIN users u ON u.id = h.user_id
                 WHERE h.view = ?1 AND h.until > ?2"
            ),
            params![view, now()],
            |r| Ok((user_row(r)?, r.get(7)?)),
        )
        .optional()?)
    }

    pub fn cancel_handoff(&self, view: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("DELETE FROM handoffs WHERE view = ?1", [view])?;
        Ok(())
    }

    /// Counts a try before anything is compared. None if there is no such sign-in of this kind, or no try left.
    pub fn handoff_try(
        &self,
        secret: &str,
        max_tries: u8,
        signed: bool,
    ) -> Result<Option<HandoffTry>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "UPDATE handoffs SET tries = tries + 1 WHERE secret = ?1 AND until > ?2 AND tries < ?3 AND signed = ?4
             RETURNING tries, user_id, code, bot_cookie, bot_state",
            params![secret, now(), max_tries, signed],
            |r| {
                let (cookie, state): (Option<String>, Option<String>) = (r.get(3)?, r.get(4)?);
                Ok(HandoffTry {
                    tries: r.get(0)?,
                    code: r.get::<_, Option<i64>>(1)?.zip(r.get(2)?),
                    bot: cookie.zip(state),
                })
            },
        )
        .optional()?)
    }

    /// Ends one. True only for the first caller.
    pub fn close_handoff(&self, secret: &str) -> Result<bool> {
        let n = self
            .0
            .lock()
            .unwrap()
            .execute("DELETE FROM handoffs WHERE secret = ?1", [secret])?;
        Ok(n == 1)
    }

    pub fn keep_handoff_cookie(&self, secret: &str, cookie: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE handoffs SET bot_cookie = ?2 WHERE secret = ?1",
            params![secret, cookie],
        )?;
        Ok(())
    }

    // ---------- passkeys (passkeys.rs) ----------

    /// A passkey was used in this session. It gets a new token, so whoever else knows the old one gets nothing
    /// from it. False if the session ended meanwhile.
    pub fn passkey_used(
        &self,
        old_hash: &str,
        new_hash: &str,
        (team, checked): (bool, bool),
    ) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "UPDATE sessions SET token_hash = ?2, passkey_at = ?3, passkey_team = ?4, passkey_checked = ?5, backup_at = NULL WHERE token_hash = ?1",
            params![old_hash, new_hash, now(), team, checked],
        )?;
        Ok(n == 1)
    }

    pub fn passkeys(&self, user_id: i64) -> Result<Vec<PasskeyRow>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT id, name, created_at, used_at, data, alone, team FROM passkeys WHERE user_id = ?1 ORDER BY id",
        )?;
        let rows = st.query_map([user_id], |r| {
            Ok(PasskeyRow {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                used_at: r.get(3)?,
                data: r.get(4)?,
                alone: r.get(5)?,
                team: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// When each account got its oldest passkey for the team pages.
    pub fn passkeys_since(&self) -> Result<std::collections::HashMap<i64, i64>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT user_id, MIN(created_at) FROM passkeys WHERE team = 1 GROUP BY user_id",
        )?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The account's random number for passkeys; `new` if it has none yet.
    pub fn passkey_handle(&self, user_id: i64, new: &str) -> Result<String> {
        let c = self.0.lock().unwrap();
        c.execute(
            "UPDATE users SET passkey_handle = ?2 WHERE id = ?1 AND passkey_handle IS NULL",
            params![user_id, new],
        )?;
        Ok(c.query_row(
            "SELECT passkey_handle FROM users WHERE id = ?1",
            [user_id],
            |r| r.get(0),
        )?)
    }

    /// The account with this number for passkeys.
    pub fn by_passkey_handle(&self, handle: &str) -> Result<Option<User>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!("SELECT {USER_COLS} FROM users u WHERE u.passkey_handle = ?1 AND u.identity NOT LIKE 'deleted:%'"),
            [handle],
            user_row,
        )
        .optional()?)
    }

    /// A sign-in with the passkey `key` alone: a new session `new_hash` instead of `old_hash`, and nobody else stays
    /// signed in in this browser. The role follows the configuration like in `login_user`. None if the passkey or
    /// the account is gone meanwhile; all in one go, so no sign-in survives the removal of its passkey.
    pub fn passkey_signin(
        &self,
        (user_id, key, data): (i64, i64, &str),
        checked: bool,
        role: Role,
        (old_hash, new_hash, ttl_secs): (Option<&str>, &str, i64),
        browser: &str,
    ) -> Result<Option<User>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let team: Option<bool> = tx
            .query_row(
                "UPDATE passkeys SET data = ?3, used_at = ?4, alone = 1 WHERE id = ?2 AND user_id = ?1
                   AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND identity NOT LIKE 'deleted:%') RETURNING team",
                params![user_id, key, data, now()],
                |r| r.get(0),
            )
            .optional()?;
        let Some(team) = team else { return Ok(None) };
        tx.execute(
            "UPDATE users SET last_login_at = ?2,
               role = CASE WHEN ?3 != 'user' THEN ?3 WHEN role_from_config = 1 THEN 'user' ELSE role END,
               role_from_config = ?4 WHERE id = ?1",
            params![user_id, now(), role.as_str(), role != Role::User],
        )?;
        tx.execute(
            "DELETE FROM sessions WHERE token_hash IS ?1 OR (browser = ?2 AND user_id != ?3) OR expires_at < ?4",
            params![old_hash, browser, user_id, now()],
        )?;
        tx.execute(
            "INSERT INTO sessions (token_hash, user_id, kind, created_at, expires_at, browser, passkey_at, passkey_team, passkey_checked, by_passkey)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?4, ?7, ?8, 1)",
            params![new_hash, user_id, kind_str(SessionKind::Cookie), now(), now() + ttl_secs, browser, team, checked],
        )?;
        let user = tx.query_row(
            &format!("SELECT {USER_COLS} FROM users u WHERE u.id = ?1"),
            [user_id],
            user_row,
        )?;
        tx.commit()?;
        Ok(Some(user))
    }

    /// A passkey was used in the session `old_hash`, which goes on as `new_hash`. With `count`, it opens the team pages
    /// from now on. False if the passkey or the session is gone meanwhile.
    pub fn passkey_confirmed(
        &self,
        (user_id, key, data): (i64, i64, &str),
        (count, checked): (bool, bool),
        old_hash: &str,
        new_hash: &str,
    ) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let team: Option<bool> = tx
            .query_row(
                "UPDATE passkeys SET data = ?3, used_at = ?4, team = MAX(team, ?5) WHERE id = ?2 AND user_id = ?1 RETURNING team",
                params![user_id, key, data, now(), count],
                |r| r.get(0),
            )
            .optional()?;
        let Some(team) = team else { return Ok(false) };
        let n = tx.execute(
            "UPDATE sessions SET token_hash = ?2, passkey_at = ?3, passkey_team = ?4, passkey_checked = ?5, backup_at = NULL WHERE token_hash = ?1",
            params![old_hash, new_hash, now(), team, checked],
        )?;
        if n == 1 {
            tx.commit()?;
        }
        Ok(n == 1)
    }

    /// Adds a passkey. With `first`, only if the account has none for the team pages yet, checked and written in one
    /// go. False if it wasn't added.
    pub fn add_passkey(
        &self,
        user_id: i64,
        (cred_id, data, name): (&str, &str, &str),
        (alone, team): (Option<bool>, bool),
        first: bool,
    ) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "INSERT OR IGNORE INTO passkeys (user_id, cred_id, data, name, created_at, used_at, alone, team)
             SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?7, ?8
             WHERE ?6 = 0 OR NOT EXISTS (SELECT 1 FROM passkeys WHERE user_id = ?1 AND team = 1)",
            params![user_id, cred_id, data, name, now(), first, alone, team],
        )?;
        Ok(n == 1)
    }

    /// False if the account has no such passkey.
    pub fn rename_passkey(&self, user_id: i64, id: i64, name: &str) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "UPDATE passkeys SET name = ?3 WHERE id = ?2 AND user_id = ?1",
            params![user_id, id, name],
        )?;
        Ok(n == 1)
    }

    /// Removes a passkey: for the team never the last one that opens their pages, and with `only_others` none that does.
    /// Any session of the account may have been started with it, so they all end, except in the browser `session` is in.
    pub fn remove_passkey(
        &self,
        user_id: i64,
        id: i64,
        session: &str,
        (in_team, only_others): (bool, bool),
    ) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let n = tx.execute(
            "DELETE FROM passkeys WHERE id = ?2 AND user_id = ?1 AND (team = 0 OR NOT ?4)
               AND (team = 0 OR NOT ?3 OR (SELECT COUNT(*) FROM passkeys WHERE user_id = ?1 AND team = 1) > 1)",
            params![user_id, id, in_team, only_others],
        )?;
        if n == 1 {
            tx.execute(
                "DELETE FROM sessions WHERE user_id = ?1 AND token_hash != ?2
                   AND browser IS NOT (SELECT COALESCE(browser, 'none') FROM sessions WHERE token_hash = ?2)",
                params![user_id, session],
            )?;
            // without any passkey left, none counts as used
            tx.execute(
                "UPDATE sessions SET passkey_at = NULL
                 WHERE user_id = ?1 AND NOT EXISTS (SELECT 1 FROM passkeys WHERE user_id = ?1)",
                [user_id],
            )?;
        }
        tx.commit()?;
        Ok(n == 1)
    }

    pub fn has_backup_code(&self, user_id: i64) -> Result<bool> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT backup_hash IS NOT NULL FROM users WHERE id = ?1",
            [user_id],
            |r| r.get(0),
        )?)
    }

    pub fn set_backup_code(&self, user_id: i64, hash: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE users SET backup_hash = ?2 WHERE id = ?1",
            params![user_id, hash],
        )?;
        Ok(())
    }

    /// Uses up the backup code: this session may then add a passkey. False if the code is wrong.
    pub fn use_backup_code(&self, user_id: i64, hash: &str, session: &str) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let n = tx.execute(
            "UPDATE users SET backup_hash = NULL WHERE id = ?1 AND backup_hash = ?2",
            params![user_id, hash],
        )?;
        if n == 1 {
            tx.execute(
                "UPDATE sessions SET backup_at = ?2 WHERE token_hash = ?1",
                params![session, now()],
            )?;
        }
        tx.commit()?;
        Ok(n == 1)
    }

    /// For the server's operator (`xdcstore reset-passkeys`): takes away an account's passkeys and backup code,
    /// and signs it out everywhere. How many passkeys it had, or None if there is no such account.
    pub fn reset_passkeys(&self, identity: &str) -> Result<Option<usize>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let id: Option<i64> = tx
            .query_row(
                "SELECT id FROM users WHERE identity = ?1",
                [identity],
                |r| r.get(0),
            )
            .optional()?;
        let Some(id) = id else { return Ok(None) };
        let n = tx.execute("DELETE FROM passkeys WHERE user_id = ?1", [id])?;
        tx.execute("UPDATE users SET backup_hash = NULL WHERE id = ?1", [id])?;
        tx.execute("DELETE FROM sessions WHERE user_id = ?1", [id])?;
        tx.commit()?;
        Ok(Some(n))
    }

    pub fn delete_session(&self, token_hash: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("DELETE FROM sessions WHERE token_hash = ?1", [token_hash])?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_decision(
        &self,
        pr: u64,
        head_sha: &str,
        app_id: &str,
        user_id: i64,
        decision: &str,
        screenshots: &serde_json::Value,
        note: &str,
    ) -> Result<()> {
        self.0.lock().unwrap().execute(
            "INSERT INTO decisions (pr, head_sha, app_id, user_id, decision, screenshots, note, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![pr as i64, head_sha, app_id, user_id, decision, screenshots.to_string(), note, now()],
        )?;
        Ok(())
    }

    pub fn decisions(&self, pr: u64) -> Result<Vec<Decision>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT d.app_id, d.head_sha, d.decision, d.screenshots, d.note, COALESCE(NULLIF(u.name, ''), 'Unnamed account'), d.created_at
             FROM decisions d JOIN users u ON u.id = d.user_id WHERE d.pr = ?1 ORDER BY d.id",
        )?;
        let rows = st.query_map([pr as i64], |r| {
            Ok(Decision {
                app_id: r.get(0)?,
                head_sha: r.get(1)?,
                decision: r.get(2)?,
                screenshots: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
                note: r.get(4)?,
                by: r.get(5)?,
                at: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Add one download of `app` on `day` (days since 1970). Nothing about who it was is kept.
    pub fn count_download(&self, app: &str, day: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "INSERT INTO downloads (app_id, day, count) VALUES (?1, ?2, 1)
             ON CONFLICT(app_id, day) DO UPDATE SET count = count + 1",
            params![app, day],
        )?;
        Ok(())
    }

    /// Downloads per app, in the 30 days up to and including `today` and in total; most first.
    pub fn downloads(&self, today: i64) -> Result<Vec<Downloads>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT app_id, SUM(CASE WHEN day > ?1 - 30 THEN count ELSE 0 END) AS last30, SUM(count) AS total
             FROM downloads GROUP BY app_id ORDER BY last30 DESC, total DESC, app_id",
        )?;
        let rows = st.query_map([today], |r| {
            Ok(Downloads {
                app: r.get(0)?,
                last30: r.get(1)?,
                total: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}

/// Somebody who may manage an app, for reviewers.
#[derive(Serialize)]
pub struct Claim {
    pub app_id: String,
    pub user_id: i64,
    pub name: String,
    pub identity: String,
    pub proof: String,
    pub source: String,
    pub created_at: i64,
}

/// A claim that waits for a reviewer.
#[derive(Serialize)]
pub struct ClaimRequest {
    pub id: i64,
    pub app_id: String,
    pub user_id: i64,
    pub name: String,
    pub identity: String,
    pub note: String,
    pub created_at: i64,
    /// A reviewer said no to an earlier request of this account for the app.
    pub declined_before: bool,
    /// A reviewer took the app away from this account, or from anybody.
    pub taken_from_them: bool,
    pub taken_before: bool,
}

/// A pull request the store opened for an account.
#[derive(Clone, Debug, Serialize)]
pub struct Submission {
    pub pr: u64,
    #[serde(skip)]
    pub user_id: i64,
    pub app_id: String,
    pub name: String,
    pub is_update: bool,
    /// open, merged, closed or withdrawn
    pub state: String,
    pub created_at: i64,
    /// Its public page.
    pub url: String,
    /// For a change: how the store's list showed the app before (developer::entry).
    #[serde(skip)]
    pub entry: String,
    /// When we noticed that it was merged, closed or withdrawn.
    #[serde(skip)]
    pub settled_at: i64,
    /// Since when it is in the store; 0: nobody knows since when.
    pub live_at: Option<i64>,
}

fn submission_row(r: &rusqlite::Row) -> rusqlite::Result<Submission> {
    Ok(Submission {
        pr: r.get::<_, i64>(0)? as u64,
        user_id: r.get(1)?,
        app_id: r.get(2)?,
        name: r.get(3)?,
        is_update: r.get(4)?,
        state: r.get(5)?,
        created_at: r.get(6)?,
        url: r.get(7)?,
        entry: r.get(8)?,
        settled_at: r.get(9)?,
        live_at: r.get(10)?,
    })
}
const SUBMISSION_COLS: &str =
    "pr, user_id, app_id, name, is_update, state, created_at, url, entry, settled_at, live_at";

/// Something a developer sent that waits for a first look (waiting.rs).
#[derive(Clone, Debug, Default, Serialize)]
pub struct Waiting {
    pub id: i64,
    #[serde(skip)]
    pub user_id: i64,
    pub app_id: String,
    pub name: String,
    pub is_update: bool,
    pub pr: Option<u64>,
    #[serde(skip)]
    pub sub: Map<String, Value>,
    #[serde(skip)]
    pub before: Map<String, Value>,
    #[serde(skip)]
    pub file: String,
    pub size: i64,
    pub version: String,
    #[serde(skip)]
    pub shots_size: i64,
    #[serde(skip)]
    pub rev: String,
    /// waiting or rejected
    pub state: String,
    pub note: String,
    pub created_at: i64,
}

fn waiting_row(r: &rusqlite::Row) -> rusqlite::Result<Waiting> {
    let map = |s: String| serde_json::from_str(&s).unwrap_or_default();
    Ok(Waiting {
        id: r.get(0)?,
        user_id: r.get(1)?,
        app_id: r.get(2)?,
        name: r.get(3)?,
        is_update: r.get(4)?,
        pr: r.get::<_, Option<i64>>(5)?.map(|n| n as u64),
        sub: map(r.get(6)?),
        before: map(r.get(7)?),
        file: r.get(8)?,
        size: r.get(9)?,
        rev: r.get(10)?,
        state: r.get(11)?,
        note: r.get(12)?,
        created_at: r.get(13)?,
        version: r.get(14)?,
        shots_size: r.get(15)?,
    })
}
const WAITING_COLS: &str = "id, user_id, app_id, name, is_update, pr, sub, before, file, size, rev, state, note, created_at, version, shots_size";
/// Whether a reviewer let something of account `who` through before, or it proved that an app is its own.
const KNOWN: &str = "(EXISTS (SELECT 1 FROM submissions s WHERE s.user_id = who)
   OR EXISTS (SELECT 1 FROM app_owners o WHERE o.user_id = who))";

/// The links of one account's page, as one person set them.
#[derive(Default)]
pub struct Links {
    pub user_id: i64,
    pub account: String,
    pub website: String,
    pub donate: String,
    pub live_at: Option<i64>,
    pub new_website: String,
    pub new_donate: String,
    pub sent_at: Option<i64>,
    pub note: String,
    pub declined_at: Option<i64>,
}

/// Only one person's links are public for an account: the ones that were set last.
fn only_links_of(c: &Connection, user_id: i64, account: &str) -> Result<()> {
    c.execute(
        "UPDATE developer_links SET website = '', donate = '', live_at = NULL WHERE account = ?2 AND user_id != ?1",
        params![user_id, account],
    )?;
    Ok(())
}

/// The links on developers' pages (see links.rs). `seen` is what the reviewer looked at; false: it changed since.
impl Db {
    pub fn links(&self) -> Result<Vec<Links>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT user_id, account, website, donate, live_at, new_website, new_donate, sent_at, note, declined_at
             FROM developer_links ORDER BY COALESCE(sent_at, live_at), account",
        )?;
        let rows = st.query_map([], |r| {
            Ok(Links {
                user_id: r.get(0)?,
                account: r.get(1)?,
                website: r.get(2)?,
                donate: r.get(3)?,
                live_at: r.get(4)?,
                new_website: r.get(5)?,
                new_donate: r.get(6)?,
                sent_at: r.get(7)?,
                note: r.get(8)?,
                declined_at: r.get(9)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// How many links wait for a reviewer.
    pub fn links_waiting(&self) -> Result<i64> {
        Ok(self.0.lock().unwrap().query_row(
            "SELECT COUNT(*) FROM developer_links WHERE sent_at IS NOT NULL",
            [],
            |r| r.get(0),
        )?)
    }

    /// Links that need no reviewer, because they were public before: what is left of `owner`'s public ones, which stay
    /// theirs also when somebody else of the account takes one away. What `user_id` sent waits no more.
    pub fn set_links(
        &self,
        user_id: i64,
        account: &str,
        owner: Option<i64>,
        website: &str,
        donate: &str,
    ) -> Result<()> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        if let Some(owner) = owner {
            tx.execute(
                "UPDATE developer_links SET website = ?3, donate = ?4, live_at = CASE WHEN ?3 = '' AND ?4 = '' THEN NULL ELSE live_at END
                 WHERE user_id = ?1 AND account = ?2 AND live_at IS NOT NULL",
                params![owner, account, website, donate],
            )?;
        }
        tx.execute(
            "UPDATE developer_links SET new_website = '', new_donate = '', sent_at = NULL, note = '', declined_at = NULL
             WHERE user_id = ?1 AND account = ?2",
            params![user_id, account],
        )?;
        tx.execute(
            "DELETE FROM developer_links WHERE account = ?1 AND live_at IS NULL AND sent_at IS NULL AND declined_at IS NULL",
            [account],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Links for a reviewer, in place of what this person sent before.
    pub fn send_links(
        &self,
        user_id: i64,
        account: &str,
        website: &str,
        donate: &str,
    ) -> Result<()> {
        self.0.lock().unwrap().execute(
            &format!(
                "INSERT INTO developer_links (user_id, account, new_website, new_donate, sent_at) SELECT ?1, ?2, ?3, ?4, ?5 {ACCOUNT_EXISTS}
                 ON CONFLICT(user_id, account) DO UPDATE SET new_website = ?3, new_donate = ?4, sent_at = ?5, note = '', declined_at = NULL"
            ),
            params![user_id, account, website, donate, now()],
        )?;
        Ok(())
    }

    pub fn accept_links(&self, user_id: i64, account: &str, seen: (&str, &str)) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let done = tx.execute(
            "UPDATE developer_links SET website = new_website, donate = new_donate, live_at = ?5,
               new_website = '', new_donate = '', sent_at = NULL, note = '', declined_at = NULL
             WHERE user_id = ?1 AND account = ?2 AND sent_at IS NOT NULL AND new_website = ?3 AND new_donate = ?4",
            params![user_id, account, seen.0, seen.1, now()],
        )? > 0;
        if done {
            only_links_of(&tx, user_id, account)?;
        }
        tx.commit()?;
        Ok(done)
    }

    pub fn decline_links(
        &self,
        user_id: i64,
        account: &str,
        seen: (&str, &str),
        note: &str,
    ) -> Result<bool> {
        Ok(self.0.lock().unwrap().execute(
            "UPDATE developer_links SET new_website = '', new_donate = '', sent_at = NULL, note = ?5, declined_at = ?6
             WHERE user_id = ?1 AND account = ?2 AND sent_at IS NOT NULL AND new_website = ?3 AND new_donate = ?4",
            params![user_id, account, seen.0, seen.1, note, now()],
        )? > 0)
    }

    /// Takes public links off the page. What waits goes on waiting.
    pub fn remove_links(
        &self,
        user_id: i64,
        account: &str,
        seen: (&str, &str),
        note: &str,
    ) -> Result<bool> {
        Ok(self.0.lock().unwrap().execute(
            "UPDATE developer_links SET website = '', donate = '', live_at = NULL, note = ?5, declined_at = ?6
             WHERE user_id = ?1 AND account = ?2 AND live_at IS NOT NULL AND website = ?3 AND donate = ?4",
            params![user_id, account, seen.0, seen.1, note, now()],
        )? > 0)
    }

    pub fn forget_links(&self, user_id: i64, account: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "DELETE FROM developer_links WHERE user_id = ?1 AND account = ?2",
            params![user_id, account],
        )?;
        Ok(())
    }
}

/// Makes the account a manager of the app. A proof from the source replaces a weaker reason; a file in the repository
/// doesn't replace what a reviewer decided or the proof of the whole account that the repository is in.
fn own(c: &Connection, user_id: i64, app: &str, proof: &str, source: &str) -> Result<()> {
    c.execute(
        &format!(
            "INSERT INTO app_owners (user_id, app_id, proof, source, created_at) SELECT ?1, ?2, ?3, ?4, ?5 {ACCOUNT_EXISTS}
             ON CONFLICT(user_id, app_id) DO UPDATE SET proof = ?3, source = ?4
               WHERE ?3 = 'profile' OR (?3 = 'repository' AND NOT (proof IN ('profile', 'reviewer')
                 AND substr(lower(?4), 1, length(source) + 9) = 'https://' || lower(source) || '/'))"
        ),
        params![user_id, app, proof, source, now()],
    )?;
    // no reviewer has to look at it anymore, and nobody needs the note
    c.execute(
        "UPDATE claim_requests SET state = 'granted', note = '' WHERE user_id = ?1 AND app_id = ?2",
        params![user_id, app],
    )?;
    Ok(())
}

/// Claims of `app` from before `sent`, when no app had this id.
fn forget_app(c: &Connection, app: &str, sent: i64) -> Result<()> {
    for table in ["app_owners", "claim_requests"] {
        c.execute(
            &format!("DELETE FROM {table} WHERE app_id = ?1 AND created_at <= ?2"),
            params![app, sent],
        )?;
    }
    for table in ["claims_taken", "claims_closed"] {
        c.execute(&format!("DELETE FROM {table} WHERE app_id = ?1"), [app])?;
    }
    Ok(())
}

fn claim_closed(c: &Connection, app: &str) -> Result<bool> {
    Ok(c.query_row(
        "SELECT EXISTS (SELECT 1 FROM claims_closed WHERE app_id = ?1)",
        [app],
        |r| r.get(0),
    )?)
}

/// Developers: who manages which app, and who sent which submission (see developer.rs and claims.rs).
impl Db {
    /// The code `user_id` has to place, made by `fresh` when there is none or it ran out. With its end.
    pub fn claim_code(&self, user_id: i64, life: i64, fresh: &str) -> Result<(String, i64)> {
        let c = self.0.lock().unwrap();
        c.execute(
            &format!(
                "INSERT INTO claim_codes (user_id, code, expires_at) SELECT ?1, ?2, ?3 {ACCOUNT_EXISTS}
                 ON CONFLICT(user_id) DO UPDATE SET code = ?2, expires_at = ?3 WHERE expires_at <= ?4"
            ),
            params![user_id, fresh, now() + life, now()],
        )?;
        Ok(c.query_row(
            "SELECT code, expires_at FROM claim_codes WHERE user_id = ?1",
            [user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }

    /// A claim with a proof from the app's source. False if only a reviewer can give this app to anybody.
    pub fn add_owner(&self, user_id: i64, app: &str, proof: &str, source: &str) -> Result<bool> {
        let c = self.0.lock().unwrap();
        if claim_closed(&c, app)? {
            return Ok(false);
        }
        own(&c, user_id, app, proof, source)?;
        Ok(true)
    }

    /// True if there was such a claim.
    pub fn remove_owner(&self, user_id: i64, app: &str) -> Result<bool> {
        Ok(self.0.lock().unwrap().execute(
            "DELETE FROM app_owners WHERE user_id = ?1 AND app_id = ?2",
            params![user_id, app],
        )? > 0)
    }

    /// A reviewer ends a claim. Nobody can claim the app without a reviewer from then on. False if there was none.
    pub fn take_away(&self, user_id: i64, app: &str) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let gone = tx.execute(
            "DELETE FROM app_owners WHERE user_id = ?1 AND app_id = ?2",
            params![user_id, app],
        )?;
        if gone == 0 {
            return Ok(false);
        }
        tx.execute(
            "INSERT OR IGNORE INTO claims_taken (user_id, app_id) VALUES (?1, ?2)",
            params![user_id, app],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO claims_closed (app_id, at) VALUES (?1, ?2)",
            params![app, now()],
        )?;
        tx.commit()?;
        Ok(true)
    }

    /// Apps that only a reviewer gives to anybody.
    pub fn closed_claims(&self) -> Result<Vec<String>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("SELECT app_id FROM claims_closed")?;
        let rows = st.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// (app, proof) of everything this account manages.
    pub fn owned(&self, user_id: i64) -> Result<Vec<(String, String)>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("SELECT app_id, proof FROM app_owners WHERE user_id = ?1")?;
        let rows = st.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn owned_apps(&self, user_id: i64) -> Result<Vec<String>> {
        let c = self.0.lock().unwrap();
        let mut st =
            c.prepare("SELECT app_id FROM app_owners WHERE user_id = ?1 ORDER BY app_id")?;
        let rows = st.query_map([user_id], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Every claim, newest first.
    pub fn claims(&self) -> Result<Vec<Claim>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT o.app_id, u.id, u.name, u.identity, o.proof, o.source, o.created_at
             FROM app_owners o JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC, o.app_id",
        )?;
        let rows = st.query_map([], |r| {
            Ok(Claim {
                app_id: r.get(0)?,
                user_id: r.get(1)?,
                name: r.get(2)?,
                identity: r.get(3)?,
                proof: r.get(4)?,
                source: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Ask a reviewer for an app. Asking again after a no opens the request again.
    pub fn ask_claim(&self, user_id: i64, app: &str, note: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            &format!(
                "INSERT INTO claim_requests (user_id, app_id, note, created_at) SELECT ?1, ?2, ?3, ?4 {ACCOUNT_EXISTS}
                 ON CONFLICT(user_id, app_id) DO UPDATE SET note = ?3, created_at = ?4, state = 'open',
                   again = again OR state = 'declined'"
            ),
            params![user_id, app, note, now()],
        )?;
        Ok(())
    }

    /// (app, state) of the requests of one account that weren't granted.
    pub fn my_claim_requests(&self, user_id: i64) -> Result<Vec<(String, String)>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT app_id, state FROM claim_requests WHERE user_id = ?1 AND state != 'granted' ORDER BY id",
        )?;
        let rows = st.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn open_claim_requests(&self) -> Result<Vec<ClaimRequest>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT q.id, q.app_id, u.id, u.name, u.identity, q.note, q.created_at, q.again,
               EXISTS (SELECT 1 FROM claims_taken t WHERE t.user_id = q.user_id AND t.app_id = q.app_id),
               EXISTS (SELECT 1 FROM claims_closed t WHERE t.app_id = q.app_id)
             FROM claim_requests q JOIN users u ON u.id = q.user_id WHERE q.state = 'open' ORDER BY q.created_at",
        )?;
        let rows = st.query_map([], |r| {
            Ok(ClaimRequest {
                id: r.get(0)?,
                app_id: r.get(1)?,
                user_id: r.get(2)?,
                name: r.get(3)?,
                identity: r.get(4)?,
                note: r.get(5)?,
                created_at: r.get(6)?,
                declined_before: r.get(7)?,
                taken_from_them: r.get(8)?,
                taken_before: r.get(9)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Decide an open request: (account, app), or None if it isn't open anymore. The note goes with the decision.
    /// `account` says for an app where its source is now, such as github.com/owner: the grant is for that.
    pub fn decide_claim(
        &self,
        id: i64,
        grant: bool,
        account: impl Fn(&str) -> String,
    ) -> Result<Option<(i64, String)>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let found: Option<(i64, String)> = tx
            .query_row(
                "UPDATE claim_requests SET state = ?2, note = '' WHERE id = ?1 AND state = 'open' RETURNING user_id, app_id",
                params![id, if grant { "granted" } else { "declined" }],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((user, app)) = found.as_ref().filter(|_| grant) {
            tx.execute(
                "DELETE FROM claims_taken WHERE user_id = ?1 AND app_id = ?2",
                params![user, app],
            )?;
            own(&tx, *user, app, "reviewer", &account(app))?;
        }
        tx.commit()?;
        Ok(found)
    }

    fn some_waiting(&self, rest: &str, p: impl rusqlite::Params) -> Result<Vec<Waiting>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {WAITING_COLS} FROM waiting {rest}"))?;
        let all = st.query_map(p, waiting_row)?;
        Ok(all.collect::<rusqlite::Result<_>>()?)
    }

    pub fn waiting(&self, id: i64) -> Result<Option<Waiting>> {
        Ok(self.some_waiting("WHERE id = ?1", [id])?.pop())
    }

    pub fn waiting_for(&self, user_id: i64, app: &str) -> Result<Option<Waiting>> {
        let rest = "WHERE user_id = ?1 AND app_id = ?2";
        Ok(self.some_waiting(rest, params![user_id, app])?.pop())
    }

    /// What this account sent, with what was turned down lately.
    pub fn my_waiting(&self, user_id: i64) -> Result<Vec<Waiting>> {
        self.some_waiting("WHERE user_id = ?1 ORDER BY id DESC", [user_id])
    }

    /// For reviewers, oldest first.
    pub fn all_waiting(&self) -> Result<Vec<Waiting>> {
        self.some_waiting("WHERE state = 'waiting' ORDER BY created_at, id", [])
    }

    pub fn let_through_before(&self, user_id: i64) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let known = KNOWN.replace("who", "?1");
        Ok(c.query_row(&format!("SELECT {known}"), [user_id], |r| r.get(0))?)
    }

    /// Does this account have an app that was accepted here, or did it show that one in the store is its own?
    pub fn has_accepted_app(&self, user_id: i64) -> Result<bool> {
        Ok(self.0.lock().unwrap().query_row(
            "SELECT EXISTS (SELECT 1 FROM submissions WHERE user_id = ?1 AND state = 'merged')
                 OR EXISTS (SELECT 1 FROM app_owners WHERE user_id = ?1)",
            [user_id],
            |r| r.get(0),
        )?)
    }

    /// How many submissions of known (or of other) accounts wait, and the size of their files, without this one.
    pub fn waiting_load(&self, known: bool, user_id: i64, app: &str) -> Result<(i64, i64)> {
        let c = self.0.lock().unwrap();
        let is = KNOWN.replace("who", "waiting.user_id");
        Ok(c.query_row(
            &format!("SELECT COUNT(*), COALESCE(SUM(size + shots_size), 0) FROM waiting WHERE state = 'waiting' AND {is} = ?1 AND NOT (user_id = ?2 AND app_id = ?3)"),
            params![known, user_id, app],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }

    /// Puts it in place of what the account sent for this app before. Returns its id and the file before; None when
    /// the account is gone.
    pub fn keep_waiting(&self, w: &Waiting) -> Result<Option<(i64, String)>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let old: Option<String> = tx
            .query_row(
                "SELECT file FROM waiting WHERE user_id = ?1 AND app_id = ?2",
                params![w.user_id, w.app_id],
                |r| r.get(0),
            )
            .optional()?;
        let id = tx
            .query_row(
                &format!(
                    "INSERT INTO waiting (user_id, app_id, name, is_update, pr, sub, before, file, size, rev, created_at, version, shots_size)
                     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 {ACCOUNT_EXISTS}
                     ON CONFLICT(user_id, app_id) DO UPDATE SET name = ?3, is_update = ?4, pr = ?5, sub = ?6, before = ?7,
                       file = ?8, size = ?9, rev = ?10, created_at = ?11, version = ?12, shots_size = ?13, state = 'waiting', note = ''
                     RETURNING id"
                ),
                params![
                    w.user_id,
                    w.app_id,
                    w.name,
                    w.is_update,
                    w.pr.map(|n| n as i64),
                    serde_json::to_string(&w.sub)?,
                    serde_json::to_string(&w.before)?,
                    w.file,
                    w.size,
                    w.rev,
                    now(),
                    w.version,
                    w.shots_size
                ],
                |r| r.get(0),
            )
            .optional()?;
        tx.commit()?;
        Ok(id.map(|id| (id, old.unwrap_or_default())))
    }

    /// Keeps only that it was turned down, and why.
    pub fn turn_down(&self, id: i64, note: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE waiting SET state = 'rejected', note = ?2, sub = '{}', before = '{}', file = '', size = 0, version = '', shots_size = 0, rev = '', created_at = ?3 WHERE id = ?1",
            params![id, note, now()],
        )?;
        Ok(())
    }

    pub fn forget_waiting(&self, id: i64) -> Result<()> {
        let c = self.0.lock().unwrap();
        c.execute("DELETE FROM waiting WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Answers from before `before`.
    pub fn forget_answers(&self, before: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "DELETE FROM waiting WHERE state = 'rejected' AND created_at < ?1",
            [before],
        )?;
        Ok(())
    }

    pub fn waiting_files(&self) -> Result<Vec<String>> {
        let all = self.some_waiting("WHERE file != ''", [])?;
        Ok(all.into_iter().map(|w| w.file).collect())
    }

    pub fn add_submission(&self, s: &Submission) -> Result<()> {
        self.0.lock().unwrap().execute(
            &format!(
                "INSERT OR REPLACE INTO submissions (user_id, pr, app_id, name, is_update, state, created_at, url, entry)
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 {ACCOUNT_EXISTS}"
            ),
            params![s.user_id, s.pr as i64, s.app_id, s.name, s.is_update, s.state, s.created_at, s.url, s.entry],
        )?;
        Ok(())
    }

    /// An open submission was merged, closed or withdrawn. Whoever sent a new app manages it from then on, and
    /// nobody who managed an earlier app with the same id does. This happens once, so giving an app up or losing it
    /// lasts. Nothing happens for pull requests that weren't sent from the developer pages.
    pub fn settle_submission(&self, pr: u64, state: &str) -> Result<()> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let found: Option<(i64, String, bool, i64)> = tx
            .query_row(
                "UPDATE submissions SET state = ?2, settled_at = ?3 WHERE pr = ?1 AND state = 'open' RETURNING user_id, app_id, is_update, created_at",
                params![pr as i64, state, now()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        if let Some((user, app, false, sent)) = found
            && state == "merged"
        {
            // noticed late: that app left the store, and somebody else uses its id now
            let reused: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM submissions WHERE app_id = ?1 AND pr > ?2 AND is_update = 0
                   AND user_id != ?3 AND state IN ('open', 'merged'))",
                params![app, pr as i64, user],
                |r| r.get(0),
            )?;
            // or a reviewer already had to decide about the app since
            let closed: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM claims_closed WHERE app_id = ?1 AND at > ?2)",
                params![app, sent],
                |r| r.get(0),
            )?;
            if !reused && !closed {
                forget_app(&tx, &app, sent)?;
                own(&tx, user, &app, "submission", &format!("#{pr}"))?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// The app of an open submission.
    pub fn open_submission(&self, pr: u64) -> Result<Option<String>> {
        let c = self.0.lock().unwrap();
        let app = c.query_row(
            "SELECT app_id FROM submissions WHERE pr = ?1 AND state = 'open'",
            [pr as i64],
            |r| r.get(0),
        );
        Ok(app.optional()?)
    }

    /// How the store's list shows the app of an open change now, to tell later whether the change got there.
    pub fn set_entry(&self, pr: u64, entry: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE submissions SET entry = ?2 WHERE pr = ?1 AND state = 'open'",
            params![pr as i64, entry],
        )?;
        Ok(())
    }

    /// Accepted, and not seen in the store yet.
    pub fn not_live_yet(&self) -> Result<Vec<Submission>> {
        let c = self.0.lock().unwrap();
        let mut q = c.prepare(&format!(
            "SELECT {SUBMISSION_COLS} FROM submissions WHERE state = 'merged' AND live_at IS NULL"
        ))?;
        let all = q.query_map([], submission_row)?;
        Ok(all.collect::<rusqlite::Result<_>>()?)
    }

    /// It is in the store since `at`; 0: nobody knows since when.
    pub fn set_live(&self, pr: u64, at: i64) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE submissions SET live_at = ?2 WHERE pr = ?1 AND live_at IS NULL",
            params![pr as i64, at],
        )?;
        Ok(())
    }

    /// Was `pr` sent from the developer pages, and is it still open as far as we know?
    pub fn is_open_submission(&self, pr: u64) -> Result<bool> {
        Ok(self.0.lock().unwrap().query_row(
            "SELECT EXISTS (SELECT 1 FROM submissions WHERE pr = ?1 AND state = 'open')",
            [pr as i64],
            |r| r.get(0),
        )?)
    }

    /// A new app got an id that an earlier one had: what people had to do with that one is over.
    pub fn new_app(&self, app: &str) -> Result<()> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        forget_app(&tx, app, now())?;
        tx.commit()?;
        Ok(())
    }

    /// The submissions of one account, newest first.
    pub fn submissions(&self, user_id: i64) -> Result<Vec<Submission>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!(
            "SELECT {SUBMISSION_COLS} FROM submissions WHERE user_id = ?1 ORDER BY created_at DESC, pr DESC"
        ))?;
        let rows = st.query_map([user_id], submission_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Submission `pr`, if this account sent it.
    pub fn submission(&self, pr: u64, user_id: i64) -> Result<Option<Submission>> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .query_row(
                &format!(
                    "SELECT {SUBMISSION_COLS} FROM submissions WHERE pr = ?1 AND user_id = ?2"
                ),
                params![pr as i64, user_id],
                submission_row,
            )
            .optional()?)
    }

    /// Downloads of one app per day, after day `after`, and in total.
    pub fn app_downloads(&self, app: &str, after: i64) -> Result<(Vec<(i64, i64)>, i64)> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT day, count FROM downloads WHERE app_id = ?1 AND day > ?2 ORDER BY day",
        )?;
        let days = st
            .query_map(params![app, after], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let total = c.query_row(
            "SELECT COALESCE(SUM(count), 0) FROM downloads WHERE app_id = ?1",
            [app],
            |r| r.get(0),
        )?;
        Ok((days, total))
    }
}

/// One app's ratings, as the store shows them.
#[derive(Serialize, Default, Clone, PartialEq, Debug)]
pub struct Summary {
    pub count: i64,
    /// Rounded to one decimal.
    pub average: f64,
    /// How many gave 1, 2, 3, 4 and 5 stars.
    pub histogram: [i64; 5],
}

/// One vote with what was known about the account, for moderators (spam handling).
#[derive(Serialize)]
pub struct Vote {
    pub app_id: String,
    pub stars: i64,
    pub name: String,
    pub identity: String,
    pub instance: String,
    pub account_created_at: Option<i64>,
    pub post_count: Option<i64>,
    pub at: i64,
}

impl Db {
    /// Rate `app` (1 to 5 stars), replacing this person's earlier rating of it.
    pub fn rate(&self, user: &User, app: &str, stars: u8) -> Result<()> {
        let n = self.0.lock().unwrap().execute(
            &format!("INSERT INTO ratings (user_id, app_id, stars, instance, account_created_at, post_count, created_at, updated_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7 {ACCOUNT_EXISTS}
             ON CONFLICT(user_id, app_id) DO UPDATE SET stars = excluded.stars, instance = excluded.instance,
               account_created_at = excluded.account_created_at, post_count = excluded.post_count,
               updated_at = excluded.updated_at"),
            params![user.id, app, stars, user.instance, user.account_created_at, user.post_count, now()],
        )?;
        anyhow::ensure!(n > 0, "the account was deleted");
        Ok(())
    }

    /// Remove this person's rating of `app`. False if there was none.
    pub fn unrate(&self, user_id: i64, app: &str) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "DELETE FROM ratings WHERE user_id = ?1 AND app_id = ?2",
            params![user_id, app],
        )?;
        Ok(n > 0)
    }

    /// app id -> stars, for one person.
    pub fn my_ratings(&self, user_id: i64) -> Result<Vec<(String, i64)>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT app_id, stars FROM ratings WHERE user_id = ?1 ORDER BY updated_at DESC",
        )?;
        let rows = st.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Whether this person's favourites are saved here, their version, and their app ids, oldest first.
    pub fn favourites(&self, user_id: i64) -> Result<(bool, i64, Vec<String>)> {
        let c = self.0.lock().unwrap();
        let (sync, version) = c.query_row(
            "SELECT favourites_sync, favourites_version FROM users WHERE id = ?1",
            [user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let mut st =
            c.prepare("SELECT app_id FROM favourites WHERE user_id = ?1 ORDER BY rowid")?;
        let apps = st
            .query_map([user_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok((sync, version, apps))
    }

    /// The versions of the lists of the account this store token belongs to, None if the sign-in is over.
    pub fn versions(&self, token_hash: &str) -> Result<Option<crate::live::Versions>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare_cached(
            "SELECT u.favourites_version, u.lists_version FROM sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1 AND s.kind = ?2 AND s.expires_at >= ?3 AND u.identity NOT LIKE 'deleted:%'",
        )?;
        let kind = kind_str(SessionKind::Store);
        Ok(st
            .query_row(params![token_hash, kind, now()], |r| {
                Ok(crate::live::Versions {
                    favourites: r.get(0)?,
                    lists: r.get(1)?,
                })
            })
            .optional()?)
    }

    /// The key of this person's store address.
    pub fn address_key(&self, user_id: i64) -> Result<Option<String>> {
        let c = self.0.lock().unwrap();
        let sql = "SELECT address_key FROM users WHERE id = ?1";
        Ok(c.query_row(sql, [user_id], |r| r.get(0))?)
    }

    pub fn set_address_key(&self, user_id: i64, key: Option<&str>) -> Result<()> {
        let n = self.0.lock().unwrap().execute(
            "UPDATE users SET address_key = ?2 WHERE id = ?1 AND identity NOT LIKE 'deleted:%'",
            params![user_id, key],
        )?;
        anyhow::ensure!(n == 1, "no such account");
        Ok(())
    }

    /// The favourites (oldest first) and lists a store address shows. None: no account has this key.
    pub fn address_shows(&self, key: &str) -> Result<Option<(Vec<String>, Vec<List>)>> {
        let c = self.0.lock().unwrap();
        let sql = "SELECT id FROM users WHERE address_key = ?1";
        let user: Option<i64> = c.query_row(sql, [key], |r| r.get(0)).optional()?;
        let Some(user) = user else { return Ok(None) };
        let mut st =
            c.prepare("SELECT app_id FROM favourites WHERE user_id = ?1 ORDER BY rowid")?;
        let apps = st
            .query_map([user], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        // whoever has the address may read the lists, but not pass them on under their links
        let lists = lists_of(&c, user)?.into_iter().map(|l| List {
            link: None,
            blocked: false,
            ..l
        });
        Ok(Some((apps, lists.collect())))
    }

    /// Add and remove favourites. Does nothing while syncing is off. False, with nothing changed, if there
    /// would be more than `max`.
    pub fn change_favourites(
        &self,
        user_id: i64,
        add: &[String],
        remove: &[String],
        max: usize,
    ) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let mut changed = 0;
        for app in remove {
            changed += tx.execute(
                "DELETE FROM favourites WHERE user_id = ?1 AND app_id = ?2",
                params![user_id, app],
            )?;
        }
        for app in add {
            changed += tx.execute(
                "INSERT OR IGNORE INTO favourites (user_id, app_id)
                 SELECT id, ?2 FROM users WHERE id = ?1 AND favourites_sync = 1 AND identity NOT LIKE 'deleted:%'",
                params![user_id, app],
            )?;
        }
        let n: i64 = tx.query_row(
            "SELECT COUNT(*) FROM favourites WHERE user_id = ?1",
            [user_id],
            |r| r.get(0),
        )?;
        if n > max as i64 {
            return Ok(false); // dropping the transaction rolls it back
        }
        if changed > 0 {
            tx.execute(
                "UPDATE users SET favourites_version = favourites_version + 1 WHERE id = ?1",
                [user_id],
            )?;
        }
        tx.commit()?;
        Ok(true)
    }

    /// The version of this person's lists, and the lists, oldest first.
    pub fn lists(&self, user_id: i64) -> Result<(i64, Vec<List>)> {
        let c = self.0.lock().unwrap();
        let sql = "SELECT lists_version FROM users WHERE id = ?1";
        let version = c.query_row(sql, [user_id], |r| r.get(0))?;
        Ok((version, lists_of(&c, user_id)?))
    }

    /// Make a list and say its number. None: there are `max` already.
    pub fn make_list(&self, user_id: i64, e: &ListEdit, max: usize) -> Result<Option<i64>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if lists_of(&tx, user_id)?.len() >= max {
            return Ok(None);
        }
        let apps = serde_json::to_string(&e.apply(&[]))?;
        let n = tx.execute(
            &format!("INSERT INTO lists (user_id, name, note, apps) SELECT ?1, ?2, ?3, ?4 {ACCOUNT_EXISTS}"),
            params![user_id, e.name, e.note.as_deref().unwrap_or(""), apps],
        )?;
        anyhow::ensure!(n == 1, "no such account");
        let id = tx.last_insert_rowid();
        lists_changed(&tx, user_id)?;
        tx.commit()?;
        Ok(Some(id))
    }

    /// Change a list. None: this person has no such list. False, with nothing changed: it would have more than `max` apps.
    pub fn change_list(
        &self,
        user_id: i64,
        id: i64,
        e: &ListEdit,
        max: usize,
    ) -> Result<Option<bool>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let Some(old) = lists_of(&tx, user_id)?.into_iter().find(|l| l.id == id) else {
            return Ok(None);
        };
        let new = List {
            id,
            name: e.name.clone().unwrap_or_else(|| old.name.clone()),
            note: e.note.clone().unwrap_or_else(|| old.note.clone()),
            apps: e.apply(&old.apps),
            link: old.link.clone(),
            blocked: old.blocked,
        };
        if new.apps.len() > max {
            return Ok(Some(false));
        }
        if new != old {
            tx.execute(
                "UPDATE lists SET name = ?2, note = ?3, apps = ?4 WHERE id = ?1",
                params![id, new.name, new.note, serde_json::to_string(&new.apps)?],
            )?;
            lists_changed(&tx, user_id)?;
        }
        tx.commit()?;
        Ok(Some(true))
    }

    pub fn delete_list(&self, user_id: i64, id: i64) -> Result<()> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let sql = "DELETE FROM lists WHERE id = ?1 AND user_id = ?2";
        if tx.execute(sql, [id, user_id])? > 0 {
            lists_changed(&tx, user_id)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Share a list under `key`, or not anymore.
    pub fn set_list_link(&self, user_id: i64, id: i64, key: Option<&str>) -> Result<LinkChange> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let Some(l) = lists_of(&tx, user_id)?.into_iter().find(|l| l.id == id) else {
            return Ok(LinkChange::NoList);
        };
        if l.blocked && key.is_some() {
            return Ok(LinkChange::Blocked);
        }
        if l.link.as_deref() != key {
            let sql = "UPDATE lists SET link_key = ?2 WHERE id = ?1";
            tx.execute(sql, params![id, key])?;
            lists_changed(&tx, user_id)?;
        }
        tx.commit()?;
        Ok(LinkChange::Done)
    }

    /// The list a link shows.
    pub fn shared_list(&self, key: &str) -> Result<Option<List>> {
        let c = self.0.lock().unwrap();
        let sql =
            format!("SELECT {LIST_COLUMNS} FROM lists WHERE link_key = ?1 AND link_blocked = 0");
        Ok(c.query_row(&sql, [key], list_row).optional()?)
    }

    /// False: there is no such link.
    pub fn report_list(&self, key: &str, reason: &str) -> Result<bool> {
        let n = self.0.lock().unwrap().execute(
            "INSERT INTO list_reports (list_id, reason) SELECT id, ?2 FROM lists WHERE link_key = ?1 AND link_blocked = 0
             ON CONFLICT(list_id, reason) DO UPDATE SET n = n + 1",
            params![key, reason],
        )?;
        Ok(n > 0)
    }

    /// Shared lists with reports nobody decided on, and then those whose link moderators turned off, so that they can
    /// take it back. `me`: to mark their own.
    pub fn reported_lists(&self, me: i64) -> Result<Vec<ReportedList>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!(
            "SELECT {LIST_COLUMNS}, user_id = ?1 FROM lists WHERE link_blocked = 1 OR {LIST_REPORTED}
             ORDER BY link_blocked, CASE link_blocked WHEN 1 THEN -id ELSE id END LIMIT 200"
        ))?;
        let lists = st
            .query_map([me], |r| Ok((list_row(r)?, r.get(6)?)))?
            .collect::<rusqlite::Result<Vec<(List, bool)>>>()?;
        let mut why =
            c.prepare("SELECT reason, n FROM list_reports WHERE list_id = ?1 ORDER BY n DESC")?;
        lists
            .into_iter()
            .map(|(l, own)| {
                let reports = why
                    .query_map([l.id], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect::<rusqlite::Result<_>>()?;
                let (id, name, note, apps, off) = (l.id, l.name, l.note, l.apps, l.blocked);
                Ok(ReportedList {
                    id,
                    name,
                    note,
                    apps,
                    own,
                    off,
                    reports,
                })
            })
            .collect()
    }

    /// A moderator's decision about a shared list: its reports are done with, and its link is turned off or works again
    /// (`blocked`), or stays as it is (None).
    pub fn decide_list(
        &self,
        id: i64,
        me: i64,
        alone: bool,
        blocked: Option<bool>,
    ) -> Result<ListDecision> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // only what moderators get to see: a reported list, or one they turned off
        let sql = format!(
            "SELECT user_id, link_blocked FROM lists WHERE id = ?1 AND (link_blocked = 1 OR {LIST_REPORTED})"
        );
        let found: Option<(i64, bool)> = tx
            .query_row(&sql, [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let Some((owner, off)) = found else {
            return Ok(ListDecision::NoList);
        };
        if owner == me && !alone {
            return Ok(ListDecision::Own);
        }
        if off && blocked.is_none() {
            return Ok(ListDecision::Off);
        }
        tx.execute("DELETE FROM list_reports WHERE list_id = ?1", [id])?;
        if let Some(b) = blocked {
            let sql = "UPDATE lists SET link_blocked = ?2 WHERE id = ?1";
            tx.execute(sql, params![id, b])?;
            lists_changed(&tx, owner)?;
        }
        tx.commit()?;
        Ok(ListDecision::Done(owner))
    }

    /// Turn syncing favourites on or off. Off deletes the ones saved here.
    pub fn set_favourites_sync(&self, user_id: i64, on: bool) -> Result<()> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        tx.execute(
            "UPDATE users SET favourites_sync = ?2, favourites_version = favourites_version + 1 WHERE id = ?1",
            params![user_id, on],
        )?;
        if !on {
            tx.execute("DELETE FROM favourites WHERE user_id = ?1", [user_id])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Every rated app with its summary, sorted by app id. Every vote counts the same for now; weighting
    /// (account age, caps per server) comes later and only changes this function.
    pub fn summaries(&self) -> Result<Vec<(String, Summary)>> {
        self.summaries_of(None)
    }

    /// The summary of one app, None without ratings.
    pub fn summary(&self, app: &str) -> Result<Option<Summary>> {
        Ok(self.summaries_of(Some(app))?.pop().map(|(_, s)| s))
    }

    fn summaries_of(&self, app: Option<&str>) -> Result<Vec<(String, Summary)>> {
        let c = self.0.lock().unwrap();
        let only = app.map_or("", |_| "WHERE app_id = ?1");
        let mut st = c.prepare(&format!(
            "SELECT app_id, stars, COUNT(*) FROM ratings {only} GROUP BY app_id, stars ORDER BY app_id",
        ))?;
        let rows = st.query_map(rusqlite::params_from_iter(app), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        let mut out: Vec<(String, Summary)> = Vec::new();
        for row in rows {
            let (app, stars, n) = row?;
            if out.last().is_none_or(|(a, _)| *a != app) {
                out.push((app, Summary::default()));
            }
            let s = &mut out.last_mut().unwrap().1;
            s.histogram[(stars - 1) as usize] = n;
        }
        for (_, s) in &mut out {
            s.count = s.histogram.iter().sum();
            let total: i64 = s
                .histogram
                .iter()
                .enumerate()
                .map(|(i, n)| (i as i64 + 1) * n)
                .sum();
            s.average = (total as f64 / s.count as f64 * 10.0).round() / 10.0;
        }
        Ok(out)
    }

    /// The newest votes, for moderators.
    pub fn recent_votes(&self, limit: i64) -> Result<Vec<Vote>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT r.app_id, r.stars, u.name, u.identity, r.instance, r.account_created_at, r.post_count, r.updated_at
             FROM ratings r JOIN users u ON u.id = r.user_id ORDER BY r.updated_at DESC LIMIT ?1",
        )?;
        let rows = st.query_map([limit], |r| {
            Ok(Vote {
                app_id: r.get(0)?,
                stars: r.get(1)?,
                name: r.get(2)?,
                identity: r.get(3)?,
                instance: r.get(4)?,
                account_created_at: r.get(5)?,
                post_count: r.get(6)?,
                at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}

/// Why a moderator didn't publish a review. The author sees it.
pub const REJECT_REASONS: &[&str] = &["spam", "off-topic", "abusive", "personal-data", "other"];
/// Why a reader reports a published review.
pub const REPORT_REASONS: &[&str] = &["spam", "abusive", "off-topic", "personal-data", "other"];

/// Someone's own review, as they see it in the store.
#[derive(Serialize)]
pub struct MyReview {
    pub id: i64,
    pub app_id: String,
    pub body: String,
    pub stars: Option<i64>,
    pub status: String,
    pub reason: Option<String>,
    pub note: Option<String>,
    pub updated_at: i64,
    /// Some version of it is in the store.
    pub published: bool,
    /// While an edit waits or wasn't published: the earlier version the store still shows.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_body: Option<String>,
    /// A moderator took the shown version down while an edit waited: why, and their note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_down: Option<(String, Option<String>)>,
    /// The name saved with the latest version ("" or "Anonymous": Anonymous).
    pub written_as: String,
    /// The name the store shows with the published version, if one is published.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_name: Option<String>,
}

/// A published review, as the static export has it.
#[derive(Serialize)]
pub struct PublicReview {
    pub id: i64,
    pub name: String,
    /// Empty unless the author chose to link their Fediverse profile (and always for Delta Chat, which has none,
    /// and for Anonymous).
    pub handle: String,
    /// Their Fediverse profile, under the same rule.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub profile: String,
    pub stars: Option<i64>,
    pub body: String,
    pub date: i64,
    /// How many readers found it helpful.
    pub helpful: i64,
}

/// What a review with no name shows. Change the wording here.
pub const ANONYMOUS: &str = "Anonymous";

/// How staff pages and GitHub comments name an account that has no name (a Delta Chat profile without one).
/// Never a piece of its key.
pub const UNNAMED: &str = "Unnamed account";

pub fn staff_name(name: &str) -> &str {
    if name.trim().is_empty() {
        UNNAMED
    } else {
        name
    }
}

/// A name that means Anonymous: empty, or the word itself in any spelling (which must not come with a link).
pub fn is_anonymous(name: &str) -> bool {
    let n = name.trim();
    n.is_empty() || n.to_lowercase() == ANONYMOUS.to_lowercase()
}

/// The name a published review shows: the one it was written with, or Anonymous.
pub fn public_name(written_with: String) -> String {
    if is_anonymous(&written_with) {
        ANONYMOUS.into()
    } else {
        written_with
    }
}

/// What links a review to its account, never for Anonymous.
fn linked(written_with: &str, link: String) -> String {
    if is_anonymous(written_with) {
        String::new()
    } else {
        link
    }
}

/// `https://server/@name` for a Fediverse identity (Mastodon and Misskey both serve profiles there), else "".
pub fn profile_url(identity: &str) -> String {
    match identity
        .strip_prefix("fedi:@")
        .and_then(|h| h.split_once('@'))
    {
        Some((user, server)) if !user.is_empty() && !server.is_empty() => {
            format!("https://{server}/@{user}")
        }
        _ => String::new(),
    }
}

/// Names that could be taken for the store's own people, shown to moderators as a warning.
const LOOKS_OFFICIAL: &[&str] = &[
    "miniapps",
    "xdc store",
    "xdcstore",
    "moderator",
    "admin",
    "official",
    "support",
    "staff",
    "delta chat",
    "deltachat",
    "webxdc",
];

/// Official-looking, or like somebody's handle or a web address.
pub fn looks_official(name: &str) -> bool {
    let n = name.to_lowercase();
    LOOKS_OFFICIAL.iter().any(|w| n.contains(w))
        || n.contains('@')
        || n.contains("://")
        || n.contains("www.")
}

/// A review in the moderation queue, with what helps to judge it.
#[derive(Serialize)]
pub struct QueuedReview {
    pub id: i64,
    pub app_id: String,
    pub body: String,
    pub stars: Option<i64>,
    pub status: String,
    pub reason: Option<String>,
    pub note: Option<String>,
    pub updated_at: i64,
    pub moderated_by: Option<String>,
    pub moderated_at: Option<i64>,
    pub author: Author,
    /// Readers who found it helpful.
    pub helpful: i64,
    /// Open reports: (reason, count). They are about the version the store shows.
    pub reports: Vec<(String, i64)>,
    /// An edit of a published review: the version the store shows until the edit is approved.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_body: Option<String>,
    /// With public_body: when that version was written. Decisions about it carry this instead of updated_at.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_at: Option<i64>,
    /// The moderator's own review.
    pub own: bool,
    /// For moderators only, never in the store or shown to the author.
    pub signals: Signals,
}

/// Signs of spam that only show across several reviews. Hints for moderators: nothing is decided by them,
/// and they never leave the moderation queue.
#[derive(Serialize, Default, Clone, Debug, PartialEq, Eq)]
pub struct Signals {
    /// Other reviews with the same text by the same person.
    pub same_text_own: usize,
    /// Other people who sent the same text.
    pub same_text_people: usize,
    /// How many young accounts from the author's Fediverse server wrote reviews lately, when that is many.
    pub server_new_accounts: usize,
}

const DAY: i64 = 86400;
/// How far back reviews are compared for `Signals`.
const SIGNAL_DAYS: i64 = 30;
/// Texts shorter than this (in letters) are only compared within one account: many people write "Great app".
const SAME_TEXT_MIN: usize = 20;
/// From how many young accounts on one server it is worth a mark.
const SERVER_NEW_ACCOUNTS: usize = 3;
/// How many waiting reviews of one person the queue lists at once; the rest come with `Db::waiting_of`.
pub const WAITING_PER_PERSON: i64 = 5;

/// What is compared to find the same text again: only the letters, in lower case, so other spacing,
/// punctuation or a counter at the end make no difference. A text without letters is compared as it is.
fn same_text_key(body: &str) -> String {
    let key: String = body
        .chars()
        .filter(|c| c.is_alphabetic())
        .flat_map(char::to_lowercase)
        .collect();
    if key.is_empty() {
        body.trim().into()
    } else {
        key
    }
}

#[derive(Serialize)]
pub struct Author {
    pub id: i64,
    /// The name the review shows (its nickname, or Anonymous).
    pub name: String,
    /// The account's own name from Delta Chat or the Fediverse, which only moderators see.
    pub account_name: String,
    /// The name could be taken for the store's own people or a well-known project.
    pub name_warning: bool,
    pub identity: String,
    pub instance: String,
    pub account_created_at: Option<i64>,
    pub post_count: Option<i64>,
    /// Their reviews here: all, in the store now (also while an edit waits), not published.
    pub reviews: i64,
    pub approved: i64,
    pub rejected: i64,
    /// "Helpful" votes they gave on others' reviews (a sign of a real, reading person).
    pub helpful_given: i64,
    /// How many of their reviews wait, also those this answer leaves out.
    pub waiting: i64,
}

/// What became of a moderator's decision.
#[derive(Debug, PartialEq, Eq)]
pub enum Moderated {
    /// Done; the review's status now.
    Done(&'static str),
    NotFound,
    /// The author edited it after the moderator loaded it (or, for Undo, someone else decided since).
    Changed,
    /// It's the moderator's own review.
    Own,
}

/// Which part of the queue.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Queue {
    Waiting,
    Reported,
    Decided,
}

/// A checked change of an app list (lists.rs).
#[derive(Default)]
pub struct ListEdit {
    pub name: Option<String>,
    pub note: Option<String>,
    pub add: Vec<String>,
    pub remove: Vec<String>,
    pub order: Vec<String>,
}

impl ListEdit {
    /// The apps after this change, each one once.
    fn apply(&self, old: &[String]) -> Vec<String> {
        let mut apps: Vec<String> = Vec::new();
        for a in old.iter().chain(&self.add) {
            if !self.remove.contains(a) && !apps.contains(a) {
                apps.push(a.clone());
            }
        }
        // stable: what the new order doesn't know stays as it was, at the end
        apps.sort_by_key(|a| self.order.iter().position(|o| o == a).unwrap_or(usize::MAX));
        apps
    }
}

const LIST_COLUMNS: &str = "id, name, note, apps, link_key, link_blocked";
/// Somebody reported it, and others can still open it.
const LIST_REPORTED: &str =
    "link_key IS NOT NULL AND link_blocked = 0 AND id IN (SELECT list_id FROM list_reports)";

fn list_row(r: &rusqlite::Row) -> rusqlite::Result<List> {
    let apps: String = r.get(3)?;
    Ok(List {
        id: r.get(0)?,
        name: r.get(1)?,
        note: r.get(2)?,
        apps: serde_json::from_str(&apps).unwrap_or_default(),
        link: r.get(4)?,
        blocked: r.get(5)?,
    })
}

pub enum LinkChange {
    Done,
    NoList,
    Blocked,
}

/// What moderators see of a reported list.
#[derive(Serialize)]
pub struct ReportedList {
    pub id: i64,
    pub name: String,
    pub note: String,
    pub apps: Vec<String>,
    /// It is the moderator's own.
    pub own: bool,
    /// Moderators turned its link off.
    pub off: bool,
    /// How often, by reason.
    pub reports: Vec<(String, i64)>,
}

pub enum ListDecision {
    /// Whose list it was.
    Done(i64),
    Own,
    /// Another moderator turned it off meanwhile, so it can't stay as it is.
    Off,
    NoList,
}

fn lists_of(c: &Connection, user_id: i64) -> Result<Vec<List>> {
    let mut st = c.prepare_cached(&format!(
        "SELECT {LIST_COLUMNS} FROM lists WHERE user_id = ?1 ORDER BY id"
    ))?;
    let lists = st.query_map([user_id], list_row)?;
    Ok(lists.collect::<rusqlite::Result<_>>()?)
}

fn lists_changed(c: &Connection, user_id: i64) -> Result<()> {
    let sql = "UPDATE users SET lists_version = lists_version + 1 WHERE id = ?1";
    c.execute(sql, [user_id])?;
    Ok(())
}

pub fn clean_text(s: &str, max: usize) -> String {
    let t: String = s
        .replace("\r\n", "\n")
        .chars()
        .filter(|c| *c == '\n' || crate::shown_char(*c))
        .collect();
    // at most one empty line in a row
    let mut out = String::new();
    for line in t.trim().split('\n') {
        if line.trim().is_empty() && out.ends_with("\n\n") {
            continue;
        }
        out.push_str(line.trim_end());
        out.push('\n');
    }
    out.trim_end().chars().take(max).collect()
}

/// `Db::moderate` inside a transaction. It changes nothing unless it returns Done.
#[allow(clippy::too_many_arguments)]
fn moderate_in(
    tx: &Connection,
    id: i64,
    moderator: i64,
    seen: i64,
    approve: bool,
    public: bool,
    (reviewer, alone): (bool, bool),
    reason: Option<&str>,
    note: Option<&str>,
) -> Result<Moderated> {
    let Some((author, updated_at, status, pub_at, reports)) = tx
        .query_row(
            "SELECT user_id, updated_at, status, pub_at,
               (SELECT COUNT(*) FROM reports p WHERE p.review_id = reviews.id AND p.resolved_at IS NULL)
             FROM reviews WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()?
    else {
        return Ok(Moderated::NotFound);
    };
    let on_public = public && status != "approved";
    if author == moderator && !alone && (!reviewer || on_public || reports > 0) {
        return Ok(Moderated::Own);
    }
    let current = if on_public { pub_at } else { Some(updated_at) };
    if current != Some(seen) {
        return Ok(Moderated::Changed);
    }
    let t = now();
    // what Undo puts back
    tx.execute(
        "UPDATE reviews SET undo_status = status, undo_body = pub_body, undo_name = pub_name, undo_at = pub_at,
           undo_reason = reason, undo_note = note, moderated_by = ?2, moderated_at = ?3 WHERE id = ?1",
        params![id, moderator, t],
    )?;
    let (done, close_reports) = match (on_public, approve) {
        (true, true) => ("kept", true),
        (true, false) => {
            tx.execute(
                "UPDATE reviews SET pub_body = NULL, pub_name = NULL, pub_at = NULL, down_reason = ?2, down_note = ?3
                 WHERE id = ?1",
                params![id, reason, note],
            )?;
            ("taken-down", true)
        }
        (false, true) => {
            tx.execute(
                "UPDATE reviews SET status = 'approved', reason = NULL, note = ?2, down_reason = NULL, down_note = NULL,
                   pub_body = body, pub_name = author_name, pub_at = updated_at WHERE id = ?1",
                params![id, note],
            )?;
            ("approved", true)
        }
        (false, false) => {
            let was_public = status == "approved";
            tx.execute(
                "UPDATE reviews SET status = 'rejected', reason = ?2, note = ?3 WHERE id = ?1",
                params![id, reason, note],
            )?;
            if was_public {
                tx.execute(
                    "UPDATE reviews SET pub_body = NULL, pub_name = NULL, pub_at = NULL WHERE id = ?1",
                    [id],
                )?;
            }
            // an edit turned down: the version the store shows stays, and so do reports about it
            ("rejected", was_public || pub_at.is_none())
        }
    };
    if close_reports {
        tx.execute(
            "UPDATE reports SET resolved_at = ?2 WHERE review_id = ?1 AND resolved_at IS NULL",
            params![id, t],
        )?;
    }
    Ok(Moderated::Done(done))
}

/// `Db::reopen` inside a transaction. It changes nothing unless it returns Done.
fn reopen_in(
    tx: &Connection,
    id: i64,
    moderator: i64,
    seen: i64,
    (reviewer, alone): (bool, bool),
) -> Result<Moderated> {
    let Some((author, updated_at, by, at, undo, undo_at)) = tx
        .query_row(
            "SELECT user_id, updated_at, moderated_by, moderated_at, undo_status, undo_at FROM reviews WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                ))
            },
        )
        .optional()?
    else {
        return Ok(Moderated::NotFound);
    };
    if author == moderator && !alone && !reviewer {
        return Ok(Moderated::Own);
    }
    let same = updated_at == seen || undo_at == Some(seen);
    let (Some(at), true) = (at, same && by == Some(moderator)) else {
        return Ok(Moderated::Changed);
    };
    let reopened = tx.execute(
        "UPDATE reports SET resolved_at = NULL WHERE review_id = ?1 AND resolved_at = ?2",
        params![id, at],
    )?;
    let status = match undo {
        Some(s) => {
            tx.execute(
                "UPDATE reviews SET status = undo_status, pub_body = undo_body, pub_name = undo_name,
                   pub_at = undo_at, reason = undo_reason, note = undo_note, down_reason = NULL, down_note = NULL
                 WHERE id = ?1",
                [id],
            )?;
            s
        }
        // decided before undo_status existed: published with the reports, else waiting
        None if reopened > 0 => {
            tx.execute(
                "UPDATE reviews SET status = 'approved', reason = NULL, note = NULL,
                   pub_body = body, pub_name = author_name, pub_at = updated_at WHERE id = ?1",
                [id],
            )?;
            "approved".into()
        }
        None => {
            tx.execute(
                "UPDATE reviews SET status = 'pending', reason = NULL, note = NULL,
                   pub_body = NULL, pub_name = NULL, pub_at = NULL WHERE id = ?1",
                [id],
            )?;
            "pending".into()
        }
    };
    // nothing left to undo: a second Undo finds no decision of this moderator
    tx.execute(
        "UPDATE reviews SET moderated_by = NULL, moderated_at = NULL, undo_status = NULL, undo_body = NULL,
           undo_name = NULL, undo_at = NULL, undo_reason = NULL, undo_note = NULL WHERE id = ?1",
        [id],
    )?;
    Ok(Moderated::Done(match status.as_str() {
        "approved" => "approved",
        "rejected" => "rejected",
        _ => "pending",
    }))
}

/// Fill in `signals` by comparing with everything written in the last SIGNAL_DAYS.
fn add_signals(c: &Connection, list: &mut [QueuedReview]) -> Result<()> {
    let since = now() - SIGNAL_DAYS * DAY;
    let mut texts: HashMap<String, HashMap<i64, usize>> = HashMap::new(); // text -> author -> how often
    let mut young: HashMap<String, HashSet<i64>> = HashMap::new(); // server -> its young accounts
    // a server that doesn't tell an account's age: since when it is known here
    let mut st = c.prepare(
        "SELECT v.user_id, v.body, u.instance, COALESCE(u.account_created_at, u.created_at) > ?1
         FROM reviews v JOIN users u ON u.id = v.user_id WHERE v.updated_at > ?1 OR v.status = 'pending'",
    )?;
    let mut rows = st.query([since])?;
    while let Some(r) = rows.next()? {
        let user: i64 = r.get(0)?;
        *texts
            .entry(same_text_key(&r.get::<_, String>(1)?))
            .or_default()
            .entry(user)
            .or_default() += 1;
        let instance: String = r.get(2)?;
        if r.get(3)? && !instance.is_empty() && instance != "deltachat" {
            young.entry(instance).or_default().insert(user);
        }
    }
    for q in list {
        let key = same_text_key(&q.body);
        if let Some(by) = texts.get(&key) {
            q.signals.same_text_own = by.get(&q.author.id).map_or(0, |n| n - 1);
            if key.chars().count() >= SAME_TEXT_MIN {
                q.signals.same_text_people = by.keys().filter(|id| **id != q.author.id).count();
            }
        }
        // only on the young accounts themselves, not on everybody from that server
        q.signals.server_new_accounts = young
            .get(&q.author.instance)
            .filter(|ids| ids.contains(&q.author.id) && ids.len() >= SERVER_NEW_ACCOUNTS)
            .map_or(0, HashSet::len);
    }
    Ok(())
}

impl Db {
    /// Write or replace this person's review of `app`. It (again) waits for a moderator; a version already
    /// published stays in the store until then, and so do open reports about it.
    /// Every edit moves updated_at forward (by a second at least), which moderators' decisions check.
    pub fn save_review(&self, user_id: i64, app: &str, body: &str) -> Result<i64> {
        let c = self.0.lock().unwrap();
        c.execute(
            &format!("INSERT INTO reviews (user_id, app_id, body, status, created_at, updated_at, author_name)
               SELECT ?1, ?2, ?3, 'pending', ?4, ?4, (SELECT COALESCE(nickname, name) FROM users WHERE id = ?1) {ACCOUNT_EXISTS}
             ON CONFLICT(user_id, app_id) DO UPDATE SET body = excluded.body, author_name = excluded.author_name,
               status = 'pending', reason = NULL,
               note = NULL, moderated_by = NULL, moderated_at = NULL,
               undo_status = NULL, undo_body = NULL, undo_name = NULL, undo_at = NULL, undo_reason = NULL, undo_note = NULL,
               updated_at = MAX(excluded.updated_at, reviews.updated_at + 1)"),
            params![user_id, app, body, now()],
        )?;
        let id: i64 = c.query_row(
            "SELECT id FROM reviews WHERE user_id = ?1 AND app_id = ?2",
            params![user_id, app],
            |r| r.get(0),
        )?;
        // reports were about a text that is gone, unless the store still shows it
        c.execute(
            "DELETE FROM reports WHERE review_id = ?1 AND (SELECT pub_body IS NULL FROM reviews WHERE id = ?1)",
            [id],
        )?;
        Ok(id)
    }

    /// Delete this person's review of `app`, every version of it. True if one was published (the export changes).
    pub fn delete_review(&self, user_id: i64, app: &str) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let was: Option<bool> = c
            .query_row(
                "SELECT pub_body IS NOT NULL FROM reviews WHERE user_id = ?1 AND app_id = ?2",
                params![user_id, app],
                |r| r.get(0),
            )
            .optional()?;
        c.execute(
            "DELETE FROM reviews WHERE user_id = ?1 AND app_id = ?2",
            params![user_id, app],
        )?;
        Ok(was == Some(true))
    }

    pub fn my_reviews(&self, user_id: i64) -> Result<Vec<MyReview>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT v.id, v.app_id, v.body, r.stars, v.status, v.reason, v.note, v.updated_at, v.pub_body IS NOT NULL,
               CASE WHEN v.status != 'approved' THEN v.pub_body END, v.down_reason, v.down_note, v.author_name,
               CASE WHEN v.pub_body IS NOT NULL THEN v.pub_name END FROM reviews v
             LEFT JOIN ratings r ON r.user_id = v.user_id AND r.app_id = v.app_id
             WHERE v.user_id = ?1 ORDER BY v.updated_at DESC",
        )?;
        let rows = st.query_map([user_id], |r| {
            Ok(MyReview {
                id: r.get(0)?,
                app_id: r.get(1)?,
                body: r.get(2)?,
                stars: r.get(3)?,
                status: r.get(4)?,
                reason: r.get(5)?,
                note: r.get(6)?,
                updated_at: r.get(7)?,
                published: r.get(8)?,
                public_body: r.get(9)?,
                taken_down: r
                    .get::<_, Option<String>>(10)?
                    .map(|why| Ok::<_, rusqlite::Error>((why, r.get(11)?)))
                    .transpose()?,
                written_as: r.get(12)?,
                public_name: r.get(13)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Published reviews of every app, newest first, for the export.
    pub fn public_reviews(&self) -> Result<Vec<(String, Vec<PublicReview>)>> {
        self.public_reviews_in(None)
    }

    /// The same for one app.
    pub fn public_reviews_of(&self, app: &str) -> Result<Vec<PublicReview>> {
        let one = self.public_reviews_in(Some(app))?.pop();
        Ok(one.map(|(_, r)| r).unwrap_or_default())
    }

    fn public_reviews_in(&self, app: Option<&str>) -> Result<Vec<(String, Vec<PublicReview>)>> {
        let c = self.0.lock().unwrap();
        let only = app.map_or("", |_| "AND v.app_id = ?1");
        let mut st = c.prepare(&format!(
            "SELECT v.app_id, v.id, v.pub_name,
               CASE WHEN u.show_handle = 1 AND v.pub_name != '' THEN u.identity ELSE '' END, r.stars, v.pub_body,
               v.pub_at, (SELECT COUNT(*) FROM helpful h WHERE h.review_id = v.id) AS n
             FROM reviews v
             JOIN users u ON u.id = v.user_id
             LEFT JOIN ratings r ON r.user_id = v.user_id AND r.app_id = v.app_id
             WHERE v.pub_body IS NOT NULL {only} ORDER BY v.app_id, n DESC, v.pub_at DESC",
        ))?;
        let rows = st.query_map(rusqlite::params_from_iter(app), |r| {
            Ok((
                r.get::<_, String>(0)?,
                PublicReview {
                    id: r.get(1)?,
                    name: public_name(r.get(2)?),
                    handle: linked(
                        &r.get::<_, String>(2)?,
                        crate::auth::handle(&r.get::<_, String>(3)?),
                    ),
                    profile: linked(
                        &r.get::<_, String>(2)?,
                        profile_url(&r.get::<_, String>(3)?),
                    ),
                    stars: r.get(4)?,
                    body: r.get(5)?,
                    date: r.get(6)?,
                    helpful: r.get(7)?,
                },
            ))
        })?;
        let mut out: Vec<(String, Vec<PublicReview>)> = Vec::new();
        for row in rows {
            let (app, rev) = row?;
            match out.last_mut() {
                Some((a, list)) if *a == app => list.push(rev),
                _ => out.push((app, vec![rev])),
            }
        }
        Ok(out)
    }

    /// Reviews to moderate: waiting (by person, who waits longest first), published with open reports, or decided
    /// (newest first). Of each person at most WAITING_PER_PERSON waiting reviews, so nobody can fill the list.
    pub fn queue(&self, which: Queue, limit: i64, me: i64) -> Result<Vec<QueuedReview>> {
        self.queued(which, None, limit, me)
    }

    /// All waiting reviews of one person, oldest first.
    pub fn waiting_of(&self, user_id: i64, limit: i64, me: i64) -> Result<Vec<QueuedReview>> {
        self.queued(Queue::Waiting, Some(user_id), limit, me)
    }

    fn queued(
        &self,
        which: Queue,
        of: Option<i64>,
        limit: i64,
        me: i64,
    ) -> Result<Vec<QueuedReview>> {
        let c = self.0.lock().unwrap();
        let filter = match which {
            Queue::Waiting if of.is_some() => {
                "v.status = 'pending' ORDER BY v.updated_at, v.id"
            }
            Queue::Waiting => {
                "v.status = 'pending' AND w.nth <= ?4 ORDER BY w.first, v.user_id, w.nth"
            }
            Queue::Reported => {
                "v.pub_body IS NOT NULL AND v.id IN (SELECT review_id FROM reports WHERE resolved_at IS NULL)
                 ORDER BY v.updated_at ASC"
            }
            Queue::Decided => "v.status != 'pending' ORDER BY v.moderated_at DESC",
        };
        // reports are about what the store shows, under the name it shows
        let name = match which {
            Queue::Reported => "v.pub_name",
            _ => "v.author_name",
        };
        let mut st = c.prepare(&format!(
            "SELECT v.id, v.app_id, v.body, r.stars, v.status, v.reason, v.note, v.updated_at,
               CASE WHEN m.id IS NULL THEN NULL WHEN m.name = '' THEN 'Unnamed account' ELSE m.name END, v.moderated_at,
               u.id, {name}, u.identity, u.instance, u.account_created_at, u.post_count,
               (SELECT COUNT(*) FROM reviews x WHERE x.user_id = u.id),
               (SELECT COUNT(*) FROM reviews x WHERE x.user_id = u.id AND x.pub_body IS NOT NULL),
               -- the +: look through the author's few reviews, not through all with that status
               (SELECT COUNT(*) FROM reviews x WHERE x.user_id = u.id AND +x.status = 'rejected'),
               (SELECT COUNT(*) FROM helpful h WHERE h.user_id = u.id),
               (SELECT COUNT(*) FROM helpful h WHERE h.review_id = v.id), u.name,
               CASE WHEN v.status != 'approved' THEN v.pub_body END, u.id = ?2,
               CASE WHEN v.status != 'approved' THEN v.pub_at END,
               (SELECT COUNT(*) FROM reviews x WHERE x.user_id = u.id AND +x.status = 'pending')
             FROM reviews v
             LEFT JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at, id) AS nth,
                          MIN(updated_at) OVER (PARTITION BY user_id) AS first
                        FROM reviews WHERE status = 'pending') w ON w.id = v.id
             JOIN users u ON u.id = v.user_id
             LEFT JOIN users m ON m.id = v.moderated_by
             LEFT JOIN ratings r ON r.user_id = v.user_id AND r.app_id = v.app_id
             WHERE (?3 IS NULL OR v.user_id = ?3) AND ?4 > 0 AND {filter} LIMIT ?1"
        ))?;
        let mut list = st
            .query_map(params![limit, me, of, WAITING_PER_PERSON], |r| {
                Ok(QueuedReview {
                    id: r.get(0)?,
                    app_id: r.get(1)?,
                    body: r.get(2)?,
                    stars: r.get(3)?,
                    status: r.get(4)?,
                    reason: r.get(5)?,
                    note: r.get(6)?,
                    updated_at: r.get(7)?,
                    moderated_by: r.get(8)?,
                    moderated_at: r.get(9)?,
                    author: Author {
                        id: r.get(10)?,
                        name: public_name(r.get(11)?),
                        account_name: r.get(21)?,
                        name_warning: looks_official(&r.get::<_, String>(11)?),
                        identity: r.get(12)?,
                        instance: r.get(13)?,
                        account_created_at: r.get(14)?,
                        post_count: r.get(15)?,
                        reviews: r.get(16)?,
                        approved: r.get(17)?,
                        rejected: r.get(18)?,
                        helpful_given: r.get(19)?,
                        waiting: r.get(25)?,
                    },
                    helpful: r.get(20)?,
                    reports: vec![],
                    public_body: r.get(22)?,
                    own: r.get(23)?,
                    public_at: r.get(24)?,
                    signals: Signals::default(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut rep = c.prepare(
            "SELECT reason, COUNT(*) FROM reports WHERE review_id = ?1 AND resolved_at IS NULL GROUP BY reason ORDER BY 2 DESC",
        )?;
        for q in &mut list {
            q.reports = rep
                .query_map([q.id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
        }
        if which != Queue::Decided && !list.is_empty() {
            add_signals(&c, &mut list)?;
        }
        Ok(list)
    }

    /// How many are waiting and how many published reviews have open reports.
    pub fn queue_counts(&self) -> Result<(i64, i64)> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT (SELECT COUNT(*) FROM reviews WHERE status = 'pending'),
                    (SELECT COUNT(DISTINCT p.review_id) FROM reports p JOIN reviews v ON v.id = p.review_id
                     WHERE p.resolved_at IS NULL AND v.pub_body IS NOT NULL)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }

    pub fn reported_lists_count(&self) -> Result<i64> {
        let sql = format!("SELECT COUNT(*) FROM lists WHERE {LIST_REPORTED}");
        let c = self.0.lock().unwrap();
        Ok(c.query_row(&sql, [], |r| r.get(0))?)
    }

    /// A decision on a review. On the latest text (`public` false): publish it (it becomes the version the store
    /// shows, and open reports close: they were about an older one), or don't (an edit waits no more; the version
    /// the store shows, if any, stays, with its reports, unless the text turned down is that version: then it is
    /// taken down). On the version the store shows while an edit waits (`public`, from the reported list): keep
    /// it (its reports close) or take it down. `seen` is what the moderator looked at: updated_at, or with `public`
    /// the shown version's time; if that changed since, nothing happens.
    /// Own reviews: a reviewer (`reviewer`) may decide on their own, except about reports, which are for
    /// somebody else; with nobody else (`alone`), anything goes.
    #[allow(clippy::too_many_arguments)]
    pub fn moderate(
        &self,
        id: i64,
        moderator: i64,
        seen: i64,
        approve: bool,
        public: bool,
        (reviewer, alone): (bool, bool),
        reason: Option<&str>,
        note: Option<&str>,
    ) -> Result<Moderated> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let done = moderate_in(
            &tx,
            id,
            moderator,
            seen,
            approve,
            public,
            (reviewer, alone),
            reason,
            note,
        )?;
        tx.commit()?;
        Ok(done)
    }

    /// Turn down several waiting reviews of one person at once: all of `seen` (number and updated_at) that still
    /// wait with the text the moderator saw. Those edited, deleted or decided meanwhile are left alone.
    /// The numbers of the ones turned down; versions the store shows stay, as with a single decision.
    pub fn reject_waiting(
        &self,
        author: i64,
        seen: &[(i64, i64)],
        moderator: i64,
        own: (bool, bool),
        reason: &str,
        note: Option<&str>,
    ) -> Result<Vec<i64>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let mut done = vec![];
        for &(id, at) in seen {
            // another moderator may have published it since, which doesn't change updated_at
            let waits = tx
                .query_row(
                    "SELECT 1 FROM reviews WHERE id = ?1 AND user_id = ?2 AND status = 'pending'",
                    [id, author],
                    |_| Ok(()),
                )
                .optional()?
                .is_some();
            if waits
                && let Moderated::Done(_) = moderate_in(
                    &tx,
                    id,
                    moderator,
                    at,
                    false,
                    false,
                    own,
                    Some(reason),
                    note,
                )?
            {
                done.push(id);
            }
        }
        tx.commit()?;
        Ok(done)
    }

    /// Undo for `reject_waiting`: what `reopen` does, for each of them. The numbers of those that wait again.
    pub fn reopen_rejected(
        &self,
        author: i64,
        seen: &[(i64, i64)],
        moderator: i64,
        own: (bool, bool),
    ) -> Result<Vec<i64>> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let mut done = vec![];
        for &(id, at) in seen {
            let rejected = tx
                .query_row(
                    "SELECT 1 FROM reviews WHERE id = ?1 AND user_id = ?2 AND status = 'rejected' AND undo_status = 'pending'",
                    [id, author],
                    |_| Ok(()),
                )
                .optional()?
                .is_some();
            if rejected && let Moderated::Done(_) = reopen_in(&tx, id, moderator, at, own)? {
                done.push(id);
            }
        }
        tx.commit()?;
        Ok(done)
    }

    /// Undo this moderator's last decision on a review: its status, reason and the version the store showed come
    /// back, and the reports it closed open again. Only once: a second Undo, or one after the author edited it or
    /// someone else decided, is Changed. `seen` is the updated_at or the shown version's time the decision carried.
    pub fn reopen(
        &self,
        id: i64,
        moderator: i64,
        seen: i64,
        (reviewer, alone): (bool, bool),
    ) -> Result<Moderated> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let done = reopen_in(&tx, id, moderator, seen, (reviewer, alone))?;
        tx.commit()?;
        Ok(done)
    }

    /// How many other accounts may moderate (reviewers and moderators).
    pub fn other_staff(&self, me: i64) -> Result<i64> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT COUNT(*) FROM users WHERE role IN ('reviewer', 'moderator') AND id != ?1",
            [me],
            |r| r.get(0),
        )?)
    }

    /// Delete an account and everything it made: favourites, lists, ratings, reviews (with the helpful votes and reports
    /// on them), the helpful votes and reports it gave, and its sessions. Reviews it moderated stay,
    /// without its name. If it made review decisions on app submissions, those are the store's record
    /// of who approved an app, so the account row stays as "Deleted account" with nothing that
    /// identifies the person; otherwise the row goes too. Ok(true) if a published review went away,
    /// so the public files have to be written again.
    pub fn delete_account(&self, user_id: i64) -> Result<bool> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction()?;
        let published: i64 = tx.query_row(
            "SELECT (SELECT COUNT(*) FROM reviews WHERE user_id = ?1 AND pub_body IS NOT NULL)
                  + (SELECT COUNT(*) FROM ratings WHERE user_id = ?1)
                  + (SELECT COUNT(*) FROM helpful h JOIN reviews v ON v.id = h.review_id
                       WHERE h.user_id = ?1 AND v.pub_body IS NOT NULL)
                  + (SELECT COUNT(*) FROM developer_links WHERE user_id = ?1 AND live_at IS NOT NULL)",
            [user_id],
            |r| r.get(0),
        )?;
        tx.execute("DELETE FROM helpful WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM reports WHERE user_id = ?1", [user_id])?;
        tx.execute(
            "DELETE FROM helpful WHERE review_id IN (SELECT id FROM reviews WHERE user_id = ?1)",
            [user_id],
        )?;
        tx.execute(
            "DELETE FROM reports WHERE review_id IN (SELECT id FROM reviews WHERE user_id = ?1)",
            [user_id],
        )?;
        tx.execute("DELETE FROM reviews WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM ratings WHERE user_id = ?1", [user_id])?;
        // apps stay listed without an owner; the public pull requests stay too
        for table in DEVELOPER_TABLES {
            tx.execute(
                &format!("DELETE FROM {table} WHERE user_id = ?1"),
                [user_id],
            )?;
        }
        tx.execute("DELETE FROM favourites WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM lists WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM sessions WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM passkeys WHERE user_id = ?1", [user_id])?;
        tx.execute("DELETE FROM handoffs WHERE user_id = ?1", [user_id])?;
        tx.execute(
            "UPDATE reviews SET moderated_by = NULL WHERE moderated_by = ?1",
            [user_id],
        )?;
        // The row itself stays, with nothing that identifies the person: account numbers are never given
        // out twice (the log and moderation decisions name accounts by number).
        tx.execute(
                "UPDATE users SET identity = 'deleted:' || id, name = 'Deleted account', role = 'user',
                   instance = '', account_created_at = NULL, post_count = NULL, last_login_at = NULL,
                   role_from_config = 0, show_handle = 0, nickname = NULL, favourites_sync = 1, address_key = NULL,
                   passkey_handle = NULL, backup_hash = NULL WHERE id = ?1",
                [user_id],
            )?;
        tx.commit()?;
        Ok(published > 0)
    }

    /// Accounts with no sign-in (and, for old rows, no creation) since `before` (unix seconds).
    /// Accounts already reduced to "Deleted account" are left out, and accounts with a role: a role from the
    /// configuration would come back at the next sign-in, but without the passkeys that protect it.
    pub fn unused_accounts(&self, before: i64) -> Result<Vec<i64>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "SELECT id FROM users WHERE COALESCE(last_login_at, created_at) < ?1 AND role = 'user' AND identity NOT LIKE 'deleted:%'",
        )?;
        let ids = st
            .query_map([before], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    /// The chosen name on reviews: None = not chosen, Some("") = Anonymous.
    pub fn nickname(&self, user_id: i64) -> Result<Option<String>> {
        let c = self.0.lock().unwrap();
        Ok(
            c.query_row("SELECT nickname FROM users WHERE id = ?1", [user_id], |r| {
                r.get(0)
            })
            .optional()?
            .flatten(),
        )
    }

    pub fn set_nickname(&self, user_id: i64, nickname: &str) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE users SET nickname = ?1 WHERE id = ?2 AND identity NOT LIKE 'deleted:%'",
            params![nickname, user_id],
        )?;
        Ok(())
    }

    pub fn show_handle(&self, user_id: i64) -> Result<bool> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            "SELECT show_handle = 1 FROM users WHERE id = ?1",
            [user_id],
            |r| r.get(0),
        )?)
    }

    pub fn set_show_handle(&self, user_id: i64, on: bool) -> Result<()> {
        self.0.lock().unwrap().execute(
            "UPDATE users SET show_handle = ?1 WHERE id = ?2",
            params![on as i64, user_id],
        )?;
        Ok(())
    }

    /// Mark a published review as helpful, or take that back. Not for your own review.
    /// Ok(false) if there is no such published review of someone else.
    pub fn set_helpful(&self, review_id: i64, user_id: i64, on: bool) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let ok: bool = c
            .query_row(
                "SELECT pub_body IS NOT NULL AND user_id != ?2 FROM reviews WHERE id = ?1",
                params![review_id, user_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(false);
        if !ok {
            return Ok(false);
        }
        if on {
            c.execute(
                &format!("INSERT OR IGNORE INTO helpful (user_id, review_id, created_at) SELECT ?1, ?2, ?3 {ACCOUNT_EXISTS}"),
                params![user_id, review_id, now()],
            )?;
        } else {
            c.execute(
                "DELETE FROM helpful WHERE review_id = ?1 AND user_id = ?2",
                params![review_id, user_id],
            )?;
        }
        Ok(true)
    }

    /// The reviews this person found helpful.
    pub fn my_helpful(&self, user_id: i64) -> Result<Vec<i64>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("SELECT review_id FROM helpful WHERE user_id = ?1")?;
        let rows = st.query_map([user_id], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// A reader reports a published review of someone else (once per reader). False if there is no
    /// such review. A report a moderator already decided on stays closed: reporting again only changes
    /// the reason of an open one, so one reader can't keep putting a kept review back in the queue.
    pub fn report(&self, review_id: i64, user_id: i64, reason: &str) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let published: bool = c
            .query_row(
                "SELECT pub_body IS NOT NULL AND user_id != ?2 FROM reviews WHERE id = ?1",
                params![review_id, user_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(false);
        if !published {
            return Ok(false);
        }
        c.execute(
            &format!("INSERT INTO reports (user_id, review_id, reason, created_at) SELECT ?1, ?2, ?3, ?4 {ACCOUNT_EXISTS}
             ON CONFLICT(review_id, user_id) DO UPDATE SET reason = excluded.reason WHERE reports.resolved_at IS NULL"),
            params![user_id, review_id, reason, now()],
        )?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_signed_request_counts_once() {
        let db = Db::memory().unwrap();
        let user = db
            .upsert_user("fedi:@ann@social.example", "Ann", Role::User)
            .unwrap();
        db.create_signed_session("signed:x", user.id, 60).unwrap();
        db.create_session("y", user.id, SessionKind::Store, 60)
            .unwrap();
        let works = |id: &str, n| match db.signed_request(id, n).unwrap() {
            SignedRequest::New(u) => {
                assert_eq!(u.id, user.id);
                true
            }
            _ => false,
        };
        // out of order, each once
        let numbers = [
            3, 1, 2, 3, 1, 60, 4, 4, 60, 2, 62, 1, 65, 5, 4, 1000, 939, 939, 938, 1000,
        ];
        let first = [
            true, true, true, false, false, true, true, false, false, false, true, false, true,
            true, false, true, true, false, false, false,
        ];
        assert_eq!(numbers.map(|n| works("signed:x", n)), first);
        assert!(matches!(
            db.signed_request("signed:x", 7).unwrap(),
            SignedRequest::Used(1000)
        ));
        assert!(works("signed:x", (1 << 53) - 1));
        assert!(!works("signed:x", (1 << 53) - 1));
        // other sign-ins can't be used this way, and this one in no other
        assert!(!works("y", 1) && !works("z", 1));
    }

    #[test]
    fn late_requests_keep_nothing_for_a_deleted_account() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@social.example", "Ann", Role::User)
            .unwrap();
        let bo = db
            .upsert_user("fedi:@bo@social.example", "Bo", Role::User)
            .unwrap();
        let id = db.save_review(bo.id, "md-docs", "Fine").unwrap();
        db.0.lock()
            .unwrap()
            .execute("UPDATE reviews SET pub_body = body, pub_name = 'Bo'", [])
            .unwrap();
        db.set_address_key(ann.id, Some("old")).unwrap();
        db.delete_account(ann.id).unwrap();
        assert!(db.address_shows("old").unwrap().is_none());
        // requests that were let in just before
        assert!(db.rate(&ann, "md-docs", 5).is_err());
        assert!(db.save_review(ann.id, "md-docs", "Late").is_err());
        let _ = db.set_helpful(id, ann.id, true);
        let _ = db.report(id, ann.id, "spam");
        let _ = db.change_favourites(ann.id, &["md-docs".to_string()], &[], 9);
        let _ = db.set_nickname(ann.id, "Ann");
        let late = ListEdit {
            name: Some("Late".into()),
            ..Default::default()
        };
        assert!(db.make_list(ann.id, &late, 9).is_err());
        assert!(db.set_address_key(ann.id, Some("key")).is_err());
        db.create_session("hash", ann.id, SessionKind::Store, 60)
            .unwrap();
        assert!(
            db.session_user("hash", SessionKind::Store)
                .unwrap()
                .is_none()
        );
        assert_eq!(db.nickname(ann.id).unwrap(), None);
        let c = db.0.lock().unwrap();
        for t in [
            "ratings",
            "reviews",
            "helpful",
            "reports",
            "favourites",
            "lists",
        ] {
            let n: i64 = c
                .query_row(
                    &format!("SELECT COUNT(*) FROM {t} WHERE user_id = ?1"),
                    [ann.id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(n, 0, "{t}");
        }
    }

    #[test]
    fn a_file_replaces_no_stronger_proof() {
        let db = Db::memory().unwrap();
        let u = db
            .upsert_user("fedi:@a@fediverse.example", "A", Role::User)
            .unwrap();
        let proof = |p: &str, source: &str| {
            db.add_owner(u.id, "list", p, source).unwrap();
            db.claims().unwrap().remove(0).proof
        };
        assert_eq!(proof("submission", "7"), "submission");
        assert_eq!(
            proof("repository", "https://github.com/Ada/list"),
            "repository"
        );
        assert_eq!(proof("profile", "github.com/Ada"), "profile");
        assert_eq!(
            proof("repository", "https://github.com/ada/list"),
            "profile"
        );
        // the app moved to another account, so the old proof says nothing about it
        assert_eq!(
            proof("repository", "https://github.com/adam/list"),
            "repository"
        );
    }

    #[test]
    fn signing_out_ends_the_browser_not_other_devices() {
        let db = Db::memory().unwrap();
        let u = db
            .upsert_user("fedi:@a@fediverse.example", "A", Role::Reviewer)
            .unwrap();
        db.create_session_in("page", u.id, SessionKind::Cookie, 60, Some("b1"))
            .unwrap();
        db.create_session_in("store", u.id, SessionKind::Store, 60, Some("b1"))
            .unwrap();
        db.create_session_in("phone", u.id, SessionKind::Store, 60, Some("b2"))
            .unwrap();
        db.create_session("old", u.id, SessionKind::Store, 60)
            .unwrap();
        db.end_browser(Some("store"), None).unwrap();
        assert!(
            db.session_user("page", SessionKind::Cookie)
                .unwrap()
                .is_none()
        );
        assert!(
            db.session_user("phone", SessionKind::Store)
                .unwrap()
                .is_some()
        );
        assert!(
            db.session_user("old", SessionKind::Store)
                .unwrap()
                .is_some()
        );
        // a session from before browsers were noted ends alone
        db.end_browser(Some("old"), None).unwrap();
        assert!(
            db.session_user("phone", SessionKind::Store)
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn store_address() {
        let db = Db::memory().unwrap();
        let [ann, bo] = ["ann", "bo"].map(|n| {
            let id = format!("fedi:@{n}@social.example");
            db.upsert_user(&id, n, Role::User).unwrap()
        });
        db.change_favourites(ann.id, &["z".into(), "a".into()], &[], 9)
            .unwrap();
        assert!(db.address_shows("").unwrap().is_none());
        assert_eq!(db.address_key(ann.id).unwrap(), None);
        db.set_address_key(ann.id, Some("one")).unwrap();
        db.set_address_key(bo.id, Some("other")).unwrap();
        assert_eq!(db.address_shows("one").unwrap().unwrap().0, ["z", "a"]);
        assert!(db.address_shows("other").unwrap().unwrap().0.is_empty());
        db.set_address_key(ann.id, Some("two")).unwrap();
        assert!(db.address_shows("one").unwrap().is_none());
        db.set_favourites_sync(ann.id, false).unwrap();
        assert!(db.address_shows("two").unwrap().unwrap().0.is_empty());
        db.set_address_key(ann.id, None).unwrap();
        assert!(db.address_shows("two").unwrap().is_none());
    }

    #[test]
    fn lists() {
        let db = Db::memory().unwrap();
        let [ann, bo] = ["ann", "bo"].map(|n| {
            let id = format!("fedi:@{n}@social.example");
            db.upsert_user(&id, n, Role::User).unwrap().id
        });
        let ids = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let apps = |db: &Db, u| db.lists(u).unwrap().1[0].apps.clone();
        let new = ListEdit {
            name: Some("Games".into()),
            add: ids(&["a", "b", "a", "c"]),
            ..Default::default()
        };
        assert_eq!(db.lists(ann).unwrap(), (1, vec![]));
        let id = db.make_list(ann, &new, 1).unwrap().unwrap();
        assert!(db.make_list(ann, &new, 1).unwrap().is_none(), "enough");
        assert_eq!(apps(&db, ann), ids(&["a", "b", "c"]));
        // another device added "d" meanwhile, and "x" was never there
        let change = |f: fn(&mut ListEdit)| {
            let mut e = ListEdit::default();
            f(&mut e);
            e
        };
        let add = change(|e| e.add = vec!["d".into()]);
        assert_eq!(db.change_list(ann, id, &add, 3).unwrap(), Some(false));
        assert_eq!(db.change_list(ann, id, &add, 4).unwrap(), Some(true));
        let sort = change(|e| e.order = ["c", "x", "a", "b"].map(String::from).into());
        db.change_list(ann, id, &sort, 4).unwrap();
        assert_eq!(apps(&db, ann), ids(&["c", "a", "b", "d"]));
        let remove = change(|e| e.remove = vec!["a".into()]);
        db.change_list(ann, id, &remove, 4).unwrap();
        db.change_list(ann, id, &remove, 4).unwrap(); // nothing new: the version stays
        assert_eq!(apps(&db, ann), ids(&["c", "b", "d"]));
        assert_eq!(db.lists(ann).unwrap().0, 5);
        assert_eq!(db.lists(ann).unwrap().1[0].name, "Games");

        // somebody else can't touch it
        assert_eq!(db.change_list(bo, id, &remove, 4).unwrap(), None);
        db.delete_list(bo, id).unwrap();
        assert_eq!(db.lists(ann).unwrap().1.len(), 1);
        db.set_address_key(ann, Some("key")).unwrap();
        let (favs, shown) = db.address_shows("key").unwrap().unwrap();
        assert!(favs.is_empty() && shown.len() == 1);

        db.make_list(bo, &new, 1).unwrap();
        db.delete_list(ann, id).unwrap();
        assert!(db.make_list(ann, &new, 1).unwrap().unwrap() > id);
        db.delete_account(ann).unwrap();
        assert!(db.lists(ann).unwrap().1.is_empty());
        assert_eq!(db.lists(bo).unwrap().1.len(), 1);
    }

    #[test]
    fn shared_lists() {
        let db = Db::memory().unwrap();
        let person = |n: &str, role| {
            let id = format!("fedi:@{n}@social.example");
            db.upsert_user(&id, n, role).unwrap().id
        };
        let (ann, bo, mo) = (
            person("ann", Role::User),
            person("bo", Role::User),
            person("mo", Role::Moderator),
        );
        let new = ListEdit {
            name: Some("Games".into()),
            add: vec!["a".into()],
            ..Default::default()
        };
        let id = db.make_list(ann, &new, 9).unwrap().unwrap();
        let link = |u, key| db.set_list_link(u, id, key).unwrap();
        let shown = |key| db.shared_list(key).unwrap().map(|l| l.name);
        assert!(matches!(link(bo, Some("bos")), LinkChange::NoList));
        assert!(shown("bos").is_none());
        link(ann, Some("one"));
        assert_eq!(shown("one").unwrap(), "Games");
        assert_eq!(db.lists(ann).unwrap().1[0].link.as_deref(), Some("one"));
        // a change of the list keeps its link, and a store address doesn't tell it
        db.change_list(ann, id, &new, 9).unwrap();
        db.set_address_key(ann, Some("address")).unwrap();
        let lists = db.address_shows("address").unwrap().unwrap().1;
        assert_eq!((lists.len(), &lists[0].link), (1, &None));
        link(ann, Some("two"));
        assert!(shown("one").is_none() && shown("two").is_some());

        // moderators see it once it is reported
        assert!(!db.report_list("one", "spam").unwrap());
        assert!(matches!(
            db.decide_list(id, mo, false, Some(true)).unwrap(),
            ListDecision::NoList
        ));
        assert!(db.report_list("two", "spam").unwrap());
        assert!(db.report_list("two", "spam").unwrap());
        let seen = db.reported_lists(mo).unwrap();
        assert_eq!(seen[0].reports, [("spam".to_string(), 2)]);
        assert!(!seen[0].own);
        assert_eq!(db.reported_lists_count().unwrap(), 1);
        let decide = |me, alone, b| db.decide_list(id, me, alone, b).unwrap();
        assert!(matches!(decide(ann, false, None), ListDecision::Own));
        assert!(matches!(decide(mo, false, Some(true)), ListDecision::Done(o) if o == ann));
        assert!(shown("two").is_none());
        // still there for moderators, to take it back, but nothing waits for them
        let seen = db.reported_lists(mo).unwrap();
        assert!(seen[0].off && seen[0].reports.is_empty());
        assert_eq!(db.reported_lists_count().unwrap(), 0);
        assert!(matches!(decide(mo, false, None), ListDecision::Off));
        assert!(matches!(link(ann, Some("three")), LinkChange::Blocked));
        assert!(db.lists(ann).unwrap().1[0].blocked);
        decide(mo, false, Some(false));
        assert!(db.reported_lists(mo).unwrap().is_empty());
        assert!(shown("two").is_some());

        db.report_list("two", "other").unwrap();
        link(ann, None);
        assert!(shown("two").is_none());
        assert_eq!(db.reported_lists_count().unwrap(), 0);
        link(ann, Some("four"));
        db.delete_account(ann).unwrap();
        assert!(shown("four").is_none());
        let c = db.0.lock().unwrap();
        let left: i64 = c
            .query_row("SELECT COUNT(*) FROM list_reports", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn favourites() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@a.example", "Ann", Role::User)
            .unwrap();
        let bo = db.upsert_user("dc:BO", "Bo", Role::User).unwrap();
        let ids = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            db.favourites(ann.id).unwrap(),
            (true, 1, vec![]),
            "on by default"
        );

        assert!(
            db.change_favourites(ann.id, &ids(&["z", "a"]), &[], 3)
                .unwrap()
        );
        assert!(
            db.change_favourites(ann.id, &ids(&["z", "m"]), &ids(&["a", "nope"]), 3)
                .unwrap()
        );
        assert_eq!(db.favourites(ann.id).unwrap(), (true, 3, ids(&["z", "m"])));
        // nothing new: the version stays
        db.change_favourites(ann.id, &ids(&["z"]), &ids(&["nope"]), 3)
            .unwrap();
        // too many: nothing changes, the removal neither
        assert!(
            !db.change_favourites(ann.id, &ids(&["b", "c", "d"]), &ids(&["z"]), 3)
                .unwrap()
        );
        assert_eq!(db.favourites(ann.id).unwrap(), (true, 3, ids(&["z", "m"])));
        assert!(db.change_favourites(bo.id, &ids(&["z"]), &[], 3).unwrap());

        // off deletes, and nothing is saved until it is on again
        db.set_favourites_sync(ann.id, false).unwrap();
        db.change_favourites(ann.id, &ids(&["z"]), &[], 3).unwrap();
        assert_eq!(db.favourites(ann.id).unwrap(), (false, 4, vec![]));
        db.set_favourites_sync(ann.id, true).unwrap();
        db.change_favourites(ann.id, &ids(&["q"]), &[], 3).unwrap();
        assert_eq!(db.favourites(ann.id).unwrap(), (true, 6, ids(&["q"])));

        db.create_session("store", ann.id, SessionKind::Store, 60)
            .unwrap();
        db.create_session("cookie", ann.id, SessionKind::Cookie, 60)
            .unwrap();
        assert_eq!(db.versions("store").unwrap().unwrap().favourites, 6);
        assert_eq!(db.versions("cookie").unwrap(), None);

        // they go with the account, and only with that one
        db.delete_account(ann.id).unwrap();
        assert_eq!(db.favourites(ann.id).unwrap().2, ids(&[]));
        assert_eq!(db.favourites(bo.id).unwrap().2, ids(&["z"]));
        assert_eq!(db.versions("store").unwrap(), None);
    }

    #[test]
    fn login_codes_work_once() {
        let db = Db::memory().unwrap();
        assert!(db.use_code("deltachat:abc").unwrap());
        assert!(!db.use_code("deltachat:abc").unwrap());
        assert!(db.use_code("deltachat:def").unwrap());
    }

    #[test]
    fn old_app_registrations_are_renewed() {
        let db = Db::memory().unwrap();
        db.save_fedi_app("social.example", "cb", "My store", "id1", "s1")
            .unwrap();
        assert!(
            db.fedi_app("social.example", "cb", "My store", 3600)
                .unwrap()
                .is_some()
        );
        db.0.lock()
            .unwrap()
            .execute("UPDATE fedi_apps SET created_at = created_at - 7200", [])
            .unwrap();
        assert!(
            db.fedi_app("social.example", "cb", "My store", 3600)
                .unwrap()
                .is_none()
        );
        db.save_fedi_app("social.example", "cb", "My store", "id2", "s2")
            .unwrap();
        // a renamed store registers again, under its new name
        assert!(
            db.fedi_app("social.example", "cb", "New name", 3600)
                .unwrap()
                .is_none()
        );
        db.forget_fedi_app("social.example", "id2").unwrap();
        assert!(
            db.fedi_app("social.example", "cb", "My store", 3600)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn roles_are_kept_on_login() {
        let db = Db::memory().unwrap();
        let u = db.upsert_user("dc:abc", "Ann", Role::User).unwrap();
        assert!(db.set_role(u.id, Role::Reviewer).unwrap());
        // a role given by hand stays when configuration gives none
        let u = db.upsert_user("dc:abc", "Ann B.", Role::User).unwrap();
        assert_eq!(u.role, Role::Reviewer);
        assert_eq!(u.name, "Ann B.");
    }

    #[test]
    fn configured_roles_can_be_taken_away() {
        let db = Db::memory().unwrap();
        let u = db.upsert_user("dc:abc", "Ann", Role::Reviewer).unwrap();
        assert_eq!(u.role, Role::Reviewer);
        // configuration changes take effect at the next login
        let u = db.upsert_user("dc:abc", "Ann", Role::Moderator).unwrap();
        assert_eq!(u.role, Role::Moderator);
        // off the list: back to a plain user
        let u = db.upsert_user("dc:abc", "Ann", Role::User).unwrap();
        assert_eq!(u.role, Role::User);
        // and a reviewer taking it away by hand works for a configured role until the next login
        let u = db.upsert_user("dc:abc", "Ann", Role::Moderator).unwrap();
        db.set_role(u.id, Role::User).unwrap();
        assert_eq!(db.user(u.id).unwrap().unwrap().role, Role::User);
    }

    #[test]
    fn config_roles_follow_the_config_at_startup() {
        let db = Db::memory().unwrap();
        let gone = db.upsert_user("dc:gone", "G", Role::Reviewer).unwrap();
        let kept = db.upsert_user("dc:kept", "K", Role::Moderator).unwrap();
        let by_hand = db.upsert_user("dc:hand", "H", Role::User).unwrap();
        db.set_role(by_hand.id, Role::Moderator).unwrap();
        db.create_session("s", gone.id, SessionKind::Cookie, 60)
            .unwrap();
        let n = db
            .apply_config_roles(|i| (i == "dc:kept").then_some(Role::Moderator))
            .unwrap();
        assert_eq!(n, 1);
        // the open session loses the role right away
        let u = db.session_user("s", SessionKind::Cookie).unwrap().unwrap();
        assert_eq!(u.role, Role::User);
        assert_eq!(db.user(kept.id).unwrap().unwrap().role, Role::Moderator);
        assert_eq!(db.user(by_hand.id).unwrap().unwrap().role, Role::Moderator);
    }

    #[test]
    fn older_databases_get_the_new_columns() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
               role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
             CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
               created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
             INSERT INTO users (identity, name, role, created_at) VALUES ('dc:old', 'Old', 'reviewer', 1);
             INSERT INTO sessions VALUES ('old', 1, 1, 99999999999);",
        )
        .unwrap();
        let db = Db::init(c).unwrap();
        let u = db
            .session_user("old", SessionKind::Cookie)
            .unwrap()
            .unwrap();
        assert_eq!((u.identity.as_str(), u.role), ("dc:old", Role::Reviewer));
        db.upsert_user("dc:new", "New", Role::User).unwrap();
    }

    #[test]
    fn downloads_last_30_days_and_total() {
        let db = Db::memory().unwrap();
        for (app, day) in [
            ("old", 70),
            ("old", 70),
            ("old", 70),
            ("new", 71),
            ("new", 100),
        ] {
            db.count_download(app, day).unwrap();
        }
        let row = |app: &str, last30, total| Downloads {
            app: app.into(),
            last30,
            total,
        };
        assert_eq!(
            db.downloads(100).unwrap(),
            [row("new", 2, 2), row("old", 0, 3)]
        );
    }

    #[test]
    fn sessions_expire() {
        let db = Db::memory().unwrap();
        let u = db.upsert_user("x", "X", Role::User).unwrap();
        db.create_session("live", u.id, SessionKind::Cookie, 60)
            .unwrap();
        db.create_session("dead", u.id, SessionKind::Cookie, -1)
            .unwrap();
        db.create_session("store", u.id, SessionKind::Store, 60)
            .unwrap();
        assert!(
            db.session_user("live", SessionKind::Cookie)
                .unwrap()
                .is_some()
        );
        assert!(
            db.session_user("dead", SessionKind::Cookie)
                .unwrap()
                .is_none()
        );
        // a store token is not a cookie session and the other way round
        assert!(
            db.session_user("store", SessionKind::Cookie)
                .unwrap()
                .is_none()
        );
        assert!(
            db.session_user("live", SessionKind::Store)
                .unwrap()
                .is_none()
        );
        assert!(
            db.session_user("store", SessionKind::Store)
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn one_rating_per_account_per_app() {
        let db = Db::memory().unwrap();
        let p = |id: &'static str| Profile {
            identity: id,
            name: id,
            instance: "fediverse.example",
            account_created_at: Some(1),
            post_count: Some(2),
        };
        let a = db.login_user(&p("a"), Role::User).unwrap();
        let b = db.login_user(&p("b"), Role::User).unwrap();
        db.rate(&a, "md-docs", 5).unwrap();
        db.rate(&a, "md-docs", 4).unwrap(); // replaces
        db.rate(&b, "md-docs", 1).unwrap();
        db.rate(&b, "halvsies", 3).unwrap();
        let s = db.summaries().unwrap();
        for (app, one) in &s {
            assert_eq!(db.summary(app).unwrap().as_ref(), Some(one));
        }
        assert_eq!(db.summary("unrated").unwrap(), None);
        assert_eq!(s[0].0, "halvsies");
        assert_eq!(
            s[1],
            (
                "md-docs".into(),
                Summary {
                    count: 2,
                    average: 2.5,
                    histogram: [1, 0, 0, 1, 0]
                }
            )
        );
        assert!(db.unrate(b.id, "md-docs").unwrap());
        assert!(
            !db.unrate(b.id, "md-docs").unwrap(),
            "nothing left to remove"
        );
        assert_eq!(db.summaries().unwrap()[1].1.count, 1);
        let v = db.recent_votes(10).unwrap();
        assert_eq!(
            (v[0].instance.as_str(), v[0].post_count),
            ("fediverse.example", Some(2))
        );
    }

    #[test]
    fn reviews_wait_for_a_moderator() {
        let db = Db::memory().unwrap();
        let p = |id: &'static str| Profile {
            identity: id,
            name: id,
            instance: "fediverse.example",
            account_created_at: None,
            post_count: None,
        };
        let a = db
            .login_user(&p("fedi:@a@fediverse.example"), Role::User)
            .unwrap();
        let m = db.login_user(&p("m"), Role::Moderator).unwrap();
        let r = db.login_user(&p("r"), Role::User).unwrap();
        db.rate(&a, "md-docs", 5).unwrap();
        let id = db.save_review(a.id, "md-docs", "Great").unwrap();
        assert!(db.public_reviews().unwrap().is_empty());
        assert_eq!(db.queue_counts().unwrap(), (1, 0));
        assert!(
            !db.report(id, r.id, "spam").unwrap(),
            "can't report what isn't published"
        );
        let seen = |db: &Db| db.my_reviews(a.id).unwrap()[0].updated_at;
        assert_eq!(
            db.moderate(id, m.id, seen(&db), true, false, (false, false), None, None)
                .unwrap(),
            Moderated::Done("approved")
        );
        let pubs = db.public_reviews().unwrap();
        assert_eq!(
            (pubs[0].1[0].handle.as_str(), pubs[0].1[0].stars),
            ("", Some(5)),
            "the handle is private until the author shows it"
        );
        // the handle is private until the author shows it
        assert_eq!(pubs[0].1[0].handle, "");
        assert!(
            !db.set_helpful(id, a.id, true).unwrap(),
            "not your own review"
        );
        assert!(db.set_helpful(id, r.id, true).unwrap());
        assert!(db.set_helpful(id, r.id, true).unwrap()); // once per reader
        db.set_show_handle(a.id, true).unwrap();
        let pubs = db.public_reviews().unwrap();
        assert_eq!(
            serde_json::to_value(db.public_reviews_of(&pubs[0].0).unwrap()).unwrap(),
            serde_json::to_value(&pubs[0].1).unwrap()
        );
        assert!(db.public_reviews_of("unreviewed").unwrap().is_empty());
        assert_eq!(
            (pubs[0].1[0].handle.as_str(), pubs[0].1[0].helpful),
            ("@a@fediverse.example", 1)
        );
        assert_eq!(db.my_helpful(r.id).unwrap(), vec![id]);
        assert!(db.report(id, r.id, "spam").unwrap());
        assert!(db.report(id, r.id, "abusive").unwrap()); // once per reader: replaces
        let rep = db.queue(Queue::Reported, 10, 0).unwrap();
        assert_eq!(rep[0].reports, vec![("abusive".to_string(), 1)]);
        // keeping it closes the reports
        db.moderate(id, m.id, seen(&db), true, false, (false, false), None, None)
            .unwrap();
        assert_eq!(db.queue_counts().unwrap(), (0, 0));
        // and the same reader reporting again doesn't put it back
        assert!(db.report(id, r.id, "spam").unwrap());
        assert_eq!(db.queue_counts().unwrap(), (0, 0));
        // editing sends it back to the queue; the store keeps the approved version until then
        let before = db.public_reviews().unwrap()[0].1[0].body.clone();
        db.save_review(a.id, "md-docs", "Great, but").unwrap();
        assert_eq!(db.public_reviews().unwrap()[0].1[0].body, before);
        let w = db.queue(Queue::Waiting, 10, 0).unwrap();
        assert_eq!((w[0].author.reviews, w[0].author.approved), (1, 1));
        db.moderate(
            id,
            m.id,
            seen(&db),
            false,
            false,
            (false, false),
            Some("spam"),
            Some("links"),
        )
        .unwrap();
        // the edit wasn't published: the author sees why, and the store still shows the earlier version
        let mine = db.my_reviews(a.id).unwrap();
        assert_eq!(
            (mine[0].status.as_str(), mine[0].reason.as_deref()),
            ("rejected", Some("spam"))
        );
        assert_eq!(mine[0].public_body.as_deref(), Some(before.as_str()));
        assert_eq!(db.public_reviews().unwrap()[0].1[0].body, before);
        // deleting removes every version
        assert!(db.delete_review(a.id, "md-docs").unwrap());
        assert!(db.public_reviews().unwrap().is_empty());
    }

    #[test]
    fn an_edit_waits_while_the_approved_version_stays() {
        let db = Db::memory().unwrap();
        let a = db
            .upsert_user("fedi:@a@fediverse.example", "A", Role::User)
            .unwrap();
        let r = db
            .upsert_user("fedi:@r@fediverse.example", "R", Role::User)
            .unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        let seen = |db: &Db| {
            let c = db.0.lock().unwrap();
            c.query_row("SELECT updated_at FROM reviews", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        // what a card in the reported list carries: the shown version's time
        let pub_seen = |db: &Db| {
            let c = db.0.lock().unwrap();
            c.query_row("SELECT pub_at FROM reviews", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        let body = |db: &Db| {
            db.public_reviews()
                .unwrap()
                .first()
                .map(|(_, l)| l[0].body.clone())
        };
        let id = db.save_review(a.id, "md-docs", "First text").unwrap();
        db.moderate(id, m.id, seen(&db), true, false, (false, false), None, None)
            .unwrap();
        // a reader reports the published text, then the author edits
        assert!(db.report(id, r.id, "abusive").unwrap());
        db.save_review(a.id, "md-docs", "Second text").unwrap();
        assert_eq!(body(&db).as_deref(), Some("First text"));
        // the report stays, about the text that is still shown
        assert_eq!(db.queue_counts().unwrap(), (1, 1));
        let w = &db.queue(Queue::Waiting, 10, m.id).unwrap()[0];
        assert_eq!(
            (w.body.as_str(), w.public_body.as_deref()),
            ("Second text", Some("First text"))
        );
        // turning the edit down leaves the shown version and its report
        db.moderate(
            id,
            m.id,
            seen(&db),
            false,
            false,
            (false, false),
            Some("spam"),
            None,
        )
        .unwrap();
        assert_eq!(body(&db).as_deref(), Some("First text"));
        assert_eq!(db.queue_counts().unwrap(), (0, 1));
        // from the reported list: take the shown version down (the edit's time doesn't count there)
        assert_eq!(
            db.moderate(
                id,
                m.id,
                seen(&db),
                false,
                true,
                (false, false),
                Some("abusive"),
                None
            )
            .unwrap(),
            Moderated::Changed
        );
        assert_eq!(
            db.moderate(
                id,
                m.id,
                pub_seen(&db),
                false,
                true,
                (false, false),
                Some("abusive"),
                None
            )
            .unwrap(),
            Moderated::Done("taken-down")
        );
        assert_eq!(body(&db), None);
        assert_eq!(db.queue_counts().unwrap(), (0, 0));
        assert!(!db.report(id, r.id, "spam").unwrap());
        // the author is told that it's gone, and why
        let mine = &db.my_reviews(a.id).unwrap()[0];
        assert_eq!(mine.taken_down, Some(("abusive".to_string(), None)));
        assert_eq!(mine.reason.as_deref(), Some("spam")); // the edit's own reason stays
        // Undo brings it back, with its report and the edit's reason; a second Undo changes nothing
        let shown_at = db.queue(Queue::Decided, 10, m.id).unwrap()[0].updated_at;
        assert_eq!(
            db.reopen(id, m.id, shown_at, (false, false)).unwrap(),
            Moderated::Done("rejected")
        );
        assert_eq!(
            db.reopen(id, m.id, shown_at, (false, false)).unwrap(),
            Moderated::Changed
        );
        assert_eq!(body(&db).as_deref(), Some("First text"));
        assert_eq!(db.queue_counts().unwrap(), (0, 1));
        let mine = &db.my_reviews(a.id).unwrap()[0];
        assert_eq!(
            (mine.reason.as_deref(), mine.taken_down.is_none()),
            (Some("spam"), true)
        );
        // taken down again; an edit after that doesn't bring anything back until approved
        db.moderate(
            id,
            m.id,
            pub_seen(&db),
            false,
            true,
            (false, false),
            Some("abusive"),
            None,
        )
        .unwrap();
        db.save_review(a.id, "md-docs", "Third text").unwrap();
        assert_eq!(body(&db), None);
        assert!(db.my_reviews(a.id).unwrap()[0].public_body.is_none());
        // approving an edit replaces the shown version
        db.moderate(id, m.id, seen(&db), true, false, (false, false), None, None)
            .unwrap();
        assert_eq!(body(&db).as_deref(), Some("Third text"));
        // and a published review turned down from the reported list is taken down
        assert!(db.report(id, r.id, "spam").unwrap());
        db.moderate(
            id,
            m.id,
            seen(&db),
            false,
            true,
            (false, false),
            Some("spam"),
            None,
        )
        .unwrap();
        assert_eq!(body(&db), None);
        assert_eq!(db.my_reviews(a.id).unwrap()[0].status, "rejected");
    }

    #[test]
    fn old_published_reviews_migrate_without_key_digits() {
        // a database from before pub_body and before the cleanup of "Delta Chat XXXXXXXX" names
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
             CREATE TABLE reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, app_id TEXT NOT NULL,
               body TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
               author_name TEXT NOT NULL DEFAULT '', moderated_at INTEGER);
             INSERT INTO users VALUES (1, 'dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567', 'Delta Chat 8A1D2C3B');
             INSERT INTO reviews (user_id, app_id, body, status, created_at, updated_at, author_name)
               VALUES (1, 'md-docs', 'Nice', 'approved', 1, 1, 'Delta Chat 8A1D2C3B');",
        )
        .unwrap();
        let db = Db::init(c).unwrap();
        let out = db.public_reviews().unwrap();
        assert_eq!(
            (out[0].1[0].name.as_str(), out[0].1[0].body.as_str()),
            (ANONYMOUS, "Nice")
        );
    }

    #[test]
    fn developer_tables_of_an_earlier_build_get_their_new_columns() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c.execute_batch(
            "ALTER TABLE claim_requests DROP COLUMN again; ALTER TABLE submissions DROP COLUMN url;",
        )
        .unwrap();
        let db = Db::init(c).unwrap();
        let ada = db
            .upsert_user("fedi:@ada@social.example", "Ada", Role::User)
            .unwrap();
        db.ask_claim(ada.id, "ada-list", "Mine.").unwrap();
        assert_eq!(db.my_claim_requests(ada.id).unwrap().len(), 1);
        assert!(db.submissions(ada.id).unwrap().is_empty());
    }

    #[test]
    fn own_reviews_only_when_allowed() {
        let db = Db::memory().unwrap();
        let rv = db
            .upsert_user("fedi:@rv@social.example", "Rv", Role::Reviewer)
            .unwrap();
        let id = db
            .save_review(rv.id, "md-docs", "My own app review")
            .unwrap();
        let seen: i64 = db.queue(Queue::Waiting, 10, rv.id).unwrap()[0].updated_at;
        assert!(db.queue(Queue::Waiting, 10, rv.id).unwrap()[0].own);
        // a moderator may not, a reviewer may
        assert_eq!(
            db.moderate(id, rv.id, seen, true, false, (false, false), None, None)
                .unwrap(),
            Moderated::Own
        );
        assert_eq!(
            db.moderate(id, rv.id, seen, true, false, (true, false), None, None)
                .unwrap(),
            Moderated::Done("approved")
        );
        // reports about it are for somebody else, also through an edit, unless there is nobody else
        let r = db
            .upsert_user("fedi:@r@fediverse.example", "R", Role::User)
            .unwrap();
        assert!(db.report(id, r.id, "spam").unwrap());
        let seen = db.queue(Queue::Reported, 10, rv.id).unwrap()[0].updated_at;
        for public in [false, true] {
            assert_eq!(
                db.moderate(id, rv.id, seen, true, public, (true, false), None, None)
                    .unwrap(),
                Moderated::Own
            );
        }
        db.save_review(rv.id, "md-docs", "My own app review, edited")
            .unwrap();
        let seen = db.queue(Queue::Waiting, 10, rv.id).unwrap()[0].updated_at;
        assert_eq!(
            db.moderate(id, rv.id, seen, true, false, (true, false), None, None)
                .unwrap(),
            Moderated::Own
        );
        assert_eq!(db.other_staff(rv.id).unwrap(), 0);
        assert_eq!(
            db.moderate(id, rv.id, seen, true, false, (true, true), None, None)
                .unwrap(),
            Moderated::Done("approved")
        );
    }

    #[test]
    fn a_new_name_needs_a_new_review_before_it_is_published() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@fediverse.example", "Ann", Role::User)
            .unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        let id = db.save_review(ann.id, "md-docs", "Nice app").unwrap();
        let seen = db.queue(Queue::Waiting, 10, 0).unwrap()[0].updated_at;
        assert!(matches!(
            db.moderate(id, m.id, seen, true, false, (false, false), None, None)
                .unwrap(),
            Moderated::Done(_)
        ));
        // her next sign-in brings a new display name from her server
        db.upsert_user(
            "fedi:@ann@fediverse.example",
            "Buy pills at example.com",
            Role::User,
        )
        .unwrap();
        assert_eq!(db.public_reviews().unwrap()[0].1[0].name, "Ann");
        // only a new version of the review, which waits for a moderator again, carries the new name
        db.save_review(ann.id, "md-docs", "Nice app!").unwrap();
        assert_eq!(db.public_reviews().unwrap()[0].1[0].name, "Ann");
        let q = db.queue(Queue::Waiting, 10, 0).unwrap();
        assert_eq!(q[0].author.name, "Buy pills at example.com");
    }

    #[test]
    fn nicknames_go_with_the_next_review_and_empty_means_anonymous() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@fediverse.example", "Ann Example", Role::User)
            .unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        db.set_show_handle(ann.id, true).unwrap();
        let publish = |body: &str| {
            let id = db.save_review(ann.id, "md-docs", body).unwrap();
            let seen = db.queue(Queue::Waiting, 10, 0).unwrap()[0].updated_at;
            db.moderate(id, m.id, seen, true, false, (false, false), None, None)
                .unwrap();
        };
        publish("Nice");
        let r = &db.public_reviews().unwrap()[0].1[0];
        assert_eq!(
            (r.name.as_str(), r.handle.as_str()),
            ("Ann Example", "@ann@fediverse.example")
        );
        assert_eq!(r.profile, "https://fediverse.example/@ann");
        // a nickname changes nothing that is already published
        db.set_nickname(ann.id, "Annie").unwrap();
        assert_eq!(db.public_reviews().unwrap()[0].1[0].name, "Ann Example");
        db.save_review(ann.id, "md-docs", "Nice!").unwrap();
        let q = &db.queue(Queue::Waiting, 10, 0).unwrap()[0];
        assert_eq!(
            (q.author.name.as_str(), q.author.account_name.as_str()),
            ("Annie", "Ann Example")
        );
        // empty: Anonymous, and no link to the account even with the link switched on
        db.set_nickname(ann.id, "").unwrap();
        publish("Nice!!");
        let r = &db.public_reviews().unwrap()[0].1[0];
        assert_eq!(
            (r.name.as_str(), r.handle.as_str(), r.profile.as_str()),
            (ANONYMOUS, "", "")
        );
        // a restart doesn't fill the name back in
        migrate(&db.0.lock().unwrap()).unwrap();
        assert_eq!(db.public_reviews().unwrap()[0].1[0].name, ANONYMOUS);
        // moderators still see who it is
        let q = &db.queue(Queue::Decided, 10, 0).unwrap()[0];
        assert_eq!(
            (q.author.name.as_str(), q.author.account_name.as_str()),
            (ANONYMOUS, "Ann Example")
        );
        assert!(
            looks_official("MiniApps Team")
                && looks_official("a Moderator")
                && !looks_official("Annie")
        );
        assert_eq!(profile_url("dc:ABC"), "");
    }

    #[test]
    fn delta_chat_names_made_from_the_key_are_removed() {
        let db = Db::memory().unwrap();
        let u = db
            .upsert_user("dc:F92CAF52AAAA", "Delta Chat F92CAF52", Role::User)
            .unwrap();
        db.save_review(u.id, "md-docs", "Fine").unwrap();
        migrate(&db.0.lock().unwrap()).unwrap();
        assert_eq!(db.user(u.id).unwrap().unwrap().name, "");
        assert_eq!(
            db.queue(Queue::Waiting, 10, 0).unwrap()[0].author.name,
            ANONYMOUS
        );
    }

    #[test]
    fn review_numbers_are_never_reused() {
        let db = Db::memory().unwrap();
        let ann = db.upsert_user("dc:AAAA", "Ann", Role::User).unwrap();
        let bo = db.upsert_user("dc:BBBB", "Bo", Role::User).unwrap();
        let first = db.save_review(ann.id, "md-docs", "Nice").unwrap();
        db.delete_review(ann.id, "md-docs").unwrap();
        let second = db.save_review(bo.id, "md-docs", "Fine").unwrap();
        assert!(second > first);
        db.delete_account(bo.id).unwrap();
        let carl = db.upsert_user("dc:CCCC", "Carl", Role::User).unwrap();
        assert!(carl.id > bo.id);
        assert_eq!(clean_text("a\u{202E}b\nc", 10), "ab\nc");
    }

    #[test]
    fn unused_accounts_are_found_by_their_last_sign_in() {
        let db = Db::memory().unwrap();
        let old = db.upsert_user("dc:OLD", "Old", Role::User).unwrap();
        let new = db.upsert_user("dc:NEW", "New", Role::User).unwrap();
        let c = db.0.lock().unwrap();
        c.execute(
            "UPDATE users SET last_login_at = 1000 WHERE id = ?1",
            [old.id],
        )
        .unwrap();
        drop(c);
        assert_eq!(db.unused_accounts(2000).unwrap(), vec![old.id]);
        db.delete_account(old.id).unwrap();
        assert!(db.unused_accounts(2000).unwrap().is_empty());
        assert!(db.user(new.id).unwrap().is_some());
    }

    #[test]
    fn deleting_an_account_removes_what_it_made() {
        let db = Db::memory().unwrap();
        let ann = db
            .upsert_user("fedi:@ann@fediverse.example", "Ann", Role::User)
            .unwrap();
        let bo = db.upsert_user("dc:ABCDEF", "Bo", Role::User).unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Reviewer)
            .unwrap();
        db.set_show_handle(ann.id, true).unwrap();
        db.rate(&ann, "md-docs", 5).unwrap();
        db.rate(&bo, "md-docs", 3).unwrap();
        let a_rev = db.save_review(ann.id, "md-docs", "Ann's text").unwrap();
        let b_rev = db.save_review(bo.id, "md-docs", "Bo's text").unwrap();
        for id in [a_rev, b_rev] {
            let seen = db
                .queue(Queue::Waiting, 10, 0)
                .unwrap()
                .into_iter()
                .find(|r| r.id == id)
                .unwrap()
                .updated_at;
            assert!(matches!(
                db.moderate(id, m.id, seen, true, false, (false, false), None, None)
                    .unwrap(),
                Moderated::Done(_)
            ));
        }
        assert!(db.set_helpful(b_rev, ann.id, true).unwrap());
        assert!(db.set_helpful(a_rev, bo.id, true).unwrap());
        assert!(db.report(b_rev, ann.id, "spam").unwrap());
        db.create_session("h", ann.id, SessionKind::Store, 3600)
            .unwrap();

        assert!(db.delete_account(ann.id).unwrap());
        // the row stays, so the number is never reused, but nothing in it points to Ann
        let left = db.user(ann.id).unwrap().unwrap();
        assert_eq!(
            (left.name.as_str(), left.identity.starts_with("deleted:")),
            ("Deleted account", true)
        );
        assert!(db.session_user("h", SessionKind::Store).unwrap().is_none());
        let summary = &db.summaries().unwrap()[0].1;
        assert_eq!(summary.count, 1);
        let public = db.public_reviews().unwrap();
        let reviews = &public[0].1;
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].body, "Bo's text");
        assert_eq!(reviews[0].helpful, 0); // Ann's vote went with her
        assert!(db.queue(Queue::Reported, 10, 0).unwrap().is_empty()); // and her report

        // a reviewer who approved an app stays in that record, but as nobody in particular
        db.record_decision(
            7,
            "abc",
            "md-docs",
            m.id,
            "approve",
            &serde_json::json!([]),
            "",
        )
        .unwrap();
        assert!(!db.delete_account(m.id).unwrap());
        let gone = db.user(m.id).unwrap().unwrap();
        assert_eq!(gone.name, "Deleted account");
        assert_eq!(gone.identity, format!("deleted:{}", m.id));
        assert_eq!(gone.role, Role::User);
        assert_eq!(db.decisions(7).unwrap().len(), 1);
        // the same person can sign in again later and starts fresh
        let again = db
            .upsert_user("fedi:@m@social.example", "M", Role::User)
            .unwrap();
        assert_ne!(again.id, m.id);
    }

    #[test]
    fn decisions_check_what_the_moderator_saw() {
        let db = Db::memory().unwrap();
        let a = db
            .upsert_user("fedi:@a@fediverse.example", "A", Role::User)
            .unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        let id = db.save_review(a.id, "md-docs", "First text").unwrap();
        let seen = db.my_reviews(a.id).unwrap()[0].updated_at;
        // the author edits it while the moderator is reading (in the same second, too)
        db.save_review(a.id, "md-docs", "Buy cheap pills").unwrap();
        assert_eq!(
            db.moderate(id, m.id, seen, true, false, (false, false), None, None)
                .unwrap(),
            Moderated::Changed
        );
        assert!(db.public_reviews().unwrap().is_empty());
        assert_eq!(
            db.moderate(id + 1, m.id, seen, true, false, (false, false), None, None)
                .unwrap(),
            Moderated::NotFound
        );
        // nobody moderates their own review
        let own = db
            .save_review(m.id, "md-docs", "My own app is great")
            .unwrap();
        let own_seen = db.my_reviews(m.id).unwrap()[0].updated_at;
        assert_eq!(
            db.moderate(own, m.id, own_seen, true, false, (false, false), None, None)
                .unwrap(),
            Moderated::Own
        );
        assert_eq!(db.my_reviews(m.id).unwrap()[0].status, "pending");
    }

    #[test]
    fn undo_puts_it_back_where_it_was() {
        let db = Db::memory().unwrap();
        let a = db
            .upsert_user("fedi:@a@fediverse.example", "A", Role::User)
            .unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        let m2 = db
            .upsert_user("fedi:@n@social.example", "N", Role::Moderator)
            .unwrap();
        let r = db
            .upsert_user("fedi:@r@social.example", "R", Role::User)
            .unwrap();
        let id = db.save_review(a.id, "md-docs", "Great").unwrap();
        let seen = db.my_reviews(a.id).unwrap()[0].updated_at;
        // publish, undo: waiting again, not published
        db.moderate(id, m.id, seen, true, false, (false, false), None, None)
            .unwrap();
        assert_eq!(
            db.reopen(id, m2.id, seen, (false, false)).unwrap(),
            Moderated::Changed,
            "not their decision"
        );
        assert_eq!(
            db.reopen(id, m.id, seen, (false, false)).unwrap(),
            Moderated::Done("pending")
        );
        assert!(db.public_reviews().unwrap().is_empty());
        assert_eq!(db.queue_counts().unwrap(), (1, 0));
        // published and reported; taking it down and undoing that puts it back with its report
        db.moderate(id, m.id, seen, true, false, (false, false), None, None)
            .unwrap();
        assert!(!db.report(id, a.id, "spam").unwrap(), "not your own review");
        db.report(id, r.id, "spam").unwrap();
        db.moderate(
            id,
            m.id,
            seen,
            false,
            false,
            (false, false),
            Some("spam"),
            None,
        )
        .unwrap();
        assert_eq!(db.queue_counts().unwrap(), (0, 0));
        assert_eq!(
            db.reopen(id, m.id, seen, (false, false)).unwrap(),
            Moderated::Done("approved")
        );
        assert_eq!(db.queue_counts().unwrap(), (0, 1));
        assert_eq!(db.public_reviews().unwrap().len(), 1);
        let rep = db.queue(Queue::Reported, 10, 0).unwrap();
        assert_eq!(rep[0].reports, vec![("spam".to_string(), 1)]);
        // an edit after the decision: undo refuses
        db.moderate(id, m.id, seen, true, false, (false, false), None, None)
            .unwrap();
        db.save_review(a.id, "md-docs", "Great!").unwrap();
        assert_eq!(
            db.reopen(id, m.id, seen, (false, false)).unwrap(),
            Moderated::Changed
        );
    }

    #[test]
    fn nobody_can_fill_the_queue_and_all_of_one_person_can_be_rejected() {
        let db = Db::memory().unwrap();
        let user = |n: &str, role| {
            db.upsert_user(&format!("fedi:@{n}@fediverse.example"), n, role)
                .unwrap()
        };
        let (s, a, m, m2) = (
            user("s", Role::User),
            user("a", Role::User),
            user("m", Role::Moderator),
            user("n", Role::Moderator),
        );
        for i in 0..250 {
            db.save_review(s.id, &format!("app-{i}"), &format!("Buy it {i}"))
                .unwrap();
        }
        db.save_review(a.id, "md-docs", "Good for lists").unwrap();
        // a is still listed, and the list says how many there are
        let list = db.queue(Queue::Waiting, 200, m.id).unwrap();
        assert_eq!(list.len() as i64, WAITING_PER_PERSON + 1);
        assert_eq!(list[0].author.waiting, 250);
        assert_eq!(list.last().unwrap().author.id, a.id);
        let all = db.waiting_of(s.id, 1000, m.id).unwrap();
        assert_eq!(all.len(), 250);
        assert!(all.iter().all(|r| r.author.id == s.id));
        let mut seen: Vec<_> = all.iter().map(|r| (r.id, r.updated_at)).collect();
        // meanwhile: one edited, one published by somebody else (its updated_at stays), and a's slipped in
        db.save_review(s.id, "app-0", "A new text").unwrap();
        db.moderate(
            seen[1].0,
            m2.id,
            seen[1].1,
            true,
            false,
            (false, false),
            None,
            None,
        )
        .unwrap();
        let other = list.last().unwrap();
        seen.push((other.id, other.updated_at));
        let done = db
            .reject_waiting(s.id, &seen, m.id, (false, false), "spam", Some("No ads"))
            .unwrap();
        assert_eq!(done.len(), 248);
        assert_eq!(db.queue_counts().unwrap(), (2, 0)); // the edited one and a's
        assert_eq!(db.public_reviews().unwrap().len(), 1);
        let mine = db.my_reviews(s.id).unwrap();
        let r = mine.iter().find(|r| r.app_id == "app-7").unwrap();
        assert_eq!(
            (r.status.as_str(), r.reason.as_deref(), r.note.as_deref()),
            ("rejected", Some("spam"), Some("No ads"))
        );
        // undo: only by who did it, and not those edited since
        assert!(
            db.reopen_rejected(s.id, &seen, m2.id, (false, false))
                .unwrap()
                .is_empty()
        );
        db.save_review(s.id, "app-7", "Once more").unwrap();
        assert_eq!(
            db.reopen_rejected(s.id, &seen, m.id, (false, false))
                .unwrap()
                .len(),
            247
        );
        assert_eq!(db.queue_counts().unwrap(), (250, 0));
        assert_eq!(db.public_reviews().unwrap().len(), 1);
    }

    #[test]
    fn rejecting_all_keeps_published_versions_and_own_reviews() {
        let db = Db::memory().unwrap();
        let m = db
            .upsert_user("fedi:@m@social.example", "M", Role::Moderator)
            .unwrap();
        let a = db
            .upsert_user("fedi:@a@social.example", "A", Role::User)
            .unwrap();
        let id = db.save_review(a.id, "md-docs", "Good").unwrap();
        let at = db.my_reviews(a.id).unwrap()[0].updated_at;
        db.moderate(id, m.id, at, true, false, (false, false), None, None)
            .unwrap();
        db.save_review(a.id, "md-docs", "Buy it").unwrap();
        db.save_review(m.id, "md-docs", "Mine").unwrap();
        let reject = |who: i64| {
            let seen: Vec<_> = db
                .waiting_of(who, 1000, m.id)
                .unwrap()
                .iter()
                .map(|r| (r.id, r.updated_at))
                .collect();
            db.reject_waiting(who, &seen, m.id, (false, false), "spam", None)
                .unwrap()
                .len()
        };
        assert_eq!(reject(a.id), 1);
        assert_eq!(db.public_reviews().unwrap()[0].1[0].body, "Good");
        assert_eq!(reject(m.id), 0);
    }

    #[test]
    fn signals_mark_repeated_texts_and_many_new_accounts() {
        let db = Db::memory().unwrap();
        let login = |n: &str, server: &str, age_days: i64| {
            db.login_user(
                &Profile {
                    identity: &format!("fedi:@{n}@{server}"),
                    name: n,
                    instance: server,
                    account_created_at: Some(now() - age_days * DAY),
                    post_count: Some(1),
                },
                Role::User,
            )
            .unwrap()
            .id
        };
        let write = |u, app: &str, text: &str| db.save_review(u, app, text).unwrap();
        let old = login("old", "fediverse.example", 900);
        let (x, y, z) = (
            login("x", "fediverse.example", 2),
            login("y", "fediverse.example", 2),
            login("z", "social.example", 2),
        );
        write(old, "md-docs", "Great app!");
        write(x, "md-docs", "Visit my page for the best offers (1)");
        write(x, "halvsies", "visit my page for  the best offers, 2");
        write(y, "md-docs", "Visit my page for the best offers!!!");
        write(z, "md-docs", "great app");
        let of = |u: i64| db.waiting_of(u, 10, 0).unwrap()[0].signals.clone();
        assert_eq!(of(old), Signals::default(), "short texts repeat by chance");
        assert_eq!(of(z), Signals::default());
        assert_eq!((of(x).same_text_own, of(x).same_text_people), (1, 1));
        assert_eq!((of(y).same_text_own, of(y).same_text_people), (0, 1));
        assert_eq!(of(x).server_new_accounts, 0, "two are not many");
        write(login("w", "fediverse.example", 2), "md-docs", "Hm, no");
        assert_eq!(of(x).server_new_accounts, 3);
        assert_eq!(of(old).server_new_accounts, 0);
    }

    #[test]
    fn text_is_cleaned() {
        assert_eq!(clean_text("  a\r\n\n\n\nb\u{7}c  ", 100), "a\n\nbc");
        assert_eq!(clean_text("abcdef", 3), "abc");
    }

    #[test]
    fn login_keeps_what_the_server_said() {
        let db = Db::memory().unwrap();
        let p = Profile {
            identity: "fedi:@a@fediverse.example",
            name: "A",
            instance: "fediverse.example",
            account_created_at: Some(100),
            post_count: Some(5),
        };
        db.login_user(&p, Role::User).unwrap();
        // a later login that couldn't read the counts doesn't erase them
        let u = db
            .login_user(
                &Profile {
                    post_count: None,
                    ..p
                },
                Role::User,
            )
            .unwrap();
        assert_eq!(
            (u.instance.as_str(), u.account_created_at, u.post_count),
            ("fediverse.example", Some(100), Some(5))
        );
    }

    fn account(db: &Db, name: &str) -> i64 {
        db.upsert_user(&format!("fedi:@{name}@fediverse.example"), name, Role::User)
            .unwrap()
            .id
    }

    fn sent(pr: u64, user_id: i64, app: &str, is_update: bool) -> Submission {
        Submission {
            pr,
            user_id,
            app_id: app.into(),
            name: app.into(),
            is_update,
            state: "open".into(),
            created_at: now(),
            url: String::new(),
            entry: String::new(),
            settled_at: 0,
            live_at: None,
        }
    }

    #[test]
    fn an_app_taken_away_needs_a_reviewer() {
        let db = Db::memory().unwrap();
        let (a, b) = (account(&db, "a"), account(&db, "b"));
        assert!(db.add_owner(a, "list", "profile", "x").unwrap());
        assert!(db.take_away(a, "list").unwrap());
        assert!(!db.take_away(a, "list").unwrap());
        // not by another account either, or after the first one is gone
        assert!(!db.add_owner(b, "list", "profile", "x").unwrap());
        db.delete_account(a).unwrap();
        let again = account(&db, "a");
        assert!(!db.add_owner(again, "list", "profile", "x").unwrap());
        db.ask_claim(again, "list", "It is mine.").unwrap();
        let q = &db.open_claim_requests().unwrap()[0];
        assert!(q.taken_before && !q.taken_from_them && !q.declined_before);
        db.decide_claim(q.id, false, |_| String::new()).unwrap();
        db.ask_claim(again, "list", "Really.").unwrap();
        let q = &db.open_claim_requests().unwrap()[0];
        assert!(q.declined_before);
        assert!(
            db.decide_claim(q.id, true, |_| String::new())
                .unwrap()
                .is_some()
        );
        assert_eq!(db.owned_apps(again).unwrap(), ["list"]);
        let notes: i64 =
            db.0.lock()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM claim_requests WHERE note != ''",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
        assert_eq!(notes, 0, "a note goes with the decision");
    }

    #[test]
    fn a_reused_id_belongs_to_who_sent_it_last() {
        let db = Db::memory().unwrap();
        let (a, b) = (account(&db, "a"), account(&db, "b"));
        db.add_submission(&sent(1, a, "list", false)).unwrap();
        assert!(db.let_through_before(a).unwrap() && !db.has_accepted_app(a).unwrap());
        db.settle_submission(1, "merged").unwrap();
        assert!(db.has_accepted_app(a).unwrap());
        assert_eq!(db.owned_apps(a).unwrap(), ["list"]);
        // it left the store, and somebody else used the id
        db.add_submission(&sent(2, b, "list", false)).unwrap();
        db.settle_submission(2, "merged").unwrap();
        assert!(db.owned_apps(a).unwrap().is_empty());
        assert_eq!(db.owned_apps(b).unwrap(), ["list"]);
        // the first merge is only noticed after the second
        db.add_submission(&sent(3, a, "note", false)).unwrap();
        db.add_submission(&sent(4, b, "note", false)).unwrap();
        db.settle_submission(4, "merged").unwrap();
        db.settle_submission(3, "merged").unwrap();
        assert!(db.owned_apps(a).unwrap().is_empty());
        // a change doesn't bring back an app that was given up
        db.add_submission(&sent(5, b, "list", true)).unwrap();
        db.remove_owner(b, "list").unwrap();
        db.settle_submission(5, "merged").unwrap();
        assert_eq!(db.owned_apps(b).unwrap(), ["note"]);
    }

    #[test]
    fn a_proof_replaces_a_weaker_reason() {
        let db = Db::memory().unwrap();
        let a = account(&db, "a");
        db.add_submission(&sent(1, a, "list", false)).unwrap();
        db.settle_submission(1, "merged").unwrap();
        db.add_owner(a, "list", "repository", "x").unwrap();
        assert_eq!(
            db.owned(a).unwrap(),
            [("list".to_string(), "repository".to_string())]
        );
    }

    #[test]
    fn nothing_is_kept_for_a_deleted_account() {
        let db = Db::memory().unwrap();
        let a = account(&db, "a");
        db.delete_account(a).unwrap();
        db.add_owner(a, "list", "profile", "x").unwrap();
        db.ask_claim(a, "list", "Mine.").unwrap();
        db.add_submission(&sent(1, a, "list", false)).unwrap();
        assert!(db.claim_code(a, 60, "code").is_err());
        assert!(db.owned_apps(a).unwrap().is_empty());
        assert!(db.open_claim_requests().unwrap().is_empty());
        assert!(db.submissions(a).unwrap().is_empty());
    }

    #[test]
    fn links_wait_and_only_one_set_is_public() {
        let db = Db::memory().unwrap();
        let (a, b) = (account(&db, "a"), account(&db, "b"));
        let page = "github.com/example";
        let public = |db: &Db| -> Vec<(i64, String, String)> {
            let all = db.links().unwrap().into_iter();
            all.filter(|l| l.live_at.is_some())
                .map(|l| (l.user_id, l.website, l.donate))
                .collect()
        };
        db.send_links(a, page, "https://a.example/", "").unwrap();
        assert!(public(&db).is_empty());
        assert_eq!(db.links_waiting().unwrap(), 1);
        assert!(
            !db.accept_links(a, page, ("https://other.example/", ""))
                .unwrap(),
            "not what the reviewer saw"
        );
        assert!(
            db.accept_links(a, page, ("https://a.example/", ""))
                .unwrap()
        );
        // another person of the same account
        db.send_links(b, page, "https://b.example/", "https://give.example/")
            .unwrap();
        assert_eq!(public(&db)[0].0, a);
        let seen = ("https://b.example/", "https://give.example/");
        assert!(db.accept_links(b, page, seen).unwrap());
        assert_eq!(public(&db).len(), 1);
        assert_eq!(public(&db)[0].0, b);
        // a no leaves what is public alone
        db.send_links(b, page, "https://c.example/", "").unwrap();
        assert!(
            db.decline_links(b, page, ("https://c.example/", ""), "Broken.")
                .unwrap()
        );
        assert_eq!(public(&db)[0].1, "https://b.example/");
        // somebody else of the account takes back what they sent, then takes one link away: the rest stays b's
        db.send_links(a, page, "https://d.example/", "").unwrap();
        db.set_links(
            a,
            page,
            Some(b),
            "https://b.example/",
            "https://give.example/",
        )
        .unwrap();
        assert_eq!(db.links_waiting().unwrap(), 0);
        assert_eq!(public(&db)[0].0, b);
        db.set_links(a, page, Some(b), "", "https://give.example/")
            .unwrap();
        assert_eq!(
            public(&db),
            [(b, String::new(), "https://give.example/".to_string())]
        );
        assert!(
            db.remove_links(b, page, ("", "https://give.example/"), "")
                .unwrap()
        );
        assert!(public(&db).is_empty());
        db.send_links(a, page, "https://a.example/", "").unwrap();
        db.accept_links(a, page, ("https://a.example/", ""))
            .unwrap();
        assert!(
            db.delete_account(a).unwrap(),
            "the public files have to be written again"
        );
        assert!(public(&db).is_empty());
        db.send_links(a, page, "https://a.example/", "").unwrap();
        assert_eq!(
            db.links_waiting().unwrap(),
            0,
            "nothing for a deleted account"
        );
    }

    #[test]
    fn claim_codes_run_out() {
        let db = Db::memory().unwrap();
        let a = account(&db, "a");
        assert_eq!(db.claim_code(a, 60, "one").unwrap().0, "one");
        assert_eq!(db.claim_code(a, 60, "two").unwrap().0, "one");
        db.0.lock()
            .unwrap()
            .execute("UPDATE claim_codes SET expires_at = ?1", [now()])
            .unwrap();
        assert_eq!(db.claim_code(a, 60, "two").unwrap().0, "two");
    }

    #[test]
    fn what_waits_is_replaced_and_emptied_and_spam_has_its_own_places() {
        let db = Db::open(Path::new(":memory:")).unwrap();
        let (ada, eve) = (account(&db, "ada"), account(&db, "eve"));
        let w = |user_id, app: &str, file: &str| Waiting {
            user_id,
            app_id: app.into(),
            name: app.into(),
            sub: serde_json::from_str(r#"{"description":"secret"}"#).unwrap(),
            file: file.into(),
            size: 10,
            rev: file.into(),
            ..Default::default()
        };
        let (id, old) = db.keep_waiting(&w(eve, "owl", "a")).unwrap().unwrap();
        assert_eq!(old, "");
        let again = db.keep_waiting(&w(eve, "owl", "b")).unwrap().unwrap();
        assert_eq!(
            again,
            (id, "a".into()),
            "the same place, and the file before"
        );
        assert!(db.keep_waiting(&w(99, "owl", "c")).unwrap().is_none());

        // what new accounts send doesn't count for known ones
        assert!(!db.has_accepted_app(ada).unwrap());
        db.add_owner(ada, "owl", "profile", "x").unwrap();
        assert!(db.let_through_before(ada).unwrap());
        assert!(db.has_accepted_app(ada).unwrap());
        assert!(!db.let_through_before(eve).unwrap());
        assert_eq!(db.waiting_load(false, ada, "x").unwrap(), (1, 10));
        assert_eq!(db.waiting_load(false, eve, "owl").unwrap(), (0, 0));
        assert_eq!(db.waiting_load(true, ada, "x").unwrap(), (0, 0));

        db.turn_down(id, "no").unwrap();
        let left = db.waiting(id).unwrap().unwrap();
        assert_eq!(
            (left.state.as_str(), left.note.as_str()),
            ("rejected", "no")
        );
        assert!(left.sub.is_empty() && left.before.is_empty() && left.file.is_empty());
        assert_eq!(db.waiting_load(false, ada, "x").unwrap(), (0, 0));
        db.forget_answers(now() - 60).unwrap();
        assert!(db.waiting(id).unwrap().is_some());
        db.forget_answers(now() + 60).unwrap();
        assert!(db.waiting(id).unwrap().is_none());
    }
}
