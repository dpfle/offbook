#!/usr/bin/env python3
"""Assemble dist/index.html from src/.

Inlines chessground's CSS (base, brown board, cburnett pieces) from node_modules,
the core logic from src/core.js, and the sample study from src/sample.pgn.
The libraries themselves load at runtime from jsdelivr via the page's import map.
Also copies the Stockfish engine (lite, single-threaded build from the pinned npm package) to
dist/engine/, and src/openings.tsv to dist/: the page must serve it from its own address, because the artifact page may not
fetch the engine's .wasm file from a CDN.

Usage:  npm install && python3 tools/build.py [--local]
  --local  also writes dist/test.html, whose import map points at /nm/ (node_modules)
           so tools/e2e.py can run offline.
"""
import pathlib, shutil, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, DIST = ROOT / "src", ROOT / "dist"
ASSETS = ROOT / "node_modules" / "chessground" / "assets"
ENGINE = ROOT / "node_modules" / "stockfish" / "bin"
ENGINE_FILES = ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"]

def build():
    tpl = (SRC / "template.html").read_text()
    css = "".join(
        (ASSETS / f).read_text() + "\n"
        for f in ["chessground.base.css", "chessground.brown.css", "chessground.cburnett.css"]
    )
    core = (SRC / "core.js").read_text().replace("export function makeCore", "function makeCore")
    page = (tpl.replace("/*CGCSS*/", css)
               .replace("/*CORE*/", core)
               .replace("/*SAMPLE*/", (SRC / "sample.pgn").read_text()))
    DIST.mkdir(exist_ok=True)
    (DIST / "index.html").write_text(page)
    print(f"dist/index.html  {len(page):,} bytes")
    (DIST / "engine").mkdir(exist_ok=True)
    for f in ENGINE_FILES:
        shutil.copyfile(ENGINE / f, DIST / "engine" / f)
    shutil.copyfile(ENGINE.parent / "Copying.txt", DIST / "engine" / "COPYING.txt")
    print("dist/engine/     " + ", ".join(ENGINE_FILES) + " (Stockfish 19, GPL-3.0)")
    shutil.copyfile(SRC / "openings.tsv", DIST / "openings.tsv")
    print("dist/openings.tsv  named openings (lichess-org/chess-openings, CC0)")
    if "--local" in sys.argv:
        t = page.replace("https://cdn.jsdelivr.net/npm/", "/nm/")
        for pkg in ["chessground@9.2.1", "chessops@0.15.1", "@badrap/result@0.3.1"]:
            t = t.replace("/nm/" + pkg + "/", "/nm/" + pkg.rsplit("@", 1)[0] + "/")
        t = t.replace(
            "window.__drillReady = true;",
            "window.__dbg={get S(){return S}, get tree(){return tree}, cg, C, Eng, get seedSt(){return seedSt}, makeUci, makeFen}; window.__drillReady = true;",
        )
        (DIST / "test.html").write_text(t)
        print("dist/test.html   (local import map + debug hook)")

if __name__ == "__main__":
    build()
