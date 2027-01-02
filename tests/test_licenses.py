"""Licence detection for pinned apps. No network."""
import hashlib
import http.client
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
    def web(self, files, code=404, tag=True):
        def get(url, accept=""):
            if url in files:
                return files[url].encode()
            if code == 404 and url == "https://github.com/ada/one.git/info/refs?service=git-upload-pack":
                return b"003f1234 refs/tags/v1+2\n" if tag else b"003f1234 refs/tags/v1+22\n"
            raise urllib.error.HTTPError(url, code, "no", {}, None)
        p = mock.patch.object(build, "http_get", get)
        p.start()
        self.addCleanup(p.stop)

    def test_identifies_common_licences_only(self):
        self.assertEqual(licenses.identify(MIT), "MIT")
        self.assertEqual(licenses.identify(GPL), "GPL-3.0")
        self.assertEqual(licenses.identify("GNU GENERAL PUBLIC LICENSE\n=====\n\nVersion 3, 29 June 2007"), "GPL-3.0")
        self.assertEqual(licenses.identify("EUROPEAN UNION PUBLIC LICENCE v. 1.2\nEUPL ©"), "EUPL-1.2")
        # like MIT at first sight, but only for some users
        self.assertIsNone(licenses.identify("Permission is hereby granted, free of charge, to any person or organization"))
        for other in ("All rights reserved.", "Proprietary. Bundled parts: " + MIT, "Commons Clause applies.\n" + MIT,
                      "You may not use this app commercially. Fonts: Attribution 4.0 International",
                      "Redistribution and use in source and binary forms\nAll advertising materials must\nNeither the name"):
            self.assertIsNone(licenses.identify(other), other)

    def test_the_licence_of_a_part_is_not_the_apps_licence(self):
        self.web({"https://raw.githubusercontent.com/ada/one/refs/tags/v1%2B2/LICENSE": GPL})
        spdx, text = licenses.find(PIN, xdc(**{"LICENSE-jquery.txt": MIT, "license.js": MIT}))
        self.assertEqual(spdx, "GPL-3.0")
        self.assertIn("===== LICENSE-jquery.txt =====", text)
        self.assertEqual(licenses.find(PIN, xdc(**{"LICENSE": "All rights reserved.", "LICENSE-react": MIT}))[0], None)

    def test_the_file_in_the_xdc_comes_first_with_its_extra_files(self):
        self.web({})
        spdx, text = licenses.find(PIN, xdc(**{"LICENSE-ASSETS.txt": "Art by Bo", "LICENSE.txt": MIT, "lib/LICENSE": GPL}))
        self.assertEqual(spdx, "MIT")
        self.assertTrue(text.startswith("MIT License") and text.endswith("\n\n\n===== LICENSE-ASSETS.txt =====\n\nArt by Bo\n"))
        self.assertNotIn("GNU", text)

    def test_reads_the_repository_at_the_pinned_version(self):
        self.web({"https://raw.githubusercontent.com/ada/one/refs/tags/v1%2B2/COPYING": GPL})
        self.assertEqual(licenses.find(PIN, xdc(a="b"))[0], "GPL-3.0")
        self.assertEqual(build.source_at_version(PIN), "https://github.com/ada/one/tree/v1%2B2")
        self.assertIsNone(build.source_at_version({**PIN, "source_code_url": "https://github.com/bo/one"}))

    def test_no_file_is_not_a_licence_and_not_being_able_to_look_is_an_error(self):
        self.web({})
        self.assertEqual(licenses.find(PIN, xdc(a="b")), (None, None))
        for unreadable in ({"code": 503}, {"tag": False}):  # the host is down; the repository or tag is gone
            self.web({}, **unreadable)
            with self.assertRaises(licenses.NotChecked):
                licenses.find(PIN, xdc(a="b"))
        with self.assertRaises(licenses.NotChecked):
            licenses.find({**PIN, "urls": ["https://a.example/app.xdc"]}, xdc(a="b"))
        with mock.patch.object(build, "http_get", side_effect=http.client.IncompleteRead(b"")), \
                self.assertRaises(licenses.NotChecked):
            licenses.find(PIN, xdc(a="b"))

    def record(self, item, pin, data, old):
        with mock.patch("builtins.print") as out:
            pin_apps.record_license("one", item, pin, data, old)
        return " ".join(str(c) for c in out.call_args_list)

    def test_records_the_licence_and_says_when_it_changed(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(build, "LICENSES", pathlib.Path(tmp)):
            file = pathlib.Path(tmp) / "one.txt"
            pin = dict(PIN)
            self.web({})
            self.assertEqual(self.record({}, pin, xdc(LICENSE=MIT), {}), "")
            self.assertEqual((pin["license"], file.read_text()), ("MIT", MIT))
            self.web({}, code=503)  # nothing changes if it can't look
            with self.assertRaises(licenses.NotChecked):
                self.record({}, pin, xdc(a="b"), dict(pin))
            self.assertEqual((pin["license"], file.read_text()), ("MIT", MIT))
            self.assertIn("LICENCE CHANGED", self.record({}, pin, xdc(LICENSE=GPL), dict(pin)))
            self.assertEqual(pin["license"], "GPL-3.0")
            self.web({})
            self.assertIn("LICENCE CHANGED", self.record({}, pin, xdc(a="b"), dict(pin)))
            self.assertNotIn("license", pin)
            self.assertFalse(file.exists())
            # only catalog.json named a licence so far
            self.assertIn("catalog.json says MIT", self.record({"license": "MIT"}, pin, xdc(LICENSE=GPL), dict(PIN)))

    def test_pins_stay_when_the_licence_cannot_be_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "catalog.json").write_text(json.dumps({"apps": [{"xdcget": "one"}]}))
            (root / "licenses").mkdir()
            (root / "licenses" / "one.txt").write_text(MIT)
            (root / "licenses" / "gone.txt").write_text(MIT)  # of an app that was removed
            data = xdc(a="b")
            pins = {"one": {**PIN, "license": "MIT", "sha256": hashlib.sha256(data).hexdigest()}}
            (root / "pins.json").write_text(json.dumps(pins))
            files = {PIN["urls"][0]: data}

            def get(url, accept=""):
                if url in files:
                    return files[url]
                raise urllib.error.HTTPError(url, 503, "down", {}, None)
            with mock.patch.multiple(build, ROOT=root, PINS=root / "pins.json", LICENSES=root / "licenses", http_get=get), \
                    mock.patch.object(pin_apps, "newest", lambda item: {**PIN, "version": "2"}), \
                    mock.patch("sys.stderr", io.StringIO()):
                self.assertEqual(pin_apps.main(["--licenses"]), 1)
                self.assertEqual(pin_apps.main(["one"]), 1)
            self.assertEqual(json.loads((root / "pins.json").read_text()), pins)
            self.assertEqual([f.name for f in (root / "licenses").iterdir()], ["one.txt"])

    def test_every_recorded_text_belongs_to_a_listed_app(self):
        pins = json.loads((ROOT / "pins.json").read_text())
        texts = {f.stem: f.read_text(encoding="utf-8") for f in (ROOT / "licenses").glob("*.txt")}
        self.assertLessEqual(set(texts), set(pins))
        for app_id, pin in pins.items():
            if pin.get("license"):
                self.assertEqual(licenses.identify(texts[app_id]), pin["license"], app_id)


if __name__ == "__main__":
    unittest.main()
