// Per-take frame cache. Mobile browsers (iOS Safari above all) cap simultaneously decoding <video> elements, so the
// renderer must not need one live decoder per cell. Every video take is decoded ONCE, sequentially, by a single
// element into small JPEG frames (15 fps, long side <= 720 px) kept in IndexedDB; preview and export then draw
// ImageBitmaps decoded from those JPEGs (bounded LRU, prefetch ahead). While a take is not cached yet the renderer
// falls back to a live element for that take only (see VideoPool in stage.js).
import { db } from './db.js';
import {
  FRAME_VERSION, FRAME_FPS, JPEG_Q, CHUNK, MAX_SIDE, frameCount, frameIndex, slotsFor, fitSize, chunkOf, chunkKey,
  makeMeta, isValidMeta, bitmapCost, Lru, metaKey, whenReadyTimeoutMs, GenMap,
} from './core/framecache.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUDGET = 80 * 1024 * 1024;   // decoded bitmap memory (bytes)
const MAX_INFLIGHT = 4;            // concurrent createImageBitmap calls
const PREFETCH = 4;                // frames decoded ahead of the shown one (per take)
const NEAR = 8;                    // how far to look for a substitute frame while the exact one decodes
const RATE = 2;                    // playback rate while capturing (frames are picked by media time)

class FrameStore {
  constructor() {
    this.st = new Map();            // media id -> {state, progress, n, fps, w, h, bytes, error, abort}
    this.queue = [];                // media ids waiting for capture
    this.running = false;
    this.lru = new Lru(BUDGET, (k, bm) => { try { bm.close(); } catch { /* already closed */ } });
    this.chunks = new Map();        // chunk key -> Promise<Blob[]>
    this.pending = new Map();       // decode requests: key -> {id, idx, prio, t}
    this.inflight = new Set();
    this.stats = { decoded: 0, exact: 0, near: 0, none: 0 };
    this.onChange = null;           // state / progress changed
    this.onBitmap = null;           // a bitmap finished decoding
    this.shouldPause = null;        // () => true while capture should yield (e.g. while recording)
    this.gens = new GenMap();       // per-take generation: a stale capture never writes
    this.root = null;
    this._lastNote = 0;
  }

  supported() {
    return typeof createImageBitmap === 'function' && typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.toBlob;
  }

  status(id) { return this.st.get(id) || { state: 'none', progress: 0 }; }
  isReady(id) { const s = this.st.get(id); return !!s && s.state === 'ready'; }
  /** Overall {total, ready, working, failed, progress 0..1} over the cached takes. */
  summary() {
    let total = 0, ready = 0, failed = 0, working = 0, p = 0;
    for (const s of this.st.values()) {
      total++;
      if (s.state === 'ready') { ready++; p += 1; } else if (s.state === 'failed') { failed++; p += 1; } else { if (s.state !== 'checking') working++; p += s.progress || 0; }
    }
    return { total, ready, failed, working, progress: total ? p / total : 1 };
  }
  totalBytes() { let b = 0; for (const s of this.st.values()) if (s.state === 'ready') b += s.bytes || 0; return b; }

  changed() {
    // a throwing listener must never stall the capture queue
    try { if (this.onChange) this.onChange(); } catch (e) { console.warn('[framecache] onChange failed', e); }
  }

  /** Register a media entry for caching (idempotent). Existing valid caches are picked up from IndexedDB. */
  request(entry) {
    if (!entry || !entry.hasVideo) return;
    const old = this.st.get(entry.id);
    if (old) return;
    const s = { state: 'checking', gen: this.gens.next(entry.id), progress: 0, entry, n: 0, fps: FRAME_FPS, w: 0, h: 0, bytes: 0, abort: false };
    this.st.set(entry.id, s);
    if (!this.supported()) { s.state = 'failed'; s.error = 'unsupported'; return; }
    this.changed();
    db.getFramesChunk(metaKey(entry.id)).then((meta) => {
      if (s.abort) return;
      if (isValidMeta(meta, entry.id, entry.dur)) {
        Object.assign(s, { state: 'ready', progress: 1, n: meta.n, fps: meta.fps, w: meta.w, h: meta.h, bytes: meta.bytes });
        this.changed();
      } else { s.state = 'queued'; this.changed(); this.queue.push(entry.id); this.kick(); }
    }).catch(() => { if (!s.abort) { s.state = 'queued'; this.queue.push(entry.id); this.kick(); } });
  }

