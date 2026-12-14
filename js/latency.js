// Latency calibration: play clicks through the speaker, record them with the mic, detect the onsets.
import { getCtx, resumeCtx } from './audio.js';
import { estimateLatency } from './core/latency.js';

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage({ f: currentFrame, d: ch.slice() });
    return true;
  }
}
registerProcessor('acaloop-tap', Tap);`;

async function makeTap(ctx, src, sink) {
  const chunks = [];
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(ctx, 'acaloop-tap', { numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (e) => chunks.push({ f: e.data.f, d: e.data.d });
    src.connect(node); node.connect(sink);
    return { chunks, frames: true, node };
  } catch {
    const node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => {
      chunks.push({ f: Math.round(e.playbackTime * ctx.sampleRate) - 2048, d: new Float32Array(e.inputBuffer.getChannelData(0)) });
    };
    src.connect(node); node.connect(sink);
    return { chunks, frames: true, node };
  }
}

/** @returns {Promise<{ms:number|null, hits:number[]}>} */
export async function calibrateLatency() {
  const ctx = await resumeCtx();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const src = ctx.createMediaStreamSource(stream);
  const sink = ctx.createGain(); sink.gain.value = 0; sink.connect(ctx.destination);
  const tap = await makeTap(ctx, src, sink);
  // click = short decaying burst
  const sr = ctx.sampleRate;
  const cb = ctx.createBuffer(1, Math.floor(sr * 0.03), sr);
  const cd = cb.getChannelData(0);
  for (let i = 0; i < cd.length; i++) cd[i] = Math.sin(2 * Math.PI * 1800 * i / sr) * Math.exp(-i / (sr * 0.008));
  const base = ctx.currentTime + 0.8;
  const clicks = [0, 0.6, 1.2, 1.8].map((d) => base + d);
  for (const t of clicks) {
    const s = ctx.createBufferSource();
    s.buffer = cb;
    const g = ctx.createGain(); g.gain.value = 1;
    s.connect(g); g.connect(ctx.destination);
    s.start(t);
  }
  await new Promise((r) => setTimeout(r, (clicks[3] - ctx.currentTime + 0.9) * 1000));
  tap.node.disconnect(); src.disconnect();
  stream.getTracks().forEach((t) => t.stop());
  if (!tap.chunks.length) return { ms: null, hits: [] };
  const f0 = Math.min(...tap.chunks.map((c) => c.f));
  const fEnd = Math.max(...tap.chunks.map((c) => c.f + c.d.length));
  const cap = new Float32Array(fEnd - f0);
  for (const c of tap.chunks) cap.set(c.d, c.f - f0);
  return estimateLatency(cap, sr, f0 / sr, clicks);
}
