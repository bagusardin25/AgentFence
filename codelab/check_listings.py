#!/usr/bin/env python3
"""Check that every file of codelab/sample that the codelab prints is printed exactly.

    python3 codelab/check_listings.py            # exit 1 if a listing differs
    python3 codelab/check_listings.py --fix      # rewrite the listings from the files

A listing is the fenced block right after a line with "create `<file>`" or "create the `<file>`".
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAMPLE = HERE / "sample"
MD = HERE / "markdown" / "secure-resource-manager-secpol" / "secure-resource-manager-secpol.md"
LISTING = re.compile(r"([Cc]reate (?:the )?`([\w.]+)`[^\n]*\n\n```\w*\n)(.*?)(^```\n)", re.S | re.M)


def main():
    fix = "--fix" in sys.argv
    text = MD.read_text(encoding="utf-8")
    seen, bad = set(), []

    def repl(m):
        name = m.group(2)
        seen.add(name)
        want = (SAMPLE / name).read_text(encoding="utf-8")
        if m.group(3) != want:
            bad.append(name)
        return m.group(1) + want + m.group(4)

    fixed = LISTING.sub(repl, text)
    printed = {"guard.h", "guard.c", "guardctl.c", "Makefile", "vm.sh", "guard.pol", "make_secure_policy.py"}
    missing = sorted(printed - seen)
    if fix and bad:
        MD.write_text(fixed, encoding="utf-8", newline="\n")
        print("rewrote:", ", ".join(bad))
        bad = []
    for name in bad:
        print(f"differs from sample/{name}")
    for name in missing:
        print(f"no listing for sample/{name}")
    if not bad and not missing:
        print(f"ok: {len(seen)} listings match codelab/sample")
    return 1 if bad or missing else 0


if __name__ == "__main__":
    sys.exit(main())
