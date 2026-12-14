import test from 'node:test';
import assert from 'node:assert/strict';
import { clipOwn, clipEnd, clipLen, activeClip, frameSource, splitClip, trackEnter, musicEnd, shiftTrack,
  applyPercent, undoPercent, volMult, trackGainDb, fmtPct, pctBetween, beatGrid, loopRange, fmtTime, mkClip } from '../js/core/time.js';

const clip = (o = {}) => ({ id: 'c1', file: 'f', in: 1, out: 3, at: 10, loops: 1, ...o });

test('clip math', () => {
  const c = clip({ loops: 3 });
  assert.equal(clipLen(c), 6);
  assert.equal(clipEnd(c), 16);
  assert.equal(clipOwn(c, 9.9), null);
  assert.equal(clipOwn(c, 10), 1);
  assert.equal(clipOwn(c, 11.5), 2.5);
  assert.equal(clipOwn(c, 12), 1); // loop wrap
  assert.equal(clipOwn(c, 16), null);
  assert.equal(clipOwn(clip({ out: 1 }), 10), null);
});

test('active clip: later wins on overlap', () => {
  const tr = { clips: [clip({ id: 'a', at: 0, out: 5 }), clip({ id: 'b', at: 2 })] };
  assert.equal(activeClip(tr, 3).clip.id, 'b');
  assert.equal(activeClip(tr, 1).clip.id, 'a');
  assert.equal(activeClip(tr, 50), null);
});

test('frameSource holds last / first frame', () => {
  const tr = { clips: [clip({ id: 'a', at: 5, in: 0, out: 2 }), clip({ id: 'b', at: 20, in: 0, out: 2 })] };
  assert.deepEqual(frameSource(tr, 1), { clip: tr.clips[0], own: 0, hold: true });
  const mid = frameSource(tr, 10, 30);
  assert.equal(mid.clip.id, 'a');
  assert.ok(Math.abs(mid.own - (2 - 1 / 30)) < 1e-9);
  assert.equal(frameSource(tr, 6).hold, false);
  assert.equal(frameSource({ clips: [] }, 1), null);
});

test('splitClip basic and seam', () => {
  const c = clip({ at: 0, in: 0, out: 2, loops: 3 });
  assert.equal(splitClip(c, 0), null);
  assert.equal(splitClip(c, 6), null);
  const m = splitClip(c, 3);
  // left: 1 full loop + [0,1]; right: [1,2] + 1 loop
  assert.equal(m.left.length, 2);
  assert.equal(m.left[0].loops, 1);
  assert.equal(m.left[1].in, 0); assert.equal(m.left[1].out, 1); assert.equal(m.left[1].at, 2);
  assert.equal(m.right[0].in, 1); assert.equal(m.right[0].at, 3);
  assert.equal(m.right[1].loops, 1); assert.equal(m.right[1].at, 4);
  const total = [...m.left, ...m.right].reduce((a, x) => a + clipLen(x), 0);
  assert.ok(Math.abs(total - 6) < 1e-9);
  // exact loop seam: no zero-length clips
  const s = splitClip(c, 2);
  for (const x of [...s.left, ...s.right]) assert.ok(x.out - x.in > 0.01);
  assert.equal(s.left.length, 1);
  assert.equal(s.right[0].loops, 2);
});

test('enter, music end, shift', () => {
  const timing = { r0: 0, audio_lead: 0.12 };
  const tr = { clips: [clip({ at: 4 })], enter: null };
  assert.ok(Math.abs(trackEnter(tr, timing) - 4.12) < 1e-9);
  tr.enter = 3;
  assert.equal(trackEnter(tr, timing), 3);
  assert.equal(trackEnter({ clips: [] }, timing), 0);
  const p = { timing: { r0: 0, music_end: null }, tracks: [tr, { mute: true, clips: [clip({ at: 100 })] }] };
  assert.equal(musicEnd(p), 6);
  p.timing.music_end = 9;
  assert.equal(musicEnd(p), 9);
  shiftTrack(tr, 1);
  assert.equal(tr.clips[0].at, 5);
  assert.equal(tr.enter, 4);
  assert.equal(musicEnd({ timing: { r0: 2 }, tracks: [] }), 3);
});

test('Rule 8 volume percent', () => {
  const t = { vol: [], vol_history: [], gain_db: 0 };
  applyPercent(t, 50);
  applyPercent(t, -30);
  assert.deepEqual(t.vol, [1.5, 0.7]);
  assert.deepEqual(t.vol_history, ['+50%', '-30%']);
  assert.ok(Math.abs(volMult(t) - 1.05) < 1e-9);
  assert.ok(Math.abs(trackGainDb(t) - 20 * Math.log10(1.05)) < 1e-9);
  undoPercent(t);
  assert.deepEqual(t.vol, [1.5]);
  assert.equal(t.vol_history.length, 1);
  assert.equal(pctBetween(1.5, 1), -33);
  assert.equal(fmtPct(1.3), '+30%');
  assert.equal(fmtPct(0.8), '−20%');
});

test('beat grid', () => {
  const g = beatGrid({ bpm: 120, beats: 4, anchor: 0 }, 0.1, 2.1);
  assert.deepEqual(g.map((b) => b.t), [0.5, 1, 1.5, 2]);
  assert.deepEqual(g.map((b) => b.bar), [false, false, false, true]);
  assert.equal(beatGrid({ bpm: 0 }, 0, 10).length, 0);
  assert.equal(beatGrid({ bpm: 60, beats: 4, anchor: 0.25 }, 0, 1.3)[0].t, 0.25);
});

test('loop range and time format', () => {
  const p = { timing: { r0: 0, music_end: null }, tracks: [{ clips: [clip({ at: 2 })] }, { clips: [clip({ at: 1, out: 2 })] }] };
  assert.deepEqual(loopRange(p, null), [1, 4]);
  assert.deepEqual(loopRange(p, p.tracks[0].clips[0]), [2, 4]);
  assert.equal(fmtTime(65.257), '01:05.25');
  assert.equal(fmtTime(-3), '00:00.00');
  assert.equal(mkClip('a', 0, 1, 2.00001).at, 2);
});
