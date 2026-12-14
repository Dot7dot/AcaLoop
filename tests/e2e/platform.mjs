// Platform checks: service worker precache + update banner, BPM commit on input, short-take discard, audio interruption.
// Serves a temp copy of the repo (so sw.js can be changed to simulate a deploy). Usage: node tests/e2e/platform.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const tmp = mkdtempSync(path.join(tmpdir(), 'acaloop-platform-'));
for (const n of ['index.html', 'manifest.webmanifest', 'sw.js', 'js', 'css', 'icons']) cpSync(path.join(root, n), path.join(tmp, n), { recursive: true });
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}/`;
const srv = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: tmp, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1000));

let step = 0;
const log = (m) => console.log(`[${String(++step).padStart(2, '0')}] ${m}`);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); };
const errors = [];
const failed = [];

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, permissions: ['camera', 'microphone'], serviceWorkers: 'allow' });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('requestfailed', (r) => failed.push(r.url()));
page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });

const cacheKeys = () => page.evaluate(async () => { const ks = await caches.keys(); const out = {}; for (const k of ks) out[k] = (await (await caches.open(k)).keys()).length; return out; });
const bannerVisible = () => page.evaluate(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('有新版本')));

try {
  // 1. SW registers and precaches everything
  await page.goto(BASE);
  await page.waitForSelector('html[data-ready="1"]', { timeout: 15000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 });
  const shellN = (readFileSync(path.join(tmp, 'sw.js'), 'utf8').match(/const SHELL = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g) || []).length;
  let keys = await cacheKeys();
  assert(keys['acaloop-v7'] === shellN, `precache holds ${keys['acaloop-v7']} of ${shellN} files`);
  assert(failed.length === 0, 'no failed requests: ' + failed.join(', '));
  assert(!(await bannerVisible()), 'no update banner on first install');
  log(`SW active, precached ${shellN} files, no failed requests, no banner on first install`);

  // 2. BPM commits via input without blur
  await page.getByText('知道了').click().catch(() => {});
  await page.click('#bpm');
  await page.keyboard.type('100');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 100, null, { timeout: 3000 });
  assert(await page.evaluate(() => document.activeElement.id === 'bpm'), 'bpm still focused');
  log('BPM committed on input while still focused');
  await page.mouse.click(200, 400);
  assert(await page.evaluate(() => document.activeElement.id !== 'bpm'), 'tap outside blurs bpm');
  log('tap outside blurs the BPM field');

  // 3. a 0.1 s take is discarded
  await page.fill('#bpm', '300');
  await page.waitForFunction(() => window.__acaloop.S.project.tempo.bpm === 300);
  const before = await page.evaluate(() => window.__acaloop.S.project.tracks.length);
  await page.click('#btn-rec');
  await page.click('#rec-mic');
  await page.waitForFunction(() => window.__acaloop.S.rec && window.__acaloop.S.rec.phase === 'rec', null, { timeout: 15000 });
  await page.waitForTimeout(100);
  await page.click('#btn-rec');
  await page.waitForFunction(() => !window.__acaloop.S.rec, null, { timeout: 15000 });
  assert(await page.evaluate(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('錄音太短'))), 'short-take toast');
  assert((await page.evaluate(() => window.__acaloop.S.project.tracks.length)) === before, 'no track added for a short take');
  log('0.1 s take discarded with toast');

  // 4. interruption pauses the engine
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__acaloop.S.playing, null, { timeout: 5000 });
  await page.evaluate(async () => { const m = await import('/js/audio.js'); await m.getCtx().suspend(); });
  await page.waitForFunction(() => !window.__acaloop.S.playing && !window.__acaloop.engine.playing, null, { timeout: 3000 });
  log('ctx.suspend() while playing pauses the engine');
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__acaloop.S.playing, null, { timeout: 5000 });
  await page.click('#btn-play');
  log('playback resumes on the next gesture');

  // 5. deploy a new sw.js -> update banner -> click reloads onto the new version
  await page.reload();
  await page.waitForSelector('html[data-ready="1"]');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const swPath = path.join(tmp, 'sw.js');
  writeFileSync(swPath, readFileSync(swPath, 'utf8').replace("'acaloop-v7'", "'acaloop-v8'"));
  await page.evaluate(() => window.__swReg.update());
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('有新版本，點此更新')), null, { timeout: 15000 });
  log('update banner appears after a deployed sw.js change');
  await Promise.all([page.waitForNavigation({ timeout: 15000 }), page.click('.toast:has-text("有新版本")')]);
  await page.waitForSelector('html[data-ready="1"]');
  keys = await cacheKeys();
  assert(keys['acaloop-v8'] === shellN && !keys['acaloop-v7'], 'old cache removed, new cache complete: ' + JSON.stringify(keys));
  log('banner click reloads; only the new cache remains');

  // 6. the update banner never covers docked toolbars (range bar and clip bar), at common phone sizes
  for (const [w, h] of [[375, 667], [390, 844], [412, 915]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(async () => {
      const a = window.__acaloop; const st = await import('/js/state.js');
      if (!a.S.project.tracks.length) a.edit((p) => { a.addTrack(p); });
      a.S.project.tempo.bpm = 120;
      a.S.range = { n0: 0, n1: 2, a: 0, b: 4 };
      st.emit('sel');
      const m = await import('/js/toast.js');
      m.toast('有新版本，點此更新', 0, '', { onClick() {} });
      m.toast('測試提示', 0);
    });
    await page.waitForTimeout(450);
    for (const withRange of [true, false]) {
      if (!withRange) await page.evaluate(async () => { const st = await import('/js/state.js'); window.__acaloop.S.range = null; st.emit('sel'); });
      await page.waitForTimeout(300);
      const bad = await page.evaluate(() => {
        const out = [];
        const ids = [...document.querySelectorAll('#rangebar button, #clipbar button, #transport button')].filter((b) => b.offsetParent && !b.disabled);
        for (const b of ids) {
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!el || !(el === b || b.contains(el))) out.push(b.id || b.textContent);
        }
        for (const t of document.querySelectorAll('.toast')) {
          const tr = t.getBoundingClientRect();
          for (const b of document.querySelectorAll('#rangebar, #clipbar, #transport')) {
            if (!b.offsetParent) continue;
            const r = b.getBoundingClientRect();
            if (tr.bottom > r.top + 0.5 && tr.top < r.bottom && tr.right > r.left && tr.left < r.right) out.push('overlap:' + b.id);
          }
        }
        return out;
      });
      assert(bad.length === 0, `${w}x${h} range=${withRange}: covered ${bad.join(', ')}`);
    }
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  }
  log('toasts and update banner leave docked toolbars tappable at 375x667, 390x844, 412x915');
} catch (e) {
  console.error('PLATFORM E2E FAILED:', e.message);
  errors.push(e.message);
}

await browser.close();
srv.kill();
rmSync(tmp, { recursive: true, force: true });
if (errors.length) { console.error('\nProblems:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
console.log('\nE2E (platform) PASSED, no console errors');
