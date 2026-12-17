//! GitHub adapter: a GitHub App, not a bot account. The service signs a JWT with the app's
//! private key and trades it for an installation token that lasts an hour and is scoped to
//! the store repository with only the permissions listed in [`TOKEN_PERMISSIONS`].
//!
//! Forks register their own app (see `/setup/github-app`, which uses GitHub's app-manifest
//! flow) and set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY and FORGE_WEBHOOK_SECRET.

use super::{ChecksResult, ChecksState, FileChange, Forge, ForgeEvent, PullRequest};
use crate::config::GitHubConfig;
use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use axum::http::HeaderMap;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

/// What the service asks for on each installation token. The app's registration
/// (manifest in `setup.rs`) grants the same set and nothing more.
pub const TOKEN_PERMISSIONS: &[(&str, &str)] =
    &[("contents", "write"), ("pull_requests", "write"), ("actions", "read"), ("metadata", "read")];

/// Workflow whose artifact carries the submission checks.
const CHECKS_WORKFLOW: &str = ".github/workflows/submission-checks.yml";

pub struct GitHub {
    cfg: GitHubConfig,
    http: reqwest::Client,
    token: Mutex<Option<(String, SystemTime)>>,
}

impl GitHub {
    pub fn new(cfg: GitHubConfig) -> Result<Self> {
        // fail at start, not at the first submission, if the key is unusable
        jsonwebtoken::EncodingKey::from_rsa_pem(cfg.private_key.as_bytes()).context("GITHUB_APP_PRIVATE_KEY is not an RSA PEM")?;
        let http = reqwest::Client::builder()
            .user_agent("xdc-store-server")
            .timeout(Duration::from_secs(120))
            .build()?;
        Ok(GitHub { cfg, http, token: Mutex::new(None) })
    }

