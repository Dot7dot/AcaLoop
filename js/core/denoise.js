// Spectral-gating noise reduction (pure JS, no DOM, runs in a Worker or on the main thread).
//
// Pipeline: Hann STFT (FFT 2048, hop 512, 75% overlap) -> log-magnitude smoothed across 3 bins ->
// compare with a per-bin noise profile (mean and std of the log magnitude, threshold = mean + k*std) ->
// soft mask with a raised-cosine knee -> mask smoothed across frequency and time (fast attack, slow
// release; avoids "musical noise") -> attenuation floor set by strength -> overlap-add resynthesis.

export const N = 2048;
export const HOP = 512;
export const BINS = N / 2 + 1;

/** Strength presets. floorDb: maximum attenuation, k: threshold in noise std-devs, knee: soft-mask width (dB). */
export const STRENGTHS = {
  light: { floorDb: -10, k: 2.0, knee: 6 },
  medium: { floorDb: -18, k: 2.5, knee: 6 },
  strong: { floorDb: -28, k: 3.0, knee: 8 },
};
export const STRENGTH_IDS = ['off', 'light', 'medium', 'strong'];

/* ---------- FFT ---------- */
const plans = new Map();
function plan(n) {
  let p = plans.get(n);
  if (p) return p;
  const levels = Math.round(Math.log2(n));
  if (1 << levels !== n) throw new Error('FFT size must be a power of two');
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  const rev = new Uint32Array(n);
  for (let i = 1; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (levels - 1));
  p = { cos, sin, rev };
  plans.set(n, p);
  return p;
}

/** In-place radix-2 complex FFT. inverse=true includes the 1/n scaling. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  const { cos, sin, rev } = plan(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const sgn = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const l = j + half, c = cos[k], s = sgn * sin[k];
        const tr = re[l] * c - im[l] * s, ti = re[l] * s + im[l] * c;
        re[l] = re[j] - tr; im[l] = im[j] - ti;
        re[j] += tr; im[j] += ti;
      }
    }
  }
  if (inverse) { const inv = 1 / n; for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; } }
}

const HANN = (() => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); return w; })();
// sum of w^2 over four overlapping frames (hop = N/4) is constant
const OLA_NORM = (() => { let s = 0; for (let i = 0; i < HOP; i++) for (let m = 0; m < N / HOP; m++) { const w = HANN[i + m * HOP]; s += w * w; } return s / HOP; })();
const PAD = N - HOP;
const frameCount = (len) => Math.floor((len + PAD - 1) / HOP) + 1;

/** Log-magnitude (dB, smoothed over 3 bins) of an already transformed frame, written to out[0..BINS-1]. */
function logMag(re, im, out, tmp) {
  const K = 10 / Math.LN10;
  for (let k = 0; k < BINS; k++) tmp[k] = K * Math.log(re[k] * re[k] + im[k] * im[k] + 1e-20);
  out[0] = 0.75 * tmp[0] + 0.25 * tmp[1];
  for (let k = 1; k < BINS - 1; k++) out[k] = 0.25 * tmp[k - 1] + 0.5 * tmp[k] + 0.25 * tmp[k + 1];
  out[BINS - 1] = 0.75 * tmp[BINS - 1] + 0.25 * tmp[BINS - 2];
}

function loadFrame(chs, f, len, re, im) {
  const start = f * HOP - PAD;
  const nch = chs.length;
  for (let i = 0; i < N; i++) {
    const p = start + i;
    let v = 0;
    if (p >= 0 && p < len) { for (let c = 0; c < nch; c++) v += chs[c][p]; v /= nch; }
    re[i] = v * HANN[i]; im[i] = 0;
  }
}

/* ---------- noise profile ---------- */

/**
 * Per-bin statistics of the log magnitude over the quietest frames of a signal.
 * @param {Float32Array[]} chs channels (mixed down for the statistics)
 * @param {number} sr sample rate
 * @param {{quietFrac?:number, minFrames?:number, segments?:number[][]}} o quietFrac: share of the quietest
 *   frames used (0.1 for files without a noise snippet; ~0.7 for a dedicated noise capture that may contain
 *   a few clicks). segments: optional [start,end) sample ranges; only frames lying fully inside one are used.
 * @returns {{sr:number, mean:Float32Array, std:Float32Array, frames:number}}
 */
