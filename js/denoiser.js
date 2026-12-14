// Denoise manager: runs the spectral-gating job (Web Worker, main-thread chunked fallback), caches the
// processed audio per (media id, strength) in memory and in IndexedDB, and reports progress.
import { db } from './db.js';
import { getCtx } from './audio.js';
import { media } from './media.js';
import { denoiseSteps, isProfile } from './core/denoise.js';

const VERSION = 'v1'; // bump when the algorithm changes so cached results are recomputed

const mem = new Map();       // key -> AudioBuffer
const inflight = new Map();  // key -> Promise<AudioBuffer|null>
const progress = new Map();  // key -> 0..1
const failed = new Set();
let queue = Promise.resolve();
let worker = null;
let workerFailed = false;
let notify = () => {};
let lastNotify = 0;

export const denoiser = {
  /** Called with 'progress' | 'ready' | 'error' whenever job state changes. */
  set onChange(fn) { notify = fn || (() => {}); },
  key: (file, strength) => `${file}|${strength}`,
  isBusy: (file, strength) => inflight.has(`${file}|${strength}`),
  progressOf: (file, strength) => progress.get(`${file}|${strength}`) ?? 0,
  hasFailed: (file, strength) => failed.has(`${file}|${strength}`),
  peek: (file, strength) => mem.get(`${file}|${strength}`) || null,
  get usingWorker() { return !!worker && !workerFailed; },
  clear() { mem.clear(); progress.clear(); failed.clear(); },

  /** Processed AudioBuffer for the preview graph: raw audio while processing, when off, or for A/B "original". */
  previewBuffer(file, strength, original = false) {
    const ent = media.get(file);
    if (!ent) return null;
    if (original || !strength || strength === 'off') return ent.buffer;
    return mem.get(`${file}|${strength}`) || ent.buffer;
  },

  /** Start processing everything the project needs (idempotent). */
  syncProject(project) {
    for (const t of project.tracks) {
      const s = t.denoise;
      if (!s || s === 'off') continue;
      for (const c of t.clips) {
        const k = `${c.file}|${s}`;
        if (mem.has(k) || inflight.has(k) || failed.has(k)) continue;
        const ent = media.get(c.file);
        if (!ent || !ent.buffer) continue;
        this.ensure(c.file, s).catch(() => {});
      }
    }
  },

  /** Resolve with the processed AudioBuffer (memory -> IndexedDB -> compute). null when impossible. */
  ensure(file, strength, onProgress) {
    const key = `${file}|${strength}`;
    if (mem.has(key)) return Promise.resolve(mem.get(key));
    if (inflight.has(key)) {
      if (onProgress) { const t = setInterval(() => onProgress(progress.get(key) ?? 0), 200); inflight.get(key).finally(() => clearInterval(t)); }
      return inflight.get(key);
    }
    const p = (queue = queue.then(() => load(file, strength, key, onProgress), () => load(file, strength, key, onProgress)));
    const wrapped = p.then((b) => { inflight.delete(key); progress.delete(key); return b; }, (e) => { inflight.delete(key); progress.delete(key); failed.add(key); notify('error'); throw e; });
    inflight.set(key, wrapped);
    notify('progress');
    return wrapped;
  },
};

function pump(key, frac, onProgress) {
  progress.set(key, frac);
  if (onProgress) onProgress(frac);
  const now = performance.now();
  if (now - lastNotify > 100) { lastNotify = now; notify('progress'); }
}

function toAudioBuffer(chs, sr) {
  const b = getCtx().createBuffer(chs.length, chs[0].length, sr);
  for (let c = 0; c < chs.length; c++) b.copyToChannel(chs[c], c);
  return b;
}

async function load(file, strength, key, onProgress) {
  const ent = media.get(file);
  if (!ent || !ent.buffer) return null;
  const src = ent.buffer;
  const dbKey = `${key}|${VERSION}`;
  pump(key, 0, onProgress);
  try {
    const rec = await db.getDenoised(dbKey);
    if (rec && rec.sr === src.sampleRate && rec.len === src.length && rec.ch && rec.ch.length === src.numberOfChannels) {
      const chs = rec.ch.map((i16) => { const f = new Float32Array(i16.length); for (let i = 0; i < f.length; i++) f[i] = i16[i] / 32767; return f; });
      const b = toAudioBuffer(chs, rec.sr);
      mem.set(key, b);
      notify('ready');
      return b;
    }
  } catch { /* cache miss */ }
  const profile = isProfile(ent.noise) ? ent.noise : null;
  const out = await run(src, strength, profile, (f) => pump(key, f, onProgress));
  const b = toAudioBuffer(out, src.sampleRate);
  mem.set(key, b);
  notify('ready');
  persist(dbKey, file, strength, out, src.sampleRate);
  return b;
}

async function persist(dbKey, file, strength, out, sr) {
  try {
    const ch = out.map((f) => { const i16 = new Int16Array(f.length); for (let i = 0; i < f.length; i++) i16[i] = Math.max(-32767, Math.min(32767, Math.round(f[i] * 32767))); return i16; });
    await db.putDenoised({ id: dbKey, media: file, strength, sr, len: out[0].length, ch, created: Date.now() });
  } catch { /* storage full: result stays in memory only */ }
}

/* ---------- running the job ---------- */
function getWorker() {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./denoise.worker.js', import.meta.url), { type: 'module' });
  } catch { workerFailed = true; worker = null; }
  return worker;
}

let jobId = 0;
function runInWorker(w, chs, sr, strength, profile, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    const cleanup = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); w.removeEventListener('messageerror', onErr); };
    const onMsg = (e) => {
      const m = e.data;
      if (!m || m.id !== id) return;
      if (m.progress !== undefined) onProgress(m.progress);
      else if (m.done) { cleanup(); resolve(m.chs); } else if (m.error) { cleanup(); reject(new Error(m.error)); }
    };
    const onErr = (e) => { cleanup(); reject(new Error('worker error' + (e && e.message ? ': ' + e.message : ''))); };
    w.addEventListener('message', onMsg); w.addEventListener('error', onErr); w.addEventListener('messageerror', onErr);
    w.postMessage({ id, chs, sr, strength, profile }, chs.map((c) => c.buffer));
  });
}

/** Main-thread fallback: the generator yields every ~128 frames; give the UI thread a turn in between. */
async function runChunked(chs, sr, strength, profile, onProgress) {
  const it = denoiseSteps(chs, sr, { strength, profile });
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    onProgress(r.value);
    await new Promise((res) => setTimeout(res, 0));
  }
}

const copyChannels = (b) => Array.from({ length: b.numberOfChannels }, (_, c) => Float32Array.from(b.getChannelData(c)));

async function run(src, strength, profile, onProgress) {
  const sr = src.sampleRate;
  const w = getWorker();
  if (w) {
    try { return await runInWorker(w, copyChannels(src), sr, strength, profile, onProgress); } catch {
      workerFailed = true;
      try { w.terminate(); } catch { /* ignore */ }
      worker = null;
    }
  }
  return runChunked(copyChannels(src), sr, strength, profile, onProgress);
}

