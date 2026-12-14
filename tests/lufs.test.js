import test from 'node:test';
import assert from 'node:assert/strict';
import { integratedLoudness, limit, normalizeLoudness, samplePeak, toDb, kWeightCoeffs } from '../js/core/lufs.js';
import { computePeaks, voicedNormGain, noiseGate, envP95, rmsAt } from '../js/core/analysis.js';
import { estimateLatency } from '../js/core/latency.js';

const sine = (f, amp, sec, fs) => {
  const x = new Float32Array(Math.floor(sec * fs));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / fs);
  return x;
};

test('K-weighting matches the ITU 48 kHz reference coefficients', () => {
  const { shelf, hp } = kWeightCoeffs(48000);
  assert.ok(Math.abs(shelf.b[0] - 1.53512485958697) < 1e-6);
  assert.ok(Math.abs(shelf.a[1] + 1.69065929318241) < 1e-6);
  assert.ok(Math.abs(hp.a[1] + 1.99004745483398) < 1e-6);
  assert.ok(Math.abs(hp.a[2] - 0.99007225036621) < 1e-6);
});

test('997 Hz stereo sine at -20 dBFS peak measures about -20 LUFS', () => {
  const fs = 48000;
  const a = Math.pow(10, -20 / 20);
  const l = sine(997, a, 6, fs), r = sine(997, a, 6, fs);
  const v = integratedLoudness([l, r], fs);
  assert.ok(Math.abs(v - -20) < 0.4, 'got ' + v);
  // 10 dB louder -> 10 LU higher
  const l2 = sine(997, a * Math.pow(10, 0.5), 6, fs);
  const v2 = integratedLoudness([l2, l2], fs);
  assert.ok(Math.abs(v2 - v - 10) < 0.05);
});

test('silence and gated quiet passages', () => {
  const fs = 44100;
  assert.equal(integratedLoudness([new Float32Array(fs * 3), new Float32Array(fs * 3)], fs), -Infinity);
  const loud = sine(500, 0.3, 4, fs);
  const quiet = sine(500, 0.0001, 4, fs);
  const both = new Float32Array(loud.length + quiet.length);
  both.set(loud); both.set(quiet, loud.length);
  const a = integratedLoudness([loud, loud], fs);
  const b = integratedLoudness([both, both], fs);
  assert.ok(Math.abs(a - b) < 0.2, 'gate should ignore the quiet part');
});

test('normalize to -14 LUFS and respect the peak ceiling', () => {
  const fs = 48000;
  const x = sine(300, 0.05, 5, fs);
  // add a spiky transient so the limiter has work to do
  for (let i = 0; i < 200; i++) x[fs + i] = 0.9 * Math.sin(i / 10);
  const ch = [Float32Array.from(x), Float32Array.from(x)];
  const r = normalizeLoudness(ch, fs, -14, -1.5);
  assert.ok(samplePeak(ch) <= Math.pow(10, -1.5 / 20) + 1e-4, 'peak ' + toDb(samplePeak(ch)));
  assert.ok(Math.abs(r.after - -14) < 1.5, 'after ' + r.after);
});

test('limiter leaves quiet audio untouched', () => {
  const fs = 48000;
  const x = sine(440, 0.1, 1, fs);
  const y = Float32Array.from(x);
  limit([y], fs, -1);
  for (let i = 0; i < x.length; i += 997) assert.ok(Math.abs(x[i] - y[i]) < 1e-6);
});

test('analysis helpers', () => {
  const fs = 48000;
  const x = sine(220, 0.5, 2, fs);
  const pk = computePeaks(x, fs, 100);
  assert.equal(pk.length, 200);
  assert.equal(Math.max(...pk), 127);
  const g = voicedNormGain(x, fs);
  // RMS of a 0.5 sine is 0.354 => gain to reach 0.1 is ~0.283
  assert.ok(Math.abs(g - 0.1 / (0.5 / Math.SQRT2)) < 0.01);
  assert.ok(envP95(x, fs) > 0.3);
  assert.ok(Math.abs(rmsAt(x, fs, 1) - 0.3535) < 0.01);
});

test('noise gate attenuates the floor but keeps the voice', () => {
  const fs = 16000;
  const x = new Float32Array(fs * 2);
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() - 0.5) * 0.004; // hiss
  for (let i = fs * 0.5; i < fs * 1.0; i++) x[i] += 0.4 * Math.sin(2 * Math.PI * 300 * i / fs); // voice
  const before = rmsAt(x, fs, 1.5, 0.2);
  noiseGate(x, fs, -30);
  const after = rmsAt(x, fs, 1.5, 0.2);
  assert.ok(after < before * 0.4, `${after} vs ${before}`);
  assert.ok(rmsAt(x, fs, 0.75, 0.1) > 0.25);
});

test('latency estimation from clicks', () => {
  const fs = 48000;
  const clicks = [1, 1.6, 2.2, 2.8];
  const cap = new Float32Array(fs * 5);
  for (const c of clicks) for (let i = 0; i < 400; i++) cap[Math.round((c + 0.087) * fs) + i] = 0.5 * Math.sin(i / 3);
  const r = estimateLatency(cap, fs, 0, clicks);
  assert.ok(Math.abs(r.ms - 87) <= 2, 'ms ' + r.ms);
  assert.equal(estimateLatency(new Float32Array(fs * 5), fs, 0, clicks).ms, null);
});
