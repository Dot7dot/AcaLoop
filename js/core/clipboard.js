// Pure clip copy / cut / paste / duplicate logic (no DOM, no storage). The app layer (js/clipboard.js)
// wires these to the UI, undo and the media store.
import { r4, newId, clipLen, clipEnd, beatGrid } from './time.js';
import { snapShift, snapTargets } from './snap.js';
import { addTrack } from './schema.js';
import { hasBars, nearestBar, extractRange, removeRange } from './bars.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

/** A clip id that is not used anywhere in the project yet. */
export function uniqueClipId(project, rand = Math.random) {
  const used = new Set();
  for (const t of project.tracks) for (const c of t.clips || []) used.add(c.id);
  let id;
  do { id = newId('c', rand); } while (used.has(id));
  return id;
}

/**
 * Deep copy of a clip with a fresh id, optionally moved to a new start time.
 * Every field (media reference, trims, loop count, ...) is copied; nothing is shared with the source.
 */
export function cloneClip(project, clip, at, rand = Math.random) {
  const c = clone(clip);
  c.id = uniqueClipId(project, rand);
  if (at !== undefined && at !== null) c.at = r4(at);
  return c;
}

/**
 * Clipboard payload for a clip: a deep copy of the clip plus the mix settings of its source track
 * (volume history, gain, pan). Those are only applied when the paste creates a NEW voice; pasting onto an
 * existing track never touches that track's mix, and the track-level denoise setting is never copied.
 */
export function makeClipboardItem(project, trackKey, clipId) {
  const tr = project.tracks.find((t) => t.key === trackKey);
  const c = tr && tr.clips.find((x) => x.id === clipId);
  if (!c) return null;
  return {
    clip: clone(c),
    track: { gain_db: tr.gain_db || 0, vol: clone(tr.vol || []), vol_history: clone(tr.vol_history || []), pan: tr.pan || 0 },
    projectId: project.id,
  };
}

/**
 * Apply the app's snap rules to a start time for a clip of length `len`: both the start and the end edge
 * snap to the playhead, r0, other clips' edges and beats, within `tol` seconds. Never earlier than r0.
 */
export function snapStart(project, { at, len, playhead = 0, tol = 0.1, snap = true, skipClipId = null }) {
  const r0 = project.timing.r0 || 0;
  let t = at;
  if (snap) {
    const targets = snapTargets({ playhead, r0, tracks: project.tracks, skipClipId, beats: beatGrid(project.tempo, at - 5, at + len + 5, 400) });
    const res = snapShift([at, at + len], targets, tol);
    if (res) t += res.d;
  }
  return r4(Math.max(r0, t));
}

/** Where a duplicate of `clip` goes: directly after it. */
export const duplicateStart = (clip) => r4(clipEnd(clip));

/**
 * Paste a clipboard item. Target is an existing track (`trackKey`) or a new voice (`newVoice`).
 * The pasted clip is appended last, so on overlap it renders and sounds on top of earlier clips
 * (same rule as moving a clip onto another). `fileId` replaces the media reference when the media
 * had to be re-registered (paste into another project).
 * @returns {{track:object, clip:object}|null}
 */
export function pasteClip(project, item, { trackKey = null, newVoice = false, at, snap = true, playhead = 0, tol = 0.1, fileId = null, denoise = 'off', rand = Math.random }) {
  if (!item || !item.clip) return null;
  let tr = null;
  if (newVoice) {
    tr = addTrack(project);
    tr.denoise = denoise;
    const t = item.track || {};
    tr.gain_db = t.gain_db || 0; tr.vol = clone(t.vol || []); tr.vol_history = clone(t.vol_history || []); tr.pan = t.pan || 0;
  } else {
    tr = project.tracks.find((t) => t.key === trackKey) || null;
  }
  if (!tr) return null;
  const len = clipLen(item.clip);
  const start = snapStart(project, { at, len, playhead, tol, snap });
  const c = cloneClip(project, item.clip, start, rand);
  if (fileId) c.file = fileId;
  tr.clips.push(c);
  return { track: tr, clip: c };
}

