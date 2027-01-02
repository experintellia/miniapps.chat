"""Where the store's app data is, and a check of it before the build uses it.

The data (catalog.json, pins.json, catalog/, pinned/, licenses/, polished/, screenshots/, reviews.json) is in its
own repository, so that a pull request for an app can never change the store's code. This code looks for it in the
folder named by the environment variable STORE_DATA, or else in data/ here: a checkout of the data repository,
ignored by git.

scripts/data.mjs does the same for the Node scripts. The data is reviewed less strictly than code, so it is
treated as untrusted here: no links to other files, no odd names, pictures only where pictures belong.
"""
import json
import os
import pathlib
import re
import shutil
import sys
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
FORMAT = 1  # of the data repository, in its store.json; raise it when older code can't read the data any more
PICTURES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
PARTS = ("store.json", "catalog.json", "pins.json", "reviews.json", "catalog", "pinned", "licenses", "polished", "screenshots", "icon.png")


def find(root: pathlib.Path = ROOT) -> pathlib.Path:
    return pathlib.Path(os.environ.get("STORE_DATA") or root / "data").resolve()


HOST = re.compile(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+")
RELEASE = re.compile(r"https://([^/]+)/([^/]+/[^/]+)/releases/download/([^/]+)/([^/?#]+)")


def forgejo_servers(data: pathlib.Path | None = None) -> list[str]:
    """The Forgejo (or Gitea) servers whose releases this store reads, besides GitHub: "forgejo_servers" in store.json.
    Only whoever runs the store extends it, so a submission can't point the scripts at any other server."""
    try:
        found = json.loads(((data or find()) / "store.json").read_text(encoding="utf-8")).get("forgejo_servers")
    except (OSError, ValueError, AttributeError):
        found = None
    return ["codeberg.org"] if found is None else found


def release_repo(pin: dict, data: pathlib.Path | None = None) -> tuple[str, str, str] | None:
    """(host, owner/repo, tag) the pinned file was released from, if that is GitHub or one of the store's servers."""
    hosts = ["github.com", *forgejo_servers(data)]
    for url in pin.get("urls", []):
        if (m := RELEASE.match(url)) and m[1] in hosts:
            return m[1], m[2], urllib.parse.unquote(m[3])
    return None


def is_listed(sub) -> bool:
    """Whether a catalog/<id>.json is a reviewed new version of an app in catalog.json ("listed": true), not an app
    of its own. It holds only the version; the store page stays in catalog.json. See docs/SUBMISSIONS.md."""
    return isinstance(sub, dict) and sub.get("listed") is True


def listed_pin(pin: dict, sub: dict, data: pathlib.Path | None = None) -> dict:
    """The pin of an app from catalog.json, moved to the version in its catalog/<id>.json. That version has to be a
    release of the repository the pinned file came from."""
    src = release_repo(pin, data)
    host, repo = str(sub.get("forge") or "github.com").lower(), str(sub.get("repo"))
    if not src or (src[0], src[1].lower()) != (host, repo.lower()):
        raise ValueError(f"{host}/{repo} is not where the version in pins.json was released")
    if not re.fullmatch(r"[0-9a-f]{64}", str(sub.get("sha256"))) or not sub.get("version") or not sub.get("asset"):
        raise ValueError("it needs a version, an asset and a sha256")
    tag, asset = (urllib.parse.quote(str(sub[k]), safe="") for k in ("version", "asset"))
    return {**pin, "version": sub["version"], "released_at": sub.get("released_at"), "sha256": sub["sha256"],
            "urls": [f"https://{host}/{src[1]}/releases/download/{tag}/{asset}"]}


def listed_files(data: pathlib.Path) -> dict[str, dict]:
    """The "listed" files in catalog/, by lowercase app id."""
    out = {}
    for f in sorted((data / "catalog").glob("*.json")):
        try:
            sub = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            continue  # the build and check_data.py report it
        if is_listed(sub):
            out[f.stem] = sub
    return out


def load_pins(data: pathlib.Path) -> dict[str, dict]:
    """The version of every app in catalog.json that the store ships: pins.json, and on top of it the newer
    versions that were approved on the review page."""
    pins = json.loads((data / "pins.json").read_text(encoding="utf-8"))
    listed = listed_files(data)
    for app_id, pin in pins.items():
        if sub := listed.get(app_id.lower()):
            try:
                new = listed_pin(pin, sub, data)
                # an update still has the old checksum until the review approves it: merged without that
                if new["sha256"] == pin["sha256"] and new["version"] != pin["version"]:
                    raise ValueError(f"{new['version']} has the checksum of {pin['version']}, so it was merged without an approval")
                pins[app_id] = new
            except ValueError as e:  # the version in pins.json stays
                print(f"::warning::catalog/{app_id.lower()}.json is not used: {e}", file=sys.stderr)
    return pins


def is_image(blob: bytes) -> bool:
    """PNG, JPEG, GIF or WebP by content. A server may answer an image address with an HTML page."""
    return blob.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF8")) or (blob[:4] == b"RIFF" and blob[8:12] == b"WEBP")


def icon_problem(file: pathlib.Path) -> str | None:
    """Why this can't be the store's icon (it is optional). Reads only the size at the start of the PNG."""
    if not file.exists():
        return None
    head = file.read_bytes()[:24] if file.is_file() else b""
    if len(head) < 24 or not head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "it has to be a PNG"
    width, height = int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
    if width != height or not 512 <= width <= 4096:
        return f"it has to be square, with 512 to 4096 pixels on each side, not {width} by {height}"
    return None


def problems(data: pathlib.Path) -> list[str]:
    """Why the build must not use this data at all. Mistakes in single apps are not in here (check_data.py has them)."""
    out = []
    links = [p for part in PARTS for p in ((data / part, *(data / part).rglob("*")) if not (data / part).is_symlink() else (data / part,)) if p.is_symlink()]
    if links:  # first, because everything below would follow them
        return [f"{p.relative_to(data)} is a symbolic link" for p in links]
    if not (data / "store.json").is_file():
        return [f"{data} has no store.json, so it is not the store's data. Clone the data repository there or name its folder in STORE_DATA (see README.md)"]
    try:
        store = json.loads((data / "store.json").read_text(encoding="utf-8"))
        found, servers = store.get("format"), store.get("forgejo_servers", [])
        if not isinstance(servers, list) or not all(isinstance(s, str) and HOST.fullmatch(s) and s != "github.com" for s in servers):
            out.append('store.json: "forgejo_servers" must be a list of host names such as "codeberg.org" (lowercase, without https://)')
    except (ValueError, AttributeError) as e:
        found = str(e)
    if found != FORMAT:
        out.append(f"store.json has format {found!r}, this code reads format {FORMAT}")
    try:
        apps = json.loads((data / "catalog.json").read_text(encoding="utf-8"))["apps"]
        for item in apps:
            names = [item[k] for k in ("id", "xdcget", "asset", "screenshots") if item.get(k)]
            names += item["repo"].split("/") if item.get("repo") else []
            out += [f"catalog.json: {n!r} is not a valid name" for n in names if not NAME.fullmatch(n)]
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        out.append(f"catalog.json can't be read: {e!r}")
    if icon := icon_problem(data / "icon.png"):
        out.append(f"icon.png: {icon}")
    for f in (data / "screenshots").rglob("*"):
        where = f.relative_to(data / "screenshots")
        if f.is_dir() and len(where.parts) == 1 and NAME.fullmatch(f.name):
            continue
        if len(where.parts) != 2 or f.suffix not in PICTURES or not NAME.fullmatch(f.name) or not f.is_file() or not is_image(f.read_bytes()):
            out.append(f"screenshots/{where}: only pictures as screenshots/<app id>/<name>.png, .jpg, .webp or .gif")
    return out


def copy_to_site(data: pathlib.Path, site: pathlib.Path) -> None:
    """The parts of the data that the store serves as they are: screenshots and review results."""
    if (data / "screenshots").is_dir():
        for folder in (data / "screenshots").iterdir():
            shutil.rmtree(site / "screenshots" / folder.name, ignore_errors=True)  # also drops removed pictures
            shutil.copytree(folder, site / "screenshots" / folder.name)
    if (data / "reviews.json").is_file():
        shutil.copyfile(data / "reviews.json", site / "reviews.json")
