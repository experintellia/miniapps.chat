//! Forge access: everything the service does on the repository goes through [`Forge`].
//!
//! This is an interface on purpose. The store's source of truth is a Git repository and
//! submissions are pull requests, but nothing outside this module knows which forge hosts
//! them. Only a GitHub adapter (a GitHub App) exists today. To run the store on Forgejo,
//! Gitea, GitLab or anything else, write another type that implements this trait and pick it
//! in `main.rs` from `FORGE=...`; or extend the trait when a forge offers more than this.
//! Adapters must keep credentials short-lived and scoped where the forge allows it.

pub mod github;

use anyhow::Result;
use async_trait::async_trait;
use axum::http::HeaderMap;

/// One file to write in a commit, path relative to the repository root.
pub struct FileChange {
    pub path: String,
    /// None deletes the file.
    pub content: Option<Vec<u8>>,
}

/// A pull (or merge) request as the service tracks it.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct PullRequest {
    pub number: u64,
    pub url: String,
    pub branch: String,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChecksState {
    /// No CI run for the current head yet.
    Missing,
    Running,
    Succeeded,
    Failed,
}

/// The CI results for a submission's current head commit.
pub struct ChecksResult {
    pub state: ChecksState,
    pub url: Option<String>,
    /// Zip of the checks artifact (screenshots, report.json, report.md, inspect.json), once done.
    pub artifact: Option<Vec<u8>>,
}

/// What a webhook delivery means for the service, already verified.
#[derive(Debug)]
pub enum ForgeEvent {
    /// CI finished (or changed state) for this branch: fetch results.
    ChecksChanged { branch: String },
    /// The PR was merged or closed outside the reviewer UI.
    PullRequestClosed { number: u64, merged: bool },
    Ignored,
}

#[async_trait]
pub trait Forge: Send + Sync {
    /// Short name shown in the UI, e.g. "GitHub".
    fn name(&self) -> &'static str;

    /// Create `branch` from the base branch with one commit holding `files`, and open a PR.
    async fn open_pull_request(&self, branch: &str, title: &str, body: &str, message: &str, files: Vec<FileChange>)
        -> Result<PullRequest>;

    /// Add a commit with `files` to the PR's branch (a new version, approved screenshots...).
    async fn update_pull_request(&self, pr: &PullRequest, message: &str, files: Vec<FileChange>) -> Result<()>;

    /// Post a public comment on the PR.
    async fn comment(&self, pr: &PullRequest, body: &str) -> Result<()>;

    /// Merge the PR into the base branch.
    async fn merge(&self, pr: &PullRequest, commit_title: &str) -> Result<()>;

    /// Close the PR without merging.
    async fn close(&self, pr: &PullRequest) -> Result<()>;

    /// State and artifact of the submission checks for the PR's current head.
    async fn checks(&self, pr: &PullRequest) -> Result<ChecksResult>;

    /// Verify a webhook delivery's signature and turn it into an event.
    /// Must reject unsigned or wrongly signed deliveries.
    fn parse_webhook(&self, headers: &HeaderMap, body: &[u8]) -> Result<ForgeEvent>;
}

/// Stand-in used with `FORGE=none`: keeps submissions local so the UI can be tried
/// without forge credentials. Approve and reject only change the local state.
pub struct NoForge;

#[async_trait]
impl Forge for NoForge {
    fn name(&self) -> &'static str {
        "no forge"
    }
    async fn open_pull_request(&self, branch: &str, _: &str, _: &str, _: &str, _: Vec<FileChange>) -> Result<PullRequest> {
        Ok(PullRequest { number: 0, url: String::new(), branch: branch.to_string() })
    }
    async fn update_pull_request(&self, _: &PullRequest, _: &str, _: Vec<FileChange>) -> Result<()> {
        Ok(())
    }
    async fn comment(&self, _: &PullRequest, _: &str) -> Result<()> {
        Ok(())
    }
    async fn merge(&self, _: &PullRequest, _: &str) -> Result<()> {
        Ok(())
    }
    async fn close(&self, _: &PullRequest) -> Result<()> {
        Ok(())
    }
    async fn checks(&self, _: &PullRequest) -> Result<ChecksResult> {
        Ok(ChecksResult { state: ChecksState::Missing, url: None, artifact: None })
    }
    fn parse_webhook(&self, _: &HeaderMap, _: &[u8]) -> Result<ForgeEvent> {
        anyhow::bail!("no forge configured")
    }
}
