// Pure RIFF/WAVE (PCM) encoder. No DOM: testable with node --test.

const LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * Encode planar float channels as a little-endian PCM WAV file.
 * @param {Float32Array[]} channels one array per channel (shorter ones are padded with silence)
 * @param {number} sampleRate
 * @param {{bitDepth?: 16|24}} [opts]
 * @returns {ArrayBuffer}
 */
export function encodeWav(channels, sampleRate, { bitDepth = 16 } = {}) {
  if (bitDepth !== 16 && bitDepth !== 24) throw new Error('bitDepth');
  const nch = Math.max(1, channels.length);
  const frames = channels.reduce((m, c) => Math.max(m, c.length), 0);
  const bps = bitDepth / 8;
  const blockAlign = nch * bps;
  const dataSize = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const dv = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + dataSize, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nch, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * blockAlign, true);
  dv.setUint16(32, blockAlign, true); dv.setUint16(34, bitDepth, true);
  str(36, 'data'); dv.setUint32(40, dataSize, true);
  if (!frames) return buf;
  const chs = channels.length ? channels : [new Float32Array(0)];
  if (bitDepth === 16) {
    // fast path: an Int16Array view (offset 44 is aligned) in platform order; DataView on a big-endian host
    const out = LE ? new Int16Array(buf, 44, frames * nch) : null;
    for (let c = 0; c < nch; c++) {
      const src = chs[c], n = src.length;
      for (let i = 0, j = c; i < n; i++, j += nch) {
        let s = src[i];
        s = s > 1 ? 1 : s < -1 ? -1 : s || 0; // NaN -> 0
        const v = Math.round(s < 0 ? s * 0x8000 : s * 0x7FFF);
        if (out) out[j] = v; else dv.setInt16(44 + j * 2, v, true);
      }
    }
  } else {
    const out = new Uint8Array(buf, 44);
    for (let c = 0; c < nch; c++) {
      const src = chs[c], n = src.length;
      for (let i = 0, o = c * 3; i < n; i++, o += blockAlign) {
        let s = src[i];
        s = s > 1 ? 1 : s < -1 ? -1 : s || 0;
        const v = Math.round(s < 0 ? s * 0x800000 : s * 0x7FFFFF);
        out[o] = v & 0xFF; out[o + 1] = (v >> 8) & 0xFF; out[o + 2] = (v >> 16) & 0xFF;
      }
    }
  }
  return buf;
}
