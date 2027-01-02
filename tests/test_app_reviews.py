"""The review results and their public list. Run: python3 -m unittest discover -s tests"""
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import app_reviews


class AppReviews(unittest.TestCase):
    def test_a_finding_must_help_the_developer(self):
        def found(text):
            reviews = {"apps": {"md-docs": {"result": "badge", "big": {}, "small": text, "summary": "Works."}}}
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(app_reviews, "DATA", pathlib.Path(tmp)), \
                    mock.patch.object(app_reviews.polished, "load_badges", lambda: {"md-docs": {}}):
                pathlib.Path(tmp, "pins.json").write_text('{"md-docs": {}}')
                return app_reviews.problems(reviews)
        self.assertEqual(found({"touch": "The Play button is 30 px high, on the start screen."}), [])
        self.assertIn("full sentence", found({"finished": "Shows '1 PARTICIPANTS'."})[0])
        self.assertIn("full sentence", found({"finished": ""})[0])
        self.assertIn("means nothing", found({"touch": "The Play button is 30 px high, see shots a2."})[0])
        self.assertIn("too long", found({"touch": "The Play button is 30 px high. " * 5})[0])
        self.assertIn("what we found", found(["touch"])[0])  # the old format, only the rule


if __name__ == "__main__":
    unittest.main()
