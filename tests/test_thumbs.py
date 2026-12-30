"""Small icons for the lists (python3 -m unittest discover -s tests -p 'test_*.py'). Needs Pillow."""
import io
import pathlib
import sys
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_apps as build  # noqa: E402


@unittest.skipIf(build.Image is None, "Pillow is not installed")
class Thumbs(unittest.TestCase):
    def icon(self, size, mode="RGB", fmt="PNG"):
        img = build.Image.effect_noise(size, 80).convert(mode)
        out = io.BytesIO()
        img.save(out, fmt)
        return out.getvalue()

    def test_large_icon_gets_a_small_copy(self):
        icon = self.icon((512, 256))
        with build.Image.open(io.BytesIO(build.make_thumb(icon))) as thumb:
            self.assertEqual((thumb.format, thumb.size), ("WEBP", (192, 96)))

    def test_transparency_stays(self):
        buf = io.BytesIO()
        img = build.Image.effect_noise((400, 400), 80).convert("RGBA")
        img.putalpha(0)
        img.save(buf, "PNG")
        with build.Image.open(io.BytesIO(build.make_thumb(buf.getvalue()))) as thumb:
            self.assertEqual(thumb.convert("RGBA").getpixel((5, 5))[3], 0)

    def test_no_copy_without_gain_or_for_a_broken_icon(self):
        buf = io.BytesIO()
        build.Image.new("1", (8, 8)).save(buf, "PNG", optimize=True)
        with mock.patch("sys.stderr"):
            self.assertIsNone(build.make_thumb(buf.getvalue()[:40]))
            self.assertIsNone(build.make_thumb(b"<html>not an icon"))
        with mock.patch.object(build.Image.Image, "save", lambda self, f, *a, **k: f.write(b"x" * 99)):
            self.assertIsNone(build.make_thumb(buf.getvalue()))

    def test_without_pillow_there_are_no_small_icons(self):
        with mock.patch.object(build, "Image", None):
            self.assertIsNone(build.make_thumb(b"anything"))


if __name__ == "__main__":
    unittest.main()
