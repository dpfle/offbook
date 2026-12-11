// Node test of the pure logic in src/core.js (no browser).  Run: npm install && npm test
import { readFileSync } from 'node:fs';
import { parsePgn, startingPosition } from 'chessops/pgn';
import { parseSan, makeSan } from 'chessops/san';
import { makeFen, parseFen } from 'chessops/fen';
import { makeUci, parseUci } from 'chessops';
import { normalizeMove, Chess } from 'chessops/chess';
import { makeCore } from '../src/core.js';

const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
const C = makeCore({ parsePgn, startingPosition, parseSan, makeSan, makeFen, makeUci, parseUci, normalizeMove });
const pos = n => Chess.fromSetup(parseFen(n.fen).unwrap()).unwrap();

const t = C.build(readFileSync(new URL('../src/sample.pgn', import.meta.url), 'utf8'), 'auto');
assert(t.chapters === 4 && t.errors.length === 0, `sample parses: ${t.chapters} chapters, ${t.drillable.length} drill positions`);

const n1 = t.drillable.find(n => n.fen.startsWith('rnbqkbnr/pppppppp/8/8/4P3'));
assert(n1 && [...n1.moves.keys()].join() === 'c6', 'after 1.e4 the repertoire move is c6');
assert(C.grade(t, n1, pos(n1), parseUci('c7c6')).verdict === 'good', 'c6 graded good');
assert(C.grade(t, n1, pos(n1), parseUci('e7e5')).verdict === 'bad', 'e5 graded bad');

// 2.Nc3 d5 3.Nf3 and 2.Nf3 d5 3.Nc3 reach the same position -> one merged node
const merged = t.drillable.filter(n => n.moves.has('Bg4') && n.parents.length >= 2);
assert(merged.length === 1, 'transposition merged into one node with two parents');

const w = C.build('[Orientation "white"]\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *', 'auto');
const wn = w.drillable.find(n => n.moves.has('O-O'));
assert(C.grade(w, wn, pos(wn), parseUci('e1g1')).verdict === 'good', 'castling dragged as e1g1 normalizes to O-O');

