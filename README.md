# offbook

> [!NOTE]
> **Disclaimer:** we are making this up as we go along. Everything here, the design, the features, the file layout and
> this README, is subject to change at any time, without notice and occasionally without reason.
> Don't rely on any of it staying put. The rules are made up and the points don't matter.

An opening repertoire trainer: puzzle-style drilling of your own opening repertoire. Paste a Lichess study PGN; the page drops you
into random positions where it's your move, you play, it grades instantly and snaps to the next one,
the way the Lichess puzzle trainer does.

<a href="screenshots/desktop.png"><img src="screenshots/desktop.png" alt="offbook drilling a position" width="700"></a>

## Status (v0.2, built 2026-12-04)

Working and tested (node unit tests + headless Chromium end-to-end). Two drills:

- **Study moves only** (v0.1, recall): the study is the answer key.
- **Play on past lines** (v0.2): a line is drawn at random, either from your study or from the
  ~3,900 named openings (ECO codes); you start partway along it or at its end, play on while it
  lasts, then keep going against random opponent moves, with Stockfish judging your moves once
  there is no answer key. With no study of your own loaded, this is the default, from named openings.

v0.1 was published once as a private Claude artifact; v0.2 is not published yet.

Licensed GPL-3.0-or-later (see `LICENSE`), as required by chessground and chessops.

## How it works

- **Input:** a Lichess study PGN export (all chapters). Every chapter is merged into one position
  graph keyed by FEN (first four fields), so transpositions are one node with several parents.
- **Side:** each chapter's `[Orientation "black"]` header, or the "Your side" override.
  (Unconfirmed: that Lichess's study export always writes this tag. The override is the fallback.)
- **Sampling:** a random own-move position, weighted by a light spaced-repetition box per position
  (`1/2^box`, missed positions boosted, unseen = 1.5). Never the same start twice in a row.
- **Presentation:** shows the parent position, then animates the opponent's last move into it, with
  the full move path (via first-parent chain) beside the board.
- **Depth:** 1, 2, 3, random 1–3, or to end of line. Between your moves the opponent reply is sampled
  from the study's branches, weighted by how many lines run through each.
- **Grading:** green = a move the study has here (several own-side moves in the study all count);
  amber = not your move here, but it transposes into a position that is in the study;
  red = otherwise. Wrong moves snap back for a retry; **H** draws the answer as arrows.
- **Persistence:** study text, settings and SRS boxes in `localStorage` (one browser only).
- **Keys:** N next, H show answer, R replay the drill (play-on mode).
- **Opening name:** above the moves, in every mode, the page shows the ECO code and name of the
  deepest named position reached so far (from the bundled `openings.tsv`, no network calls).
  Positions are matched by board, side to move, castling and en passant, so move order and
  transpositions don't matter. Past the last named position the name stays (e.g. after
  1.e4 c6 2.d4 d5 3.e5 Bf5 4.h4 it reads "B12 Caro-Kann Defense: Advance Variation, Tal Variation"
  and keeps reading that through later random moves). When two named lines reach the same position, the
  first one in the file is shown.
- **Title:** the page is now titled offbook. Saved data still uses the old `repdrill:` storage prefix on purpose, so existing progress is kept.

### Play on past lines

- **Lines from "Your study":** every root-to-end line of every chapter is recorded once (12 in the
  sample study). A drill draws one line uniformly at random.
- **Lines from "Named openings":** the lichess-org/chess-openings data set (CC0; 3,865 named lines,
  each with ECO code and name, e.g. `B12 · Caro-Kann Defense: Advance Variation`), stored in
  `src/openings.tsv` (refresh with `tools/openings.py`, which also appends a short list of local
  additions, currently one: 1.e4 e5 2.Ke2 Ke7 "Double Bongcloud Counterattack") and fetched by the page only when first used.
  A drill draws one named line uniformly (so popular openings with many named sub-variations come
  up more often as families). The opening's code and name are shown under the moves.
  Here the opening is not your repertoire, so there is no recall grading: the opponent follows the
  opening while you do, and every move of yours is judged by the engine. "Your side: From PGN"
  means a fair coin per drill (seeded). This is the default on a first visit (no study saved).
