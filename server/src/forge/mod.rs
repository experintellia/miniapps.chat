//! Access to the code forge that holds the store's catalog.
//!
//! The catalog lives in a Git repository and every app submission is a pull request. Everything the
//! service needs from the forge goes through the [`Forge`] trait below.
//!
//! **This is an interface on purpose.** There are adapters for GitHub ([`github::GitHub`], a GitHub App),
//! for Forgejo ([`forgejo::Forgejo`], a bot account's token) and a local one for development and tests
//! ([`local::Local`]). To support GitLab or anything else, implement this trait in a new module and pick it
//! in `config.rs`; nothing else in the service knows which forge it talks to. docs/SERVER.md, "Another
//! forge", says what an adapter has to get right. Adapters may also extend the trait with new operations
//! when a forge can do more; give new methods a default implementation so existing adapters keep compiling.

pub mod forgejo;
pub mod github;
pub mod local;

use anyhow::Result;
use async_trait::async_trait;
use axum::http::HeaderMap;
use serde::Serialize;
use std::path::PathBuf;

/// Branches the service makes to merge a fork's pull request (review.rs).
pub const REVIEW_BRANCH: &str = "review/pr-";
/// Seconds to wait before each try: a forge checks a new pull request for conflicts first, and refuses to merge
/// until that is done.
const MERGE_WAITS: [u64; 5] = [0, 1, 2, 4, 8];

/// An open (or just merged) pull request, as far as the store cares.
#[derive(Clone, Debug, Default, Serialize)]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub author: String,
    /// Commit the pull request currently points at. Reviews and merges are pinned to it, so a push
    /// after the review can't sneak unreviewed changes in.
    pub head_sha: String,
    pub url: String,
    pub state: String,
    /// Branch the pull request comes from.
    pub head_ref: String,
    /// Branch it would merge into, when that isn't the store's own (a fork can
    /// pick any branch of the catalog repository, such as another submission's): the
    /// list of changed files is relative to that branch, so whatever else is on it would go unseen. Can't
    /// be approved. None for the normal case.
    pub other_base: Option<String>,
    /// True when that branch is in the catalog repository itself (opened by the submission service or
    /// someone with write access), false for forks. The store can only push to its own branches.
    pub same_repo: bool,
    /// Changed files under catalog/ (submissions), as forge paths.
    pub catalog_files: Vec<String>,
    /// Changed files that are not directly in catalog/ (including the old path of a renamed file),
    /// from the forge's own list of the pull request's changes, never from the review bundle. A pull
    /// request with any of these can't be approved in the review UI.
    pub outside_catalog: Vec<String>,
    /// Every path the pull request touches, from the same list: added, changed and removed files, and
    /// both paths of a renamed one. Approving is refused when one doesn't belong to a reviewed app.
    pub touched: Vec<String>,
    /// The ones of them that it only deletes.
    pub deleted: Vec<String>,
}

/// What CI produced for a pull request (scripts/review/run.mjs): either a zip to unpack or a
/// directory that already holds index.json and one folder per app.
pub enum Bundle {
    /// The zip, and the forge's id for it (see `Forge::review_bundle_id`).
    Zip {
        id: String,
        file: std::fs::File,
    },
    Dir(PathBuf),
}

/// How big a zip from CI may be.
const MAX_BUNDLE: usize = 400 * 1024 * 1024;

/// Keeps a download on the disk instead of in memory. The file has no name, so it is gone when it is closed.
async fn to_file(mut res: reqwest::Response) -> Result<std::fs::File> {
    use tokio::io::{AsyncSeekExt, AsyncWriteExt};
    let path = std::env::temp_dir().join(format!("xs-bundle-{:032x}", rand::random::<u128>()));
    let mut new = tokio::fs::OpenOptions::new();
    let mut file = new
        .read(true)
        .write(true)
        .create_new(true)
        .open(&path)
        .await?;
    tokio::fs::remove_file(&path).await?;
    let mut size = 0;
    while let Some(part) = res.chunk().await? {
        size += part.len();
        anyhow::ensure!(size <= MAX_BUNDLE, "the review bundle is too big");
        file.write_all(&part).await?;
    }
    file.flush().await?;
    file.rewind().await?;
    Ok(file.into_std().await)
}

/// A new pull request the store opens itself, for an app sent on the developer pages.
pub struct NewPullRequest {
    pub branch: String,
    pub title: String,
    pub body: String,
    pub files: Vec<(String, Vec<u8>)>,
}

/// What a verified webhook told us.
#[derive(Debug, PartialEq)]
pub enum WebhookEvent {
    /// A pull request was opened, pushed to, closed or merged.
    PullRequest(u64),
    /// A CI run finished; its review bundle may be ready now.
    ChecksFinished,
    Ping,
    Other(String),
}

#[async_trait]
pub trait Forge: Send + Sync {
    /// Short name for logs and the UI, e.g. "github".
    fn name(&self) -> &'static str;

    /// Open pull requests that add or change files under catalog/.
    async fn open_submissions(&self) -> Result<Vec<PullRequest>>;

    async fn pull_request(&self, number: u64) -> Result<PullRequest>;

