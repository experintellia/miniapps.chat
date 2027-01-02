//! Forgejo adapter, for a data repository on a Forgejo server (docs/SELF-HOSTING.md, "Data on Forgejo").
//!
//! Forgejo has no counterpart to GitHub Apps, so the service works as a bot account with an access token:
//!
//!   FORGEJO_URL               address of the server, e.g. https://forge.example
//!   FORGEJO_REPO              owner/name of the data repository
//!   FORGEJO_BRANCH            its default branch (main)
//!   FORGEJO_TOKEN             the bot's token, scopes write:repository and write:issue
//!   FORGEJO_WEBHOOK_SECRET    the secret of the repository's webhook
//!
//! The bot needs write access to the data repository and nothing else. That would also let it change the
//! workflows, which the GitHub App can't, so the setup protects the default branch (see the guide).
//!
//! Review bundles come from Forgejo Actions through the artifacts API, which Forgejo 15 doesn't have yet.

use super::{Bundle, Forge, NewPullRequest, PullRequest, WebhookEvent, github};
use anyhow::{Context, Result, anyhow, bail};
use async_trait::async_trait;
use axum::http::HeaderMap;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use reqwest::{Method, StatusCode, Url};
use serde_json::{Value, json};
use std::time::Duration;

/// Forgejo's default maximum (`[api] MAX_RESPONSE_ITEMS`). A server can allow less, so lists are read
/// until a page is empty, not until one is short.
const PAGE: &str = "50";
const MAX_PAGES: u32 = 200;
/// Forgejo checks a pull request for conflicts in the background and refuses to merge until that is done.
const MERGE_WAITS: [u64; 5] = [0, 1, 2, 4, 8];
/// Branches the service makes to merge a fork's pull request (review.rs).
const REVIEW_BRANCH: &str = "review/pr-";

pub struct Forgejo {
    /// .../api/v1/repos/<owner>/<name>
    api: Url,
    repo: String,
    branch: String,
    token: String,
    webhook_secret: Option<String>,
    http: reqwest::Client,
}

impl Forgejo {
    pub fn new(
        server: &str,
        repo: &str,
        branch: String,
        token: String,
        webhook_secret: Option<String>,
    ) -> Result<Self> {
        let mut api = Url::parse(server).context("FORGEJO_URL is not an address")?;
        if !matches!(api.scheme(), "https" | "http") || api.host_str().is_none() {
            bail!("FORGEJO_URL must start with https://");
        }
        if api.scheme() == "http" {
            tracing::warn!(
                "FORGEJO_URL is http: the bot's token crosses the network unencrypted; fine only on the same machine"
            );
        }
        let Some((owner, name)) = repo
            .split_once('/')
            .filter(|(o, n)| !o.is_empty() && !n.is_empty() && !n.contains('/'))
        else {
            bail!("FORGEJO_REPO must be owner/name");
        };
        api.set_query(None);
        api.set_fragment(None);
        api.path_segments_mut()
            .map_err(|_| anyhow!("FORGEJO_URL is not an address"))?
            .pop_if_empty()
            .extend(["api", "v1", "repos", owner, name]);
        Ok(Self {
            api,
            repo: repo.into(),
            branch,
            token,
            webhook_secret,
            http: reqwest::Client::builder()
                .user_agent("xdcstore")
                .timeout(Duration::from_secs(60))
                .build()?,
        })
    }

