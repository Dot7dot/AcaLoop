import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beatsPerBar, barDur, barStart, barIndexAt, barLines, gridLevel, gridTargets, nearestBar, barSpan, rangeLabel,
  partitionClip, sliceClip, outsideClip, extractRange, removeRange, splitAtTimes, hasBars,
} from '../js/core/bars.js';
import { newProject, normalize, addTrack } from '../js/core/schema.js';
import { mkClip, clipEnd, clipLen } from '../js/core/time.js';

const T120 = { bpm: 120, beats: 4, beatsPerBar: 4, anchor: 0 }; // bar = 2 s

test('bar math at 120 BPM 4/4', () => {
  assert.equal(beatsPerBar(T120), 4);
  assert.equal(barDur(T120), 2);
  assert.equal(barStart(T120, 0), 0);
  assert.equal(barStart(T120, 3), 6);
  assert.equal(barIndexAt(T120, 0), 0);
  assert.equal(barIndexAt(T120, 1.999), 0);
  assert.equal(barIndexAt(T120, 2), 1);
  assert.equal(barIndexAt(T120, -0.5), -1);
  assert.deepEqual(barSpan(T120, 1, 1), { a: 2, b: 4, n0: 1, n1: 1 });
  assert.deepEqual(barSpan(T120, 3, 1), { a: 2, b: 8, n0: 1, n1: 3 });
  assert.equal(rangeLabel(1, 1), '第 2 小節');
  assert.equal(rangeLabel(1, 3), '第 2–4 小節');
});

test('beatsPerBar falls back to the legacy beats field, then 4', () => {
  assert.equal(beatsPerBar({ bpm: 90, beats: 3 }), 3);
  assert.equal(beatsPerBar({ bpm: 90 }), 4);
  assert.equal(beatsPerBar({ bpm: 90, beatsPerBar: 6, beats: 3 }), 6);
  assert.equal(hasBars({ bpm: 0 }), false);
  assert.equal(hasBars(T120), true);
});

test('anchor shifts bar 1', () => {
  const t = { ...T120, anchor: 0.5 };
  assert.equal(barStart(t, 0), 0.5);
  assert.equal(barIndexAt(t, 2.49), 0);
  assert.equal(barIndexAt(t, 2.5), 1);
  assert.deepEqual(barLines(t, 0, 5).map((b) => b.t), [0.5, 2.5, 4.5]);
});

test('barLines lists bar starts with 1-based numbers', () => {
  const l = barLines(T120, 1, 7);
  assert.deepEqual(l.map((b) => [b.n, b.number, b.t]), [[1, 2, 2], [2, 3, 4], [3, 4, 6]]);
  assert.deepEqual(barLines({ bpm: 0 }, 0, 10), []);
  assert.equal(barLines(T120, 0, 1e6, 50).length, 50);
});

test('grid density adapts to zoom', () => {
  assert.deepEqual(
    (({ showBeats, labelEvery, snapUnit }) => ({ showBeats, labelEvery, snapUnit }))(gridLevel(T120, 8)),
    { showBeats: false, labelEvery: 4, snapUnit: 'bar' }); // beat 4 px, bar 16 px
  const mid = gridLevel(T120, 40); // beat 20 px, bar 80 px
  assert.equal(mid.showBeats, true); assert.equal(mid.labelEvery, 1); assert.equal(mid.snapUnit, 'bar');
  const hi = gridLevel(T120, 120); // beat 60 px
  assert.equal(hi.snapUnit, 'beat'); assert.equal(hi.labelEvery, 1);
  assert.equal(gridLevel(T120, 2).labelEvery, 16); // bar 4 px -> label every 16 bars
});

