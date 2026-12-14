// Playback engine: one AudioContext clock drives audio, the metronome and the playhead.
import { getCtx, resumeCtx } from './audio.js';
import { buildMix } from './mixgraph.js';
import { S, media } from './state.js';
import { beatGrid } from './core/time.js';
import { denoiser } from './denoiser.js';

// preview uses the denoised audio of a track unless the A/B switch asks for the original
const bufferFor = (file, tr) => denoiser.previewBuffer(file, tr.denoise, S.abOrig);

const LOOKAHEAD = 0.15;
const START_DELAY = 0.06;

export const engine = {
  playing: false,
  ref0: 0,
  t0: 0,
  mix: null,
  lastBeat: -Infinity,
  metroGain: null,

  now() {
    if (!this.playing) return S.playhead;
    const c = getCtx();
    return this.ref0 + Math.max(0, c.currentTime - this.t0);
  },

  /** Start playback at ref. Returns the scheduling delay (s) between now and the first sample. */
  async play(ref, { monitor = false } = {}) {
    const c = await resumeCtx();
    this.stopGraph();
    this.ref0 = ref;
    this.t0 = c.currentTime + START_DELAY;
    this.playing = true;
    this.lastBeat = ref - 1e-4;
    this.monitor = monitor;
    this.build();
    S.playing = true;
    return START_DELAY;
  },

  build() {
    const c = getCtx();
    this.mix = buildMix(c, c.destination, {
      project: S.project, media, startRef: this.ref0, startCtx: this.t0, solo: S.solo, mode: 'preview', bufferFor,
    });
  },

  /** Rebuild the graph from the current position after an edit. */
  reschedule() {
    if (!this.playing) return;
    const c = getCtx();
    const ref = this.now();
    this.stopGraph();
    this.ref0 = ref;
    this.t0 = c.currentTime + 0.03;
    this.lastBeat = ref - 1e-4;
    this.mix = buildMix(c, c.destination, { project: S.project, media, startRef: ref, startCtx: this.t0, solo: S.solo, mode: 'preview', bufferFor });
    S.dirtyAudio = false;
  },

  stopGraph() {
    if (this.mix) { this.mix.dispose(); this.mix = null; }
  },

  pause() {
    if (!this.playing) return;
    S.playhead = this.now();
    this.playing = false;
    S.playing = false;
    this.stopGraph();
  },

  /** Call every animation frame while playing: schedules metronome clicks. */
  pump() {
    if (!this.playing || !S.metro || !(S.project.tempo.bpm > 0)) return;
    const c = getCtx();
    const ref = this.now();
    if (ref < this.lastBeat - 0.5) this.lastBeat = ref - 1e-4;
    const from = Math.max(ref, this.lastBeat + 1e-4);
    for (const b of beatGrid(S.project.tempo, from, ref + LOOKAHEAD, 16)) {
      click(c, this.t0 + (b.t - this.ref0), b.bar);
      this.lastBeat = b.t;
    }
  },
};

/** Short metronome tick straight to the speakers/headphones (never part of an export or recording). */
export function click(ctx, when, accent = false, vol = 0.35) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'square';
  o.frequency.value = accent ? 1760 : 1180;
  const t = Math.max(when, ctx.currentTime);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
  o.connect(g); g.connect(ctx.destination);
  o.start(t); o.stop(t + 0.05);
}
