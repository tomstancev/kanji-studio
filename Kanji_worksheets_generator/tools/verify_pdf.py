#!/usr/bin/env python3
"""Independent verification of exported worksheet PDFs (uses PyMuPDF, not the app's code).

Checks, for each PDF given:
  1. page: MediaBox/CropBox exactly A4 (210 x 297 mm), no rotation, PrintScaling /None
  2. vector geometry: every writing cell (stroked #475569 square) is 10.000 x 10.000 mm,
     224 cells, columns of 4 cells tiled at an exact 10 mm pitch, inside the page margins
  3. raster ("print") geometry: the page is rendered at 1200 dpi exactly as a printer at
     100 % would, and the distance between the centres of the cell border lines is
     measured in pixels and converted back to millimetres
  4. fonts: all fonts embedded (no Type3, no unembedded fonts)
  5. text: the expected kanji, furigana and English translations are present
Usage: python tools/verify_pdf.py file.pdf [...] [--kanji 日月火水木金土山] [--png out.png]
"""
from __future__ import annotations

import argparse
import re
import sys

import pymupdf

MM = 72 / 25.4
GRID = (0x47 / 255, 0x55 / 255, 0x69 / 255)


def close(a, b, tol):
    return abs(a - b) <= tol


def vector_cells(page):
    cells = []
    for d in page.get_drawings():
        col = d.get("color")
        if d.get("type") != "s" or not col or not all(close(c, g, 0.003) for c, g in zip(col, GRID)):
            continue
        for item in d["items"]:
            if item[0] == "re":
                r = item[1]
                if close(r.width, 10 * MM, 1) and close(r.height, 10 * MM, 1):
                    cells.append((r, d.get("width")))
    return cells


def raster_cell_size(page, cells, dpi=1200):
    """Render a strip through one column and measure line-centre distances in pixels."""
    # first column of the first card (top-left-most cells)
    cells = sorted(cells, key=lambda c: (round(c[0].x0, 2), c[0].y0))
    col_x0 = cells[0][0].x0
    column = [c[0] for c in cells if close(c[0].x0, col_x0, 0.01)][:4]
    top, bottom = column[0].y0, column[-1].y1
    clip = pymupdf.Rect(col_x0 - 3, top - 3, col_x0 + 10 * MM + 3, bottom + 3)
    zoom = dpi / 72
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, colorspace=pymupdf.csGRAY, alpha=False)
    w, h, s = pix.width, pix.height, pix.samples

    def darkness_profile(axis, at):
        if axis == "x":  # scan along x at row `at`
            return [255 - s[at * w + x] for x in range(w)]
        return [255 - s[y * w + at] for y in range(h)]

    def line_centres(profile, threshold=60):
        centres, run = [], []
        for i, v in enumerate(profile):
            if v >= threshold:
                run.append((i, v))
            elif run:
                tot = sum(v for _, v in run)
                centres.append(sum(i * v for i, v in run) / tot)
                run = []
        if run:
            tot = sum(v for _, v in run)
            centres.append(sum(i * v for i, v in run) / tot)
        return centres

    px_per_mm = dpi / 25.4
    # horizontal: scan a row through the middle of the first cell, avoiding the dashed guide
    row = int(((column[0].y0 + column[0].y1) / 2 + 10 * MM * 0.2 - clip.y0) * zoom)
    xs = line_centres(darkness_profile("x", row))
    # vertical: scan a column at 1/4 cell width (away from the dashed centre guide)
    colpx = int((col_x0 + 10 * MM * 0.25 - clip.x0) * zoom)
    ys = line_centres(darkness_profile("y", colpx))
    width_mm = (xs[-1] - xs[0]) / px_per_mm if len(xs) >= 2 else None
    pitches = [(b - a) / px_per_mm for a, b in zip(ys, ys[1:])]
    return width_mm, pitches, len(xs), len(ys)


