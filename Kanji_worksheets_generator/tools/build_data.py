#!/usr/bin/env python3
"""Build the worksheet generator's data files (data/) from open datasets.

Inputs (downloaded by tools/fetch_sources.sh into tools/.sources):
  * KANJIDIC2 + the jōyō kanji table (readings, meanings, stroke counts)
  * KanjiVG (stroke-order paths)
  * JMdict (headword readings/glosses, two-kanji compound words)
  * JLPT kanji/vocabulary levels (Jonathan Waller's lists)
  * Tatoeba Japanese-English sentence pairs + reviewed furigana transcriptions

Outputs:
  data/index.json          metadata, supported characters, attribution
  data/k/NN.json           NSHARDS shards: kanji code point % NSHARDS -> records
  data/w/NN.json           NSHARDS shards: words of 2-4 characters (図書館), keyed by first character
  tools/qa/lists.json      most frequent kanji and common words, used by tools/qa.mjs

Example sentences are graded into three levels per kanji:
  e = Easy (N5), i = Intermediate (N4-N3), a = Advanced (N2-N1)
Each example is {"t": markup, "e": English, "id": Tatoeba id}, where markup is
plain text with ruby groups "[base|reading]" (or "[漢字|かん|じ]" for one reading
per character), "{...}" around the word that contains the practised kanji, and
ASCII spaces between phrases (File1 style).

Usage: python tools/build_data.py [sources-dir]
"""
from __future__ import annotations

import bz2
import collections
import csv
import gzip
import html
import io
import json
import math
import os
import re
import sys
import tarfile
import time
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import fugashi
from fontTools.ttLib import TTFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from furigana_check import FuriganaChecker, load_jm_readings  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tools" / ".sources"
OUT = Path(os.environ["KANJI_DATA_OUT"]) if os.environ.get("KANJI_DATA_OUT") else ROOT / "data"  # override: compare builds
NSHARDS = 64
PER_LEVEL = 6          # example candidates kept per kanji and level
MAX_LINE_PT = 505.0    # widest example line the layout can hold (Japanese + English)

LEVELS = ("e", "i", "a")

t0 = time.time()


def log(*a):
    print(f"[{time.time() - t0:6.1f}s]", *a, flush=True)


def is_kanji(ch: str) -> bool:
    cp = ord(ch)
    return (0x4E00 <= cp <= 0x9FFF or 0x3400 <= cp <= 0x4DBF or 0x20000 <= cp <= 0x2FFFF
            or 0xF900 <= cp <= 0xFAFF or ch in "々〆ヶ")


