// Pure clip copy / cut / paste / duplicate logic (no DOM, no storage). The app layer (js/clipboard.js)
// wires these to the UI, undo and the media store.
import { r4, newId, clipLen, clipEnd, beatGrid } from './time.js';
import { snapShift, snapTargets } from './snap.js';
import { addTrack } from './schema.js';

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
