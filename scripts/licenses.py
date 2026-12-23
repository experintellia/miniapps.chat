"""Find an app's licence at the pinned version: its licence file from the .xdc or the source repository.

pin_apps.py uses it. The text is stored in licenses/<app id>.txt and the SPDX id, if the text is a known
licence, in pins.json. Nothing is guessed: with no licence file there is no text and no id.

A licence file alone can't say "only" or "or later", so GPL-type ids have neither (GPL-3.0), as on GitHub.
Stdlib only.
"""
import io
import re
import urllib.error
import urllib.parse
import zipfile

import build_apps as build

NAMES = [f"{stem}{ext}" for stem in ("LICENSE", "LICENCE", "COPYING", "UNLICENSE", "license", "License")
         for ext in ("", ".md", ".txt")]
LICENSE_FILE = re.compile(r"^(un)?licen[cs]e([-._][\w.-]*)?$|^copying([-._][\w.-]*)?$", re.I)

# The first match wins, so texts that quote another licence come before it.
KNOWN = [
    (r"GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3", "AGPL-3.0"),
    (r"GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3", "LGPL-3.0"),
    (r"GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1", "LGPL-2.1"),
    (r"GNU GENERAL PUBLIC LICENSE\s+Version 3", "GPL-3.0"),
    (r"GNU GENERAL PUBLIC LICENSE\s+Version 2", "GPL-2.0"),
    (r"Mozilla Public License,? Version 2\.0", "MPL-2.0"),
    (r"Apache License\s+Version 2\.0", "Apache-2.0"),
    (r"This is free and unencumbered software released into the public domain", "Unlicense"),
    (r"CC0 1\.0 Universal", "CC0-1.0"),
    (r"Attribution-ShareAlike 4\.0 International", "CC-BY-SA-4.0"),
    (r"Attribution 4\.0 International", "CC-BY-4.0"),
    (r"DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE", "WTFPL"),
    (r"Permission is hereby granted, free of charge, to any person obtaining a copy.*"
     r"The above copyright notice and this permission notice", "MIT"),
    (r"Permission to use, copy, modify, and(/or)? distribute this software.*"
     r"provided that the above copyright notice", "ISC"),
    (r"Permission to use, copy, modify, and(/or)? distribute this software", "0BSD"),
    (r"Redistribution and use in source and binary forms.*Neither the name", "BSD-3-Clause"),
    (r"Redistribution and use in source and binary forms", "BSD-2-Clause"),
    (r"This software is provided ['\"‘]as-is['\"’], without any express or implied warranty.*"
     r"must not be misrepresented", "Zlib"),
]


def identify(text: str) -> str | None:
    """The SPDX id of a licence text, or None if it isn't one of the common ones."""
    flat = re.sub(r"[\s>*#]+", " ", text)
    hits = [(m.start(), i, spdx) for i, (pat, spdx) in enumerate(KNOWN)
            if (m := re.search(pat.replace(r"\s+", " "), flat, re.I))]
    # by position: the GPL's own text mentions the AGPL near its end, and the MPL lists the GPL family
    return min(hits)[2] if hits else None


def in_xdc(data: bytes) -> str | None:
    """The licence files at the top of the .xdc, the main one (LICENSE before LICENSE-ASSETS) first."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = sorted((n for n in z.namelist() if LICENSE_FILE.match(n)), key=lambda n: (len(n.rsplit(".", 1)[0]), n))
        texts = [z.read(n).decode("utf-8", errors="replace") for n in names]
    if not texts:
        return None
    return "\n".join([texts[0], *(f"\n===== {n} =====\n\n{t}" for n, t in zip(names[1:], texts[1:]))])


def in_repo(pin: dict) -> str | None:
    """The licence file at the top of the repository, at the pinned version. Raises OSError if the host can't be
    read, so "none" and "couldn't look" stay apart."""
    src = build.release_source(pin)
    if not src:
        return None
    host, repo, tag = src
    ref = urllib.parse.quote(tag)
    base = f"https://raw.githubusercontent.com/{repo}/refs/tags/{ref}/" if host == "github.com" \
        else f"https://{host}/{repo}/raw/tag/{ref}/"
    for name in NAMES:
        try:
            return build.http_get(base + name, accept="*/*").decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    return None


def find(pin: dict, data: bytes) -> tuple[str | None, str | None]:
    """(SPDX id, licence text) of a pinned app; either can be None."""
    text = in_xdc(data) or in_repo(pin)
    if not text or not text.strip():
        return None, None
    return identify(text), "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").strip("\n").split("\n")) + "\n"
