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
          ("phone", "STORE_OPERATOR_PHONE"), ("repository", "GITHUB_REPOSITORY")]

out = {}
for key, env in FIELDS:
    value = os.environ.get(env, "").replace("\\n", "\n").strip()
    if value:
        out[key] = value

if "imprint_url" in out and not out["imprint_url"].startswith("https://"):
    sys.exit("STORE_IMPRINT_URL must start with https://")

path = pathlib.Path(__file__).resolve().parent.parent / "site" / "operator.json"
path.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"wrote {path.name}: {', '.join(sorted(out)) or 'nothing set'}")
