//! Review bundles: what CI wrote for a pull request (scripts/review/run.mjs), cached on disk per (full)
//! head commit. A bundle has index.json and one folder per app with report.json, ai-report.json,
//! screenshots.json, screenshots/ and the unpacked files/.

use crate::forge::{Bundle, Forge, PullRequest};
use anyhow::{Result, anyhow, bail};
use std::path::{Path, PathBuf};

/// The folder holding the bundle for this PR's current head, fetching and unpacking it if needed.
/// None when CI hasn't produced one (yet).
pub async fn ensure(
    forge: &dyn Forge,
    data_dir: &Path,
    pr: &PullRequest,
) -> Result<Option<PathBuf>> {
    // the whole commit id: two commits that share a prefix can be made on purpose
    if pr.head_sha.is_empty() || !pr.head_sha.bytes().all(|b| b.is_ascii_alphanumeric()) {
        bail!("the forge gave no usable head commit");
    }
    let dir = data_dir
        .join("bundles")
        .join(format!("{}-{}", pr.number, pr.head_sha));
    if dir.join("index.json").exists() {
        check_commit(&dir, pr)?;
        return Ok(Some(dir));
    }
    match forge.review_bundle(pr).await? {
        None => Ok(None),
        Some(Bundle::Dir(d)) => Ok(Some(d)),
        Some(Bundle::Zip(bytes)) => {
            let tmp = dir.with_extension("partial");
            let _ = std::fs::remove_dir_all(&tmp);
            unzip(&bytes, &tmp)?;
            if !tmp.join("index.json").exists() {
                bail!("the review bundle has no index.json");
            }
            // the artifact's name only carries 12 characters of the commit; the bundle names all of it
            if let Err(e) = check_commit(&tmp, pr) {
                let _ = std::fs::remove_dir_all(&tmp);
                return Err(e);
            }
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::rename(&tmp, &dir)?;
            Ok(Some(dir))
        }
    }
}

/// The bundle must be about exactly the pull request's current head commit.
fn check_commit(dir: &Path, pr: &PullRequest) -> Result<()> {
    let index: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("index.json"))?)?;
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
pub fn unzip(bytes: &[u8], to: &Path) -> Result<()> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let rel = f
            .enclosed_name()
            .ok_or_else(|| anyhow!("unsafe path in bundle: {}", f.name()))?;
        total += f.size();
        if total > 500 * 1024 * 1024 {
            bail!("bundle too large");
        }
        let out = to.join(rel);
        if f.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        std::fs::create_dir_all(out.parent().unwrap())?;
        let mut w = std::fs::File::create(&out)?;
        std::io::copy(&mut f, &mut w)?;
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
            ensure(&forge, &data, &pr(&reviewed)).await.unwrap(),
            Some(dir.clone())
        );
        assert_eq!(ensure(&forge, &data, &pr(&other)).await.unwrap(), None);
        // a cached folder whose content is about another commit is refused too
        std::fs::write(dir.join("index.json"), "{\"head_sha\":\"x\"}").unwrap();
        assert!(ensure(&forge, &data, &pr(&reviewed)).await.is_err());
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
