// Module Web Worker: runs the spectral-gating denoiser off the main thread.
// In:  {id, chs: Float32Array[], sr, strength, profile}   Out: {id, progress} ... {id, done, chs} | {id, error}
import { denoiseSteps } from './core/denoise.js';

self.onmessage = (e) => {
  const { id, chs, sr, strength, profile } = e.data;
  try {
    const it = denoiseSteps(chs, sr, { strength, profile });
    let r;
    let last = 0;
    while (!(r = it.next()).done) {
      if (r.value - last >= 0.02) { last = r.value; self.postMessage({ id, progress: r.value }); }
    }
    const out = r.value;
    self.postMessage({ id, done: true, chs: out }, out.map((o) => o.buffer));
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
self.postMessage({ hello: true });
