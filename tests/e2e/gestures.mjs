// E2E for touch gestures (scroll vs zoom vs pan) and bar ranges, using real multi-touch via CDP.
// Usage: serve the repo root (python3 -m http.server 8113), then `node tests/e2e/gestures.mjs [baseUrl]`.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch { /* try next */ }
}
if (!pw) { console.error('Playwright not found. Install it or set PLAYWRIGHT_PATH.'); process.exit(2); }
const { chromium } = pw;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = path.join(root, 'docs/screenshots');
mkdirSync(shots, { recursive: true });
const BASE = process.argv[2] || 'http://localhost:8113/';

const errors = [];
let step = 0;
const log = (m) => console.log(`[${String(++step).padStart(2, '0')}] ${m}`);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1',
  serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const cdp = await ctx.newCDPSession(page);
const S = (fn, arg) => page.evaluate(fn, arg);

/* ---- multi-touch helpers: each finger is {x, y} with a stable id = its index ---- */
const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p.x, y: p.y, id })) });
/** Move fingers linearly from `from` to `to` in `steps` frames. */
async function gesture(from, to, { steps = 12, wait = 16, hold = 0 } = {}) {
  await send('touchStart', from);
  if (hold) await page.waitForTimeout(hold);
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    await send('touchMove', from.map((p, k) => ({ x: p.x + (to[k].x - p.x) * f, y: p.y + (to[k].y - p.y) * f })));
    await page.waitForTimeout(wait);
  }
  await send('touchEnd', []);
  await page.waitForTimeout(150);
}
const tap = async (x, y) => { await send('touchStart', [{ x, y }]); await page.waitForTimeout(40); await send('touchEnd', []); await page.waitForTimeout(80); };
const longPress = async (x, y, ms = 700) => { await send('touchStart', [{ x, y }]); await page.waitForTimeout(ms); await send('touchEnd', []); await page.waitForTimeout(150); };
const view = () => S(() => { const a = window.__acaloop; return { pps: a.S.view.pps, t0: a.S.view.t0, top: a.timeline.scroll.scrollTop }; });
/** Viewport coordinates of song time t on lane i (dy px below the lane top). */
const lanePt = (i, t, dy = 40) => S(({ i, t, dy }) => { const tl = window.__acaloop.timeline; const r = tl.lanesEl.getBoundingClientRect(); return { x: r.left + tl.xOf(t), y: r.top + tl.laneH * i + dy }; }, { i, t, dy });
const rulerPt = (t, dy = 10) => S(({ t, dy }) => { const tl = window.__acaloop.timeline; const r = tl.rulerEl.getBoundingClientRect(); return { x: r.left + tl.xOf(t), y: r.top + dy }; }, { t, dy });
const proj = () => S(() => window.__acaloop.S.project.tracks.map((t) => ({ key: t.key, clips: t.clips.map((c) => ({ file: c.file, at: c.at, in: c.in, out: c.out, loops: c.loops, id: c.id })) })));
const range = () => S(() => { const r = window.__acaloop.S.range; return r && { a: r.a, b: r.b, n0: r.n0, n1: r.n1 }; });
const total = async () => (await proj()).reduce((n, t) => n + t.clips.length, 0);

/** Mono 16-bit PCM WAV with a sine tone. */
function wav(seconds, hz = 220, sr = 8000) {
  const n = Math.round(seconds * sr), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 9000 * (0.5 + 0.5 * Math.sin(i / 700))), 44 + i * 2);
  return buf;
}

