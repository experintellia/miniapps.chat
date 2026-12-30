"""One small static page per app, site/app/<id>/, so a shared link previews as that app.

Messengers build a link preview from the <meta> tags of the page itself. They don't run its scripts
and never see the part after #, so for them every #app/<id> link is the same store page. These pages
carry the app's own name, short description and icon, and send people on to #app/<id> in the store.

STORE_NAME and STORE_BASE_URL come from the deploy settings. Without them the tags that need them
are left out, or have a relative address. build_apps.py calls write().

It also makes site/app/store.jpg, the picture for links to the store itself: a few of its app icons.
set_store_name.py puts that into the tags of index.html.
"""
import html
import io
import os
import pathlib
import shutil
import sys
import urllib.parse

try:
    from PIL import Image, ImageDraw, ImageOps
except ImportError:
    Image = None

PREVIEW_PX = 512  # WhatsApp wants at least 300 px, Apple at least 150 px

PAGE = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>{title}</title>
{tags}
</head>
<body>
  <p><a href="{target}">Open {name} in the store</a></p>
  <script>location.replace(document.querySelector("a").href);</script>
</body>
</html>
"""


def short_description(app: dict) -> str:
    """The same line the store shows under the name (subtitleOf in app.js)."""
    text = app.get("subtitle") or app.get("description", "").split(". ")[0]
    return " ".join(text.split())


def preview_image(icon: bytes) -> bytes | None:
    """The icon as a square JPEG, or None if that fails (or there is no Pillow). Some messengers don't
    show WebP or tiny pictures, and turn transparent parts black."""
    if Image is None:
        return None
    try:
        with Image.open(io.BytesIO(icon), formats=("PNG", "JPEG", "WEBP", "GIF")) as src:
            img = ImageOps.contain(ImageOps.exif_transpose(src).convert("RGBA"), (PREVIEW_PX, PREVIEW_PX), Image.Resampling.LANCZOS)
            square = Image.new("RGBA", (PREVIEW_PX, PREVIEW_PX), "white")
            square.alpha_composite(img, ((PREVIEW_PX - img.width) // 2, (PREVIEW_PX - img.height) // 2))
            out = io.BytesIO()
            square.convert("RGB").save(out, "JPEG", quality=88, optimize=True)
    except Exception as e:  # icons come from the apps; an odd one is linked as it is
        print(f"  no preview image: {e}", file=sys.stderr)
        return None
    return out.getvalue()


def store_picture(apps: list[dict], site: pathlib.Path) -> bytes | None:
    """18 app icons on 1200 x 630 px, the usual size for a wide preview: editor's picks and Polished apps,
    then other apps, but no other games (their icons are often brands). Only icons large enough to be sharp. None if there are too few of them (or there is no Pillow)."""
    if Image is None:
        return None
    size, gap, columns, rows = 160, 32, 6, 3
    icons = []
    chosen = [a for a in apps if a.get("featured") or a.get("polished")]
    for app in chosen + [a for a in apps if a not in chosen and a.get("category") != "game"]:
        if not app["icon"] or (app.get("edition") and not app["edition"].get("main")):
            continue
        try:
            with Image.open(site / app["icon"]) as src:
                if min(src.size) < size:
                    continue
                img = src.convert("RGBA")
        except Exception:  # an odd icon
            continue
        tile = Image.new("RGBA", (size, size), "white")
        img = ImageOps.contain(img, (size, size), Image.Resampling.LANCZOS)
        tile.alpha_composite(img, ((size - img.width) // 2, (size - img.height) // 2))
        icons.append(tile)
        if len(icons) == columns * rows:
            break
    if len(icons) < columns * rows:
        return None
    # rounded corners, drawn larger and scaled down to be smooth
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=36 * 4, fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    picture = Image.new("RGB", (1200, 630), "#1d3557")  # the background of the store's icon
    left = (picture.width - columns * size - (columns - 1) * gap) // 2
    top = (picture.height - rows * size - (rows - 1) * gap) // 2
    for i, tile in enumerate(icons):
        picture.paste(tile, (left + i % columns * (size + gap), top + i // columns * (size + gap)), mask)
    out = io.BytesIO()
    picture.save(out, "JPEG", quality=85, optimize=True)
    return out.getvalue()


def page(app: dict, image: str | None, base: str = "", store: str = "") -> str:
    """The HTML of an app's page. image: path of the preview image below site/."""
    slug = urllib.parse.quote(app["id"], safe="")
    text = short_description(app)
    tags = [("name", "description", text), ("property", "og:type", "website"), ("property", "og:title", app["name"]),
            ("property", "og:description", text), ("name", "twitter:card", "summary")]
    if store:
        tags.append(("property", "og:site_name", store))
    if base:
        tags.append(("property", "og:url", f"{base}app/{slug}/"))
    if image:
        tags.append(("property", "og:image", (base or "../../") + urllib.parse.quote(image)))
        tags.append(("property", "og:image:alt", f"Icon of {app['name']}"))
    lines = [f'  <meta {kind}="{key}" content="{html.escape(value)}">' for kind, key, value in tags if value]
    if image:
        lines += [f'  <link rel="{rel}" href="../../{urllib.parse.quote(image)}">' for rel in ("icon", "apple-touch-icon")]
    return PAGE.format(title=html.escape(f"{app['name']} · {store}" if store else app["name"]), tags="\n".join(lines),
                       name=html.escape(app["name"]), target=f"../../#app/{slug}")


def write(apps: list[dict], site: pathlib.Path) -> None:
    """Write site/app/<id>/ for every app, and drop the pages of apps that are no longer listed."""
    base = os.environ.get("STORE_BASE_URL", "").strip()
    if base and not base.endswith("/"):
        base += "/"
    store = " ".join(os.environ.get("STORE_NAME", "").split())
    shutil.rmtree(site / "app", ignore_errors=True)
    for app in apps:
        folder = site / "app" / app["id"]
        folder.mkdir(parents=True)
        image = app["icon"]
        jpeg = preview_image((site / image).read_bytes()) if image else None
        if jpeg:
            image = f"app/{app['id']}/preview.jpg"
            (site / image).write_bytes(jpeg)
        (folder / "index.html").write_text(page(app, image, base, store), encoding="utf-8")
    picture = store_picture(apps, site)
    if picture:
        (site / "app").mkdir(exist_ok=True)
        (site / "app" / "store.jpg").write_bytes(picture)
    print(f"{len(apps)} app pages for link previews")