    /// The address of `path` below the repository; what is in it gets escaped.
    fn url(&self, path: &str) -> Result<Url> {
        // Url would resolve these, and the request would go somewhere else
        if path.split('/').any(|c| matches!(c, "" | "." | "..")) {
            bail!("bad path {path:?}");
        }
        let mut url = self.api.clone();
        url.path_segments_mut()
            .map_err(|_| anyhow!("bad address"))?
            .extend(path.split('/'));
        Ok(url)
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<Value>,
    ) -> Result<reqwest::Response> {
        let mut req = self
            .http
            .request(method, self.url(path)?)
            .query(query)
            .header("authorization", format!("token {}", self.token));
        if let Some(b) = body {
            req = req.json(&b);
        }
        Ok(req.send().await?)
    }

    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        let res = ok(self.send(method, path, &[], body).await?, path).await?;
        let text = res.text().await?;
        Ok(if text.trim().is_empty() {
            Value::Null
        } else {
            serde_json::from_str(&text)?
        })
    }

    /// None when it isn't there.
    async fn find(&self, path: &str, query: &[(&str, &str)]) -> Result<Option<Value>> {
        let res = self.send(Method::GET, path, query, None).await?;
        if res.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        Ok(Some(ok(res, path).await?.json().await?))
    }

    /// Every entry of a list, and how many there are according to the server.
    async fn all(&self, path: &str, query: &[(&str, &str)]) -> Result<(Vec<Value>, u64)> {
        let mut out = vec![];
        for page in 1..=MAX_PAGES {
            let page = page.to_string();
            let mut q = query.to_vec();
            q.extend([("limit", PAGE), ("page", page.as_str())]);
            let res = ok(self.send(Method::GET, path, &q, None).await?, path).await?;
            let total = res
                .headers()
                .get("x-total-count")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            // past the end it answers null
            let batch: Option<Vec<Value>> = res.json().await?;
            let batch = batch.unwrap_or_default();
            let end = batch.is_empty();
            out.extend(batch);
            if end || total.is_some_and(|t| out.len() as u64 >= t) {
                let total = total.unwrap_or(out.len() as u64);
                return Ok((out, total));
            }
        }
        bail!("Forgejo: {path} has more than {MAX_PAGES} pages");
    }

    async fn to_pr(&self, v: &Value) -> Result<PullRequest> {
        let number = v["number"]
            .as_u64()
            .ok_or_else(|| anyhow!("pull request without number"))?;
        let (files, total) = self.all(&format!("pulls/{number}/files"), &[]).await?;
        let mut v = v.clone();
        // the pull request's own count is 0 for some (those pushed to refs/for/), the list's is right
        v["changed_files"] = total.max(v["changed_files"].as_u64().unwrap_or(0)).into();
        Ok(parse_pr(&v, &files, &self.repo, &self.branch))
    }

    /// The newest unexpired artifact called `name` from a run the store may trust, see [`trusted_run`].
    async fn trusted_artifact(&self, all: &[Value], name: &str) -> Result<Option<Value>> {
        let mut found: Vec<&Value> = all
            .iter()
            .filter(|a| a["name"] == name && a["expired"] == false)
            .collect();
        found.sort_by_key(|a| std::cmp::Reverse(a["id"].as_u64()));
        for art in found {
            let Some(run_id) = art["run_id"].as_u64() else {
                continue;
            };
            let run = self
                .call(Method::GET, &format!("actions/runs/{run_id}"), None)
                .await?;
            if trusted_run(&run, &self.repo, &self.branch) {
                return Ok(Some(art.clone()));
            }
            tracing::warn!(
                "ignoring artifact {name} from run {run_id} ({} on {}): not a submission.yml run",
                run["workflow_id"].as_str().unwrap_or("?"),
                run["trigger_event"].as_str().unwrap_or("?"),
            );
        }
        Ok(None)
    }

    /// The same names as on GitHub: review-pr-<n>-<commit>, and -ai with the AI parts, which is preferred.
    async fn bundle_artifact(&self, pr: &PullRequest) -> Result<Option<Value>> {
        let short: String = pr.head_sha.chars().take(12).collect();
        let name = format!("review-pr-{}-{short}", pr.number);
        for n in [format!("{name}-ai"), name] {
            let (list, _) = self
                .all("actions/artifacts", &[("name", n.as_str())])
                .await
                .context("the review bundles can't be listed; this needs Actions turned on in the repository and a Forgejo with the artifacts API (17 has it, 15 doesn't)")?;
            if let Some(a) = self.trusted_artifact(&list, &n).await? {
                return Ok(Some(a));
            }
        }
        Ok(None)
    }

    async fn branch_head(&self, branch: &str) -> Result<String> {
        let b = self
            .find(&format!("branches/{branch}"), &[])
            .await?
            .ok_or_else(|| anyhow!("no branch {branch}"))?;
        Ok(b["commit"]["id"]
            .as_str()
            .ok_or_else(|| anyhow!("branch {branch} without commit"))?
            .to_string())
    }

    /// One commit with `files`: on `branch`, or on a new branch `new` that starts there. Returns the
    /// commit's sha and its parent's.
    async fn commit(
        &self,
        branch: &str,
        new: Option<&str>,
        files: Vec<(String, Vec<u8>)>,
        message: &str,
    ) -> Result<(String, String)> {
        let mut ops = vec![];
        for (path, data) in files {
            let old = self
                .find(&format!("contents/{path}"), &[("ref", branch)])
                .await?;
            let mut op = json!({ "path": path, "content": B64.encode(&data),
                "operation": if old.is_some() { "update" } else { "create" } });
            if let Some(old) = old {
                op["sha"] = old["sha"].clone();
            }
            ops.push(op);
        }
        let mut body = json!({ "branch": branch, "message": message, "files": ops });
        if let Some(n) = new {
            body["new_branch"] = n.into();
        }
        let res = self.call(Method::POST, "contents", Some(body)).await?;
        let sha = |v: &Value| v["sha"].as_str().map(String::from);
        sha(&res["commit"])
            .zip(sha(&res["commit"]["parents"][0]))
            .ok_or_else(|| anyhow!("Forgejo: commit without sha or parent"))
    }

    async fn do_merge(&self, number: u64, how: &str, head_sha: &str, message: &str) -> Result<()> {
        // `head_commit_id` makes Forgejo refuse the merge if the pull request moved since the review
        self.call(
            Method::POST,
            &format!("pulls/{number}/merge"),
            Some(json!({ "Do": how, "head_commit_id": head_sha, "MergeTitleField": message })),
        )
        .await?;
        Ok(())
    }

    /// Forgejo leaves a fork's pull request open when its commits arrive on the default branch another
    /// way. Mark it as merged, which the repository's settings have to allow ("manually merged"), or close it.
    async fn finish(&self, number: u64, merge_sha: &str) -> Result<()> {
        let marked = self
            .call(
                Method::POST,
                &format!("pulls/{number}/merge"),
                Some(json!({ "Do": "manually-merged", "MergeCommitID": merge_sha })),
            )
            .await;
        if let Err(e) = marked {
            tracing::info!("#{number} can't be marked as merged, closing it: {e:#}");
            self.close_pull_request(number).await?;
        }
        Ok(())
    }
}

