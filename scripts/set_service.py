#!/usr/bin/env python3
"""Put the store's service address (server/) into the pages at deploy time, from STORE_SERVICE_URL.

It fills <meta name="xdcstore-service"> in site/index.html and site/list/index.html, and in site/submit/index.html
while that page is deployed. The address must be https:// with a host and nothing after it. STORE_SERVICE_HOST must be set too,
because the privacy policy's part about accounts names the company that hosts the service.
The beta meta is left as it is: with xdcstore-beta "on", only ?beta=1 browsers show the way to submit an app.
"""
import os
import pathlib
import re
import sys

url = os.environ.get("STORE_SERVICE_URL", "").strip().rstrip("/")
if not url:
    sys.exit("STORE_SERVICE_URL is empty")
if not re.fullmatch(r"https://[a-z0-9.-]+(:[0-9]{1,5})?", url, re.I):
    sys.exit("STORE_SERVICE_URL must look like https://api.example.org (https, a host, no path)")
if not os.environ.get("STORE_SERVICE_HOST", "").strip():
    sys.exit("STORE_SERVICE_URL also needs STORE_SERVICE_HOST: the privacy policy has to name the company that hosts the service")

site = pathlib.Path(os.environ.get("STORE_SITE_DIR") or pathlib.Path(__file__).resolve().parent.parent / "site")
EMPTY = '<meta name="xdcstore-service" content="">'
for page in [site / "index.html", site / "list" / "index.html", site / "submit" / "index.html"]:
    if not page.exists():
        continue
    text = page.read_text(encoding="utf-8")
    if text.count(EMPTY) != 1:
        sys.exit(f"{page.relative_to(site)}: expected one empty xdcstore-service meta tag")
    page.write_text(text.replace(EMPTY, f'<meta name="xdcstore-service" content="{url}">'), encoding="utf-8")
    print(f"{page.relative_to(site)}: xdcstore-service = {url}")
