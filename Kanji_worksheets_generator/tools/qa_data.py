#!/usr/bin/env python3
"""Data QA: re-checks the shipped data (data/) against the original sources (tools/.sources).

For the 1,000 most frequent kanji (KANJIDIC2 newspaper ranking) and the common 1-4 kanji words
in tools/qa/lists.json it verifies:
  * readings: every on/kun reading shown is in KANJIDIC2 or the official jōyō table, on in
    katakana and kun in hiragana; stroke counts; meanings; one-kanji headwords exist in JMdict
  * example sentences: the Japanese text equals the Tatoeba sentence with that id, the English
    is one of the English sentences Tatoeba links to it, the furigana equal Tatoeba's
    transcription, and the sentence contains (and bolds) the practised kanji or word
  * furigana plausibility: each one-kanji reading is a known reading of that kanji (allowing
    sound changes such as rendaku and small っ); group readings must be a JMdict word reading
    or split into known readings
  * words: reading and gloss come from a JMdict entry for that form; each example contains the
    word, and the furigana over the word spell its reading

Usage: .venv/bin/python tools/qa_data.py            (writes tools/qa/data-report.json)
"""
from __future__ import annotations

import bz2
import collections
import gzip
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / ".sources"
DATA = ROOT / "data"
OUT = ROOT / "tools" / "qa"

sys.path.insert(0, str(ROOT / "tools"))
from build_data import load_joyo, kata_to_hira, is_kanji  # noqa: E402
from furigana_check import FuriganaChecker  # noqa: E402


def shard(kind, key):
    n = ord(key[0]) % 64
    return json.loads((DATA / kind / f"{n:02d}.json").read_text(encoding="utf-8"))


_cache = {}


def record(kind, key):
    n = ord(key[0]) % 64
    if (kind, n) not in _cache:
        _cache[(kind, n)] = shard(kind, key)
    return _cache[(kind, n)].get(key)


def parse_markup(t):
    """Same as parseMarkup() in js/worksheet.js: units (base, ruby, bold) and spaces."""
    units, bold, i = [], False, 0
    while i < len(t):
        c = t[i]
        if c == "{":
            bold = True
        elif c == "}":
            bold = False
        elif c == " ":
            units.append(None)
        elif c == "[":
            j = t.index("]", i)
            base, *rs = t[i + 1:j].split("|")
            if len(rs) == len(base) and len(base) > 1:
                units.extend((b, r, bold) for b, r in zip(base, rs))
            else:
                units.append((base, "".join(rs), bold))
            i = j
        else:
            units.append((c, None, bold))
        i += 1
    return units


def plain(t):
    return "".join(u[0] for u in parse_markup(t) if u)


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
def load_kanjidic():
    kd = {}
    with gzip.open(SRC / "kanjidic2.xml.gz") as fh:
        for _, el in ET.iterparse(fh):
            if el.tag != "character":
                continue
            lit = el.findtext("literal")
            misc = el.find("misc")
            kd[lit] = {
                "strokes": [int(s.text) for s in misc.findall("stroke_count")],
                "freq": int(misc.findtext("freq") or 0),
                "on": [r.text for r in el.iter("reading") if r.get("r_type") == "ja_on"],
                "kun": [r.text.replace(".", "-") for r in el.iter("reading") if r.get("r_type") == "ja_kun"],
                "nanori": [n.text for n in el.iter("nanori")],
            }
            el.clear()
    return kd


def load_jmdict():
    with zipfile.ZipFile(SRC / "jmdict-eng.json.zip") as z:
        data = json.loads(z.read(z.namelist()[0]))
    readings = collections.defaultdict(set)   # form -> all readings
    glosses = collections.defaultdict(set)    # form -> all English glosses, also without "(...)"
    stems = collections.defaultdict(set)      # kanji part of a word with kana ending -> its reading (上手い: 上手 うま)
    for w in data["words"]:
        gl = {g["text"] for s in w.get("sense", []) for g in s.get("gloss", [])}
        gl |= {re.sub(r"\s*\([^)]*\)", "", g).strip() for g in gl}
        for k in w.get("kanji", []):
            form = k["text"]
            for r in w.get("kana", []):
                if r.get("appliesToKanji") == ["*"] or form in r.get("appliesToKanji", []):
                    rh = kata_to_hira(r["text"])
                    readings[form].add(rh)
                    m = re.match(r"^(.*?[^ぁ-ゖ])([ぁ-ゖ]+)$", form)
                    if m and rh.endswith(m.group(2)) and len(rh) > len(m.group(2)):
                        stems[m.group(1)].add(rh[:-len(m.group(2))])
            glosses[form] |= gl
    return readings, glosses, stems


