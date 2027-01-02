#!/usr/bin/env python3
"""Check the store's app data: does everything in it fit together? No network.

  python3 scripts/check_data.py          the data store_data.py finds
  STORE_DATA=../my-data python3 scripts/check_data.py

The data repository runs this for every pull request. It finds apps without a pin, files left behind by a
removed app, licences that don't match their text, and broken badge records or review results.
"""
import hashlib
import json
import re
import sys

import app_reviews
import build_apps as build
import licenses
import polished
import store_data


def problems() -> list[str]:
    data = build.DATA
    out = store_data.problems(data)
    if out:
        return out
    listed = {build.app_id_of(i) for i in json.loads((data / "catalog.json").read_text(encoding="utf-8"))["apps"]}
    pins = json.loads((data / "pins.json").read_text(encoding="utf-8"))
    out += [f"{a}: no pinned version, run: python3 scripts/pin_apps.py {a}" for a in sorted(listed - set(pins))]
    out += [f"{a}: in pins.json, but not in catalog.json" for a in sorted(set(pins) - listed)]
    texts = {f.stem: f.read_text(encoding="utf-8") for f in (data / "licenses").glob("*.txt")}
    out += [f"licenses/{a}.txt: not an app in pins.json" for a in sorted(set(texts) - set(pins))]
    for app, pin in pins.items():
        if not re.fullmatch(r"[0-9a-f]{64}", str(pin.get("sha256"))):
            out.append(f"{app}: its pin has no sha256")
        if not pin.get("version") or not pin.get("urls") or not all(u.startswith("https://") for u in pin["urls"]):
            out.append(f"{app}: its pin needs a version and https download links")
        if pin.get("license") and licenses.identify(texts.get(app, "")) != pin["license"]:
            out.append(f"{app}: pins.json says {pin['license']}, but licenses/{app}.txt is something else")
    for f in (data / "pinned").glob("*.xdc"):
        if f.stem not in pins or hashlib.sha256(f.read_bytes()).hexdigest() != pins[f.stem].get("sha256"):
            out.append(f"pinned/{f.name}: not the file pins.json names")
    by_lower = {a.lower(): a for a in listed}
    for stem, sub in store_data.listed_files(data).items():
        app = by_lower.get(stem)
        if not app:
            out.append(f"catalog/{stem}.json: a new version (\"listed\") of an app that isn't in catalog.json")
        elif app in pins:
            try:
                store_data.listed_pin(pins[app], sub, data)
            except ValueError as e:
                out.append(f"catalog/{stem}.json: {e}")
    hosts = ["github.com", *store_data.forgejo_servers(data)]
    for f in (data / "catalog").glob("*.json"):
        try:
            sub = json.loads(f.read_text(encoding="utf-8"))
            if not isinstance(sub, dict):
                out.append(f"catalog/{f.name}: not an object")
            elif sub.get("repo") and str(sub.get("forge") or "github.com").lower() not in hosts:
                out.append(f'catalog/{f.name}: {sub["forge"]} is not in "forgejo_servers" in store.json, so the app gets no updates')
        except ValueError as e:
            out.append(f"catalog/{f.name}: {e}")
    criteria = polished.load_criteria()
    for f in sorted(polished.RECORDS.glob("*.json")):
        out += [f"polished/{f.name}: {p}" for p in polished.problems(json.loads(f.read_text(encoding="utf-8")), criteria)]
    if app_reviews.REVIEWS.exists():
        reviews = app_reviews.load()
        out += app_reviews.problems(reviews)
        if not app_reviews.DOC.exists() or app_reviews.DOC.read_text(encoding="utf-8") != app_reviews.markdown(reviews):
            out.append("APP-REVIEWS.md is out of date, run: python3 scripts/app_reviews.py docs")
    return out


if __name__ == "__main__":
    found = problems()
    if found:
        sys.exit("\n".join(found))
    print(f"{build.DATA}: everything fits together")