def check(path, expect_kanji=None, png=None, hide=()):
    doc = pymupdf.open(path)
    errors, info = [], []
    if doc.page_count != 1:
        errors.append(f"{doc.page_count} pages (expected 1)")
    page = doc[0]
    mb, cb = page.mediabox, page.cropbox
    w_mm, h_mm = mb.width / MM, mb.height / MM
    info.append(f"page {w_mm:.3f} x {h_mm:.3f} mm, rotation {page.rotation}")
    if not (close(w_mm, 210, 0.005) and close(h_mm, 297, 0.005)):
        errors.append(f"page is {w_mm:.3f} x {h_mm:.3f} mm, not A4")
    if mb != cb:
        errors.append("CropBox differs from MediaBox")
    if page.rotation:
        errors.append("page rotated")
    cat = doc.pdf_catalog()
    vp = doc.xref_get_key(cat, "ViewerPreferences")
    vp_text = doc.xref_object(int(vp[1].split()[0])) if vp[0] == "xref" else vp[1]
    print_scaling = "/PrintScaling /None" in vp_text.replace("/PrintScaling/None", "/PrintScaling /None")
    info.append(f"PrintScaling /None: {print_scaling}")
    if not print_scaling:
        errors.append("PrintScaling /None not set")

    cells = vector_cells(page)
    sizes = [v for r, _ in cells for v in (r.width / MM, r.height / MM)]
    info.append(f"vector cells: {len(cells)}; size {min(sizes):.6f}..{max(sizes):.6f} mm; line width {cells[0][1] if cells else '-'} pt")
    if len(cells) != 224:
        errors.append(f"{len(cells)} cells (expected 224)")
    if any(not close(v, 10, 0.0005) for v in sizes):
        errors.append("a cell is not 10.000 mm")
    cols = sorted({round(r.x0, 3) for r, _ in cells})
    info.append(f"columns: {len(cols)}; column pitch {((cols[1] - cols[0]) / MM) if len(cols) > 1 else 0:.3f} mm")
    xs = [r.x0 for r, _ in cells] + [r.x1 for r, _ in cells]
    ys = [r.y0 for r, _ in cells] + [r.y1 for r, _ in cells]
    info.append(f"grid extent: x {min(xs) / MM:.2f}..{max(xs) / MM:.2f} mm, y {min(ys) / MM:.2f}..{max(ys) / MM:.2f} mm")
    # every drawing must sit inside the page with at least 5 mm to the paper edge
    ink = pymupdf.Rect()
    for d in page.get_drawings():
        ink |= d["rect"]
    for b in page.get_text("dict")["blocks"]:
        ink |= pymupdf.Rect(b["bbox"])
    margins = (ink.x0 / MM, (mb.width - ink.x1) / MM, ink.y0 / MM, (mb.height - ink.y1) / MM)
    info.append("ink margins L/R/T/B: " + " / ".join(f"{m:.2f}" for m in margins) + " mm")
    if min(margins) < 5:
        errors.append(f"content closer than 5 mm to the paper edge ({min(margins):.2f} mm)")

    if cells:
        width_mm, pitches, nx, ny = raster_cell_size(page, cells)
        info.append(f"raster @1200 dpi: cell width {width_mm:.4f} mm; row pitches " + ", ".join(f"{p:.4f}" for p in pitches) + " mm")
        if width_mm is None or not close(width_mm, 10, 0.03) or len(pitches) != 4 or any(not close(p, 10, 0.03) for p in pitches):
            errors.append("raster measurement differs from 10 mm")

    fonts = page.get_fonts(full=True)
    bad = [f for f in fonts if f[2] == "Type3" or f[1] in ("n/a", "")]
    info.append("fonts: " + ", ".join(sorted({f"{f[3]} ({f[1]}, {f[2]})" for f in fonts})))
    if bad:
        errors.append(f"unembedded/Type3 fonts: {bad}")

    text = page.get_text()
    if expect_kanji:
        missing = [k for k in expect_kanji if k not in text]
        info.append(f"kanji present: {''.join(k for k in expect_kanji if k in text)}")
        if missing:
            errors.append(f"kanji missing from text: {''.join(missing)}")
    labels = text.count("例1：") + text.count("例2：")
    english = len(re.findall(r"—\s+[A-Z][^\n]+", text))  # "— English" (also with a tick box between)
    kana_runs = len(re.findall(r"[ぁ-ゖ]{1,8}", text))
    info.append(f"example labels: {labels}; English translations: {english}; kana runs (incl. furigana): {kana_runs}")
    if not hide:
        if labels != 8 or english != 8:
            errors.append("expected 8 examples with English translations")
    else:  # --hide: the first character after each label tells which part is printed
        alone = len(re.findall(r"例[12]：\s*[A-Za-z0-9\"'“‘]", text))
        want = (0, 0) if len(hide) == 2 else (8, 8 if "sentence" in hide else 0)
        info.append(f"hidden: {', '.join(sorted(hide))}; lines with the English only: {alone}")
        if (labels, alone) != want or english:
            errors.append(f"hidden parts: {labels} labels, {alone} English-only lines, {english} full lines; expected {want[0]}, {want[1]}, 0")
    if png:
        page.get_pixmap(dpi=110).save(png)
    return errors, info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdfs", nargs="+")
    ap.add_argument("--kanji", default=None)
    ap.add_argument("--png", default=None)
    ap.add_argument("--hide", default="", help="parts turned off on the sheets: sentence,translation")
    a = ap.parse_args()
    hide = {h for h in a.hide.split(",") if h}
    if hide - {"sentence", "translation"}:
        ap.error("--hide takes sentence and/or translation")
    failed = 0
    for p in a.pdfs:
        errors, info = check(p, a.kanji, a.png, hide)
        print(f"{'PASS' if not errors else 'FAIL'}  {p}")
        for line in info:
            print(f"      {line}")
        for e in errors:
            print(f"   !! {e}")
        failed += bool(errors)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
