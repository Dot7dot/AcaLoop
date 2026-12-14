// App-level clipboard for timeline clips: copy / cut / paste / duplicate with undo and media handling.
// The pure parts live in core/clipboard.js. The clipboard lives in memory only (survives switching tracks
// and projects, not an app reload). Media blobs are shared by reference; pasting into another project
// registers the blob again as a new media record of that project.
import { S, edit, media } from './state.js';
import { addMedia } from './media.js';
import { makeClipboardItem, pasteClip, duplicateClip, cutClip, extractRange, removeRange, rangeFiles, pasteRange } from './core/clipboard.js';
import { toast } from './toast.js';

// item is either a single clip {clip, track, projectId, media:{...}|null, remap:{project,id}|null}
// or a bar-range payload {multi:true, len, tracks:[{key,index,track,clips}], projectId, mediaMap:{fileId:{...}}, remapMap:{fileId:{project,id}}}
let item = null;

export const hasClipboard = () => !!item;
const mediaInfo = (ent) => (ent ? { blob: ent.blob, mime: ent.mime, kind: ent.kind, name: ent.name, noise: ent.noise, dur: ent.dur } : null);

function captureRange(a, b, keys) {
  const it = extractRange(S.project, a, b, keys);
  if (!it) return null;
  it.mediaMap = {}; it.remapMap = {};
  for (const f of rangeFiles(it)) it.mediaMap[f] = mediaInfo(media.get(f));
  return it;
}

/** Copy the clip fragments inside [a, b] (selected track, or every track when keys is null). */
export function copyRange(a, b, keys) {
  const it = captureRange(a, b, keys);
  if (!it) { toast('這一段沒有片段可複製'); return false; }
  item = it;
  toast('已複製此段');
  return true;
}

/** Cut = copy + remove, one undo step. */
export function cutRange(a, b, keys) {
  const it = captureRange(a, b, keys);
  if (!it) { toast('這一段沒有片段可剪下'); return false; }
  item = it;
  edit((p) => { removeRange(p, a, b, keys); });
  toast('已剪下此段');
  return true;
}

function capture(trackKey, clipId) {
  const it = makeClipboardItem(S.project, trackKey, clipId);
  if (!it) return null;
  const ent = media.get(it.clip.file);
  it.media = mediaInfo(ent);
  it.remap = null;
  return it;
}

export function copyClip(trackKey, clipId) {
  const it = capture(trackKey, clipId);
  if (!it) return false;
  item = it;
  toast('已複製片段');
  return true;
}

export function cutSelected(trackKey, clipId) {
  const it = capture(trackKey, clipId);
  if (!it) return false;
  item = it;
  edit((p) => { cutClip(p, trackKey, clipId); });
  toast('已剪下片段');
  return true;
}

export function duplicateAfter(trackKey, clipId) {
  if (!S.project.tracks.find((t) => t.key === trackKey)?.clips.some((c) => c.id === clipId)) return false;
  edit((p) => {
    const r = duplicateClip(p, trackKey, clipId);
    if (r) S.sel = { track: r.track.key, clip: r.clip.id };
  });
  toast('已複製到後面');
  return true;
}

/** Media id to reference in the current project (re-registers the blob when the original is not here). */
async function resolveFile(it) {
  if (media.has(it.clip.file)) return null; // same project: share the record
  if (it.remap && it.remap.project === S.project.id && media.has(it.remap.id)) return it.remap.id;
  if (!it.media) return undefined;
  const m = it.media;
  const e = await addMedia(S.project.id, m.blob, { kind: m.kind || 'import', name: m.name || '', durHint: m.dur || 0, noise: m.noise });
  it.remap = { project: S.project.id, id: e.id };
  return e.id;
}

/**
 * Paste the clipboard clip. `trackKey` null + newVoice true creates a new voice. `at` is a song time.
 * @returns {Promise<boolean>}
 */
export async function pasteClipboard({ trackKey = null, newVoice = false, at = S.playhead } = {}) {
  if (!item) { toast('剪貼簿是空的：先複製或剪下一個片段'); return false; }
  if (!S.project) return false;
  if (item.multi) return pasteMulti({ trackKey, newVoice, at });
  if (!newVoice && !S.project.tracks.some((t) => t.key === trackKey)) newVoice = true;
  let fileId;
  try { fileId = await resolveFile(item); } catch { fileId = undefined; }
  if (fileId === undefined) { toast('找不到這個片段的聲音檔，無法貼上', 3500, 'err'); return false; }
  const kind = item.media && item.media.kind;
  edit((p) => {
    const r = pasteClip(p, item, {
      trackKey, newVoice, at, snap: S.snap, playhead: S.playhead, tol: 10 / S.view.pps,
      fileId, denoise: kind === 'take' ? 'medium' : 'off',
    });
    if (r) S.sel = { track: r.track.key, clip: r.clip.id };
  });
  toast(newVoice ? '已貼成新聲部' : '已貼上');
  return true;
}

/** Media ids for a range payload in this project (re-registers blobs that are not here). null = a file is gone. */
async function resolveFiles(it) {
  const map = {};
  for (const f of rangeFiles(it)) {
    if (media.has(f)) continue;
    const r = it.remapMap[f];
    if (r && r.project === S.project.id && media.has(r.id)) { map[f] = r.id; continue; }
    const m = it.mediaMap[f];
    if (!m) return null;
    const e = await addMedia(S.project.id, m.blob, { kind: m.kind || 'import', name: m.name || '', durHint: m.dur || 0, noise: m.noise });
    it.remapMap[f] = { project: S.project.id, id: e.id };
    map[f] = e.id;
  }
  return map;
}

async function pasteMulti({ trackKey, newVoice, at }) {
  let fileMap;
  try { fileMap = await resolveFiles(item); } catch { fileMap = null; }
  if (!fileMap) { toast('找不到片段的聲音檔，無法貼上', 3500, 'err'); return false; }
  const kinds = Object.values(item.mediaMap).map((m) => m && m.kind);
  let res = null;
  edit((p) => {
    res = pasteRange(p, item, { trackKey, newVoice, at, snap: S.snap, playhead: S.playhead, tol: 10 / S.view.pps, fileMap, denoise: kinds.includes('take') ? 'medium' : 'off' });
    if (res && res.placed.length) S.sel = { track: res.placed[0].track.key, clip: null };
  });
  if (res) toast('已貼上 ' + res.placed.length + ' 個片段');
  return !!res;
}
