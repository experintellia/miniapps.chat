#!/usr/bin/env python3
"""Build the store catalog: site/apps/*, site/apps.json and site/app/* (app_pages.py).

Apps come from catalog.json, each at the version and checksum recorded in pins.json
(scripts/pin_apps.py writes that file). They are served from this site (same origin, so
Web Share and the Delta Chat app picker both work without CORS or redirect surprises).

For every app it reads manifest.toml and the icon out of the .xdc and detects
which webxdc APIs the code uses, turning that into tags. That detection only
greps the bundled code: it can be fooled, and it can't tell whether a feature works.

It also writes site/xdcget-lock.json, the list format Delta Chat Desktop's app
picker reads (it appends "xdcget-lock.json" to the configured App Picker URL).

Stdlib only, except for Pillow, which makes the small icons for the lists. Without it the
build still works, and the lists show the original icons.
Set STORE_BASE_URL to the public URL of site/ (CI does), so the desktop list has absolute
download URLs and the app pages absolute addresses, and STORE_NAME to the name of the store.
"""
import hashlib
import http.client
import io
import json
import os
import pathlib
import re
import sys
import tomllib
import urllib.parse
import urllib.request
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # also when a test loads this file by path
import app_pages
import polished

try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "apps"

# API call pattern -> tag shown in the store
API_TAGS = {
    r"\bsendUpdate\s*\(": "shared-state",
    r"\bsetUpdateListener\s*\(": "shared-state",
    r"\bjoinRealtimeChannel\s*\(": "realtime",
    r"\bsendToChat\s*\(": "send-to-chat",
    r"\bimportFiles\s*\(": "file-import",
}


TIMEOUT_S = 30  # how long a server may stay silent
silent_hosts: set[str] = set()  # servers that timed out in this run; the other addresses of an app go first


def http_get(url: str, accept: str = "application/json") -> bytes:
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "xdc-store-build"})
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as res:
        return res.read()


