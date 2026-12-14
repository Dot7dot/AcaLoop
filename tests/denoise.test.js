import test from 'node:test';
import assert from 'node:assert/strict';
import { fft, denoise, denoiseSteps, estimateProfile, resampleProfile, profileFromCountIn, STRENGTHS, BINS, N } from '../js/core/denoise.js';
import { normalize, newProject, addTrack } from '../js/core/schema.js';

function rng(seed = 1) {
  let s = seed >>> 0;
  const u = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
  return { u, gauss };
}
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const db = (x) => 20 * Math.log10(x);
const SR = 48000;

/** 6 s: noise only for the first half, 440 Hz tone + noise afterwards. */
function scene(toneAmp = 0.04, noiseAmp = 0.02, seed = 3) {
  const len = SR * 6, half = len / 2, { gauss } = rng(seed);
  const sig = new Float32Array(len), noi = new Float32Array(len), mix = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    sig[i] = i >= half ? toneAmp * Math.sin((2 * Math.PI * 440 * i) / SR) : 0;
    noi[i] = noiseAmp * gauss();
    mix[i] = sig[i] + noi[i];
  }
  return { len, half, sig, noi, mix };
}

test('fft: forward + inverse round trip is accurate', () => {
  const { gauss } = rng(5);
  const re = new Float64Array(N), im = new Float64Array(N), re0 = new Float64Array(N);
  for (let i = 0; i < N; i++) { re[i] = gauss(); re0[i] = re[i]; }
  fft(re, im);
  fft(re, im, true);
  let err = 0;
  for (let i = 0; i < N; i++) err = Math.max(err, Math.abs(re[i] - re0[i]), Math.abs(im[i]));
  assert.ok(err < 1e-10, 'max error ' + err);
});

test('fft: a bin-centred sine lands in exactly one bin', () => {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = Math.sin((2 * Math.PI * 37 * i) / N);
  fft(re, im);
  const mag = (k) => Math.hypot(re[k], im[k]);
  assert.ok(Math.abs(mag(37) - N / 2) < 1e-6);
  assert.ok(mag(36) < 1e-6 && mag(38) < 1e-6 && mag(300) < 1e-6);
});

test('SNR improves by a meaningful margin at every strength (>= 8 dB at medium)', (t) => {
  const { len, half, sig, noi, mix } = scene();
  const a = half + 4096, b = len - 4096;
  const snr = (out) => { const r = new Float32Array(len); for (let i = 0; i < len; i++) r[i] = out[i] - sig[i]; return db(rms(sig, a, b) / rms(r, a, b)); };
  const snrIn = db(rms(sig, a, b) / rms(noi, a, b));
  const gains = {};
  for (const s of ['light', 'medium', 'strong']) gains[s] = snr(denoise([mix], SR, { strength: s })[0]) - snrIn;
  t.diagnostic('SNR gain dB: ' + JSON.stringify(Object.fromEntries(Object.entries(gains).map(([k, v]) => [k, +v.toFixed(1)]))));
  assert.ok(gains.medium >= 8, 'medium gain ' + gains.medium);
  assert.ok(gains.light >= 5, 'light gain ' + gains.light);
  assert.ok(gains.strong >= gains.medium - 0.5, 'strong is at least as good as medium');
});

test('a tone keeps its level within 1.5 dB', () => {
  for (const amp of [0.04, 0.2]) {
    const { len, half, sig, mix } = scene(amp, 0.01);
    const a = half + 4096, b = len - 4096;
    for (const s of ['light', 'medium', 'strong']) {
      const out = denoise([mix], SR, { strength: s })[0];
      const d = Math.abs(db(rms(out, a, b) / rms(sig, a, b)));
      assert.ok(d < 1.5, `${s} amp ${amp}: tone level off by ${d.toFixed(2)} dB`);
    }
  }
});

