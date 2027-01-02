#!/usr/bin/env python3
"""Write site/operator.json: who runs this copy of the store, for the imprint (and privacy policy).

The details come from the environment at deploy time (GitHub Actions repository variables),
never from the repository, so a fork shows no one's name until its owner sets their own:

  STORE_IMPRINT_URL       link to an existing imprint (Impressum) elsewhere, e.g. on your own
                          website; it should say that it also covers this store. https only.
  STORE_OPERATOR_NAME     person or organisation responsible for the store
  STORE_OPERATOR_ADDRESS  full postal address; use "\\n" or real line breaks between lines
  STORE_OPERATOR_EMAIL    contact email
  STORE_OPERATOR_PHONE    optional second quick way to reach you (phone number)
  STORE_REPORT_EMAIL      address for problem reports of all kinds; without it they go to
                          STORE_DMCA_EMAIL, or else to STORE_OPERATOR_EMAIL
  STORE_CONTACT_LANGUAGES languages people can write in, e.g. "English or German"
  STORE_DMCA_URL          link to a copyright / DMCA policy elsewhere (https only)
  STORE_DMCA_EMAIL        address for copyright (DMCA) notices, used if STORE_REPORT_EMAIL is empty
  STORE_DOWNLOADS_URL     address of the store's service (server/), https only. With it, the store tells the
                          service when someone taps "Get", and the privacy policy says so
  STORE_SERVICE_HOST      company that hosts that service, with its country, for the privacy policy;
                          required with STORE_DOWNLOADS_URL
  STORE_AI_PROVIDER       company that runs the AI model for reviews, with its country, likewise
  GITHUB_REPOSITORY       set by GitHub Actions: owner/name of the repository

Empty values are left out. With STORE_IMPRINT_URL the store links there; otherwise it shows the
operator fields on its own imprint page; with neither it shows no imprint link at all.
"""
import json
import os
import pathlib
import sys

FIELDS = [("imprint_url", "STORE_IMPRINT_URL"), ("name", "STORE_OPERATOR_NAME"),
          ("address", "STORE_OPERATOR_ADDRESS"), ("email", "STORE_OPERATOR_EMAIL"),
          ("phone", "STORE_OPERATOR_PHONE"), ("dmca_url", "STORE_DMCA_URL"),
          ("dmca_email", "STORE_DMCA_EMAIL"), ("report_email", "STORE_REPORT_EMAIL"),
          ("languages", "STORE_CONTACT_LANGUAGES"),
          ("downloads_url", "STORE_DOWNLOADS_URL"), ("service_host", "STORE_SERVICE_HOST"),
          ("ai_provider", "STORE_AI_PROVIDER"),
          ("repository", "GITHUB_REPOSITORY")]

out = {}
for key, env in FIELDS:
    value = os.environ.get(env, "").replace("\\n", "\n").strip()
    if value:
        out[key] = value

for key, env in [("imprint_url", "STORE_IMPRINT_URL"), ("dmca_url", "STORE_DMCA_URL"), ("downloads_url", "STORE_DOWNLOADS_URL")]:
    if key in out and not out[key].startswith("https://"):
        sys.exit(f"{env} must start with https://")

if "downloads_url" in out and "service_host" not in out:
    sys.exit("STORE_DOWNLOADS_URL also needs STORE_SERVICE_HOST: the privacy policy has to name the company that hosts the service")

path = pathlib.Path(__file__).resolve().parent.parent / "site" / "operator.json"
path.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"wrote {path.name}: {', '.join(sorted(out)) or 'nothing set'}")
