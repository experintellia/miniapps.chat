//! Everything operator-specific comes from the environment, never from the repository:
//! the public URL, the forge credentials, the admin password. A fork sets its own values.

use anyhow::{bail, Context, Result};
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Config {
    /// Address to listen on, e.g. 127.0.0.1:8080 behind a reverse proxy.
    pub listen: String,
    /// Public URL of this service, e.g. https://submit.example.org (no trailing slash).
    pub public_url: String,
    /// Origin that serves submitted apps in the reviewer's emulator. Best a separate host
    /// (e.g. https://sandbox.example.org) so app code never shares an origin with the
    /// reviewer UI. Empty: same host, isolated by sandboxed iframes without same-origin.
    pub sandbox_origin: String,
    /// URL of the static store, linked from the pages.
    pub store_url: String,
    pub data_dir: PathBuf,
    /// Password for the reviewer UI until reviewers sign in with the ratings login.
    pub admin_password: String,
    pub max_xdc_bytes: usize,
    /// Refuse new submissions while this many are waiting for review.
    pub max_open_submissions: i64,
    /// Where the reviewer page loads Monaco from (folder that holds `vs/`).
    pub monaco_base_url: String,
    pub forge: ForgeConfig,
}

#[derive(Clone, Debug)]
pub enum ForgeConfig {
    GitHub(GitHubConfig),
    /// No forge: submissions are stored and reviewable, but no PR is opened. For local tries.
    None,
}

#[derive(Clone, Debug)]
pub struct GitHubConfig {
    pub api_url: String,
    pub web_url: String,
    /// owner/name of the store repository.
    pub repo: String,
    pub base_branch: String,
    pub app_id: String,
    /// PEM of the GitHub App's private key.
    pub private_key: String,
    /// Optional; looked up from the repository when empty.
    pub installation_id: Option<u64>,
    pub webhook_secret: String,
    /// Workflow file whose artifact holds CI results for a submission.
    pub checks_artifact: String,
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn var_or(name: &str, default: &str) -> String {
    var(name).unwrap_or_else(|| default.to_string())
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let listen = var_or("LISTEN", "127.0.0.1:8080");
        let public_url = var("PUBLIC_URL")
            .unwrap_or_else(|| format!("http://{listen}"))
            .trim_end_matches('/')
            .to_string();
        let admin_password = var("ADMIN_PASSWORD").context("ADMIN_PASSWORD must be set (reviewer login)")?;
        if admin_password.len() < 12 {
            bail!("ADMIN_PASSWORD must be at least 12 characters");
        }
        let forge = match var_or("FORGE", "github").as_str() {
            "github" => {
                let private_key = match (var("GITHUB_APP_PRIVATE_KEY"), var("GITHUB_APP_PRIVATE_KEY_FILE")) {
                    (Some(k), _) => k.replace("\\n", "\n"),
                    (None, Some(f)) => std::fs::read_to_string(&f).with_context(|| format!("reading {f}"))?,
                    (None, None) => bail!(
                        "GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_FILE must be set (or FORGE=none to try without a forge)"
                    ),
                };
                ForgeConfig::GitHub(GitHubConfig {
                    api_url: var_or("GITHUB_API_URL", "https://api.github.com"),
                    web_url: var_or("GITHUB_WEB_URL", "https://github.com"),
                    repo: var("FORGE_REPO").context("FORGE_REPO must be set, e.g. owner/store")?,
                    base_branch: var_or("FORGE_BASE_BRANCH", "main"),
                    app_id: var("GITHUB_APP_ID").context("GITHUB_APP_ID must be set")?,
                    private_key,
                    installation_id: var("GITHUB_APP_INSTALLATION_ID").map(|v| v.parse()).transpose()?,
                    webhook_secret: var("FORGE_WEBHOOK_SECRET").context("FORGE_WEBHOOK_SECRET must be set")?,
                    checks_artifact: var_or("CHECKS_ARTIFACT", "submission-checks"),
                })
            }
            "none" => ForgeConfig::None,
            other => bail!("FORGE={other} has no adapter yet (github, none)"),
        };
        Ok(Config {
            public_url,
            sandbox_origin: var_or("SANDBOX_ORIGIN", "").trim_end_matches('/').to_string(),
            store_url: var_or("STORE_URL", ""),
            data_dir: PathBuf::from(var_or("DATA_DIR", "./data")),
            admin_password,
            max_xdc_bytes: var_or("MAX_XDC_MB", "15").parse::<usize>()? * 1024 * 1024,
            max_open_submissions: var_or("MAX_OPEN_SUBMISSIONS", "50").parse()?,
            monaco_base_url: var_or("MONACO_BASE_URL", "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min")
                .trim_end_matches('/')
                .to_string(),
            forge,
            listen,
        })
    }

    pub fn secure_cookies(&self) -> bool {
        self.public_url.starts_with("https://")
    }
}
