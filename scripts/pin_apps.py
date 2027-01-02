#!/usr/bin/env python3
"""Pin the apps in catalog.json to exact releases: writes version, checksum and download links to pins.json.

The store build only ships files that match pins.json, so a new release reaches the store only after someone
has looked at it and moved the pin.

  python3 scripts/pin_apps.py              pin apps in catalog.json that have no pin yet
  python3 scripts/pin_apps.py --check      list apps with a newer release, change nothing
  python3 scripts/pin_apps.py md-docs ...  move these apps to their newest release
  python3 scripts/pin_apps.py --licenses [md-docs ...]  read the licences of the pinned versions again

A pin also records the app's licence (scripts/licenses.py): the id in pins.json, the text in licenses/.
A changed licence is printed, because it can change what the store may do with the app. If the licence can't
be looked up, the pin doesn't move.

A new version can also be approved on the review page; it is then in catalog/<app id>.json with "listed": true and
counts instead of the one in pins.json. Naming the app here (also with --licenses) writes pins.json and removes that file.

The files are in the app data, see store_data.py for where that is.

Try the new version before committing the changed pin. Set GITHUB_TOKEN to avoid API rate limits.
"""
import hashlib
import json
import sys
import urllib.parse

import build_apps as build
import licenses
import store_data


def newest(item: dict) -> dict:
    """What the newest release of a catalog entry is: a pin without its checksum."""
    if "xdcget" in item:
        entry = build.official_apps().get(item["xdcget"])
        if not entry:
            raise ValueError("not in the official collection")
        # the collection's own copy helps when an author moves or deletes the release file
        copy = [urllib.parse.urljoin(build.OFFICIAL_FILES, entry["cache_relname"])] if entry.get("cache_relname") else []
        return {
            "version": entry.get("tag_name"),
            "released_at": entry.get("date"),
            "urls": [entry["url"], *copy],
            "name": entry.get("name"),
            "description": build.official_description(entry),
            "source_code_url": entry.get("source_code_url"),
        }
    api = f"https://api.github.com/repos/{item['repo']}"
    info = json.loads(build.http_get(api))
    for rel in json.loads(build.http_get(f"{api}/releases?per_page=20")):  # newest first; pre-releases count, drafts don't
        xdcs = [a for a in rel["assets"] if a["name"].endswith(".xdc") and item.get("asset") in (None, a["name"])]
        if rel.get("draft") or len(xdcs) != 1:
            continue
        # GitHub reports NOASSERTION when it can't tell which license a repo uses
        spdx = ((info.get("license") or {}).get("spdx_id") or "").replace("NOASSERTION", "")
        return {
            "version": rel["tag_name"],
            "released_at": rel["published_at"],
            "urls": [xdcs[0]["browser_download_url"]],
            "description": build.official_description_for_repo(info["html_url"]) or info.get("description") or "",
            "license": spdx or None,
            "source_code_url": info["html_url"],
        }
    raise ValueError("no release with a matching .xdc")


def download(urls: list[str]) -> bytes:
    for i, url in enumerate(urls):
        try:
            return build.http_get(url, accept="application/octet-stream")
        except OSError as e:
            if i == len(urls) - 1:
                raise
            print(f"  {url}: {e}, trying the next link", file=sys.stderr)
    raise ValueError("no download link")


def write_pins(pins: dict) -> None:
    build.PINS.write_text(json.dumps(dict(sorted(pins.items())), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def approved() -> dict:
    """The version of each app that the store ships, also those that were approved on the review page."""
    return store_data.load_pins(build.DATA) if build.PINS.exists() else {}


def moved(app_id: str) -> None:
    """Remove the version from the review page after pins.json got this app's pin."""
    if app_id.lower() in store_data.listed_files(build.DATA):
        (build.DATA / "catalog" / f"{app_id.lower()}.json").unlink()


def record_license(app_id: str, item: dict, pin: dict, data: bytes, old: dict) -> None:
    """Put the licence of the pinned version in the pin and in licenses/<app id>.txt.

    Raises licenses.NotChecked, and changes nothing, if the licence couldn't be looked up."""
    spdx, text = licenses.find(pin, data)
    file = build.LICENSES / f"{app_id}.txt"
    old_text = file.read_text(encoding="utf-8") if file.exists() else None
    pin.pop("license", None)  # the file of this version counts, not what GitHub says about the newest code
    if spdx:
        pin["license"] = spdx
    if text:
        file.parent.mkdir(exist_ok=True)
        file.write_text(text, encoding="utf-8")
    else:
        file.unlink(missing_ok=True)
    if old and text != old_text and (old_text or old.get("license") or item.get("license")):
        print(f"{app_id}: LICENCE CHANGED, compare licenses/{app_id}.txt: {old.get('license')} -> {pin.get('license')}")
        if item.get("license"):
            print(f"{app_id}: catalog.json says {item['license']}, which wins; check that it still fits")


def main(args: list[str]) -> int:
    items = {build.app_id_of(i): i for i in json.loads((build.DATA / "catalog.json").read_text())["apps"]}
    pins, current = json.loads(build.PINS.read_text()) if build.PINS.exists() else {}, approved()
    check = args == ["--check"]
    if args[:1] == ["--licenses"]:
        return read_licenses(items, pins, current, args[1:])
    unknown = [a for a in args if a not in items and not check]
    if unknown:
        print(f"not in catalog.json: {', '.join(unknown)}", file=sys.stderr)
        return 2
    failed = False
    for app_id in (items if check else args or [i for i in items if i not in pins]):
        old = current.get(app_id, {})
        try:
            pin = newest(items[app_id])
            if check:
                if (pin["version"], pin["released_at"]) != (old.get("version"), old.get("released_at")):
                    print(f"{app_id}: {old.get('version')} -> {pin['version']}  {pin['source_code_url']}")
                continue
            data = download(pin["urls"])
            pin["sha256"] = hashlib.sha256(data).hexdigest()
            record_license(app_id, items[app_id], pin, data, old)
        except Exception as e:
            print(f"{app_id}: {e}", file=sys.stderr)
            failed = True
            continue
        pins[app_id] = {k: v for k, v in pin.items() if v}
        (build.DATA / "pinned" / f"{app_id}.xdc").unlink(missing_ok=True)  # belonged to the old pin
        moved(app_id)
        print(f"{app_id}: {old.get('version')} -> {pin['version']}")
    if not check:
        write_pins({k: v for k, v in pins.items() if k in items})
        for file in build.LICENSES.glob("*.txt"):
            if file.stem not in items:
                file.unlink()
    return 1 if failed else 0


def read_licenses(items: dict, pins: dict, current: dict, args: list[str]) -> int:
    failed = False
    for app_id in args or pins:
        try:
            old = current[app_id]
            pin = dict(old)
            data = build.pinned_file(app_id, pin)
            record_license(app_id, items[app_id], pin, data, old)
            pins[app_id] = pin
            kept = build.DATA / "pinned" / f"{app_id}.xdc"
            if kept.exists() and kept.read_bytes() != data:
                kept.unlink()
            moved(app_id)
        except (KeyError, ValueError, OSError) as e:  # NotChecked too: what was recorded for this version stays
            print(f"{app_id}: {e!r}", file=sys.stderr)
            failed = True
    write_pins(pins)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
