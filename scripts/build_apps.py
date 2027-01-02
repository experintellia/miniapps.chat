#!/usr/bin/env python3
"""Build the store catalog: site/apps/*, site/apps.json and site/app/* (app_pages.py).

Apps come from catalog.json in the app data (store_data.py says where that is), each at the version and checksum recorded in pins.json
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
import concurrent.futures
import hashlib
import http.client
import io
import json
import os
import pathlib
import re
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # also when a test loads this file by path
import app_pages
import polished
import store_data
from store_data import is_image, release_repo

try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = store_data.find()  # the app data, a checkout of the data repository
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
TOTAL_S = 180  # and how long a whole download may take
MAX_BYTES = 60_000_000
silent_hosts: set[str] = set()  # servers that timed out in this run; the other addresses of an app go first


def http_get(url: str, accept: str = "application/json") -> bytes:
    if not url.startswith("https://"):  # addresses come from the app data; file: and the like would read this computer
        raise ValueError(f"not an https address: {url}")
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "xdc-store-build"})
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as res:
        data = bytearray()
        end = time.monotonic() + TOTAL_S
        while part := res.read1(65536):  # the timeout above is for each part only
            data += part
            if len(data) > MAX_BYTES:
                raise OSError(f"more than {MAX_BYTES} bytes")
            if time.monotonic() > end:
                raise TimeoutError("the download takes too long")
        return bytes(data)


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


def https_url(url) -> str | None:
    """The link if it is an https one, else None. Nothing else (javascript:, data:, http:) gets into apps.json."""
    if not isinstance(url, str) or re.search(r"[\s\x00-\x1f]", url):
        return None
    try:
        parts = urllib.parse.urlsplit(url)
        return url if parts.scheme == "https" and parts.hostname else None
    except ValueError:
        return None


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
    # What was reviewed (or curated in catalog.json) counts. The manifest inside the .xdc is the developer's
    # word, so for submissions it is never used: approving copies its link into the catalog file (pin in review.rs).
    source = https_url(meta.get("source_code_url"))
    if not source and not meta.get("submitted"):
        source = https_url(info["manifest"].get("source_code_url"))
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
        "source_code_url": source,
        "source_version_url": https_url(meta.get("source_version_url")),  # the code of exactly this version
        "featured": bool(meta.get("featured")),
        "version": meta.get("version"),
        "released": meta.get("released"),
        "released_at": meta.get("released_at"),
        "author": author_from_url(source or ""),
        # a submission's donation link belongs to this one app; links for a developer's page are in catalog.json
        "donate": https_url(meta.get("donate")) if meta.get("submitted") else None,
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
    """(readme url, base url for relative paths) candidates for repos on GitHub and the store's Forgejo servers."""
    m = re.match(r"https://([^/]+)/([^/]+)/([^/#?]+)", source_code_url or "")
    if not m or m[1] not in ("github.com", *store_data.forgejo_servers(DATA)):
        return []
    host, owner, repo = m.group(1), m.group(2), m.group(3).removesuffix(".git")
    names = ("README.md", "Readme.md", "readme.md")
    if host == "github.com":
        base = f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/"
        return [(base + n, base) for n in names]
    return [(f"https://{host}/{owner}/{repo}/raw/branch/{b}/{n}", f"https://{host}/{owner}/{repo}/raw/branch/{b}/")
            for b in ("main", "master") for n in names]


def raw_image_url(url: str) -> str:
    """READMEs often link the web page that shows an image (…/blob/main/a.png); get the file itself."""
    url = re.sub(r"^https://github\.com/([^/]+/[^/]+)/blob/", r"https://raw.githubusercontent.com/\1/", url)
    forgejo = "|".join(map(re.escape, store_data.forgejo_servers(DATA)))
    return re.sub(rf"^(https://(?:{forgejo})/[^/]+/[^/]+)/src/", r"\1/raw/", url) if forgejo else url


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


PINS = DATA / "pins.json"
LICENSES = DATA / "licenses"  # <app id>.txt: licence text of the pinned version, see licenses.py


def app_id_of(item: dict) -> str:
    """The app id of a catalog.json entry; its pin in pins.json has the same key."""
    if item.get("xdcget"):
        return item["xdcget"]
    return item["asset"].removesuffix(".xdc") if item.get("asset") else item["repo"].split("/")[1].lower()


def source_at_version(pin: dict) -> str | None:
    """Address of the source code of exactly the pinned version, if it was released from the app's own repository."""
    src = release_repo(pin, DATA)
    if src and (pin.get("source_code_url") or "").rstrip("/").lower() == f"https://{src[0]}/{src[1]}".lower():
        host, repo, tag = src
        return f"https://{host}/{repo}/{'tree' if host == 'github.com' else 'src/tag'}/{urllib.parse.quote(tag)}"
    return None


