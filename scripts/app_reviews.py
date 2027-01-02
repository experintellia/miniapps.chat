#!/usr/bin/env python3
"""How each app did in the Polished review: writes the public list APP-REVIEWS.md.

The results are in reviews.json: at the top of the data repository with the list beside it, or in site/
and docs/ when the app data is in this repository (store_data.py). The store shows them on the app pages too, for people who switch
that on at the end of the Polished page. "big" (rules not met) and "small" (not fully met) say for each rule
what we found, in one short line. "details" adds the steps or cause for the few that need it; only the public list has them.
docs/REVIEWING.md says how to write that. Don't put security problems or anything about a person in there,
the file is public.

  python3 scripts/app_reviews.py docs     write APP-REVIEWS.md
  python3 scripts/app_reviews.py check    check that it is up to date and that the results are valid
"""
import json
import pathlib
import re
import sys
import urllib.parse

import polished
import store_data

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = store_data.find()
# in a data repository both are at the top; the build copies the results into the store
REVIEWS, DOC = ((DATA / "reviews.json", DATA / "APP-REVIEWS.md") if (DATA / "reviews.json").exists()
                else (ROOT / "site" / "reviews.json", ROOT / "docs" / "APP-REVIEWS.md"))
REPO = "https://github.com/experintellia/miniapps.chat"
RULES = f"{REPO}/blob/main/docs/POLISHED.md"
# words from the reviewer's own notes: the audit tool, screenshot files and test runs
SHORTHAND = re.compile(r"\b(?:audit|shots?|sweep|\w+\.(?:png|jpg|mjs)|runs?/|(?:two|2) runs)\b", re.I)
LINE, DETAILS, SUMMARY = 105, 300, 110  # characters
LABELS = {"badge": "Has the badge", "ready": "Looks ready, needs a test on real phones", "almost": "Almost", "not-yet": "Not yet"}


def load() -> dict:
    return json.loads(REVIEWS.read_text())


def titles() -> dict:
    return {i["id"]: i["title"] for s in polished.load_criteria()["sections"] for i in s["items"]}


def unhelpful(found, limit: int) -> str | None:
    """Why a finding wouldn't help a developer, as far as a script can tell."""
    if not isinstance(found, str) or len(found.split()) < 4:
        return "say in a full sentence what is wrong and where"
    if len(found) > limit:
        return f"too long ({len(found)} of {limit} characters), people should want to read it"
    if m := SHORTHAND.search(found):
        return f"{m.group(0)!r} means nothing to the developer"
    return None


def problems(reviews: dict) -> list[str]:
    known = titles()
    pins = json.loads((DATA / "pins.json").read_text())
    pinned = pins.get("apps", pins)
    badges = polished.load_badges()
    out = [f"{app}: not in the store any more, remove its entry from reviews.json" for app in reviews["apps"] if app not in pinned]
    out += [f"{app}: has the badge, so its result must be \"badge\"" for app in badges
            if app in reviews["apps"] and reviews["apps"][app]["result"] != "badge"]
    out += [f"{app}: its result is \"badge\", but it doesn't have the badge" for app, r in reviews["apps"].items()
            if r["result"] == "badge" and app not in badges]
    for app, r in reviews["apps"].items():
        if r["result"] not in LABELS:
            out.append(f"{app}: unknown result {r['result']!r}")
        for level in ("big", "small"):
            if not isinstance(r[level], dict):
                out.append(f"{app}: \"{level}\" must say for each rule what we found, like {{\"touch\": \"The Play button is 30 px high.\"}}")
                continue
            out += [f"{app}: unknown criterion {c}" for c in r[level] if c not in known]
            out += [f"{app}, {c}: {why}" for c, found in r[level].items() if (why := unhelpful(found, LINE))]
        details = r.get("details", {})
        out += [f"{app}, {c}: {why}" for c, found in details.items() if (why := unhelpful(found, DETAILS))]
        out += [f"{app}: details for {c}, which isn't a missed rule" for c in details if c not in r["big"] and c not in r["small"]]
        if len(r["summary"]) > SUMMARY:
            out.append(f"{app}: the summary is too long ({len(r['summary'])} of {SUMMARY} characters)")
        out += [f"{app}: {c} is both not met and not fully met" for c in r["big"] if c in r["small"]]
        if (r["result"] == "not-yet") != bool(r["big"]):
            out.append(f"{app}: \"not-yet\" goes with rules that are not met, and only then")
    return out


def code(text: str) -> str:
    """Tags in a text show as code instead of turning into markup."""
    return re.sub(r"(<[^\s>][^>]*>)", r"`\1`", text)


def markdown(reviews: dict) -> str:
    title = titles()
    apps = sorted(reviews["apps"].items(), key=lambda a: (a[1]["name"].lower(), a[0]))
    groups = {g: [a for a in apps if a[1]["result"] == g] for g in LABELS}
    out = [
        "<!-- Generated from reviews.json by `python3 scripts/app_reviews.py docs`. Edit that file, not this one. -->",
        "# Polished results for developers",
        "",
        f"We checked the {len(apps)} apps in the store against the criteria of the [Polished badge]({RULES}) {reviews['checked']}. "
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
        f"[What each rule asks for]({RULES}) · Alice, Ben and Cleo are made-up test members. Sizes are in CSS pixels; numbers like 4.5 are text contrast.",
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
        for label, level in (("Rules not met", "big"), ("Rules not fully met", "small")):
            if r[level]:
                out.append(f"- **{label}:**")
                for c, found in r[level].items():
                    more = r.get("details", {}).get(c)
                    out.append(f"  - **{title[c]}:** {code(found)}" + (f"<br>{code(more)}" if more else ""))
        if r.get("ideas"):
            out.append("- **Ideas:**")
            out += ["  - " + code(idea) for idea in r["ideas"]]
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
            errors.append("APP-REVIEWS.md is out of date, run: python3 scripts/app_reviews.py docs")
        if errors:
            sys.exit("\n".join(errors))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
