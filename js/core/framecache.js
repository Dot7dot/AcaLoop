// Pure frame-cache math: frame indexing, sizing, key/version scheme and a cost-bounded LRU. No DOM access.
// A "frame cache" is a take decoded once (sequentially, by ONE video element) into small JPEG frames at a fixed fps,
// so the renderer never needs many simultaneous hardware video decoders (mobile browsers cap those).

export const FRAME_VERSION = 1;   // bump when the capture format changes: old caches are then ignored and rebuilt
export const FRAME_FPS = 15;      // cache frame rate (preview and export both read it; export repeats frames to 30 fps)
export const MAX_SIDE = 720;      // longest side of a cached frame in pixels (never upscaled)
export const JPEG_Q = 0.8;
export const CHUNK = 30;          // frames per IndexedDB record (2 s)

/** Number of cached frames for a take of `dur` seconds. */
export function frameCount(dur, fps = FRAME_FPS) {
  if (!(dur > 0)) return 0;
  return Math.max(1, Math.ceil(dur * fps - 1e-6));
}

/** Cached frame index shown at media time `own` (clamped to the cache). */
export function frameIndex(own, fps, n) {
  if (n <= 0) return 0;
  const i = Math.floor(own * fps + 1e-6);
  return i < 0 ? 0 : i >= n ? n - 1 : i;
}

/** Slots (frame indexes) that a decoded frame with presentation time `mt` fills, starting at `next`. */
export function slotsFor(mt, next, fps, n) {
  const upto = Math.min(n - 1, Math.round(mt * fps));
  const out = [];
  for (let i = next; i <= upto; i++) out.push(i);
  return out;
}

/** Scaled size (even numbers, aspect kept, never upscaled) so that the long side is <= maxSide. */
export function fitSize(vw, vh, maxSide = MAX_SIDE) {
  if (!(vw > 0) || !(vh > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, maxSide / Math.max(vw, vh));
  const even = (x) => Math.max(2, 2 * Math.round(x / 2));
  return { w: even(vw * k), h: even(vh * k) };
}

export const chunkOf = (i) => Math.floor(i / CHUNK);
export const metaKey = (mediaId) => `${mediaId}|meta`;
export const chunkKey = (mediaId, version, k) => `${mediaId}|v${version}|${k}`;
/** All records of a take share this prefix (used for range deletes). */
export const keyPrefix = (mediaId) => `${mediaId}|`;

export function makeMeta(mediaId, { n, w, h, fps = FRAME_FPS, dur, bytes }) {
  return { id: metaKey(mediaId), media: mediaId, v: FRAME_VERSION, fps, n, w, h, dur, bytes, chunks: Math.ceil(n / CHUNK), q: JPEG_Q };
}

/** A stored meta record is usable when version, fps and (roughly) duration still match the media. */
export function isValidMeta(meta, mediaId, dur) {
  if (!meta || meta.id !== metaKey(mediaId)) return false;
  if (meta.v !== FRAME_VERSION || meta.fps !== FRAME_FPS) return false;
  if (!(meta.n > 0) || !(meta.w > 0) || !(meta.h > 0)) return false;
  if (dur > 0 && Math.abs(meta.n - frameCount(dur, meta.fps)) > 2) return false;
  return true;
}

/** Rough JPEG size estimate (bytes) for planning/logging; real numbers are measured at capture time. */
export function estimateBytes(n, w, h, bitsPerPixel = 0.55) {
  return Math.round(n * w * h * bitsPerPixel / 8);
}

/** Decoded-bitmap memory cost in bytes. */
export const bitmapCost = (w, h) => w * h * 4;

/** Least-recently-used map bounded by total cost; onEvict(key, value) lets the owner close() bitmaps. */
export class Lru {
  constructor(maxCost, onEvict = () => {}) {
    this.maxCost = maxCost;
    this.onEvict = onEvict;
    this.map = new Map(); // key -> {v, cost}; Map keeps insertion order = recency order
    this.cost = 0;
  }
  get size() { return this.map.size; }
  has(key) { return this.map.has(key); }
  /** Read and mark as most recently used. */
  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    this.map.delete(key); this.map.set(key, e);
    return e.v;
  }
  /** Read without changing recency. */
  peek(key) { const e = this.map.get(key); return e ? e.v : undefined; }
  set(key, v, cost = 1) {
    const old = this.map.get(key);
    if (old) { this.cost -= old.cost; this.map.delete(key); if (old.v !== v) this.onEvict(key, old.v); }
    this.map.set(key, { v, cost });
    this.cost += cost;
    this.trim();
  }
  delete(key) {
    const e = this.map.get(key);
    if (!e) return false;
    this.map.delete(key); this.cost -= e.cost; this.onEvict(key, e.v);
    return true;
  }
  /** Evict oldest entries until within budget (always keeps the newest one). */
  trim() {
    while (this.cost > this.maxCost && this.map.size > 1) {
      const k = this.map.keys().next().value;
      this.delete(k);
    }
  }
  setMax(maxCost) { this.maxCost = maxCost; this.trim(); }
  deleteWhere(pred) { for (const k of [...this.map.keys()]) if (pred(k)) this.delete(k); }
  clear() { for (const k of [...this.map.keys()]) this.delete(k); }
}

/** Overall wait limit (ms) for caches of the given take durations (seconds): generous but never unbounded. */
export function whenReadyTimeoutMs(durations, { min = 60000, perSec = 3000, base = 30000 } = {}) {
  let sum = 0;
  for (const d of durations || []) if (d > 0) sum += d;
  return Math.max(min, Math.round(base + sum * perSec));
}

/** Per-id generation tokens: a capture remembers its generation and must not write once it is no longer current. */
export class GenMap {
  constructor() { this.m = new Map(); }
  /** Start a new generation for `id` (invalidates every older token) and return its token. */
  next(id) { const g = (this.m.get(id) || 0) + 1; this.m.set(id, g); return g; }
  /** Invalidate every token issued so far for `id`. */
  invalidate(id) { this.m.set(id, (this.m.get(id) || 0) + 1); }
  valid(id, g) { return this.m.get(id) === g; }
}
