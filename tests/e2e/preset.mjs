// E2E: mix preset switching (hall -> clean) must apply to the export, persist across reload and show in the UI.
// Usage: serve the repo root (python3 -m http.server 8112), then `node tests/e2e/preset.mjs [baseUrl]`.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch { /* try next */ }
}
if (!pw) { console.error('Playwright not found. Install it or set PLAYWRIGHT_PATH.'); process.exit(2); }
const { chromium } = pw;
const BASE = process.argv[2] || 'http://localhost:8112/';
const errors = [];
let step = 0;
const log = (m) => console.log(`[${String(++step).padStart(2, '0')}] ${m}`);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); };

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, hasTouch: true,
  permissions: ['camera', 'microphone'], serviceWorkers: 'block',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const S = (fn, arg) => page.evaluate(fn, arg);

async function boot() {
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.waitForTimeout(400);
}
async function choosePreset(zh) {
  await page.tap('#btn-arrange');
  await page.locator('#sheet-root .chip', { hasText: zh }).tap();
  await page.waitForTimeout(200);
}
const shownPreset = () => S(() => [...document.querySelectorAll('#sheet-root .chip.on')].map((e) => e.textContent.trim()).filter((t) => ['阿卡貝拉', '主唱突出', '厚低音', '乾聲近距離', '大廳殘響'].includes(t)));
const closeSheet = async () => { await page.tap('#sheet-root .sheet header button'); await page.waitForTimeout(450); };
const statePreset = () => S(() => { const m = window.__acaloop.S.project.mix; return { preset: m.preset, tail: m.room ? m.room.tail : null }; });

async function draftExport() {
  await S(() => { window.__acaloop.lastExport = null; window.__acaloop.lastExportError = null; });
  await page.tap('#btn-draft');
  await page.waitForFunction(() => window.__acaloop.lastExport || window.__acaloop.lastExportError, null, { timeout: 120000 });
  const err = await S(() => window.__acaloop.lastExportError);
  assert(!err, 'export error: ' + err);
  await page.waitForTimeout(300);
  // dismiss the "export done" sheet if open
  if (await page.locator('#sheet-root.open').count()) await closeSheet();
  return S(async () => {
    const buf = await window.__acaloop.lastBlob.arrayBuffer();
    const ac = new AudioContext();
    const a = await ac.decodeAudioData(buf);
    const x = a.getChannelData(0), sr = a.sampleRate, fr = Math.floor(sr * 0.01);
    const env = [];
    for (let i = 0; i + fr <= x.length; i += fr) { let s = 0; for (let j = 0; j < fr; j++) s += x[i + j] * x[i + j]; env.push(s / fr); }
    const mx = Math.max(...env);
    // For every falling edge of a loud burst, compare energy 150-400 ms later with the energy just before the edge.
    const ratios = [];
    for (let i = 12; i + 45 < env.length; i++) {
      if (env[i - 1] > 0.3 * mx && env[i] <= 0.3 * mx) {
        let pre = 0; for (let k = i - 10; k < i; k++) pre += env[k]; pre /= 10;
        let post = 0; for (let k = i + 15; k < i + 40; k++) post += env[k]; post /= 25;
        if (pre > 0.1 * mx) ratios.push(post / pre);
      }
    }
    ratios.sort((p, q) => p - q);
    const med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
    return { edges: ratios.length, median: med, dur: a.duration, peak: Math.sqrt(mx) };
  });
}

try {
  await boot();
  await page.getByText('知道了').tap();
  await page.waitForTimeout(400);
  await page.tap('#btn-project');
  await page.fill('#sheet-root input.field >> nth=0', 'E2E 殘響測試');
  await page.press('#sheet-root input.field >> nth=0', 'Enter');
  await page.waitForFunction(() => document.getElementById('proj-name').textContent.includes('殘響'));
  log('project created');

  await page.tap('#btn-rec');
  await page.tap('#rec-mic');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(5000);
  await page.tap('#btn-rec');
  await page.waitForFunction(() => window.__acaloop.S.project.tracks.length === 1 && !window.__acaloop.S.rec, null, { timeout: 20000 });
  log('take recorded');

  // hall
  await choosePreset('大廳殘響');
  assert((await statePreset()).preset === 'hall', 'state is hall');
  assert((await shownPreset()).join() === '大廳殘響', 'UI shows hall: ' + (await shownPreset()));
  await closeSheet();
  const hall = await draftExport();
  log('hall export: ' + JSON.stringify(hall));

  // back to clean, undo/redo round trip
  await choosePreset('阿卡貝拉');
  assert((await statePreset()).preset === 'acapella', 'state is acapella');
  await closeSheet();
  await page.tap('#btn-undo'); await page.waitForTimeout(200);
  assert((await statePreset()).preset === 'hall', 'undo restores hall');
  await page.tap('#btn-redo'); await page.waitForTimeout(200);
  assert((await statePreset()).preset === 'acapella', 'redo restores acapella');
  log('undo/redo restores preset');

  // reload immediately (no wait for the debounced save)
  await page.reload();
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.waitForFunction(() => window.__acaloop.S.project && window.__acaloop.S.project.tracks.length === 1);
  await page.waitForTimeout(800);
  assert((await statePreset()).preset === 'acapella', 'preset persisted: ' + JSON.stringify(await statePreset()));
  await page.tap('#btn-arrange');
  assert((await shownPreset()).join() === '阿卡貝拉', 'UI after reload shows acapella: ' + (await shownPreset()));
  await closeSheet();
  log('after reload UI and state show acapella');

  const clean = await draftExport();
  log('acapella export: ' + JSON.stringify(clean));
  assert(hall.edges >= 1 && clean.edges >= 1, 'found burst edges');
  console.log(`reverb tail ratio (post/pre energy): hall=${hall.median.toFixed(4)} acapella=${clean.median.toFixed(4)} hall/acapella=${(hall.median / clean.median).toFixed(1)}x`);
  assert(hall.median > 3 * clean.median, 'hall export must have clearly longer decay than acapella export');
  assert(clean.median < 0.1, 'acapella tail must be small');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  errors.push(e.message);
}
await browser.close();
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E PASSED, no console errors');
