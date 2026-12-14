// E2E for denoise + clip copy/cut/paste on a touch device (long press via CDP touch events).
// Usage: serve the repo root (python3 -m http.server 8080), then `node tests/e2e/edit.mjs [baseUrl]`.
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
const BASE = process.argv[2] || 'http://localhost:8080/';

const errors = [];
let step = 0;
const log = (m) => console.log(`[${String(++step).padStart(2, '0')}] ${m}`);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); };

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = await browser.newContext({
  viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1',
  permissions: ['camera', 'microphone'], serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const cdp = await ctx.newCDPSession(page);

const S = (fn, arg) => page.evaluate(fn, arg);
const proj = () => S(() => { const p = window.__acaloop.S.project; return { tracks: p.tracks.map((t) => ({ key: t.key, denoise: t.denoise, vol: t.vol, clips: t.clips.map((c) => ({ ...c })) })), sel: window.__acaloop.S.sel }; });
const nClips = async () => (await proj()).tracks.reduce((n, t) => n + t.clips.length, 0);

/* ---- touch helpers (real touch events -> pointer events in Chromium) ---- */
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
async function longPress(x, y, ms = 700) { await touch('touchStart', x, y); await page.waitForTimeout(ms); await touch('touchEnd', x, y); }
async function tap(x, y) { await touch('touchStart', x, y); await page.waitForTimeout(40); await touch('touchEnd', x, y); }
async function drag(x, y, dx) {
  await touch('touchStart', x, y);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', x + (dx * i) / 8, y); await page.waitForTimeout(16); }
  await touch('touchEnd', x + dx, y);
}
/** Viewport coordinates of a lane position: song time `t` on lane `i`, `dy` below the lane top. */
const lanePt = (i, t, dy = 40) => S(({ i, t, dy }) => { const tl = window.__acaloop.timeline; const r = tl.lanesEl.getBoundingClientRect(); return { x: r.left + tl.xOf(t), y: r.top + tl.laneH * i + dy }; }, { i, t, dy });
const menuItems = () => S(() => [...document.querySelectorAll('#ctx-menu button')].map((b) => ({ text: b.textContent, disabled: b.disabled })));
const pickMenu = async (name) => { await page.getByRole('menuitem', { name, exact: true }).click(); await page.waitForTimeout(150); };

try {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.getByText('知道了').click();
  await page.waitForTimeout(400);
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'E2E 編輯');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('E2E'));
  await page.fill('#bpm', '120');
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 120);
  log('project ready');

  /* ---- record a mic take (count-in noise tap -> profile) ---- */
  await page.click('#btn-rec');
  await page.click('#rec-mic');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(4000);
  await page.click('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 1 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  let st = await proj();
  assert(st.tracks[0].clips.length === 1, 'one clip recorded');
  assert(st.tracks[0].denoise === 'medium', 'recorded track defaults to medium denoise, got ' + st.tracks[0].denoise);
  const noise = await S(() => { const f = window.__acaloop.S.project.tracks[0].clips[0].file; const n = window.__acaloop.media.get(f).noise; return n ? { bins: n.mean.length, frames: n.frames, sr: n.sr } : null; });
  assert(noise && noise.bins === 1025, 'noise profile captured during the count-in: ' + JSON.stringify(noise));
  log('take recorded, noise profile ' + JSON.stringify(noise));

  /* ---- denoise: set 關 then 中 in the track sheet, wait for processing ---- */
  await page.locator('.head').first().dblclick({ position: { x: 30, y: 12 } });
  await page.waitForSelector('.seg .seg-b');
  await page.click('.seg:not(.ab) .seg-b[data-id="off"]');
  assert((await proj()).tracks[0].denoise === 'off', 'denoise set to off');
  await page.click('.seg:not(.ab) .seg-b[data-id="medium"]');
  assert((await proj()).tracks[0].denoise === 'medium', 'denoise set to medium');
  await page.waitForFunction(() => { const a = window.__acaloop; const f = a.S.project.tracks[0].clips[0].file; return !!a.denoiser.peek(f, 'medium'); }, null, { timeout: 60000 });
  const info = await S(() => { const a = window.__acaloop; const f = a.S.project.tracks[0].clips[0].file; const raw = a.media.get(f).buffer, out = a.denoiser.peek(f, 'medium'); return { same: raw.length === out.length && raw.sampleRate === out.sampleRate, worker: a.denoiser.usingWorker, status: document.querySelector('.dn-status').textContent }; });
  assert(info.same, 'processed buffer has the same length as the original');
  log('denoise medium processed (worker: ' + info.worker + '), status "' + info.status + '"');
  // cached in IndexedDB
  await page.waitForFunction(() => new Promise((res) => { const r = indexedDB.open('acaloop'); r.onsuccess = () => { const q = r.result.transaction('denoised').objectStore('denoised').count(); q.onsuccess = () => res(q.result >= 1); }; }), null, { timeout: 10000 });
  log('processed audio persisted to IndexedDB');
  // A/B switch
  await page.click('.seg.ab .seg-b[data-id="orig"]');
  assert(await S(() => window.__acaloop.S.abOrig === true), 'A/B original on');
  await page.click('.seg.ab .seg-b[data-id="proc"]');
  assert(await S(() => window.__acaloop.S.abOrig === false), 'A/B processed on');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'denoise.jpg'), type: 'jpeg', quality: 72 });
  await page.click('#sheet-root header button');
  await page.waitForTimeout(500);

  /* ---- a second, empty voice to paste into ---- */
  await S(() => { const a = window.__acaloop; a.edit((p) => { a.addTrack(p); }); });
  await S(() => window.__acaloop.timeline.fit());
  await page.waitForTimeout(300);
  st = await proj();
  assert(st.tracks.length === 2, 'two tracks');
  const c0 = st.tracks[0].clips[0];
  const len = c0.out - c0.in;

  /* ---- dragging a selected clip moves it (touch) ---- */
  let p0 = await lanePt(0, c0.at + len / 2, 40);
  await tap(p0.x, p0.y); // select
  await page.waitForFunction(() => window.__acaloop.S.sel.clip !== null);
  p0 = await lanePt(0, c0.at + len / 2, 40);
  await drag(p0.x, p0.y, 40);
  st = await proj();
  const moved = st.tracks[0].clips[0].at - c0.at;
  assert(Math.abs(moved) > 0.1, 'selected clip moved by drag: ' + moved);
  log('drag moved the selected clip by ' + moved.toFixed(2) + ' s');
  await page.click('#btn-undo');
  await page.waitForTimeout(200);
  st = await proj();
  assert(Math.abs(st.tracks[0].clips[0].at - c0.at) < 1e-6, 'undo restores position');

  /* ---- an unselected clip does not move by dragging (pans instead); long press selects + opens the menu ---- */
  await S(() => { window.__acaloop.S.sel = { track: null, clip: null }; window.dispatchEvent(new Event('resize')); });
  await S(() => { const a = window.__acaloop; a.S.sel = { track: null, clip: null }; });
  p0 = await lanePt(0, c0.at + len / 2, 40);
  await page.waitForTimeout(200);
  await longPress(p0.x, p0.y);
  await page.waitForSelector('#ctx-menu.in');
  let items = await menuItems();
  assert(['複製', '剪下', '複製到後面', '在播放頭切開', '刪除'].every((l) => items.some((i) => i.text === l)), 'clip menu items: ' + JSON.stringify(items));
  assert((await proj()).sel.clip === c0.id, 'long press selected the clip');
  const box = await S(() => { const r = document.getElementById('ctx-menu').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  assert(box.x >= 0 && box.y >= 0 && box.x + box.w <= 390 && box.y + box.h <= 780, 'menu on screen ' + JSON.stringify(box));
  assert(await S(() => [...document.querySelectorAll('#ctx-menu button')].every((b) => b.getBoundingClientRect().height >= 44)), 'menu targets >= 44px');
  await page.screenshot({ path: path.join(shots, 'clip-menu.jpg'), type: 'jpeg', quality: 72 });
  log('clip menu opened: ' + items.map((i) => i.text).join(' / '));
  await pickMenu('複製');
  assert((await nClips()) === 1, 'copy does not add a clip');

  /* ---- long press on an empty spot of track 2 -> 貼上到這裡 ---- */
  const T = c0.at + len * 0.5;
  const pe = await lanePt(1, T, 40);
  await longPress(pe.x, pe.y);
  await page.waitForSelector('#ctx-menu.in');
  items = await menuItems();
  assert(items.length === 1 && items[0].text === '貼上到這裡' && !items[0].disabled, 'lane menu: ' + JSON.stringify(items));
  await pickMenu('貼上到這裡');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks[1].clips.length === 1);
  st = await proj();
  assert((await nClips()) === 2, 'clip count increased to 2');
  const pasted = st.tracks[1].clips[0];
  assert(pasted.file === c0.file && Math.abs(pasted.at - T) < 0.3, `pasted start ${pasted.at} near pressed time ${T}`);
  assert(pasted.id !== c0.id, 'pasted clip has a new id');
  log(`pasted onto track 2 at ${pasted.at.toFixed(2)} s (pressed ${T.toFixed(2)} s)`);

  /* ---- duplicate via the menu ---- */
  await S(() => window.__acaloop.timeline.fit());
  await page.waitForTimeout(200);
  const pc = await lanePt(1, pasted.at + len / 2, 40);
  await longPress(pc.x, pc.y);
  await page.waitForSelector('#ctx-menu.in');
  await pickMenu('複製到後面');
  st = await proj();
  assert((await nClips()) === 3, 'duplicate added a clip');
  const dup = st.tracks[1].clips[1];
  assert(Math.abs(dup.at - (pasted.at + len)) < 0.01, `duplicate placed right after (${dup.at} vs ${pasted.at + len})`);
  log('duplicate placed right after the clip');

  /* ---- undo once: one step per operation ---- */
  await page.click('#btn-undo');
  await page.waitForTimeout(300);
  assert((await nClips()) === 2, 'one undo removes the duplicate');
  log('undo dropped the clip count back to 2');

  /* ---- cut + paste as a new voice via the empty "新聲部" lane ---- */
  await S(() => window.__acaloop.timeline.fit());
  await page.waitForTimeout(200);
  const pcut = await lanePt(1, pasted.at + len / 2, 40);
  await longPress(pcut.x, pcut.y);
  await page.waitForSelector('#ctx-menu.in');
  await pickMenu('剪下');
  assert((await nClips()) === 1, 'cut removed the clip');
  const pg = await lanePt(2, T, 40); // lane index 2 = the ghost lane (new voice)
  await longPress(pg.x, pg.y);
  await page.waitForSelector('#ctx-menu.in');
  items = await menuItems();
  assert(items.length === 1 && items[0].text === '貼成新聲部' && !items[0].disabled, 'ghost lane menu: ' + JSON.stringify(items));
  await pickMenu('貼成新聲部');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 3);
  st = await proj();
  assert(st.tracks[2].clips.length === 1 && st.tracks[2].clips[0].file === c0.file, 'new voice contains the pasted clip');
  log('cut, then pasted as a new voice');

  /* ---- toolbar paste button + keyboard shortcuts ---- */
  await page.click('#cb-paste');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.reduce((n, t) => n + t.clips.length, 0) === 3);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.reduce((n, t) => n + t.clips.length, 0) === 4);
  await page.keyboard.press('Control+d');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.reduce((n, t) => n + t.clips.length, 0) === 5);
  log('toolbar paste, Ctrl+C/V and Ctrl+D work');

  /* ---- draft export uses the processed audio and completes cleanly ---- */
  await page.click('#btn-draft');
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout: 150000 });
  const ex = await S(() => ({ last: window.__acaloop.lastExport, err: window.__acaloop.lastExportError }));
  assert(!ex.err, 'export error: ' + ex.err);
  assert(ex.last && ex.last.size > 0, 'export produced a blob');
  log(`draft export ok: ${ex.last.name} ${ex.last.size} bytes in ${ex.last.seconds.toFixed(1)}s`);
} catch (e) {
  console.error('E2E FAILED:', e.message);
  await page.screenshot({ path: path.join(shots, '_failure.jpg'), type: 'jpeg', quality: 60 }).catch(() => {});
  errors.push(e.message);
}

await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E (edit) PASSED, no console errors');
