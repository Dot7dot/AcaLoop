// Application state, undo history, persistence.
import { db } from './db.js';
import { createHistory } from './core/history.js';
import { newProject as mkProject, normalize, mediaFiles } from './core/schema.js';
import { media, loadMedia, clearMedia, dropUnused } from './media.js';

export const S = {
  project: null,
  sel: { track: null, clip: null },
  solo: new Set(),
  loop: false,
  loopRange: null,  // explicit [a, b] loop (from a bar range); null = clip / whole song
  range: null,      // selected bar range {n0, n1, a, b} (view state, not saved, not undoable)
  snap: true,
  metro: false,
  latency: 0,
  playhead: 0,
  playing: false,
  rec: null,        // {phase:'count'|'rec'|'upload', track, at, kind, digit}
  exporting: null,  // {progress, msg, draft, kind?: 'wav'}
  view: { pps: 60, t0: -0.5 },
  dirtyAudio: false,
  drag: false,
  armed: null,      // track key armed for deletion
  abOrig: false,    // A/B: preview the original audio instead of the denoised one (never affects export)
};

const history = createHistory(100);
const listeners = new Set();
let saveTimer = 0;
let dragging = false;

export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(type = 'project') { for (const fn of listeners) fn(type); }

export const track = (key) => (S.project ? S.project.tracks.find((t) => t.key === key) : null);
export const selTrack = () => track(S.sel.track);
export function selClip() {
  const t = selTrack();
  return t ? t.clips.find((c) => c.id === S.sel.clip) || null : null;
}
export function findClip(id) {
  for (const t of S.project.tracks) { const c = t.clips.find((x) => x.id === id); if (c) return { t, c }; }
  return null;
}

function snapshot() { return JSON.stringify(S.project); }

function fixSelection() {
  if (S.sel.track && !track(S.sel.track)) { S.sel.track = null; S.sel.clip = null; }
  if (S.sel.clip && !selClip()) S.sel.clip = null;
}

function after(save = true) {
  S.project.updated = Date.now();
  S.dirtyAudio = true;
  fixSelection();
  emit('project');
  if (save) scheduleSave();
}

export function edit(fn) {
  history.push(snapshot());
  fn(S.project);
  after();
}

export function beginDrag() { if (!dragging) { history.push(snapshot()); dragging = true; S.drag = true; } }
export function touch() { after(false); }
export function endDrag() { dragging = false; S.drag = false; S.dirtyAudio = true; scheduleSave(); }

export const canUndo = () => history.canUndo();
export const canRedo = () => history.canRedo();

async function restore(snap) {
  S.project = JSON.parse(snap);
  await loadMedia(S.project.id, mediaFiles(S.project));
  after();
}
export async function undo() { const s = history.undo(snapshot()); if (s) await restore(s); }
export async function redo() { const s = history.redo(snapshot()); if (s) await restore(s); }

export function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
export async function saveNow() {
  clearTimeout(saveTimer);
  if (!S.project) return;
  try { await db.putProject(JSON.parse(JSON.stringify(S.project))); } catch (e) { console.warn('save failed', e); }
}

/** Replace the project without an undo snapshot (e.g. after adding a render). */
export function mutateQuiet(fn) { fn(S.project); S.project.updated = Date.now(); emit('project'); scheduleSave(); }

export async function openProject(id) {
  await saveNow();
  const raw = await db.getProject(id);
  if (!raw) throw new Error('missing project');
  clearMedia();
  const p = normalize(raw);
  S.project = p;
  history.clear();
  S.sel = { track: null, clip: null };
  S.solo = new Set();
  S.range = null; S.loopRange = null;
  S.playhead = p.timing.r0 || 0;
  S.view = { pps: S.view.pps || 60, t0: -0.5 };
  S.playing = false;
  await loadMedia(p.id, mediaFiles(p));
  await dropUnused(p.id, mediaFiles(p));
  await db.setSetting('last', id);
  S.dirtyAudio = true;
  emit('open');
  emit('project');
}

export async function createProject(title) {
  const p = normalize(mkProject({ title: title || todayTitle() }));
  await db.putProject(p);
  await openProject(p.id);
  return p;
}

export function todayTitle() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export async function loadSettings() {
  S.latency = await db.getSetting('latency', 0);
  S.snap = await db.getSetting('snap', true);
  S.metro = await db.getSetting('metro', false);
}
export const saveSetting = (k, v) => db.setSetting(k, v);
export { media };
