// End-to-end smoke test: records two voices (camera, then mic), edits, exports a draft, checks for console errors.
// Usage: serve the repo root (e.g. `python3 -m http.server 8080`) then `node tests/e2e/run.mjs [baseUrl]`.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch { /* try next */ }
}
if (!pw) { console.error('Playwright not found. Install it or set PLAYWRIGHT_PATH.'); process.exit(2); }
const { chromium, devices } = pw;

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
const d = devices['iPhone 13'];
const ctx = await browser.newContext({
  viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, userAgent: d.userAgent.replace('Mobile/', 'Mobile/ '),
  hasTouch: false, permissions: ['camera', 'microphone'], serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

const S = (fn, arg) => page.evaluate(fn, arg);
const state = () => S(() => { const a = window.__acaloop; const p = a.S.project; return { tracks: p.tracks.map((t) => ({ key: t.key, en: t.en, clips: t.clips.map((c) => ({ ...c })), vol: t.vol, slot: t.slot })), rec: a.S.rec && a.S.rec.phase, playhead: a.S.playhead, exporting: !!a.S.exporting, last: a.lastExport || null, err: a.lastExportError || null, title: p.title }; });

try {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  log('app booted');

  // first-run tip -> dismiss
  await page.getByText('知道了').click();
  await page.waitForTimeout(500);

  // create a project
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'E2E 測試歌');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('E2E'));
  log('project created');

  // BPM 120 => one-bar count-in = 2 s
  await page.fill('#bpm', '120');
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 120);

  // --- voice 1: camera ---
  await page.click('#btn-rec');
  await page.click('#rec-cam');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, 'recording.jpg'), type: 'jpeg', quality: 72 });
  await page.waitForTimeout(2000);
  await page.click('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 1 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  log('voice 1 (camera) recorded');

  // --- voice 2: mic, new voice (deselect via the ghost lane) ---
  await page.click('#btn-start');
  const ghost = await S(() => { const t = window.__acaloop.timeline; const r = t.lanesEl.getBoundingClientRect(); return { x: r.left + 40, y: r.top + t.laneH * t.nTracks + 30 }; });
  await page.mouse.click(ghost.x, ghost.y);
  await page.waitForFunction(() => window.__acaloop.S.sel.track === null);
  await page.click('#btn-rec');
  await page.click('#rec-mic');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(3000);
  await page.click('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 2 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  let st = await state();
  assert(st.tracks.length === 2 && st.tracks.every((t) => t.clips.length === 1), 'two tracks with one clip each');
  log('voice 2 (mic) recorded');

  // preview with 2 cells
  await S(() => { const a = window.__acaloop; const t = a.S.project.tracks[1]; a.S.playhead = t.clips[0].at + 1.0; });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForTimeout(1200);
  await page.locator('#preview-frame').screenshot({ path: path.join(shots, 'preview-2cells.jpg'), type: 'jpeg', quality: 80 });

  // --- move a clip (select by tap, drag the body) ---
  const c0 = await S(() => {
    const a = window.__acaloop, t = a.timeline, tr = a.S.project.tracks[0], c = tr.clips[0];
    const r = t.lanesEl.getBoundingClientRect();
    const x1 = t.xOf(c.at), x2 = t.xOf(c.at + (c.out - c.in));
    return { x: r.left + (Math.max(0, x1) + Math.min(t.w - 10, x2)) / 2, y: r.top + 16 + 14, at: c.at };
  });
  await page.mouse.click(c0.x, c0.y);
  await page.waitForFunction(() => window.__acaloop.S.sel.clip !== null);
  await page.mouse.move(c0.x, c0.y);
  await page.mouse.down();
  await page.mouse.move(c0.x + 20, c0.y, { steps: 4 });
  await page.mouse.move(c0.x + 50, c0.y, { steps: 6 });
  await page.mouse.up();
  st = await state();
  assert(Math.abs(st.tracks[0].clips[0].at - c0.at) > 0.05, 'clip moved: ' + c0.at + ' -> ' + st.tracks[0].clips[0].at);
  log(`clip moved ${c0.at.toFixed(2)} -> ${st.tracks[0].clips[0].at.toFixed(2)}`);

  // --- volume: drag the volume line up ---
  const v0 = await S(() => {
    const a = window.__acaloop, t = a.timeline, tr = a.S.project.tracks[0], c = tr.clips[0];
    const r = t.lanesEl.getBoundingClientRect();
    const hh = t.laneH - 16 - 6;
    const vy = t.volY(1, 16, hh);
    const x1 = t.xOf(c.at), x2 = t.xOf(c.at + (c.out - c.in));
    return { x: r.left + (Math.max(0, x1) + Math.min(t.w - 10, x2)) / 2 - 20, y: r.top + vy };
  });
  await page.mouse.move(v0.x, v0.y);
  await page.mouse.down();
  await page.mouse.move(v0.x, v0.y - 8, { steps: 4 });
  await page.mouse.move(v0.x, v0.y - 14, { steps: 4 });
  await page.mouse.up();
  st = await state();
  assert(st.tracks[0].vol.length === 1 && st.tracks[0].vol[0] > 1, 'volume raised: ' + JSON.stringify(st.tracks[0].vol));
  log('volume changed ' + JSON.stringify(st.tracks[0].vol));

  // undo/redo sanity
  await page.click('#btn-undo');
  await page.waitForTimeout(200);
  await page.click('#btn-redo');
  await page.waitForTimeout(200);

  // main screen shot
  await S(() => { const a = window.__acaloop; a.S.playhead = a.S.project.tracks[1].clips[0].at + 1.0; a.timeline.fit(); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(shots, 'main.jpg'), type: 'jpeg', quality: 72 });

  // --- draft export ---
  await page.click('#btn-draft');
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout: 120000 });
  st = await state();
  assert(!st.err, 'export error: ' + st.err);
  assert(st.last && st.last.size > 0, 'export produced a blob');
  assert(/_draft\./.test(st.last.name), 'draft file name suffix');
  log(`draft export ok: ${st.last.name} ${st.last.size} bytes ${st.last.mime} in ${st.last.seconds.toFixed(1)}s, LUFS ~ ${st.last.lufs && st.last.lufs.toFixed(1)}`);
  if (process.env.E2E_SAVE) {
    const b64 = await S(async () => { const b = window.__acaloop.lastBlob; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); });
    writeFileSync(process.env.E2E_SAVE, Buffer.from(b64, 'base64'));
    log('saved export to ' + process.env.E2E_SAVE);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, 'export-done.jpg'), type: 'jpeg', quality: 72 });
  const renders = await S(() => window.__acaloop.S.project.renders.length);
  assert(renders === 1, 'render saved in project');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  await page.screenshot({ path: path.join(shots, '_failure.jpg'), type: 'jpeg', quality: 60 }).catch(() => {});
  errors.push(e.message);
}

await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E PASSED, no console errors');