def pinned_file(app_id: str, pin: dict) -> bytes:
    """The exact .xdc recorded in pins.json, from the first place that still has it. A file with any other
    checksum is never used, so a re-uploaded or swapped release can't get into the store."""
    problems = []
    local = DATA / "pinned" / f"{app_id}.xdc"  # for files with no lasting download address
    # last resort: the store's own copy from the previous deploy, for when an author deletes a release
    base = os.environ.get("STORE_BASE_URL", "").rstrip("/")
    live = [f"{base}/apps/{app_id}.xdc"] if base.startswith("https://") else []
    # a file in pinned/ may still be the one before an approved update
    sources = [*([local] if local.exists() else []), *pin["urls"], *live]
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
            if src in live and any("checksum differs" in p for p in problems):
                print(f"::warning::{app_id}: {pin['version']} is not the approved file any more (or was merged without an approval), the store keeps its old copy", file=sys.stderr)
            return data
        problems.append(f"{src}: not the pinned file (checksum differs)")
    raise ValueError("; ".join(problems))


def submitted_apps() -> list[dict]:
    """Approved submissions: one file per app in catalog/<id>.json (format: site/submit/schema.js)."""
    items = []
    for f in sorted((DATA / "catalog").glob("*.json")):
        try:
            item = json.loads(f.read_text())
        except ValueError as e:
            print(f"  skip {f.name}: {e}", file=sys.stderr)
            continue
        if not isinstance(item, dict) or not store_data.NAME.fullmatch(f.stem):
            print(f"  skip {f.name}: not a submission", file=sys.stderr)
            continue
        if store_data.is_listed(item):  # a newer version of an app in catalog.json, see load_pins
            continue
        item.pop("screenshots", None)  # a folder name, only for the hand-picked apps; here it is always the app id
        item["id"] = f.stem
        item["submitted"] = True
        items.append(item)
    return items


def curated_id(item: dict) -> str:
    """The app id of a catalog.json entry, lowercase. scripts/review/check.mjs `curatedIds` follows the same rules."""
    if item.get("id") or item.get("xdcget"):
        return (item.get("id") or item["xdcget"]).lower()
    return (item["asset"].removesuffix(".xdc") if item.get("asset") else item.get("repo", "/").split("/")[1]).lower()


def without_collisions(curated: list[dict], submitted: list[dict]) -> list[dict]:
    """The submissions that don't use the id of an app in catalog.json. They would silently replace its file."""
    taken = {curated_id(i) for i in curated}
    for item in submitted:
        if item["id"] in taken:
            print(f"  skip catalog/{item['id']}.json: {item['id']} is an app in catalog.json", file=sys.stderr)
    return [i for i in submitted if i["id"] not in taken]


def check_pin(item: dict, data: bytes) -> None:
    """Reviewed submissions are pinned to the sha256 of the .xdc the reviewer saw. Anything else (a
    re-uploaded release, a changed file behind the same link) needs a new review, so it isn't shipped."""
    want = item.get("sha256")
    if want and hashlib.sha256(data).hexdigest() != want:
        raise ValueError(f"the .xdc changed since the review (sha256 is not {want[:12]}…)")


def build_url_app(item: dict) -> dict:
    """A submission with a direct https link to its .xdc (Codeberg, GitLab, own server, ...)."""
    data = http_get(item["xdc_url"], accept="application/octet-stream")
    check_pin(item, data)
    return write_app(item["id"], data, {**item, "version": item.get("version"), "released": None, "released_at": None})


def build_upload_app(item: dict) -> dict:
    """A submission whose .xdc was uploaded through the submit page and lives next to it in catalog/."""
    data = (DATA / "catalog" / f"{item['id']}.xdc").read_bytes()
    check_pin(item, data)
    return write_app(item["id"], data, {**item, "version": item.get("version"), "released": None, "released_at": None})


def build_repo_app(item: dict) -> dict:
    """A submission with releases on GitHub or a Forgejo/Gitea host ("forge"), at the release the review pinned."""
    repo = item["repo"]
    forge = (item.get("forge") or "github.com").lower()  # both answer in the same shape here
    api = f"https://api.github.com/repos/{repo}" if forge == "github.com" else f"https://{forge}/api/v1/repos/{repo}"
    repo_info = json.loads(http_get(api))
    tag = urllib.parse.quote(item["version"], safe="")
    release = json.loads(http_get(f"{api}/releases/tags/{tag}"))
    xdcs = [a for a in release["assets"] if a["name"].endswith(".xdc") and (not item.get("asset") or a["name"] == item["asset"])
            # a Forgejo release can also have links to files elsewhere; only its own count (releasesOf in check.mjs)
            and (forge == "github.com" or str(a.get("browser_download_url")).startswith(f"https://{forge}/"))]
    if len(xdcs) != 1:
        raise ValueError(f"release {item['version']} has {len(xdcs)} matching .xdc files, not one")
    data = http_get(xdcs[0]["url"] if forge == "github.com" else xdcs[0]["browser_download_url"], accept="application/octet-stream")
    check_pin(item, data)
    return write_app(item["id"], data, {
        **item,
        # GitHub's answer follows renames. Any other server is the submitter's choice and could name someone
        # else's repository after the review, which the store would show as the app's source and author.
        "source_code_url": repo_info["html_url"] if forge == "github.com" else f"https://{forge}/{repo}",
        "version": release["tag_name"],
        "released": (release.get("published_at") or "")[:10] or None,
        # claims compare accounts with this one (server/src/claims.rs), so it is the date the review saw, not today's answer
        "released_at": item.get("released_at"),
    })