def inspect_xdc(data: bytes) -> dict:
    """Read manifest, icon and API usage out of a .xdc."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = set(z.namelist())
        manifest = tomllib.loads(z.read("manifest.toml").decode()) if "manifest.toml" in names else {}
        icon = None
        for cand in ("icon.png", "icon.jpg"):
            if cand in names:
                icon = (cand.rsplit(".", 1)[1], z.read(cand))
                break
        text = "".join(
            z.read(n).decode(errors="ignore") for n in names if n.endswith((".html", ".js", ".mjs"))
        )
    detected = sorted({tag for pat, tag in API_TAGS.items() if re.search(pat, text)})
    return {"manifest": manifest, "icon": icon, "detected_tags": detected}


def author_from_url(url: str) -> str:
    """github.com/<owner>/<repo> -> owner"""
    parts = url.split("://", 1)[-1].strip("/").split("/")
    return parts[1] if len(parts) >= 3 else ""


THUMB_PX = 192  # lists show icons at up to 64 px, phones have up to 3 real pixels for each


def make_thumb(icon: bytes) -> bytes | None:
    """A small WebP copy of an app icon, or None if there is no gain (or no Pillow)."""
    if Image is None:
        return None
    try:
        with Image.open(io.BytesIO(icon), formats=("PNG", "JPEG", "WEBP", "GIF")) as src:
            img = ImageOps.exif_transpose(src)
            profile = img.info.get("icc_profile") if img.mode in ("RGB", "RGBA", "P") else None
            img = img.convert("RGBA")
            img.thumbnail((THUMB_PX, THUMB_PX), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            img.save(out, "WEBP", quality=82, method=6, icc_profile=profile)
    except Exception as e:  # icons come from the apps; an odd one is shown as it is
        print(f"  no small icon: {e}", file=sys.stderr)
        return None
    return out.getvalue() if out.tell() < len(icon) else None


def write_app(app_id: str, data: bytes, meta: dict) -> dict:
    info = inspect_xdc(data)
    (OUT / f"{app_id}.xdc").write_bytes(data)
    icon_path = thumb_path = None
    if info["icon"]:
        ext, blob = info["icon"]
        icon_path = f"apps/{app_id}.{ext}"
        (OUT / f"{app_id}.{ext}").write_bytes(blob)
        thumb = make_thumb(blob)
        if thumb:
            thumb_path = f"apps/{app_id}.thumb.webp"
            (OUT / f"{app_id}.thumb.webp").write_bytes(thumb)
    license_path = None
    if (LICENSES / f"{app_id}.txt").exists():
        license_path = f"apps/{app_id}.license.txt"
        (OUT / f"{app_id}.license.txt").write_bytes((LICENSES / f"{app_id}.txt").read_bytes())
    entry = {
        "id": app_id,
        "name": meta.get("name") or info["manifest"].get("name") or app_id,
        "subtitle": meta.get("subtitle", ""),
        "description": meta.get("description", ""),
        "before_you_start": meta.get("before_you_start") or None,
        "category": meta.get("category", "other"),
        "tags": meta.get("tags", []),
        "behaviour": meta.get("behaviour"),  # None: not curated, the store guesses from detected_tags
        "license": meta.get("license") or None,
        "license_text": license_path,
        "detected_tags": info["detected_tags"],
        "source_code_url": info["manifest"].get("source_code_url") or meta.get("source_code_url"),
        "source_version_url": meta.get("source_version_url"),  # the code of exactly this version
        "featured": bool(meta.get("featured")),
        "version": meta.get("version"),
        "released": meta.get("released"),
        "released_at": meta.get("released_at"),
        "author": author_from_url(info["manifest"].get("source_code_url") or meta.get("source_code_url") or ""),
        "screenshots": sorted(
            f"screenshots/{meta.get('screenshots', app_id)}/{f.name}"
            for f in (ROOT / "site" / "screenshots" / meta.get("screenshots", app_id)).glob("*")
            if f.suffix in {".png", ".jpg", ".webp", ".gif"}
        ) if (ROOT / "site" / "screenshots" / meta.get("screenshots", app_id)).is_dir() else [],
        "edition": meta.get("edition"),
        "xdc": f"apps/{app_id}.xdc",
        "icon": icon_path,
        "thumb": thumb_path,  # small copy of the icon for lists; None: use the icon
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    print(f"  {app_id}: {len(data)} bytes, tags={info['detected_tags']}")
    return entry


OFFICIAL_FILES = "https://apps.testrun.org/"
XDCGET_LOCK = os.environ.get("XDCGET_LOCK", "https://apps.testrun.org/xdcget-lock.json")
_official = None


def official_apps() -> dict:
    """The official webxdc app collection (xdcget-lock.json), by app_id. XDCGET_LOCK may be a URL or a file."""
    global _official
    if _official is None:
        raw = http_get(XDCGET_LOCK) if XDCGET_LOCK.startswith("https://") else pathlib.Path(XDCGET_LOCK).read_bytes()
        _official = {e["app_id"]: e for e in json.loads(raw)}
    return _official


def official_description(entry: dict) -> str:
    """The handwritten text from the official collection; its first line is the short one, the rest the long one."""
    lines = (entry.get("description") or "").strip().split("\n", 1)
    return lines[1].strip() if len(lines) > 1 and lines[1].strip() else lines[0]


def official_description_for_repo(html_url: str) -> str:
    """If a GitHub-hosted app is also in the official collection, use its handwritten description there."""
    try:
        entries = official_apps().values()
    except Exception as e:
        print(f"  official collection unavailable: {e}", file=sys.stderr)
        return ""
    want = html_url.rstrip("/").lower()
    for e in entries:
        if (e.get("source_code_url") or "").rstrip("/").lower() == want:
            return official_description(e)
    return ""


IMG_RE = re.compile(r"""!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img[^>]*?src=["']([^"']+)["']""", re.I)
SKIP_IMG = re.compile(r"icon|logo|badge|banner|shields\.io|avatar|qr|button|sponsor|donate|liberapay|ko-fi|\.svg(\?|$)", re.I)


def readme_urls(source_code_url: str) -> list[tuple[str, str]]:
    """(readme url, base url for relative paths) candidates for GitHub and Codeberg repos."""
    m = re.match(r"https://(github\.com|codeberg\.org)/([^/]+)/([^/#?]+)", source_code_url or "")
    if not m:
        return []
    host, owner, repo = m.group(1), m.group(2), m.group(3).removesuffix(".git")
    names = ("README.md", "Readme.md", "readme.md")
    if host == "github.com":
        base = f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/"
        return [(base + n, base) for n in names]
    return [(f"https://codeberg.org/{owner}/{repo}/raw/branch/{b}/{n}", f"https://codeberg.org/{owner}/{repo}/raw/branch/{b}/")
            for b in ("main", "master") for n in names]


def raw_image_url(url: str) -> str:
    """READMEs often link the web page that shows an image (…/blob/main/a.png); get the file itself."""
    url = re.sub(r"^https://github\.com/([^/]+/[^/]+)/blob/", r"https://raw.githubusercontent.com/\1/", url)
    return re.sub(r"^(https://codeberg\.org/[^/]+/[^/]+)/src/", r"\1/raw/", url)


def is_image(blob: bytes) -> bool:
    """PNG, JPEG, GIF or WebP by content. A server may answer an image address with an HTML page."""
    return blob.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF8")) or (blob[:4] == b"RIFF" and blob[8:12] == b"WEBP")


def readme_screenshots(app_id: str, source_code_url: str, limit: int = 3) -> str | None:
    """Copy the screenshots an author shows in their README into site/screenshots/readme/<id>/.
    Returns the screenshots folder name, or None if there are none (then an automatic one is made)."""
    for readme_url, base in readme_urls(source_code_url):
        try:
            text = http_get(readme_url, accept="text/plain").decode("utf-8", "replace")
        except Exception:
            continue
        srcs = [a or b for a, b in IMG_RE.findall(text)]
        srcs = [u for u in srcs if not SKIP_IMG.search(u)]
        out = ROOT / "site" / "screenshots" / "readme" / app_id
        n = 0
        for src in dict.fromkeys(srcs):
            url = src if src.startswith("https://") else base + src.removeprefix("./").lstrip("/")
            url = raw_image_url(url)
            ext = pathlib.PurePosixPath(url.split("?")[0]).suffix.lower()
            if ext not in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
                continue
            try:
                blob = http_get(url, accept="image/*")
            except Exception:
                continue
            if not 2_000 < len(blob) < 5_000_000 or not is_image(blob):
                continue
            n += 1
            out.mkdir(parents=True, exist_ok=True)
            (out / f"{n}{'.jpg' if ext == '.jpeg' else ext}").write_bytes(blob)
            if n >= limit:
                break
        return f"readme/{app_id}" if n else None
    return None


PINS = ROOT / "pins.json"
LICENSES = ROOT / "licenses"  # <app id>.txt: licence text of the pinned version, see licenses.py


def app_id_of(item: dict) -> str:
    """The app id of a catalog.json entry; its pin in pins.json has the same key."""
    if item.get("xdcget"):
        return item["xdcget"]
    return item["asset"].removesuffix(".xdc") if item.get("asset") else item["repo"].split("/")[1].lower()


def release_repo(pin: dict) -> tuple[str, str, str] | None:
    """(host, owner/repo, tag) the pinned file was released from."""
    for url in pin.get("urls", []):
        m = re.match(r"https://(github\.com|codeberg\.org)/([^/]+/[^/]+)/releases/download/([^/]+)/", url)
        if m:
            return m[1], m[2], urllib.parse.unquote(m[3])
    return None


def source_at_version(pin: dict) -> str | None:
    """Address of the source code of exactly the pinned version, if it was released from the app's own repository."""
    src = release_repo(pin)
    if src and (pin.get("source_code_url") or "").rstrip("/").lower() == f"https://{src[0]}/{src[1]}".lower():
        host, repo, tag = src
        return f"https://{host}/{repo}/{'tree' if host == 'github.com' else 'src/tag'}/{urllib.parse.quote(tag)}"
    return None