  /** Re-run a failed cache (e.g. user retry). */
  retry(id, force = false) {
    const s = this.st.get(id);
    if (!s || (s.state !== 'failed' && !force)) return;
    if (s.state !== 'failed') { s.abort = true; s.purge = true; this.queue = this.queue.filter((x) => x !== id); }
    this.gens.invalidate(id);
    this.st.delete(id);
    this.request(s.entry);
  }

  /** Retry every failed cache (project (re)opened). */
  retryFailed() { for (const [id, s] of [...this.st]) if (s.state === 'failed' && s.error !== 'unsupported') this.retry(id); }

  async kick() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const id = this.queue.shift();
        const s = this.st.get(id);
        if (!s || s.abort || s.state === 'ready') continue;
        s.state = 'working';
        this.changed();
        try {
          await this.capture(id, s);
          if (!s.abort) { s.state = 'ready'; s.progress = 1; console.info(`[framecache] ${id}: ${s.n} frames ${s.w}x${s.h}, ${(s.bytes / 1048576).toFixed(2)} MB`); }
        } catch (e) {
          if (!s.abort) { s.state = 'failed'; s.error = String((e && e.message) || e); console.warn('[framecache] failed', id, s.error); }
        }
        this.changed();
      }
    } finally { this.running = false; }
  }

  poolRoot() {
    if (!this.root) this.root = document.getElementById('pool') || document.body;
    return this.root;
  }

  async capture(id, s) {
    const entry = s.entry;
    const { w, h } = fitSize(entry.w, entry.h, MAX_SIDE);
    const n = frameCount(entry.dur);
    if (!n || !w) throw new Error('no video');
    s.n = n; s.w = w; s.h = h;
    await db.deleteFramesFor(id); // partial or outdated records
    const el = document.createElement('video');
    el.muted = true; el.defaultMuted = true; el.playsInline = true; el.preload = 'auto';
    el.setAttribute('playsinline', ''); el.setAttribute('webkit-playsinline', ''); el.setAttribute('muted', '');
    el.disablePictureInPicture = true;
    el.src = entry.url;
    this.poolRoot().appendChild(el);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { alpha: false });
    const results = new Array(n).fill(null);
    let next = 0, flushed = 0, enc = 0, bytes = 0, last = null, chain = Promise.resolve(), werr = null;
    const stale = () => s.abort || !this.gens.valid(id, s.gen);
    const check = () => { if (stale()) throw new Error('aborted'); if (werr) throw werr; };

    const grab = () => {
      g.drawImage(el, 0, 0, w, h);
      enc++;
      const p = new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', JPEG_Q));
      p.then(() => { enc--; }, () => { enc--; });
      p.catch(() => {});
      last = p;
      return p;
    };
    const assign = (slots, p) => { for (const i of slots) results[i] = p; next = slots[slots.length - 1] + 1; s.progress = next / n; schedule(); if (this.changedAt()) this.changed(); };
    const schedule = () => {
      while ((flushed + 1) * CHUNK <= next || (next >= n && flushed * CHUNK < n)) {
        const k = flushed++;
        const slice = results.slice(k * CHUNK, Math.min(n, (k + 1) * CHUNK));
        results.fill(null, k * CHUNK, Math.min(n, (k + 1) * CHUNK));
        chain = chain.then(async () => {
          if (stale() || werr) return;
          const blobs = await Promise.all(slice);
          if (stale()) return; // aborted (project switch / delete / retry) while encoding: write nothing
          for (const b of blobs) bytes += b.size;
          await db.putFramesChunk({ id: chunkKey(id, FRAME_VERSION, k), media: id, blobs });
        }).catch((e) => { werr = e; });
      }
    };

    try {
      await new Promise((res, rej) => {
        if (el.readyState >= 2) return res();
        el.addEventListener('loadeddata', res, { once: true });
        el.addEventListener('error', () => rej(new Error('video load error')), { once: true });
        setTimeout(() => rej(new Error('video load timeout')), 15000);
      });
      let mode = typeof el.requestVideoFrameCallback === 'function' ? 'play' : 'seek';
      if (mode === 'play') { try { await this.capturePlay(el, n, () => next, assign, grab, () => enc, () => last, check); } catch (e) { if (s.abort) throw e; mode = 'seek'; } }
      if (next < n) await this.captureSeek(el, entry.dur, n, () => next, assign, grab, () => enc, check);
      schedule();
      await chain;
      check();
      s.bytes = bytes;
      check();
      await db.putFramesChunk(makeMeta(id, { n, w, h, fps: FRAME_FPS, dur: entry.dur, bytes }));
    } catch (e) {
      try { await chain; } catch { /* ignore */ }
      if ((!s.abort && this.gens.valid(id, s.gen)) || s.purge) await db.deleteFramesFor(id).catch(() => {});
      throw e;
    } finally {
      el.pause(); el.removeAttribute('src'); el.load(); el.remove();
    }
  }

  changedAt() {
    const now = performance.now();
    if (now - this._lastNote < 250) return false;
    this._lastNote = now;
    return true;
  }

  /** Sequential capture by letting the element play (fast, frame times from requestVideoFrameCallback). */
  capturePlay(el, n, getNext, assign, grab, getEnc, getLast, check) {
    return new Promise((resolve, reject) => {
      let done = false, lastCb = performance.now(), held = false;
      const timers = [];
      const finish = (err) => {
        if (done) return;
        done = true;
        timers.forEach(clearInterval);
        try { el.pause(); } catch { /* ignore */ }
        if (err) reject(err); else resolve();
      };
      const resumeIfIdle = () => {
        if (done || !held) return;
        if (getEnc() > 1 || (this.shouldPause && this.shouldPause())) return;
        held = false;
        el.play().catch(() => {});
      };
      const cb = (_now, meta) => {
        if (done) return;
        lastCb = performance.now();
        try {
          check();
          const slots = slotsFor(meta.mediaTime, getNext(), FRAME_FPS, n);
          if (slots.length) assign(slots, grab());
          if (getNext() >= n) return finish();
        } catch (e) { return finish(e); }
        el.requestVideoFrameCallback(cb);
        if (getEnc() >= 3 || (this.shouldPause && this.shouldPause())) { held = true; el.pause(); }
      };
      el.addEventListener('ended', () => {
        if (done) return;
        try {
          if (getNext() < n && getLast()) { const rest = []; for (let i = getNext(); i < n; i++) rest.push(i); assign(rest, getLast()); }
        } catch (e) { return finish(e); }
        finish();
      });
      el.addEventListener('error', () => finish(new Error('video error')));
      timers.push(setInterval(() => {
        resumeIfIdle();
        // no frame for 4 s although we are playing: this decoder will not deliver, use the seek path
        if (!held && performance.now() - lastCb > 4000) finish(new Error('stalled'));
        if (s_aborted(check)) finish(new Error('aborted'));
      }, 200));
      el.playbackRate = RATE;
      try { el.currentTime = 0; } catch { /* ignore */ }
      el.requestVideoFrameCallback(cb);
      const pr = el.play();
      if (pr && pr.catch) pr.catch((e) => finish(e));
    });
  }

  /** Fallback capture by seeking to every slot (slower; works wherever seeking works). */
  async captureSeek(el, dur, n, getNext, assign, grab, getEnc, check) {
    let fails = 0, prev = null;
    el.pause();
    for (let i = getNext(); i < n; i++) {
      check();
      while (this.shouldPause && this.shouldPause()) { await sleep(250); check(); }
      while (getEnc() >= 3) await sleep(4);
      const t = Math.max(0, Math.min(i / FRAME_FPS + 0.002, Math.max(0, dur - 0.02)));
      const ok = await new Promise((res) => {
        const to = setTimeout(() => { el.removeEventListener('seeked', on); res(false); }, 2500);
        const on = () => { clearTimeout(to); res(true); };
        el.addEventListener('seeked', on, { once: true });
        try { el.currentTime = t; } catch { clearTimeout(to); res(false); }
      });
      if (ok && el.readyState >= 2) { prev = grab(); fails = 0; } else if (!prev || ++fails > 3) throw new Error('seek failed');
      assign([i], prev);
      if (i % 8 === 0) await sleep(0);
    }
  }

  /* ---------- reading ---------- */

  chunkBlobs(id, k) {
    const key = chunkKey(id, FRAME_VERSION, k);
    let p = this.chunks.get(key);
    if (!p) {
      p = db.getFramesChunk(key).then((r) => (r && r.blobs) || []);
      this.chunks.set(key, p);
      if (this.chunks.size > 24) this.chunks.delete(this.chunks.keys().next().value);
      p.catch(() => this.chunks.delete(key));
    }
    return p;
  }

  async blobAt(id, idx) {
    const blobs = await this.chunkBlobs(id, chunkOf(idx));
    return blobs[idx % CHUNK] || null;
  }

  want(id, idx, prio) {
    const key = id + '#' + idx;
    if (this.lru.has(key) || this.inflight.has(key)) return;
    const p = this.pending.get(key);
    if (p) { p.prio = Math.min(p.prio, prio); p.t = performance.now(); } else this.pending.set(key, { id, idx, prio, t: performance.now() });
    this.pump();
  }

  pump() {
    const now = performance.now();
    while (this.inflight.size < MAX_INFLIGHT && this.pending.size) {
      let bk = null, bv = null;
      for (const [k, v] of this.pending) {
        if (now - v.t > 2000) { this.pending.delete(k); continue; } // no longer wanted
        if (!bv || v.prio < bv.prio) { bk = k; bv = v; }
      }
      if (!bv) break;
      this.pending.delete(bk);
      this.inflight.add(bk);
      const s = this.st.get(bv.id);
      (async () => {
        const blob = await this.blobAt(bv.id, bv.idx);
        if (!blob) return;
        const bm = await createImageBitmap(blob);
        const cur = this.st.get(bv.id);
        if (cur !== s || !cur || cur.state !== 'ready') { bm.close(); return; }
        this.lru.set(bk, bm, bitmapCost(bm.width, bm.height));
        this.stats.decoded++;
        if (this.onBitmap) this.onBitmap();
      })().catch(() => {}).finally(() => { this.inflight.delete(bk); this.pump(); });
    }
  }

  /**
   * Bitmap to draw for media time `own` of a ready take (never null when anything near is decoded).
   * Returns {bm, exact}; the exact frame is decoded in the background when missing.
   */
  bitmapAt(id, own) {
    const s = this.st.get(id);
    if (!s || s.state !== 'ready') return null;
    const idx = frameIndex(own, s.fps, s.n);
    const key = id + '#' + idx;
    let bm = this.lru.get(key);
    let exact = !!bm;
    if (!bm) this.want(id, idx, 0);
    for (let k = 1; k <= PREFETCH && idx + k < s.n; k++) this.want(id, idx + k, k);
    if (bm) this.stats.exact++;
    else {
      for (let d = 1; d <= NEAR && !bm; d++) {
        bm = (idx - d >= 0 && this.lru.get(id + '#' + (idx - d))) || (idx + d < s.n && this.lru.get(id + '#' + (idx + d))) || null;
      }
      if (bm) this.stats.near++; else this.stats.none++;
    }
    return bm ? { bm, exact } : null;
  }

  /**
   * Wait until every listed take is ready or failed. onProgress(doneCount, total).
   * Resolves with Map id -> 'ready' | 'failed' | 'timeout' (timeout: not finished within an overall limit scaled by duration).
   */
  async whenReady(entries, onProgress = () => {}, signal = { cancel: false }, { timeoutMs } = {}) {
    for (const e of entries) this.request(e);
    const ids = entries.map((e) => e.id);
    const limit = timeoutMs != null ? timeoutMs : whenReadyTimeoutMs(entries.map((e) => e.dur));
    const t0 = performance.now();
    for (;;) {
      let done = 0;
      const out = new Map();
      for (const id of ids) {
        const s = this.st.get(id);
        const st = !s ? 'ready' : s.state === 'ready' ? 'ready' : s.state === 'failed' ? 'failed' : null;
        if (st) { done++; out.set(id, st); }
      }
      onProgress(done, ids.length);
      if (done >= ids.length) return out;
      if (signal.cancel) throw new Error('cancel');
      if (performance.now() - t0 > limit) {
        for (const id of ids) if (!out.has(id)) out.set(id, 'timeout');
        return out;
      }
      await sleep(120);
    }
  }

  setBudget(bytes) { this.lru.setMax(bytes); }

  /** Forget one take (media deleted): aborts a running capture, frees memory, removes stored frames. */
  drop(id, { purge = true } = {}) {
    const s = this.st.get(id);
    this.gens.invalidate(id);
    if (s) { s.abort = true; s.purge = purge; this.st.delete(id); }
    this.queue = this.queue.filter((x) => x !== id);
    const pre = id + '#';
    this.lru.deleteWhere((k) => k.startsWith(pre));
    for (const k of [...this.pending.keys()]) if (k.startsWith(pre)) this.pending.delete(k);
    const cp = id + '|';
    for (const k of [...this.chunks.keys()]) if (k.startsWith(cp)) this.chunks.delete(k);
    if (purge) db.deleteFramesFor(id).catch(() => {});
    this.changed();
  }

  /** Project switch: stop everything and free memory; stored frames stay in IndexedDB. */
  dropAll() {
    for (const id of [...this.st.keys()]) this.drop(id, { purge: false });
    this.lru.clear(); this.chunks.clear(); this.pending.clear();
    this.stats = { decoded: 0, exact: 0, near: 0, none: 0 };
  }
}

function s_aborted(check) { try { check(); return false; } catch { return true; } }

export const frames = new FrameStore();
export { FRAME_FPS };
