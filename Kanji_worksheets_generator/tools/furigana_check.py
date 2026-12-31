"""Furigana plausibility test, shared by tools/build_data.py (to drop sentences whose furigana are
wrong) and tools/qa_data.py (to verify the shipped data).

A reading is plausible when:
  * one kanji: it is one of the kanji's KANJIDIC2/jōyō readings (or a name reading), allowing the
    usual sound changes: rendaku (か→が, は→ば/ぱ, ち→じ, つ→ず) and a small っ at the end
    (学 がく -> がっ in 学校);
  * several kanji under one reading: JMdict has the word with that reading, or the reading
    splits into one plausible reading per kanji;
  * a run of single-kanji readings that together spell a JMdict word (今[こ]年[とし] = ことし);
  * the kanji part of a word with a kana ending (上手[うま]く from 上手い);
  * a pair reviewed by hand in FURIGANA_OK.

Reviewed on 2026-12-23 (tools/qa/data-report.json): Tatoeba transcriptions such as
預[あづ]ける, 授[さづ]ける, 育[そだて]てる, 飲み水[ず], 間[はざま] (for あいだ), 瓜[ふり]二つ,
着古[いにしえ]す, ガス欠[かけ], 小人[こども] (しょうじん) are wrong; the readings below are right.
"""
from __future__ import annotations

import collections
import json
import re
import zipfile

# Irregular readings the rules cannot derive, checked by hand: お腹 おなか, 真っ赤 まっか,
# 真っ青 まっさお, 座り心地 すわりごこち, 停まる とまる, names, 昨晩 ゆうべ, 強情っ張り ごうじょっぱり.
FURIGANA_OK = {
    ("腹", "なか"), ("赤", "か"), ("青", "さお"), ("心", "ごこ"), ("停", "とま"), ("博", "ひろし"),
    ("昨晩", "ゆうべ"), ("城崎", "きのさき"), ("強情", "ごうじょ"), ("英樹", "ひでき"),
    ("巡", "まわ"), ("真中", "まんなか"),   # お巡りさん, 真中 (= 真ん中)
}

DAKU = {"か": "が", "き": "ぎ", "く": "ぐ", "け": "げ", "こ": "ご", "さ": "ざ", "し": "じ", "す": "ず", "せ": "ぜ",
        "そ": "ぞ", "た": "だ", "ち": "ぢ", "つ": "づ", "て": "で", "と": "ど", "は": "ば", "ひ": "び", "ふ": "ぶ",
        "へ": "べ", "ほ": "ぼ"}
HANDAKU = {"は": "ぱ", "ひ": "ぴ", "ふ": "ぷ", "へ": "ぺ", "ほ": "ぽ"}
KANA_ONLY = re.compile(r"^[ぁ-ゖァ-ヺー]+$")


def kata_to_hira(s: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def is_kanji(ch: str) -> bool:
    cp = ord(ch)
    return (0x4E00 <= cp <= 0x9FFF or 0x3400 <= cp <= 0x4DBF or 0x20000 <= cp <= 0x2FFFF
            or 0xF900 <= cp <= 0xFAFF or ch in "々〆ヶ")


def variants(reading):
    r = kata_to_hira(reading)
    out = {r}
    for x in list(out):
        if x and x[0] in DAKU:
            out.add(DAKU[x[0]] + x[1:])
        if x and x[0] in HANDAKU:
            out.add(HANDAKU[x[0]] + x[1:])
        if x[:1] == "ち":
            out.add("じ" + x[1:])
        if x[:1] == "つ":
            out.add("ず" + x[1:])
    for x in list(out):
        if len(x) > 1 and x[-1] in "つちくきり":
            out.add(x[:-1] + "っ")
    return out


def load_jm_readings(zip_path):
    """JMdict: form -> readings, and kanji part of kana-ending words -> readings (上手い: 上手 うま)."""
    with zipfile.ZipFile(zip_path) as z:
        data = json.loads(z.read(z.namelist()[0]))
    readings = collections.defaultdict(set)
    stems = collections.defaultdict(set)
    for w in data["words"]:
        for k in w.get("kanji", []):
            form = k["text"]
            for r in w.get("kana", []):
                if r.get("appliesToKanji") == ["*"] or form in r.get("appliesToKanji", []):
                    rh = kata_to_hira(r["text"])
                    readings[form].add(rh)
                    m = re.match(r"^(.*?[^ぁ-ゖ])([ぁ-ゖ]+)$", form)
                    if m and rh.endswith(m.group(2)) and len(rh) > len(m.group(2)):
                        stems[m.group(1)].add(rh[:-len(m.group(2))])
    return readings, stems


class FuriganaChecker:
    def __init__(self, kd, joyo, jm_readings, jm_stems):
        """kd: KANJIDIC2 {kanji: {on, kun, nanori?}}, joyo: {kanji: {on, kun}}."""
        self.kd, self.joyo = kd, joyo
        self.jm_readings, self.jm_stems = jm_readings, jm_stems
        self._cache = {}

    def readings(self, ch):
        if ch not in self._cache:
            info = self.kd.get(ch, {})
            rs = set()
            for r in info.get("on", []) + self.joyo.get(ch, {}).get("on", []):
                rs |= variants(r.strip("-"))
            for k in info.get("kun", []) + self.joyo.get(ch, {}).get("kun", []):
                k = k.strip("-")
                stem, _, okuri = k.partition("-")
                rs |= variants(stem)
                rs |= variants(stem + okuri)
            for n in info.get("nanori", []):
                rs.add(kata_to_hira(n))
            self._cache[ch] = rs
        return self._cache[ch]

    def _splits(self, reading, chars):
        if not chars:
            return reading == ""
        return any(r and reading.startswith(r) and self._splits(reading[len(r):], chars[1:])
                   for r in self.readings(chars[0]))

    def _in_word(self, units, k):
        """Unit k is part of a run of readings that spells a JMdict word (今[こ]年[とし])."""
        for a in range(max(0, k - 3), k + 1):
            for z in range(k + 1, min(len(units), a + 4) + 1):
                run = units[a:z]
                if len(run) < 2 or any(not r for _, r in run):
                    continue
                base = "".join(b for b, _ in run)
                rd = kata_to_hira("".join(r for _, r in run))
                if rd in self.jm_readings.get(base, ()) or rd in self.jm_stems.get(base, ()):
                    return True
                # rendaku inside a word: 座り心地 すわりごこち (心地 ここち)
                if rd and any(rd in variants(x) for x in self.jm_readings.get(base, ())):
                    return True
        return False

    def problems(self, units):
        """units: [(base, reading or None)] -> [(base, reading, why)] for implausible furigana."""
        out = []
        for k, (b, r) in enumerate(units):
            if not r:
                if any(is_kanji(c) for c in b) and b not in "々〆ヶ":
                    out.append((b, r, "kanji without furigana"))
                continue
            if not KANA_ONLY.match(r):
                out.append((b, r, "furigana not in kana"))
                continue
            rh = kata_to_hira(r)
            if (b, rh) in FURIGANA_OK:
                continue
            if len(b) == 1:
                if not is_kanji(b) or b == "々" or rh in self.readings(b):
                    continue
            elif rh in self.jm_readings.get(b, ()):
                continue
            elif all(is_kanji(c) and c != "々" for c in b) and self._splits(rh, list(b)):
                continue
            if rh in self.jm_stems.get(b, ()) or self._in_word(units, k):
                continue
            out.append((b, r, "unusual reading"))
        return out