// ---------- lines, seeds, sampler, engine helpers ----------
assert(t.lines.length === 12, `sample has 12 distinct lines (got ${t.lines.length})`);
assert(t.lines.every(l => l.ks.length === l.edges.length + 1), 'each line: one more position than moves');
const end = t.lines.find(l => l.edges.map(e => e.san).join(' ') === 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 O-O Nc6');
assert(end, 'Advance main line recorded in full, ending 6.O-O Nc6');

const seq = (seed, n, k) => { const r = C.rngFor(seed, n); return Array.from({ length: k }, r); };
assert(seq('abc', 3, 5).join() === seq('abc', 3, 5).join(), 'same seed and drill number -> same draws');
assert(seq('abc', 3, 5).join() !== seq('abc', 4, 5).join(), 'different drill number -> different draws');
assert(seq('abc', 1, 5).join() !== seq('abd', 1, 5).join(), 'different seed -> different draws');
const u = seq('u', 1, 20000);
assert(u.every(x => x >= 0 && x < 1) && Math.abs(u.reduce((a, b) => a + b) / u.length - 0.5) < 0.01, 'draws in [0,1), mean about 1/2');

const mineT = (l, i) => t.nodes.get(l.ks[i]).mine;
for (const where of ['any', 'late', 'end']) {
  let ok = true;
  for (let n = 1; n <= 300; n++) {
    const { line, s } = C.sampleStart(t.lines, mineT, where, C.rngFor('x', n));
    const L = line.edges.length;
    if (s < 0 || s > L || (s < L && !t.nodes.get(line.ks[s]).mine) || (where === 'end' && s !== L)) ok = false;
  }
  assert(ok, `start points valid for '${where}' (your move on the line, or the line's end)`);
}
{ // lines are picked uniformly: 12 lines, 12000 draws, chi-square with 11 df (99.9% point is 31.3)
  const cnt = new Map(); const N = 12000;
  for (let n = 0; n < N; n++) { const { line } = C.sampleStart(t.lines, mineT, 'end', C.rngFor('chi', n)); cnt.set(line, (cnt.get(line) || 0) + 1); }
  const e = N / t.lines.length, chi = [...t.lines].reduce((a, l) => a + ((cnt.get(l) || 0) - e) ** 2 / e, 0);
  assert(cnt.size === 12 && chi < 31.3, `line choice looks uniform (chi-square ${chi.toFixed(1)} on 11 df)`);
}

const fpos = fen => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
assert(C.legalMoves(fpos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).length === 20, 'start position: 20 legal moves');
const kiwi = fpos('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
assert(C.legalMoves(kiwi).length === 48, 'Kiwipete: 48 legal moves (castling counted once each side)');
const promo = fpos('8/P6k/8/8/8/8/8/K7 w - - 0 1');
assert(C.legalMoves(promo).length === 3 + 4, 'a7 pawn: 4 promotion moves + 3 king moves');
{ // uniform sampler: each of the 20 opening moves about 1/20
  const st = fpos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const r = C.rngFor('samp', 0), cnt = new Map(), N = 20000;
  for (let i = 0; i < N; i++) { const u2 = makeUci(C.samplers.uniform(st, r)); cnt.set(u2, (cnt.get(u2) || 0) + 1); }
  const e = N / 20, chi = [...cnt.values()].reduce((a, c) => a + (c - e) ** 2 / e, 0);
  assert(cnt.size === 20 && chi < 43.8, `uniform sampler: chi-square ${chi.toFixed(1)} on 19 df`);
  const r1 = C.rngFor('rep', 7), r2 = C.rngFor('rep', 7);
  assert([1, 2, 3, 4, 5].every(() => makeUci(C.samplers.uniform(st, r1)) === makeUci(C.samplers.uniform(st, r2))), 'sampler replays exactly from the seed');
}
assert(C.samplers.uniform(fpos('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), Math.random) === null, 'stalemate: sampler returns no move');

assert(C.engineUci(kiwi, parseUci('e1h1')) === 'e1g1' && C.engineUci(kiwi, parseUci('e1g1')) === 'e1g1', 'castling short -> e1g1 for the engine');
assert(C.engineUci(kiwi, parseUci('e1a1')) === 'e1c1', 'castling long -> e1c1 for the engine');
assert(makeUci(C.fromEngineUci(kiwi, 'e1c1')) === 'e1a1', 'engine e1c1 -> chessops e1a1');
assert(C.engineUci(promo, { from: 48, to: 56, promotion: 'knight' }) === 'a7a8n', 'underpromotion keeps its piece');

const i1 = C.parseInfo('info depth 15 seldepth 28 multipv 2 score cp -19 nodes 5 nps 5 hashfull 1 time 9 pv c1g5 h7h6');
assert(i1 && i1.depth === 15 && i1.multipv === 2 && i1.cp === -19 && i1.uci === 'c1g5' && !i1.bound, 'parse info line with multipv');
const i2 = C.parseInfo('info depth 9 seldepth 12 score mate -3 lowerbound nodes 1 pv e8d8');
assert(i2 && i2.mate === -3 && i2.bound && i2.multipv === 1, 'parse mate score with bound flag');
assert(C.parseInfo('info string NNUE evaluation using nn.bin') === null, 'non-search info ignored');
assert(Math.abs(C.winPct({ cp: 0 }) - 50) < 1e-9 && C.winPct({ mate: 2 }) === 100 && C.winPct({ mate: -1 }) === 0, 'win%: 50 at 0.00, 100/0 for mates');
assert(Math.abs(C.winPct({ cp: 30 }) - 52.76) < 0.01, 'win%: +0.30 -> 52.76');
assert(C.lossVerdict(4.9, 5) === 'good' && C.lossVerdict(10, 5) === 'warn' && C.lossVerdict(15.1, 5) === 'bad', 'verdict bands: <=d green, <=3d amber, else red');

// ---------- named openings ----------
const ops = C.parseOpenings(readFileSync(new URL('../src/openings.tsv', import.meta.url), 'utf8'));
assert(ops.errors.length === 0 && ops.lines.length > 3000, `openings file: ${ops.lines.length} lines, all legal`);
const ck = ops.lines.find(l => l.name === 'Caro-Kann Defense: Advance Variation');
assert(ck && ck.eco === 'B12' && ck.edges.map(e => e.san).join(' ') === 'e4 c6 d4 d5 e5', 'Caro-Kann Advance = B12, 1.e4 c6 2.d4 d5 3.e5');
{
  const mineW = (l, i) => i % 2 === 0;
  const { line, s } = C.sampleStart(ops.lines, mineW, 'end', C.rngFor('eco', 1));
  const again = C.sampleStart(ops.lines, mineW, 'end', C.rngFor('eco', 1));
  assert(s === line.edges.length && again.line === line, `seeded opening pick replays (${line.eco} ${line.name})`);
}

{ // naming: deepest named position, also after a transposition
  const play = sans => { const p = fpos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), fens = [makeFen(p.toSetup())];
    for (const x of sans) { p.play(parseSan(p, x)); fens.push(makeFen(p.toSetup())); } return fens; };
  const n1 = C.nameOf(ops, play(['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'h4']));
  assert(n1 && n1.eco === 'B12' && n1.name.startsWith('Caro-Kann Defense: Advance Variation'), `deepest name kept past the named move: ${n1 && n1.eco + ' ' + n1.name}`);
  const a = C.nameOf(ops, play(['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'])), b = C.nameOf(ops, play(['c4', 'e6', 'Nc3', 'Nf6', 'd4', 'Bb4']));
  assert(a && b && a === b && a.name.startsWith('Nimzo-Indian'), `transposition gets the same name (${a && a.name})`);
  assert(C.nameOf(ops, play([])) === null, 'start position has no name');
}

{ // searching and grouping named openings
  const ids = new Set(ops.lines.map(l => l.id));
  assert(ids.size === ops.lines.length, 'each named line has a unique id (its moves)');
  const ck2 = C.searchOpenings(ops.lines, 'caro ADV');
  assert(ck2.length > 3 && ck2.every(l => l.name.startsWith('Caro-Kann Defense: Advance')), `search "caro ADV": ${ck2.length} lines`);
  assert(C.searchOpenings(ops.lines, 'b12').every(l => l.eco === 'B12'), 'search by ECO code');
  assert(C.searchOpenings(ops.lines, 'grunfeld').some(l => l.name.includes('Grünfeld')), 'search ignores accents');
  assert(C.searchOpenings(ops.lines, '  ').length === ops.lines.length, 'empty search = all lines');
  const fams = C.groupFamilies(ops.lines);
  const sic = fams.find(f => f.family === 'Sicilian Defense');
  assert(fams.length > 100 && sic && sic.lines.length > 300, `${fams.length} families; Sicilian Defense has ${sic && sic.lines.length} lines`);
  assert(fams.reduce((a, f) => a + f.lines.length, 0) === ops.lines.length, 'families partition the lines');
}

{ // board explorer: lines through a position and the moves that continue them
  const start = ops.lines[0].keys[0];
  assert(C.idsAt(ops, start).size === ops.lines.length, 'every named line passes through the start position');
  const nx = C.nextMoves(ops, start);
  assert(nx.length > 10 && nx[0].n >= nx[1].n && nx.some(x => x.san === 'e4'), `first moves: ${nx.slice(0, 3).map(x => x.san + ' ' + x.n).join(', ')}`);
  const ckA = new Set(C.searchOpenings(ops.lines, 'caro advance').map(l => l.id));
  const e4 = C.nextMoves(ops, start, id => ckA.has(id));
  assert(e4.length === 1 && e4[0].san === 'e4' && e4[0].n === ckA.size, 'filtered first moves: only 1.e4 leads to the Caro-Kann Advance');
  const c6 = C.nextMoves(ops, e4[0].key, id => ckA.has(id));
  assert(c6.length === 1 && c6[0].san === 'c6' && c6[0].name && c6[0].name.name === 'Caro-Kann Defense', `1.e4 c6 is named: ${c6[0] && c6[0].name && c6[0].name.name}`);
}

{ const p = fpos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), fens = [makeFen(p.toSetup())];
  for (const x of ['e4', 'e5', 'Ke2', 'Ke7']) { p.play(parseSan(p, x)); fens.push(makeFen(p.toSetup())); }
  const n = C.nameOf(ops, fens);
  assert(n && n.name === 'Double Bongcloud Counterattack', 'local extra name: 1.e4 e5 2.Ke2 Ke7'); }
