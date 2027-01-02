#!/usr/bin/env python3
"""Put this store's own name and address into the page and the web app manifest.

The name comes from STORE_NAME at deploy time (a GitHub Actions repository variable), never from
the repository, so a fork doesn't show up under someone else's name. Without it the store keeps
the neutral working title "xdc store".

The links to the app data (review results, "look again" requests, submissions) go to the repository in
DATA_REPO (owner/name), the one the store is built from. If it is on a Forgejo server instead of GitHub,
DATA_SERVER_URL has that server's address.

The submit page also gets the Forgejo servers the store reads releases from, "forgejo_servers" in the data's store.json.

The link preview tags also need full addresses, so with STORE_BASE_URL (the public URL of site/) it
fills those in, with the picture that app_pages.py made if there is one.

It rewrites site/index.html, site/submit/index.html and site/manifest.webmanifest in place, because the browser reads
the page title and the installed app's name before any script runs. Usage:

  STORE_NAME="my store" python3 scripts/set_store_name.py [site folder]
"""
import html
import json
import os
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import store_data

DEFAULT = "xdc store"
DEFAULT_DATA_REPO = "experintellia/miniapps.chat-data"
# every place in index.html that shows the name
PLACES = ["<title>{}</title>", '<meta property="og:title" content="{}">', '<meta name="apple-mobile-web-app-title" content="{}">',
          '<span class="store-name">{}</span>']
SUBMIT_TITLE = "<title>Submit an app · {}</title>"

name = " ".join(os.environ.get("STORE_NAME", "").split())
site = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / "site"

data_repo = os.environ.get("DATA_REPO", "").strip()
if data_repo:
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+", data_repo):
        sys.exit(f"DATA_REPO must be owner/name, not {data_repo!r}")
    server = os.environ.get("DATA_SERVER_URL", "").strip().rstrip("/")
    if server == "https://github.com":
        server = ""
    if server and not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._-]+)*", server):
        sys.exit(f"DATA_SERVER_URL must be an address like https://forge.example, not {server!r}")
    for file in (site / "index.html", site / "submit" / "index.html"):
        old = file.read_text(encoding="utf-8")
        if DEFAULT_DATA_REPO not in old:
            sys.exit(f"{file}: no link to {DEFAULT_DATA_REPO} found")
        if server:  # full addresses, and Forgejo's for showing a file
            page = f"{server}/{data_repo}"
            old = old.replace(f"https://github.com/{DEFAULT_DATA_REPO}/blob/", f"{page}/src/branch/")
            old = old.replace(f"https://github.com/{DEFAULT_DATA_REPO}", page).replace(DEFAULT_DATA_REPO, page)
        else:
            old = old.replace(DEFAULT_DATA_REPO, data_repo)
        file.write_text(old, encoding="utf-8")
    print(f"app data: {server and server + '/'}{data_repo}")

servers = '<meta name="xdcstore-forgejo-servers" content="{}">'
submit = site / "submit" / "index.html"
if submit.exists():  # it is left out while submissions are closed
    old, hosts = submit.read_text(encoding="utf-8"), store_data.forgejo_servers()
    if servers.format("codeberg.org") not in old:
        sys.exit(f"{submit}: no {servers.format('codeberg.org')} found")
    submit.write_text(old.replace(servers.format("codeberg.org"), servers.format(html.escape(" ".join(hosts)))), encoding="utf-8")
    print(f"Forgejo servers: {', '.join(hosts) or 'none'}")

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
    shared = site / "list" / "index.html"  # the page behind the link of an app list
    old, text_of_list = image.format("../icons/icon-512.png"), shared.read_text(encoding="utf-8")
    if old not in text_of_list:
        sys.exit(f"{shared}: {old} not found")
    shared.write_text(text_of_list.replace(old, image.format(base + "icons/icon-512.png")), encoding="utf-8")

if not name:
    print(f"STORE_NAME is not set, the store stays {DEFAULT!r}")
    sys.exit()

for place in PLACES:
    if place.format(DEFAULT) not in text:
        sys.exit(f"{page.name}: {place.format(DEFAULT)} not found")
    text = text.replace(place.format(DEFAULT), place.format(html.escape(name)))
page.write_text(text, encoding="utf-8")

submit = site / "submit" / "index.html"
text = submit.read_text(encoding="utf-8")
if SUBMIT_TITLE.format(DEFAULT) not in text:
    sys.exit(f"{submit}: {SUBMIT_TITLE.format(DEFAULT)} not found")
submit.write_text(text.replace(SUBMIT_TITLE.format(DEFAULT), SUBMIT_TITLE.format(html.escape(name))), encoding="utf-8")

manifest = site / "manifest.webmanifest"
data = json.loads(manifest.read_text(encoding="utf-8"))
data["name"] = data["short_name"] = name
manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"store name: {name}")