def build_submitted_apps(curated: list[dict], submitted: list[dict] | None = None) -> list[dict]:
    """Approved submissions from catalog/<id>.json. The review pinned each one to the sha256 of the .xdc it saw
    (and for "repo" the release tag), so only that file is shipped; a submission without a pin isn't."""
    apps = []
    for item in without_collisions(curated, submitted_apps() if submitted is None else submitted):
        try:
            if not item.get("sha256") or ("repo" in item and not item.get("version")):
                raise ValueError("not pinned by a review yet")
            build = build_upload_app if item.get("upload") else build_url_app if "xdc_url" in item else build_repo_app
            apps.append(build(item))
        except Exception as e:  # one broken app shouldn't take the store down
            print(f"::warning::skipped catalog/{item['id']}.json: {e}", file=sys.stderr)
    return apps


def same_source(reviewed: dict, pin: dict | None) -> bool:
    """Whether a reviewed catalog/<id>.json points at the same app as the pinned official one: the same
    source repo (and forge), or for apps with a direct link one of the pinned download links."""
    if not pin:
        return False
    if reviewed.get("repo"):
        m = re.match(r"^https://([A-Za-z0-9.-]+)/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?(?:[#?].*)?$",
                     pin.get("source_code_url") or "")
        if not m:
            return False
        forge = (reviewed.get("forge") or "github.com").lower()
        return (m[1].lower(), m[2].lower()) == (forge, reviewed["repo"].lower())
    return bool(reviewed.get("xdc_url")) and reviewed["xdc_url"] in pin.get("urls", [])


# The tags people can pick when they submit an app: TOPICS and CATEGORIES in site/submit/schema.js
# (tests/test_build_apps.py compares them). catalog.json also has finer ones.
SUBMITTED_TAGS = {"finance", "education", "wellbeing", "reading", "social", "family", "travel", "game:puzzle", "game:arcade",
                  "game:board", "game:card", "game:word", "game:strategy", "game", "organisation", "calendar", "office",
                  "poll", "tool", "media", "retro", "dev"}


def replaces_pick(reviewed: dict, pin: dict | None, official: bool = True) -> bool:
    """A reviewed catalog/<id>.json replaces the hand-picked app with the same id only when it points at the same
    source as that app's pin and came through the xdcget import ("imported": "xdcget", only for apps from the
    official collection) or from the app's proven developer ("claimed": true, see provenance in
    scripts/review/check.mjs). Anything else with a curated id is a collision, and the curated app stays
    (without_collisions)."""
    trusted = (official and reviewed.get("imported") == "xdcget") or reviewed.get("claimed") is True
    return trusted and same_source(reviewed, pin)


def replace_picks(catalog_apps: list[dict], submitted: list[dict], pins: dict) -> list[dict]:
    """The catalog.json apps that stay. An app that went through the xdcget import, or whose developer took its
    page over, has its own reviewed catalog/<id>.json now; that replaces the hand-picked entry, which only
    hands on its editorial flags and tags, and its pictures while there are no newer ones."""
    by_id = {s["id"]: s for s in submitted}
    kept = []
    for item in catalog_apps:
        app_id = app_id_of(item)
        reviewed = by_id.get(app_id.lower())
        if reviewed is None or not replaces_pick(reviewed, pins.get(app_id), bool(item.get("xdcget"))):
            kept.append(item)
            continue
        for k in ("featured", "edition"):
            if k in item and k not in reviewed:
                reviewed[k] = item[k]
        ours = [t for t in item.get("tags") or [] if t not in SUBMITTED_TAGS]
        if reviewed.get("claimed") is True and ours:  # the developer couldn't pick these, so they aren't gone on purpose
            reviewed["tags"] = [*(t for t in reviewed.get("tags") or [] if t not in ours), *ours]
        if "screenshots" in item and not (DATA / "screenshots" / reviewed["id"]).is_dir():
            reviewed["screenshots"] = item["screenshots"]
    return kept


DOWNLOADS = 4  # apps downloaded at once; not more, because nearly all come from the same two servers


