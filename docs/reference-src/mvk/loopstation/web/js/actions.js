// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// actions.js — user commands shared by buttons and shortcuts: transport, cut/delete, undo/redo, mute, zoom, percent, ensure project.
// ... [lines 2-31 not recovered] ...
export function toggleLoop() { S.loop = !S.loop; emit('transport'); }

// loop region = selected clip, else everything from the first clip to music_end
export function loopRange() {
  const [, c] = clipById(S.sel.clip);
  if (c) return [+c.at, clipEnd(c)];
  if (!S.p) return [0, 1];
  const ats = S.p.tracks.flatMap((t) => (t.clips || []).map((k) => +k.at));
  return [ats.length ? Math.min(...ats) : r0(), musicEnd(S.p)];
// ... [lines 41-44 not recovered] ...
export function cut() {
  if (!S.p) return;
  const ref = audio.now();
  const [selTr, selC] = clipById(S.sel.clip);
  const jobs = selC ? [[selTr, selC]] : (track(S.sel.track)?.clips || []).map((c) => [track(S.sel.track), c]);
  let right = null;
  edit(() => {
    for (const [tr, c] of jobs) {
      const res = splitClip(c, ref);
// ... [lines 54-62 not recovered] ...
export function del() {
  const [tr, c] = clipById(S.sel.clip);
  if (!c) return;
  edit(() => { tr.clips = tr.clips.filter((k) => k !== c); });
  select(tr.key, null);
  redraw();
}
export function undo() { sUndo(); redraw(); }
export function redo() { sRedo(); redraw(); }
export function toggleMute(key = S.sel.track) {
  const tr = track(key);
  if (!tr) return;
  edit(() => { tr.mute = !tr.mute; });
  redraw();
}
export function toggleSolo(key) {
  if (S.solo.has(key)) S.solo.delete(key); else S.solo.add(key);
  emit('change');
// ... [lines 81-89 not recovered] ...
// Rule 8: volume changes are sent as percent; the server multiplies onto vol[] and keeps vol_history.
// ... [lines 91-93 not recovered] ...
    replace(await api.percent(S.name, key, pct));
// ... [lines 95-102 not recovered] ...
export async function openProject(name) {
  audio.pause();
  await load(name);
  emit('transport');
}
export async function newProject(title) {
  const v = await api.createProject(title);
// ... [lines 110-110 not recovered] ...
  await openProject(v._name);
  return v;
}
// Import / record into "no project yet": create one titled with today's date (numbers only, no UI text needed).
export async function ensureProject() {
  if (S.name) return S.name;
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
// ... [rest of file not recovered] ...
