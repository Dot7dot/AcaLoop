// E2E: export robustness. (a) failed frame cache: retry once, else warn and let the user continue; (b) page hidden
// mid-export aborts cleanly; (c) AudioContext suspended mid-export aborts without hanging. After each abort a new export works.
// Usage: serve the repo root (python3 -m http.server 8132), then `node tests/e2e/export-robust.mjs [baseUrl]`.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch { /* try next */ }
}
if (!pw) { console.error('Playwright not found. Install it or set PLAYWRIGHT_PATH.'); process.exit(2); }
const { chromium, devices } = pw;
const BASE = process.argv[2] || 'http://localhost:8132/';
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
  hasTouch: true, permissions: ['camera', 'microphone'], serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const S = (fn, arg) => page.evaluate(fn, arg);

async function resetResult() { await S(() => { const a = window.__acaloop; a.lastExport = null; a.lastExportError = null; }); }
async function waitResult(timeout = 120000) {
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout });
  return S(() => ({ ok: !!window.__acaloop.lastExport, err: window.__acaloop.lastExportError || null, size: window.__acaloop.lastExport && window.__acaloop.lastExport.size }));
}
async function closeDone() { // dismiss the "export done" sheet if shown
  await page.keyboard.press('Escape');
  await S(() => { document.querySelectorAll('#sheet-root .backdrop, #sheet-root [data-close]').forEach((e) => e.click()); });
}
async function startDraft() { await resetResult(); await closeDone(); await page.waitForSelector('#btn-draft:not([disabled])', { timeout: 10000 }); await page.click('#btn-draft'); }
async function waitRecording() {
  await page.waitForFunction(() => /錄製成品/.test(document.getElementById('export-msg').textContent), null, { timeout: 60000 });
}
async function ensureIdle() { await page.waitForFunction(() => !window.__acaloop.S.exporting, null, { timeout: 20000 }); }

try {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.getByText('知道了').click();
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'Robust');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('Robust'));
  await page.fill('#bpm', '240');
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 240);
  await page.click('#btn-rec');
  await page.click('#rec-cam');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(3000);
  await page.click('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 1 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  await page.waitForFunction(() => { const s = window.__acaloop.frames.summary(); return s.total === 1 && s.ready === 1; }, null, { timeout: 60000 });
  log('one camera take recorded, frame cache ready');

  // ---- (a1) cache fails once: the exporter retries and succeeds, no dialog ----
  await S(() => {
    const a = window.__acaloop, f = a.frames, [id, st] = [...f.st][0];
    const orig = f.capture.bind(f);
    let n = 0;
    f.capture = (i, s) => (n++ === 0 ? Promise.reject(new Error('simulated failure')) : orig(i, s));
    window.__restoreCapture = () => { f.capture = orig; };
    f.drop(id, { purge: true });
    f.request(st.entry);
  });
  await page.waitForFunction(() => window.__acaloop.frames.summary().failed === 1, null, { timeout: 20000 });
  await startDraft();
  let r = await waitResult(180000);
  assert(r.ok && !r.err, 'export after one-off cache failure should succeed: ' + JSON.stringify(r));
  assert(await page.locator('#export-failed-box').count() === 0, 'no failure dialog expected after a successful retry');
  log(`(a1) failed cache retried automatically, export ok (${r.size} bytes)`);
  await ensureIdle();

  // ---- (a2) cache fails permanently: warning appears, 繼續匯出 still produces a file ----
  await S(() => {
    const a = window.__acaloop, f = a.frames, [id, st] = [...f.st][0];
    f.capture = () => Promise.reject(new Error('permanent failure'));
    f.drop(id, { purge: true });
    f.request(st.entry);
  });
  await page.waitForFunction(() => window.__acaloop.frames.summary().failed === 1, null, { timeout: 20000 });
  await startDraft();
  await page.waitForSelector('#export-continue', { timeout: 60000 });
  const txt = await page.locator('#export-failed-box').innerText();
  assert(/影像準備失敗/.test(txt) && /VOICE 1|聲部/.test(txt), 'warning lists the affected voice: ' + txt);
  await page.click('#export-continue');
  r = await waitResult(180000);
  assert(r.ok && !r.err, 'export after 繼續匯出 should produce a file: ' + JSON.stringify(r));
  log(`(a2) permanent failure: warning shown, continued export ok (${r.size} bytes)`);
  await ensureIdle();
  // cancelling at the warning works too
  await startDraft();
  await page.waitForSelector('#export-abort', { timeout: 60000 });
  await page.click('#export-abort');
  await ensureIdle();
  assert(!(await S(() => window.__acaloop.lastExportError)), 'cancel is not an error');
  log('(a2) cancel at the warning cleans up');
  await S(() => window.__restoreCapture());
  await S(() => { const f = window.__acaloop.frames, [id, st] = [...f.st][0]; f.drop(id, { purge: true }); f.request(st.entry); });
  await page.waitForFunction(() => window.__acaloop.frames.summary().ready === 1, null, { timeout: 60000 });

  // ---- (b) page hidden mid-export ----
  await startDraft();
  await waitRecording();
  const tb = Date.now();
  await S(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  r = await waitResult(15000);
  assert(!r.ok && r.err === 'interrupted', 'hidden export should abort as interrupted: ' + JSON.stringify(r));
  assert(Date.now() - tb < 15000, 'abort must not hang');
  assert(/匯出被中斷/.test(await page.locator('#toasts').innerText()), 'interruption message shown');
  await ensureIdle();
  assert(await S(() => document.querySelectorAll('#pool video').length) === 0, 'pool is clean after abort');
  await S(() => {
    delete document.hidden; delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  log(`(b) hidden mid-export aborted in ${Date.now() - tb} ms with the message`);
  await startDraft();
  r = await waitResult(180000);
  assert(r.ok, 'export after a hidden abort should work: ' + JSON.stringify(r));
  log('(b) second export ok');
  await ensureIdle();

  // ---- (c) AudioContext suspended mid-export ----
  await startDraft();
  await waitRecording();
  const tc = Date.now();
  await S(async () => { const { getCtx } = await import('./js/audio.js'); await getCtx().suspend(); });
  r = await waitResult(15000);
  assert(!r.ok && r.err === 'interrupted', 'suspended export should abort: ' + JSON.stringify(r));
  assert(Date.now() - tc < 15000, 'abort must not hang');
  await ensureIdle();
  log(`(c) ctx.suspend() mid-export aborted in ${Date.now() - tc} ms`);
  await startDraft();
  r = await waitResult(180000);
  assert(r.ok, 'export after a suspend abort should work: ' + JSON.stringify(r));
  log('(c) second export ok');
  await ensureIdle();

  // ---- user cancel mid-record still works ----
  await startDraft();
  await waitRecording();
  await page.click('#btn-export-cancel');
  await ensureIdle();
  assert(!(await S(() => window.__acaloop.lastExportError)), 'cancel mid-record is not an error');
  log('user cancel mid-record ok');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  errors.push(e.message);
}
await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E PASSED (export robustness)');