test('pure noise is attenuated close to the floor of each strength', (t) => {
  const { len, noi } = scene();
  const res = {};
  for (const s of ['light', 'medium', 'strong']) {
    const out = denoise([noi], SR, { strength: s })[0];
    const att = db(rms(out, 4096, len - 4096) / rms(noi, 4096, len - 4096));
    res[s] = +att.toFixed(1);
    assert.ok(Math.abs(att - STRENGTHS[s].floorDb) < 3, `${s}: ${att.toFixed(1)} dB vs floor ${STRENGTHS[s].floorDb}`);
  }
  t.diagnostic('pure-noise attenuation dB: ' + JSON.stringify(res));
});

test('silence stays silent and never produces NaN', () => {
  const z = new Float32Array(SR);
  for (const s of ['light', 'medium', 'strong']) {
    const out = denoise([z], SR, { strength: s })[0];
    assert.equal(out.length, z.length);
    let peak = 0;
    for (const v of out) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
    assert.ok(peak < 1e-9, 'peak ' + peak);
  }
});

test('output length equals input length for any length; stereo keeps both channels', () => {
  const { gauss } = rng(9);
  for (const n of [0, 1, 100, 2047, 2048, 2049, 5000, 12345]) {
    const l = Float32Array.from({ length: n }, () => 0.01 * gauss());
    const r = Float32Array.from({ length: n }, () => 0.01 * gauss());
    const out = denoise([l, r], SR, { strength: 'medium' });
    assert.equal(out.length, 2);
    assert.equal(out[0].length, n);
    assert.equal(out[1].length, n);
    for (const v of out[1]) assert.ok(Number.isFinite(v));
  }
});

test('off / unknown strength returns an unchanged copy', () => {
  const x = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i / 7) * 0.3);
  const out = denoise([x], SR, { strength: 'off' })[0];
  assert.notEqual(out, x);
  assert.deepEqual(Array.from(out), Array.from(x));
});

test('profile estimation: quietest ~10% frames give the noise spectrum', () => {
  const { gauss } = rng(11);
  const len = SR * 10;
  const x = new Float32Array(len);
  // 90% loud tone + noise, 10% noise only (the last second)
  for (let i = 0; i < len; i++) x[i] = 0.02 * gauss() + (i < SR * 9 ? 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR) : 0);
  const est = estimateProfile([x], SR, { quietFrac: 0.1 });
  const ref = estimateProfile([Float32Array.from({ length: SR * 3 }, () => 0.02 * gauss())], SR, { quietFrac: 1 });
  // compare mean level between 1 and 8 kHz where the tone does not interfere
  const k0 = Math.round((1000 * N) / SR), k1 = Math.round((8000 * N) / SR);
  let d = 0;
  for (let k = k0; k < k1; k++) d += est.mean[k] - ref.mean[k];
  d /= k1 - k0;
  assert.ok(Math.abs(d) < 1.5, 'mean level differs by ' + d.toFixed(2) + ' dB');
  assert.equal(est.mean.length, BINS);
  // a profile from the first (loud) second alone would be ~40 dB too high at the tone bin
  const loud = estimateProfile([x.subarray(0, SR)], SR, { quietFrac: 0.1 });
  const kt = Math.round((330 * N) / SR);
  assert.ok(loud.mean[kt] - est.mean[kt] > 20);
});

test('denoising with an estimated profile reduces noise on a file without a snippet', () => {
  const { len, half, sig, noi, mix } = scene(0.05, 0.02, 21);
  const a = half + 4096, b = len - 4096;
  const out = denoise([mix], SR, { strength: 'medium' })[0];
  const res = new Float32Array(len); for (let i = 0; i < len; i++) res[i] = out[i] - sig[i];
  assert.ok(rms(res, a, b) < 0.4 * rms(noi, a, b));
});

test('a dedicated noise snippet works as profile and can be resampled', () => {
  const { len, half, sig, mix, noi } = scene(0.05, 0.02, 4);
  const prof = estimateProfile([noi.subarray(0, SR)], SR, { quietFrac: 0.8 });
  const out = denoise([mix], SR, { strength: 'medium', profile: prof })[0];
  const a = half + 4096, b = len - 4096;
  assert.ok(Math.abs(db(rms(out, a, b) / rms(sig, a, b))) < 1.5);
  const p2 = resampleProfile(prof, 44100);
  assert.equal(p2.sr, 44100);
  assert.equal(p2.mean.length, BINS);
  assert.equal(resampleProfile(prof, 48000), prof);
});