test('snap targets are bars when zoomed out and beats when zoomed in', () => {
  assert.deepEqual(gridTargets(T120, 0, 6, 20).map((g) => g.t), [0, 2, 4, 6]);
  assert.deepEqual(gridTargets(T120, 0, 2, 120).map((g) => g.t), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(gridTargets({ bpm: 0 }, 0, 5, 100), []);
});

test('nearestBar rounds to the closest bar start and never goes before bar 1', () => {
  assert.deepEqual(nearestBar(T120, 5.4), { n: 3, t: 6 });
  assert.deepEqual(nearestBar(T120, 4.9), { n: 2, t: 4 });
  assert.deepEqual(nearestBar(T120, -3), { n: 0, t: 0 });
});

test('partition, slice and outside keep trims, loops and total length', () => {
  const c = mkClip('f', 1, 3, 0, 3); // span 2, three loops, 0..6
  const { left, right } = partitionClip(c, 2.5);
  assert.equal(left.reduce((s, x) => s + clipLen(x), 0) + right.reduce((s, x) => s + clipLen(x), 0), 6);
  const inside = sliceClip(c, 1, 5);
  assert.equal(inside.reduce((s, x) => s + clipLen(x), 0), 4);
  assert.ok(inside.every((x) => x.at >= 1 - 1e-6 && clipEnd(x) <= 5 + 1e-6));
  assert.ok(inside.every((x) => x.file === 'f'));
  const outside = outsideClip(c, 1, 5);
  assert.equal(outside.reduce((s, x) => s + clipLen(x), 0), 2);
  // a clip entirely outside / inside
  assert.deepEqual(sliceClip(mkClip('f', 0, 1, 10), 1, 5), []);
  assert.equal(sliceClip(mkClip('f', 0, 1, 2), 1, 5).length, 1);
  assert.deepEqual(outsideClip(mkClip('f', 0, 1, 2), 1, 5), []);
});

test('slicing starts mid-source: the piece keeps the right source offset', () => {
  const c = mkClip('f', 2, 10, 0); // 8 s long at 0
  const [p] = sliceClip(c, 2, 4);
  assert.equal(p.at, 2); assert.equal(p.in, 4); assert.equal(p.out, 6);
});

function proj() {
  const p = normalize(newProject({ title: 't' }));
  p.tempo.bpm = 120;
  const a = addTrack(p), b = addTrack(p);
  a.clips.push(mkClip('fa', 0, 6, 0));
  b.clips.push(mkClip('fb', 0, 2, 1), mkClip('fb', 0, 2, 7));
  return { p, a, b };
}

test('extractRange: fragments with relative offsets, per track, empty tracks omitted', () => {
  const { p, a, b } = proj();
  const r = extractRange(p, 2, 4);
  assert.equal(r.multi, true); assert.equal(r.len, 2);
  assert.deepEqual(r.tracks.map((t) => t.key), [a.key, b.key]);
  assert.deepEqual(r.tracks[0].clips.map((c) => [c.at, c.in, c.out]), [[0, 2, 4]]);
  assert.deepEqual(r.tracks[1].clips.map((c) => [c.at, c.in, c.out]), [[0, 1, 2]]); // fb clip 1..3, inside part 2..3
  assert.equal(p.tracks[0].clips.length, 1, 'source untouched');
  const only = extractRange(p, 2, 4, [b.key]);
  assert.equal(only.tracks.length, 1);
  assert.equal(extractRange(p, 20, 22), null);
});

test('removeRange cuts a hole and keeps the outside parts; ids stay unique', () => {
  const { p, a, b } = proj();
  const n = removeRange(p, 2, 4);
  assert.equal(n, 2);
  assert.deepEqual(a.clips.map((c) => [c.at, clipEnd(c)]), [[0, 2], [4, 6]]);
  assert.deepEqual(b.clips.map((c) => [c.at, clipEnd(c)]).sort((x, y) => x[0] - y[0]), [[1, 2], [7, 9]]);
  const ids = p.tracks.flatMap((t) => t.clips.map((c) => c.id));
  assert.equal(new Set(ids).size, ids.length);
  // only the selected track
  const q = proj();
  assert.equal(removeRange(q.p, 2, 4, [q.a.key]), 1);
  assert.equal(q.b.clips.length, 2);
});

test('splitAtTimes splits clips crossing the boundaries, on selected or all tracks', () => {
  const { p, a, b } = proj();
  const n = splitAtTimes(p, [2, 4]);
  assert.equal(n, 3); // a at 2 and 4, b's first clip (1..3) at 2
  assert.deepEqual(a.clips.map((c) => [c.at, clipEnd(c)]), [[0, 2], [2, 4], [4, 6]]);
  assert.equal(b.clips.length, 3);
  const q = proj();
  assert.equal(splitAtTimes(q.p, [2], [q.b.key]), 1);
  assert.equal(q.a.clips.length, 1);
  assert.equal(splitAtTimes(q.p, [100]), 0);
});

test('schema: new projects store beatsPerBar 4; old projects migrate from beats', () => {
  assert.equal(newProject({}).tempo.beatsPerBar, 4);
  const old = normalize({ ...newProject({}), tempo: { bpm: 90, beats: 3, anchor: 0 } });
  assert.equal(old.tempo.beatsPerBar, 3); assert.equal(old.tempo.beats, 3);
  const bare = normalize({ ...newProject({}), tempo: { bpm: 100 } });
  assert.equal(bare.tempo.beatsPerBar, 4);
});

test('seekLimit leaves room past the song end and the last clip', async () => {
  const { seekLimit } = await import('../js/core/bars.js');
  const mk = (bpm) => ({ timing: { r0: 0, end_card: 1.9, music_end: null }, tempo: { bpm }, tracks: [{ mute: false, clips: [{ at: 1, in: 0, out: 4, loops: 1 }] }, { mute: true, clips: [{ at: 20, in: 0, out: 2, loops: 1 }] }] });
  assert.equal(seekLimit(mk(0)), 22 + 30); // muted clip still counts
  assert.equal(seekLimit(mk(120)), 22 + 32); // 16 bars of 2 s
});
