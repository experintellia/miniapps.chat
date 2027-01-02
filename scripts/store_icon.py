#!/usr/bin/env python3
"""Give the store its own icon: icon.png from the app data, in every size the store needs.

The deploy runs this. Without an icon.png in the data, the store keeps the icons in site/icons/ (drawn from
docs/icon.svg). store_data.py checks the file: a square PNG of at least 512 by 512 pixels. Needs Pillow. Usage:

  python3 scripts/store_icon.py [site folder]
"""
import pathlib
import sys

import store_data

SIZES = {"icon-512.png": 512, "icon-192.png": 192, "apple-touch-icon.png": 180, "favicon.png": 96}


def write(data: pathlib.Path, site: pathlib.Path) -> bool:
    """Whether the data has an icon. Raises ValueError if it can't be used."""
    source = data / "icon.png"
    if problem := store_data.icon_problem(source):
        raise ValueError(problem)
    if not source.exists():
        return False
    from PIL import Image
    with Image.open(source, formats=["PNG"]) as img:
        picture = img.convert("RGBA")
    for name, px in SIZES.items():
        small = picture.resize((px, px), Image.Resampling.LANCZOS)
        if name != "favicon.png":  # phones cut these to their own shape, and iOS turns see-through parts black
            small = Image.alpha_composite(Image.new("RGBA", small.size, "white"), small).convert("RGB")
        small.save(site / "icons" / name, optimize=True)
    return True


if __name__ == "__main__":
    folder = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else store_data.ROOT / "site"
    try:
        own = write(store_data.find(), folder)
    except (ValueError, OSError) as e:
        sys.exit(f"icon.png in the app data: {e}")
    print("store icon: icon.png from the app data" if own else "store icon: the default, the app data has no icon.png")
