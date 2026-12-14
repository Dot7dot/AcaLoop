import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRange, planRangePaste, pasteRange, rangePasteStart, rangeFiles, cloneClip, makeClipboardItem, snapStart, duplicateStart, pasteClip, duplicateClip, cutClip, uniqueClipId } from '../js/core/clipboard.js';
import { newProject, normalize, addTrack } from '../js/core/schema.js';
import { mkClip, clipEnd, applyPercent } from '../js/core/time.js';

function project() {
  const p = normalize(newProject({ title: 't' }));
  const a = addTrack(p), b = addTrack(p);
  a.clips.push(mkClip('m_one', 0.5, 2.5, 3, 2)); // 4 s long incl. loops, ends at 7
  a.clips.push(mkClip('m_two', 0, 1, 10));
  applyPercent(a, 25);
  a.gain_db = 1.5; a.pan = -0.3; a.denoise = 'strong';
  return { p, a, b };
}

test('cloneClip is a deep copy with a new id and the requested start', () => {
  const { p, a } = project();
  const src = a.clips[0];
  const c = cloneClip(p, src, 20.123456);
  assert.notEqual(c.id, src.id);
  assert.equal(c.file, 'm_one');
  assert.equal(c.in, 0.5); assert.equal(c.out, 2.5); assert.equal(c.loops, 2);
  assert.equal(c.at, 20.1235);
  c.in = 9; c.loops = 9;
  assert.equal(src.in, 0.5); assert.equal(src.loops, 2);
});

test('uniqueClipId never collides, even with a bad random source', () => {
  const { p, a } = project();
  a.clips[0].id = 'c0000000';
  let n = 0;
  const rand = () => (n++ < 21 ? 0 : 0.5); // first id tried is c0000000 (taken), then c8888888
  const id = uniqueClipId(p, rand);
  assert.equal(id, 'c8888888');
});

test('clipboard item copies the clip and mix history but not the denoise setting', () => {
  const { p, a } = project();
  const it = makeClipboardItem(p, a.key, a.clips[0].id);
  assert.equal(it.clip.file, 'm_one');
  assert.deepEqual(it.track.vol, [1.25]);
  assert.equal(it.track.gain_db, 1.5);
  assert.equal(it.track.pan, -0.3);
  assert.ok(!('denoise' in it.track));
  a.vol.push(2); a.clips[0].out = 99;
  assert.deepEqual(it.track.vol, [1.25]);
  assert.equal(it.clip.out, 2.5);
  assert.equal(makeClipboardItem(p, a.key, 'nope'), null);
});

test('paste onto another track starts at the requested time and gets a new id', () => {
  const { p, a, b } = project();
  const it = makeClipboardItem(p, a.key, a.clips[0].id);
  const r = pasteClip(p, it, { trackKey: b.key, at: 12.3, snap: false });
  assert.equal(r.track.key, b.key);
  assert.equal(b.clips.length, 1);
  assert.equal(b.clips[0].at, 12.3);
  assert.notEqual(b.clips[0].id, a.clips[0].id);
  assert.equal(b.clips[0].loops, 2);
  assert.equal(b.denoise, 'off'); // track-level setting stays with the destination
  assert.deepEqual(b.vol, []);    // destination mix untouched
  const r2 = pasteClip(p, it, { trackKey: b.key, at: 12.3, snap: false });
  assert.notEqual(r2.clip.id, r.clip.id);
  assert.equal(b.clips.length, 2);
  assert.equal(a.clips.length, 2); // source untouched
});

test('paste as new voice creates a track carrying volume, gain and pan; denoise comes from the argument', () => {
  const { p, a } = project();
  const n0 = p.tracks.length;
  const it = makeClipboardItem(p, a.key, a.clips[1].id);
  const r = pasteClip(p, it, { newVoice: true, at: 4, snap: false, denoise: 'medium' });
  assert.equal(p.tracks.length, n0 + 1);
  assert.equal(r.track.clips.length, 1);
  assert.deepEqual(r.track.vol, [1.25]);
  assert.equal(r.track.pan, -0.3);
  assert.equal(r.track.denoise, 'medium');
  assert.notEqual(r.track.vol, a.vol);
});

test('paste into a missing track or with an empty clipboard returns null', () => {
  const { p } = project();
  assert.equal(pasteClip(p, null, { trackKey: 'v1', at: 0 }), null);
  const it = makeClipboardItem(p, 'v1', p.tracks[0].clips[0].id);
  assert.equal(pasteClip(p, it, { trackKey: 'zzz', at: 0 }), null);
});

test('pasted clips keep the later-on-top overlap rule: appended last', () => {
  const { p, a } = project();
  const it = makeClipboardItem(p, a.key, a.clips[1].id);
  const r = pasteClip(p, it, { trackKey: a.key, at: 10.2, snap: false });
  assert.equal(a.clips[a.clips.length - 1].id, r.clip.id);
});

test('duplicate goes right after the clip (loops included) and shares no state', () => {
  const { p, a } = project();
  const src = a.clips[0];
  assert.equal(duplicateStart(src), clipEnd(src));
  const r = duplicateClip(p, a.key, src.id);
  assert.equal(r.clip.at, 7);
  assert.equal(r.clip.loops, 2);
  assert.notEqual(r.clip.id, src.id);
  assert.equal(a.clips.length, 3);
  assert.equal(duplicateClip(p, a.key, 'nope'), null);
});

test('cut removes the clip from its track and returns it', () => {
  const { p, a } = project();
  const id = a.clips[0].id;
  const c = cutClip(p, a.key, id);
  assert.equal(c.id, id);
  assert.equal(a.clips.length, 1);
  assert.equal(cutClip(p, a.key, id), null);
});

