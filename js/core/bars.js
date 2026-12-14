// Pure bar / beat math and bar-range editing (no DOM, no storage). 4/4 is the default meter; the
// number of beats per bar lives in project.tempo.beatsPerBar so it could become configurable later.
// Bars are anchored at tempo.anchor (0 = song time 0, which is also where the metronome and the
// recorder's count-in put the downbeat), so bar 1 always lines up with the metronome accent.
import { C, r4, newId, clipEnd, splitClip, musicEnd } from './time.js';

const EPS = 1e-4;
export const DEFAULT_BEATS_PER_BAR = 4;

export const beatsPerBar = (tempo) => Math.max(1, Math.round((tempo && (tempo.beatsPerBar || tempo.beats)) || DEFAULT_BEATS_PER_BAR));
export const hasBars = (tempo) => !!tempo && tempo.bpm > 0;
export const beatDur = (tempo) => 60 / tempo.bpm;
export const barDur = (tempo) => beatsPerBar(tempo) * beatDur(tempo);
const anchorOf = (tempo) => tempo.anchor || 0;

/** Start time (s) of bar index n (0-based: index 0 is bar number 1). */
export const barStart = (tempo, n) => anchorOf(tempo) + n * barDur(tempo);
/**
 * Furthest song time the playhead may be moved to by hand: past both the song end (plus end card) and the last
 * clip end, with 16 bars of room (30 s without a BPM) so there is always somewhere to paste or append.
 * Playback itself still stops at musicEnd + end card.
 */
export function seekLimit(project) {
  let end = musicEnd(project) + (project.timing.end_card ?? C.endCard);
  for (const tr of project.tracks) for (const c of tr.clips || []) end = Math.max(end, clipEnd(c));
  const pad = hasBars(project.tempo) ? 16 * barDur(project.tempo) : 30;
  return r4(end + pad);
}

/** 0-based index of the bar containing time t (negative before the anchor). */
export const barIndexAt = (tempo, t) => Math.floor((t - anchorOf(tempo)) / barDur(tempo) + 1e-9);

/** Bars whose start lies in [from, to]: [{n, number, t}]. */
export function barLines(tempo, from, to, max = 2000) {
  const out = [];
  if (!hasBars(tempo)) return out;
  const d = barDur(tempo);
  let n = Math.ceil((from - anchorOf(tempo)) / d - 1e-9);
  for (let k = 0; k < max; k++, n++) {
    const t = anchorOf(tempo) + n * d;
    if (t > to + 1e-9) break;
    out.push({ n, number: n + 1, t });
  }
  return out;
}

/**
 * How dense the grid may be drawn at `pps` pixels per second.
 * showBeats: beat lines are far enough apart; labelEvery: label every 1/2/4/8/... bars so labels never crowd;
 * snapUnit: 'bar' at low zoom, 'beat' once beats are comfortably apart.
 */
export function gridLevel(tempo, pps) {
  if (!hasBars(tempo)) return { beatPx: 0, barPx: 0, showBeats: false, labelEvery: 1, snapUnit: 'bar' };
  const beatPx = beatDur(tempo) * pps;
  const barPx = barDur(tempo) * pps;
  let labelEvery = 1;
  while (barPx * labelEvery < 34 && labelEvery < 4096) labelEvery *= 2;
  return { beatPx, barPx, showBeats: beatPx >= 12, labelEvery, snapUnit: beatPx >= 28 ? 'beat' : 'bar' };
}

/** Snap targets (as [{t}]) for the grid level in force at this zoom, within [from, to]. */
export function gridTargets(tempo, from, to, pps, max = 400) {
  if (!hasBars(tempo)) return [];
  if (gridLevel(tempo, pps).snapUnit === 'bar') return barLines(tempo, from, to, max).map((b) => ({ t: b.t }));
  const bpb = beatsPerBar(tempo), dt = beatDur(tempo), out = [];
  let i = Math.ceil((from - anchorOf(tempo)) / dt - 1e-9);
  for (let k = 0; k < max; k++, i++) {
    const t = anchorOf(tempo) + i * dt;
    if (t > to + 1e-9) break;
    out.push({ t, i, bar: ((i % bpb) + bpb) % bpb === 0 });
  }
  return out;
}

/** Nearest bar start to time t, never before bar 0. Returns {n, t}. */
export function nearestBar(tempo, t) {
  const d = barDur(tempo);
  const n = Math.max(0, Math.round((t - anchorOf(tempo)) / d));
  return { n, t: r4(barStart(tempo, n)) };
}