    fn app_jwt(&self) -> Result<String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let claims = json!({ "iat": now - 60, "exp": now + 9 * 60, "iss": self.cfg.app_id });
        let key = jsonwebtoken::EncodingKey::from_rsa_pem(self.cfg.private_key.as_bytes())?;
        Ok(jsonwebtoken::encode(&jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256), &claims, &key)?)
    }

    /// A cached installation token, renewed five minutes before it expires.
    async fn token(&self) -> Result<String> {
        let mut cached = self.token.lock().await;
        if let Some((t, exp)) = cached.as_ref() {
            if *exp > SystemTime::now() + Duration::from_secs(300) {
                return Ok(t.clone());
            }
        }
        let jwt = self.app_jwt()?;
        let installation = match self.cfg.installation_id {
            Some(id) => id,
            None => {
                let v: Value = self
                    .send_with(&jwt, reqwest::Method::GET, &format!("/repos/{}/installation", self.cfg.repo), None)
                    .await
                    .context("the GitHub App is not installed on FORGE_REPO")?;
                v["id"].as_u64().ok_or_else(|| anyhow!("no installation id"))?
            }
        };
        let repo_name = self.cfg.repo.split('/').nth(1).unwrap_or_default();
        let perms: serde_json::Map<String, Value> =
            TOKEN_PERMISSIONS.iter().map(|(k, v)| (k.to_string(), json!(v))).collect();
        let v: Value = self
            .send_with(
                &jwt,
                reqwest::Method::POST,
                &format!("/app/installations/{installation}/access_tokens"),
                Some(json!({ "repositories": [repo_name], "permissions": perms })),
            )
            .await?;
        let t = v["token"].as_str().ok_or_else(|| anyhow!("no token in response"))?.to_string();
        *cached = Some((t.clone(), SystemTime::now() + Duration::from_secs(3600)));
        Ok(t)
    }

    async fn send_with(&self, bearer: &str, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value> {
        let url = format!("{}{}", self.cfg.api_url, path);
        let mut req = self
            .http
            .request(method.clone(), &url)
            .bearer_auth(bearer)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(b) = body {
            req = req.json(&b);
        }
        let res = req.send().await.with_context(|| format!("{method} {path}"))?;
        let status = res.status();
        let text = res.text().await?;
        if !status.is_success() {
            bail!("{method} {path}: {status}: {}", text.chars().take(400).collect::<String>());
        }
        Ok(if text.is_empty() { Value::Null } else { serde_json::from_str(&text)? })
    }

    async fn api(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value> {
        let token = self.token().await?;
        self.send_with(&token, method, path, body).await
    }

    fn repo_path(&self, rest: &str) -> String {
        format!("/repos/{}{}", self.cfg.repo, rest)
    }

    /// Write `files` as one commit on top of `parent`; returns the new commit's sha.
    async fn commit(&self, parent: &str, message: &str, files: Vec<FileChange>) -> Result<String> {
        use reqwest::Method;
        let parent_commit = self.api(Method::GET, &self.repo_path(&format!("/git/commits/{parent}")), None).await?;
        let base_tree = parent_commit["tree"]["sha"].as_str().ok_or_else(|| anyhow!("no tree"))?.to_string();
        let mut tree = Vec::new();
        for f in files {
            let sha = match f.content {
                Some(bytes) => {
                    let blob = self
                        .api(
                            Method::POST,
                            &self.repo_path("/git/blobs"),
                            Some(json!({ "content": base64::engine::general_purpose::STANDARD.encode(bytes), "encoding": "base64" })),
                        )
                        .await?;
                    json!(blob["sha"])
                }
                None => Value::Null,
            };
            tree.push(json!({ "path": f.path, "mode": "100644", "type": "blob", "sha": sha }));
        }
        let new_tree = self
            .api(Method::POST, &self.repo_path("/git/trees"), Some(json!({ "base_tree": base_tree, "tree": tree })))
            .await?;
        let commit = self
            .api(
                Method::POST,
                &self.repo_path("/git/commits"),
                Some(json!({ "message": message, "tree": new_tree["sha"], "parents": [parent] })),
            )
            .await?;
        commit["sha"].as_str().map(String::from).ok_or_else(|| anyhow!("no commit sha"))
    }

    async fn branch_head(&self, branch: &str) -> Result<String> {
        let r = self.api(reqwest::Method::GET, &self.repo_path(&format!("/git/ref/heads/{branch}")), None).await?;
        r["object"]["sha"].as_str().map(String::from).ok_or_else(|| anyhow!("no sha for {branch}"))
    }
}

#[async_trait]
impl Forge for GitHub {
    fn name(&self) -> &'static str {
        "GitHub"
    }

    async fn open_pull_request(&self, branch: &str, title: &str, body: &str, message: &str, files: Vec<FileChange>)
        -> Result<PullRequest> {
        use reqwest::Method;
        let base = self.branch_head(&self.cfg.base_branch).await?;
        let sha = self.commit(&base, message, files).await?;
        self.api(Method::POST, &self.repo_path("/git/refs"), Some(json!({ "ref": format!("refs/heads/{branch}"), "sha": sha })))
            .await?;
        let pr = self
            .api(
                Method::POST,
                &self.repo_path("/pulls"),
                Some(json!({ "title": title, "head": branch, "base": self.cfg.base_branch, "body": body })),
            )
            .await?;
        Ok(PullRequest {
            number: pr["number"].as_u64().ok_or_else(|| anyhow!("no PR number"))?,
            url: pr["html_url"].as_str().unwrap_or_default().to_string(),
            branch: branch.to_string(),
        })
    }

    async fn update_pull_request(&self, pr: &PullRequest, message: &str, files: Vec<FileChange>) -> Result<()> {
        let head = self.branch_head(&pr.branch).await?;
        let sha = self.commit(&head, message, files).await?;
        self.api(
            reqwest::Method::PATCH,
            &self.repo_path(&format!("/git/refs/heads/{}", pr.branch)),
            Some(json!({ "sha": sha, "force": false })),
        )
        .await?;
        Ok(())
    }

    async fn comment(&self, pr: &PullRequest, body: &str) -> Result<()> {
        self.api(reqwest::Method::POST, &self.repo_path(&format!("/issues/{}/comments", pr.number)), Some(json!({ "body": body })))
            .await?;
        Ok(())
    }

    async fn merge(&self, pr: &PullRequest, commit_title: &str) -> Result<()> {
        self.api(
            reqwest::Method::PUT,
            &self.repo_path(&format!("/pulls/{}/merge", pr.number)),
            Some(json!({ "merge_method": "squash", "commit_title": commit_title })),
        )
        .await?;
        // the branch only ever held this submission
        let _ = self.api(reqwest::Method::DELETE, &self.repo_path(&format!("/git/refs/heads/{}", pr.branch)), None).await;
        Ok(())
    }

    async fn close(&self, pr: &PullRequest) -> Result<()> {
        self.api(reqwest::Method::PATCH, &self.repo_path(&format!("/pulls/{}", pr.number)), Some(json!({ "state": "closed" })))
            .await?;
        Ok(())
    }

    async fn checks(&self, pr: &PullRequest) -> Result<ChecksResult> {
        use reqwest::Method;
        let p = self.api(Method::GET, &self.repo_path(&format!("/pulls/{}", pr.number)), None).await?;
        let head = p["head"]["sha"].as_str().unwrap_or_default();
        let runs = self
            .api(Method::GET, &self.repo_path(&format!("/actions/runs?head_sha={head}&per_page=30")), None)
            .await?;
        let run = runs["workflow_runs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| r["path"].as_str().is_some_and(|p| p.starts_with(CHECKS_WORKFLOW)))
            .max_by_key(|r| r["run_number"].as_u64().unwrap_or(0));
        let Some(run) = run else {
            return Ok(ChecksResult { state: ChecksState::Missing, url: None, artifact: None });
        };
        let url = run["html_url"].as_str().map(String::from);
        if run["status"] != "completed" {
            return Ok(ChecksResult { state: ChecksState::Running, url, artifact: None });
        }
        let state = if run["conclusion"] == "success" { ChecksState::Succeeded } else { ChecksState::Failed };
        let arts = self.api(Method::GET, &self.repo_path(&format!("/actions/runs/{}/artifacts", run["id"])), None).await?;
        let mut artifact = None;
        if let Some(a) = arts["artifacts"].as_array().into_iter().flatten().find(|a| a["name"] == self.cfg.checks_artifact.as_str()) {
            let dl = a["archive_download_url"].as_str().unwrap_or_default();
            // GitHub answers with a redirect to blob storage; reqwest drops the token on the cross-host hop
            let res = self.http.get(dl).bearer_auth(self.token().await?).send().await?;
            if res.status().is_success() {
                artifact = Some(res.bytes().await?.to_vec());
            }
        }
        Ok(ChecksResult { state, url, artifact })
    }

    fn parse_webhook(&self, headers: &HeaderMap, body: &[u8]) -> Result<ForgeEvent> {
        let sig = headers
            .get("x-hub-signature-256")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("sha256="))
            .ok_or_else(|| anyhow!("unsigned delivery"))?;
        let mut mac = Hmac::<Sha256>::new_from_slice(self.cfg.webhook_secret.as_bytes())?;
        mac.update(body);
        mac.verify_slice(&hex::decode(sig)?).map_err(|_| anyhow!("bad signature"))?;
        let event = headers.get("x-github-event").and_then(|v| v.to_str().ok()).unwrap_or_default();
        let v: Value = serde_json::from_slice(body)?;
        Ok(match event {
            "workflow_run" => ForgeEvent::ChecksChanged {
                branch: v["workflow_run"]["head_branch"].as_str().unwrap_or_default().to_string(),
            },
            "pull_request" if v["action"] == "closed" => ForgeEvent::PullRequestClosed {
                number: v["number"].as_u64().unwrap_or(0),
                merged: v["pull_request"]["merged"].as_bool().unwrap_or(false),
            },
            _ => ForgeEvent::Ignored,
        })
    }
}
