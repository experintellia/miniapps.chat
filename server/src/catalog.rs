//! The store's app list, so only real apps can be rated (and a made-up id can't grow the public
//! `ratings.json`). It is the store's own `apps.json`, read from XDCSTORE_APPS (a URL or a file path),
//! by default `<first XDCSTORE_STORE_ORIGINS>/apps.json`. It is reloaded every 10 minutes when it is
//! used. Downloads are counted only for apps in it. With neither set (local runs), any well-formed app
//! id can be rated, and no downloads are counted.
//!
//! The developer pages also read each app's version and source from it, and the review results from the
//! `reviews.json` next to it.

use crate::claims::Source;
use crate::login::net::Instance;
use anyhow::{Context, Result};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// How long a loaded list is used before it is loaded again.
const FRESH: Duration = Duration::from_secs(600);
/// The same for the store's page: it has to fit its scripts, which browsers get from the store.
const PAGE_FRESH: Duration = Duration::from_secs(60);
/// How soon to try again when the list couldn't be loaded.
const RETRY: Duration = Duration::from_secs(10);

pub struct Catalog {
    source: Option<String>,
    state: Mutex<Loaded>,
    /// The store's `reviews.json`, and when it was last asked for.
    reviews: Mutex<(Option<Instant>, Value)>,
    /// The store's list for Delta Chat Desktop.
    desktop: Mutex<Kept>,
    /// The store's page.
    page: Mutex<(Option<Instant>, Option<Arc<str>>)>,
}

/// What the team pages show of an app instead of its id.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct App {
    pub name: String,
    /// As the list has it: a path relative to the store, or a full address.
    pub icon: Option<String>,
    /// Where its source is, if the developer pages can check who it belongs to.
    #[serde(skip)]
    pub source: Option<Source>,
    /// The whole entry, for the developer pages.
    #[serde(skip)]
    pub data: Value,
}

/// When a file was last asked for, and what it was.
type Kept = (Option<Instant>, Option<Arc<Vec<Value>>>);

pub type Apps = Arc<HashMap<String, App>>;

#[derive(Default)]
struct Loaded {
    apps: Option<Apps>,
    forgejo: Option<Vec<String>>,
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
            reviews: Mutex::default(),
            desktop: Mutex::default(),
            page: Mutex::default(),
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
                Ok((apps, forgejo)) => {
                    st.apps = Some(Arc::new(apps));
                    st.forgejo = Some(forgejo);
                }
                // keep the last list we had
                Err(e) => tracing::warn!("app list {source}: {e:#}"),
            }
        }
        st.apps.clone()
    }

    /// A file of the store: `path` is relative to its app list, as in the list.
    pub async fn file(&self, path: &str) -> Result<Vec<u8>> {
        let source = self.source.as_deref().context("no app list")?;
        if source.starts_with("http://") || source.starts_with("https://") {
            let url = crate::reviews::store_url(source, path).context("not on the store")?;
            return read(&url).await;
        }
        let dir = std::path::Path::new(source).parent().context("no folder")?;
        let file = crate::bundles::safe_join(dir, path).context("not in the store's folder")?;
        Ok(tokio::fs::read(file).await?)
    }

    /// The store's `xdcget-lock.json`, which Delta Chat Desktop reads. None: it couldn't be loaded yet.
    pub async fn desktop(&self) -> Option<Arc<Vec<Value>>> {
        let mut st = self.desktop.lock().await;
        let wait = if st.1.is_some() { FRESH } else { RETRY };
        if st.0.is_none_or(|t| t.elapsed() >= wait) {
            st.0 = Some(Instant::now());
            match self
                .file("xdcget-lock.json")
                .await
                .and_then(|b| Ok(serde_json::from_slice(&b)?))
            {
                Ok(list) => st.1 = Some(Arc::new(list)),
                Err(e) => tracing::warn!("list for Delta Chat Desktop: {e:#}"),
            }
        }
        st.1.clone()
    }

    /// The store's `index.html`. None: it couldn't be loaded yet. While a new copy is on its way, which can take long
    /// when the store hangs, the others get the last one.
    pub async fn page(&self) -> Option<Arc<str>> {
        let mut st = self.page.lock().await;
        let wait = if st.1.is_some() { PAGE_FRESH } else { RETRY };
        if st.0.is_some_and(|t| t.elapsed() < wait) {
            return st.1.clone();
        }
        st.0 = Some(Instant::now());
        // without a copy, they wait for the first answer, and don't each ask again after it
        let waiting = if st.1.is_some() {
            drop(st);
            None
        } else {
            Some(st)
        };
        let new = self.file("index.html").await;
        let mut st = match waiting {
            Some(st) => st,
            None => self.page.lock().await,
        };
        st.0 = Some(Instant::now());
        match new {
            Ok(b) => st.1 = Some(String::from_utf8_lossy(&b).into()),
            Err(e) => tracing::warn!("the store's page: {e:#}"),
        }
        st.1.clone()
    }

    /// The Forgejo servers that the store takes apps from, besides GitHub: "forgejo_servers" in its data's store.json,
    /// which the build copies into the app list. Only whoever runs the store extends it.
    pub async fn forgejo_servers(&self) -> Vec<String> {
        self.apps().await;
        let st = self.state.lock().await;
        st.forgejo.clone().unwrap_or_else(|| servers(&Value::Null))
    }

    /// What the last review for the Polished badge found for an app: its entry in the store's `reviews.json`
    /// (docs/REVIEWING.md), or null. That file is public.
    pub async fn review(&self, id: &str) -> Value {
        let Some((dir, _)) = self.source.as_deref().and_then(|s| s.rsplit_once('/')) else {
            return Value::Null;
        };
        let mut st = self.reviews.lock().await;
        if st.0.is_none_or(|t| t.elapsed() >= FRESH) {
            st.0 = Some(Instant::now());
            match read(&format!("{dir}/reviews.json"))
                .await
                .and_then(|b| Ok(serde_json::from_slice(&b)?))
            {
                Ok(v) => st.1 = v,
                Err(e) => tracing::warn!("review results: {e:#}"),
            }
        }
        st.1["apps"][id].clone()
    }
}