async fn ok(res: reqwest::Response, path: &str) -> Result<reqwest::Response> {
    let status = res.status();
    if status.is_success() {
        return Ok(res);
    }
    let text = res.text().await.unwrap_or_default();
    bail!(
        "Forgejo API {status} on {path}: {}",
        text.chars().take(300).collect::<String>()
    )
}

/// The same shape as on GitHub, except for pull requests without a branch: anyone who can read the
/// repository can push to `refs/for/<branch>` ("AGit"), and Forgejo then names the repository itself as the
/// place they come from. They count as a fork's.
fn parse_pr(v: &Value, files: &[Value], repo: &str, branch: &str) -> PullRequest {
    let mut pr = github::parse_pr(v, files, repo, branch);
    let has_branch = v["flow"].as_u64() == Some(0) && !pr.head_ref.starts_with("refs/");
    pr.same_repo = has_branch
        && v["head"]["repo"]["full_name"]
            .as_str()
            .is_some_and(|r| r.eq_ignore_ascii_case(repo));
    pr
}

/// May the store trust the artifacts of this run? As on GitHub, only submission.yml counts, run as the
/// default branch has it: for a pull request into that branch with `pull_request_target`, or by hand there.
/// A `pull_request` run uses the workflow files of the pull request, which can upload anything.
fn trusted_run(run: &Value, repo: &str, default_branch: &str) -> bool {
    let ours = run["repository"]["full_name"]
        .as_str()
        .is_some_and(|r| r.eq_ignore_ascii_case(repo));
    let event_ok = match run["trigger_event"].as_str() {
        // the workflow comes from the branch the pull request goes to
        Some("pull_request_target") => run["event_payload"]
            .as_str()
            .and_then(|p| serde_json::from_str::<Value>(p).ok())
            .is_some_and(|p| p["pull_request"]["base"]["ref"] == default_branch),
        Some("workflow_dispatch") => run["prettyref"] == default_branch,
        _ => false,
    };
    ours && event_ok && run["workflow_id"] == "submission.yml"
}

