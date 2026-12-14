// E2E for the "many video takes" bug: records 8 camera takes, waits for the frame cache, checks that the live preview
// and a draft export show MOVING video in at least 6 cells. A second run simulates a phone decoder cap by making
// HTMLMediaElement.play() reject once 4 elements are playing.
// Usage: serve the repo root (e.g. `python3 -m http.server 8111`), then `node tests/e2e/many-videos.mjs [baseUrl]`.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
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
const outDir = mkdtempSync(path.join(tmpdir(), 'acaloop-mv-'));
const BASE = process.argv[2] || 'http://localhost:8111/';
const TAKES = 8;
const MIN_MOVING = 6;

const errors = [];
let step = 0;
const log = (m) => console.log(`[${String(++step).padStart(2, '0')}] ${m}`);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); };

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});

// Make play() reject when 4 elements are already playing (what an iPhone decoder cap looks like to the page).
const CAP_SCRIPT = () => {
  const orig = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play() {
    const playing = [...document.querySelectorAll('video')].filter((v) => v !== this && !v.paused && !v.ended).length;
    if (this.tagName === 'VIDEO' && this.paused && playing >= 4) return Promise.reject(new DOMException('decoder cap', 'NotAllowedError'));
    return orig.call(this);
  };
};

async function variant(name, { cap = false, noRvfc = false, doExport = true }) {
  const d = devices['iPhone 13'];
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, userAgent: d.userAgent.replace('Mobile/', 'Mobile/ '),
    hasTouch: true, permissions: ['camera', 'microphone'], serviceWorkers: 'block',
  });
  if (cap) await ctx.addInitScript(CAP_SCRIPT);
  // no requestVideoFrameCallback (older iOS): the cache must be built by seeking instead of playing
  if (noRvfc) await ctx.addInitScript(() => { delete HTMLVideoElement.prototype.requestVideoFrameCallback; });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  const S = (fn, arg) => page.evaluate(fn, arg);

  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.getByText('知道了').click();
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'Many takes');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('Many'));
  await page.fill('#bpm', '240'); // 4-beat count-in = 1 s
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 240);

  for (let i = 0; i < TAKES; i++) {
    await S(() => { const a = window.__acaloop; a.S.sel = { track: null, clip: null }; a.S.playhead = a.S.project.timing.r0 || 0; });
    await page.click('#btn-rec');
    await page.click('#rec-cam');
    await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
    await page.waitForTimeout(3000);
    await page.click('#btn-rec');
    await page.waitForFunction((n) => window.__acaloop.S.project.tracks.length === n && !window.__acaloop.S.rec, i + 1, { timeout: 20000 });
  }
  log(`${name}: ${TAKES} camera takes recorded`);

  const t0 = Date.now();
  await page.waitForFunction((n) => { const s = window.__acaloop.frames.summary(); return s.ready + s.failed >= n; }, TAKES, { timeout: 180000 });
  const sum = await S(() => window.__acaloop.frames.summary());
  assert(sum.ready === TAKES && sum.failed === 0, 'all frame caches ready: ' + JSON.stringify(sum));
  const per = await S(() => [...window.__acaloop.frames.st.values()].map((s) => ({ n: s.n, w: s.w, h: s.h, bytes: s.bytes })));
  log(`${name}: caches ready in ${((Date.now() - t0) / 1000).toFixed(1)}s after the last take; per take ${per[0].n} frames ${per[0].w}x${per[0].h}, ` +
    `${(per[0].bytes / 1048576).toFixed(2)} MB (${Math.round(per[0].bytes / per[0].n / 1024)} KB/frame); total ${(per.reduce((a, b) => a + b.bytes, 0) / 1048576).toFixed(1)} MB`);

  // ---- live preview: pixels of the cells must change while playing ----
  const info = await S(async () => {
    const { geometry } = await import('./js/core/layout.js');
    const a = window.__acaloop, P = a.S.project, G = geometry(P);
    return {
      r0: P.timing.r0 || 0,
      cells: P.tracks.filter((t) => t.slot !== null).map((t) => ({ key: t.key, rect: t.slot === 'lead' ? G.cell(...P.layout.lead) : G.cell(t.slot[0], t.slot[1]), at: t.clips[0].at, dur: t.clips[0].out - t.clips[0].in })),
    };
  });
  assert(info.cells.length === TAKES, 'eight visible cells');
  await S((r0) => { const a = window.__acaloop; a.S.playhead = r0 + 0.5; a.preview.dirty = true; }, info.r0);
  await page.waitForTimeout(600);
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__acaloop.S.playing);
  const diffs = await S(async ({ cells, r0 }) => {
    const a = window.__acaloop;
    const cv = document.getElementById('preview'), g = cv.getContext('2d');
    const k = cv.width / 1080;
    const snap = () => cells.map((c) => { const [x, y, w, h] = c.rect; return g.getImageData(Math.round((x + 20) * k), Math.round((y + 60) * k), Math.round((w - 40) * k), Math.round((h - 120) * k)).data; });
    while (a.S.playhead < r0 + 1.0) await new Promise((r) => setTimeout(r, 30));
    const A = snap(), pa = a.S.playhead;
    await new Promise((r) => setTimeout(r, 900));
    const B = snap(), pb = a.S.playhead;
    return { pa, pb, live: document.querySelectorAll('#pool video').length, stats: { ...a.frames.stats },
      d: A.map((x, i) => { let s = 0; const y = B[i]; for (let j = 0; j < x.length; j += 4) s += Math.abs(x[j] - y[j]) + Math.abs(x[j + 1] - y[j + 1]) + Math.abs(x[j + 2] - y[j + 2]); return s / (x.length / 4) / 3; }) };
  }, info);
  const moving = diffs.d.filter((v) => v > 0.5).length;
  log(`${name}: preview playhead ${diffs.pa.toFixed(2)} -> ${diffs.pb.toFixed(2)}, per-cell mean change ${diffs.d.map((v) => v.toFixed(1)).join(' ')} (${moving}/${TAKES} moving), live <video> in pool: ${diffs.live}, bitmap stats ${JSON.stringify(diffs.stats)}`);
  assert(moving >= MIN_MOVING, `preview: ${moving} cells moving, need >= ${MIN_MOVING}`);
  assert(diffs.live === 0, 'no live video decoders needed once caches are ready');
  await page.click('#btn-play');
  await page.waitForFunction(() => !window.__acaloop.S.playing);

  if (!cap && !noRvfc) {
    await S((r0) => { const a = window.__acaloop; a.S.playhead = r0 + 1.4; a.preview.dirty = true; }, info.r0);
    await page.waitForTimeout(900);
    await page.locator('#preview-frame').screenshot({ path: path.join(shots, 'eight-cells.jpg'), type: 'jpeg', quality: 70 });
    log(`${name}: screenshot docs/screenshots/eight-cells.jpg`);
  }

  if (!doExport) { await ctx.close(); return; }
  // ---- draft export: frames at two timestamps must differ inside the cells ----
  await page.click('#btn-draft');
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout: 240000 });
  const ex = await S(() => ({ err: window.__acaloop.lastExportError || null, last: window.__acaloop.lastExport }));
  assert(!ex.err, 'export error: ' + ex.err);
  const b64 = await S(async () => { const b = window.__acaloop.lastBlob; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); });
  const file = path.join(outDir, `${name}.${/mp4/.test(ex.last.mime) ? 'mp4' : 'webm'}`);
  writeFileSync(file, Buffer.from(b64, 'base64'));
  log(`${name}: draft export ${ex.last.size} bytes ${ex.last.mime} in ${ex.last.seconds.toFixed(1)}s; frame stats ${JSON.stringify(ex.last.frameStats)}`);
  const dur = parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
  log(`${name}: ffprobe duration ${dur.toFixed(2)}s`);
  const t1 = Math.max(0.3, info.cells[0].at - info.r0 + 0.8), t2 = t1 + 1.2;
  const grab = (t, c) => {
    const k = 0.5; // draft is 540x960
    const [x, y, w, h] = c.rect.map((v) => Math.round(v * k));
    return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=${w - 20}:${h - 60}:${x + 10}:${y + 30}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 });
  };
  const exDiffs = info.cells.map((c) => { const A = grab(t1, c), B = grab(t2, c); let s = 0; const n = Math.min(A.length, B.length); for (let i = 0; i < n; i++) s += Math.abs(A[i] - B[i]); return n ? s / n : 0; });
  const exMoving = exDiffs.filter((v) => v > 0.5).length;
  log(`${name}: export frames @${t1.toFixed(2)}s vs @${t2.toFixed(2)}s per-cell change ${exDiffs.map((v) => v.toFixed(1)).join(' ')} (${exMoving}/${TAKES} moving)`);
  assert(exMoving >= MIN_MOVING, `export: ${exMoving} cells moving, need >= ${MIN_MOVING}`);
  await ctx.close();
}

try {
  await variant('normal', { cap: false });
  await variant('decoder-cap', { cap: true });
  await variant('seek-capture', { noRvfc: true, doExport: false });
} catch (e) {
  console.error('E2E FAILED:', e.message);
  errors.push(e.message);
}

await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E PASSED (many videos), no console errors');
