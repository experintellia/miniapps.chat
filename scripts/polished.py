#!/usr/bin/env python3
"""The Polished badge: which apps have it, and the public checklist in docs/POLISHED.md.

The criteria are in site/polished.json. Each reviewed app has a record polished/<app id>.json in the app data, started
by scripts/check-polished.mjs and finished by the reviewer. An app gets the badge when every criterion
that applies to it is met; bonus points never count. The record stays valid when the app updates.

  python3 scripts/polished.py docs     write docs/POLISHED.md
  python3 scripts/polished.py check    check that it is up to date and that all records are valid
"""
import json
import pathlib
import re
import sys

import store_data

ROOT = pathlib.Path(__file__).resolve().parent.parent
CRITERIA = ROOT / "site" / "polished.json"
RECORDS = store_data.find() / "polished"
DOC = ROOT / "docs" / "POLISHED.md"

# what a record can say about a criterion
AUTO, REVIEWER, SKIP = "auto", "reviewer", "skip"  # passed the automatic check, confirmed by a person, doesn't apply
NOT_MET, TODO = "no", None


def load_criteria() -> dict:
    return json.loads(CRITERIA.read_text())


def problems(record: dict, criteria: dict) -> list[str]:
    """What is wrong with a record: typos and answers that make no sense. Unmet criteria are not a problem."""
    checks = record.get("checks")
    if not isinstance(checks, dict):
        return ["has no checks"]
    out = [] if re.fullmatch(r"\d{4}-\d\d-\d\d", str(record.get("reviewed"))) else ["reviewed must be a date like 2026-12-31"]
    items = {i["id"]: (i, s) for s in criteria["sections"] for i in s["items"]}
    for key, value in checks.items():
        if key not in items:
            out.append(f"unknown criterion {key}")
            continue
        item, section = items[key]
        if value not in (AUTO, REVIEWER, SKIP, NOT_MET, TODO):
            out.append(f"{key}: unknown answer {value!r}")
        elif value == AUTO and section["by"] != "auto":
            out.append(f"{key}: needs a reviewer, there is no automatic check")
        elif value == SKIP and not item.get("may_skip") and not section.get("bonus"):
            out.append(f"{key}: applies to every app and can't be skipped")
    return out


def missing(record: dict, criteria: dict) -> list[str]:
    """The required criteria that are not met yet."""
    return [i["id"] for s in criteria["sections"] if not s.get("bonus") for i in s["items"]
            if record["checks"].get(i["id"]) not in (AUTO, REVIEWER, SKIP)]


def load_badges(notes: dict | None = None) -> dict:
    """App id -> what the store shows about its badge, for the apps that have earned it.
    notes: app id -> its "Before you start" note. A note the reviewer hasn't seen holds the badge back."""
    criteria = load_criteria()
    badges = {}
    for f in sorted(RECORDS.glob("*.json")):
        try:
            record = json.loads(f.read_text())
            wrong = problems(record, criteria)
        except (ValueError, AttributeError) as e:
            wrong = [str(e)]
        if wrong:  # one broken record shouldn't take the store down
            print(f"  polished/{f.name}: ignored, {'; '.join(wrong)}", file=sys.stderr)
            continue
        todo = missing(record, criteria)
        note = (notes or {}).get(f.stem)
        if note and note != record.get("note") and "right-away" not in todo:
            todo.append("right-away (its \"Before you start\" note is new or changed)")
        if todo:
            print(f"  polished/{f.name}: no badge yet, open: {', '.join(todo)}")
            continue
        badges[f.stem] = {
            "version": record.get("version"),
            "reviewed": record["reviewed"],
            "checks": {k: v for k, v in record["checks"].items() if v in (AUTO, REVIEWER, SKIP)},
        }
    return badges


def markdown(criteria: dict) -> str:
    out = [
        "<!-- Generated from site/polished.json by `python3 scripts/polished.py docs`. Edit that file, not this one. -->",
        "# The Polished badge",
        "",
        "Polished marks apps that look good **and** integrate cleanly with webxdc. An app gets it when it meets",
        "every criterion below that applies to it. Bonus points are never required. Apps without the badge are",
        "simply normal apps, and updates keep the badge by default.",
        "",
        "Want to know what is missing for your app? See [how the apps did](https://github.com/experintellia/miniapps.chat-data/blob/main/APP-REVIEWS.md).",
    ]
    for s in criteria["sections"]:
        how = "nice to have, not expected" if s.get("bonus") else (
            "checked automatically where possible, otherwise by a reviewer" if s["by"] == "auto" else "checked by a reviewer")
        out += ["", f"## {s['title']}: {how}", ""]
        out += [f"- **{i['title']}**: {i['text']}" + (" *(if it applies)*" if i.get("may_skip") else "")
                + (f" [{i['link'][0]}]({i['link'][1]})" if i.get("link") else "") for i in s["items"]]
        if s.get("examples"):
            out += ["", "What to expect depends on the app. Some examples:", "", "| Kind of app | Expected in the chat |", "| --- | --- |"]
            out += [f"| {kind} | {expected} |" for kind, expected in s["examples"]]
    out += [
        "",
        "## Reviewing an app",
        "",
        "For a submission or an update, fill in the checklist in the [review page](SUBMISSIONS.md#polished-badge). For an app",
        "that is already in the store:",
        "",
        "```sh",
        "node scripts/check-polished.mjs my-app.xdc --write   # or an app id, after scripts/build_apps.py",
        "```",
        "",
        "This runs the automatic checks and starts the record `polished/<app id>.json` (the file name without `.xdc`,",
        "so name the file like the app's id in the store). Then use the app with two members, fill in the rest and commit",
        "the file in the data repository. The build reads it and awards the badge once nothing is open. The answers:",
        "",
        "| Answer | Meaning |",
        "| --- | --- |",
        '| `"auto"` | passed the automatic check |',
        '| `"reviewer"` | a reviewer confirmed it, also when the automatic check was wrong or unsure |',
        '| `"skip"` | doesn\'t apply to this app (only where it says "if it applies") |',
        '| `"no"` | not met; tell the developer what to fix |',
        "| `null` | not checked yet |",
        "",
        "`note` is the app's \"Before you start\" note at the time of the review. When someone adds or changes the note,",
        "the badge pauses until the command has run again and a reviewer has answered \"Works right away\".",
        "",
        "An update doesn't need a new record. Running the command again for a new version starts the review over.",
        "To take a badge away, delete the file or set a criterion to `\"no\"`.",
        "",
        "How to test an app and how to tell the developer what is missing: [REVIEWING.md](REVIEWING.md).",
    ]
    return "\n".join(out) + "\n"


def main() -> None:
    criteria = load_criteria()
    command = sys.argv[1] if len(sys.argv) == 2 else ""
    if command == "docs":
        DOC.write_text(markdown(criteria))
    elif command == "check":
        errors = [] if DOC.exists() and DOC.read_text() == markdown(criteria) else [
            "docs/POLISHED.md is out of date, run: python3 scripts/polished.py docs"]
        for f in sorted(RECORDS.glob("*.json")):
            errors += [f"polished/{f.name}: {p}" for p in problems(json.loads(f.read_text()), criteria)]
        if errors:
            sys.exit("\n".join(errors))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