export function estimateProfile(chs, sr, { quietFrac = 0.1, minFrames = 24, segments = null } = {}) {
  const len = chs.length ? chs[0].length : 0;
  const nF = Math.max(1, Math.floor((len - N) / HOP) + 1);
  const mean = new Float32Array(BINS), std = new Float32Array(BINS);
  if (len < N) {
    // too short for even one frame: fall back to a zero-padded single frame
    const re = new Float64Array(N), im = new Float64Array(N), d = new Float64Array(BINS), tmp = new Float64Array(BINS);
    loadFrame(chs, PAD / HOP, len, re, im);
    fft(re, im);
    logMag(re, im, d, tmp);
    for (let k = 0; k < BINS; k++) { mean[k] = d[k]; std[k] = 0; }
    return finishProfile(mean, std, sr, 1);
  }
  // frame energies (rectangular window, mono mix) -> choose the quietest frames
  const en = new Float64Array(nF);
  const nch = chs.length;
  for (let f = 0; f < nF; f++) {
    let e = 0;
    for (let i = f * HOP, end = f * HOP + N; i < end; i += 2) {
      let v = 0;
      for (let c = 0; c < nch; c++) v += chs[c][i];
      v /= nch; e += v * v;
    }
    en[f] = e;
  }
  let cand = Array.from({ length: nF }, (_, i) => i);
  if (segments) cand = cand.filter((f) => segments.some(([a, b]) => f * HOP >= a && f * HOP + N <= b));
  if (!cand.length) return null;
  const order = cand.sort((a, b) => en[a] - en[b]);
  // Frames of exact digital silence (e.g. a zero-padded lead-in) say nothing about the noise: skip them,
  // unless they make up the whole quiet share, which means the real noise floor is digital zero.
  const want0 = Math.min(order.length, Math.max(minFrames, Math.ceil(quietFrac * order.length)));
  let first = 0;
  while (first < order.length && en[order[first]] < 1e-12) first++;
  if (first >= want0) first = 0;
  const want = Math.min(order.length - first, want0);
  const pick = order.slice(first, first + want);
  const re = new Float64Array(N), im = new Float64Array(N), d = new Float64Array(BINS), tmp = new Float64Array(BINS);
  const s1 = new Float64Array(BINS), s2 = new Float64Array(BINS);
  for (const f of pick) {
    // frame f here starts at f*HOP in the unpadded signal; loadFrame expects the padded index
    loadFrame(chs, f + PAD / HOP, len, re, im);
    fft(re, im);
    logMag(re, im, d, tmp);
    for (let k = 0; k < BINS; k++) { s1[k] += d[k]; s2[k] += d[k] * d[k]; }
  }
  const n = pick.length;
  for (let k = 0; k < BINS; k++) {
    const m = s1[k] / n;
    mean[k] = m;
    std[k] = Math.sqrt(Math.max(0, s2[k] / n - m * m));
  }
  return finishProfile(mean, std, sr, n);
}

function finishProfile(mean, std, sr, frames) {
  // smooth the statistics over +-2 bins (few frames give noisy estimates) and keep a minimum spread
  const sm = (a) => {
    const o = new Float32Array(BINS);
    for (let k = 0; k < BINS; k++) {
      let s = 0, w = 0;
      for (let j = -2; j <= 2; j++) { const i = k + j; if (i < 0 || i >= BINS) continue; const wt = 3 - Math.abs(j); s += a[i] * wt; w += wt; }
      o[k] = s / w;
    }
    return o;
  };
  const m2 = sm(mean), s2 = sm(std);
  for (let k = 0; k < BINS; k++) s2[k] = Math.max(s2[k], 1.5);
  return { sr, mean: m2, std: s2, frames };
}

/**
 * Noise profile from the microphone audio captured during the count-in (the singer is silent).
 * Windows around each metronome click are excluded (the click can bleed into the mic after the round-trip
 * latency), as are the first/last moments of the capture; the quietest 80% of the remaining frames are used.
 * @param {Float32Array} samples mono capture, sample 0 = capture start
 * @param {number} sr
 * @param {number[]} clickTimes click times in seconds relative to the capture start
 * @param {{latency?:number}} o round-trip latency in seconds
 * @returns profile or null when too little clean audio is left
 */
export function profileFromCountIn(samples, sr, clickTimes, { latency = 0 } = {}) {
  const len = samples.length;
  const lat = Math.max(0.05, latency);
  let a = Math.round(0.15 * sr), b = len - Math.round(0.05 * sr);
  const cuts = clickTimes.map((t) => [Math.round((t - 0.03) * sr), Math.round((t + 0.08 + lat + 0.1) * sr)]).sort((x, y) => x[0] - y[0]);
  const segs = [];
  for (const [c0, c1] of cuts) {
    if (c0 > a) segs.push([a, Math.min(c0, b)]);
    a = Math.max(a, c1);
  }
  if (b > a) segs.push([a, b]);
  const usable = segs.filter(([x, y]) => y - x >= N);
  if (!usable.length) return null;
  return estimateProfile([samples], sr, { quietFrac: 0.8, minFrames: 8, segments: usable });
}

/** Re-map a profile to another sample rate (bins keep their frequency). Returns the same object if equal. */
export function resampleProfile(p, sr) {
  if (!p || Math.abs(p.sr - sr) / sr < 0.005) return p;
  const mean = new Float32Array(BINS), std = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const src = (k * sr) / p.sr;
    const i = Math.min(BINS - 1, Math.floor(src)), j = Math.min(BINS - 1, i + 1), t = Math.min(1, src - i);
    mean[k] = p.mean[i] * (1 - t) + p.mean[j] * t;
    std[k] = p.std[i] * (1 - t) + p.std[j] * t;
  }
  return { sr, mean, std, frames: p.frames };
}

/* ---------- processing ---------- */

