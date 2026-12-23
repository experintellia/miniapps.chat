"""Licence detection for pinned apps. No network."""
import io
import json
import pathlib
import sys
import tempfile
import unittest
import urllib.error
import zipfile
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_apps as build  # noqa: E402
import licenses  # noqa: E402
import pin_apps  # noqa: E402

MIT = """MIT License

Copyright (c) 2026 Ada

Permission is hereby granted, free of charge, to any person obtaining a copy of this software.

The above copyright notice and this permission notice shall be included in all copies.
"""
GPL = "        GNU GENERAL PUBLIC LICENSE\n           Version 3, 29 June 2007\n ... GNU Affero General Public License, Version 3"
PIN = {"version": "1", "urls": ["https://github.com/ada/one/releases/download/v1%2B2/app.xdc"],
       "source_code_url": "https://github.com/Ada/one"}


def xdc(**files) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


class Licenses(unittest.TestCase):
    def web(self, files, code=404):
        def get(url, accept=""):
            if url in files:
                return files[url].encode()
            raise urllib.error.HTTPError(url, code, "no", {}, None)
        p = mock.patch.object(build, "http_get", get)
        p.start()
        self.addCleanup(p.stop)

    def test_identifies_common_licences_only(self):
        self.assertEqual(licenses.identify(MIT), "MIT")
        self.assertEqual(licenses.identify(GPL), "GPL-3.0")
        self.assertIsNone(licenses.identify("All rights reserved."))

    def test_the_file_in_the_xdc_comes_first_with_its_extra_files(self):
        self.web({})
        spdx, text = licenses.find(PIN, xdc(**{"LICENSE-ASSETS.txt": "Art by Bo", "LICENSE.txt": MIT, "lib/LICENSE": GPL}))
        self.assertEqual(spdx, "MIT")
        self.assertTrue(text.startswith("MIT License") and text.endswith("===== LICENSE-ASSETS.txt =====\n\nArt by Bo\n"))
        self.assertNotIn("GNU", text)

    def test_reads_the_repository_at_the_pinned_version(self):
        self.web({"https://raw.githubusercontent.com/ada/one/refs/tags/v1%2B2/COPYING": GPL})
        self.assertEqual(licenses.find(PIN, xdc(a="b"))[0], "GPL-3.0")
        self.assertEqual(build.source_at_version(PIN), "https://github.com/ada/one/tree/v1%2B2")

    def test_no_file_is_not_a_licence_and_an_unreachable_host_is_an_error(self):
        self.web({})
        self.assertEqual(licenses.find(PIN, xdc(a="b")), (None, None))
        self.web({}, code=503)
        with self.assertRaises(OSError):
            licenses.find(PIN, xdc(a="b"))

    def test_records_changes_and_keeps_the_old_licence_when_it_cannot_look(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(build, "LICENSES", pathlib.Path(tmp)), \
                mock.patch("builtins.print") as out:
            file = pathlib.Path(tmp) / "one.txt"
            file.write_text(MIT)
            pin = dict(PIN)
            self.web({}, code=503)
            pin_apps.record_license("one", {}, pin, xdc(a="b"), {"license": "MIT"})
            self.assertEqual((pin["license"], file.read_text()), ("MIT", MIT))
            pin_apps.record_license("one", {}, pin, xdc(LICENSE=GPL), {"license": "MIT"})
            self.assertEqual(pin["license"], "GPL-3.0")
            self.assertIn("LICENCE CHANGED", str(out.call_args_list[-1]))
            self.web({})
            pin_apps.record_license("one", {}, pin, xdc(a="b"), {"license": "GPL-3.0"})
            self.assertNotIn("license", pin)
            self.assertFalse(file.exists())

    def test_every_recorded_text_belongs_to_a_listed_app(self):
        pins = json.loads((ROOT / "pins.json").read_text())
        texts = {f.stem: f.read_text(encoding="utf-8") for f in (ROOT / "licenses").glob("*.txt")}
        self.assertLessEqual(set(texts), set(pins))
        for app_id, pin in pins.items():
            if pin.get("license"):
                self.assertEqual(licenses.identify(texts[app_id]), pin["license"], app_id)


if __name__ == "__main__":
    unittest.main()
