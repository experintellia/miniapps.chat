//! The store's app list, so only real apps can be rated (and a made-up id can't grow the public
//! `ratings.json`). It is the store's own `apps.json`, read from XDCSTORE_APPS (a URL or a file path),
//! by default `<first XDCSTORE_STORE_ORIGINS>/apps.json`. It is reloaded every 10 minutes when it is
//! used. Downloads are counted only for apps in it. With neither set (local runs), any well-formed app
//! id can be rated, and no downloads are counted.

use anyhow::{Context, Result};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// How long a loaded list is used before it is loaded again.
const FRESH: Duration = Duration::from_secs(600);
/// How soon to try again when the list couldn't be loaded.
const RETRY: Duration = Duration::from_secs(10);

pub struct Catalog {
    source: Option<String>,
    state: Mutex<Loaded>,
}

/// What the team pages show of an app instead of its id.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct App {
    pub name: String,
    /// As the list has it: a path relative to the store, or a full address.
    pub icon: Option<String>,
}

pub type Apps = Arc<HashMap<String, App>>;

#[derive(Default)]
struct Loaded {
    apps: Option<Apps>,
    tried: Option<Instant>,
}

/// What is known about an app id.
#[derive(Debug, PartialEq)]
pub enum Known {
    Yes,
    No,
    /// No app list is configured: every well-formed id can be rated; downloads aren't counted.
    NoList,
    /// The list is configured but couldn't be loaded yet.
    Unavailable,
}

impl Catalog {
    pub fn new(source: Option<String>) -> Self {
        Self {
            source,
            state: Mutex::default(),
        }
    }

    /// Is `id` an app in the store?
    pub async fn knows(&self, id: &str) -> Known {
        if self.source.is_none() {
            return Known::NoList;
        }
        match self.apps().await {
            Some(apps) if apps.contains_key(id) => Known::Yes,
            Some(_) => Known::No,
            None => Known::Unavailable,
        }
    }

    /// The store's apps by id. None: no list is configured, or it couldn't be loaded yet.
    pub async fn apps(&self) -> Option<Apps> {
        let source = self.source.as_ref()?;
        let mut st = self.state.lock().await;
        let wait = if st.apps.is_some() { FRESH } else { RETRY };
        if st.tried.is_none_or(|t| t.elapsed() >= wait) {
            st.tried = Some(Instant::now());
            match load(source).await {
                Ok(apps) => st.apps = Some(Arc::new(apps)),
                // keep the last list we had
                Err(e) => tracing::warn!("app list {source}: {e:#}"),
            }
        }
        st.apps.clone()
    }
}

async fn load(source: &str) -> Result<HashMap<String, App>> {
    let body = if source.starts_with("http://") || source.starts_with("https://") {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()?
            .get(source)
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?
            .to_vec()
    } else {
        tokio::fs::read(source).await?
    };
    parse(&body)
}

/// The apps in an `apps.json` (`{"apps": [{"id": …, "name": …, "icon": …}, …]}`; every edition is its own app there).
pub fn parse(body: &[u8]) -> Result<HashMap<String, App>> {
    let v: serde_json::Value = serde_json::from_slice(body)?;
    let list = v["apps"].as_array().context("no apps array")?;
    let apps: HashMap<String, App> = list
        .iter()
        .filter_map(|a| {
            let id = a["id"].as_str()?;
            let app = App {
                name: a["name"].as_str().unwrap_or(id).into(),
                icon: a["icon"].as_str().map(String::from),
            };
            Some((id.to_string(), app))
        })
        .collect();
    anyhow::ensure!(!apps.is_empty(), "no apps");
    Ok(apps)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_apps_json() {
        let apps = parse(
            br#"{"apps": [{"id": "md-docs", "name": "MD-Docs", "icon": "apps/md-docs.png"}, {"id": "halvsies"}]}"#,
        )
        .unwrap();
        assert_eq!(apps.len(), 2);
        assert_eq!(apps["md-docs"].name, "MD-Docs");
        assert_eq!(apps["md-docs"].icon.as_deref(), Some("apps/md-docs.png"));
        // without a name the id is shown
        assert_eq!(apps["halvsies"].name, "halvsies");
        assert!(parse(b"{}").is_err());
        assert!(parse(br#"{"apps": []}"#).is_err());
    }

    #[tokio::test]
    async fn knows_apps_from_a_file() {
        let dir = std::env::temp_dir().join(format!("xs-catalog-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("apps.json");
        std::fs::write(&file, br#"{"apps": [{"id": "md-docs"}]}"#).unwrap();
        let c = Catalog::new(Some(file.display().to_string()));
        assert_eq!(c.knows("md-docs").await, Known::Yes);
        assert_eq!(c.knows("made-up").await, Known::No);
        // a broken file later keeps the list that was loaded
        std::fs::write(&file, b"oops").unwrap();
        c.state.lock().await.tried = None;
        assert_eq!(c.knows("md-docs").await, Known::Yes);

        let missing = Catalog::new(Some(dir.join("nope.json").display().to_string()));
        assert_eq!(missing.knows("md-docs").await, Known::Unavailable);
        assert_eq!(Catalog::new(None).knows("x").await, Known::NoList);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
