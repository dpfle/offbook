#!/usr/bin/env python3
"""Headless end-to-end test: plays drills through the real page in Chromium.

Needs: npm install, pip install playwright, and a Chromium/Chrome
(`playwright install chromium`, or pass --chrome /path/to/chrome).
Builds dist/test.html (local import map), serves the repo root, clicks moves on the board.
Exits non-zero if any check fails.
"""
import asyncio, subprocess, sys, time, pathlib
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
subprocess.run([sys.executable, str(ROOT / "tools" / "build.py"), "--local"], check=True)
nm = ROOT / "nm"
if not nm.exists():
    nm.symlink_to(ROOT / "node_modules")
chrome = sys.argv[sys.argv.index("--chrome") + 1] if "--chrome" in sys.argv else None
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "-d", str(ROOT)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
fails = []

def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)

async def sq_xy(page, sq):
    x, y, w = await page.eval_on_selector('#board', 'e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width]}')
    side = await page.evaluate('__dbg.S.side')
    f, r = 'abcdefgh'.index(sq[0]), int(sq[1]) - 1
    cx, cy = (f, 7 - r) if side == 'white' else (7 - f, r)
    s = w / 8
    return x + s * (cx + .5), y + s * (cy + .5)

async def play(page, uci):
    for sq in (uci[:2], uci[2:4]):
        x, y = await sq_xy(page, sq)
        await page.mouse.click(x, y)
        await page.wait_for_timeout(120)

async def wait_turn(page, timeout=20000):
    """Wait until the board takes a move from the user, or the drill is over."""
    await page.wait_for_function(
        "!__dbg.S.busy || /complete|Checkmate|Stalemate|Draw/.test(document.getElementById('vTitle').textContent)",
        timeout=timeout)

async def recall(page):
    print('-- study moves only')
    for trial in range(4):
        if trial == 1:  # a deliberate wrong move first
            legal = await page.evaluate("[...__dbg.cg.state.movable.dests.entries()].flatMap(([o,ds])=>ds.map(d=>o+d))")
            rep = await page.evaluate("[...__dbg.S.node.moves.values()].map(m=>m.uci)")
            wrong = next(m for m in legal if m not in rep)
            await play(page, wrong); await page.wait_for_timeout(200)
            v = await page.inner_text('#vTitle')
            check(v in ('Not your line', 'Not your move here'), f'wrong move {wrong} -> {v}')
            await page.wait_for_timeout(800)
        for _ in range(8):
            mv = await page.evaluate('[...__dbg.S.node.moves.values()][0].uci')
            await play(page, mv); await page.wait_for_timeout(700)
            v = await page.inner_text('#vTitle')
            print('    ', mv, '->', v, '|', await page.inner_text('#line'))
            if v.startswith('Line complete'):
                break
        check(v.startswith('Line complete'), f'drill {trial + 1} reaches the end of the line')
        nm = await page.get_attribute('#lineName', 'title') or ''
        check('Caro-Kann' in nm or 'Pawn' in nm, f'study drill shows its opening name: {nm}')
        await page.click('#next'); await page.wait_for_timeout(700)

FIRST_LEGAL = "(() => { const S = __dbg.S; return __dbg.makeUci(__dbg.C.legalMoves(S.pos)[0]); })()"
STUDY_MOVE = "(() => { const S = __dbg.S; return S.node ? [...S.node.moves.values()][0].uci : null; })()"

