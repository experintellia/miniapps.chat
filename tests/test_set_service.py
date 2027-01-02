"""scripts/set_service.py fills the service address at deploy time, and only a plain https address."""
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "set_service.py"


class SetService(unittest.TestCase):
    def run_with(self, submit=True, **env):
        with tempfile.TemporaryDirectory() as d:  # a copy, so the real pages stay as they are
            site = pathlib.Path(d)
            shutil.copy(ROOT / "site" / "index.html", site / "index.html")
            (site / "list").mkdir()
            shutil.copy(ROOT / "site" / "list" / "index.html", site / "list" / "index.html")
            if submit:
                (site / "submit").mkdir()
                shutil.copy(ROOT / "site" / "submit" / "index.html", site / "submit" / "index.html")
            base = {k: v for k, v in os.environ.items() if not k.startswith("STORE_")}
            r = subprocess.run([sys.executable, SCRIPT], env={**base, "STORE_SITE_DIR": d, **env}, capture_output=True, text=True)
            pages = {p.relative_to(site).as_posix(): p.read_text() for p in site.rglob("index.html")}
            return r, pages

    def test_fills_both_pages_and_keeps_the_beta(self):
        r, pages = self.run_with(STORE_SERVICE_URL="https://api.store.example/", STORE_SERVICE_HOST="Example Hosting, Germany")
        self.assertEqual(r.returncode, 0, r.stderr)
        for text in pages.values():
            self.assertIn('<meta name="xdcstore-service" content="https://api.store.example">', text)
        self.assertIn('<meta name="xdcstore-beta" content="on">', pages["index.html"])

    def test_without_the_submit_page(self):
        r, pages = self.run_with(submit=False, STORE_SERVICE_URL="https://api.store.example", STORE_SERVICE_HOST="Example Hosting")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(pages), ["index.html", "list/index.html"])

    def test_needs_the_hosting_company(self):
        r, pages = self.run_with(STORE_SERVICE_URL="https://api.store.example")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("STORE_SERVICE_HOST", r.stderr)
        self.assertIn('<meta name="xdcstore-service" content="">', pages["index.html"])

    def test_only_a_plain_https_address(self):
        for bad in ["http://api.store.example", "https://api.store.example/x", 'https://a.example"><script>', "api.store.example"]:
            r, pages = self.run_with(STORE_SERVICE_URL=bad, STORE_SERVICE_HOST="Example Hosting")
            self.assertNotEqual(r.returncode, 0, bad)
            self.assertIn('<meta name="xdcstore-service" content="">', pages["index.html"])


if __name__ == "__main__":
    unittest.main()
