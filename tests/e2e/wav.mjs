// End-to-end check of the audio-only export: records a mic voice, exports .wav, validates the RIFF/WAVE file.
// Usage: serve the repo root (e.g. `python3 -m http.server 8080`) then `node tests/e2e/wav.mjs [baseUrl]`.
// Screenshots go to /tmp (override with E2E_SHOTS=dir); nothing is written into docs/.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch { /* try next */ }
}
if (!pw) { console.error('Playwright not found. Install it or set PLAYWRIGHT_PATH.'); process.exit(2); }
const { chromium, devices } = pw;

const shots = process.env.E2E_SHOTS || '/tmp';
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
  viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, userAgent: d.userAgent.replace('Mobile/', 'Mobile/ '),
  hasTouch: false, permissions: ['camera', 'microphone'], serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const S = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.getByText('知道了').click();
  await page.waitForTimeout(400);
  log('app booted');

  // topbar layout: the new key must fit on one row without overflow at 375 and 390 px
  for (const w of [375, 390]) {
    await page.setViewportSize({ width: w, height: 780 });
    await page.waitForTimeout(150);
    const m = await S(() => {
      const row = document.querySelector('#topbar .row.a');
      const ids = ['btn-project', 'btn-import', 'btn-wav', 'btn-draft', 'btn-export'];
      const rs = ids.map((id) => document.getElementById(id).getBoundingClientRect());
      return { scroll: row.scrollWidth, client: row.clientWidth, tops: rs.map((r) => Math.round(r.top + r.height / 2)), right: Math.max(...rs.map((r) => r.right)), vw: innerWidth, order: ids.map((id) => [...row.children].indexOf(document.getElementById(id))), proj: Math.round(rs[0].width) };
    });
    assert(m.scroll <= m.client, `row a overflows at ${w}px: ${m.scroll} > ${m.client}`);
    assert(new Set(m.tops).size === 1, `row a wraps at ${w}px: ${m.tops}`);
    assert(m.right <= m.vw, `row a exceeds viewport at ${w}px`);
    assert(m.order[2] + 1 === m.order[3], 'btn-wav sits right before btn-draft');
    log(`topbar fits at ${w}px (project button ${m.proj}px wide)`);
  }
  await page.locator('#topbar').screenshot({ path: path.join(shots, 'wav-topbar.png') });

  // project + BPM (one-bar count-in = 2 s)
  await page.click('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'WAV 測試');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('WAV'));
  await page.fill('#bpm', '120');
  await page.press('#bpm', 'Enter');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 120);

  // empty project -> toast, no export
  await page.click('#btn-wav');
  await page.waitForTimeout(300);
  assert(!(await S(() => window.__acaloop.lastExport)), 'no export for an empty project');

  // one mic voice
  await page.click('#btn-rec');
  await page.click('#rec-mic');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(3000);
  await page.click('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 1 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  log('mic voice recorded');

  // export .wav and watch the overlay message
  await page.click('#btn-wav');
  await page.waitForFunction(() => !document.getElementById('export-overlay').hidden, null, { timeout: 5000 });
  const busy = await S(() => ({ msg: document.getElementById('export-msg').textContent, dis: ['btn-wav', 'btn-draft', 'btn-export'].map((id) => document.getElementById(id).disabled) }));
  assert(busy.msg.startsWith('音訊 · '), 'overlay message prefix: ' + busy.msg);
  assert(busy.dis.every(Boolean), 'export buttons disabled while exporting');
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout: 120000 });
  const last = await S(() => window.__acaloop.lastExport);
  const err = await S(() => window.__acaloop.lastExportError || null);
  assert(!err, 'export error: ' + err);
  assert(last && last.mime === 'audio/wav' && /\.wav$/.test(last.name), 'wav export result: ' + JSON.stringify(last));
  log(`wav export ok: ${last.name} ${last.size} bytes in ${last.seconds.toFixed(1)}s, LUFS ~ ${last.lufs && last.lufs.toFixed(1)}`);

  // validate the file bytes in the page
  const info = await S(async () => {
    const { totalDuration } = await import('./js/core/time.js');
    const b = window.__acaloop.lastBlob;
    const dv = new DataView(await b.arrayBuffer());
    const str = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
    const ch = dv.getUint16(22, true), sr = dv.getUint32(24, true), bits = dv.getUint16(34, true), dataSize = dv.getUint32(40, true);
    let peak = 0;
    for (let o = 44; o < dv.byteLength; o += 2) peak = Math.max(peak, Math.abs(dv.getInt16(o, true)));
    return {
      type: b.type, size: b.size, riff: str(0), riffSize: dv.getUint32(4, true), wave: str(8), fmt: str(12), format: dv.getUint16(20, true),
      ch, sr, bits, byteRate: dv.getUint32(28, true), data: str(36), dataSize, dur: dataSize / (sr * ch * bits / 8),
      projDur: totalDuration(window.__acaloop.S.project), peak,
      renders: window.__acaloop.S.project.renders.map((r) => r.mime),
      buttonsBack: ['btn-wav', 'btn-draft', 'btn-export'].every((id) => !document.getElementById(id).disabled),
      ringOffset: document.getElementById('ring-arc').style.strokeDashoffset,
    };
  });
  assert(info.type === 'audio/wav', 'blob type ' + info.type);
  assert(info.riff === 'RIFF' && info.wave === 'WAVE' && info.fmt === 'fmt ' && info.data === 'data', 'RIFF/WAVE chunks');
  assert(info.size > 44 && info.riffSize === info.size - 8 && info.dataSize === info.size - 44, 'sizes ' + JSON.stringify(info));
  assert(info.format === 1 && info.ch === 2 && info.bits === 16, 'PCM 16-bit stereo');
  assert([44100, 48000, 88200, 96000].includes(info.sr), 'sample rate ' + info.sr);
  assert(info.byteRate === info.sr * 4, 'byte rate');
  assert(Math.abs(info.dur - info.projDur) < 0.05, `duration ${info.dur} vs project ${info.projDur}`);
  assert(info.peak > 100, 'audio is not silent (peak ' + info.peak + ')');
  assert(info.renders.length === 1 && info.renders[0] === 'audio/wav', 'render saved in project');
  assert(info.buttonsBack, 'export buttons re-enabled');
  assert(!info.ringOffset || info.ringOffset === '0', 'film ring untouched: ' + info.ringOffset);
  log(`file ok: ${info.sr} Hz, ${info.ch} ch, ${info.bits}-bit, ${info.dur.toFixed(3)} s (project ${info.projDur.toFixed(3)} s), peak ${info.peak}`);

  // done sheet: audio variant
  await page.waitForTimeout(500);
  const sheet = await S(() => {
    const root = document.getElementById('sheet-root');
    return { text: root.textContent, audio: !!root.querySelector('audio[controls]'), video: !!root.querySelector('video') };
  });
  assert(sheet.audio && !sheet.video, 'done sheet shows <audio>, not <video>');
  assert(sheet.text.includes('音訊完成') && sheet.text.includes('分享／存到檔案') && sheet.text.includes('儲存到檔案'), 'done sheet audio labels');
  await page.screenshot({ path: path.join(shots, 'wav-done.png') });
  log('done sheet ok');

  // renders list in the arrange sheet shows the 音訊 tag
  await page.keyboard.press('Escape');
  await page.evaluate(() => import('./js/ui/dom.js').then((m) => m.closeSheet()));
  await page.waitForTimeout(400);
  await page.click('#btn-arrange');
  await page.waitForTimeout(500);
  const list = await S(() => document.getElementById('sheet-root').textContent);
  assert(list.includes('已匯出的作品') && /\.wav/.test(list) && list.includes('音訊'), 'renders list shows the wav with tag');
  log('renders list ok');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  await page.screenshot({ path: path.join(shots, 'wav-failure.png') }).catch(() => {});
  errors.push(e.message);
}

await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nWAV E2E PASSED, no console errors');
