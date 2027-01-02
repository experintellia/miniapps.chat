"""The store's own icon from the app data. Run: python3 -m unittest discover -s tests"""
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import store_data
import store_icon

try:
    from PIL import Image
except ImportError:
    Image = None


@unittest.skipIf(Image is None, "Pillow is not installed")
class StoreIcon(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data, self.site = pathlib.Path(tmp.name) / "data", pathlib.Path(tmp.name) / "site"
        self.data.mkdir()
        (self.site / "icons").mkdir(parents=True)

    def icon(self, size, color=(255, 0, 0, 255), fmt="PNG"):
        Image.new("RGBA", size, color).save(self.data / "icon.png", fmt)

    def test_every_size(self):
        self.icon((600, 600))
        self.assertTrue(store_icon.write(self.data, self.site))
        for name, px in store_icon.SIZES.items():
            with Image.open(self.site / "icons" / name) as img:
                self.assertEqual((img.size, img.convert("RGB").getpixel((5, 5))), ((px, px), (255, 0, 0)))

    def test_see_through_parts_are_white_except_in_the_browser_tab(self):
        self.icon((512, 512), (0, 0, 0, 0))
        store_icon.write(self.data, self.site)
        with Image.open(self.site / "icons" / "apple-touch-icon.png") as img:
            self.assertEqual((img.mode, img.getpixel((0, 0))), ("RGB", (255, 255, 255)))
        with Image.open(self.site / "icons" / "favicon.png") as img:
            self.assertEqual(img.getpixel((0, 0))[3], 0)

    def test_without_one_nothing_changes(self):
        self.assertFalse(store_icon.write(self.data, self.site))
        self.assertEqual(list((self.site / "icons").iterdir()), [])

    def test_what_is_refused(self):
        for size in ((511, 511), (600, 512), (4097, 4097)):
            self.icon(size)
            self.assertIn("square", store_data.icon_problem(self.data / "icon.png"))
        (self.data / "icon.png").write_bytes(b"<html>")
        self.assertIn("PNG", store_data.icon_problem(self.data / "icon.png"))
        with self.assertRaises(ValueError):
            store_icon.write(self.data, self.site)

    def test_the_default_icons_have_the_right_sizes(self):
        for name, px in store_icon.SIZES.items():
            with Image.open(store_data.ROOT / "site" / "icons" / name) as img:
                self.assertEqual(img.size, (px, px))