def download_app(item: dict, pin: dict | None) -> tuple[bytes, str | None]:
    """What an app in catalog.json needs from the network: its pinned file, and the folder with the screenshots
    from its README, if it takes them from there."""
    app_id = app_id_of(item)
    if not pin:
        raise ValueError(f"no pinned version, run: python3 scripts/pin_apps.py {app_id}")
    data = pinned_file(app_id, pin)
    folder = None
    if "screenshots" not in item and "xdcget" in item and item.get("readme_screenshots", True):
        folder = readme_screenshots(app_id, pin.get("source_code_url") or "")
    return data, folder


def build_catalog_apps() -> list[dict]:
    """Every app in catalog.json, at its pinned version (store_data.load_pins), and the approved submissions in catalog/.
    New releases wait until someone has looked at them and moved the pin (scripts/pin_apps.py, or a reviewed
    update pull request for submissions)."""
    catalog = json.loads((DATA / "catalog.json").read_text())
    pins = store_data.load_pins(DATA)
    submitted = submitted_apps()
    curated = replace_picks(catalog["apps"], submitted, pins)
    pool = concurrent.futures.ThreadPoolExecutor(DOWNLOADS)
    downloads = [pool.submit(download_app, item, pins.get(app_id_of(item))) for item in curated]
    apps = []
    for item, download in zip(curated, downloads):
        app_id = app_id_of(item)
        pin = pins.get(app_id)
        try:
            data, folder = download.result()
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
            if folder:
                meta["screenshots"] = folder
            apps.append(write_app(app_id, data, meta))
        except Exception as e:  # one broken app shouldn't take the store down
            print(f"::warning::skipped {app_id}: {e}", file=sys.stderr)
    return apps + build_submitted_apps(curated, submitted)


# Delta Chat Desktop only has "tool" and "game" tabs; everything else shows under "home" only.
DESKTOP_CATEGORY = {"game": "game"}


class _StayHere(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def redirect_of(url: str) -> str | None:
    """Where `url` sends people, asked with a HEAD request, which the service doesn't count."""
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "xdc-store-build"})
    try:
        with urllib.request.build_opener(_StayHere).open(req, timeout=TIMEOUT_S):
            return None
    except urllib.error.HTTPError as e:
        return e.headers.get("Location")


def desktop_urls(apps: list[dict], base: str) -> dict[str, str]:
    """The download address of each app in Delta Chat Desktop's list. With STORE_DOWNLOADS_URL it is the store's
    service, which counts the download and sends Desktop on to the file. Desktop has no second address to try,
    so if the service doesn't answer right now, the list gets the files' own addresses."""
    direct = {a["id"]: base + a["xdc"] for a in apps}
    service = os.environ.get("STORE_DOWNLOADS_URL", "").strip().rstrip("/")
    if not service or not apps:
        return direct
    counted = {i: f"{service}/api/downloads/{i}/file" for i in direct}
    first = apps[0]["id"]
    try:
        if not service.startswith("https://"):
            raise ValueError("STORE_DOWNLOADS_URL must start with https://")
        target = redirect_of(counted[first])
        if target != direct[first]:
            raise ValueError(f"{counted[first]} leads to {target}, not to {direct[first]}")
    except Exception as e:  # never worth a broken store
        print(f"::warning::downloads from Delta Chat Desktop's app list are not counted: {e}", file=sys.stderr)
        return direct
    return counted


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
    urls = desktop_urls(apps, base)
    lock = []
    for a in apps:
        first_sentence = a["description"].split(". ")[0].rstrip(".")
        tagline = a["subtitle"] or first_sentence
        lock.append({
            "app_id": a["id"],
            "tag_name": a["version"] or "",
            "url": urls[a["id"]],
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
    catalog = json.loads((DATA / "catalog.json").read_text())
    authors = {a["author"] for a in apps}
    out = {}
    for name, info in catalog.get("developers", {}).items():
        if name not in authors:
            continue
        donate = (info.get("donate") or "").strip()
        if donate and not https_url(donate):
            print(f"warning: {name}: donate link must start with https://, ignored", file=sys.stderr)
            donate = ""
        if donate:
            out[name] = {"donate": donate}
    # not from submissions: who sent one isn't proven to be that developer, so their link stays on their app
    return out


def main() -> None:
    wrong = store_data.problems(DATA)
    if wrong:
        sys.exit("The app data can't be used:\n" + "\n".join(wrong))
    store_data.copy_to_site(DATA, ROOT / "site")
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
    (ROOT / "site" / "apps.json").write_text(json.dumps({
        "apps": apps, "developers": load_developers(apps),
        "forgejo_servers": store_data.forgejo_servers(DATA),  # for the service's developer pages
    }, indent=2) + "\n")
    write_desktop_lock(apps)
    app_pages.write(apps, ROOT / "site")


if __name__ == "__main__":
    main()
