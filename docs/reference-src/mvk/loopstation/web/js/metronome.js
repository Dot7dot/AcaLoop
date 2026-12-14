// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// metronome.js — headphone click on the BPM grid while playing/recording (look-ahead scheduler). Monitor only, never exported (Rule 7).
import { S } from './store.js';
import * as audio from './audio.js';
import { beatGrid } from './time.js';

let lastT = -Infinity;   // ref time of the last scheduled beat
        out = out.with_name(out.stem + "_draft.mp4")
export function reset() { lastT = -Infinity; }
// ... [lines 9-13 not recovered] ...
  if (ref < lastT - 0.5) lastT = -Infinity;              // seeked backwards
  for (const b of beatGrid(tempo, Math.max(ref, lastT + 1e-4), ref + 0.15, 16)) {
// ... [lines 16-17 not recovered] ...
    lastT = b.t;
// ... [rest of file not recovered] ...
