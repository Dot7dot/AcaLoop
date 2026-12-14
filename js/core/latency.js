// Pure maths for latency calibration: find click onsets in a captured signal.

/**
 * @param {Float32Array} cap captured mono samples
 * @param {number} capStart context time (s) of cap[0]
 * @param {number[]} clicks context times (s) at which clicks were scheduled
 * @returns {{ms:number|null, hits:number[]}} median round-trip in ms
 */
export function estimateLatency(cap, sr, capStart, clicks, windowSec = 0.5) {
  const hits = [];
  for (const T of clicks) {
    const a = Math.max(0, Math.floor((T - capStart) * sr));
    const b = Math.min(cap.length, Math.floor((T - capStart + windowSec) * sr));
    if (b - a < sr * 0.1) continue;
    let peak = 0;
    for (let i = a; i < b; i++) { const v = Math.abs(cap[i]); if (v > peak) peak = v; }
    if (peak < 0.01) continue;
    const thr = peak * 0.3;
    for (let i = a; i < b; i++) {
      if (Math.abs(cap[i]) >= thr) { hits.push(((i / sr) + capStart - T) * 1000); break; }
    }
  }
  if (!hits.length) return { ms: null, hits };
  const s = [...hits].sort((x, y) => x - y);
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { ms: Math.max(0, Math.round(med)), hits };
}
