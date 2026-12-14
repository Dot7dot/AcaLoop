// Waveform peaks, voiced-RMS normalisation, envelope level lookup and a simple noise gate.

/** One absolute peak per 1/rate seconds, scaled to the file's own maximum (0..127). */
export function computePeaks(ch, sr, rate = 100) {
  const hop = Math.max(1, Math.round(sr / rate));
  const n = Math.ceil(ch.length / hop);
  const raw = new Float32Array(n);
  let max = 1e-9;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const end = Math.min(ch.length, (i + 1) * hop);
    for (let j = i * hop; j < end; j++) { const v = Math.abs(ch[j]); if (v > m) m = v; }
    raw[i] = m;
    if (m > max) max = m;
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round((raw[i] / max) * 127);
  return out;
}

function blockRms(ch, sr, sec) {
  const hop = Math.max(1, Math.round(sr * sec));
  const n = Math.floor(ch.length / hop);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) a += ch[j] * ch[j];
    out[i] = Math.sqrt(a / hop);
  }
  return out;
}

const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

/** Linear gain bringing the voiced (loudest 40%) blocks to -20 dBFS RMS. */
export function voicedNormGain(ch, sr, targetDb = -20) {
  const r = blockRms(ch, sr, 0.01);
  if (!r.length) return 1;
  const thr = percentile(r, 0.6);
  let acc = 0, cnt = 0;
  for (const v of r) if (v >= thr && v > 1e-5) { acc += v * v; cnt++; }
  if (!cnt) return 1;
  const rms = Math.sqrt(acc / cnt);
  const g = Math.pow(10, targetDb / 20) / rms;
  return Math.min(30, Math.max(0.1, g));
}

/** 95th percentile of 30 ms block RMS (values above 1e-4); used to scale the glow ring. */
export function envP95(ch, sr) {
  const r = blockRms(ch, sr, 0.03);
  const v = Array.from(r).filter((x) => x > 1e-4);
  return Math.max(percentile(v, 0.95), 1e-4);
}

export function rmsAt(ch, sr, t, win = 1 / 30) {
  const a = Math.max(0, Math.floor((t - win / 2) * sr));
  const b = Math.min(ch.length, Math.floor((t + win / 2) * sr));
  if (b <= a) return 0;
  let acc = 0;
  for (let i = a; i < b; i++) acc += ch[i] * ch[i];
  return Math.sqrt(acc / (b - a));
}

/** Downward expander/gate in place: quiet passages (relative to the file's noise floor) are attenuated. */
export function noiseGate(x, sr, nfDb = -30) {
  const r = blockRms(x, sr, 0.01);
  if (r.length < 4) return x;
  const nz = Array.from(r).filter((v) => v > 1e-6);
  const floor = Math.max(percentile(nz, 0.1), 1e-5);
  const open = floor * 3.0;
  const close = floor * 2.0;
  const attDb = 12 + (nfDb + 30) * 1.2; // -30 -> 12 dB, -25 -> 18 dB
  const att = Math.pow(10, -attDb / 20);
  const hop = Math.round(sr * 0.01);
  const aA = Math.exp(-1 / (0.005 * sr));
  const aR = Math.exp(-1 / (0.08 * sr));
  let state = true, g = 1;
  for (let b = 0; b < r.length; b++) {
    if (state && r[b] < close) state = false;
    else if (!state && r[b] > open) state = true;
    const target = state ? 1 : att;
    for (let i = b * hop; i < (b + 1) * hop; i++) {
      const c = target > g ? aA : aR;
      g = c * g + (1 - c) * target;
      x[i] *= g;
    }
  }
  return x;
}