def kata_to_hira(s: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


# ---------------------------------------------------------------------------
# Fonts (for width estimates and glyph coverage)
# ---------------------------------------------------------------------------
class Metrics:
    def __init__(self, path):
        f = TTFont(path)
        self.cmap = f.getBestCmap()
        self.hmtx = f["hmtx"].metrics
        self.upm = f["head"].unitsPerEm

    def has(self, ch):
        return ord(ch) in self.cmap

    def width(self, text, size):
        w = 0
        for ch in text:
            g = self.cmap.get(ord(ch))
            w += self.hmtx[g][0] if g else self.upm
        return w * size / self.upm


REG = Metrics(ROOT / "fonts" / "NotoSansJP-Regular.ttf")
BOLD = Metrics(ROOT / "fonts" / "NotoSansJP-Bold.ttf")

# ---------------------------------------------------------------------------
# Kanji information
# ---------------------------------------------------------------------------

# the jōyō table shows 箋 in its official glyph variant; KANJIDIC2/KanjiVG use the common code point
JOYO_ALIASES = {"䇳": "箋"}


def load_joyo():
    """Official jōyō readings (as on File1: 音 シ・ジ ／ 訓 つか-える)."""
    joyo = {}
    for line in (SRC / "joyo-wikipedia.wiki").read_text(encoding="utf-8").splitlines():
        line = html.unescape(line)  # a few rows write the kanji as &#x9EA6; (麦)
        if not line.startswith("|") or "wikt:" not in line:
            continue
        cols = line.split("||")
        if len(cols) < 9:
            continue
        m = re.search(r"\[\[wikt:([^#\]]+)#Japanese\|", cols[1])
        if not m or len(m.group(1)) != 1:
            continue
        ch = JOYO_ALIASES.get(m.group(1), m.group(1))
        readings = cols[-1].split("<br>")[0]
        readings = re.sub(r"<[^>]+>", "", readings)
        rs = [r.strip().strip("（）()") for r in re.split(r"[、,]", readings) if r.strip()]
        on = [r for r in rs if re.fullmatch(r"[ァ-ヶー]+", r)]
        kun = [r for r in rs if re.fullmatch(r"[ぁ-ゖー\-]+", r)]
        try:
            strokes = int(re.sub(r"\D", "", cols[4]) or 0)
        except ValueError:
            strokes = 0
        joyo[ch] = {"on": on, "kun": kun, "meaning": cols[7].strip(), "strokes": strokes}
    return joyo


def load_kanjidic():
    kd = {}
    with gzip.open(SRC / "kanjidic2.xml.gz") as fh:
        for _, el in ET.iterparse(fh):
            if el.tag != "character":
                continue
            lit = el.findtext("literal")
            misc = el.find("misc")
            strokes = int(misc.findtext("stroke_count") or 0)
            grade = int(misc.findtext("grade") or 0)
            freq = int(misc.findtext("freq") or 0)
            on, kun, meanings = [], [], []
            for r in el.iter("reading"):
                if r.get("r_type") == "ja_on":
                    on.append(r.text)
                elif r.get("r_type") == "ja_kun":
                    kun.append(r.text.replace(".", "-"))
            for m in el.iter("meaning"):
                if m.get("m_lang") is None:
                    meanings.append(m.text)
            nanori = [n.text for n in el.iter("nanori")]
            kd[lit] = {"strokes": strokes, "grade": grade, "freq": freq, "on": on, "kun": kun, "meanings": meanings,
                       "nanori": nanori}
            el.clear()
    return kd


def load_kanjivg():
    paths = {}
    with gzip.open(SRC / "kanjivg.xml.gz") as fh:
        for _, el in ET.iterparse(fh):
            if el.tag != "kanji":
                continue
            m = re.match(r"kvg:kanji_([0-9a-f]+)$", el.get("id", ""))
            if m:
                ch = chr(int(m.group(1), 16))
                strokes = []
                for p in el.iter("path"):
                    sm = re.search(r"-s(\d+)$", p.get("id", ""))
                    if sm:
                        strokes.append((int(sm.group(1)), compact_path(p.get("d"))))
                strokes.sort()
                if strokes:
                    paths[ch] = [d for _, d in strokes]
            el.clear()
    return paths


def compact_path(d: str) -> str:
    d = re.sub(r"\s+", " ", d.strip())
    d = re.sub(r"\s*([MmCcSsLlZzHhVvQqTt])\s*", r"\1", d)
    d = re.sub(r"\s*,\s*", ",", d)
    d = re.sub(r" -", "-", d)
    d = re.sub(r",-", "-", d)
    return d


# ---------------------------------------------------------------------------
# Vocabulary (JMdict + JLPT)
# ---------------------------------------------------------------------------

def load_jlpt_vocab():
    by_kanji, by_kana, by_seq = {}, {}, {}
    for n in (5, 4, 3, 2, 1):  # easiest first; keep the easiest level per form
        with open(SRC / f"jlpt-vocab-n{n}.csv", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                seq = row["jmdict_seq"].strip()
                if seq:
                    by_seq.setdefault(seq, n)
                for form in re.split(r"[;；、,]", row.get("kanji") or ""):
                    form = form.strip()
                    if form:
                        by_kanji.setdefault(form, n)
                for form in re.split(r"[;；、,]", row.get("kana") or ""):
                    form = form.strip()
                    if form:
                        by_kana.setdefault(kata_to_hira(form), n)
    return by_kanji, by_kana, by_seq


def clean_gloss(glosses, limit=2, maxlen=34):
    out = []
    for g in glosses:
        g = re.sub(r"\s*\([^)]*\)", "", g).strip()
        if not g or g in out:
            continue
        if out and len("; ".join(out + [g])) > maxlen:
            break
        out.append(g)
        if len(out) >= limit:
            break
    return "; ".join(out)


# senses that make a poor example word (archaic, vulgar, names of things, ...)
RARE_SKIP = {"arch", "obs", "obsc", "rare", "vulg", "derog", "sl", "m-sl", "net-sl", "X", "sens",
             "organization", "company", "product", "work", "person", "place", "surname", "given",
             "serv", "ev", "char", "proverb", "quote", "group", "ship", "creat", "fict", "myth", "relig"}
# acceptable but less helpful senses (ranked after the others)
RARE_LESS = {"hist", "uk", "dated", "yoji", "abbr", "poet", "chn", "joc", "id"}


def load_jmdict(jlpt_seq):
    with zipfile.ZipFile(SRC / "jmdict-eng.json.zip") as z:
        name = z.namelist()[0]
        data = json.loads(z.read(name))
    words = data["words"]
    single = collections.defaultdict(list)   # kanji -> [(rank, reading, gloss)]
    compound = collections.defaultdict(dict)  # first kanji -> {second: (reading, gloss)}
    containing = collections.defaultdict(list)  # kanji -> [(rank, form, reading, gloss)]
    rare = collections.defaultdict(list)        # kanji -> [(penalty, form, reading, gloss)] (other words)
    okuri = collections.defaultdict(dict)       # kanji -> {next kana: (rank, form, kanji reading, gloss)} 好き 食べる 寒い
    forms = collections.defaultdict(list)       # first kanji -> [(form, reading)] (common/JLPT words)
    for w in words:
        seq = w["id"]
        jl = jlpt_seq.get(seq, 0)
        senses = w.get("sense", [])
        gl = []
        for s in senses[:1]:
            gl = [g["text"] for g in s.get("gloss", []) if g.get("lang", "eng") == "eng"]
        if not gl:
            continue
        gloss = clean_gloss(gl)
        if not gloss:
            continue
        misc = set(senses[0].get("misc", [])) if senses else set()
        for k in w.get("kanji", []):
            form = k["text"]
            if any(t in ("rK", "iK", "oK", "sK", "ik", "io") for t in k.get("tags", [])):
                continue
            readings = [r for r in w.get("kana", [])
                        if (r.get("appliesToKanji") == ["*"] or form in r.get("appliesToKanji", []))
                        and not any(t in ("ok", "ik", "rk", "sk") for t in r.get("tags", []))]
            if not readings:
                continue
            common_r = [r for r in readings if r.get("common")]
            reading = (common_r or readings)[0]["text"]
            common = bool(k.get("common"))
            rank = (0 if jl else 1, -(jl or 0), 0 if common else 1, len(form))
            if (common or jl) and is_kanji(form[0]):
                for r in (common_r or readings[:1]):
                    forms[form[0]].append((form, r["text"], jl))
                tail = form[1:]
                if tail and KANA_RE.match(tail) and reading.endswith(tail) and len(reading) > len(tail):
                    # kanji + kana word (好き, 食べる, 寒い): what the kanji reads as before that kana
                    prev = okuri[form[0]].get(tail[0])
                    if prev is None or rank < prev[0]:
                        okuri[form[0]][tail[0]] = (rank, form, reading[:-len(tail)], gloss)
            if len(form) == 1 and is_kanji(form):
                single[form].append((rank, reading, gloss))
            if len(form) == 2 and all(is_kanji(c) and c not in "々〆ヶ" for c in form) and common:
                prev = compound[form[0]].get(form[1])
                if prev is None or rank < prev[0]:
                    compound[form[0]][form[1]] = (rank, reading, gloss)
            if 1 < len(form) <= 4 and re.fullmatch(r"[぀-ヿ㐀-鿿\U00020000-\U0002ffff々]+", form):
                if common or jl:
                    for ch in set(form):
                        if is_kanji(ch):
                            containing[ch].append((rank, form, reading, gloss))
                elif not misc & RARE_SKIP:
                    for ch in set(form):
                        if is_kanji(ch):
                            rare[ch].append((1 if misc & RARE_LESS else 0, form, reading, gloss))
    # keep a one-kanji headword only if it is a common or JLPT word (日 ひ, 山 やま; not 仕 し)
    single = {k: best for k, v in single.items() for best in [sorted(v)[0]] if best[0][0] == 0 or best[0][2] == 0}
    compound = {a: {b: [r, g] for b, (_, r, g) in d.items()} for a, d in compound.items()}
    for k in containing:
        containing[k].sort()
        containing[k] = containing[k][:6]
    okuri = {k: {kana: [f, r, g] for kana, (_, f, r, g) in d.items()} for k, d in okuri.items()}
    return single, compound, containing, rare, forms, okuri


KANA_RE = re.compile(r"^[\u3041-\u3096ー]+$")
KATA_RE = re.compile(r"^[\u30a1-\u30faー]$")


def kun_usage(kanji, kun, forms):
    """Score how common a kun reading is: the easiest common/JLPT word that uses it
    (好き N5 puts す-く before この-む), plus a little for every other such word."""
    stem = kun.strip("-").partition("-")[0]
    okuri = kun.strip("-").partition("-")[2]
    best, count = 0, 0
    for form, reading, jl in forms.get(kanji, ()):
        if not form.startswith(kanji):
            continue
        weight = 1 + (jl or 0)
        rest = form[1:]
        if not rest:
            score = 3 * weight if reading == stem else 0
        elif KANA_RE.match(rest):
            score = 2 * weight if reading == stem + rest else 0
        elif not okuri and reading.startswith(stem):
            score = weight
        else:
            score = 0
        if score:
            best = max(best, score)
            count += 1
    return best + 0.1 * count


# ---------------------------------------------------------------------------
# Example sentences (Tatoeba)
# ---------------------------------------------------------------------------
BAD_TAGS = {
    "@needs native check", "@change", "@check translation", "@possible copyright infringement",
    "not a sentence", "Classical Japanese (Bungo)", "old kana", "dialectal", "old-fashioned",
    "@delete", "@neologism", "@check", "@translation check", "archaic", "slang", "vulgar",
    "offensive", "sexual", "@needs work", "@not a sentence", "kansai-ben", "Kansai dialect",
    "ら抜き言葉", "い抜き言葉", "colloquial", "baby talk", "net slang", "internet slang",
}
SENSITIVE_JP = [
    "殺", "死", "血", "銃", "爆弾", "自殺", "麻薬", "誘拐", "強盗", "泥棒", "犯人", "犯罪", "刑務所",
    "セックス", "エッチ", "裸", "売春", "娼婦", "淫", "戦争", "地獄", "悪魔", "馬鹿", "バカ", "ばか",
    "くそ", "クソ", "畜生", "黙れ", "酔っ払", "ぶっ", "ぶん殴", "殴", "憎", "嫌い", "うんこ", "おしっこ",
    "麻雀", "賭", "酒", "ビール", "タバコ", "たばこ", "煙草", "ワイン", "ウイスキー",
]
SENSITIVE_EN = re.compile(
    r"\b(kill\w*|murder\w*|dead|die[sd]?|dying|suicide|sex\w*|drunk\w*|guns?|shoot\w*|shot|bomb\w*|"
    r"blood\w*|damn\w*|hell|shit\w*|fuck\w*|bitch\w*|stupid|idiot\w*|hate[sd]?|beer|wine|whisk(e)?y|"
    r"cigarettes?|smok\w+|gambl\w+|naked|prison|thie(f|ves)|rob\w*|war)\b", re.I)
NAME_RE = re.compile(r"\b(Tom|Mary|John|Alice|Ken|Bob|Jim|Jack|Mike|Lucy|Betty|Jane)\b")
PUNCT = set("、。！？「」『』（）…・―〜～：；,.!?\"' 　")
CLOSERS = set("、。！？」』）…")
OPENERS = set("「『（")
JP_OK = re.compile(r"^[぀-ヿ㐀-鿿\U00020000-\U0002ffff々〆ヶー、。！？「」『』（）・…〜～]+$")
EN_OK = re.compile(r"^[A-Za-z0-9 ,.!?'\"’‘“”\-–—:;()%&/$]+$")

INDEPENDENT = {"名詞", "代名詞", "形状詞", "連体詞", "副詞", "接続詞", "感動詞", "動詞", "形容詞", "接頭辞"}
CONTENT = {"名詞", "代名詞", "形状詞", "連体詞", "副詞", "接続詞", "感動詞", "動詞", "形容詞"}


def parse_transcription(markup: str):
    """'[漢字|かん|じ]を' -> units [(base, readings|None)], mono ruby split per char."""
    units = []
    i = 0
    while i < len(markup):
        ch = markup[i]
        if ch == "[":
            j = markup.find("]", i)
            if j < 0:
                return None
            parts = markup[i + 1:j].split("|")
            base, rs = parts[0], parts[1:]
            if not base or not rs or any(not r for r in rs):
                return None
            if len(rs) == len(base) and len(base) > 1:
                units.extend((b, [r]) for b, r in zip(base, rs))
            else:
                units.append((base, ["".join(rs)]))
            i = j + 1
        else:
            units.append((ch, None))
            i += 1
    return units


def token_info(tagger, text):
    toks = []
    pos = 0
    for w in tagger(text):
        s = w.surface
        start = text.find(s, pos)
        if start < 0:
            return None
        f = w.feature
        toks.append({
            "s": s, "start": start, "end": start + len(s),
            "p1": f.pos1, "p2": f.pos2, "p3": f.pos3, "cf": f.cForm or "",
            "base": f.orthBase or s, "lemma": (f.lemma or s).split("-")[0],
            "kb": kata_to_hira(f.kanaBase or ""),
        })
        pos = start + len(s)
    return toks


def phrase_starts(toks):
    """Bunsetsu-like phrase boundaries (char offsets) for File1-style spacing."""
    starts = set()
    for i, t in enumerate(toks):
        if i == 0:
            continue
        prev = toks[i - 1]
        p1 = t["p1"]
        if p1 not in INDEPENDENT:
            continue
        if prev["p1"] == "接頭辞":
            continue
        if prev["p1"] in ("補助記号", "記号"):
            continue  # never a space right after punctuation (File1: 大変ですが、とても)
        if KATA_RE.match(prev["s"][-1]) and KATA_RE.match(t["s"][0]):
            continue  # never split a katakana word (カビリ)
        if (p1 == "名詞" and len(t["s"]) == 1 and t["p2"] != "数詞" and prev["p1"] == "名詞"
                and not (prev["p3"] == "副詞可能" and t["p3"] != "副詞可能")):
            continue  # one-kanji noun glued to the previous noun: 日曜 + 日, 日本 + 語 (not 昨日 + 床)
        if p1 in ("名詞", "代名詞") and prev["p1"] in ("名詞",) and prev["p3"] != "副詞可能":
            continue  # compound noun (日本 + 語, 八 + 時)
        if p1 == "名詞" and prev["p2"] == "数詞" and t["p2"] == "数詞":
            continue
        if p1 == "動詞" and t["base"] in ("する", "できる", "出来る", "為る") and prev["p1"] in ("名詞", "形状詞"):
            continue  # 勉強する
        if (p1 in ("動詞", "形容詞") and t["p2"] == "非自立可能" and prev["p1"] == "助詞"
                and prev["p2"] == "接続助詞" and prev["s"] in ("て", "で")):
            continue  # 食べている / 書いてください (te-form only: not 車で 行きます)
        if p1 == "動詞" and prev["p1"] == "動詞" and prev["cf"].startswith("連用形"):
            continue  # compound verb 食べ過ぎる
        if p1 == "形状詞" and prev["p1"] in ("名詞",) and prev["p3"] != "副詞可能":
            continue
        starts.add(t["start"])
    return starts


def vocab_level(t, by_kanji, by_kana):
    for key in (t["base"], t["lemma"], t["s"]):
        if key in by_kanji:
            return by_kanji[key]
        h = kata_to_hira(key)
        if h in by_kana:
            return by_kana[h]
    if t["kb"] and t["kb"] in by_kana and not any(is_kanji(c) for c in t["base"]):
        return by_kana[t["kb"]]
    return 0


KANJI_COST = {5: 0.0, 4: 1.0, 3: 2.0, 2: 3.0, 1: 4.0, 0: 4.5}
VOCAB_COST = {5: 0.0, 4: 1.0, 3: 2.0, 2: 3.0, 1: 4.0, 0: 2.5}
TARGET_D = {"e": 0.4, "i": 2.4, "a": 4.6}


def build_markup(units, text, starts, highlight):
    out = []
    pos = 0
    inside = False
    for base, rs in units:
        start, end = pos, pos + len(base)
        hl = any(start < he and hs < end for hs, he in highlight)
        if start in starts and start > 0:
            if inside:
                out.append("}")
                inside = False
            out.append(" ")
        if hl and not inside:
            out.append("{")
            inside = True
        elif not hl and inside:
            out.append("}")
            inside = False
        out.append(f"[{base}|{rs[0]}]" if rs else base)
        pos = end
    if inside:
        out.append("}")
    return "".join(out)


def markup_width(markup, en):
    """Width in pt of an example line: JP 9pt (+ruby 4.5pt) + 4pt gap + '— English' 8.5pt."""
    w = 0.0
    bold = False
    i = 0
    while i < len(markup):
        c = markup[i]
        if c == "{":
            bold = True
        elif c == "}":
            bold = False
        elif c == "[":
            j = markup.index("]", i)
            base, *rs = markup[i + 1:j].split("|")
            m = BOLD if bold else REG
            bw = m.width(base, 9)
            rw = REG.width("".join(rs), 4.5)
            w += max(bw, rw)
            i = j
        else:
            w += (BOLD if bold else REG).width(c, 9)
        i += 1
    return w + 4 + REG.width("— " + en, 8.5)


def load_sentences(by_kanji, by_kana, kanji_jlpt):
    log("reading Tatoeba")
    def rows(name):
        with bz2.open(SRC / name, "rt", encoding="utf-8") as fh:
            for line in fh:
                yield line.rstrip("\n").split("\t")

    jpn = {int(r[0]): r[2] for r in rows("jpn_sentences.tsv.bz2") if len(r) >= 3}
    tags = collections.defaultdict(set)
    for r in rows("jpn_tags.tsv.bz2"):
        if len(r) >= 2:
            tags[int(r[0])].add(r[1].strip())
    trans = {}
    for r in rows("jpn_transcriptions.tsv.bz2"):
        if len(r) >= 5 and r[1] == "jpn":
            trans[int(r[0])] = (r[4], bool(r[3].strip()))
    links = collections.defaultdict(list)
    for r in rows("jpn-eng_links.tsv.bz2"):
        if len(r) >= 2:
            links[int(r[0])].append(int(r[1]))
    need = {e for v in links.values() for e in v}
    eng = {}
    for r in rows("eng_sentences.tsv.bz2"):
        if len(r) >= 3:
            i = int(r[0])
            if i in need:
                eng[i] = r[2]
    log(f"jpn={len(jpn)} transcriptions={len(trans)} linked={len(links)} eng={len(eng)}")

    tagger = fugashi.Tagger()
    sentences = []
    seen = set()
    stats = collections.Counter()
    for sid, text in jpn.items():
        if sid not in links or sid not in trans:
            stats["no-link-or-trans"] += 1
            continue
        if tags[sid] & BAD_TAGS or any(t.startswith("@") for t in tags[sid]):
            stats["bad-tag"] += 1
            continue
        text = text.strip()
        if text in seen or not JP_OK.match(text) or not all(REG.has(c) for c in text):
            stats["chars"] += 1
            continue
        core = [c for c in text if c not in PUNCT]
        if not 4 <= len(core) <= 34:
            stats["length"] += 1
            continue
        if sum(text.count(p) for p in "。！？") > 1 or text[-1] not in "。！？":
            stats["shape"] += 1
            continue
        units = parse_transcription(trans[sid][0])
        if not units or "".join(b for b, _ in units) != text:
            stats["transcription"] += 1
            continue
        if any(rs is None and is_kanji(b) for b, rs in units):
            stats["unruby-kanji"] += 1
            continue
        ens = []
        for eid in sorted(links[sid]):
            e = eng.get(eid, "").strip()
            e = re.sub(r"\s+", " ", e)
            if e and len(e) <= 90 and EN_OK.match(e) and all(REG.has(c) for c in e):
                ens.append((eid, e))
        if not ens:
            stats["no-english"] += 1
            continue
        en = ens[0][1]
        shortest = min(ens, key=lambda x: len(x[1]))[1]
        if len(en) > 1.6 * len(shortest):
            en = shortest
        toks = token_info(tagger, text)
        if not toks:
            stats["tokenize"] += 1
            continue
        seen.add(text)
        sentences.append({"id": sid, "text": text, "units": units, "reviewed": trans[sid][1],
                          "en": en, "toks": toks, "core": len(core)})
    log(f"usable sentences: {len(sentences)}  rejected: {dict(stats)}")
    return sentences


def score_for(sent, k, level, by_kanji, by_kana, kanji_jlpt):
    text = sent["text"]
    toks = sent["toks"]
    # difficulty (excluding the practised kanji itself)
    others = [c for c in text if is_kanji(c) and c != k]
    kcosts = [KANJI_COST[kanji_jlpt.get(c, 0)] for c in others]
    kc = max(kcosts, default=0.0) + 0.25 * sum(1 for x in kcosts if x >= 1)
    vcosts = []
    target_levels = []
    names = 0
    for t in toks:
        if t["p1"] not in CONTENT or t["p2"] == "数詞":
            continue
        if t["p2"] == "固有名詞":
            if t["p3"] == "人名":
                names += 1
            continue
        lv = vocab_level(t, by_kanji, by_kana)
        if k in t["s"]:
            target_levels.append(lv)
            continue
        vcosts.append(VOCAB_COST[lv])
    vc = max(vcosts, default=0.0) + 0.2 * sum(1 for x in vcosts if x >= 2)
    lc = max(0.0, sent["core"] - 8) / 6.0
    d = max(kc, vc) + 0.5 * lc
    # quality
    q = 0.0
    q += 2.0 if sent["reviewed"] else 0.0
    q -= 2.0 * min(names, 2)
    if NAME_RE.search(sent["en"]):
        q -= 1.5
    if any(w in text and k not in w for w in SENSITIVE_JP):
        q -= 6.0
    if SENSITIVE_EN.search(sent["en"]) and not any(k in w for w in SENSITIVE_JP):
        q -= 4.0
    if "「" in text:
        q -= 0.7
    if text.endswith("？"):
        q -= 0.3
    ratio = len(sent["en"]) / max(1, sent["core"])
    if not 1.0 <= ratio <= 5.0:
        q -= 1.0
    if not sent["en"][0].isupper() or sent["en"][-1] not in ".!?\"”":
        q -= 1.0
    polite = bool(re.search(r"(ます|ました|ません|ましょう|です|でした|ください)[。！？]$", text))
    tl = max(target_levels, default=0)
    s = q - 1.3 * abs(d - TARGET_D[level])
    if level == "e":
        s += 0.8 if polite else 0
        s += 1.5 if tl in (5, 4) else 0
        s -= 0.6 * max(0, sent["core"] - 16)
        s -= 3.0 * sum(1 for x in kcosts if x >= 2)
    elif level == "i":
        s += 1.5 if tl in (4, 3) else (0.5 if tl == 5 else 0)
        s += 0.4 if polite else 0
        s -= 0.4 * max(0, sent["core"] - 26)
        s -= 1.5 * sum(1 for x in kcosts if x >= 3)
    else:
        s += 1.5 if tl in (2, 1) else (0.6 if tl in (0, 3) else 0)
        s -= 0.3 * max(0, 12 - sent["core"])
    return s, d, tl


def select_examples(sentences, kanji_set, by_kanji, by_kana, kanji_jlpt):
    log("indexing sentences by kanji")
    by_char = collections.defaultdict(list)
    for idx, s in enumerate(sentences):
        for c in set(s["text"]):
            if c in kanji_set:
                by_char[c].append(idx)
    log(f"kanji with sentences: {len(by_char)}")
    result = {}
    for n, (k, idxs) in enumerate(by_char.items()):
        per = {}
        for level in LEVELS:
            scored = []
            for i in idxs:
                s = sentences[i]
                sc, d, tl = score_for(s, k, level, by_kanji, by_kana, kanji_jlpt)
                scored.append((sc, i, d))
            scored.sort(key=lambda x: -x[0])
            chosen, words, grams = [], collections.Counter(), []
            for sc, i, d in scored:
                s = sentences[i]
                highlight = [(t["start"], t["end"]) for t in s["toks"] if k in t["s"]]
                if not highlight:
                    continue
                word = "".join(s["text"][a:b] for a, b in highlight[:1])
                if words[word] >= 2:
                    continue
                core = "".join(c for c in s["text"] if c not in PUNCT)
                bg = {core[j:j + 2] for j in range(len(core) - 1)} or {core}
                if any(len(bg & g) / len(bg | g) >= 0.6 for g in grams):
                    continue  # near-duplicate of an example already chosen
                starts = phrase_starts(s["toks"])
                markup = build_markup(s["units"], s["text"], starts, highlight)
                if markup_width(markup, s["en"]) > MAX_LINE_PT:
                    continue
                words[word] += 1
                grams.append(bg)
                chosen.append({"t": markup, "e": s["en"], "id": s["id"]})
                if len(chosen) >= PER_LEVEL:
                    break
            per[level] = chosen
        result[k] = per
        if n % 500 == 0:
            log(f"  selected for {n} kanji")
    return result


# ---------------------------------------------------------------------------
# Words of 2-4 characters (仕事, 図書館, 誕生日, 一生懸命, 食べ物, お茶)
# ---------------------------------------------------------------------------
# A pair typed as one word is looked up here: data/w/NN.json (NN = first character % NSHARDS)
# maps the written form to {"r": reading, "g": gloss, "j": JLPT level or 0, "x": examples}.
# Examples are Tatoeba sentences that contain the whole word as complete tokens AND whose
# reviewed furigana spells exactly the word's dictionary reading over that span, so a sentence
# where 生物 reads なまもの is never shown for 生物 (せいぶつ).
WORD_FORM_RE = re.compile(r"^[ぁ-ゖァ-ヺー々㐀-鿿\U00020000-\U0002ffff]{2,4}$")
WORD_SKIP_MISC = {"arch", "obs", "obsc", "vulg", "X", "derog", "sens", "sl", "m-sl", "net-sl"}
WORD_PER_LEVEL = 4
WORD_MAX_OCC = 4000


def load_words(jlpt_seq, kanji_set):
    with zipfile.ZipFile(SRC / "jmdict-eng.json.zip") as z:
        data = json.loads(z.read(z.namelist()[0]))
    best = {}
    for n, w in enumerate(data["words"]):
        jl = jlpt_seq.get(w["id"], 0)
        senses = w.get("sense", [])
        for k in w.get("kanji", []):
            form = k["text"]
            if not WORD_FORM_RE.match(form):
                continue
            if any(t in ("rK", "iK", "oK", "sK", "ik", "io") for t in k.get("tags", [])):
                continue
            ks = [c for c in form if is_kanji(c)]
            if not ks or ks == ["々"] or any(c not in kanji_set for c in ks):
                continue
            common = bool(k.get("common"))
            if not (common or jl):
                continue
            readings = [r for r in w.get("kana", [])
                        if (r.get("appliesToKanji") == ["*"] or form in r.get("appliesToKanji", []))
                        and not any(t in ("ok", "ik", "rk", "sk") for t in r.get("tags", []))]
            if not readings:
                continue
            common_r = [r for r in readings if r.get("common")]
            reading = (common_r or readings)[0]["text"]
            sense = next((s for s in senses if s.get("appliesToKanji") in (["*"], None) or form in s.get("appliesToKanji", [])), None)
            if not sense or set(sense.get("misc", [])) & WORD_SKIP_MISC:
                continue
            gloss = clean_gloss([g["text"] for g in sense.get("gloss", []) if g.get("lang", "eng") == "eng"])
            if not gloss:
                continue
            rank = (0 if jl else 1, -jl, 0 if common else 1, n)
            if form not in best or rank < best[form]["rank"]:
                best[form] = {"rank": rank, "r": reading, "g": gloss, "j": jl, "c": common}
    return best


def score_word(sent, form, span, level, by_kanji, by_kana, kanji_jlpt):
    """score_for() for a whole word: the word's own kanji and tokens are not counted as difficulty."""
    text = sent["text"]
    toks = sent["toks"]
    a, b = span
    others = [c for i, c in enumerate(text) if is_kanji(c) and not a <= i < b]
    kcosts = [KANJI_COST[kanji_jlpt.get(c, 0)] for c in others]
    kc = max(kcosts, default=0.0) + 0.25 * sum(1 for x in kcosts if x >= 1)
    vcosts, target_levels, names = [], [], 0
    for t in toks:
        if t["p1"] not in CONTENT or t["p2"] == "数詞":
            continue
        if t["p2"] == "固有名詞":
            if t["p3"] == "人名":
                names += 1
            continue
        lv = vocab_level(t, by_kanji, by_kana)
        if t["start"] < b and a < t["end"]:
            target_levels.append(lv)
            continue
        vcosts.append(VOCAB_COST[lv])
    vc = max(vcosts, default=0.0) + 0.2 * sum(1 for x in vcosts if x >= 2)
    lc = max(0.0, sent["core"] - 8) / 6.0
    d = max(kc, vc) + 0.5 * lc
    q = 2.0 if sent["reviewed"] else 0.0
    q -= 2.0 * min(names, 2)
    if NAME_RE.search(sent["en"]):
        q -= 1.5
    if any(w in text and not any(c in w for c in form) for w in SENSITIVE_JP):
        q -= 6.0
    if SENSITIVE_EN.search(sent["en"]) and not any(c in w for w in SENSITIVE_JP for c in form):
        q -= 4.0
    if "「" in text:
        q -= 0.7
    if text.endswith("？"):
        q -= 0.3
    ratio = len(sent["en"]) / max(1, sent["core"])
    if not 1.0 <= ratio <= 5.0:
        q -= 1.0
    if not sent["en"][0].isupper() or sent["en"][-1] not in ".!?\"”":
        q -= 1.0
    polite = bool(re.search(r"(ます|ました|ません|ましょう|です|でした|ください)[。！？]$", text))
    tl = max(target_levels, default=0)
    s = q - 1.3 * abs(d - TARGET_D[level])
    if level == "e":
        s += 0.8 if polite else 0
        s += 1.5 if tl in (5, 4) else 0
        s -= 0.6 * max(0, sent["core"] - 16)
        s -= 3.0 * sum(1 for x in kcosts if x >= 2)
    elif level == "i":
        s += 1.5 if tl in (4, 3) else (0.5 if tl == 5 else 0)
        s += 0.4 if polite else 0
        s -= 0.4 * max(0, sent["core"] - 26)
        s -= 1.5 * sum(1 for x in kcosts if x >= 3)
    else:
        s += 1.5 if tl in (2, 1) else (0.6 if tl in (0, 3) else 0)
        s -= 0.3 * max(0, 12 - sent["core"])
    return s


def unit_offsets(units):
    """[(start, end, reading as written)] per furigana unit (kana units read as themselves)."""
    out, pos = [], 0
    for base, rs in units:
        out.append((pos, pos + len(base), rs[0] if rs else base))
        pos += len(base)
    return out


def word_occurrences(sentences, words):
    """form -> [(sentence index, start, end)] where the form is whole tokens read as the dictionary says."""
    occ = collections.defaultdict(list)
    mismatched = collections.Counter()
    for idx, s in enumerate(sentences):
        text = s["text"]
        offs = unit_offsets(s["units"])
        ustart = {a: i for i, (a, _, _) in enumerate(offs)}
        uend = {b for _, b, _ in offs}
        tstart = {t["start"] for t in s["toks"]}
        tend = {t["end"] for t in s["toks"]}
        for a in sorted(set(ustart) & tstart):
            for length in (2, 3, 4):
                b = a + length
                if b > len(text) or b not in uend or b not in tend:
                    continue
                form = text[a:b]
                w = words.get(form)
                if not w:
                    continue
                i, reading = ustart[a], ""
                while i < len(offs) and offs[i][1] <= b:
                    reading += offs[i][2]
                    i += 1
                if kata_to_hira(reading) == kata_to_hira(w["r"]):
                    if len(occ[form]) < WORD_MAX_OCC:
                        occ[form].append((idx, a, b))
                else:
                    mismatched[form] += 1
    return occ, mismatched


def select_word_examples(sentences, words, occ, by_kanji, by_kana, kanji_jlpt):
    result = {}
    for n, (form, places) in enumerate(occ.items()):
        per = {}
        for level in LEVELS:
            scored = sorted(((score_word(sentences[i], form, (a, b), level, by_kanji, by_kana, kanji_jlpt), i, a, b)
                             for i, a, b in places), key=lambda x: -x[0])
            chosen, grams = [], []
            for _, i, a, b in scored:
                s = sentences[i]
                core = "".join(c for c in s["text"] if c not in PUNCT)
                bg = {core[j:j + 2] for j in range(len(core) - 1)} or {core}
                if any(len(bg & g) / len(bg | g) >= 0.6 for g in grams):
                    continue
                highlight = [(t["start"], t["end"]) for t in s["toks"] if t["start"] < b and a < t["end"]]
                markup = build_markup(s["units"], s["text"], phrase_starts(s["toks"]), highlight)
                if markup_width(markup, s["en"]) > MAX_LINE_PT:
                    continue
                grams.append(bg)
                chosen.append({"t": markup, "e": s["en"], "id": s["id"]})
                if len(chosen) >= WORD_PER_LEVEL:
                    break
            per[level] = chosen
        if any(per.values()):
            for l, nb in (("e", ("i", "a")), ("i", ("e", "a")), ("a", ("i", "e"))):
                if not per[l]:
                    per[l] = next((per[x] for x in nb if per[x]), [])
            result[form] = per
        if n % 2000 == 0:
            log(f"  word examples for {n} words")
    return result


def write_words(words, word_examples, occ):
    (OUT / "w").mkdir(parents=True, exist_ok=True)
    shards = collections.defaultdict(dict)
    for form in sorted(words):
        w = words[form]
        rec = {"r": w["r"], "g": w["g"]}
        if w["j"]:
            rec["j"] = w["j"]
        if form in word_examples:
            rec["x"] = word_examples[form]
        shards[ord(form[0]) % NSHARDS][form] = rec
    total = 0
    for i in range(NSHARDS):
        p = OUT / "w" / f"{i:02d}.json"
        p.write_text(json.dumps(shards.get(i, {}), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    log(f"wrote {len(words)} words ({len(word_examples)} with sentences) in {NSHARDS} shards, {total / 1e6:.1f} MB")


def write_qa_lists(kd, kanji_set, words, occ, single):
    """Reference lists for tools/qa.mjs: the most frequent kanji and common 1-4 kanji words."""
    ranked = sorted((info["freq"], k) for k, info in kd.items() if info["freq"] and k in kanji_set)
    def rank_words(pred, limit):
        cands = [f for f in words if pred(f)]
        cands.sort(key=lambda f: (words[f]["rank"][0], words[f]["rank"][1], -len(occ.get(f, ())), f))
        return cands[:limit]
    all_kanji = lambda f: all(is_kanji(c) and c != "々" for c in f)
    lists = {
        "kanji_by_frequency": "".join(k for _, k in ranked[:1000]),
        "words1": [k for _, k in ranked[:1000] if k in single][:500],
        "words2": rank_words(lambda f: len(f) == 2 and all_kanji(f), 1000),
        "words3": rank_words(lambda f: len(f) == 3 and all_kanji(f), 500),
        "words4": rank_words(lambda f: len(f) == 4 and all_kanji(f), 150),
        "words_kana": rank_words(lambda f: not all_kanji(f) and "々" not in f, 300),
        "words_odoriji": rank_words(lambda f: "々" in f, 40),
    }
    qa = ROOT / "tools" / "qa" if OUT == ROOT / "data" else OUT / "qa"
    qa.mkdir(exist_ok=True)
    (qa / "lists.json").write_text(json.dumps(lists, ensure_ascii=False, indent=1), encoding="utf-8")
    log("QA lists: " + ", ".join(f"{k}={len(v)}" for k, v in lists.items()))


# ---------------------------------------------------------------------------
# Assemble
# ---------------------------------------------------------------------------

def pick_readings(k, joyo, kd, common_forms):
    if k in joyo and (joyo[k]["on"] or joyo[k]["kun"]):
        on, kun = list(joyo[k]["on"]), list(joyo[k]["kun"])
    elif k in kd:
        on, kun = list(kd[k]["on"]), list(kd[k]["kun"])
    else:
        return [], []
    # order kun readings by how often they occur in common words (stable)
    order = {r: i for i, r in enumerate(kun)}
    kun.sort(key=lambda r: (-kun_usage(k, r, common_forms), order[r]))
    return on[:3], kun[:4]


def pick_meanings(k, joyo, kd):
    out = []
    for m in (kd.get(k, {}).get("meanings") or []):
        m = re.sub(r"\s*\([^)]*\)", "", m).strip()
        if m and m.lower() not in (x.lower() for x in out):
            out.append(m)
    if not out and k in joyo and joyo[k]["meaning"]:
        out = [joyo[k]["meaning"]]
    return out[:3]


def main():
    log(f"sources: {SRC}")
    joyo = load_joyo()
    log(f"jōyō kanji: {len(joyo)}")
    kd = load_kanjidic()
    log(f"KANJIDIC2: {len(kd)}")
    kvg = load_kanjivg()
    log(f"KanjiVG: {len(kvg)}")
    kanji_data = json.loads((SRC / "kanji-data.json").read_text(encoding="utf-8"))
    kanji_jlpt = {k: v["jlpt_new"] for k, v in kanji_data.items() if v.get("jlpt_new")}
    by_kanji, by_kana, by_seq = load_jlpt_vocab()
    log(f"JLPT vocab forms: kanji={len(by_kanji)} kana={len(by_kana)}")
    single, compound, containing, rare_words, common_forms, okuri = load_jmdict(by_seq)
    log(f"JMdict: single-kanji words={len(single)} compound heads={len(compound)}")

    # 々 (iteration mark) is not in KANJIDIC2 but is written in words such as 人々 and 時々
    kd.setdefault("々", {"strokes": 3, "grade": 0, "freq": 0, "on": [], "kun": [],
                        "meanings": ["repetition of the previous kanji"]})
    kanji_set = {c for c in kvg if is_kanji(c) and c in kd}
    log(f"supported kanji (KanjiVG ∩ KANJIDIC2): {len(kanji_set)}")
    sentences = load_sentences(by_kanji, by_kana, kanji_jlpt)
    # drop sentences whose furigana are not a plausible reading (Tatoeba has a few wrong ones,
    # e.g. 預[あづ]ける, 間[はざま] for あいだ): see tools/furigana_check.py
    jm_r, jm_s = load_jm_readings(SRC / "jmdict-eng.json.zip")
    checker = FuriganaChecker(kd, joyo, jm_r, jm_s)
    kept, dropped = [], []
    for s in sentences:
        bad = checker.problems([(b, rs[0] if rs else None) for b, rs in s["units"]])
        if bad:
            dropped.append({"id": s["id"], "text": s["text"], "furigana": [[b, r, why] for b, r, why in bad]})
        else:
            kept.append(s)
    sentences = kept
    log(f"sentences dropped for implausible furigana: {len(dropped)}; kept: {len(sentences)}")
    (ROOT / "tools" / "qa").mkdir(exist_ok=True)
    if OUT == ROOT / "data":
        (ROOT / "tools" / "qa" / "furigana-dropped.json").write_text(
            json.dumps(dropped, ensure_ascii=False, indent=0), encoding="utf-8")
    examples = select_examples(sentences, kanji_set, by_kanji, by_kana, kanji_jlpt)
    word_dict = load_words(by_seq, kanji_set)
    log(f"words of 2-4 characters (common or JLPT): {len(word_dict)}")
    occ, mismatched = word_occurrences(sentences, word_dict)
    log(f"words found in sentences: {len(occ)}; occurrences skipped because the furigana differs: {sum(mismatched.values())}")
    word_examples = select_word_examples(sentences, word_dict, occ, by_kanji, by_kana, kanji_jlpt)
    write_words(word_dict, word_examples, occ)
    write_qa_lists(kd, kanji_set, word_dict, occ, single)

    shards = collections.defaultdict(dict)
    stroke_mismatch = []
    counts = collections.Counter()
    for k in sorted(kanji_set):
        info = kd[k]
        paths = kvg[k]
        strokes = len(paths)
        official = joyo.get(k, {}).get("strokes") or info["strokes"]
        if official and official != strokes:
            stroke_mismatch.append(k)
        on, kun = pick_readings(k, joyo, kd, common_forms)
        rec = {
            "s": strokes,
            "on": on,
            "kun": kun,
            "m": pick_meanings(k, joyo, kd),
            "j": kanji_jlpt.get(k, 0),
            "g": info["grade"],
            "p": paths,
        }
        if k in joyo:
            rec["jy"] = 1
        if k in single:
            _, reading, gloss = single[k]
            first = gloss.split(";")[0].strip()
            if first in ("Moon", "Sun", "Earth"):
                first = first.lower()
            rec["w"] = [reading, first]
        if k in compound:
            rec["c"] = compound[k]
        if k in okuri:
            rec["o"] = okuri[k]
        ex = examples.get(k)
        if ex and any(ex[l] for l in LEVELS):
            # fill empty levels from neighbours so every level has something to show
            for l, nb in (("e", ("i", "a")), ("i", ("e", "a")), ("a", ("i", "e"))):
                if not ex[l]:
                    for n2 in nb:
                        if ex[n2]:
                            ex[l] = ex[n2]
                            break
            rec["x"] = ex
            counts["with-sentences"] += 1
        words = [[f, r, g] for _, f, r, g in containing.get(k, [])[:4]]
        if len(words) < 2 and rare_words.get(k):
            # few common words (勅, 憬, 什 ...): add the most approachable other dictionary words,
            # preferring forms whose other kanji are jōyō, then shorter forms
            have = {f for f, _, _ in words}
            # dict.fromkeys keeps JMdict order for ties (a set made the choice between homographs
            # such as 慧眼 けいがん / えげん change from one build to the next)
            ranked = sorted(dict.fromkeys(rare_words[k]), key=lambda t: (
                t[0], sum(1 for c in t[1] if is_kanji(c) and c != k and c not in joyo), len(t[1]), t[1]))
            for _, f, r, g in ranked:
                if f not in have:
                    words.append([f, r, g])
                    have.add(f)
                if len(words) >= 3:
                    break
            counts["rare-word-fallback"] += 1
        if words:
            rec["v"] = words
        shards[ord(k) % NSHARDS][k] = rec
        counts["kanji"] += 1
    if stroke_mismatch:
        log(f"stroke count differs from KanjiVG for {len(stroke_mismatch)} kanji (KanjiVG count used): {''.join(stroke_mismatch[:40])}…")

    (OUT / "k").mkdir(parents=True, exist_ok=True)
    total = 0
    for i in range(NSHARDS):
        p = OUT / "k" / f"{i:02d}.json"
        p.write_text(json.dumps(shards.get(i, {}), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    index = {
        "version": time.strftime("%Y-%m-%d"),
        "shards": NSHARDS,
        "kanji": "".join(sorted(kanji_set)),
        "counts": dict(counts),
        "words": {"count": len(word_dict), "with_sentences": len(word_examples), "shards": NSHARDS},
        "levels": {"e": "Easy (N5)", "i": "Intermediate (N4–N3)", "a": "Advanced (N2–N1)"},
        "attribution": [
            "Kanji readings and meanings: KANJIDIC2, © EDRDG, CC BY-SA 4.0 (edrdg.org)",
            "Stroke order: KanjiVG © Ulrich Apel, CC BY-SA 3.0 (kanjivg.tagaini.net)",
            "Words: JMdict © EDRDG, CC BY-SA 4.0, via jmdict-simplified",
            "Example sentences and furigana: Tatoeba (tatoeba.org), CC BY 2.0 FR",
            "JLPT levels: Jonathan Waller's JLPT resources (tanos.co.uk), CC BY",
            "Jōyō readings: Wikipedia 'List of jōyō kanji', CC BY-SA 4.0",
            "Font: Noto Sans JP, SIL Open Font License 1.1",
        ],
    }
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"wrote {counts['kanji']} kanji ({counts['with-sentences']} with sentences) in {NSHARDS} shards, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
