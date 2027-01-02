"""Find an app's licence at the pinned version: its licence file from the .xdc or the source repository.

pin_apps.py uses it. The text is stored in licenses/<app id>.txt and the SPDX id, if the text is a known
licence, in pins.json. Nothing is guessed: with no licence file there is no text and no id, and a file that
adds terms of its own to a known licence gets no id.

A licence file alone can't say "only" or "or later", so GPL-type ids have neither (GPL-3.0), as on GitHub.
Stdlib only.
"""
import http.client
import io
import re
import urllib.error
import urllib.parse
import zipfile

import build_apps as build

NAMES = [f"{stem}{ext}" for stem in ("LICENSE", "LICENCE", "COPYING", "UNLICENSE", "license", "License")
         for ext in ("", ".md", ".txt")]
# the app's own licence, and files like LICENSE-ASSETS.txt that cover only a part of it
MAIN_FILE = re.compile(r"^((un)?licen[cs]e|copying)(\.md|\.txt)?$", re.I)
PART_FILE = re.compile(r"^(licen[cs]e|copying)[-_][\w.-]*$", re.I)
NOT_TEXT = re.compile(r"\.(js|css|json|html?|png|jpe?g|svg|gif|webp)$", re.I)

# Words in front of a licence text, or a clause inside it, that make it something else than that licence.
OTHER_TERMS = re.compile(r"commons clause|non-?commercial|commercially|proprietary|third[- ]party|bundled|may not"
                         r"|no redistribution|not permitted|without (written )?permission", re.I)
OTHER_CLAUSE = re.compile(r"commons clause|all advertising materials", re.I)


class NotChecked(OSError):
    """The licence couldn't be looked up, which is not the same as "the app has none"."""


# The first match wins, so texts that quote another licence come before it.
KNOWN = [
    (r"GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3", "AGPL-3.0"),
    (r"GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3", "LGPL-3.0"),
    (r"GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1", "LGPL-2.1"),
    (r"GNU GENERAL PUBLIC LICENSE\s+Version 3", "GPL-3.0"),
    (r"GNU GENERAL PUBLIC LICENSE\s+Version 2", "GPL-2.0"),
    (r"EUROPEAN UNION PUBLIC LICENCE v\. ?1\.2", "EUPL-1.2"),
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
    """The SPDX id of a licence text, or None if it isn't one of the common ones, or has other terms too."""
    flat = re.sub(r"[\s>*#=]+", " ", text)
    hits = [(m.start(), i, spdx) for i, (pat, spdx) in enumerate(KNOWN)
            if (m := re.search(pat.replace(r"\s+", " "), flat, re.I))]
    if not hits or OTHER_CLAUSE.search(flat):
        return None
    # by position: the GPL's own text mentions the AGPL near its end, and the MPL lists the GPL family
    start, _, spdx = min(hits)
    return None if OTHER_TERMS.search(flat[:start]) else spdx


def in_xdc(data: bytes) -> tuple[str | None, dict[str, str]]:
    """The app's licence file at the top of the .xdc, and the files there that cover parts of it, by name."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = sorted(n for n in z.namelist() if not NOT_TEXT.search(n))
        main = [n for n in names if MAIN_FILE.match(n)]
        texts = {n: z.read(n).decode("utf-8", errors="replace") for n in main[:1] + [n for n in names if PART_FILE.match(n)]}
    return (texts.pop(main[0]) if main else None), texts


def in_repo(pin: dict) -> str | None:
    """The licence file at the top of the repository the app was released from, at the pinned version."""
    src = build.release_repo(pin, build.DATA)
    if not src:
        raise NotChecked("no release on GitHub or one of the store's Forgejo servers to look at")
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
    # nothing found: only "none" if the repository and the tag still exist
    refs = build.http_get(f"https://{host}/{repo}.git/info/refs?service=git-upload-pack", accept="*/*")
    if not re.search(rb" refs/tags/" + re.escape(tag.encode()) + rb"[\n^]", refs):
        raise NotChecked(f"{host}/{repo} has no tag {tag} any more")
    return None


def find(pin: dict, data: bytes) -> tuple[str | None, str | None]:
    """(SPDX id, licence text) of a pinned app; either can be None. Raises NotChecked if it couldn't look."""
    text, parts = in_xdc(data)
    if not (text or "").strip():
        try:
            text = in_repo(pin)
        except (OSError, http.client.HTTPException) as e:
            raise NotChecked(str(e) or repr(e)) from e
    blocks = [text] if (text or "").strip() else []
    blocks += [f"===== {name} =====\n\n{part}" for name, part in parts.items()]
    if not blocks:
        return None, None
    lines = "\n\n\n".join(b.replace("\r\n", "\n").strip("\n") for b in blocks).split("\n")
    return identify(text or ""), "\n".join(line.rstrip() for line in lines) + "\n"