- **Choosing named openings** (design approved 2026-12-07, from the picker mockup; the family
  tree idea was cut): "Choose openings" opens the "Openings to drill" section below the main
  board. It has its own explorer board on the left (play moves, Back, Start position, Flip, with
  the opening name and moves so far). On the right: a title row with the position's name and
  **Tick all N** plus the counts; a **Next moves | Lines** toggle; the filter box (every word must
  appear in the ECO code + name, case and accents ignored: `caro adv`, `B12`, `gambit accepted`);
  then the list. Both views show one set: the named lines through the board position that match
  the filter. *Next moves* lists each continuation with its name and how many of those lines it
  leads to; *Lines* groups them by family (the name before the first `:` or `,`) with a checkbox
  per family and per line; tapping a line's moves shows it on the explorer board. Drills draw
  uniformly from the ticked lines; no ticks = all lines. Ticks are stored by the line's moves, so
  they survive a refresh of `openings.tsv`. "Drill these" (or closing the section) after a change
  restarts the seed at drill 1. Responsive sizing is deferred until the design settles.
- **Start:** "Anywhere on a line" = uniform over the positions on that line where it is your move,
  plus the line's end; "Near a line's end" = the same, but only the last three of your moves plus
  the end; "At a line's end" = start where the line stops. Remembered separately for study lines
  (default: anywhere) and named openings (default: at the end, i.e. the opening is played out, then
  random moves).
- **Inside the study:** the opponent plays the drawn line's moves; if you choose another move that
  is also in your study, the opponent continues from the study's branches as in recall mode.
  Your moves are graded exactly as in recall mode (and count for the SRS boxes).
- **Past the study:** the opponent's move is one draw from a conditional distribution of moves
  given the position. Right now that distribution is **uniform over the legal moves** (each
  promotion piece is a separate move; castling counts once). It lives in `C.samplers` in
  `src/core.js` as a function `(position, random number generator) -> move`, so engine-weighted
  or Maia-weighted versions can be dropped in later without touching the rest.
- **Length:** "Your moves past the line" (1, 3, 5, 10, or until the game ends). A drill also ends
  at checkmate, stalemate or bare kings. Positions that transpose back into the study switch back
  to study moves and recall grading.
- **Engine grading (only past the study, never to choose opponent moves):** Stockfish scores the
  best move and your move with the same fixed search size (see "Reproducible engine numbers"). Each score is turned into win% for you
  with Lichess's logistic curve, win% = 50 + 50·(2/(1+exp(−0.00368208·cp)) − 1), mate = 100 or 0.
  The loss is win%(best) − win%(yours), floored at 0:
  - **green "Good move"**: loss ≤ δ. Accepted.
  - **amber "Inaccurate"**: δ < loss ≤ 3δ. Accepted, but the drill no longer counts as clean.
  - **red "Mistake"**: loss > 3δ. Snapped back; try again, or H shows the engine's move.
  - δ defaults to **5 win%** and is adjustable. Near equality, 0.3 pawns of engine noise is about
    2.8 win%, so δ = 5 sits above the noise; in lopsided positions the curve flattens and the
    same pawn swing moves win% much less. (Lichess calls 10 / 20 / 30 win% lost an inaccuracy /
    mistake / blunder, so red at 15 is stricter than a Lichess "mistake".)
  - For speed, the engine starts on your position as soon as it is your move (top 4 moves at once,
    "MultiPV 4"). If you play one of those, the verdict is immediate; otherwise it scores just your
    move (a second search of the same size, about a second at Normal).
- **Reproducible engine numbers** (decided 2026-12-05: live in-page grading, made as deterministic
  as possible):
  - Single-threaded engine, fixed hash (64 MB), and the hash table is cleared before every search
    (`ucinewgame`), so no search inherits anything from earlier ones.
  - Each search stops after a fixed number of positions examined (`go nodes N`), not after a time
    or a depth. Unlike a time limit, this gives the same result on a fast or slow machine; unlike a
    depth limit, the waiting time is nearly constant (depth 15 took 0.3–2.8 s across test positions,
    a node budget 1.2–1.4 s). The verdict waits until the N nodes are done.
  - Setting "Engine → Accuracy": Fast = 200k nodes, **Normal = 500k (default, about 1 s)**,
    Deep = 1.5M (about 3 s). Timings measured in this cloud container (WASM ≈ 450–570k nodes/s);
    a recent laptop is usually faster, a phone slower.
  - Checked: 10 test positions searched twice each with a cleared hash gave identical moves and
    scores at 300k, 600k and 1M nodes; the browser test replays a drill with the cache emptied
    and gets identical win% numbers and verdicts.
  - Session cache: finished results are kept in memory, keyed by position + accuracy + search type,
    so a second pass through the same drills (Woodpecker-style repetition) grades instantly. Cleared
    on reload; since searches are deterministic, a reload changes speed, not verdicts.
  - Remaining sources of difference: a different Stockfish build or a different accuracy setting.