def load_tatoeba():
    def rows(name):
        with bz2.open(SRC / name, "rt", encoding="utf-8") as fh:
            for line in fh:
                yield line.rstrip("\n").split("\t")
    jpn = {int(r[0]): r[2] for r in rows("jpn_sentences.tsv.bz2") if len(r) >= 3}
    trans = {int(r[0]): r[4] for r in rows("jpn_transcriptions.tsv.bz2") if len(r) >= 5 and r[1] == "jpn"}
    links = collections.defaultdict(set)
    for r in rows("jpn-eng_links.tsv.bz2"):
        if len(r) >= 2:
            links[int(r[0])].add(int(r[1]))
    need = {e for v in links.values() for e in v}
    eng = {}
    for r in rows("eng_sentences.tsv.bz2"):
        if len(r) >= 3 and int(r[0]) in need:
            eng[int(r[0])] = re.sub(r"\s+", " ", r[2].strip())
    return jpn, trans, links, eng


def transcription_units(markup):
    units = []
    i = 0
    while i < len(markup):
        if markup[i] == "[":
            j = markup.index("]", i)
            base, *rs = markup[i + 1:j].split("|")
            if len(rs) == len(base) and len(base) > 1:
                units.extend(zip(base, rs))
            else:
                units.append((base, "".join(rs)))
            i = j + 1
        else:
            units.append((markup[i], None))
            i += 1
    return units


