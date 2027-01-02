"""Where the store's app data is, and a check of it before the build uses it.

The data (catalog.json, pins.json, catalog/, pinned/, licenses/, polished/, screenshots/, reviews.json) can be
in its own repository, so that a pull request for an app can never change the store's code. This code looks for it in:

  1. the folder named by the environment variable STORE_DATA
  2. data/ in this repository (a checkout of the data repository, ignored by git)
  3. this repository itself

scripts/data.mjs does the same for the Node scripts. The data is reviewed less strictly than code, so it is
treated as untrusted here: no links to other files, no odd names, pictures only where pictures belong.
"""
import json
import os
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
FORMAT = 1  # of the data repository, in its store.json; raise it when older code can't read the data any more
PICTURES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
PARTS = ("store.json", "catalog.json", "pins.json", "reviews.json", "catalog", "pinned", "licenses", "polished", "screenshots")


def find(root: pathlib.Path = ROOT) -> pathlib.Path:
    if os.environ.get("STORE_DATA"):
        return pathlib.Path(os.environ["STORE_DATA"]).resolve()
    return root / "data" if (root / "data" / "store.json").is_file() else root


def is_image(blob: bytes) -> bool:
    """PNG, JPEG, GIF or WebP by content. A server may answer an image address with an HTML page."""
    return blob.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF8")) or (blob[:4] == b"RIFF" and blob[8:12] == b"WEBP")


def problems(data: pathlib.Path, root: pathlib.Path = ROOT) -> list[str]:
    """Why the build must not use this data at all. Mistakes in single apps are not in here (check_data.py has them)."""
    out = []
    marker = data / "store.json"
    links = [p for part in PARTS for p in ((data / part, *(data / part).rglob("*")) if not (data / part).is_symlink() else (data / part,)) if p.is_symlink()]
    if links:  # first, because everything below would follow them
        return [f"{p.relative_to(data)} is a symbolic link" for p in links]
    if marker.is_file():
        try:
            found = json.loads(marker.read_text(encoding="utf-8")).get("format")
        except (ValueError, AttributeError) as e:
            found = str(e)
        if found != FORMAT:
            out.append(f"store.json has format {found!r}, this code reads format {FORMAT}")
    elif data != root:
        out.append(f"{data} has no store.json, so it is not the store's data")
    try:
        apps = json.loads((data / "catalog.json").read_text(encoding="utf-8"))["apps"]
        for item in apps:
            names = [item[k] for k in ("id", "xdcget", "asset", "screenshots") if item.get(k)]
            names += item["repo"].split("/") if item.get("repo") else []
            out += [f"catalog.json: {n!r} is not a valid name" for n in names if not NAME.fullmatch(n)]
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        out.append(f"catalog.json can't be read: {e!r}")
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