test('generator form reports progress and matches the synchronous result', () => {
  const { gauss } = rng(2);
  const x = Float32Array.from({ length: 40000 }, () => 0.02 * gauss());
  const it = denoiseSteps([x], SR, { strength: 'light' });
  let last = -1, steps = 0, r;
  for (;;) { r = it.next(); if (r.done) break; assert.ok(r.value >= last - 1e-9 && r.value <= 1); last = r.value; steps++; }
  assert.ok(steps >= 1 && last === 1);
  assert.deepEqual(Array.from(r.value[0]), Array.from(denoise([x], SR, { strength: 'light' })[0]));
});

test('count-in profile skips click bleed and matches the pure-noise profile', () => {
  const { gauss } = rng(13);
  const dur = 2, len = SR * dur;
  const x = new Float32Array(len);
  const clicks = [0.05, 0.55, 1.05, 1.55];
  const lat = 0.12;
  for (let i = 0; i < len; i++) x[i] = 0.02 * gauss();
  for (const c of clicks) { // 40 ms loud 1.2 kHz burst arriving after the round-trip latency
    const s0 = Math.round((c + lat) * SR);
    for (let i = 0; i < 0.04 * SR; i++) x[s0 + i] += 0.3 * Math.sin((2 * Math.PI * 1200 * i) / SR) * Math.exp(-i / (0.01 * SR));
  }
  const ref = estimateProfile([Float32Array.from({ length: SR * 2 }, () => 0.02 * gauss())], SR, { quietFrac: 1 });
  const prof = profileFromCountIn(x, SR, clicks, { latency: lat });
  assert.ok(prof);
  const k0 = Math.round((300 * N) / SR), k1 = Math.round((10000 * N) / SR);
  let d = 0;
  for (let k = k0; k < k1; k++) d += prof.mean[k] - ref.mean[k];
  assert.ok(Math.abs(d / (k1 - k0)) < 1.5, 'mean level differs by ' + (d / (k1 - k0)).toFixed(2));
  // the click bursts are at 1.2 kHz: no excess there
  const kc = Math.round((1200 * N) / SR);
  assert.ok(prof.mean[kc] - ref.mean[kc] < 3);
  // too short / all excluded -> null
  assert.equal(profileFromCountIn(new Float32Array(SR / 10), SR, [], {}), null);
});

test('schema: denoise defaults to off for migrated projects and new tracks', () => {
  const p = normalize({ id: 'x', tracks: [{ key: 'v1', en: 'V', clips: [] }, { key: 'v2', en: 'W', clips: [], denoise: 'strong' }, { key: 'v3', en: 'X', clips: [], denoise: 'bogus' }] });
  assert.deepEqual(p.tracks.map((t) => t.denoise), ['off', 'strong', 'off']);
  assert.equal(addTrack(normalize(newProject())).denoise, 'off');
});

test('profile: a short zero-padded lead-in is skipped, but a mostly-silent file keeps the silent floor', () => {
  const { gauss } = rng(17);
  const len = SR * 5, lead = Math.round(SR * 0.1);
  const x = Float32Array.from({ length: len }, (_, i) => (i < lead ? 0 : 0.02 * gauss() + 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR)));
  const noisy = Float32Array.from({ length: len }, () => 0.02 * gauss());
  const ref = estimateProfile([noisy], SR, { quietFrac: 1 });
  const a = estimateProfile([x.map((v, i) => (i >= SR * 4 ? v - 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR) : v))], SR, { quietFrac: 0.1 });
  const k = Math.round((4000 * N) / SR);
  assert.ok(Math.abs(a.mean[k] - ref.mean[k]) < 2, 'lead-in skipped, noise frames used');
  const half = Float32Array.from({ length: len }, (_, i) => (i < len / 2 ? 0 : 0.02 * gauss()));
  const b = estimateProfile([half], SR, { quietFrac: 0.1 });
  assert.ok(b.mean[k] < -100, 'silent floor kept: ' + b.mean[k]);
});