try {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.getByText('知道了').click();
  await page.waitForTimeout(400);
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'E2E 手勢');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('E2E'));

  /* ---- 7 tracks of a 5 s tone so the list scrolls ---- */
  await page.setInputFiles('#file', Array.from({ length: 7 }, (_, i) => ({ name: `voice${i + 1}.wav`, mimeType: 'audio/wav', buffer: wav(5, 200 + i * 20) })));
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 7, null, { timeout: 20000 });
  await S(() => { const a = window.__acaloop; a.S.sel = { track: null, clip: null }; a.S.view.pps = 20; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(300);
  const sc = await S(() => { const s = window.__acaloop.timeline.scroll; return { sh: s.scrollHeight, ch: s.clientHeight }; });
  assert(sc.sh > sc.ch + 100, `track list must overflow (scrollHeight ${sc.sh}, clientHeight ${sc.ch})`);
  log(`7 tracks imported; list scrolls (${sc.sh} > ${sc.ch})`);
  const css = await S(() => getComputedStyle(window.__acaloop.timeline.lanesEl).touchAction);
  assert(css === 'pan-y', 'lanes touch-action is pan-y, got ' + css);

  /* ---- one finger, mostly vertical: native scroll, no zoom, no pan ---- */
  const v0 = await view();
  let p = await lanePt(1, 7, 30); // empty lane area right of the 5 s clips
  await gesture([{ x: p.x, y: p.y + 40 }], [{ x: p.x + 6, y: p.y - 140 }]);
  let v1 = await view();
  assert(v1.top > 60, `vertical swipe scrolled the list (scrollTop ${v1.top})`);
  assert(v1.pps === v0.pps && near(v1.t0, v0.t0, 1e-9), `vertical swipe left zoom/pan untouched (${JSON.stringify(v0)} -> ${JSON.stringify(v1)})`);
  log(`one-finger vertical swipe scrolled by ${v1.top.toFixed(0)} px, pps ${v1.pps}, t0 unchanged`);

  /* ---- two fingers, parallel vertical drag: no zoom ---- */
  await S(() => { window.__acaloop.timeline.scroll.scrollTop = 0; });
  await page.waitForTimeout(100);
  const w0 = await view();
  p = await lanePt(1, 7, 30);
  await gesture([{ x: p.x - 20, y: p.y + 50 }, { x: p.x + 20, y: p.y + 50 }], [{ x: p.x - 20, y: p.y - 130 }, { x: p.x + 20, y: p.y - 130 }]);
  const w1 = await view();
  assert(w1.pps === w0.pps, `two-finger vertical drag did not zoom (${w0.pps} -> ${w1.pps})`);
  assert(w1.top > 60, `two-finger vertical drag scrolled the list (scrollTop ${w1.top})`);
  log(`two-finger vertical drag: pps unchanged (${w1.pps}), list scrolled to ${w1.top.toFixed(0)}`);

  /* ---- pinch out: zoom in, anchored at the centroid ---- */
  await S(() => { const a = window.__acaloop; a.timeline.scroll.scrollTop = 0; a.S.view.pps = 20; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(150);
  p = await lanePt(1, 7, 30);
  const refBefore = await S((x) => window.__acaloop.timeline.refOf(x - window.__acaloop.timeline.lanesEl.getBoundingClientRect().left), p.x);
  const z0 = await view();
  await gesture([{ x: p.x - 25, y: p.y }, { x: p.x + 25, y: p.y }], [{ x: p.x - 85, y: p.y + 3 }, { x: p.x + 85, y: p.y - 3 }], { steps: 14 });
  const z1 = await view();
  assert(z1.pps > z0.pps * 1.8, `pinch-out zoomed in (${z0.pps} -> ${z1.pps})`);
  const refAfter = await S((x) => window.__acaloop.timeline.refOf(x - window.__acaloop.timeline.lanesEl.getBoundingClientRect().left), p.x);
  assert(near(refAfter, refBefore, 0.35), `zoom anchored at the pinch centroid (${refBefore} vs ${refAfter})`);
  assert(near(z1.top, 0, 1), 'pinch did not scroll the list');
  log(`pinch-out: pps ${z0.pps} -> ${z1.pps.toFixed(1)}, centroid time ${refBefore.toFixed(2)} -> ${refAfter.toFixed(2)}`);

  /* ---- pinch in zooms out ---- */
  p = await lanePt(1, 7, 30);
  p = { x: Math.min(Math.max(p.x, 200), 330), y: p.y };
  await gesture([{ x: p.x - 90, y: p.y }, { x: p.x + 90, y: p.y }], [{ x: p.x - 30, y: p.y }, { x: p.x + 30, y: p.y }], { steps: 14 });
  const z2 = await view();
  assert(z2.pps < z1.pps * 0.7, `pinch-in zoomed out (${z1.pps} -> ${z2.pps})`);
  log(`pinch-in: pps ${z1.pps.toFixed(1)} -> ${z2.pps.toFixed(1)}`);

  /* ---- horizontal swipe pans time ---- */
  await S(() => { const a = window.__acaloop; a.S.view.pps = 20; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(100);
  const h0 = await view();
  p = await lanePt(2, 7, 30);
  await gesture([{ x: p.x, y: p.y }], [{ x: p.x - 100, y: p.y + 4 }]);
  const h1 = await view();
  assert(near(h1.t0 - h0.t0, 100 / 20, 0.6), `horizontal swipe panned time by ~5 s (${h1.t0 - h0.t0})`);
  assert(h1.pps === h0.pps && near(h1.top, h0.top, 1), 'pan neither zoomed nor scrolled');
  log(`horizontal swipe panned time by ${(h1.t0 - h0.t0).toFixed(2)} s`);

  /* ---- BPM 120: bars ---- */
  await page.fill('#bpm', '120');
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 120);
  assert(await S(() => window.__acaloop.S.project.tempo.beatsPerBar === 4), 'beatsPerBar stored as 4');
  await S(() => { const a = window.__acaloop; a.timeline.scroll.scrollTop = 0; a.S.view.pps = 30; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(300);
  const labels = await S(() => window.__acaloop.timeline.barLabels);
  assert([1, 2, 3, 4].every((n) => labels.includes(n)), 'bar numbers 1..4 rendered: ' + JSON.stringify(labels));
  log('bar numbers rendered on the ruler: ' + labels.slice(0, 8).join(','));
  // crowded zoom: labels thin out
  await S(() => { const a = window.__acaloop; a.S.view.pps = 6; a.timeline.dirty = true; });
  await page.waitForTimeout(150);
  const sparse = await S(() => window.__acaloop.timeline.barLabels);
  assert(sparse.length >= 1 && sparse.length < 10 && !sparse.includes(2), 'labels every N bars when crowded: ' + JSON.stringify(sparse));
  await S(() => { const a = window.__acaloop; a.S.view.pps = 30; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(150);

  /* ---- tap bar 2 on the ruler -> range 2.0-4.0 s ---- */
  let rp = await rulerPt(3.0);
  await tap(rp.x, rp.y);
  let r = await range();
  assert(r && r.a === 2 && r.b === 4 && r.n0 === 1 && r.n1 === 1, 'tap bar 2 selects 2.0-4.0 s: ' + JSON.stringify(r));
  await page.waitForSelector('#rangebar:not([hidden])');
  assert(await S(() => [...document.querySelectorAll('#rangebar button')].every((b) => b.getBoundingClientRect().height >= 44)), 'range toolbar targets >= 44px');
  log('tapped bar 2: range ' + r.a + '-' + r.b + ' s, toolbar visible');
  // tapping another bar extends; tapping inside collapses; same single bar clears
  rp = await rulerPt(7.0);
  await tap(rp.x, rp.y);
  r = await range();
  assert(r.n0 === 1 && r.n1 === 3, 'tap bar 4 extends to bars 2-4: ' + JSON.stringify(r));
  rp = await rulerPt(5.0);
  await tap(rp.x, rp.y);
  r = await range();
  assert(r.n0 === 2 && r.n1 === 2, 'tap inside collapses to that bar');
  await tap(rp.x, rp.y);
  assert((await range()) === null, 'tapping the only selected bar clears it');
  // drag along the ruler sweeps a range
  const d0 = await rulerPt(3.0), d1 = await rulerPt(7.5);
  await gesture([d0], [d1], { steps: 8 });
  r = await range();
  assert(r && r.n0 === 1 && r.n1 === 3 && r.b === 8, 'ruler drag sweeps bars 2-4: ' + JSON.stringify(r));
  log('range extend / collapse / clear / drag-sweep ok');

  /* ---- bar 2 again, copy all tracks (none selected), paste at bar 4 ---- */
  rp = await rulerPt(3.0);
  await gesture([rp], [rp], { steps: 1 }); // a tap-like press that does not sweep
  await S(() => { window.__acaloop.S.range = null; });
  await tap(rp.x, rp.y);
  r = await range();
  assert(r.a === 2 && r.b === 4, 'bar 2 selected again');
  assert(await S(() => window.__acaloop.S.sel.track === null), 'no track selected (copy applies to all tracks)');
  const before = await total();
  await page.getByRole('button', { name: '複製此段', exact: true }).click();
  assert((await total()) === before, 'copy does not add clips');
  // long-press empty lane space at t = 6.5 s (bar 4 starts at 6.0)
  const pe = await lanePt(0, 6.5, 40);
  await longPress(pe.x, pe.y);
  await page.waitForSelector('#ctx-menu.in');
  await page.getByRole('menuitem', { name: '貼上到這裡', exact: true }).click();
  await page.waitForTimeout(250);
  let tr = await proj();
  assert(tr.every((t) => t.clips.length === 2), 'every track got one pasted clip: ' + JSON.stringify(tr.map((t) => t.clips.length)));
  for (const t of tr) {
    const pc = t.clips.find((c) => c.at > 5);
    assert(pc && pc.at === 6 && pc.in === 2 && pc.out === 4, `clip lands at 6.0 s on ${t.key}: ` + JSON.stringify(pc));
    assert(pc.file === t.clips[0].file, 'same media on the same track');
  }
  assert((await total()) === before + 7, 'one new clip per track (7 tracks)');
  log('copy bar 2, pasted at bar 4: 7 fragments landed at 6.0 s on their own tracks');
  await page.click('#btn-undo');
  await page.waitForTimeout(250);
  assert((await total()) === before, 'undo removes the whole paste in one step');
  log('undo reverted the paste in one step');

  /* ---- long press inside the range opens the range menu ---- */
  const pi = await lanePt(0, 3.0, 40);
  await longPress(pi.x, pi.y);
  await page.waitForSelector('#ctx-menu.in');
  const items = await S(() => [...document.querySelectorAll('#ctx-menu button')].map((b) => b.textContent));
  assert(['複製此段', '剪下此段', '刪除此段', '在小節線切開', '循環播放此段'].every((l) => items.includes(l)), 'range menu items: ' + JSON.stringify(items));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  /* ---- split at bar lines, delete range: one undo step each ---- */
  await S(() => { const a = window.__acaloop; a.S.sel = { track: null, clip: null }; });
  await page.click('#btn-snap'); await page.click('#btn-snap'); // refresh the toolbar via a state event
  assert((await page.textContent('#rb-label')).includes('全部聲部'), 'toolbar says all tracks');
  await page.getByRole('button', { name: '在小節線切開', exact: true }).click();
  await page.waitForTimeout(250);
  tr = await proj();
  assert(tr.every((t) => t.clips.length === 3), 'split makes 3 fragments per track: ' + JSON.stringify(tr.map((t) => t.clips.length)));
  await page.click('#btn-undo'); await page.waitForTimeout(200);
  assert((await total()) === before, 'undo split');
  await page.getByRole('button', { name: '刪除此段', exact: true }).click();
  await page.waitForTimeout(250);
  tr = await proj();
  assert(tr.every((t) => t.clips.length === 2 && !t.clips.some((c) => c.at < 4 - 1e-6 && c.at + (c.out - c.in) > 2 + 1e-6)), 'delete leaves a hole at 2-4 s');
  await page.click('#btn-undo'); await page.waitForTimeout(200);
  assert((await total()) === before, 'undo delete');
  log('split + delete work and undo in one step each');

  /* ---- loop this range ---- */
  await page.getByRole('button', { name: '循環播放此段', exact: true }).click();
  await page.waitForTimeout(300);
  const lr = await S(() => ({ loop: window.__acaloop.S.loop, range: window.__acaloop.S.loopRange }));
  assert(lr.loop && lr.range && lr.range[0] === 2 && lr.range[1] === 4, 'loop range set to 2-4: ' + JSON.stringify(lr));
  await S(() => window.__acaloop.engine.pause());
  await page.click('#btn-loop');
  log('loop this range sets loop 2-4 s');

  /* ---- selected-clip gestures, ruler bands, seek beyond the end, lane reachability (3 viewports) ---- */
  const reset = async () => {
    await S(() => { const a = window.__acaloop; a.S.range = null; a.S.sel = { track: null, clip: null }; a.S.playhead = 0; a.S.view.pps = 30; a.S.view.t0 = -0.5; a.S.loop = false; a.timeline.scroll.scrollTop = 0; a.timeline.dirty = true; });
    await page.waitForTimeout(300);
  };
  const clipOf = async (i) => (await proj())[i].clips[0];
  const selectLane = async (i) => { const q = await lanePt(i, 2.5, 22); await tap(q.x, q.y); assert(await S((i) => window.__acaloop.S.sel.track === window.__acaloop.S.project.tracks[i].key && !!window.__acaloop.S.sel.clip, i), 'clip on lane ' + i + ' selected'); };
  const hasMenu = () => S(() => !!document.querySelector('#ctx-menu.in'));

  for (const vp of [{ width: 390, height: 780 }, { width: 375, height: 667 }, { width: 412, height: 915 }]) {
    const tag = `${vp.width}x${vp.height}`;
    await page.setViewportSize(vp);
    await page.waitForTimeout(500);
    await reset();

    /* ruler geometry: tall enough, with a scrub band >= 32 px below the bar numbers */
    const rh = await S(() => window.__acaloop.timeline.rulerEl.getBoundingClientRect().height);
    assert(rh >= 56, `${tag}: ruler is >= 56 px tall (${rh})`);

    /* vertical swipe starting on a SELECTED clip scrolls the list and leaves the clip alone */
    await selectLane(0);
    const c0 = await clipOf(0);
    let q = await lanePt(0, 2.5, 22);
    await gesture([{ x: q.x, y: q.y + 30 }], [{ x: q.x + 4, y: q.y - 140 }]);
    let v = await view();
    const c1 = await clipOf(0);
    assert(v.top > 40, `${tag}: vertical swipe on a selected clip scrolled the list (${v.top})`);
    assert(c1.at === c0.at && (await proj())[0].clips.length === 1, `${tag}: the selected clip did not move on a vertical swipe`);
    log(`${tag}: vertical swipe on a selected clip scrolls the list by ${v.top.toFixed(0)} px, clip untouched`);
    await S(() => { window.__acaloop.timeline.scroll.scrollTop = 0; });
    await page.waitForTimeout(150);

    /* horizontal drag on the selected clip moves it (no scroll) */
    q = await lanePt(0, 2.5, 22);
    await gesture([q], [{ x: q.x + 60, y: q.y + 3 }]);
    const c2 = await clipOf(0);
    assert(c2.at > c0.at + 1.2 && c2.at < c0.at + 3.3, `${tag}: horizontal drag moved the clip by ~2 s (${c0.at} -> ${c2.at})`);
    assert((await view()).top < 2, `${tag}: horizontal move did not scroll`);
    await page.click('#btn-undo'); await page.waitForTimeout(200);
    assert((await clipOf(0)).at === c0.at, `${tag}: undo restored the clip`);
    log(`${tag}: horizontal drag moves the selected clip (${c0.at} -> ${c2.at.toFixed(2)})`);

    /* cross-lane move, variant 1: hold 350 ms (free move armed), then drag down one lane */
    await selectLane(0);
    q = await lanePt(0, 2.5, 22);
    const tgt = await lanePt(1, 2.5, 22);
    await gesture([q], [{ x: q.x, y: tgt.y }], { hold: 350 });
    let pr = await proj();
    assert(pr[0].clips.length === 0 && pr[1].clips.some((c) => c.id === c0.id), `${tag}: hold + drag moved the clip to lane 2`);
    assert(!(await hasMenu()), `${tag}: no context menu after hold + drag`);
    assert((await view()).top < 2, `${tag}: free move did not scroll the list`);
    await page.click('#btn-undo'); await page.waitForTimeout(200);
    pr = await proj();
    assert(pr[0].clips.some((c) => c.id === c0.id), `${tag}: undo moved it back to lane 1`);
    log(`${tag}: 250 ms hold + drag moves the clip across lanes`);

    /* cross-lane move, variant 2: start horizontally, then continue vertically */
    await selectLane(0);
    q = await lanePt(0, 2.5, 22);
    await send('touchStart', [q]); await page.waitForTimeout(40);
    for (let i = 1; i <= 6; i++) { await send('touchMove', [{ x: q.x + i * 4, y: q.y }]); await page.waitForTimeout(16); }
    for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: q.x + 24, y: q.y + (tgt.y - q.y) * i / 8 }]); await page.waitForTimeout(16); }
    await send('touchEnd', []); await page.waitForTimeout(200);
    pr = await proj();
    assert(pr[1].clips.some((c) => c.id === c0.id), `${tag}: horizontal-then-vertical drag changed lane`);
    await page.click('#btn-undo'); await page.waitForTimeout(200);

    /* a stationary press (700 ms) on the selected clip still opens the clip menu */
    await selectLane(0);
    q = await lanePt(0, 2.5, 22);
    await longPress(q.x, q.y, 700);
    assert(await hasMenu(), `${tag}: long press on the selected clip opens the menu`);
    assert((await clipOf(0)).at === c0.at, `${tag}: the menu press did not move the clip`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(250);
    log(`${tag}: a 0.7 s still press on the selected clip opens the menu`);

    /* ruler scrub band: a drag starting below the bar numbers moves the playhead; the bar band does not */
    await reset();
    const sb = await rulerPt(2, 44), se = await rulerPt(5, 44);
    await gesture([sb], [se], { steps: 10 });
    let ph = await S(() => window.__acaloop.S.playhead);
    assert(near(ph, 5, 0.3), `${tag}: ruler scrub band drag moved the playhead to ~5 s (${ph})`);
    assert((await range()) === null, `${tag}: scrubbing did not select bars`);
    // grab the playhead head inside the bar band
    const hb = await rulerPt(5, 8), he = await rulerPt(3, 8);
    await gesture([hb], [he], { steps: 10 });
    ph = await S(() => window.__acaloop.S.playhead);
    assert(near(ph, 3, 0.3) && (await range()) === null, `${tag}: dragging the playhead head scrubs even in the bar band (${ph})`);
    log(`${tag}: scrub band and playhead head both scrub; no accidental bar selection`);

    /* long press on a bar number opens the range menu for that bar */
    await reset();
    const bn = await rulerPt(3.0, 10);
    await longPress(bn.x, bn.y, 700);
    await page.waitForSelector('#ctx-menu.in');
    r = await range();
    const items2 = await S(() => [...document.querySelectorAll('#ctx-menu button')].map((b) => b.textContent));
    assert(r && r.n0 === 1 && r.n1 === 1, `${tag}: long press selected bar 2 (${JSON.stringify(r)})`);
    assert(['複製此段', '剪下此段', '刪除此段', '在小節線切開', '循環播放此段'].every((l) => items2.includes(l)), `${tag}: range menu from a bar number: ` + JSON.stringify(items2));
    await page.keyboard.press('Escape'); await page.waitForTimeout(250);
    await S(() => { window.__acaloop.S.range = null; });
    log(`${tag}: long press on a bar number opens the range menu`);

    /* every lane can be long-pressed while a clip is selected (scrolling the list when needed) */
    await reset();
    const nl = await S(() => window.__acaloop.S.project.tracks.length);
    for (let i = 0; i < nl; i++) {
      await S((i) => { const a = window.__acaloop; a.timeline.scroll.scrollTop = Math.max(0, i * a.timeline.laneH - 20); }, i);
      await page.waitForTimeout(200);
      await selectLane(i);
      const lp = await lanePt(i, 7.5, 40);
      const free = await S(({ x, y }) => { const e = document.elementFromPoint(x, y); return e && e.id; }, lp);
      assert(free === 'lanes', `${tag}: lane ${i + 1} is not covered by the toolbar (element: ${free})`);
      await longPress(lp.x, lp.y, 700);
      assert(await hasMenu(), `${tag}: long press on lane ${i + 1} opens the lane menu`);
      await page.keyboard.press('Escape'); await page.waitForTimeout(250);
    }
    log(`${tag}: all ${nl} lanes can be long-pressed with a clip selected`);
  }

  /* seek beyond the song end, then paste from the toolbar */
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(400);
  await reset();
  await S(() => { const a = window.__acaloop; a.S.view.pps = 10; a.S.view.t0 = -0.5; a.timeline.dirty = true; });
  await page.waitForTimeout(200);
  const lim = await S(() => { const tl = window.__acaloop.timeline; return { far: tl.seekRef(1e6), end: 5 + 1.9 }; });
  assert(lim.far > lim.end + 20, `playhead limit leaves room beyond the end (${lim.far})`);
  await selectLane(2);
  await page.keyboard.press('Control+c');
  await page.waitForTimeout(150);
  const s0 = await rulerPt(1, 44), s1 = await rulerPt(20, 44);
  await gesture([s0], [s1], { steps: 12 });
  const ph2 = await S(() => window.__acaloop.S.playhead);
  assert(near(ph2, 20, 0.5), `scrubbed beyond the song end (${ph2})`);
  await page.click('#cb-paste');
  await page.waitForTimeout(300);
  const pr = await proj();
  const pasted = pr[2].clips.find((c) => c.at > 10);
  assert(pasted && near(pasted.at, ph2, 0.5), 'toolbar paste landed beyond the end at the playhead: ' + JSON.stringify(pr[2].clips.map((c) => c.at)));
  log(`seek to ${ph2.toFixed(1)} s (song ends at 6.9 s), toolbar paste landed at ${pasted.at.toFixed(2)} s`);
  await page.click('#btn-undo'); await page.waitForTimeout(250);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(300);

  /* ---- screenshot: bars + range toolbar, selected track clip ---- */
  await S(() => { const a = window.__acaloop; a.S.playhead = 0; a.S.view.pps = 30; a.S.view.t0 = -0.5; a.S.sel = { track: null, clip: null }; a.timeline.scroll.scrollTop = 0; a.timeline.dirty = true; });
  rp = await rulerPt(5.0);
  await S(() => { window.__acaloop.S.range = null; });
  await tap(rp.x, rp.y);
  const rp2 = await rulerPt(7.0);
  await tap(rp2.x, rp2.y);
  await page.waitForTimeout(3500); // let the toasts fade
  await page.screenshot({ path: path.join(shots, 'bars.jpg'), type: 'jpeg', quality: 72 });
  await page.click('#rb-close');
  assert((await range()) === null, 'x clears the range');
  log('screenshot saved; x clears the range');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  await page.screenshot({ path: path.join(shots, '_failure.jpg'), type: 'jpeg', quality: 60 }).catch(() => {});
  errors.push(e.message);
}

await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E (gestures) PASSED, no console errors');