/** Duplicate a clip right after itself on the same track. Returns {track, clip} or null. */
export function duplicateClip(project, trackKey, clipId, rand = Math.random) {
  const tr = project.tracks.find((t) => t.key === trackKey);
  const src = tr && tr.clips.find((c) => c.id === clipId);
  if (!src) return null;
  const c = cloneClip(project, src, duplicateStart(src), rand);
  tr.clips.push(c);
  return { track: tr, clip: c };
}

/** Remove a clip from its track and return it (or null). */
export function cutClip(project, trackKey, clipId) {
  const tr = project.tracks.find((t) => t.key === trackKey);
  const i = tr ? tr.clips.findIndex((c) => c.id === clipId) : -1;
  if (i < 0) return null;
  return tr.clips.splice(i, 1)[0];
}

/* ---------- bar-range (multi-clip) payloads ---------- */

export { extractRange, removeRange };

/** Media file ids referenced by a multi-clip payload. */
export const rangeFiles = (item) => [...new Set(item.tracks.flatMap((t) => t.clips.map((c) => c.file)))];

/**
 * Where a multi-clip payload starts when pasted at `at`: the nearest bar start when the project has a BPM
 * (and snapping is on), otherwise the usual snap rules for the payload's length. Never earlier than r0.
 */
export function rangePasteStart(project, item, { at, snap = true, playhead = 0, tol = 0.1 }) {
  const r0 = project.timing.r0 || 0;
  if (snap && hasBars(project.tempo)) return r4(Math.max(r0, nearestBar(project.tempo, at).t));
  return snapStart(project, { at, len: item.len, playhead, tol, snap });
}

/**
 * Which existing track each payload track goes to (null = a new voice). A single-track payload goes to
 * `targetKey` when given. Otherwise tracks pair up by key, then by position; the rest become new voices.
 * @returns {(string|null)[]} one entry per payload track
 */
export function planRangePaste(project, item, { targetKey = null, newVoice = false } = {}) {
  const used = new Set();
  const out = item.tracks.map(() => undefined);
  if (item.tracks.length === 1 && targetKey && !newVoice && project.tracks.some((t) => t.key === targetKey)) return [targetKey];
  if (item.tracks.length === 1 && newVoice) return [null];
  item.tracks.forEach((src, i) => {
    if (project.tracks.some((t) => t.key === src.key) && !used.has(src.key)) { out[i] = src.key; used.add(src.key); }
  });
  item.tracks.forEach((src, i) => {
    if (out[i] !== undefined) return;
    const cand = project.tracks[src.index];
    if (cand && !used.has(cand.key)) { out[i] = cand.key; used.add(cand.key); } else out[i] = null;
  });
  return out;
}

/**
 * Paste a multi-clip payload. Clips are appended last (they win on overlap). `fileMap` maps the payload's
 * media ids to ids valid in this project (identity when absent). New voices take the source track's mix.
 * @returns {{start:number, placed:{track:object, clip:object}[], created:number}|null}
 */
export function pasteRange(project, item, { at, targetKey = null, newVoice = false, snap = true, playhead = 0, tol = 0.1, fileMap = {}, denoise = 'off', rand = Math.random }) {
  if (!item || !item.multi || !item.tracks.length) return null;
  const start = rangePasteStart(project, item, { at, snap, playhead, tol });
  const plan = planRangePaste(project, item, { targetKey, newVoice });
  const placed = [];
  let created = 0;
  item.tracks.forEach((src, i) => {
    let tr = plan[i] ? project.tracks.find((t) => t.key === plan[i]) : null;
    if (!tr) {
      tr = addTrack(project);
      tr.denoise = denoise;
      const m = src.track || {};
      tr.gain_db = m.gain_db || 0; tr.vol = clone(m.vol || []); tr.vol_history = clone(m.vol_history || []); tr.pan = m.pan || 0;
      created++;
    }
    for (const c of src.clips) {
      const n = cloneClip(project, c, start + c.at, rand);
      if (fileMap[c.file]) n.file = fileMap[c.file];
      tr.clips.push(n);
      placed.push({ track: tr, clip: n });
    }
  });
  return { start, placed, created };
}
