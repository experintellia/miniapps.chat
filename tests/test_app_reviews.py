"""The review results and their public list. Run: python3 -m unittest discover -s tests"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import app_reviews


class AppReviews(unittest.TestCase):
    def test_results_are_valid(self):
        self.assertEqual(app_reviews.problems(app_reviews.load()), [])

    def test_the_list_is_up_to_date(self):
        self.assertEqual(app_reviews.DOC.read_text(), app_reviews.markdown(app_reviews.load()),
                         "run: python3 scripts/app_reviews.py docs")

    def test_a_finding_must_help_the_developer(self):
        def found(text):
            reviews = {"apps": {"md-docs": {"result": "badge", "big": {}, "small": text, "summary": "Works."}}}
            return app_reviews.problems(reviews)
        self.assertEqual(found({"touch": "The Play button is 30 px high, on the start screen."}), [])
        self.assertIn("full sentence", found({"finished": "Shows '1 PARTICIPANTS'."})[0])
        self.assertIn("full sentence", found({"finished": ""})[0])
        self.assertIn("means nothing", found({"touch": "The Play button is 30 px high, see shots a2."})[0])
        self.assertIn("too long", found({"touch": "The Play button is 30 px high. " * 5})[0])
        self.assertIn("what we found", found(["touch"])[0])  # the old format, only the rule


if __name__ == "__main__":
    unittest.main()