- **Seed:** every drill's randomness (which line, which side for openings, where to start, the opponent's random moves) comes
  from a seeded generator: FNV-1a hash of "seed#drill number", fed to mulberry32. Drill *n* of a
  seed is therefore the same no matter what happened in drills 1…n−1, and given the same moves by
  you it replays exactly. The seed box is editable; **New** picks a random one, **Save** keeps it in
  the "Saved seeds" dropdown (this browser), **Forget** removes one, **Replay drill** reruns the
  current drill. Typing a new seed, or pressing Enter in the seed box, starts at drill 1. A saved
  seed made with named openings also stores the ticked openings, and choosing it restores them,
  since the same seed replays exactly only with the same set of lines. Stockfish never feeds the generator,
  so the engine cannot change the sequence of positions, only the verdicts. (Recall mode still uses
  unseeded randomness plus the SRS weights.)

## Stack

One static HTML file, no framework, no server.

| Piece | Role |
|---|---|
| chessground 9.2.1 (GPL-3.0+) | Lichess's board: rendering, drag/click moves, animation, arrows |
| chessops 0.15.1 (GPL-3.0+) | rules, PGN parsing, SAN/FEN, castling normalization |
| @badrap/result 0.3.1 (MIT) | chessops dependency, mapped via the import map |
| lichess-org/chess-openings (CC0) | named openings, `src/openings.tsv`, downloaded 2026-12-04 |
| stockfish 19.0.1 (GPL-3.0) | Stockfish 19 compiled to WebAssembly by nmrugg/stockfish.js; the "lite, single-threaded" build (1.8 MB), served from `dist/engine/` |
| `src/core.js` | position graph, sampling, grading (pure; libs injected, so node-testable) |
| `src/template.html` | UI + glue; `/*CGCSS*/`, `/*CORE*/`, `/*SAMPLE*/` are build placeholders |

Libraries load at runtime from `cdn.jsdelivr.net` through an `<script type="importmap">` pointing at
each package's raw ESM files (not jsdelivr's `+esm` bundles, which would duplicate chessops classes
across subpath imports). Chessground's CSS and piece SVGs are inlined because the Claude artifact
CSP only allows stylesheets from fonts.googleapis.com.

The engine cannot come from the CDN: the artifact page may load *scripts* from jsdelivr but may not
*download other files* from it (its `connect-src` is limited to its own address), and Stockfish has to
download its `.wasm` file. So `tools/build.py` copies the two engine files from the pinned npm package
into `dist/engine/`, and they are published next to the page (artifact `files`). Checked in the
artifact viewer emulator on 2026-12-04: a same-address engine loads in ~0.2 s and searches depth 15
with MultiPV 4 in ~0.9 s on a cloud container. The engine is loaded only when play-on mode is
selected, in a background thread (Web Worker), so recall mode is unaffected. Hash 64 MB (not 512:
a browser tab, possibly a phone). The lite build uses Stockfish 19's search with a much smaller
evaluation network than desktop Stockfish: weaker, but far beyond human strength, and the full
build (~94 MB) is too large for an artifact. Single-threaded because multi-threaded WASM needs
cross-origin isolation, which the artifact page does not have.

## Layout

```
src/        template.html, core.js, sample.pgn, openings.tsv  (edit these)
dist/       index.html  (built; this is what gets published, together with dist/engine/)
            engine/, openings.tsv  copied by build.py (git-ignored)
tools/      build.py, test-core.mjs, e2e.py
serve.sh    build + serve locally (./serve.sh --check also runs the tests)
screenshots/  README images (e2e also writes e2e-last.png here; git-ignored)
```

## Commands

Quickest way to try it locally:

```
./serve.sh            # npm ci if needed, build, serve dist/ at http://localhost:8000 and open it
./serve.sh --no-open  # same, without opening the browser
./serve.sh 8080       # another port (or PORT=8080 ./serve.sh)
./serve.sh --check    # also run npm test and tools/e2e.py first
```

The individual steps:

```
npm install                 # pinned chessground + chessops (needed for build CSS and tests)
python3 tools/build.py      # -> dist/index.html (+ dist/engine/, dist/openings.tsv)
python3 tools/openings.py   # refresh src/openings.tsv from lichess-org/chess-openings (rarely)
npm test                    # core logic in node
python3 tools/e2e.py        # headless Chromium plays drills (pip install playwright); exits 1 on failure
```

`e2e.py` also writes `dist/test.html` (local import map + debug hook) and an `nm` symlink to
`node_modules`; both are git-ignored. `dist/index.html` is committed because it is the published page; `dist/engine/` is rebuilt from
`node_modules` (the stockfish package is ~200 MB installed because it ships every build; only 1.8 MB is used).

Publishing as a Claude artifact: publish `dist/index.html` with `files` =
`engine/stockfish-19-lite-single.js`, `engine/stockfish-19-lite-single.wasm` and `openings.tsv`
(all from `dist/`).
GitHub Pages: the Actions workflow must run `npm ci && python3 tools/build.py` and serve `dist/`.

## Known limits / gotchas

- The sample Caro-Kann lines are illustrative main lines, not engine-checked prep.
- Castling: chessops represents it king→rook (`e1h1`); `cgSq()` maps to g/c files for arrows by SAN.
- Promotion auto-picks the piece the study expects, else queen.
- `pathTo()` shows one path (first parent) to a transposed position, not necessarily the one played.
- Opponent-reply weighting uses study line counts, not real-world frequency.
- Promotion past the study always picks a queen (no piece chooser yet).
- Draws by repetition or the 50-move rule are not detected; play-on drills are short anyway.
- e2e checks replay at δ = 50 (every move accepted) so that the user's moves are fixed; the engine
  grading checks use the real δ.

## Roadmap (decided so far)

Three separate things got discussed; keep them separate:

1. **Recall drill**: this repo, done. Use it for a while before building more.
2. **Judgment drill**: grade "is it a *sound* move" instead of "is it *your* move".
   (The play-on mode above already does this past the study's end, with a live in-page engine.
   The items below are the precomputed version for positions inside / near the study.)
   - Precompute offline: for every drill position, SF19 eval of every legal move → win%.
   - Grade with tolerance δ in win% (green within δ, amber modest loss, red real loss);
     δ must exceed engine run-to-run noise (~±0.3 pawns at depth 15).
   - Positions from the study, plus engine-plausible deviations: opponent replies sampled from moves
     within ~100cp of best, with an occasional dubious one ("realistic ↔ chaos" setting).
     Pure random replies were rejected (positions turn into trivial-or-tactics and drift).
   - Page change is small: load an eval JSON, swap the grader.
   - Precomputed engine evaluation lives in the separate stockfishR package (an R script writes
     the JSON). The only engine in this repo is the unmodified Stockfish WASM build for live grading
     past the study (no engine logic is reimplemented here).
   - **Extending lines past the study's end**: built in v0.2 (see "Play on past lines").
     Decided 2026-12-04: uniform over legal moves first; no Lichess explorer data for now (no full
     download, a request per move is irritating, and it only covers the early game).
     Later options for the conditional distribution of opponent moves: engine weights (e.g. a
     softmax over each move's win%, mixed with a small uniform weight ε) or Maia (human-like move
     predictions; most interesting, least built). Stockfish stays a grader, not a move chooser,
     unless that is decided explicitly.
3. **Public tool** (mostly shelved): the code is public as `dpfle/offbook` (GPL-3.0). Next small
   step: serve `dist/index.html` on GitHub Pages (branch-based Pages only serves `/` or `/docs`, so
   this needs a short Actions workflow or a copy step). Still shelved: bundled per-opening JSON
   built from the Lichess game dump + Lichess eval dump (no token); optional Lichess OAuth (PKCE) for live explorer;
   Stockfish WASM / Lichess cloud eval for live grading. Don't name it after Lichess.

Prior art checked: Listudy / Chessbook / Chessable (recall only), ChessBase Replay Training
(tolerance grading, but paid desktop and game-based), Lichess's retired opening trainer.