async def cont_drill(page, n, pick):
    """Replay drill n of the current seed; the user plays `pick` ('first' legal move, or 'engine' best)."""
    await page.evaluate(f"__dbg.S && (__dbg.S.busy = true); document.getElementById('replay').click()") if n is None else None
    await page.wait_for_timeout(500)
    verdicts = []
    for _ in range(40):
        await wait_turn(page)
        title = await page.inner_text('#vTitle')
        if await page.evaluate('__dbg.S.busy'):
            break
        mv = await page.evaluate(STUDY_MOVE)
        if mv is None:
            if pick in ('engine', 'second'):
                top = await page.evaluate('__dbg.S.an')
                retry = verdicts and verdicts[-1][1] == 'Mistake'   # second choice was too weak: play the best
                b = top[1 if pick == 'second' and len(top) > 1 and not retry else 0]['uci']
                mv = await page.evaluate(f"__dbg.makeUci(__dbg.C.fromEngineUci(__dbg.S.pos, '{b}'))")
            else:
                mv = await page.evaluate(FIRST_LEGAL)
        await play(page, mv)
        await page.wait_for_timeout(300)
        await page.wait_for_function("!/^Checking/.test(document.getElementById('vTitle').textContent)", timeout=20000)
        txt = __import__('re').sub(r' They played .*', '', await page.inner_text('#vText'))   # the reply may already be shown
        verdicts.append((mv, await page.inner_text('#vTitle'), txt))
    line = await page.inner_text('#line')
    return line, verdicts, await page.inner_text('#vTitle'), await page.inner_text('#vText')

