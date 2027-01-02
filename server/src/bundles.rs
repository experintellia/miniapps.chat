//! Review bundles: what CI wrote for a pull request (scripts/review/run.mjs), cached on disk per (full)
//! head commit. A bundle has index.json and one folder per app with report.json, ai-report.json,
//! screenshots.json, screenshots/ and the unpacked files/.

use crate::forge::{Bundle, Forge, PullRequest};
use anyhow::{Result, anyhow, bail};
use std::collections::HashMap;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

/// Holds the forge's id of the bundle in a cached folder.
const ID_FILE: &str = ".bundle-id";

/// One fetch at a time per pull request; who waited finds the folder.
static BUSY: LazyLock<Mutex<HashMap<u64, Arc<tokio::sync::Mutex<()>>>>> =
    LazyLock::new(Mutex::default);

/// How many heads of a pull request keep their bundle: the newest, and the one a reviewer may still have open.
const KEEP: usize = 2;

/// The folder holding the bundle for this PR's current head, fetching and unpacking it if needed.
/// None when CI hasn't produced one (yet). With `refresh`, a cached bundle is replaced when CI has made
/// another one since: the AI parts come minutes after the first one, and checks can be run again. Only
/// opening a submission refreshes, so the files don't change under a reviewer who is reading them;
/// approving compares `bundle_id` with the one that was shown.
pub async fn ensure(
    forge: &dyn Forge,
    data_dir: &Path,
    pr: &PullRequest,
    refresh: bool,
) -> Result<Option<PathBuf>> {
    // the whole commit id: two commits that share a prefix can be made on purpose
    if pr.head_sha.is_empty() || !pr.head_sha.bytes().all(|b| b.is_ascii_alphanumeric()) {
        bail!("the forge gave no usable head commit");
    }
    let dir = data_dir
        .join("bundles")
        .join(format!("{}-{}", pr.number, pr.head_sha));
    let turn = {
        let mut busy = BUSY.lock().unwrap();
        busy.retain(|_, m| Arc::strong_count(m) > 1);
        busy.entry(pr.number).or_default().clone()
    };
    let _turn = turn.lock().await;
    if dir.join("index.json").exists() {
        check_commit(&dir, pr)?;
        let newer = refresh
            && forge
                .review_bundle_id(pr)
                .await?
                .is_some_and(|id| id != bundle_id(&dir));
        if !newer {
            return Ok(Some(dir));
        }
    }
    match forge.review_bundle(pr).await? {
        None => Ok(None),
        Some(Bundle::Dir(d)) => Ok(Some(d)),
        Some(Bundle::Zip { id, file }) => {
            let (all, pr) = (data_dir.join("bundles"), pr.clone());
            let dir = tokio::task::spawn_blocking(move || -> Result<PathBuf> {
                let tmp = dir.with_extension(format!("{:x}.partial", rand::random::<u64>()));
                // the artifact's name only carries 12 characters of the commit; the bundle names all of it
                let unpacked = unzip(std::io::BufReader::new(file), &tmp)
                    .and_then(|()| check_commit(&tmp, &pr))
                    .and_then(|()| Ok(std::fs::write(tmp.join(ID_FILE), id)?));
                if let Err(e) = unpacked {
                    let _ = std::fs::remove_dir_all(&tmp);
                    return Err(e);
                }
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::rename(&tmp, &dir)?;
                keep_newest(&all, pr.number);
                Ok(dir)
            })
            .await??;
            Ok(Some(dir))
        }
    }
}

/// The cached folders: (pull request, folder), newest first.
fn cached(all: &Path) -> Vec<(u64, PathBuf)> {
    let mut found: Vec<_> = std::fs::read_dir(all)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_str()?.split_once('-')?.0.parse().ok()?;
            Some((e.metadata().ok()?.modified().ok()?, n, e.path()))
        })
        .collect();
    found.sort_by_key(|f| std::cmp::Reverse(f.0));
    found.into_iter().map(|(_, n, p)| (n, p)).collect()
}

fn keep_newest(all: &Path, number: u64) {
    for (_, old) in cached(all)
        .into_iter()
        .filter(|(n, _)| *n == number)
        .skip(KEEP)
    {
        let _ = std::fs::remove_dir_all(old);
    }
}

/// Drop the bundles of pull requests that `over` says are over.
pub async fn drop_old(data_dir: &Path, over: impl Fn(u64) -> bool + Send + 'static) {
    let all = data_dir.join("bundles");
    let _ = tokio::task::spawn_blocking(move || {
        for (_, old) in cached(&all).into_iter().filter(|(n, _)| over(*n)) {
            let _ = std::fs::remove_dir_all(old);
        }
    })
    .await;
}

/// The forge's id of the bundle in this folder, or "" if it has none.
pub fn bundle_id(dir: &Path) -> String {
    std::fs::read_to_string(dir.join(ID_FILE)).unwrap_or_default()
}

/// The bundle must be about exactly the pull request's current head commit.
fn check_commit(dir: &Path, pr: &PullRequest) -> Result<()> {
    let raw = std::fs::read(dir.join("index.json"))
        .map_err(|_| anyhow!("the review bundle has no index.json"))?;
    let index: serde_json::Value = serde_json::from_slice(&raw)?;
    if index["head_sha"].as_str() != Some(pr.head_sha.as_str()) {
        bail!(
            "the review bundle is for commit {}, not {}",
            index["head_sha"],
            pr.head_sha
        );
    }
    Ok(())
}

