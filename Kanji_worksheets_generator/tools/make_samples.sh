#!/bin/sh
# Regenerates the sample worksheets in samples/ (PDF + PNG preview).
set -e
cd "$(dirname "$0")/.."
gen() { node tools/generate.mjs "$@" >/dev/null; }
gen --level e 日・月 火・水 木・金 土・山
gen --level i 日・月 火・水 木・金 土・山
gen --level a 日・月 火・水 木・金 土・山
gen --level e 仕事 好き 食べ 寒い
gen --level a 議・曜 職・響 驚・麗 鬱・靴
# new: words of 3-4 characters, tick boxes, furigana off
gen --level e --checks sentence,translation --out samples/worksheet-図書館誕生日一生懸命食べ物-e-checkmarks.pdf 図書館 誕生日 一生懸命 食べ物
gen --level i --no-furigana --out samples/worksheet-日本語自動車人々図・書・館-i-no-furigana.pdf 日本語 自動車 人々 図・書・館
if [ -x .venv/bin/python ]; then
  .venv/bin/python - <<'EOF'
import glob, pymupdf
for f in sorted(glob.glob("samples/*.pdf")):
    pymupdf.open(f)[0].get_pixmap(dpi=110).save(f[:-4] + ".png")
    print(f)
EOF
fi
