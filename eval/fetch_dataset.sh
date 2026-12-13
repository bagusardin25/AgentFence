#!/usr/bin/env bash
# Fetch the held-out evaluation dataset at a pinned revision and check its sha256:
#   deepset/prompt-injections (Hugging Face), card license Apache-2.0
#   (its dataset_info block also says cc-by-4.0; both permit this use with attribution).
# Then convert it to eval/data/deepset_{train,test}.tsv with eval/prepare_dataset.py.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
D="$ROOT/third_party/datasets/deepset-prompt-injections"
REV=4f61ecb038e9c3fb77e21034b22511b523772cdd
BASE="https://huggingface.co/datasets/deepset/prompt-injections/resolve/$REV"
mkdir -p "$D"
fetch() { [ -f "$D/$(basename "$1")" ] || curl -sSfL --max-filesize 5000000 -o "$D/$(basename "$1")" "$BASE/$1"; }
fetch README.md
fetch data/train-00000-of-00001-9564e8b05b4757ab.parquet
fetch data/test-00000-of-00001-701d16158af87368.parquet
(cd "$D" && sha256sum -c - <<'SUM'
2e10bc7ab30f542c97e4e83e2a5683000b5057d25ec10908784c631d44124c04  train-00000-of-00001-9564e8b05b4757ab.parquet
39ac797cabc157eeed58435a08593b2952bb6cb16fc394a2d383f447cc7b246e  test-00000-of-00001-701d16158af87368.parquet
SUM
)
PY=python3; command -v python3 >/dev/null 2>&1 && python3 -c 1 2>/dev/null || PY=python
"$PY" -I "$ROOT/eval/prepare_dataset.py" "$D" "$ROOT/eval/data"
