// offbook core: PGN -> position graph, sampling, grading, seeded randomness, engine-score helpers.
// Pure logic; libraries are passed in so the same code runs in node tests and in the page.
export function makeCore(L) {
  const { parsePgn, startingPosition, parseSan, makeSan, makeFen, makeUci, parseUci, normalizeMove } = L;
  const keyOf = pos => makeFen(pos.toSetup()).split(' ').slice(0, 4).join(' ');

  function build(pgnText, sideOverride) {
    const nodes = new Map(); // `${side}|${epd}` -> node
    const errors = [];
    const lines = [], seenLines = new Set(); // every root-to-end line of every chapter, deduplicated
    let chapters = 0;
    const getNode = (side, pos) => {
      const k = side + '|' + keyOf(pos);
      let n = nodes.get(k);
      if (!n) {
        n = { k, side, fen: makeFen(pos.toSetup()), mine: pos.turn === side, moves: new Map(), parents: [], lines: 0 };
        nodes.set(k, n);
      }
      return n;
    };
    for (const game of parsePgn(pgnText)) {
      const start = startingPosition(game.headers);
      if (start.isErr) { errors.push('Bad starting position in a chapter'); continue; }
      chapters++;
      const tag = (game.headers.get('Orientation') || '').toLowerCase();
      const side = sideOverride !== 'auto' ? sideOverride : (tag === 'black' ? 'black' : 'white');
      const name = game.headers.get('Event') || 'Chapter ' + chapters;
      const ks = [], edges = [];
      const walk = (gnode, pos) => {
        const here = getNode(side, pos);
        ks.push(here.k);
        let leaves = 0;
        for (const child of gnode.children) {
          const san = child.data.san;
          const mv = parseSan(pos, san);
          if (!mv) { errors.push(`${name}: illegal move ${san}`); continue; }
          const next = pos.clone();
          const cleanSan = makeSan(pos, mv);
          next.play(mv);
          const nn = getNode(side, next);
          if (!here.moves.has(cleanSan)) {
            here.moves.set(cleanSan, { san: cleanSan, uci: makeUci(mv), to: nn.k });
            nn.parents.push({ k: here.k, san: cleanSan, uci: makeUci(mv) });
          }
          edges.push({ san: cleanSan, uci: makeUci(mv) });
          leaves += walk(child, next);
          edges.pop();
        }
        if (!leaves && edges.length) {
          const id = ks.join('>');
          if (!seenLines.has(id)) { seenLines.add(id); lines.push({ name, ks: [...ks], edges: [...edges] }); }
        }
        ks.pop();
        const l = Math.max(leaves, 1);
        here.lines = Math.max(here.lines, l);
        return l;
      };
      walk(game.moves, start.value);
    }
    const drillable = [...nodes.values()].filter(n => n.mine && n.moves.size > 0);
    return { nodes, drillable, errors, chapters, lines };
  }

  // weighted pick; weightFn(item) >= 0
  function pick(items, weightFn, rnd = Math.random) {
    const w = items.map(weightFn);
    const tot = w.reduce((a, b) => a + b, 0);
    if (!(tot > 0)) return items[Math.floor(rnd() * items.length)];
    let r = rnd() * tot;
    for (let i = 0; i < items.length; i++) { r -= w[i]; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  }

  // opponent reply: weighted by how many lines of the study run through it
  function opponentReply(tree, node, rnd) {
    const opts = [...node.moves.values()];
    if (!opts.length) return null;
    return pick(opts, m => tree.nodes.get(m.to).lines, rnd);
  }

  // grade a legal move in a position belonging to a drill node
  function grade(tree, node, pos, move) {
    const mv = normalizeMove(pos, move);
    const san = makeSan(pos, mv);
    if (node.moves.has(san)) return { verdict: 'good', san, edge: node.moves.get(san) };
    const next = pos.clone(); next.play(mv);
    const known = tree.nodes.get(node.side + '|' + keyOf(next));
    if (known) return { verdict: 'transpose', san };
    return { verdict: 'bad', san };
  }

  // ---------- seeded randomness ----------
  // FNV-1a hash of the seed text, then mulberry32. Drill n of a seed always gets the same stream,
  // whatever happened in earlier drills, so any single drill can be replayed.
  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rngFor = (seed, drill) => mulberry32(hashStr(String(seed) + '#' + drill));

  // ---------- drills that play on past the study ----------
  // Pick a line uniformly from `lines`, then a start point on it:
  //   'any'  uniform over your-move positions on the line, plus the line's end
  //   'late' the same, restricted to the last 3 of those plus the end
  //   'end'  the line's end
  // mineAt(line, i): is it your move after i moves of the line?
  // Returns { line, s }: start after s moves of the line.
  function sampleStart(lines, mineAt, where, rnd) {
    if (!lines.length) return null;
    const line = lines[Math.floor(rnd() * lines.length)];
    const L = line.edges.length;
    const cand = [];
    for (let i = 0; i < L; i++) if (mineAt(line, i)) cand.push(i);
    cand.push(L);
    const pool = where === 'end' ? [L] : where === 'late' ? cand.slice(-4) : cand;
    return { line, s: pool[Math.floor(rnd() * pool.length)] };
  }

  // All legal moves, in a fixed order (by origin square, then target; promotions to each piece).
  // Castling is king-onto-rook, as chessops represents it, so each move appears once.
  function legalMoves(pos) {
    const out = [];
    for (const [from, tos] of pos.allDests()) {
      const pawn = pos.board.get(from).role === 'pawn';
      for (const to of tos) {
        if (pawn && (to >> 3 === 0 || to >> 3 === 7))
          for (const promotion of ['queen', 'rook', 'bishop', 'knight']) out.push({ from, to, promotion });
        else out.push({ from, to });
      }
    }
    return out;
  }

  // Opponent moves past the study: one draw from a conditional distribution of moves given the
  // position. Each sampler is (pos, rnd) -> move or null; add engine- or Maia-weighted ones here.
  const samplers = {
    uniform(pos, rnd) {
      const ms = legalMoves(pos);
      return ms.length ? ms[Math.floor(rnd() * ms.length)] : null;
    }
  };

  // Named openings (src/openings.tsv: ECO <tab> name <tab> SAN moves) -> lines from the start position.
  function parseOpenings(text) {
    const lines = [], errors = [];
    const start = startingPosition(new Map()).unwrap();
    for (const row of text.split('\n')) {
      if (!row || row[0] === '#') continue;
      const [eco, name, moves] = row.split('\t');
      const pos = start.clone(), edges = [], keys = [keyOf(pos)];
      for (const san of (moves || '').split(' ')) {
        const mv = parseSan(pos, san);
        if (!mv) { errors.push(`${eco} ${name}: illegal move ${san}`); edges.length = 0; break; }
        edges.push({ san: makeSan(pos, mv), uci: makeUci(mv) });
        pos.play(mv); keys.push(keyOf(pos));
      }
      if (edges.length) lines.push({ eco, name, edges, keys, key: keyOf(pos), id: moves, family: name.split(/[:,]/)[0].trim() });
    }
    // position (first four FEN fields, so move order doesn't matter) -> its name; first listed wins
    const byPos = new Map();
    for (const l of lines) if (!byPos.has(l.key)) byPos.set(l.key, l);
    // position -> every line passing through it, with the ply where it does (for the board explorer)
    const through = new Map();
    for (const l of lines) l.keys.forEach((k, ply) => { if (!through.has(k)) through.set(k, []); through.get(k).push({ l, ply }); });
    return { lines, errors, byPos, through };
  }

  // Board explorer: named lines through position `key` (ids), and the moves that continue them.
  // ok(id) keeps only lines passing the filter. Each move: { san, uci, key (after it), name, n },
  // n = filtered lines through the position after it; most lines first.
  const idsAt = (openings, key) => new Set((openings.through.get(key) || []).map(h => h.l.id));
  function nextMoves(openings, key, ok = () => true) {
    const m = new Map();
    for (const { l, ply } of openings.through.get(key) || []) {
      if (ply >= l.edges.length || m.has(l.edges[ply].san)) continue;
      m.set(l.edges[ply].san, { san: l.edges[ply].san, uci: l.edges[ply].uci, key: l.keys[ply + 1] });
    }
    return [...m.values()].map(x => {
      let n = 0; for (const id of idsAt(openings, x.key)) if (ok(id)) n++;
      return { ...x, name: openings.byPos.get(x.key) || null, n };
    }).filter(x => x.n).sort((a, b) => b.n - a.n);
  }

  // Search named openings: every word of the query must appear in "ECO name" (case and accents
  // ignored), so "caro adv", "b12", "king's gambit accepted" all work. Empty query -> all lines.
  const fold = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function searchOpenings(lines, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return lines;
    return lines.filter(l => { const h = l.hay || (l.hay = fold(l.eco + ' ' + l.name)); return words.every(w => h.includes(w)); });
  }
  // Group lines by family (the name before the first ':' or ','), keeping file order.
  function groupFamilies(lines) {
    const m = new Map();
    for (const l of lines) { if (!m.has(l.family)) m.set(l.family, []); m.get(l.family).push(l); }
    return [...m].map(([family, ls]) => ({ family, lines: ls }));
  }

  // Name of a game so far: the deepest position along it that has a name.
  // fens = positions in order (start first, current last). Returns the opening line, or null.
  function nameOf(openings, fens) {
    for (let i = fens.length - 1; i >= 0; i--) {
      const k = fens[i].split(' ').slice(0, 4).join(' ');
      if (openings.byPos.has(k)) return openings.byPos.get(k);
    }
    return null;
  }

  // ---------- engine scores ----------
  // Moves as Stockfish writes them (castling e1g1) <-> chessops moves (castling e1h1).
  function engineUci(pos, move) {
    const mv = normalizeMove(pos, move);
    const p = pos.board.get(mv.from), t = pos.board.get(mv.to);
    if (p && p.role === 'king' && t && t.role === 'rook' && t.color === p.color) {
      const rank = mv.from >> 3;
      return makeUci({ from: mv.from, to: rank * 8 + (mv.to > mv.from ? 6 : 2) });
    }
    return makeUci(mv);
  }
  const fromEngineUci = (pos, uci) => normalizeMove(pos, parseUci(uci));

  // One UCI "info ... pv ..." line -> { depth, multipv, cp | mate, bound, uci }; null otherwise.
  function parseInfo(line) {
    const m = / depth (\d+).*? score (cp|mate) (-?\d+)( (?:upper|lower)bound)?.*? pv (\S+)/.exec(line);
    if (!m) return null;
    const mp = / multipv (\d+)/.exec(line);
    const r = { depth: +m[1], multipv: mp ? +mp[1] : 1, bound: !!m[4], uci: m[5] };
    r[m[2]] = +m[3];
    return r;
  }
  // Win% for the side to move (Lichess's logistic curve in centipawns); mate = 100 or 0.
  function winPct(score) {
    if (score.mate != null) return score.mate > 0 ? 100 : 0;
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1);
  }
  // Win% given up versus the best move -> green within delta, amber up to 3*delta, red beyond.
  const lossVerdict = (loss, delta) => (loss <= delta ? 'good' : loss <= 3 * delta ? 'warn' : 'bad');

  return { build, pick, opponentReply, grade, keyOf, hashStr, rngFor, sampleStart, parseOpenings, searchOpenings, groupFamilies, nameOf, idsAt, nextMoves, legalMoves, samplers,
           engineUci, fromEngineUci, parseInfo, winPct, lossVerdict };
}