def pinned_file(app_id: str, pin: dict) -> bytes:
    """The exact .xdc recorded in pins.json, from the first place that still has it. A file with any other
    checksum is never used, so a re-uploaded or swapped release can't get into the store."""
    problems = []
    local = ROOT / "pinned" / f"{app_id}.xdc"  # for files with no lasting download address
    if local.exists():
        sources = [local]
    else:
        # last resort: the store's own copy from the previous deploy, for when an author deletes a release
        base = os.environ.get("STORE_BASE_URL", "").rstrip("/")
        sources = [*pin["urls"], *([f"{base}/apps/{app_id}.xdc"] if base.startswith("https://") else [])]
    sources.sort(key=lambda s: urllib.parse.urlsplit(str(s)).hostname in silent_hosts)  # stable: keeps the order otherwise
    for src in sources:
        try:
            data = src.read_bytes() if isinstance(src, pathlib.Path) else http_get(src, accept="application/octet-stream")
        except (OSError, http.client.HTTPException) as e:
            problems.append(f"{src}: {e}")
            if isinstance(e, TimeoutError) or isinstance(getattr(e, "reason", None), TimeoutError):
                silent_hosts.add(urllib.parse.urlsplit(str(src)).hostname)
                print(f"::warning::{src} timed out, so this server is tried last from now on", file=sys.stderr, flush=True)
            continue
        if hashlib.sha256(data).hexdigest() == pin["sha256"]:
            return data
        problems.append(f"{src}: not the pinned file (checksum differs)")
    raise ValueError("; ".join(problems))


