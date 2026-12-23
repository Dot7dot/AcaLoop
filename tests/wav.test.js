import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav } from '../js/core/wav.js';

const ascii = (dv, o, n) => String.fromCharCode(...new Uint8Array(dv.buffer, o, n));

function header(ab) {
  const dv = new DataView(ab);
  return {
    dv,
    riff: ascii(dv, 0, 4), riffSize: dv.getUint32(4, true), wave: ascii(dv, 8, 4),
    fmt: ascii(dv, 12, 4), fmtSize: dv.getUint32(16, true), format: dv.getUint16(20, true),
    channels: dv.getUint16(22, true), rate: dv.getUint32(24, true), byteRate: dv.getUint32(28, true),
    blockAlign: dv.getUint16(32, true), bits: dv.getUint16(34, true),
    data: ascii(dv, 36, 4), dataSize: dv.getUint32(40, true),
  };
}

test('stereo 16-bit header fields', () => {
  const l = new Float32Array(100), r = new Float32Array(100);
  const ab = encodeWav([l, r], 48000);
  const h = header(ab);
  assert.equal(ab.byteLength, 44 + 100 * 4);
  assert.equal(h.riff, 'RIFF');
  assert.equal(h.riffSize, ab.byteLength - 8);
  assert.equal(h.wave, 'WAVE');
  assert.equal(h.fmt, 'fmt ');
  assert.equal(h.fmtSize, 16);
  assert.equal(h.format, 1);
  assert.equal(h.channels, 2);
  assert.equal(h.rate, 48000);
  assert.equal(h.byteRate, 48000 * 4);
  assert.equal(h.blockAlign, 4);
  assert.equal(h.bits, 16);
  assert.equal(h.data, 'data');
  assert.equal(h.dataSize, 400);
});

test('sample values: -1, 0, 1, asymmetric scaling and clamping', () => {
  const x = Float32Array.from([-1, 0, 1, 0.5, -0.5, 2, -3, NaN]);
  const { dv } = header(encodeWav([x], 44100));
  const s = (i) => dv.getInt16(44 + i * 2, true);
  assert.equal(s(0), -32768);
  assert.equal(s(1), 0);
  assert.equal(s(2), 32767);
  assert.equal(s(3), Math.round(0.5 * 0x7FFF));
  assert.equal(s(4), Math.round(-0.5 * 0x8000));
  assert.equal(s(5), 32767, 'clamped high');
  assert.equal(s(6), -32768, 'clamped low');
  assert.equal(s(7), 0, 'NaN becomes silence');
});

test('stereo interleaving is L, R, L, R', () => {
  const l = Float32Array.from([1, -1, 0]), r = Float32Array.from([-1, 0, 1]);
  const { dv } = header(encodeWav([l, r], 48000));
  const got = [];
  for (let i = 0; i < 6; i++) got.push(dv.getInt16(44 + i * 2, true));
  assert.deepEqual(got, [32767, -32768, -32768, 0, 0, 32767]);
});

test('mono header and size', () => {
  const ab = encodeWav([new Float32Array(10).fill(0.25)], 22050);
  const h = header(ab);
  assert.equal(h.channels, 1);
  assert.equal(h.blockAlign, 2);
  assert.equal(h.byteRate, 44100);
  assert.equal(h.dataSize, 20);
  assert.equal(ab.byteLength, 64);
  assert.equal(h.dv.getInt16(44, true), Math.round(0.25 * 0x7FFF));
});

test('empty input gives a valid 44-byte file', () => {
  for (const chs of [[new Float32Array(0), new Float32Array(0)], [new Float32Array(0)], []]) {
    const ab = encodeWav(chs, 48000);
    const h = header(ab);
    assert.equal(ab.byteLength, 44);
    assert.equal(h.riffSize, 36);
    assert.equal(h.dataSize, 0);
    assert.equal(h.data, 'data');
    assert.ok(h.channels >= 1);
  }
});

test('shorter channel is padded with silence', () => {
  const { dv, dataSize } = header(encodeWav([Float32Array.from([1, 1]), Float32Array.from([1])], 8000));
  assert.equal(dataSize, 8);
  assert.equal(dv.getInt16(44 + 6, true), 0);
});

test('24-bit option', () => {
  const ab = encodeWav([Float32Array.from([1, -1, 0])], 48000, { bitDepth: 24 });
  const h = header(ab);
  assert.equal(h.bits, 24);
  assert.equal(h.blockAlign, 3);
  assert.equal(h.byteRate, 144000);
  assert.equal(h.dataSize, 9);
  const s24 = (i) => { const b = new Uint8Array(ab, 44 + i * 3, 3); const v = b[0] | (b[1] << 8) | (b[2] << 16); return v & 0x800000 ? v - 0x1000000 : v; };
  assert.equal(s24(0), 0x7FFFFF);
  assert.equal(s24(1), -0x800000);
  assert.equal(s24(2), 0);
  assert.throws(() => encodeWav([new Float32Array(1)], 48000, { bitDepth: 8 }));
});
