"""The small page per app that chats preview (python3 -m unittest discover -s tests -p 'test_*.py')."""
import io
import os
import pathlib
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import app_pages as pages  # noqa: E402

BASE = "https://social.example/store/"
APP = {"id": "one-app", "name": "One App", "subtitle": "Does one thing", "description": "Long text.", "icon": "apps/one-app.png"}


class Tags(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.meta, self.links, self.title, self._in_title = {}, [], "", False
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta":
            self.meta[attrs.get("property") or attrs.get("name")] = attrs.get("content")
        if tag == "a":
            self.links.append(attrs["href"])
        self._in_title = tag == "title"

    def handle_data(self, data):
        if self._in_title:
            self.title += data
            self._in_title = False


class Page(unittest.TestCase):
    def test_has_the_apps_own_name_text_and_icon(self):
        t = Tags(pages.page(APP, "app/one-app/preview.jpg", BASE, "My store"))
        self.assertEqual(t.title, "One App · My store")
        for key, value in {"og:title": "One App", "og:description": "Does one thing", "description": "Does one thing",
                           "og:site_name": "My store", "og:url": BASE + "app/one-app/",
                           "og:image": BASE + "app/one-app/preview.jpg"}.items():
            self.assertEqual(t.meta[key], value)
        self.assertEqual(t.links, ["../../#app/one-app"])

    def test_without_deploy_settings_no_name_or_address_is_made_up(self):
        t = Tags(pages.page(APP, "apps/one-app.png"))
        self.assertEqual(t.title, "One App")
        self.assertNotIn("og:site_name", t.meta)
        self.assertNotIn("og:url", t.meta)
        self.assertEqual(t.meta["og:image"], "../../apps/one-app.png")

    def test_texts_from_apps_cannot_add_html(self):
        evil = '"><script>alert(1)</script>'
        text = pages.page({**APP, "name": evil, "subtitle": evil}, None, BASE, evil)
        self.assertEqual(text.count("<script>"), 1)
        self.assertEqual(Tags(text).meta["og:title"], evil)

    def test_without_a_subtitle_the_first_sentence_is_used(self):
        self.assertEqual(pages.short_description({"subtitle": "", "description": "Draw\ntogether. And more."}), "Draw together")


class Write(unittest.TestCase):
    def test_writes_a_page_per_app_and_drops_old_ones(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"STORE_BASE_URL": BASE.rstrip("/"), "STORE_NAME": ""}):
            site = pathlib.Path(tmp)
            (site / "app" / "gone").mkdir(parents=True)
            (site / "apps").mkdir()
            (site / "apps" / "one-app.png").write_bytes(b"not a picture")
            pages.write([APP, {**APP, "id": "no-icon", "icon": None}], site)
            self.assertEqual(sorted(p.name for p in (site / "app").iterdir()), ["no-icon", "one-app"])
            t = Tags((site / "app" / "one-app" / "index.html").read_text())
            self.assertEqual(t.meta["og:url"], BASE + "app/one-app/")
            self.assertEqual(t.meta["og:image"], BASE + "apps/one-app.png")  # the odd icon as it is
            self.assertNotIn("og:image", Tags((site / "app" / "no-icon" / "index.html").read_text()).meta)

    @unittest.skipIf(pages.Image is None, "Pillow is not installed")
    def test_preview_image_is_a_square_jpeg_on_white(self):
        icon = io.BytesIO()
        pages.Image.new("RGBA", (64, 32), (0, 0, 0, 0)).save(icon, "PNG")
        with pages.Image.open(io.BytesIO(pages.preview_image(icon.getvalue()))) as img:
            self.assertEqual((img.format, img.size, img.getpixel((256, 256))), ("JPEG", (512, 512), (255, 255, 255)))

    @unittest.skipIf(pages.Image is None, "Pillow is not installed")
    def test_store_picture_needs_enough_sharp_icons(self):
        with tempfile.TemporaryDirectory() as tmp:
            site = pathlib.Path(tmp)
            for name, size in (("big.png", 200), ("small.png", 64)):
                pages.Image.new("RGB", (size, size), "red").save(site / name)
            with pages.Image.open(io.BytesIO(pages.store_picture([{"icon": "big.png"}] * 18, site))) as img:
                self.assertEqual((img.format, img.size), ("JPEG", (1200, 630)))
            self.assertIsNone(pages.store_picture([{"icon": "big.png"}] * 17 + [{"icon": "small.png"}, {"icon": None}], site))


if __name__ == "__main__":
    unittest.main()