async fn load(source: &str) -> Result<(HashMap<String, App>, Vec<String>)> {
    parse(&read(source).await?)
}

async fn read(source: &str) -> Result<Vec<u8>> {
    Ok(
        if source.starts_with("http://") || source.starts_with("https://") {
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
        },
    )
}

/// Plain host names only; Codeberg if the list doesn't say.
fn servers(list: &Value) -> Vec<String> {
    let Some(list) = list.as_array() else {
        return vec!["codeberg.org".into()];
    };
    list.iter()
        .filter_map(Value::as_str)
        .filter(|s| *s != "github.com" && Instance::parse(s, false).is_ok_and(|i| i.0 == *s))
        .map(String::from)
        .collect()
}

/// The apps and the Forgejo servers in an `apps.json` (`{"apps": [{"id": …, "name": …, "icon": …}, …]}`; every edition is its own app there).
pub fn parse(body: &[u8]) -> Result<(HashMap<String, App>, Vec<String>)> {
    let v: Value = serde_json::from_slice(body)?;
    let forgejo = servers(&v["forgejo_servers"]);
    let list = v["apps"].as_array().context("no apps array")?;
    let apps: HashMap<String, App> = list
        .iter()
        .filter_map(|a| {
            let id = a["id"].as_str()?;
            let app = App {
                name: a["name"].as_str().unwrap_or(id).into(),
                icon: a["icon"].as_str().map(String::from),
                source: a["source_code_url"]
                    .as_str()
                    .and_then(|u| Source::parse(u, &forgejo)),
                data: a.clone(),
            };
            Some((id.to_string(), app))
        })
        .collect();
    anyhow::ensure!(!apps.is_empty(), "no apps");
    Ok((apps, forgejo))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_apps_json() {
        let (apps, forgejo) = parse(
            br#"{"apps": [{"id": "md-docs", "name": "MD-Docs", "icon": "apps/md-docs.png"}, {"id": "halvsies"}]}"#,
        )
        .unwrap();
        assert_eq!(apps.len(), 2);
        assert_eq!(apps["md-docs"].name, "MD-Docs");
        assert_eq!(apps["md-docs"].icon.as_deref(), Some("apps/md-docs.png"));
        // without a name the id is shown
        assert_eq!(apps["halvsies"].name, "halvsies");
        // a list from before there was one
        assert_eq!(forgejo, ["codeberg.org"]);
        let (apps, forgejo) = parse(
            br#"{"apps": [{"id": "a", "source_code_url": "https://forge.example/ada/a"}, {"id": "b", "source_code_url": "https://codeberg.org/ada/b"}],
                "forgejo_servers": ["forge.example", "github.com", "http://x.example", "x.example/a", "127.0.0.1", 1]}"#,
        )
        .unwrap();
        assert_eq!(forgejo, ["forge.example"]);
        assert!(apps["a"].source.is_some() && apps["b"].source.is_none());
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