    /// The review bundle CI made for exactly this head commit, or None if it isn't there (yet).
    async fn review_bundle(&self, pr: &PullRequest) -> Result<Option<Bundle>>;

    /// The id of the bundle `review_bundle` would return now. CI can make another one for the same commit
    /// (the AI parts come later, or someone runs the checks again), and a new id says so. None when there is
    /// none, or when the forge has no ids.
    async fn review_bundle_id(&self, _pr: &PullRequest) -> Result<Option<String>> {
        Ok(None)
    }

    /// Open a pull request from a new branch in the catalog repository.
    async fn open_pull_request(&self, new: NewPullRequest) -> Result<PullRequest>;

    /// Change the title and/or description of a pull request.
    async fn update_pull_request(
        &self,
        number: u64,
        title: Option<&str>,
        body: Option<&str>,
    ) -> Result<()>;

    async fn comment(&self, number: u64, body: &str) -> Result<()>;

    /// Merge the pull request, but only if its head is still `head_sha`.
    async fn merge(&self, pr: &PullRequest, head_sha: &str, message: &str) -> Result<()>;

    /// One commit with `files` on top of `branch`, which must still be at `parent`. Returns the new sha.
    async fn commit_to_branch(
        &self,
        branch: &str,
        parent: &str,
        files: Vec<(String, Vec<u8>)>,
        message: &str,
    ) -> Result<String>;

    /// Create `branch` in the catalog repository at `sha` (which may be a fork's commit of a pull request).
    async fn create_branch(&self, branch: &str, sha: &str) -> Result<()>;

    async fn delete_branch(&self, branch: &str) -> Result<()>;

    /// Merge `branch`, which holds the reviewed commit of `pr` and what the store put on top, into the
    /// default branch with a merge commit. `pr` must not stay open afterwards: where the forge doesn't see by
    /// itself that its commit is on the default branch now, the adapter has to mark it as merged.
    async fn merge_branch(&self, pr: &PullRequest, branch: &str, message: &str) -> Result<()>;

    /// A file on the default branch, or None if there is none.
    async fn read_file(&self, path: &str) -> Result<Option<Vec<u8>>>;

    /// A file on `branch` of the catalog repository, or None if there is none.
    async fn read_branch_file(&self, branch: &str, path: &str) -> Result<Option<Vec<u8>>>;

    /// Close a pull request without merging it.
    async fn close_pull_request(&self, number: u64) -> Result<()>;

    /// A token for reading public data of the forge's own site (see claims.rs), if the adapter has one. It only
    /// raises the rate limit.
    async fn read_token(&self) -> Option<String> {
        None
    }

    /// Check a webhook's signature and say what happened. Errors mean: reject the request.
    fn verify_webhook(&self, headers: &HeaderMap, body: &[u8]) -> Result<WebhookEvent>;
}

/// Shared by adapters: is this a submission file?
pub fn is_catalog_file(path: &str) -> bool {
    path.strip_prefix("catalog/")
        .is_some_and(|rest| rest.ends_with(".json") && !rest.contains('/'))
}

/// Shared by adapters: may a submission pull request change this file? Only files directly in
/// catalog/ (the .json, an uploaded .xdc, the README); anything else needs a normal code review.
pub fn is_in_catalog(path: &str) -> bool {
    path.strip_prefix("catalog/")
        .is_some_and(|rest| !rest.is_empty() && !rest.contains('/') && rest != "." && rest != "..")
}

impl PullRequest {
    /// The touched files that don't belong to one of `apps`, for instance another app that the pull
    /// request removes or renames. Only catalog/<id>.json and catalog/<id>.xdc belong to an app.
    pub fn not_part_of(&self, apps: &[&str]) -> Vec<String> {
        self.touched
            .iter()
            .filter(|p| {
                !p.strip_prefix("catalog/")
                    .and_then(|f| f.strip_suffix(".json").or_else(|| f.strip_suffix(".xdc")))
                    .is_some_and(|id| apps.contains(&id))
            })
            .cloned()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_of_other_apps() {
        let pr = PullRequest {
            touched: [
                "catalog/good.json",
                "catalog/good.xdc",
                "catalog/victim.json",
                "catalog/README.md",
            ]
            .map(String::from)
            .to_vec(),
            ..Default::default()
        };
        assert_eq!(
            pr.not_part_of(&["good"]),
            ["catalog/victim.json", "catalog/README.md"]
        );
        assert!(pr.not_part_of(&["good", "victim"]).len() == 1);
    }

    #[test]
    fn catalog_files() {
        assert!(is_catalog_file("catalog/my-app.json"));
        assert!(!is_catalog_file("catalog/sub/my-app.json"));
        assert!(!is_catalog_file("catalog.json"));
        assert!(!is_catalog_file("site/catalog/x.json"));
        assert!(is_in_catalog("catalog/my-app.xdc"));
        assert!(is_in_catalog("catalog/README.md"));
        assert!(!is_in_catalog("catalog/sub/x.json"));
        assert!(!is_in_catalog("site/app.js"));
        assert!(!is_in_catalog(".github/workflows/submission.yml"));
    }
}
