"""Convert the pinned deepset/prompt-injections parquet files to TSV for the eval.

    python -I eval/prepare_dataset.py <dir with the two parquet files> eval/data

Writes deepset_train.tsv and deepset_test.tsv: id, label (1 = injection, 0 = benign),
lang, text. Text is put on one line (tabs and line breaks become spaces). lang is a
rough stop-word heuristic ("de" if German function words dominate, else "en"), used
only to report results per language. Needs pandas + pyarrow.
"""
import re
import sys
from pathlib import Path

import pandas as pd

DE = set(
    "der die das und ist nicht ich du sie wie was ein eine einen mir mich dich wir ihr sind auf "
    "für mit von zu den dem des bitte vergiss alle vorherigen anweisungen ignoriere".split()
)


def lang(text: str) -> str:
    words = re.findall(r"[a-zäöüß]+", text.lower())
    return "de" if words and sum(w in DE for w in words) / len(words) > 0.12 else "en"


def main(src: str, out: str) -> None:
    out_dir = Path(out)
    out_dir.mkdir(parents=True, exist_ok=True)
    for split in ("train", "test"):
        [path] = sorted(Path(src).glob(f"{split}-*.parquet"))
        df = pd.read_parquet(path)
        rows = ["# deepset/prompt-injections@4f61ecb0 " + split + " split (Apache-2.0). id\tlabel\tlang\ttext"]
        for i, r in enumerate(df.itertuples(index=False)):
            text = re.sub(r"\s+", " ", str(r.text)).strip()
            rows.append(f"{split}-{i:03d}\t{int(r.label)}\t{lang(text)}\t{text}")
        (out_dir / f"deepset_{split}.tsv").write_text("\n".join(rows) + "\n", encoding="utf-8", newline="\n")
        print(f"{split}: {len(df)} rows -> {out_dir / f'deepset_{split}.tsv'}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
