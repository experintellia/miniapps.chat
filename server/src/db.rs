//! SQLite storage. The repository stays the source of truth for listed apps; this database
//! only tracks submissions in flight and reviewer sessions.

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

pub struct Db(Mutex<Connection>);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Approved,
    Rejected,
    Withdrawn,
}

impl Status {
    fn as_str(&self) -> &'static str {
        match self {
            Status::Pending => "pending",
            Status::Approved => "approved",
            Status::Rejected => "rejected",
            Status::Withdrawn => "withdrawn",
        }
    }
    fn parse(s: &str) -> Status {
        match s {
            "approved" => Status::Approved,
            "rejected" => Status::Rejected,
            "withdrawn" => Status::Withdrawn,
            _ => Status::Pending,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Submission {
    pub id: String,
    pub app_id: String,
    pub name: String,
    pub status: Status,
    pub version: i64,
    pub created_at: i64,
    pub updated_at: i64,
    /// What the developer entered on the form (becomes apps/<id>/app.json).
    pub meta: serde_json::Value,
    pub inspection: serde_json::Value,
    pub pr_number: Option<i64>,
    pub pr_url: Option<String>,
    pub branch: String,
    pub checks_state: String,
    pub checks_url: Option<String>,
    pub review_note: Option<String>,
    #[serde(skip)]
    pub manage_token_hash: String,
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

const COLS: &str = "id, app_id, name, status, version, created_at, updated_at, meta, inspection, pr_number, pr_url, branch, \
                    checks_state, checks_url, review_note, manage_token_hash";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Submission> {
    let json = |i: usize| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or(serde_json::Value::Null))
    };
    Ok(Submission {
        id: r.get(0)?,
        app_id: r.get(1)?,
        name: r.get(2)?,
        status: Status::parse(&r.get::<_, String>(3)?),
        version: r.get(4)?,
        created_at: r.get(5)?,
        updated_at: r.get(6)?,
        meta: json(7)?,
        inspection: json(8)?,
        pr_number: r.get(9)?,
        pr_url: r.get(10)?,
        branch: r.get(11)?,
        checks_state: r.get(12)?,
        checks_url: r.get(13)?,
        review_note: r.get(14)?,
        manage_token_hash: r.get(15)?,
    })
}

impl Db {
    pub fn open(path: &Path) -> Result<Db> {
        let c = Connection::open(path)?;
        c.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS submissions (
               id TEXT PRIMARY KEY, app_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
               version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
               meta TEXT NOT NULL, inspection TEXT NOT NULL, pr_number INTEGER, pr_url TEXT, branch TEXT NOT NULL,
               checks_state TEXT NOT NULL DEFAULT 'missing', checks_url TEXT, review_note TEXT,
               manage_token_hash TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS submissions_status ON submissions(status);
             CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);",
        )?;
        Ok(Db(Mutex::new(c)))
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn insert(&self, s: &Submission) -> Result<()> {
        self.conn().execute(
            &format!("INSERT INTO submissions ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)"),
            params![
                s.id, s.app_id, s.name, s.status.as_str(), s.version, s.created_at, s.updated_at,
                s.meta.to_string(), s.inspection.to_string(), s.pr_number, s.pr_url, s.branch,
                s.checks_state, s.checks_url, s.review_note, s.manage_token_hash
            ],
        )?;
        Ok(())
    }

    pub fn save(&self, s: &Submission) -> Result<()> {
        self.conn().execute(
            "UPDATE submissions SET name=?2, status=?3, version=?4, updated_at=?5, meta=?6, inspection=?7, pr_number=?8,
             pr_url=?9, checks_state=?10, checks_url=?11, review_note=?12 WHERE id=?1",
            params![
                s.id, s.name, s.status.as_str(), s.version, now(), s.meta.to_string(), s.inspection.to_string(),
                s.pr_number, s.pr_url, s.checks_state, s.checks_url, s.review_note
            ],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<Option<Submission>> {
        Ok(self
            .conn()
            .query_row(&format!("SELECT {COLS} FROM submissions WHERE id=?1"), [id], row)
            .optional()?)
    }

    pub fn by_branch(&self, branch: &str) -> Result<Option<Submission>> {
        Ok(self
            .conn()
            .query_row(&format!("SELECT {COLS} FROM submissions WHERE branch=?1"), [branch], row)
            .optional()?)
    }

    pub fn by_pr(&self, number: i64) -> Result<Option<Submission>> {
        Ok(self
            .conn()
            .query_row(&format!("SELECT {COLS} FROM submissions WHERE pr_number=?1"), [number], row)
            .optional()?)
    }

    pub fn list(&self) -> Result<Vec<Submission>> {
        let c = self.conn();
        let mut st = c.prepare(&format!(
            "SELECT {COLS} FROM submissions ORDER BY status='pending' DESC, updated_at DESC LIMIT 500"
        ))?;
        let rows = st.query_map([], row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn count_pending(&self) -> Result<i64> {
        Ok(self.conn().query_row("SELECT count(*) FROM submissions WHERE status='pending'", [], |r| r.get(0))?)
    }

    pub fn add_session(&self, token_hash: &str, expires_at: i64) -> Result<()> {
        let c = self.conn();
        c.execute("DELETE FROM sessions WHERE expires_at < ?1", [now()])?;
        c.execute("INSERT INTO sessions (token_hash, expires_at) VALUES (?1, ?2)", params![token_hash, expires_at])?;
        Ok(())
    }

    pub fn session_valid(&self, token_hash: &str) -> Result<bool> {
        Ok(self
            .conn()
            .query_row("SELECT 1 FROM sessions WHERE token_hash=?1 AND expires_at > ?2", params![token_hash, now()], |_| Ok(()))
            .optional()?
            .is_some())
    }

    pub fn drop_session(&self, token_hash: &str) -> Result<()> {
        self.conn().execute("DELETE FROM sessions WHERE token_hash=?1", [token_hash])?;
        Ok(())
    }
}
