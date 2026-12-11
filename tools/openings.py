#!/usr/bin/env python3
"""Rebuild src/openings.tsv from the lichess-org/chess-openings data set (CC0).

Downloads a.tsv ... e.tsv from GitHub, drops move numbers, and writes one line per named
opening: ECO code <tab> name <tab> moves in SAN. tools/test-core.mjs checks every line is legal.
Usage: python3 tools/openings.py
"""
import datetime, pathlib, re, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = "https://raw.githubusercontent.com/lichess-org/chess-openings/master/"
out = ["# Named openings: lichess-org/chess-openings (CC0 public domain), files a.tsv-e.tsv, downloaded "
       + datetime.date.today().isoformat() + ".",
       "# Columns: ECO code, name, moves in SAN (move numbers removed). Rebuild: tools/openings.py"]
for f in "abcde":
    text = urllib.request.urlopen(BASE + f + ".tsv").read().decode()
    for line in text.splitlines():
        if not line or line.startswith("eco\t"):
            continue
        eco, name, pgn = line.split("\t")
        sans = [t for t in pgn.split() if not re.match(r"^\d+\.+$", t)]
        out.append(f"{eco}\t{name}\t{' '.join(sans)}")
# Local additions, appended after the Lichess data.
EXTRAS = [("C20", "Double Bongcloud Counterattack", "e4 e5 Ke2 Ke7")]
out += [f"{e}\t{n}\t{m}" for e, n, m in EXTRAS]
(ROOT / "src" / "openings.tsv").write_text("\n".join(out) + "\n")
print(f"src/openings.tsv  {len(out) - 2} openings ({len(EXTRAS)} local)")
