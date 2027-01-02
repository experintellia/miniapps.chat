"""Pinned app versions (python3 -m unittest discover -s tests -p 'test_*.py'). No network."""
import contextlib
import hashlib
import io
import json
import pathlib
import sys
import tempfile
import threading
import unittest
import zipfile
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_apps as build  # noqa: E402
import pin_apps  # noqa: E402
import store_data  # noqa: E402


def xdc(text: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("index.html", text)
        z.writestr("manifest.toml", 'name = "App"')
        z.writestr("LICENSE", "Example licence")  # so nothing has to be looked up
    return buf.getvalue()


OLD, NEW = xdc("old"), xdc("new")
URL, COPY, LIVE = "https://a.example/app.xdc", "https://copy.example/app.xdc", "https://store.example/apps/one-app.xdc"


class Pins(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        (self.root / "site" / "apps").mkdir(parents=True)
        (self.root / "pinned").mkdir()
        self.web = {}
        for target, name, value in (
            (build, "ROOT", self.root), (build, "DATA", self.root), (build, "OUT", self.root / "site" / "apps"), (build, "PINS", self.root / "pins.json"),
            (build, "LICENSES", self.root / "licenses"),
            (build, "http_get", self.http_get), (build, "_official", {"one-app": self.entry("1", URL)}),
        ):
            p = mock.patch.object(target, name, value)
            p.start()
            self.addCleanup(p.stop)
        env = mock.patch.dict("os.environ", {"STORE_BASE_URL": "https://store.example/"})
        env.start()
        self.addCleanup(env.stop)
        (self.root / "catalog.json").write_text(json.dumps({"apps": [{"xdcget": "one-app", "screenshots": "none"}]}))

    def entry(self, version, url):
        return {"app_id": "one-app", "tag_name": version, "date": "2026-01-01T00:00:00Z", "url": url,
                "description": "Short\nLong", "name": "One", "source_code_url": "https://a.example/ada/one"}

    def http_get(self, url, accept=""):
        if url not in self.web:
            raise OSError("gone")
        return self.web[url]

    def pin(self, **extra):
        build.PINS.write_text(json.dumps({"one-app": {
            "version": "1", "urls": [URL, COPY], "sha256": hashlib.sha256(OLD).hexdigest(), **extra}}))

    def test_ships_the_pinned_file(self):
        self.pin(description="Pinned text")
        self.web = {URL: OLD}
        [app] = build.build_catalog_apps()
        self.assertEqual((app["id"], app["version"], app["description"]), ("one-app", "1", "Pinned text"))
        self.assertEqual((build.OUT / "one-app.xdc").read_bytes(), OLD)

    def test_before_you_start_note_reaches_the_store_and_delta_chat_desktop(self):
        self.pin(description="Long text")
        self.web = {URL: OLD}
        item = {"xdcget": "one-app", "screenshots": "none", "subtitle": "Tagline"}
        for note, expected in (("Do this first.", "Tagline\nDo this first. Long text"), (None, "Tagline\nLong text")):
            (self.root / "catalog.json").write_text(json.dumps({"apps": [{**item, "before_you_start": note} if note else item]}))
            apps = build.build_catalog_apps()
            self.assertEqual(apps[0]["before_you_start"], note)
            build.write_desktop_lock(apps)
            self.assertEqual(json.loads((self.root / "site" / "xdcget-lock.json").read_text())[0]["description"], expected)

    def desktop_url(self, **env):
        self.pin(description="Long text")
        self.web = {URL: OLD}
        with mock.patch.dict("os.environ", env), contextlib.redirect_stderr(io.StringIO()) as err:
            build.write_desktop_lock(build.build_catalog_apps())
        return json.loads((self.root / "site" / "xdcget-lock.json").read_text())[0]["url"], err.getvalue()

    def test_desktop_downloads_go_through_the_service_only_when_it_works(self):
        api, counted = "https://api.store.example", "https://api.store.example/api/downloads/one-app/file"
        asked = []
        for answer, expected in ((LIVE, counted), ("https://other.example/apps/one-app.xdc", LIVE), (None, LIVE), (OSError("down"), LIVE)):
            with mock.patch.object(build, "redirect_of", side_effect=[answer]) as probe:
                url, err = self.desktop_url(STORE_DOWNLOADS_URL=api + "/")
            asked += [c.args[0] for c in probe.call_args_list]
            self.assertEqual((url, "::warning::" in err), (expected, expected == LIVE), answer)
        self.assertEqual(set(asked), {counted})

    def test_desktop_downloads_are_direct_without_counting(self):
        with mock.patch.object(build, "redirect_of", side_effect=AssertionError("asked")):
            self.assertEqual(self.desktop_url(STORE_DOWNLOADS_URL=""), (LIVE, ""))

    def test_never_ships_a_changed_file(self):
        self.pin()
        self.web = {URL: NEW, COPY: NEW, LIVE: NEW}
        self.assertEqual(build.build_catalog_apps(), [])
        self.assertFalse((build.OUT / "one-app.xdc").exists())

    def test_falls_back_to_a_place_that_still_has_the_file(self):
        self.pin()
        for web in ({URL: NEW, COPY: OLD}, {LIVE: OLD}):
            self.web = web
            self.assertEqual(len(build.build_catalog_apps()), 1)

    def test_downloads_several_apps_at_once_and_keeps_their_order(self):
        names = ["c-app", "a-app", "b-app"]
        (self.root / "catalog.json").write_text(json.dumps({"apps": [{"xdcget": n, "screenshots": "none"} for n in names]}))
        build.PINS.write_text(json.dumps({n: {"version": "1", "urls": [f"https://a.example/{n}.xdc"], "sha256": hashlib.sha256(OLD).hexdigest()} for n in names}))
        together = threading.Barrier(len(names), timeout=10)  # opens once all three are being downloaded

        def http_get(url, accept=""):
            together.wait()
            return OLD

        with mock.patch.object(build, "http_get", http_get):
            self.assertEqual([a["id"] for a in build.build_catalog_apps()], names)

    def test_a_server_that_times_out_is_tried_last_for_the_next_apps(self):
        asked = []

        def http_get(url, accept=""):
            asked.append(url)
            if url == URL:
                raise TimeoutError("timed out")
            return OLD

        pin = {"urls": [URL, COPY], "sha256": hashlib.sha256(OLD).hexdigest()}
        with mock.patch.object(build, "http_get", http_get), mock.patch.object(build, "silent_hosts", set()), \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(OLD, build.pinned_file("one-app", pin))
            self.assertEqual([URL, COPY], asked)
            self.assertEqual(OLD, build.pinned_file("one-app", pin))
        self.assertEqual([URL, COPY, COPY], asked)

    def approve(self, **extra):
        """A newer version of the app, approved on the review page."""
        rel = "https://codeberg.org/ada/one/releases/download"
        self.pin(urls=[f"{rel}/v1/one.xdc"], license="MIT", description="Pinned text")
        (self.root / "pinned" / "one-app.xdc").write_bytes(OLD)
        (self.root / "catalog").mkdir()
        (self.root / "catalog" / "one-app.json").write_text(json.dumps({
            "repo": "ada/one", "forge": "codeberg.org", "asset": "one 2.xdc", "version": "v2", "released_at": "2026-12-20T00:00:00Z",
            "sha256": hashlib.sha256(NEW).hexdigest(), "listed": True, **extra}))
        self.web = {f"{rel}/v2/one%202.xdc": NEW}

    def test_an_approved_newer_version_replaces_the_pinned_one(self):
        self.approve()
        [app] = build.build_catalog_apps()
        self.assertEqual((app["version"], app["released"], app["license"], app["description"]), ("v2", "2026-12-20", "MIT", "Pinned text"))
        self.assertEqual((build.OUT / "one-app.xdc").read_bytes(), NEW)

    def test_releases_on_another_forgejo_server_count_once_the_store_lists_it(self):
        pin = {"urls": ["https://forge.example/ada/one/releases/download/v1/one.xdc"], "source_code_url": "https://forge.example/ada/one"}
        self.assertIsNone(build.source_at_version(pin))
        self.assertEqual([], build.readme_urls(pin["source_code_url"]))
        (self.root / "store.json").write_text('{"format": 1, "forgejo_servers": ["forge.example"]}')
        self.assertEqual("https://forge.example/ada/one/src/tag/v1", build.source_at_version(pin))
        self.assertEqual("https://forge.example/ada/one/raw/branch/main/README.md", build.readme_urls(pin["source_code_url"])[0][0])
        self.assertEqual("https://forge.example/ada/one/raw/branch/main/a.png", build.raw_image_url("https://forge.example/ada/one/src/branch/main/a.png"))
        for wrong in ("forge.example", ["https://forge.example"], ["github.com"], ["127.0.0.1:3000"]):
            (self.root / "store.json").write_text(json.dumps({"format": 1, "forgejo_servers": wrong}))
            self.assertIn("forgejo_servers", "".join(store_data.problems(self.root)), wrong)

    def test_an_update_merged_without_an_approval_is_ignored(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.approve(sha256=hashlib.sha256(OLD).hexdigest())
            [app] = build.build_catalog_apps()
        self.assertEqual(app["version"], "1")
        self.assertIn("without an approval", err.getvalue())

    def test_an_approved_version_from_elsewhere_is_ignored(self):
        for extra in ({"repo": "mallory/one"}, {"forge": "github.com"}, {"sha256": None}):
            with self.subTest(extra), contextlib.redirect_stderr(io.StringIO()) as err:
                self.approve(**extra)
                [app] = build.build_catalog_apps()
                self.assertEqual(app["version"], "1")
                self.assertIn("::warning::catalog/one-app.json", err.getvalue())
            (self.root / "catalog" / "one-app.json").unlink()
            (self.root / "catalog").rmdir()

    def test_reading_the_licence_again_writes_the_approved_version_to_pins_json(self):
        self.approve()
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(pin_apps.main(["--licenses", "one-app"]), 0)
        pin = json.loads(build.PINS.read_text())["one-app"]
        self.assertEqual((pin["version"], pin["sha256"], pin.get("license")), ("v2", hashlib.sha256(NEW).hexdigest(), None))
        self.assertEqual([*(self.root / "catalog").iterdir(), *(self.root / "pinned").iterdir()], [])
        [app] = build.build_catalog_apps()
        self.assertEqual(app["version"], "v2")

    def test_an_app_without_a_pin_is_left_out(self):
        build.PINS.write_text("{}")
        self.web = {URL: OLD}
        self.assertEqual(build.build_catalog_apps(), [])

    def test_only_naming_an_app_moves_its_pin(self):
        self.pin()
        before = build.PINS.read_text()
        build._official["one-app"] = self.entry("2", URL)
        self.web = {URL: NEW}
        self.assertEqual(pin_apps.main(["--check"]), 0)
        self.assertEqual(build.PINS.read_text(), before)
        pin_apps.main([])
        self.assertEqual(json.loads(build.PINS.read_text())["one-app"]["version"], "1")
        self.assertEqual(pin_apps.main(["one-app"]), 0)
        pin = json.loads(build.PINS.read_text())["one-app"]
        self.assertEqual((pin["version"], pin["sha256"]), ("2", hashlib.sha256(NEW).hexdigest()))


if __name__ == "__main__":
    unittest.main()
