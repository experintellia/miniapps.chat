#!/usr/bin/env python3
"""Pin the apps in catalog.json to exact releases: writes version, checksum and download links to pins.json.

The store build only ships files that match pins.json, so a new release reaches the store only after someone
has looked at it and moved the pin.

  python3 scripts/pin_apps.py              pin apps in catalog.json that have no pin yet
  python3 scripts/pin_apps.py --check      list apps with a newer release, change nothing
  python3 scripts/pin_apps.py md-docs ...  move these apps to their newest release

Try the new version before committing the changed pin. Set GITHUB_TOKEN to avoid API rate limits.
"""
import hashlib
import json
import sys
import urllib.parse

import build_apps as build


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


def main(args: list[str]) -> int:
    items = {build.app_id_of(i): i for i in json.loads((build.ROOT / "catalog.json").read_text())["apps"]}
    pins = json.loads(build.PINS.read_text()) if build.PINS.exists() else {}
    check = args == ["--check"]
    unknown = [a for a in args if a not in items and not check]
    if unknown:
        print(f"not in catalog.json: {', '.join(unknown)}", file=sys.stderr)
        return 2
    failed = False
    for app_id in (items if check else args or [i for i in items if i not in pins]):
        old = pins.get(app_id, {})
        try:
            pin = newest(items[app_id])
            if check:
                if (pin["version"], pin["released_at"]) != (old.get("version"), old.get("released_at")):
                    print(f"{app_id}: {old.get('version')} -> {pin['version']}  {pin['source_code_url']}")
                continue
            pin["sha256"] = hashlib.sha256(download(pin["urls"])).hexdigest()
        except Exception as e:
            print(f"{app_id}: {e}", file=sys.stderr)
            failed = True
            continue
        pins[app_id] = {k: v for k, v in pin.items() if v}
        (build.ROOT / "pinned" / f"{app_id}.xdc").unlink(missing_ok=True)  # belonged to the old pin
        print(f"{app_id}: {old.get('version')} -> {pin['version']}")
    if not check:
        write_pins({k: v for k, v in pins.items() if k in items})
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