function* processChannel(chs, ci, out, thr, floor, knee, relA) {
  const len = chs[ci].length;
  const F = frameCount(len);
  const re = new Float64Array(N), im = new Float64Array(N);
  const pre = new Float64Array(N), pim = new Float64Array(N);
  const d = new Float64Array(BINS), tmp = new Float64Array(BINS);
  const x = [chs[ci]];
  let ra = new Float64Array(BINS), rb = new Float64Array(BINS), rc = new Float64Array(BINS); // raw masks of f-2, f-1, f
  const g = new Float64Array(BINS).fill(1), m = new Float64Array(BINS), m2 = new Float64Array(BINS), m3 = new Float64Array(BINS);
  const apply = (fr, rawPrev, rawCur, rawNext, fre, fim) => {
    // time smoothing: 3-frame average of the raw mask, then 5-tap triangular across frequency
    for (let k = 0; k < BINS; k++) m[k] = 0.25 * rawPrev[k] + 0.5 * rawCur[k] + 0.25 * rawNext[k];
    // widen open regions by one bin so tonal peaks keep their skirts, then smooth (avoids spectral holes)
    for (let k = 0; k < BINS; k++) {
      const a = k > 0 ? m[k - 1] : m[k], b = k < BINS - 1 ? m[k + 1] : m[k];
      m3[k] = Math.max(m[k], a, b);
    }
    for (let k = 0; k < BINS; k++) {
      let s = 0, w = 0;
      for (let j = -2; j <= 2; j++) { const i = k + j; if (i < 0 || i >= BINS) continue; const wt = 3 - Math.abs(j); s += m3[i] * wt; w += wt; }
      m2[k] = s / w;
    }
    // fast attack, slow release
    for (let k = 0; k < BINS; k++) g[k] = m2[k] > g[k] ? m2[k] : relA * g[k] + (1 - relA) * m2[k];
    for (let k = 0; k < N; k++) { const gk = g[k <= N / 2 ? k : N - k]; fre[k] *= gk; fim[k] *= gk; }
    fft(fre, fim, true);
    const start = fr * HOP - PAD;
    for (let i = 0; i < N; i++) {
      const p = start + i;
      if (p >= 0 && p < len) out[p] += (fre[i] * HANN[i]) / OLA_NORM;
    }
  };
  const maskOf = (dst) => {
    for (let k = 0; k < BINS; k++) {
      const xk = (d[k] - thr[k]) / knee;
      if (xk <= 0) dst[k] = floor;
      else if (xk >= 1) dst[k] = 1;
      else { const s = xk * xk * (3 - 2 * xk); dst[k] = floor + (1 - floor) * s; }
    }
  };
  for (let f = 0; f < F; f++) {
    loadFrame(x, f, len, re, im);
    fft(re, im);
    logMag(re, im, d, tmp);
    maskOf(rc);
    // frame f-1 (held in pre/pim) can be finalised once frame f's mask is known
    if (f >= 1) apply(f - 1, f >= 2 ? ra : rb, rb, rc, pre, pim);
    const t = ra; ra = rb; rb = rc; rc = t;
    pre.set(re); pim.set(im);
    if ((f & 127) === 0) yield f / F;
  }
  if (F >= 1) apply(F - 1, F >= 2 ? ra : rb, rb, rb, pre, pim);
  yield 1;
}

/**
 * Generator version of denoise(): yields a progress fraction (0..1) per channel chunk, returns the channels.
 * @param {Float32Array[]} chs input channels (not modified)
 * @param {number} sr
 * @param {{strength?:'light'|'medium'|'strong', profile?:object|null}} o
 */
export function* denoiseSteps(chs, sr, { strength = 'medium', profile = null } = {}) {
  const P = STRENGTHS[strength];
  const len = chs.length ? chs[0].length : 0;
  if (!P || !len) return chs.map((c) => Float32Array.from(c));
  let prof = profile ? resampleProfile(profile, sr) : null;
  if (!prof) prof = estimateProfile(chs, sr);
  const thr = new Float64Array(BINS);
  for (let k = 0; k < BINS; k++) thr[k] = prof.mean[k] + P.k * prof.std[k];
  const floor = Math.pow(10, P.floorDb / 20);
  const relA = Math.exp(-HOP / (0.04 * sr));
  const outs = [];
  for (let c = 0; c < chs.length; c++) {
    const acc = new Float64Array(len);
    for (const p of processChannel(chs, c, acc, thr, floor, P.knee, relA)) yield (c + p) / chs.length;
    const o = new Float32Array(len);
    for (let i = 0; i < len; i++) o[i] = acc[i];
    outs.push(o);
  }
  return outs;
}

/** Synchronous denoise. Output length always equals input length; 'off' (or unknown) returns copies. */
export function denoise(chs, sr, opts = {}) {
  const it = denoiseSteps(chs, sr, opts);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/* ---------- profile (de)serialisation for IndexedDB ---------- */
export function packProfile(p) {
  if (!p) return null;
  return { sr: p.sr, frames: p.frames || 0, mean: Float32Array.from(p.mean), std: Float32Array.from(p.std) };
}
export const isProfile = (p) => !!p && p.mean && p.std && p.mean.length === BINS && p.std.length === BINS;