# ---------------------------------------------------------------------------
def main():
    lists = json.loads((ROOT / "tools" / "qa" / "lists.json").read_text(encoding="utf-8"))
    print("loading sources …", flush=True)
    kd = load_kanjidic()
    joyo = load_joyo()
    jm_readings, jm_glosses, jm_stems = load_jmdict()
    checker = FuriganaChecker(kd, joyo, jm_readings, jm_stems)
    jpn, trans, links, eng = load_tatoeba()
    print("checking …", flush=True)

    issues = collections.defaultdict(list)
    counts = collections.Counter()
    def note(kind, item):
        issues[kind].append(item)

    def check_example(ex, owner, targets, kind):
        """ex = {t, e, id}; targets: strings, one of which the sentence must contain and bold."""
        counts[f"{kind}-examples"] += 1
        sid, t, en = ex["id"], ex["t"], ex["e"]
        text = plain(t)
        units = [u for u in parse_markup(t) if u]
        if sid not in jpn:
            note("example id not in Tatoeba", (owner, sid))
            return
        if text != jpn[sid].strip():
            note("Japanese differs from Tatoeba", (owner, sid, text, jpn[sid]))
        if en not in {eng.get(e) for e in links.get(sid, ())}:
            note("English is not a Tatoeba translation of the sentence", (owner, sid, en))
        else:
            counts["english-linked"] += 1
        tu = transcription_units(trans.get(sid, ""))
        mine = [(b, r) for b, r, _ in units]
        if tu != mine:
            # the markup may split a group reading per character; compare the joined readings
            joined = lambda us: ["".join(b for b, _ in us), "".join(r or b for b, r in us)]
            if joined(tu) != joined(mine):
                note("furigana differ from Tatoeba's transcription", (owner, sid, t, trans.get(sid)))
        if not any(x in text for x in targets):
            note("example does not contain the practised kanji/word", (owner, sid, text))
        bold = "".join(b for b, _, bd in units if bd)
        if not any(x in bold or bold in x for x in targets if x) :
            note("practised kanji/word is not bold", (owner, sid, t))
        if not re.match(r"^[A-Z0-9\"'“‘(]", en) or not re.search(r"[.!?\"”')]$", en):
            note("English does not look like a sentence", (owner, sid, en))
        for b, r, _ in units:
            if r:
                counts["ruby-units"] += 1
        for b, r, why in checker.problems([(b, r) for b, r, _ in units]):
            note(f"furigana: {why}", (owner, sid, b, r, text))

    # 1) kanji
    top = lists["kanji_by_frequency"]
    for ch in top:
        rec = record("k", ch)
        counts["kanji"] += 1
        if not rec:
            note("frequent kanji missing from data", ch)
            continue
        src_on = set(kd[ch]["on"]) | set(joyo.get(ch, {}).get("on", []))
        src_kun = set(kd[ch]["kun"]) | set(joyo.get(ch, {}).get("kun", []))
        for r in rec["on"]:
            if r not in src_on:
                note("on reading not in KANJIDIC2/jōyō", (ch, r))
            if not re.fullmatch(r"[ァ-ヺー]+", r):
                note("on reading not katakana", (ch, r))
        for r in rec["kun"]:
            if r not in src_kun:
                note("kun reading not in KANJIDIC2/jōyō", (ch, r))
            if not re.fullmatch(r"-?[ぁ-ゖー]+(-[ぁ-ゖー]+)?-?", r):
                note("kun reading not hiragana", (ch, r))
        if not rec["on"] and not rec["kun"]:
            note("kanji without readings", ch)
        if not rec.get("m"):
            note("kanji without meaning", ch)
        if rec["s"] != len(rec["p"]):
            note("stroke count differs from stroke paths", (ch, rec["s"], len(rec["p"])))
        if rec["s"] not in set(kd[ch]["strokes"]) | {joyo.get(ch, {}).get("strokes")}:
            note("stroke count differs from KANJIDIC2 and the jōyō table", (ch, rec["s"], kd[ch]["strokes"]))
        if rec.get("w"):
            r = kata_to_hira(rec["w"][0])
            if r not in jm_readings.get(ch, ()):
                note("one-kanji headword reading not in JMdict", (ch, rec["w"]))
        for a, (r, g) in (rec.get("c") or {}).items():
            counts["compounds"] += 1
            if kata_to_hira(r) not in jm_readings.get(ch + a, ()):
                note("compound reading not in JMdict", (ch + a, r))
        for kana, (form, r, g) in (rec.get("o") or {}).items():
            okuri = form[1:]
            if not any(x == kata_to_hira(r) + kata_to_hira(okuri) for x in jm_readings.get(form, ())):
                note("okurigana word reading not in JMdict", (form, r))
        seen = set()
        for lv in ("e", "i", "a"):
            for ex in (rec.get("x") or {}).get(lv, []):
                if ex["id"] in seen:
                    continue
                seen.add(ex["id"])
                check_example(ex, ch, [ch], "kanji")
        if not rec.get("x"):
            counts["kanji-without-sentences"] += 1

    # 2) words
    for key in ("words2", "words3", "words4", "words_kana", "words_odoriji"):
        for form in lists[key]:
            w = record("w", form)
            counts["words"] += 1
            if not w:
                note("listed word missing from data", form)
                continue
            if kata_to_hira(w["r"]) not in jm_readings.get(form, ()):
                note("word reading not in JMdict", (form, w["r"]))
            if not any(g in jm_glosses.get(form, ()) for g in w["g"].split("; ")):
                note("word gloss not from JMdict", (form, w["g"]))
            seen = set()
            for lv in ("e", "i", "a"):
                for ex in (w.get("x") or {}).get(lv, []):
                    if ex["id"] in seen:
                        continue
                    seen.add(ex["id"])
                    check_example(ex, form, [form], "word")
                    # the reading over the word equals the dictionary reading
                    units = [u for u in parse_markup(ex["t"]) if u]
                    text = "".join(b for b, _, _ in units)
                    at = text.find(form)
                    pos, got = 0, ""
                    for b, r, _ in units:
                        if at <= pos < at + len(form):
                            got += r or b
                        pos += len(b)
                    if kata_to_hira(got) != kata_to_hira(w["r"]):
                        note("word furigana differ from its reading", (form, ex["id"], got, w["r"]))
            if w.get("x"):
                counts[f"{key}-with-sentences"] += 1

    report = {
        "counts": dict(counts),
        "issues": {k: {"count": len(v), "examples": v[:500]} for k, v in sorted(issues.items())},
    }
    OUT.mkdir(exist_ok=True)
    (OUT / "data-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(report["counts"], ensure_ascii=False))
    for k, v in sorted(issues.items()):
        print(f"{len(v):6d}  {k}")
        for item in v[:6]:
            print("          ", item)


if __name__ == "__main__":
    main()
