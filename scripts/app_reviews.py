#!/usr/bin/env python3
"""How each app did in the Polished review: writes the public list docs/APP-REVIEWS.md.

The results are in site/reviews.json. The store shows them on the app pages too, for people who switch
that on at the end of the Polished page. Don't put security problems or anything about a person in there,
the file is public.

  python3 scripts/app_reviews.py docs     write docs/APP-REVIEWS.md
  python3 scripts/app_reviews.py check    check that it is up to date and that the results are valid
"""
import json
import pathlib
import re
import sys
import urllib.parse

import polished

ROOT = pathlib.Path(__file__).resolve().parent.parent
REVIEWS = ROOT / "site" / "reviews.json"
DOC = ROOT / "docs" / "APP-REVIEWS.md"
REPO = "https://github.com/experintellia/miniapps.chat"
LABELS = {"badge": "Has the badge", "ready": "Looks ready, needs a test on real phones", "almost": "Almost", "not-yet": "Not yet"}


def load() -> dict:
    return json.loads(REVIEWS.read_text())


def titles() -> dict:
    return {i["id"]: i["title"] for s in polished.load_criteria()["sections"] for i in s["items"]}


def problems(reviews: dict) -> list[str]:
    known = titles()
    pins = json.loads((ROOT / "pins.json").read_text())
    pinned = pins.get("apps", pins)
    badges = polished.load_badges()
    out = [f"{app}: not in the store any more, remove its entry from site/reviews.json" for app in reviews["apps"] if app not in pinned]
    out += [f"{app}: has the badge, so its result must be \"badge\"" for app in badges
            if app in reviews["apps"] and reviews["apps"][app]["result"] != "badge"]
    out += [f"{app}: its result is \"badge\", but it doesn't have the badge" for app, r in reviews["apps"].items()
            if r["result"] == "badge" and app not in badges]
    for app, r in reviews["apps"].items():
        if r["result"] not in LABELS:
            out.append(f"{app}: unknown result {r['result']!r}")
        out += [f"{app}: unknown criterion {c}" for c in r["big"] + r["small"] if c not in known]
        if (r["result"] == "not-yet") != bool(r["big"]):
            out.append(f"{app}: \"not-yet\" goes with rules that are not met, and only then")
    return out


def markdown(reviews: dict) -> str:
    title = titles()
    apps = sorted(reviews["apps"].items(), key=lambda a: (a[1]["name"].lower(), a[0]))
    groups = {g: [a for a in apps if a[1]["result"] == g] for g in LABELS}
    out = [
        "<!-- Generated from site/reviews.json by `python3 scripts/app_reviews.py docs`. Edit that file, not this one. -->",
        "# Polished results for developers",
        "",
        f"We checked the {len(apps)} apps in the store against the criteria of the [Polished badge](POLISHED.md) {reviews['checked']}. "
        "This page is for developers who want to know what to fix.",
        "",
        "> [!IMPORTANT]",
        "> **AI did these tests, in a simulator, and it can be wrong.** It did not use real phones, and nobody has checked every finding by hand.",
        f"> If something is wrong, or you have released a new version, [open an issue]({REPO}/issues/new?template=review-my-app.yml) and we will look at your app again.",
        "",
        "The badge asks for a lot. An app without it is a normal app, and many of the apps below work well. This is not a ranking.",
        "",
        "- **Almost** means that no rule (a point on the badge's checklist) is clearly missed, but some are not fully met.",
        "- **Not yet** means that at least one rule is not met.",
        "- **Quick check** means we stopped after finding a rule that is not met, so there may be more to fix than listed.",
        "",
        "| Result | Apps |",
        "| --- | --- |",
        *(f"| {LABELS[g]} | {len(a)} |" for g, a in groups.items() if a),
        "",
    ]
    for g, members in groups.items():
        if members:
            out += [f"**{LABELS[g]}:** " + ", ".join(f"[{r['name']}](#{app})" for app, r in members), ""]
    out += ["## All apps", ""]
    for app, r in apps:
        name = urllib.parse.quote(r["name"], safe="")
        about = [f"**{LABELS[r['result']]}**", r["version"] + (", quick check" if r.get("quick") else "")]
        if r.get("source"):
            about.append(f"[source]({r['source']})")
        about.append(f"[ask for another look]({REPO}/issues/new?template=review-my-app.yml&title=Look%20again%3A%20{name}&app={name})")
        out += [f'<a id="{app}"></a>', "", f"### {r['name']}", "", " · ".join(about), "", r["summary"], ""]
        if r["big"]:
            out.append("- **Rules not met:** " + ", ".join(title[c] for c in r["big"]))
        if r["small"]:
            out.append("- **Rules not fully met:** " + ", ".join(title[c] for c in r["small"]))
        if r["fixes"]:
            out.append(f"- **{'Ideas' if r['result'] in ('badge', 'ready') else 'What would help'}:**")
            out += ["  - " + re.sub(r"(<[^>]+>)", r"`\1`", fix) for fix in r["fixes"]]
        out.append("")
    return "\n".join(out)


def main() -> None:
    reviews = load()
    command = sys.argv[1] if len(sys.argv) == 2 else ""
    if command == "docs":
        DOC.write_text(markdown(reviews))
    elif command == "check":
        errors = problems(reviews)
        if not DOC.exists() or DOC.read_text() != markdown(reviews):
            errors.append("docs/APP-REVIEWS.md is out of date, run: python3 scripts/app_reviews.py docs")
        if errors:
            sys.exit("\n".join(errors))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