#[async_trait]
impl Forge for Forgejo {
    fn name(&self) -> &'static str {
        "forgejo"
    }

    async fn open_submissions(&self) -> Result<Vec<PullRequest>> {
        let (list, _) = self.all("pulls", &[("state", "open")]).await?;
        let mut out = vec![];
        for v in &list {
            let pr = self.to_pr(v).await?;
            // merge_branch's own pull requests are not submissions
            let ours = pr.same_repo && pr.head_ref.starts_with(REVIEW_BRANCH);
            if !pr.catalog_files.is_empty() && !ours {
                out.push(pr);
            }
        }
        Ok(out)
    }

    async fn pull_request(&self, number: u64) -> Result<PullRequest> {
        let v = self
            .call(Method::GET, &format!("pulls/{number}"), None)
            .await?;
        self.to_pr(&v).await
    }

    async fn review_bundle(&self, pr: &PullRequest) -> Result<Option<Bundle>> {
        let Some(art) = self.bundle_artifact(pr).await? else {
            return Ok(None);
        };
        let id = art["id"]
            .as_u64()
            .ok_or_else(|| anyhow!("artifact without id"))?;
        // may redirect to an object storage; reqwest drops the token on that hop
        let path = format!("actions/artifacts/{id}/zip");
        let res = ok(self.send(Method::GET, &path, &[], None).await?, &path).await?;
        Ok(Some(Bundle::Zip {
            id: id.to_string(),
            bytes: res.bytes().await?.to_vec(),
        }))
    }

    async fn review_bundle_id(&self, pr: &PullRequest) -> Result<Option<String>> {
        Ok(self.bundle_artifact(pr).await?.map(|a| a["id"].to_string()))
    }

    async fn open_pull_request(&self, new: NewPullRequest) -> Result<PullRequest> {
        self.commit(&self.branch, Some(&new.branch), new.files, &new.title)
            .await?;
        let v = self
            .call(
                Method::POST,
                "pulls",
                Some(json!({ "title": new.title, "body": new.body, "head": new.branch, "base": self.branch })),
            )
            .await?;
        self.to_pr(&v).await
    }

    async fn update_pull_request(
        &self,
        number: u64,
        title: Option<&str>,
        body: Option<&str>,
    ) -> Result<()> {
        let mut patch = serde_json::Map::new();
        if let Some(t) = title {
            patch.insert("title".into(), t.into());
        }
        if let Some(b) = body {
            patch.insert("body".into(), b.into());
        }
        self.call(
            Method::PATCH,
            &format!("pulls/{number}"),
            Some(Value::Object(patch)),
        )
        .await?;
        Ok(())
    }

    async fn comment(&self, number: u64, body: &str) -> Result<()> {
        self.call(
            Method::POST,
            &format!("issues/{number}/comments"),
            Some(json!({ "body": body })),
        )
        .await?;
        Ok(())
    }

    async fn merge(&self, pr: &PullRequest, head_sha: &str, message: &str) -> Result<()> {
        self.do_merge(pr.number, "squash", head_sha, message).await
    }

    async fn commit_to_branch(
        &self,
        branch: &str,
        parent: &str,
        files: Vec<(String, Vec<u8>)>,
        message: &str,
    ) -> Result<String> {
        const MOVED: &str = "has new commits since the review";
        if self.branch_head(branch).await? != parent {
            bail!("{branch} {MOVED}");
        }
        let (sha, on) = self.commit(branch, None, files, message).await?;
        // the API can't be told which commit to build on, so a push that landed in between shows only now.
        // Nobody merges this commit then: merging takes the sha returned here.
        if on != parent {
            bail!("{branch} {MOVED}");
        }
        Ok(sha)
    }

    async fn create_branch(&self, branch: &str, sha: &str) -> Result<()> {
        self.call(
            Method::POST,
            "branches",
            Some(json!({ "new_branch_name": branch, "old_ref_name": sha })),
        )
        .await?;
        Ok(())
    }

    async fn delete_branch(&self, branch: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("branches/{branch}"), None)
            .await?;
        Ok(())
    }

    /// Forgejo only merges pull requests, so the branch gets one of its own for a moment.
    async fn merge_branch(&self, pr: &PullRequest, branch: &str, message: &str) -> Result<()> {
        let sha = self.branch_head(branch).await?;
        let helper = self
            .call(
                Method::POST,
                "pulls",
                Some(json!({ "title": message, "head": branch, "base": self.branch,
                    "body": format!("The reviewed commit of #{} with what the review added, opened by the store to merge it.", pr.number) })),
            )
            .await?;
        let number = helper["number"]
            .as_u64()
            .ok_or_else(|| anyhow!("pull request without number"))?;
        let mut last = None;
        for wait in MERGE_WAITS {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            last = self.do_merge(number, "merge", &sha, message).await.err();
            if last.is_none() {
                break;
            }
        }
        if let Some(e) = last {
            if let Err(e) = self.close_pull_request(number).await {
                tracing::warn!("could not close #{number}: {e:#}");
            }
            return Err(e);
        }
        // it is merged: what fails from here on is only about how the pull request looks
        let done = async {
            let v = self
                .call(Method::GET, &format!("pulls/{number}"), None)
                .await?;
            let merged = v["merge_commit_sha"]
                .as_str()
                .ok_or_else(|| anyhow!("no merge commit"))?;
            self.finish(pr.number, merged).await
        };
        if let Err(e) = done.await {
            tracing::warn!("#{} is merged but still open: {e:#}", pr.number);
        }
        Ok(())
    }

    async fn read_file(&self, path: &str) -> Result<Option<Vec<u8>>> {
        self.read_branch_file(&self.branch, path).await
    }

    async fn read_branch_file(&self, branch: &str, path: &str) -> Result<Option<Vec<u8>>> {
        let path = format!("raw/{path}");
        let res = self
            .send(Method::GET, &path, &[("ref", branch)], None)
            .await?;
        if res.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        Ok(Some(ok(res, &path).await?.bytes().await?.to_vec()))
    }

    async fn close_pull_request(&self, number: u64) -> Result<()> {
        self.call(
            Method::PATCH,
            &format!("pulls/{number}"),
            Some(json!({ "state": "closed" })),
        )
        .await?;
        Ok(())
    }

    // read_token stays None: claims.rs sends it to GitHub.

    fn verify_webhook(&self, headers: &HeaderMap, body: &[u8]) -> Result<WebhookEvent> {
        let secret = self
            .webhook_secret
            .as_deref()
            .ok_or_else(|| anyhow!("FORGEJO_WEBHOOK_SECRET is not set"))?;
        // Forgejo sends GitHub's signature header too
        github::verify_signature(secret, headers, body)?;
        let event = headers
            .get("x-forgejo-event")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        let v: Value = serde_json::from_slice(body)?;
        Ok(match event {
            e if e.starts_with("pull_request") => {
                WebhookEvent::PullRequest(v["number"].as_u64().unwrap_or_default())
            }
            e if e.starts_with("action_run_") => WebhookEvent::ChecksFinished,
            other => WebhookEvent::Other(other.into()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hmac::{Hmac, Mac};

    fn forge() -> Forgejo {
        Forgejo::new(
            "https://forge.example/git/",
            "store/data",
            "main".into(),
            "t".into(),
            Some("s3cret".into()),
        )
        .unwrap()
    }

    #[test]
    fn addresses() {
        let f = forge();
        let url = |p: &str| f.url(p).map(String::from);
        assert_eq!(
            url("branches/submission/a-1").unwrap(),
            "https://forge.example/git/api/v1/repos/store/data/branches/submission/a-1"
        );
        assert!(url("raw/a?b#c d").unwrap().ends_with("/raw/a%3Fb%23c%20d"));
        for bad in ["raw/../../../admin", "raw//x", "raw/./x"] {
            assert!(url(bad).is_err(), "{bad}");
        }
        for (server, repo) in [
            ("forge.example", "a/b"),
            ("ftp://forge.example", "a/b"),
            ("https://forge.example", "data"),
            ("https://forge.example", "a/b/c"),
            ("https://forge.example", "/b"),
        ] {
            let f = Forgejo::new(server, repo, "main".into(), "t".into(), None);
            assert!(f.is_err(), "{server} {repo}");
        }
    }

    fn run(file: &str, trigger: &str, base: &str, prettyref: &str) -> Value {
        // `event` is "pull_request" for pull_request_target runs too
        json!({ "workflow_id": file, "trigger_event": trigger, "event": "pull_request", "prettyref": prettyref,
            "repository": { "full_name": "store/data" },
            "event_payload": json!({ "pull_request": { "base": { "ref": base } } }).to_string() })
    }

    #[test]
    fn only_submission_runs_are_trusted() {
        let ok = |r: Value| trusted_run(&r, "store/data", "main");
        let (sub, target) = ("submission.yml", "pull_request_target");
        assert!(ok(run(sub, target, "main", "#7")));
        assert!(ok(run(sub, "workflow_dispatch", "", "main")));
        // these use workflow files from somewhere else
        assert!(!ok(run(sub, "pull_request", "main", "#7")));
        assert!(!ok(run(sub, target, "other", "#7")));
        assert!(!ok(run(sub, "workflow_dispatch", "", "other")));
        assert!(!ok(run("test.yml", target, "main", "#7")));
        assert!(!ok(run(sub, "push", "main", "main")));
        let good = run(sub, target, "main", "#7");
        assert!(!trusted_run(&good, "someone/else", "main"));
        assert!(!ok(json!({})));
    }

    #[test]
    fn pull_requests_without_a_branch_count_as_forks() {
        let pr = |flow: u64, head_ref: &str, from: &str| {
            let v = json!({ "number": 7, "flow": flow, "state": "open", "base": { "ref": "main" },
                "head": { "sha": "abc", "ref": head_ref, "repo": { "full_name": from } } });
            parse_pr(&v, &[], "store/data", "main").same_repo
        };
        assert!(pr(0, "submission/a-1", "store/data"));
        assert!(pr(0, "submission/a-1", "Store/Data"));
        assert!(!pr(0, "submission/a-1", "dev/data"));
        // a push to refs/for/main, as Forgejo reports it
        assert!(!pr(1, "refs/pull/7/head", "store/data"));
        assert!(!pr(0, "refs/pull/7/head", "store/data"));
    }

    #[test]
    fn webhooks() {
        let body = br#"{"number":7}"#;
        let mut mac = Hmac::<sha2::Sha256>::new_from_slice(b"s3cret").unwrap();
        mac.update(body);
        let sig = format!("sha256={}", hex::encode(mac.finalize().into_bytes()));
        let hook = |event: &str, sig: &str| {
            let mut h = HeaderMap::new();
            h.insert("x-forgejo-event", event.parse().unwrap());
            h.insert("x-hub-signature-256", sig.parse().unwrap());
            forge().verify_webhook(&h, body)
        };
        assert_eq!(
            hook("pull_request", &sig).unwrap(),
            WebhookEvent::PullRequest(7)
        );
        assert_eq!(
            hook("action_run_success", &sig).unwrap(),
            WebhookEvent::ChecksFinished
        );
        assert_eq!(
            hook("push", &sig).unwrap(),
            WebhookEvent::Other("push".into())
        );
        assert!(hook("pull_request", "sha256=00").is_err());
    }
}
