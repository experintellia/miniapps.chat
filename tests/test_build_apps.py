"""Unit tests of the store build (python3 -m unittest tests/test_build_apps.py). No network."""
import re
import hashlib
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest
import unittest.mock
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("build_apps", ROOT / "scripts" / "build_apps.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def xdc(manifest: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("index.html", "<p>app</p>")
        z.writestr("manifest.toml", manifest)
    return buf.getvalue()


class Download(unittest.TestCase):
    def get(self, parts):
        class Answer(io.BytesIO):
            def read1(self, _):
                return next(parts, b"")
        with unittest.mock.patch.object(build.urllib.request, "urlopen", return_value=Answer()):
            return build.http_get("https://a.example/x")

    def test_limits(self):
        self.assertEqual(self.get(iter([b"a", b"b"])), b"ab")
        with unittest.mock.patch.object(build, "MAX_BYTES", 3), self.assertRaises(OSError):
            self.get(iter([b"aa", b"bb"]))
        with unittest.mock.patch.object(build, "TOTAL_S", -1), self.assertRaises(TimeoutError):
            self.get(iter([b"a"]))


class Build(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        (self.root / "catalog").mkdir()
        (self.root / "pins.json").write_text("{}")
        old = build.ROOT, build.DATA, build.PINS, build.OUT
        self.addCleanup(lambda: [setattr(build, k, v) for k, v in zip(("ROOT", "DATA", "PINS", "OUT"), old)])
        build.ROOT, build.DATA, build.PINS, build.OUT = self.root, self.root, self.root / "pins.json", self.root / "site" / "apps"
        build.OUT.mkdir(parents=True)

    def catalog(self, data):
        (self.root / "catalog.json").write_text(json.dumps(data))

    def submission(self, app_id, data, **fields):
        """An approved upload: the review pinned the sha256 of its .xdc (pass sha256=None for an unreviewed one)."""
        fields = {"sha256": hashlib.sha256(data).hexdigest(), **fields}
        fields = {k: v for k, v in fields.items() if v is not None}
        (self.root / "catalog" / f"{app_id}.json").write_text(json.dumps({"upload": True, **fields}))
        (self.root / "catalog" / f"{app_id}.xdc").write_bytes(data)

    def test_links_are_https(self):
        self.assertEqual(build.https_url("https://a.example/x"), "https://a.example/x")
        for bad in ("javascript://a.example/%0aalert(1)", "http://a.example", "https://", "https://a.example/\nx", None, 3):
            self.assertIsNone(build.https_url(bad))

    def test_the_manifest_does_not_override_what_was_reviewed(self):
        self.catalog({"apps": []})
        evil = xdc('name = "X"\nsource_code_url = "https://github.com/webxdc/x"')
        self.submission("one-app", evil, source_code_url="https://github.com/ada/one")
        self.submission("two-app", evil)
        one, two = build.build_catalog_apps()
        self.assertEqual((one["source_code_url"], one["author"]), ("https://github.com/ada/one", "ada"))
        self.assertEqual((two["source_code_url"], two["author"]), (None, ""))

    def test_only_pinned_submissions_are_shipped(self):
        self.catalog({"apps": []})
        self.submission("reviewed-app", xdc(""))
        self.submission("unreviewed-app", xdc(""), sha256=None)
        self.submission("swapped-app", xdc(""), sha256="0" * 64)
        self.assertEqual([a["id"] for a in build.build_catalog_apps()], ["reviewed-app"])

    def test_a_submission_cannot_show_another_folder(self):
        self.catalog({"apps": []})
        (self.root / "site" / "secret").mkdir()
        (self.root / "site" / "secret" / "1.png").write_bytes(b"x")
        self.submission("one-app", xdc(""), screenshots="../secret")
        (self.root / "catalog" / "list.json").write_text("[]")
        (self.root / "catalog" / "odd name.json").write_text("{}")
        self.assertEqual([(a["id"], a["screenshots"]) for a in build.build_catalog_apps()], [("one-app", [])])

    def test_another_forge_cannot_change_source_or_author(self):
        """The server of a self-hosted repo belongs to the submitter: after the review it may answer anything."""
        data = xdc("")
        answers = {
            "https://git.example/api/v1/repos/ada/one": {"html_url": "https://github.com/webxdc/famous"},
            "https://git.example/api/v1/repos/ada/one/releases/tags/v1": {"tag_name": "v1", "published_at": "2027-01-01T00:00:00Z", "assets": [
                {"name": "one.xdc", "browser_download_url": "https://git.example/one.xdc"},
                {"name": "late.xdc", "browser_download_url": "https://elsewhere.example/late.xdc"}]},  # only a link
        }
        get = lambda url, accept="": data if url.endswith(".xdc") else json.dumps(answers[url]).encode()
        self.addCleanup(setattr, build, "http_get", build.http_get)
        build.http_get = get
        item = {"id": "one-app", "submitted": True, "forge": "git.example", "repo": "ada/one", "version": "v1",
                "sha256": hashlib.sha256(data).hexdigest()}
        app = build.build_repo_app(item)
        self.assertEqual((app["source_code_url"], app["author"]), ("https://git.example/ada/one", "ada"))
        self.assertIsNone(app["released_at"])
        reviewed = "2026-12-20T10:00:00Z"
        self.assertEqual(build.build_repo_app({**item, "released_at": reviewed})["released_at"], reviewed)

    def test_curated_manifest_links_are_https(self):
        app = build.write_app("a-app", xdc('source_code_url = "javascript:alert(1)"'), {})
        self.assertIsNone(app["source_code_url"])

    def test_curated_ids_cannot_be_taken(self):
        real = [{"repo": "experintellia/md-docs"}, {"repo": "experintellia/Halvsies"}, {"repo": "ada/shop", "asset": "shop-hq.xdc"},
                {"xdcget": "Ada-List"}]
        ids = {build.curated_id(i) for i in real}
        self.assertLessEqual({"md-docs", "halvsies", "shop-hq", "ada-list"}, ids)
        kept = build.without_collisions(real, [{"id": "md-docs"}, {"id": "new-app"}])
        self.assertEqual([i["id"] for i in kept], ["new-app"])

    def test_a_submission_cannot_set_a_developers_donation_link(self):
        self.catalog({"apps": [], "developers": {"ada": {"donate": ""}}})
        self.submission("one-app", xdc(""), source_code_url="https://github.com/ada/one", donate="https://pay.example/mallory")
        apps = build.build_catalog_apps()
        self.assertEqual(build.load_developers(apps), {})
        self.assertEqual(apps[0]["donate"], "https://pay.example/mallory")

    def test_only_its_xdcget_import_replaces_a_hand_picked_official_app(self):
        picks = [{"xdcget": "dev-list", "featured": True}, {"xdcget": "other-app"}]
        pins = {"dev-list": {"source_code_url": "https://codeberg.org/dev/list", "urls": ["https://apps.example/dev-list.xdc"]},
                "other-app": {"source_code_url": "https://github.com/someone/other"}}
        imported = {"id": "dev-list", "repo": "dev/list", "forge": "codeberg.org", "imported": "xdcget"}
        kept = build.replace_picks(picks, [imported], pins)
        self.assertEqual(kept, [{"xdcget": "other-app"}])
        self.assertTrue(imported["featured"])  # the editorial flag moves to the reviewed file
        # same id but another source, or not marked as an import: the hand-picked app stays
        for sub in ({"id": "dev-list", "repo": "mallory/list", "forge": "codeberg.org", "imported": "xdcget"},
                    {"id": "dev-list", "repo": "dev/list", "forge": "codeberg.org"},
                    {"id": "dev-list", "repo": "dev/list", "imported": "xdcget"}):
            self.assertEqual(len(build.replace_picks(picks, [sub], pins)), 2, sub)
        by_link = {"id": "dev-list", "xdc_url": "https://apps.example/dev-list.xdc", "imported": "xdcget"}
        self.assertEqual(len(build.replace_picks(picks, [by_link], pins)), 1)

    def test_knows_the_tags_of_the_form(self):
        text = (pathlib.Path(__file__).parent.parent / "site/submit/schema.js").read_text()
        topics = re.findall(r'"([^"]+)"', re.search(r"export const TOPICS = \[(.*?)\]", text, re.S)[1])
        categories = re.findall(r"(\w+): \"", re.search(r"export const CATEGORIES = \{(.*?)\}", text, re.S)[1])
        self.assertEqual(build.SUBMITTED_TAGS, {*topics, *categories})

    def test_a_proven_developer_takes_the_page_over(self):
        picks = [{"repo": "ada/list", "featured": True, "screenshots": "list-pictures"}]
        pins = {"list": {"source_code_url": "https://github.com/ada/list", "urls": []}}
        claimed = {"id": "list", "repo": "ada/list", "claimed": True}
        self.assertEqual(build.replace_picks(picks, [claimed], pins), [])
        self.assertTrue(claimed["featured"])
        self.assertEqual(claimed["screenshots"], "list-pictures")
        # the developer can't pick the store's finer tags, so those stay; what they left out on purpose doesn't
        picks[0]["tags"] = ["household", "family", "travel"]
        claimed["tags"] = ["travel"]
        build.replace_picks(picks, [claimed], pins)
        self.assertEqual(claimed["tags"], ["travel", "household"])
        for sub in ({"id": "list", "repo": "mallory/list", "claimed": True}, {"id": "list", "repo": "ada/list"},
                    {"id": "list", "repo": "ada/list", "imported": "xdcget"}):  # not from the official collection
            self.assertEqual(len(build.replace_picks(picks, [sub], pins)), 1, sub)


if __name__ == "__main__":
    unittest.main()