/// Unpack a zip without letting any entry escape `to`.
pub fn unzip(zip: impl Read + Seek, to: &Path) -> Result<()> {
    unzip_up_to(zip, to, 500 * 1024 * 1024)
}

/// The same with another limit for everything in it together. What a zip says about its sizes can be wrong, so this
/// counts what comes out.
pub fn unzip_up_to(zip: impl Read + Seek, to: &Path, most: u64) -> Result<()> {
    let mut z = zip::ZipArchive::new(zip)?;
    let mut left = most;
    let big = || anyhow!("too large when unpacked");
    std::fs::create_dir_all(to)?;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let rel = f
            .enclosed_name()
            .ok_or_else(|| anyhow!("unsafe path in bundle: {:?}", f.name_raw()))?;
        // an empty file or a folder takes space on the disk, too
        for part in rel.ancestors().take_while(|p| !p.as_os_str().is_empty()) {
            if to.join(part).exists() {
                break;
            }
            left = left.checked_sub(4096).ok_or_else(big)?;
        }
        let out = to.join(rel);
        if f.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        std::fs::create_dir_all(out.parent().unwrap())?;
        let mut w = std::fs::File::create(&out)?;
        let n = std::io::copy(&mut std::io::Read::take(&mut f, left + 1), &mut w)?;
        left = left.checked_sub(n).ok_or_else(big)?;
    }
    Ok(())
}

/// Join a request path onto a bundle folder, refusing anything that leaves it.
pub fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut p = base.to_path_buf();
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains('\\') || seg.contains('\0') {
            return None;
        }
        p.push(seg);
    }
    Some(p)
}

/// App ids in a bundle are folder names; only allow what catalog file names allow.
pub fn valid_app_id(id: &str) -> bool {
    (3..=50).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bundle_cannot_write_outside_its_folder() {
        use std::io::Write;
        let zip = |name: &str| {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
            z.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(b"hi").unwrap();
            std::io::Cursor::new(z.finish().unwrap().into_inner())
        };
        let base = std::env::temp_dir().join(format!("xdcstore-unzip-{}", std::process::id()));
        let to = base.join("bundle");
        std::fs::create_dir_all(&to).unwrap();
        assert!(unzip(zip("../escaped.txt"), &to).is_err());
        assert!(!base.join("escaped.txt").exists());
        unzip(zip("app/index.html"), &to).unwrap();
        assert_eq!(std::fs::read(to.join("app/index.html")).unwrap(), b"hi");
        assert!(unzip_up_to(zip("big.txt"), &to, 4097).is_err(), "two bytes");
        assert!(
            unzip_up_to(zip("a/b/c/d.txt"), &to, 9000).is_err(),
            "folders count"
        );
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[tokio::test]
    async fn a_commit_with_the_same_prefix_gets_its_own_bundle() {
        let data = tempdir();
        let forge = crate::forge::local::Local::new(data.join("forge"));
        let pr = |sha: &str| PullRequest {
            head_sha: sha.into(),
            number: 7,
            ..Default::default()
        };
        let reviewed = format!("0123456789ab{}", "c".repeat(28));
        let other = format!("0123456789ab{}", "d".repeat(28));
        let dir = data.join("bundles").join(format!("7-{reviewed}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("index.json"),
            format!("{{\"head_sha\":\"{reviewed}\"}}"),
        )
        .unwrap();
        assert_eq!(
            ensure(&forge, &data, &pr(&reviewed), false).await.unwrap(),
            Some(dir.clone())
        );
        assert_eq!(
            ensure(&forge, &data, &pr(&other), false).await.unwrap(),
            None
        );
        // a cached folder whose content is about another commit is refused too
        std::fs::write(dir.join("index.json"), "{\"head_sha\":\"x\"}").unwrap();
        assert!(ensure(&forge, &data, &pr(&reviewed), false).await.is_err());
        std::fs::remove_dir_all(data).unwrap();
    }

    #[tokio::test]
    async fn old_bundles_go_away() {
        let data = tempdir();
        let all = data.join("bundles");
        for (i, name) in ["7-a", "7-b", "7-c", "70-a", "8-a"].iter().enumerate() {
            std::fs::create_dir_all(all.join(name)).unwrap();
            let at = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(i as u64);
            std::fs::File::open(all.join(name))
                .unwrap()
                .set_modified(at)
                .unwrap();
        }
        let left = || {
            let mut l: Vec<_> = cached(&all)
                .iter()
                .map(|c| c.1.file_name().unwrap().to_str().unwrap().to_string())
                .collect();
            l.sort();
            l
        };
        keep_newest(&all, 7);
        assert_eq!(left(), ["7-b", "7-c", "70-a", "8-a"]);
        drop_old(&data, |n| n == 7).await;
        assert_eq!(left(), ["70-a", "8-a"]);
        std::fs::remove_dir_all(data).unwrap();
    }

    fn tempdir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("xs-bundles-{}", rand::random::<u64>()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn joins_stay_inside() {
        let b = Path::new("/b");
        assert_eq!(safe_join(b, "x/y.js"), Some(PathBuf::from("/b/x/y.js")));
        assert_eq!(safe_join(b, "../etc/passwd"), None);
        assert_eq!(safe_join(b, "x/../../y"), None);
        assert!(valid_app_id("md-docs"));
        assert!(!valid_app_id("../x"));
        assert!(!valid_app_id("A"));
    }
}
