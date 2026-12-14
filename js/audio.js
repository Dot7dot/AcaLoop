// Shared AudioContext. Created lazily and resumed on a user gesture (required by iOS Safari).
let ctx = null;

export function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
  }
  return ctx;
}

export async function resumeCtx() {
  const c = getCtx();
  if (c.state !== 'running') { try { await c.resume(); } catch { /* ignore */ } }
  return c;
}

/** Audible output latency estimate in seconds (0 when unknown). */
export function outputLatency() {
  const c = getCtx();
  return (c.outputLatency || 0) + 0;
}

/** Unlock audio on iOS: play a one-sample silent buffer from inside a gesture handler. */
export function unlockAudio() {
  const c = getCtx();
  const b = c.createBuffer(1, 1, c.sampleRate);
  const s = c.createBufferSource();
  s.buffer = b; s.connect(c.destination); s.start(0);
  return resumeCtx();
}
