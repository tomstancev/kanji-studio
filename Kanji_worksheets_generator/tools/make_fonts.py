#!/usr/bin/env python3
"""Create static Noto Sans JP instances (TrueType outlines) from the variable font.

pdf-lib embeds and subsets static TrueType fonts reliably, so the app ships
fonts/NotoSansJP-Regular.ttf (wght 400) and fonts/NotoSansJP-Bold.ttf (wght 700).
Usage: python tools/make_fonts.py [sources-dir]
"""
import shutil
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tools" / ".sources"
OUT = ROOT / "fonts"

INSTANCES = [("Regular", 400), ("Bold", 700)]


def set_names(font, style, weight):
    family = "Noto Sans JP"
    full = f"{family} {style}"
    ps = f"NotoSansJP-{style}"
    name = font["name"]
    for rec in list(name.names):
        if rec.nameID in (1, 2, 3, 4, 6, 16, 17):
            name.removeNames(nameID=rec.nameID)
    for nid, value in ((1, family), (2, "Bold" if weight == 700 else "Regular"),
                       (3, f"2.004;GOOG;{ps}"), (4, full), (6, ps)):
        name.setName(value, nid, 3, 1, 0x409)
        name.setName(value, nid, 1, 0, 0)
    os2 = font["OS/2"]
    os2.usWeightClass = weight
    os2.fsSelection = (os2.fsSelection & ~0b1100001) | (0b100000 if weight == 700 else 0b1000000)
    font["head"].macStyle = 1 if weight == 700 else 0


def main():
    OUT.mkdir(exist_ok=True)
    for style, weight in INSTANCES:
        vf = TTFont(SRC / "NotoSansJP-VF.ttf")
        static = instancer.instantiateVariableFont(vf, {"wght": weight}, inplace=False)
        for tag in ("STAT", "MVAR", "HVAR", "avar", "fvar", "gvar"):
            if tag in static:
                del static[tag]
        set_names(static, style, weight)
        # Pad every glyph to 4 bytes. The variable font ships unpadded (odd-length)
        # glyphs; fontkit's subsetter (used by pdf-lib) concatenates glyphs and
        # writes a short 'loca' (offset / 2), which corrupts glyphs after any
        # odd-length one. 4-byte padding keeps every subset offset even.
        static["glyf"].padding = 4
        dest = OUT / f"NotoSansJP-{style}.ttf"
        static.save(dest)
        print(f"{dest.relative_to(ROOT)}: {dest.stat().st_size / 1e6:.1f} MB")
    shutil.copy(SRC / "NotoSansJP-OFL.txt", OUT / "OFL.txt")


if __name__ == "__main__":
    main()
