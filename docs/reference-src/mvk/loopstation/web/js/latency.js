// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// latency.js — i-latency calibration: 4 clicks out, microphone in (AudioWorklet tap on the same clock), mean round-trip ms → settings.
import { S, emit } from './store.js';
import * as api from './api.js';
import * as audio from './audio.js';
import { toast, toastError } from './ui.js';

// Worklet source lives here (Blob URL, no extra file): posts each input quantum with its exact frame number.
const TAP = `class LsTap extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage({ f: currentFrame, d: ch.slice(0) }); return true; }
}
registerProcessor('ls-tap', LsTap);`;
let tapReady = null;
// ... [rest of file not recovered] ...