test('snapStart snaps to the playhead, clip edges and beats within the tolerance only', () => {
  const { p } = project();
  p.tempo.bpm = 120; // beat = 0.5 s
  // start near the playhead
  assert.equal(snapStart(p, { at: 5.04, len: 1.1, playhead: 5, tol: 0.1 }), 5);
  // end edge near another clip's start (clip at 10): len 2 -> end 9.96 -> shift +0.04
  assert.equal(snapStart(p, { at: 7.96, len: 2, playhead: 0, tol: 0.05, snap: true }), 8);
  // start near a beat
  assert.equal(snapStart(p, { at: 13.47, len: 0.77, playhead: 0, tol: 0.05 }), 13.5);
  // out of tolerance: unchanged
  assert.equal(snapStart(p, { at: 13.3, len: 0.77, playhead: 0, tol: 0.05 }), 13.3);
  // snapping off
  assert.equal(snapStart(p, { at: 5.04, len: 1.1, playhead: 5, tol: 0.1, snap: false }), 5.04);
  // never before r0
  assert.equal(snapStart(p, { at: -2, len: 1, snap: false }), 0);
});

test('paste honours snapping against existing clips', () => {
  const { p, a, b } = project();
  const it = makeClipboardItem(p, a.key, a.clips[1].id); // 1 s long
  const r = pasteClip(p, it, { trackKey: b.key, at: 6.97, snap: true, playhead: 0, tol: 0.05 }); // snaps to the end of clip 1 (7)
  assert.equal(r.clip.at, 7);
});

/* ---------- bar-range (multi-clip) payloads ---------- */

function rangeProject() {
  const p = normalize(newProject({ title: 'r' }));
  p.tempo.bpm = 120; // bar = 2 s
  const a = addTrack(p), b = addTrack(p), c = addTrack(p);
  a.clips.push(mkClip('fa', 0, 6, 0));
  b.clips.push(mkClip('fb', 0, 6, 0, 1));
  applyPercent(b, 20); b.pan = 0.4;
  return { p, a, b, c };
}

test('rangePasteStart snaps to the nearest bar start when the project has a BPM', () => {
  const { p } = rangeProject();
  const item = extractRange(p, 2, 4);
  assert.equal(rangePasteStart(p, item, { at: 5.4 }), 6);
  assert.equal(rangePasteStart(p, item, { at: 4.9 }), 4);
  assert.equal(rangePasteStart(p, item, { at: 5.4, snap: false }), 5.4);
  p.tempo.bpm = 0;
  assert.equal(rangePasteStart(p, item, { at: 5.4, snap: false }), 5.4);
});

test('multi-track payload pastes onto the corresponding tracks at the bar start', () => {
  const { p, a, b, c } = rangeProject();
  const item = extractRange(p, 2, 4);
  assert.equal(rangeFiles(item).length, 2);
  const r = pasteRange(p, item, { at: 5.6 });
  assert.equal(r.start, 6); assert.equal(r.created, 0); assert.equal(r.placed.length, 2);
  assert.deepEqual(a.clips.map((x) => x.at), [0, 6]);
  assert.deepEqual(b.clips.map((x) => x.at), [0, 6]);
  assert.equal(c.clips.length, 0);
  const pa = a.clips[1];
  assert.equal(pa.file, 'fa'); assert.equal(pa.in, 2); assert.equal(pa.out, 4);
  assert.notEqual(pa.id, a.clips[0].id);
  assert.equal(b.vol.length, 1, 'existing track mix untouched');
});

test('payload tracks that do not exist pair by position, else become new voices with their mix', () => {
  const { p, b } = rangeProject();
  const item = extractRange(p, 0, 2);
  const q = normalize(newProject({ title: 'other' }));
  q.tempo.bpm = 120;
  const only = addTrack(q); // key v1 matches a's key, index 1 missing
  const res = pasteRange(q, item, { at: 4 });
  assert.equal(res.created, 1);
  assert.equal(only.clips.length, 1);
  assert.equal(q.tracks.length, 2);
  const nv = q.tracks[1];
  assert.equal(nv.vol.length, 1); assert.equal(nv.pan, 0.4);
  assert.equal(nv.clips[0].at, 4);
  void b;
});

test('single-track payload goes to the target track, or a new voice on request', () => {
  const { p, a, b, c } = rangeProject();
  const item = extractRange(p, 2, 4, [a.key]);
  assert.deepEqual(planRangePaste(p, item, { targetKey: c.key }), [c.key]);
  assert.deepEqual(planRangePaste(p, item, { newVoice: true }), [null]);
  assert.deepEqual(planRangePaste(p, item, {}), [a.key]);
  pasteRange(p, item, { at: 8, targetKey: c.key });
  assert.equal(c.clips.length, 1); assert.equal(c.clips[0].at, 8);
  assert.equal(b.clips.length, 1);
  const before = p.tracks.length;
  const r = pasteRange(p, item, { at: 10, newVoice: true });
  assert.equal(r.created, 1); assert.equal(p.tracks.length, before + 1);
});

test('fileMap re-points media when pasting into another project', () => {
  const { p } = rangeProject();
  const item = extractRange(p, 2, 4);
  const q = normalize(newProject({ title: 'o' }));
  q.tempo.bpm = 120;
  addTrack(q); addTrack(q);
  pasteRange(q, item, { at: 2, fileMap: { fa: 'm_new_a' } });
  assert.equal(q.tracks[0].clips[0].file, 'm_new_a');
  assert.equal(q.tracks[1].clips[0].file, 'fb');
});

test('empty or non-range payloads paste nothing', () => {
  const { p } = rangeProject();
  assert.equal(pasteRange(p, null, { at: 0 }), null);
  assert.equal(pasteRange(p, { clip: {} }, { at: 0 }), null);
});