async def cont(page):
    print('-- play on past the study')
    await page.select_option('#mode', 'cont')
    await page.select_option('#ctx', 'study')
    await page.wait_for_function("__dbg.Eng.state === 'ready' || __dbg.Eng.state === 'failed'", timeout=20000)
    check(await page.evaluate("__dbg.Eng.state") == 'ready', 'engine loads in the page: ' + await page.text_content('#engStat'))
    await page.select_option('#start', 'end'); await page.select_option('#past', '3')
    await page.fill('#delta', '50'); await page.dispatch_event('#delta', 'change')   # accept everything: replay test
    await page.fill('#seed', 'e2e-seed'); await page.dispatch_event('#seed', 'change')
    await page.wait_for_timeout(300)
    check(await page.inner_text('#drillNo') == 'Seed e2e-seed · drill 1', 'seed applied, drill 1')
    a = await cont_drill(page, 1, 'first')
    print('     run 1:', a[0], '|', a[2], '|', a[3])
    check(a[2].startswith('Drill complete') or 'mate' in a[2] or 'Draw' in a[2] or 'Stale' in a[2], 'drill 1 ends after 3 moves past the line')
    await page.click('#replay')
    b = await cont_drill(page, 1, 'first')
    print('     run 2:', b[0])
    check(a[0] == b[0], 'replaying drill 1 with the same moves gives the same opponent moves')
    await page.click('#next')
    c = await cont_drill(page, 2, 'first')
    check(c[0] != a[0], 'drill 2 differs from drill 1')
    # fresh seed via reload: same seed + drill number -> same game
    await page.fill('#seed', 'e2e-seed'); await page.press('#seed', 'Enter')
    d = await cont_drill(page, 1, 'first')
    check(d[0] == a[0], 're-entering the seed restarts the same sequence')
    # saved seeds
    await page.click('#saveSeed')
    opts = await page.eval_on_selector_all('#seeds option', 'os=>os.map(o=>o.textContent)')
    check('e2e-seed' in opts, 'seed saved to the dropdown')
    await page.click('#newSeed'); await page.wait_for_timeout(300)
    await page.select_option('#seeds', label='e2e-seed'); await page.wait_for_timeout(300)
    e = await cont_drill(page, 1, 'first')
    check(e[0] == a[0], 'picking the saved seed replays the same drill')
    # named openings: drawn opening played to its end, then random moves; replays from the seed
    await page.select_option('#ctx', 'eco'); await page.select_option('#start', 'end')
    await page.fill('#seed', 'eco-seed'); await page.dispatch_event('#seed', 'change')
    await page.wait_for_function("__dbg.S && __dbg.S.cont && !__dbg.S.book", timeout=20000)
    name = await page.get_attribute('#lineName', 'title')
    plan_len = await page.evaluate('__dbg.S.plan.line.edges.length')
    shown = await page.evaluate('__dbg.S.line.length')
    check(bool(__import__('re').match(r'^[A-E]\d\d ', name)) and shown == plan_len, f'opening shown and played to its end: {name} ({plan_len} moves)')
    h = await cont_drill(page, 1, 'first')
    print('     eco run 1:', h[0])
    await page.click('#replay')
    h2 = await cont_drill(page, 1, 'first')
    check(h[0] == h2[0] and await page.get_attribute('#lineName', 'title') == name, 'opening drill replays exactly')
    # picking openings: search, tick a family, drills draw only from it; a saved seed remembers the pick
    await page.click('#pickOpen'); await page.wait_for_timeout(300)
    pc = await page.evaluate("[document.querySelectorAll('#pbBoard piece').length, document.querySelector('#pbBoard').getBoundingClientRect().width]")
    check(pc[0] >= 30 and pc[1] > 200, f'opening picker shows its own board ({pc[0]} pieces, {pc[1]:.0f}px)')
    await page.fill('#pickQ', 'caro advance'); await page.wait_for_timeout(400)
    info = await page.inner_text('#pickInfo')
    nx = await page.eval_on_selector_all('#pickNext .nx b', 'bs => bs.map(b => b.textContent)')
    check(nx == ['1.e4'], f'filtered next moves from the start: {nx}')
    await page.click('#pickNext .nx'); await page.click('#pickNext .nx'); await page.wait_for_timeout(200)
    check('Caro-Kann Defense' in await page.inner_text('#pbName'), 'explorer names 1.e4 c6 as the Caro-Kann')
    await page.click('#pvLines'); await page.wait_for_timeout(200)
    rows = await page.eval_on_selector_all('#pickList [data-id]', 'xs => xs.length')
    await page.click('#pvMoves'); await page.click('#pbReset')
    check(rows > 3, f'lines view lists the matching lines ({rows})')
    await page.click('#pickAll'); await page.wait_for_timeout(200)
    summ = await page.inner_text('#pickSum')
    await page.click('#pickGo'); await page.wait_for_timeout(800)
    names = []
    for k in range(6):
        names.append(await page.evaluate('__dbg.S.plan ? __dbg.S.plan.line.name : ""') or await page.evaluate("__dbg.S.line.length"))
        await page.click('#next'); await page.wait_for_timeout(500)
    print('     pick:', info, '|', summ, '|', names[:3])
    check(all(isinstance(n, str) and n.startswith('Caro-Kann Defense: Advance') for n in names), 'drills draw only from the ticked openings')
    await page.fill('#seed', 'picked'); await page.dispatch_event('#seed', 'change'); await page.wait_for_timeout(500)
    first = await page.evaluate('__dbg.S.plan.line.id')
    await page.click('#saveSeed')
    await page.click('#pickOpen'); await page.click('#pickNone'); await page.click('#pickGo'); await page.wait_for_timeout(500)
    check('all' in await page.inner_text('#pickSum'), 'Clear ticks goes back to all named lines')
    await page.select_option('#seeds', label=await page.evaluate("[...document.querySelectorAll('#seeds option')].find(o=>o.textContent.startsWith('picked')).textContent"))
    await page.wait_for_timeout(600)
    check(await page.evaluate('__dbg.S.plan.line.id') == first and 'ticked' in await page.inner_text('#pickSum'),
          'choosing the saved seed restores its ticked openings and replays drill 1')
    await page.click('#pickOpen'); await page.click('#pickNone'); await page.click('#pickGo'); await page.wait_for_timeout(500)
    await page.select_option('#start', 'any')
    found = False
    for k in range(2, 12):     # 'anywhere': some drill starts before the opening's end
        await page.click('#next'); await page.wait_for_timeout(600)
        if await page.evaluate('__dbg.S.plan && __dbg.S.plan.i < __dbg.S.plan.line.edges.length'):
            found = True; break
    check(found, "'Anywhere on a line' starts some opening drills before the opening ends")
    await page.select_option('#ctx', 'study')
    # engine grading at the real tolerance: engine moves are green; a blunder is red
    await page.fill('#delta', '5'); await page.dispatch_event('#delta', 'change')
    await page.fill('#seed', 'grading'); await page.dispatch_event('#seed', 'change')
    g = await cont_drill(page, 1, 'engine')
    past = [v for m, v, _ in g[1] if v not in ('Correct', 'Drill complete')]   # the last verdict is folded into 'Drill complete'
    print('     engine moves:', g[1], '|', g[3])
    check(all(v == 'Good move' for v in past) and "engine's choice" in g[3] and 'Clean run' in g[3],
          'engine best moves are graded Good move')
    # reproducibility: the engine's second choices, run twice with the eval cache emptied in between
    await page.fill('#seed', 'repro'); await page.dispatch_event('#seed', 'change')
    await page.evaluate('__dbg.Eng.clearCache()')
    r1 = await cont_drill(page, 1, 'second')
    await page.evaluate('__dbg.Eng.clearCache()')
    await page.click('#replay')
    r2 = await cont_drill(page, 1, 'second')
    print('     second-choice verdicts:', [(m, v) for m, v, _ in r1[1]], '|', r1[3])
    check(r1[1] == r2[1] and r1[3] == r2[3], 'fresh searches give identical numbers and verdicts on replay')
    n0 = await page.evaluate('__dbg.Eng.cacheSize()')
    await page.click('#replay'); await page.wait_for_timeout(300)
    r3 = await cont_drill(page, 1, 'second')
    n1 = await page.evaluate('__dbg.Eng.cacheSize()')
    check(r3[1] == r1[1] and n0 == n1 and n0 > 0, f'second pass is served from the session cache (no new searches; {n0} cached)')
    # a blunder: hang the queen if possible, else any move the engine rates far below best
    await page.click('#next'); await page.wait_for_timeout(500)
    for _ in range(12):
        await wait_turn(page)
        if await page.evaluate('__dbg.S.node') is None or await page.evaluate('__dbg.S.busy'):
            break
        await play(page, await page.evaluate(STUDY_MOVE)); await page.wait_for_timeout(500)
    if not await page.evaluate('__dbg.S.busy'):
        top = await page.evaluate('__dbg.S.an')
        # search every legal move for a big loss and play the worst-scoring one
        worst = await page.evaluate("""(async () => {
            const S = __dbg.S, C = __dbg.C, fen = __dbg.makeFen(S.pos.toSetup());
            const r = await __dbg.Eng.analyse(fen, { multipv: 99, nodes: 100000 });
            const w = r[r.length - 1];
            return __dbg.makeUci(C.fromEngineUci(S.pos, w.uci));
        })()""")
        await play(page, worst)
        await page.wait_for_function("!/^Checking/.test(document.getElementById('vTitle').textContent)", timeout=20000)
        v = await page.inner_text('#vTitle')
        print('     worst move', worst, '->', v, '|', await page.inner_text('#vText'))
        check(v == 'Mistake', 'the worst legal move is graded Mistake and snapped back')
        await page.wait_for_timeout(1000)
        check(not await page.evaluate('__dbg.S.busy'), 'board accepts a retry after a Mistake')

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path=chrome, args=['--no-sandbox'])
        page = await br.new_page(viewport={'width': 1100, 'height': 1000})
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto('http://localhost:8765/dist/test.html')
        await page.wait_for_function('window.__drillReady', timeout=10000)
        await page.evaluate("document.getElementById('auto').checked=false")
        await page.wait_for_timeout(600)
        check(await page.input_value('#mode') == 'cont' and await page.input_value('#ctx') == 'eco',
              'first visit (no study saved): play-on mode with named openings')
        await page.wait_for_function("__dbg.S && __dbg.S.cont && document.getElementById('lineName').textContent", timeout=20000)
        print('     first drill:', await page.get_attribute('#lineName', 'title'), '|', await page.inner_text('#line'))
        await page.select_option('#mode', 'recall'); await page.wait_for_timeout(700)
        await recall(page)
        await cont(page)
        await page.screenshot(path=str(ROOT / 'screenshots' / 'e2e-last.png'))
        check(not errs, 'page errors: ' + (', '.join(errs) or 'none'))
        await br.close()

try:
    asyncio.run(main())
finally:
    srv.terminate()
print(f"\n{len(fails)} check(s) failed" if fails else "\nall checks passed")
sys.exit(1 if fails else 0)
