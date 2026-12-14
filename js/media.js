// Media registry: blobs from IndexedDB, decoded audio, waveform peaks, per-file analysis.
import { db } from './db.js';
import { getCtx } from './audio.js';
import { computePeaks, voicedNormGain, envP95 } from './core/analysis.js';
import { newId } from './core/time.js';
import { extForMime } from './core/mime.js';
import { isProfile, packProfile } from './core/denoise.js';
import { frames } from './framecache.js';

export const media = new Map(); // file id -> entry

function withTimeout(p, ms, v) {
  return Promise.race([p, new Promise((r) => setTimeout(() => r(v), ms))]);
}

/** Read video/audio metadata through an element. Fixes MediaRecorder webm files that report Infinity. */
async function probe(url, isVideoMime) {
  const el = document.createElement(isVideoMime ? 'video' : 'audio');
  el.muted = true; el.preload = 'metadata'; el.playsInline = true;
  el.src = url;
  const ok = await withTimeout(new Promise((res) => {
    el.onloadedmetadata = () => res(true);
    el.onerror = () => res(false);
  }), 8000, false);
  const info = { dur: 0, w: 0, h: 0, ok };
  if (!ok) return info;
  if (!Number.isFinite(el.duration)) {
    el.currentTime = 1e7;
    await withTimeout(new Promise((r) => { el.ontimeupdate = r; el.onseeked = r; }), 3000);
  }
  info.dur = Number.isFinite(el.duration) ? el.duration : 0;
  info.w = el.videoWidth || 0;
  info.h = el.videoHeight || 0;
  el.removeAttribute('src'); el.load();
  return info;
}

async function decode(blob) {
  const ctx = getCtx();
  const ab = await blob.arrayBuffer();
  try {
    return await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej));
  } catch { return null; }
}

function analyse(entry) {
  const b = entry.buffer;
  if (!b) return;
  const ch = b.getChannelData(0);
  entry.peaks = computePeaks(ch, b.sampleRate, 100);
  entry.norm = voicedNormGain(ch, b.sampleRate);
  entry.p95 = envP95(ch, b.sampleRate);
}

async function build(rec) {
  const url = URL.createObjectURL(rec.blob);
  const isVideo = (rec.blob.type || rec.mime || '').startsWith('video') || rec.kind === 'av';
  const buffer = await decode(rec.blob);
  const info = await probe(url, isVideo);
  const hasVideo = info.w > 0 && info.h > 0;
  let dur = info.dur;
  if (buffer && (!dur || (!hasVideo && dur))) dur = dur || buffer.duration;
  if (buffer && hasVideo && !Number.isFinite(info.dur)) dur = buffer.duration;
  if (!dur && buffer) dur = buffer.duration;
  if (!dur && rec.dur) dur = rec.dur;
  const entry = {
    id: rec.id, blob: rec.blob, url, mime: rec.mime || rec.blob.type, dur, w: info.w, h: info.h,
    hasVideo, hasAudio: !!buffer, buffer, peaks: null, norm: 1, p95: 0.1, name: rec.name || '',
    kind: rec.kind || 'import', noise: isProfile(rec.noise) ? rec.noise : null,
  };
  analyse(entry);
  return entry;
}

/** Store a new blob (recording or import) and register it. */
export async function addMedia(projectId, blob, { kind = 'import', name = '', durHint = 0, noise = null } = {}) {
  const id = newId('m_') + Date.now().toString(36);
  const rec = { id, project: projectId, kind, blob, mime: blob.type, dur: durHint, name, created: Date.now() };
  if (isProfile(noise)) rec.noise = packProfile(noise); // ambient noise profile captured during the count-in
  const entry = await build(rec);
  if (!entry.hasAudio && !entry.hasVideo) {
    URL.revokeObjectURL(entry.url);
    throw new Error('unsupported');
  }
  rec.dur = entry.dur; rec.w = entry.w; rec.h = entry.h;
  await db.putMedia(rec);
  media.set(id, entry);
  frames.request(entry); // decode the take into the frame cache in the background (video only)
  return entry;
}

export async function loadMedia(projectId, files) {
  for (const f of files) {
    if (media.has(f)) continue;
    const rec = await db.getMedia(f);
    if (!rec) continue;
    try {
      const entry = await build(rec);
      media.set(f, entry);
      frames.request(entry); // existing projects: reuse the stored cache or build it lazily
    } catch { /* skip broken */ }
  }
  frames.retryFailed(); // a project (re)opened: give failed frame caches another chance
}

export function clearMedia() {
  frames.dropAll();
  for (const e of media.values()) URL.revokeObjectURL(e.url);
  media.clear();
}

export async function dropUnused(projectId, usedFiles) {
  const ids = await db.mediaIds(projectId);
  for (const id of ids) {
    if (usedFiles.has(id)) continue;
    const rec = await db.getMedia(id);
    if (rec && rec.kind !== 'render') { frames.drop(id); await db.deleteMedia(id); const e = media.get(id); if (e) { URL.revokeObjectURL(e.url); media.delete(id); } }
  }
}

export function fileNameFor(entry, base) {
  return `${base}.${extForMime(entry.mime)}`;
}
