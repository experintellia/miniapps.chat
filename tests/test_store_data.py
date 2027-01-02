"""Where the app data comes from, and what the build refuses. Run: python3 -m unittest discover -s tests"""
import contextlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import build_apps as build
import check_data
import store_data

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


class StoreData(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name).resolve()
        self.data = self.root / "data"
        self.data.mkdir()
        self.write("store.json", {"format": store_data.FORMAT})
        self.write("catalog.json", {"apps": [{"repo": "ada/one"}]})

    def write(self, name, content):
        f = self.data / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(content if isinstance(content, bytes) else json.dumps(content).encode())

    def problems(self):
        return store_data.problems(self.data)

    def test_where_the_data_is(self):
        with mock.patch.dict("os.environ", {"STORE_DATA": ""}):
            self.assertEqual(store_data.find(self.root), self.data)
        with mock.patch.dict("os.environ", {"STORE_DATA": str(self.root / "other")}):
            self.assertEqual(store_data.find(self.root), self.root / "other")

    def test_good_data(self):
        self.write("screenshots/one/1.png", PNG)
        self.assertEqual(self.problems(), [])

    def test_another_format_is_refused(self):
        self.write("store.json", {"format": store_data.FORMAT + 1})
        self.assertIn("format", self.problems()[0])
        (self.data / "store.json").unlink()
        self.assertIn("no store.json", self.problems()[0])

    def test_links_are_refused(self):
        (self.root / "secret").write_text("x")
        (self.data / "licenses").mkdir()
        (self.data / "licenses" / "one.txt").symlink_to(self.root / "secret")
        self.assertEqual(self.problems(), ["licenses/one.txt is a symbolic link"])
        (self.data / "licenses" / "one.txt").unlink()
        (self.data / "screenshots").symlink_to(self.root)
        self.assertEqual(self.problems(), ["screenshots is a symbolic link"])

    def test_only_pictures_as_screenshots(self):
        for name, content in (("one/1.html", PNG), ("one/2.png", b"<script>"), ("3.png", PNG), ("one/more/4.png", PNG), ("one/.5.png", PNG)):
            self.write(f"screenshots/{name}", content)
            self.assertTrue(any(name in p for p in self.problems()), name)
            (self.data / "screenshots" / name).unlink()

    def test_names_cannot_leave_their_folder(self):
        for item in ({"xdcget": "../one"}, {"repo": "ada/.."}, {"repo": "ada/one", "screenshots": "/etc"}, {"repo": "ada/one", "asset": "a/b.xdc"}):
            self.write("catalog.json", {"apps": [item]})
            self.assertIn("not a valid name", "".join(self.problems()), item)

    def test_screenshots_and_results_get_into_the_store(self):
        site = self.root / "site"
        (site / "screenshots" / "one").mkdir(parents=True)
        (site / "screenshots" / "one" / "old.png").write_bytes(PNG)
        self.write("screenshots/one/1.png", PNG)
        self.write("reviews.json", {"apps": {}})
        store_data.copy_to_site(self.data, site)
        self.assertEqual([f.name for f in (site / "screenshots" / "one").iterdir()], ["1.png"])
        self.assertEqual(json.loads((site / "reviews.json").read_text()), {"apps": {}})

    def test_the_build_stops_on_bad_data(self):
        self.write("store.json", {"format": 99})
        with mock.patch.multiple(build, ROOT=self.root, DATA=self.data, OUT=self.root / "site" / "apps"), \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stop:
            build.main()
        self.assertIn("format 99", str(stop.exception))

    def test_only_https_is_fetched(self):
        with self.assertRaises(ValueError):
            build.http_get("file:///etc/hostname")

    def check(self, pins, **files):
        self.write("pins.json", pins)
        for name, text in files.items():
            self.write(f"licenses/{name}.txt", text.encode())
        with mock.patch.object(build, "DATA", self.data), mock.patch.object(check_data.polished, "RECORDS", self.data / "polished"), \
                mock.patch.object(check_data.app_reviews, "REVIEWS", self.data / "reviews.json"):
            return check_data.problems()

    def test_everything_fits_together(self):
        pin = {"version": "1", "sha256": "0" * 64, "urls": ["https://a.example/one.xdc"]}
        self.assertEqual(self.check({"one": pin}), [])
        self.assertIn("no pinned version", self.check({})[0])
        self.assertIn("not in catalog.json", self.check({"one": pin, "two": pin})[0])
        self.assertIn("something else", self.check({"one": {**pin, "license": "MIT"}}, one="Be nice.")[0])
        self.assertIn("not an app", self.check({"one": pin}, gone="Be nice.")[-1])

    def test_a_newer_version_has_to_fit_its_app(self):
        pin = {"version": "1", "sha256": "0" * 64, "urls": ["https://github.com/ada/one/releases/download/1/one.xdc"]}
        new = {"repo": "ada/one", "asset": "one.xdc", "version": "2", "sha256": "1" * 64, "listed": True}
        self.write("catalog/one.json", new)
        self.assertEqual(self.check({"one": pin}), [])
        self.write("catalog/one.json", {**new, "repo": "ada/two"})
        self.assertIn("is not where", self.check({"one": pin})[0])
        self.write("catalog/one.json", new)
        self.write("catalog/two.json", new)
        self.assertIn("isn't in catalog.json", self.check({"one": pin})[0])

    @unittest.skipUnless((build.DATA / "store.json").exists(), "the app data is not here")
    def test_the_data_here(self):
        self.assertEqual(check_data.problems(), [])


if __name__ == "__main__":
    unittest.main()
