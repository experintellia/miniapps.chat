//! Reading a submitted .xdc: manifest, icon, file list and which webxdc APIs the code calls.
//!
//! The detection greps the bundled code, like `scripts/build_apps.py`: it can be fooled and
//! it can't tell whether a feature works. It only pre-fills the integration levels on the
//! submit form and flags things for the reviewer; CI and the reviewer have the final say.

use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::BTreeSet;
use std::io::{Cursor, Read};

#[derive(Debug, Serialize, Clone)]
pub struct FileInfo {
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Serialize, Clone, Default)]
pub struct Detection {
    /// webxdc APIs the code calls, by name.
    pub apis: BTreeSet<String>,
    /// Review-only signals: never shown in the store.
    pub flags: Vec<String>,
    /// Integration levels the code suggests; the developer confirms them on the form.
    pub suggested_behaviour: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct Inspection {
    pub name: Option<String>,
    pub source_code_url: Option<String>,
    pub min_api: Option<String>,
    pub has_icon: bool,
    pub files: Vec<FileInfo>,
    pub detection: Detection,
}

/// Integration levels a developer can claim, with the explanation shown on the submit form.
/// These are the store's public chat-behaviour tags (see catalog.json's `behaviour`).
pub const BEHAVIOURS: &[(&str, &str, &str)] = &[
    ("solo", "Works on your own", "Useful even if nobody else in the chat opens it."),
    ("collaborative", "Shared with the chat", "Everyone in the chat sees and edits the same state (uses sendUpdate)."),
    ("realtime", "Live while open", "Shows others' changes or presence instantly while they have it open (uses joinRealtimeChannel)."),
    ("highscore", "Shared scoreboard", "Scores or results are shared with the chat."),
    ("multiplayer", "Play together", "A game you play with others in the chat."),
    ("game:turn-based", "Turn-based", "Players take turns; works when people open it at different times."),
    ("game:realtime", "Real-time play", "Players need to be in it at the same time."),
    ("this-device-only", "This device only", "Data stays in this device's storage and doesn't reach your other devices or the chat."),
    ("live-only", "Only while others are online", "Needs others online at the same time; nothing is kept for later."),
];

const CODE_EXT: &[&str] = &[".html", ".htm", ".js", ".mjs", ".cjs"];
const TEXT_EXT: &[&str] = &[
    ".html", ".htm", ".js", ".mjs", ".cjs", ".css", ".json", ".toml", ".txt", ".md", ".svg", ".xml", ".map", ".webmanifest", ".ts",
];

pub fn is_text_path(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    TEXT_EXT.iter().any(|e| p.ends_with(e))
}

/// Dev shims bundled by mistake would make every app look collaborative.
fn is_dev_shim(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let file = p.rsplit('/').next().unwrap_or(&p);
    file == "webxdc.js" || ["shim", "stub", "mock", "emulator"].iter().any(|s| file.contains(s))
}

fn safe_path(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.split('/').any(|seg| seg == ".." || seg == ".")
}

pub fn open(data: &[u8]) -> Result<zip::ZipArchive<Cursor<&[u8]>>> {
    zip::ZipArchive::new(Cursor::new(data)).context("not a zip file (.xdc files are zip archives)")
}

/// Read one file out of the archive. None if it doesn't exist.
pub fn read_file(data: &[u8], path: &str, limit: u64) -> Result<Option<Vec<u8>>> {
    if !safe_path(path) {
        return Ok(None);
    }
    let mut z = open(data)?;
    let Ok(f) = z.by_name(path) else { return Ok(None) };
    if f.is_dir() {
        return Ok(None);
    }
    let mut buf = Vec::new();
    f.take(limit).read_to_end(&mut buf)?;
    Ok(Some(buf))
}

pub fn inspect(data: &[u8]) -> Result<Inspection> {
    let mut z = open(data)?;
    let mut files = Vec::new();
    let mut code = String::new();
    let mut manifest = None;
    let mut has_index = false;
    let mut has_icon = false;
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        if f.is_dir() {
            continue;
        }
        let name = f.name().to_string();
        if !safe_path(&name) {
            bail!("the archive holds an unsafe path: {name}");
        }
        total += f.size();
        if total > 200 * 1024 * 1024 {
            bail!("the unpacked app is larger than 200 MB");
        }
        has_index |= name == "index.html";
        has_icon |= name == "icon.png" || name == "icon.jpg";
        let lower = name.to_ascii_lowercase();
        if name == "manifest.toml" {
            let mut s = String::new();
            (&mut f).take(64 * 1024).read_to_string(&mut s)?;
            manifest = Some(s);
        } else if CODE_EXT.iter().any(|e| lower.ends_with(e)) && !is_dev_shim(&name) {
            let mut buf = Vec::new();
            (&mut f).take(20 * 1024 * 1024).read_to_end(&mut buf)?;
            code.push_str(&String::from_utf8_lossy(&buf));
            code.push('\n');
        }
        files.push(FileInfo { path: name, size: f.size() });
    }
    if !has_index {
        bail!("no index.html at the top of the archive");
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let manifest: toml::Table = match manifest {
        Some(s) => toml::from_str(&s).context("manifest.toml is not valid TOML")?,
        None => toml::Table::new(),
    };
    let get = |k: &str| manifest.get(k).and_then(|v| v.as_str()).map(String::from);
    Ok(Inspection {
        name: get("name"),
        source_code_url: get("source_code_url"),
        min_api: get("min_api"),
        has_icon,
        files,
        detection: detect(&code),
    })
}

fn calls(code: &str, name: &str) -> bool {
    // `name(` with optional whitespace, as a whole word
    let mut rest = code;
    while let Some(i) = rest.find(name) {
        let before = rest[..i].chars().last();
        let after = rest[i + name.len()..].trim_start();
        if !before.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$') && after.starts_with('(') {
            return true;
        }
        rest = &rest[i + name.len()..];
    }
    false
}

pub fn detect(code: &str) -> Detection {
    let mut d = Detection::default();
    for api in ["sendUpdate", "setUpdateListener", "joinRealtimeChannel", "sendToChat", "importFiles"] {
        if calls(code, api) {
            d.apis.insert(api.to_string());
        }
    }
    let shared = d.apis.contains("sendUpdate") || d.apis.contains("setUpdateListener");
    let realtime = d.apis.contains("joinRealtimeChannel");
    if d.apis.contains("sendToChat") {
        d.flags.push("sends-to-chat: can post messages or files into the chat".into());
    }
    if d.apis.contains("importFiles") {
        d.flags.push("imports-files: asks for files from the device".into());
    }
    if shared && code.contains("notify") {
        d.flags.push("notifies: may send notifications with updates".into());
    }
    for (needle, what) in [
        ("fetch(", "network: calls fetch() (blocked in messengers, but check what it tries to reach)"),
        ("XMLHttpRequest", "network: uses XMLHttpRequest"),
        ("WebSocket(", "network: opens a WebSocket"),
        ("RTCPeerConnection", "network: uses WebRTC"),
        ("eval(", "dynamic code: calls eval()"),
        ("new Function(", "dynamic code: builds functions from strings"),
    ] {
        if code.contains(needle) {
            d.flags.push(what.into());
        }
    }
    let external: BTreeSet<String> = find_urls(code)
        .into_iter()
        .filter(|u| !u.contains("www.w3.org") && !u.contains("example."))
        .take(20)
        .collect();
    if !external.is_empty() {
        d.flags.push(format!("external addresses in the code: {}", external.into_iter().collect::<Vec<_>>().join(", ")));
    }
    // suggestions: the form pre-ticks these, the developer decides
    if shared {
        d.suggested_behaviour.push("collaborative".into());
    }
    if realtime {
        d.suggested_behaviour.push(if shared { "realtime" } else { "live-only" }.into());
    }
    if !shared && !realtime {
        d.suggested_behaviour.push("solo".into());
        d.suggested_behaviour.push("this-device-only".into());
    }
    if code.contains("webxdc-scores") || code.to_ascii_lowercase().contains("highscore") {
        d.suggested_behaviour.push("highscore".into());
    }
    d
}

fn find_urls(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    for scheme in ["https://", "http://", "wss://", "ws://"] {
        let mut rest = code;
        while let Some(i) = rest.find(scheme) {
            let tail = &rest[i..];
            let end = tail
                .find(|c: char| c.is_whitespace() || "\"'`)<>\\".contains(c))
                .unwrap_or(tail.len());
            let url = &tail[..end];
            // keep host only
            let host = url[scheme.len()..].split(['/', '?', '#']).next().unwrap_or("");
            if host.contains('.') && host.len() < 100 {
                out.push(format!("{scheme}{host}"));
            }
            rest = &tail[scheme.len()..];
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_calls_not_mentions() {
        let d = detect("window.webxdc.sendUpdate({payload:1}, ''); // sendToChat is not used");
        assert!(d.apis.contains("sendUpdate"));
        assert!(!d.apis.contains("sendToChat"));
        assert_eq!(d.suggested_behaviour, vec!["collaborative"]);
    }

    #[test]
    fn realtime_without_updates_is_live_only() {
        let d = detect("const ch = webxdc.joinRealtimeChannel();");
        assert!(d.suggested_behaviour.contains(&"live-only".to_string()));
    }

    #[test]
    fn finds_external_hosts() {
        let d = detect("fetch('https://tracker.evil.test/x?y=1')");
        assert!(d.flags.iter().any(|f| f.contains("https://tracker.evil.test")));
    }

    #[test]
    fn rejects_traversal() {
        assert!(!safe_path("../x"));
        assert!(!safe_path("/etc/passwd"));
        assert!(safe_path("js/app.js"));
    }
}
