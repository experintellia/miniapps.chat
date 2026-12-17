//! A forge on the local disk, for development, tests and demos without GitHub.
//!
//! XDCSTORE_LOCAL_DIR holds one folder per pull request number, each a review bundle as
//! scripts/review/run.mjs writes it (index.json + one folder per app). Everything the store would do on
//! a real forge (comment, merge, commit) is appended to actions.jsonl in that folder instead, and
//! committed files land in committed/.

use super::{Bundle, Forge, NewPullRequest, PullRequest, WebhookEvent, is_catalog_file};
use anyhow::{Result, anyhow};
use async_trait::async_trait;
use axum::http::HeaderMap;
use serde_json::{Value, json};
use std::io::Write;
use std::path::{Path, PathBuf};

pub struct Local {
    dir: PathBuf,
}

impl Local {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn log(&self, action: Value) -> Result<()> {
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.dir.join("actions.jsonl"))?;
        writeln!(f, "{action}")?;
        Ok(())
    }

    fn merged(&self, number: u64) -> bool {
        std::fs::read_to_string(self.dir.join("actions.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .any(|v| v["action"] == "merge" && v["pr"] == number)
    }

    fn read(&self, number: u64) -> Result<PullRequest> {
        let dir = self.dir.join(number.to_string());
        let ix: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("index.json"))?)?;
        let apps = ix["apps"].as_array().cloned().unwrap_or_default();
        let catalog_files = apps
            .iter()
            .filter_map(|a| a["id"].as_str())
            .map(|id| format!("catalog/{id}.json"))
            .filter(|f| is_catalog_file(f))
            .collect();
        Ok(PullRequest {
            number,
            title: ix["title"].as_str().unwrap_or("Local submission").into(),
            author: ix["author"].as_str().unwrap_or("local").into(),
            head_sha: ix["head_sha"].as_str().unwrap_or("0000000000000000").into(),
            url: format!("file://{}", dir.display()),
            state: if self.merged(number) {
                "merged".into()
            } else {
                "open".into()
            },
            catalog_files,
        })
    }
}

fn numbers(dir: &Path) -> Vec<u64> {
    let mut n: Vec<u64> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.parse().ok())
        .collect();
    n.sort_unstable();
    n
}

#[async_trait]
impl Forge for Local {
    fn name(&self) -> &'static str {
        "local"
    }

    async fn open_submissions(&self) -> Result<Vec<PullRequest>> {
        Ok(numbers(&self.dir)
            .into_iter()
            .filter_map(|n| self.read(n).ok())
            .filter(|pr| pr.state == "open")
            .collect())
    }

    async fn pull_request(&self, number: u64) -> Result<PullRequest> {
        self.read(number)
    }

    async fn review_bundle(&self, pr: &PullRequest) -> Result<Option<Bundle>> {
        let dir = self.dir.join(pr.number.to_string());
        Ok(dir.join("index.json").exists().then_some(Bundle::Dir(dir)))
    }

    async fn open_pull_request(&self, new: NewPullRequest) -> Result<PullRequest> {
        let number = numbers(&self.dir).last().copied().unwrap_or(0) + 1;
        let dir = self.dir.join(number.to_string());
        std::fs::create_dir_all(&dir)?;
        let ids: Vec<Value> = new
            .files
            .iter()
            .filter_map(|(p, _)| p.strip_prefix("catalog/")?.strip_suffix(".json"))
            .map(|id| json!({ "id": id, "ok": false }))
            .collect();
        std::fs::write(
            dir.join("index.json"),
            json!({ "title": new.title, "author": "local", "apps": ids }).to_string(),
        )?;
        self.log(json!({ "action": "open", "pr": number, "branch": new.branch, "files": new.files.iter().map(|f| &f.0).collect::<Vec<_>>() }))?;
        self.read(number)
    }

    async fn update_pull_request(
        &self,
        number: u64,
        title: Option<&str>,
        body: Option<&str>,
    ) -> Result<()> {
        self.log(json!({ "action": "update", "pr": number, "title": title, "body": body }))
    }

    async fn comment(&self, number: u64, body: &str) -> Result<()> {
        self.log(json!({ "action": "comment", "pr": number, "body": body }))
    }

    async fn merge(&self, pr: &PullRequest, message: &str) -> Result<()> {
        let current = self.read(pr.number)?;
        if current.head_sha != pr.head_sha {
            return Err(anyhow!("the pull request changed since the review"));
        }
        self.log(
            json!({ "action": "merge", "pr": pr.number, "sha": pr.head_sha, "message": message }),
        )
    }

    async fn commit_files(&self, files: Vec<(String, Vec<u8>)>, message: &str) -> Result<()> {
        for (path, data) in &files {
            let p = self.dir.join("committed").join(path);
            std::fs::create_dir_all(p.parent().unwrap())?;
            std::fs::write(p, data)?;
        }
        self.log(json!({ "action": "commit", "message": message, "files": files.iter().map(|f| &f.0).collect::<Vec<_>>() }))
    }

    fn verify_webhook(&self, _headers: &HeaderMap, _body: &[u8]) -> Result<WebhookEvent> {
        Err(anyhow!("the local forge has no webhooks"))
    }
}