/** Time span {a, b} covered by bars n0..n1 inclusive (either order). */
export function barSpan(tempo, n0, n1) {
  const lo = Math.max(0, Math.min(n0, n1)), hi = Math.max(0, Math.max(n0, n1));
  return { a: r4(barStart(tempo, lo)), b: r4(barStart(tempo, hi + 1)), n0: lo, n1: hi };
}

/** "第 2 小節" / "第 2–4 小節" */
export const rangeLabel = (n0, n1) => (n0 === n1 ? `第 ${n0 + 1} 小節` : `第 ${n0 + 1}–${n1 + 1} 小節`);

/* ---------- range slicing ---------- */

/** Pieces of clip c on each side of ref; a clip not crossing ref lands wholly on one side. */
export function partitionClip(c, ref, rand = Math.random) {
  if (clipEnd(c) <= ref + EPS) return { left: [c], right: [] };
  if (c.at >= ref - EPS) return { left: [], right: [c] };
  const r = splitClip(c, ref, rand);
  if (r) return r;
  return ref < (c.at + clipEnd(c)) / 2 ? { left: [], right: [c] } : { left: [c], right: [] };
}

/** The parts of c that lie inside [a, b] (trims, loops and everything else are preserved). */
export function sliceClip(c, a, b, rand = Math.random) {
  const out = [];
  for (const p of partitionClip(c, a, rand).right) out.push(...partitionClip(p, b, rand).left);
  return out;
}

/** The parts of c that lie outside [a, b]. */
export function outsideClip(c, a, b, rand = Math.random) {
  const pa = partitionClip(c, a, rand);
  const out = [...pa.left];
  for (const p of pa.right) out.push(...partitionClip(p, b, rand).right);
  return out;
}

const pick = (project, keys) => project.tracks.filter((t) => !keys || keys.includes(t.key));
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Make every clip id in the project unique (splitting can reuse an id on one of the pieces). */
export function ensureUniqueIds(project, rand = Math.random) {
  const seen = new Set();
  for (const t of project.tracks) for (const c of t.clips) {
    while (seen.has(c.id)) c.id = newId('c', rand);
    seen.add(c.id);
  }
}

/**
 * Clipboard payload for the clips inside [a, b] of the given tracks (null = all). Clip starts are stored
 * relative to a, so the payload can be pasted anywhere. Tracks without any content are left out.
 * @returns {{multi:true, len:number, tracks:{key:string, index:number, track:object, clips:object[]}[], projectId:string}|null}
 */
export function extractRange(project, a, b, trackKeys = null, rand = Math.random) {
  const tracks = [];
  project.tracks.forEach((tr, index) => {
    if (trackKeys && !trackKeys.includes(tr.key)) return;
    const clips = [];
    for (const c of tr.clips) for (const s of sliceClip(c, a, b, rand)) clips.push({ ...clone(s), at: r4(s.at - a) });
    if (clips.length) {
      clips.sort((x, y) => x.at - y.at);
      tracks.push({ key: tr.key, index, clips, track: { gain_db: tr.gain_db || 0, vol: clone(tr.vol || []), vol_history: clone(tr.vol_history || []), pan: tr.pan || 0 } });
    }
  });
  return tracks.length ? { multi: true, len: r4(b - a), tracks, projectId: project.id } : null;
}

/** Remove everything inside [a, b] from the given tracks (no ripple). Returns the number of tracks changed. */
export function removeRange(project, a, b, trackKeys = null, rand = Math.random) {
  let changed = 0;
  for (const tr of pick(project, trackKeys)) {
    const next = [];
    let touched = false;
    for (const c of tr.clips) {
      if (clipEnd(c) <= a + EPS || c.at >= b - EPS) { next.push(c); continue; }
      touched = true;
      next.push(...outsideClip(c, a, b, rand));
    }
    if (touched) { tr.clips = next; changed++; }
  }
  ensureUniqueIds(project, rand);
  return changed;
}

/** Split every clip crossing one of `times` (on the given tracks). Returns how many splits were made. */
export function splitAtTimes(project, times, trackKeys = null, rand = Math.random) {
  let n = 0;
  for (const t of times) {
    for (const tr of pick(project, trackKeys)) {
      const next = [];
      for (const c of tr.clips) {
        const r = c.at < t - EPS && t < clipEnd(c) - EPS ? splitClip(c, t, rand) : null;
        if (r) { next.push(...r.left, ...r.right); n++; } else next.push(c);
      }
      tr.clips = next;
    }
  }
  ensureUniqueIds(project, rand);
  return n;
}
