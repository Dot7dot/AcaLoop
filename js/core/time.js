// Pure time/clip math (port of the desktop schema.py formulas). No DOM access.
export const C = {
  anim: 0.38, audioLead: 0.12, endCard: 1.9, headFade: 0.08, edgeFade: 0.01,
  loopXfade: 0.02, minClip: 0.05, fps: 30, draftFps: 15,
};

export const r4 = (x) => Math.round(x * 1e4) / 1e4;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function newId(prefix = 'c', rand = Math.random) {
  let s = '';
  for (let i = 0; i < 7; i++) s += Math.floor(rand() * 16).toString(16);
  return prefix + s;
}

export function mkClip(file, inT, outT, at, loops = 1, rand = Math.random) {
  return { id: newId('c', rand), file, in: r4(inT), out: r4(outT), at: r4(at), loops };
}

export const span = (c) => Math.max(0, c.out - c.in);
export const clipLen = (c) => span(c) * Math.max(1, c.loops || 1);
export const clipEnd = (c) => c.at + clipLen(c);

/** Position inside the source file for a given song time, or null when the clip is silent. */
export function clipOwn(c, ref) {
  const s = span(c);
  if (s <= 0) return null;
  if (ref < c.at || ref >= clipEnd(c)) return null;
  return c.in + ((ref - c.at) % s);
}

/** The clip that sounds at ref; later clips (array order) win on overlap. */
export function activeClip(track, ref) {
  const cl = track.clips || [];
  for (let i = cl.length - 1; i >= 0; i--) {
    const own = clipOwn(cl[i], ref);
    if (own !== null) return { clip: cl[i], own };
  }
  return null;
}

/** Which picture to show: sounding clip, else last frame of the latest finished clip, else first frame. */
export function frameSource(track, ref, fps = C.fps) {
  const a = activeClip(track, ref);
  if (a) return { clip: a.clip, own: a.own, hold: false };
  const cl = track.clips || [];
  if (!cl.length) return null;
  let prev = null;
  for (const c of cl) {
    if (span(c) <= 0) continue;
    if (clipEnd(c) <= ref && (!prev || clipEnd(c) >= clipEnd(prev))) prev = c;
  }
  if (prev) return { clip: prev, own: Math.max(prev.in, prev.out - 1 / fps), hold: true };
  let first = null;
  for (const c of cl) if (span(c) > 0 && (!first || c.at < first.at)) first = c;
  return first ? { clip: first, own: first.in, hold: true } : null;
}

/**
 * Split a clip at ref. Returns {left:[], right:[]} or null when ref is outside the clip.
 * Splitting on a loop seam never creates zero-length clips.
 */
export function splitClip(c, ref, rand = Math.random) {
  const s = span(c);
  const loops = Math.max(1, c.loops || 1);
  if (s <= 0 || !(c.at < ref && ref < clipEnd(c))) return null;
  const k = Math.floor((ref - c.at) / s);
  const own = clipOwn(c, ref);
  const eps = 1e-3;
  const left = [];
  const right = [];
  if (k > 0) left.push({ ...c, loops: k });
  if (own - c.in > eps) {
    left.push(mkClip(c.file, c.in, own, c.at + k * s, 1, rand));
    if (c.out - own > eps) right.push(mkClip(c.file, own, c.out, ref, 1, rand));
    const rest = loops - k - 1;
    if (rest > 0) right.push(mkClip(c.file, c.in, c.out, c.at + (k + 1) * s, rest, rand));
  } else {
    // exactly on a loop seam: the remaining loops stay one clip
    right.push(mkClip(c.file, c.in, c.out, c.at + k * s, loops - k, rand));
  }
  if (!left.length || !right.length) return null;
  return { left, right };
}

export const earliestAt = (track) =>
  (track.clips || []).reduce((m, c) => Math.min(m, c.at), Infinity);

export function trackEnter(track, timing) {
  if (track.enter !== null && track.enter !== undefined) return track.enter;
  const e = earliestAt(track);
  return Number.isFinite(e) ? e + (timing.audio_lead ?? C.audioLead) : timing.r0 || 0;
}

export function musicEnd(project) {
  const t = project.timing;
  if (t.music_end !== null && t.music_end !== undefined) return t.music_end;
  let end = -Infinity;
  for (const tr of project.tracks) {
    if (tr.mute) continue;
    for (const c of tr.clips || []) end = Math.max(end, clipEnd(c));
  }
  return Number.isFinite(end) ? end : (t.r0 || 0) + 1;
}

export function totalDuration(project) {
  return musicEnd(project) - (project.timing.r0 || 0) + (project.timing.end_card ?? C.endCard);
}

export function shiftTrack(track, dt) {
  for (const c of track.clips || []) c.at = r4(c.at + dt);
  if (track.enter !== null && track.enter !== undefined) track.enter = r4(track.enter + dt);
}

/* ---------- Rule 8: percent-based volume ---------- */
export const volMult = (track) => (track.vol || []).reduce((a, b) => a * b, 1);

export function applyPercent(track, pct, note = '') {
  track.vol = track.vol || [];
  track.vol_history = track.vol_history || [];
  track.vol.push(r4(1 + pct / 100));
  track.vol_history.push((pct >= 0 ? '+' : '-') + Math.abs(pct) + '%' + (note ? ' ' + note : ''));
}

export function undoPercent(track) {
  if (track.vol && track.vol.length) track.vol.pop();
  if (track.vol_history && track.vol_history.length) track.vol_history.pop();
}

export function trackGainDb(track) {
  const m = volMult(track);
  return (track.gain_db || 0) + (m > 0 ? 20 * Math.log10(m) : -120);
}
export const trackGainLin = (track) => Math.pow(10, trackGainDb(track) / 20);

export const pctBetween = (from, to) => Math.round((to / from - 1) * 100);
export function fmtPct(ratio) {
  const p = Math.round((ratio - 1) * 100);
  return (p >= 0 ? '+' : '−') + Math.abs(p) + '%';
}

/* ---------- tempo ---------- */
/** Beat times within [from, to]. Each item: {t, i (beat index), bar (true on the downbeat)}. */
export function beatGrid(tempo, from, to, max = 3000) {
  const out = [];
  if (!tempo || !(tempo.bpm > 0)) return out;
  const dt = 60 / tempo.bpm;
  const beats = Math.max(1, tempo.beatsPerBar || tempo.beats || 4);
  const anchor = tempo.anchor || 0;
  let i = Math.ceil((from - anchor) / dt - 1e-9);
  for (let n = 0; n < max; n++, i++) {
    const t = anchor + i * dt;
    if (t > to + 1e-9) break;
    out.push({ t, i, bar: ((i % beats) + beats) % beats === 0 });
  }
  return out;
}

export function loopRange(project, selClip) {
  if (selClip) return [selClip.at, clipEnd(selClip)];
  let a = Infinity;
  for (const tr of project.tracks) for (const c of tr.clips || []) a = Math.min(a, c.at);
  return [Number.isFinite(a) ? a : project.timing.r0 || 0, musicEnd(project)];
}

export function fmtTime(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t * 100) % 100);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

/** Stall detector: feed it a clock value (e.g. AudioContext.currentTime) and wall time; true once it stopped advancing. */
export function createStallWatchdog(limitMs = 3000, eps = 1e-4) {
  let lastVal = null, lastAdvance = 0;
  return {
    feed(value, nowMs) {
      if (lastVal === null || value > lastVal + eps) { lastVal = value; lastAdvance = nowMs; return false; }
      return nowMs - lastAdvance >= limitMs;
    },
    reset() { lastVal = null; },
  };
}
