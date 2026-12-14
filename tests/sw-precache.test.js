// Guards the offline app shell: every module/worker/asset the app can load must be precached by sw.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.relative(root, p).split(path.sep).join('/');

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) out.push(...walk(f)); else if (f.endsWith('.js')) out.push(f);
  }
  return out;
}

const swSrc = readFileSync(path.join(root, 'sw.js'), 'utf8');
const shellSrc = /const SHELL = \[([\s\S]*?)\];/.exec(swSrc)[1];
const SHELL = [...shellSrc.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const shellSet = new Set(SHELL.map((u) => (u === './' ? 'index.html' : u)));

function refsOf(file, src) {
  const refs = [];
  const re = [
    /\bimport\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /new\s+Worker\(\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
    /new\s+Worker\(\s*['"]([^'"]+)['"]/g,
  ];
  for (const r of re) for (const m of src.matchAll(r)) refs.push(m[1]);
  return refs
    .filter((r) => r.startsWith('.') || r.startsWith('/'))
    .map((r) => rel(path.resolve(path.dirname(file), r)));
}

test('every JS import / dynamic import / Worker is precached and exists', () => {
  const needed = new Map();
  for (const f of walk(path.join(root, 'js'))) {
    needed.set(rel(f), 'self');
    for (const r of refsOf(f, readFileSync(f, 'utf8'))) needed.set(r, rel(f));
  }
  for (const [file, from] of needed) {
    assert.ok(existsSync(path.join(root, file)), `${file} (referenced from ${from}) does not exist`);
    assert.ok(shellSet.has(file), `${file} (referenced from ${from}) is missing from sw.js SHELL`);
  }
});

test('index.html scripts, stylesheets, icons and manifest icons are precached', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"'#?]+)["']/g)].map((m) => m[1])
    .filter((u) => !/^(https?:)?\/\//.test(u));
  const man = JSON.parse(readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  for (const i of man.icons || []) urls.push(i.src);
  assert.ok(urls.length > 3);
  for (const u of urls) {
    const f = u.replace(/^\.?\//, '');
    assert.ok(existsSync(path.join(root, f)), `${f} does not exist`);
    assert.ok(shellSet.has(f), `${f} missing from sw.js SHELL`);
  }
});

test('every SHELL entry exists', () => {
  for (const u of SHELL) {
    const f = u === './' ? 'index.html' : u;
    assert.ok(existsSync(path.join(root, f)), `SHELL entry ${u} does not exist`);
  }
});

test('sw precache bypasses the HTTP cache and version is bumped', () => {
  assert.match(swSrc, /cache:\s*'reload'/);
  assert.match(swSrc, /VERSION = 'acaloop-v6'/);
});
