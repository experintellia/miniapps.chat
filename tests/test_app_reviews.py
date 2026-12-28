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


if __name__ == "__main__":
    unittest.main()