def build_catalog_apps() -> list[dict]:
    """Every app in catalog.json, at the version pinned in pins.json. New releases wait until someone has
    looked at them and moved the pin with scripts/pin_apps.py."""
    catalog = json.loads((ROOT / "catalog.json").read_text())
    pins = json.loads(PINS.read_text())
    apps = []
    for item in catalog["apps"]:
        app_id = app_id_of(item)
        try:
            pin = pins.get(app_id)
            if not pin:
                raise ValueError(f"no pinned version, run: python3 scripts/pin_apps.py {app_id}")
            data = pinned_file(app_id, pin)
            meta = {
                **item,
                # texts written in catalog.json win over the ones recorded with the pin
                **{k: item.get(k) or pin.get(k) for k in ("name", "description", "license")},
                "source_code_url": pin.get("source_code_url"),
                "source_version_url": source_at_version(pin),
                "version": pin["version"],
                "released": (pin.get("released_at") or "")[:10] or None,
                "released_at": pin.get("released_at"),
            }
            if "screenshots" not in item and "xdcget" in item and item.get("readme_screenshots", True):
                folder = readme_screenshots(app_id, pin.get("source_code_url") or "")
                if folder:
                    meta["screenshots"] = folder
            apps.append(write_app(app_id, data, meta))
        except Exception as e:  # one broken app shouldn't take the store down
            print(f"::warning::skipped {app_id}: {e}", file=sys.stderr)
    return apps


# Delta Chat Desktop only has "tool" and "game" tabs; everything else shows under "home" only.
DESKTOP_CATEGORY = {"game": "game"}


def write_desktop_lock(apps: list[dict]) -> None:
    """Write site/xdcget-lock.json for Delta Chat Desktop's app picker.

    Desktop sorts this list by `date`, newest first, and ignores the file order,
    so editor's picks can't be pinned to the top without changing dates.
    Desktop also always loads icons from its default store, not from here.
    Desktop ignores `short_description`: it shows the first line of `description`
    as the subtitle and the rest as the description, so the tagline goes first.
    """
    base = os.environ.get("STORE_BASE_URL", "https://experintellia.github.io/potential-octo-parakeet/")
    if not base.endswith("/"):
        base += "/"
    lock = []
    for a in apps:
        first_sentence = a["description"].split(". ")[0].rstrip(".")
        tagline = a["subtitle"] or first_sentence
        lock.append({
            "app_id": a["id"],
            "tag_name": a["version"] or "",
            "url": base + a["xdc"],
            "date": a["released_at"] or "",
            # desktop lists each edition separately, so say what this one is
            "description": f"{tagline}\n" + (f"{a['before_you_start']} " if a.get("before_you_start") else "") + a["description"]
                           + (f" {a['edition']['label']}: {a['edition']['note']}" if a.get("edition") and a["edition"].get("note") else ""),
            "short_description": tagline,
            "source_code_url": a["source_code_url"],
            "name": a["name"],
            "category": DESKTOP_CATEGORY.get(a["category"], "tool"),
            "cache_relname": f"{a['id']}.xdc",
            "size": a["size"],
            "icon_relname": a["icon"],  # path next to xdcget-lock.json, for when desktop loads icons from here
        })
    (ROOT / "site" / "xdcget-lock.json").write_text(json.dumps(lock, indent=2) + "\n")


def load_developers(apps: list[dict]) -> dict:
    """Per-developer extras from catalog.json, only for developers who have apps here."""
    catalog = json.loads((ROOT / "catalog.json").read_text())
    authors = {a["author"] for a in apps}
    out = {}
    for name, info in catalog.get("developers", {}).items():
        if name not in authors:
            continue
        donate = (info.get("donate") or "").strip()
        if donate and not donate.startswith("https://"):
            print(f"warning: {name}: donate link must start with https://, ignored", file=sys.stderr)
            donate = ""
        if donate:
            out[name] = {"donate": donate}
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    if Image is None:
        print("::warning::Pillow is not installed, so lists will load the full-size icons", file=sys.stderr)
    apps = build_catalog_apps()
    if not apps:
        sys.exit("no apps could be fetched")
    badges = polished.load_badges({a["id"]: a["before_you_start"] for a in apps})
    for a in apps:
        a["polished"] = badges.get(a["id"])
    # editor's picks first, then newest release first
    apps = [a for a in apps if a["featured"]] + sorted(
        (a for a in apps if not a["featured"]), key=lambda a: a["released_at"] or "", reverse=True)
    (ROOT / "site" / "apps.json").write_text(json.dumps({"apps": apps, "developers": load_developers(apps)}, indent=2) + "\n")
    write_desktop_lock(apps)
    app_pages.write(apps, ROOT / "site")


if __name__ == "__main__":
    main()
