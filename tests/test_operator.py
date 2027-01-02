"""scripts/write_operator.py stops before a store counts downloads without naming who hosts the server."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "write_operator.py"


class WriteOperator(unittest.TestCase):
    def run_with(self, **env):
        with tempfile.TemporaryDirectory() as d:  # a copy, so the real site/operator.json stays as it is
            root = pathlib.Path(d)
            (root / "scripts").mkdir()
            (root / "site").mkdir()
            shutil.copy(SCRIPT, root / "scripts")
            base = {k: v for k, v in os.environ.items() if not k.startswith("STORE_")}
            r = subprocess.run([sys.executable, root / "scripts" / SCRIPT.name], env={**base, **env}, capture_output=True, text=True)
            out = root / "site" / "operator.json"
            return r, json.loads(out.read_text()) if out.exists() else None

    def test_counting_needs_the_hosting_company(self):
        r, out = self.run_with(STORE_DOWNLOADS_URL="https://api.store.example")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("STORE_SERVICE_HOST", r.stderr)
        self.assertIsNone(out)

    def test_counting_needs_https(self):
        r, _ = self.run_with(STORE_DOWNLOADS_URL="http://api.store.example", STORE_SERVICE_HOST="Example Hosting")
        self.assertIn("https://", r.stderr)

    def test_both_set(self):
        r, out = self.run_with(STORE_DOWNLOADS_URL="https://api.store.example", STORE_SERVICE_HOST="Example Hosting")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((out["downloads_url"], out["service_host"]), ("https://api.store.example", "Example Hosting"))


if __name__ == "__main__":
    unittest.main()
