#!/usr/bin/env python3
"""Put this store's own name and address into the page and the web app manifest.

The name comes from STORE_NAME at deploy time (a GitHub Actions repository variable), never from
the repository, so a fork doesn't show up under someone else's name. Without it the store keeps
the neutral working title "xdc store".

The link preview tags also need full addresses, so with STORE_BASE_URL (the public URL of site/) it
fills those in, with the picture that app_pages.py made if there is one.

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
PLACES = ["<title>{}</title>", '<meta property="og:title" content="{}">', '<meta name="apple-mobile-web-app-title" content="{}">',
          '<span class="store-name">{}</span>']

name = " ".join(os.environ.get("STORE_NAME", "").split())
site = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / "site"

page = site / "index.html"
text = page.read_text(encoding="utf-8")

base = os.environ.get("STORE_BASE_URL", "").strip()
if base:
    base = html.escape(base.rstrip("/") + "/")
    image, card = '<meta property="og:image" content="{}">', '<meta name="twitter:card" content="{}">'
    old = image.format("icons/icon-512.png")
    if old not in text or card.format("summary") not in text:
        sys.exit(f"{page.name}: link preview tags not found")
    wide = (site / "app" / "store.jpg").exists()
    new = image.format(base + ("app/store.jpg" if wide else "icons/icon-512.png"))
    text = text.replace(old, f'{new}\n  <meta property="og:url" content="{base}">')
    if wide:
        text = text.replace(card.format("summary"), card.format("summary_large_image"))
    page.write_text(text, encoding="utf-8")
    print(f"link preview: {new}")

if not name:
    print(f"STORE_NAME is not set, the store stays {DEFAULT!r}")
    sys.exit()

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
