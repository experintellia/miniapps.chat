"""Who gets the Polished badge. Run: python3 -m unittest discover -s tests"""
import contextlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import polished

CRITERIA = polished.load_criteria()
FULL = {i["id"]: s["by"] for s in CRITERIA["sections"] if not s.get("bonus") for i in s["items"]}


def badges(notes=None, **records):
    with tempfile.TemporaryDirectory() as d, mock.patch.object(polished, "RECORDS", pathlib.Path(d)), \
            contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        for name, text in records.items():
            pathlib.Path(d, f"{name}.json").write_text(text if isinstance(text, str) else json.dumps(text))
        return polished.load_badges(notes)


def record(**changes):
    return {"version": "v1", "sha256": "0", "reviewed": "2026-12-20", "checks": {**FULL, **changes}}


class Badge(unittest.TestCase):
    def test_needs_every_criterion_that_applies(self):
        self.assertIn("app", badges(app=record()))
        self.assertIn("app", badges(app=record(sync="skip", dark="reviewer")))
        self.assertEqual({}, badges(app=record(sync="no")))
        self.assertEqual({}, badges(app=record(mobile=None)))

    def test_bonus_is_never_required(self):
        got = badges(app=record(undo="no", **{"long-use": "reviewer"}))["app"]["checks"]
        self.assertNotIn("undo", got)
        self.assertEqual("reviewer", got["long-use"])

    def test_a_note_the_reviewer_has_not_seen_holds_the_badge_back(self):
        notes = {"app": "Do this first."}
        self.assertEqual({}, badges(notes, app=record()))
        self.assertEqual({}, badges(notes, app={**record(), "note": "Older note."}))
        self.assertIn("app", badges(notes, app={**record(), "note": "Do this first."}))
        self.assertIn("app", badges({"app": None}, app=record()))

    def test_nonsense_records_get_no_badge(self):
        for bad in (record(mobile="skip"), record(mobile="auto"), record(typo="reviewer"), record(dark="yes"),
                    {**record(), "reviewed": "yesterday"}, [], "not json"):
            self.assertEqual(["good"], list(badges(app=bad, good=record())), bad)


class Repository(unittest.TestCase):
    def test_doc_and_records_are_valid(self):
        with mock.patch.object(sys, "argv", ["polished.py", "check"]):
            polished.main()  # exits with the problems if there are any


if __name__ == "__main__":
    unittest.main()
