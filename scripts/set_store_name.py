#!/usr/bin/env python3
"""Put this store's own name into the page and the web app manifest.

The name comes from STORE_NAME at deploy time (a GitHub Actions repository variable), never from
the repository, so a fork doesn't show up under someone else's name. Without it the store keeps
the neutral working title "xdc store".

It rewrites site/index.html and site/manifest.webmanifest in place, because the browser reads
the page title and the installed app's name before any script runs. Usage:

  STORE_NAME="my store" python3 scripts/set_store_name.py [site folder]
"""
import html
import json
import os
import pathlib
import sys

DEFAULT = "xdc store"
# every place in index.html that shows the name
PLACES = ["<title>{}</title>", '<meta name="apple-mobile-web-app-title" content="{}">',
          '<span class="store-name">{}</span>']

name = " ".join(os.environ.get("STORE_NAME", "").split())
if not name:
    print(f"STORE_NAME is not set, the store stays {DEFAULT!r}")
    sys.exit()

site = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / "site"

page = site / "index.html"
text = page.read_text(encoding="utf-8")
for place in PLACES:
    if place.format(DEFAULT) not in text:
        sys.exit(f"{page.name}: {place.format(DEFAULT)} not found")
    text = text.replace(place.format(DEFAULT), place.format(html.escape(name)))
page.write_text(text, encoding="utf-8")

manifest = site / "manifest.webmanifest"
data = json.loads(manifest.read_text(encoding="utf-8"))
data["name"] = data["short_name"] = name
manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"store name: {name}")
