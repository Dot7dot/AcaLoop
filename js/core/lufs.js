// ITU-R BS.1770 / EBU R128 integrated loudness approximation + a lookahead peak limiter.
// Used to normalise exports to about -14 LUFS (replaces ffmpeg loudnorm).

/** K-weighting biquads for any sample rate (bilinear transform, same maths as pyloudnorm). */
export function kWeightCoeffs(fs) {
  // stage 1: high shelf (head effect)
  {
    const G = 3.999843853973347, Q = 0.7071752369554196, fc = 1681.9744509555319;
    var K = Math.tan(Math.PI * fc / fs);
    var Vh = Math.pow(10, G / 20);
    var Vb = Math.pow(Vh, 0.4996667741545416);
    var a0 = 1 + K / Q + K * K;
    var shelf = {
      b: [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0],
      a: [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0],
    };
  }
  // stage 2: RLB high-pass
  {
    const Q = 0.5003270373253953, fc = 38.13547087613982;
    const k = Math.tan(Math.PI * fc / fs);
    const a0b = 1 + k / Q + k * k;
    var hp = { b: [1, -2, 1], a: [1, 2 * (k * k - 1) / a0b, (1 - k / Q + k * k) / a0b] };
  }
  return { shelf, hp };
}

export function biquad(x, { b, a }) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const [b0, b1, b2] = b, a1 = a[1], a2 = a[2];
  for (let n = 0; n < x.length; n++) {
    const xn = x[n];
    const yn = b0 * xn + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = xn; y2 = y1; y1 = yn;
    y[n] = yn;
  }
  return y;
}

/** Integrated loudness in LUFS (absolute gate -70, relative gate -10 LU). Returns -Infinity for silence. */
export function integratedLoudness(channels, fs) {
  const { shelf, hp } = kWeightCoeffs(fs);
  const hop = Math.round(0.1 * fs);
  const nSub = Math.floor(channels[0].length / hop);
  if (nSub < 4) return -Infinity;
  const sub = channels.map((ch) => {
    const f = biquad(biquad(ch, shelf), hp);
    const s = new Float64Array(nSub);
    for (let i = 0; i < nSub; i++) {
      let acc = 0;
      for (let n = i * hop; n < (i + 1) * hop; n++) acc += f[n] * f[n];
      s[i] = acc / hop; // mean square of the 100 ms sub-block
    }
    return s;
  });
  const blocks = [];
  for (let i = 0; i + 4 <= nSub; i++) {
    let p = 0;
    for (const s of sub) p += (s[i] + s[i + 1] + s[i + 2] + s[i + 3]) / 4;
    blocks.push(p);
  }
  const toL = (p) => -0.691 + 10 * Math.log10(p);
  const abs = blocks.filter((p) => p > 0 && toL(p) > -70);
  if (!abs.length) return -Infinity;
  const rel = toL(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((p) => toL(p) > rel);
  if (!gated.length) return -Infinity;
  return toL(gated.reduce((a, b) => a + b, 0) / gated.length);
}

export function samplePeak(channels) {
  let m = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]); if (v > m) m = v; }
  return m;
}
export const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-12));

/** Lookahead peak limiter; modifies the channels in place. */
export function limit(channels, fs, ceilingDb = -1.5, lookMs = 5, releaseMs = 80) {
  const ceil = Math.pow(10, ceilingDb / 20);
  const n = channels[0].length;
  const L = Math.max(1, Math.round(lookMs / 1000 * fs));
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const ch of channels) { const v = Math.abs(ch[i]); if (v > m) m = v; }
    need[i] = m > ceil ? ceil / m : 1;
  }
  // forward-looking minimum over [i, i+L] (monotonic deque)
  const gmin = new Float32Array(n);
  const dq = new Int32Array(n + 1);
  let head = 0, tail = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && need[dq[tail - 1]] >= need[i]) tail--;
    dq[tail++] = i;
    while (dq[head] > i + L) head++;
    gmin[i] = need[dq[head]];
  }
  // moving average over [i-L, i] guarantees gain <= need at every peak
  const g = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += gmin[i];
    if (i > L) acc -= gmin[i - L - 1];
    g[i] = acc / Math.min(i + 1, L + 1);
  }
  // slow release, never above the safe gain
  const rel = Math.exp(-1 / (releaseMs / 1000 * fs));
  let prev = 1;
  for (let i = 0; i < n; i++) {
    const r = 1 - (1 - prev) * rel;
    prev = Math.min(g[i], r);
    g[i] = prev;
  }
  for (const ch of channels) for (let i = 0; i < n; i++) ch[i] *= g[i];
  return channels;
}

/** Apply gain so that integrated loudness reaches `target`, then limit to the true-peak ceiling. */
export function normalizeLoudness(channels, fs, target = -14, ceilingDb = -1.5) {
  const before = integratedLoudness(channels, fs);
  if (!Number.isFinite(before)) return { before, after: before, gainDb: 0 };
  // cap the boost so that near-silent mixes are not turned into noise
  let gainDb = Math.min(target - before, 30);
  let total = 0;
  let after = before;
  for (let pass = 0; pass < 3; pass++) {
    const g = Math.pow(10, gainDb / 20);
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= g;
    total += gainDb;
    limit(channels, fs, ceilingDb - 0.2);
    after = integratedLoudness(channels, fs);
    // the limiter can pull the level down a little: top it up once or twice
    if (!Number.isFinite(after) || Math.abs(after - target) < 0.3) break;
    gainDb = Math.min(target - after, 6);
    if (gainDb <= 0) break;
  }
  return { before, after, gainDb: total };
}
