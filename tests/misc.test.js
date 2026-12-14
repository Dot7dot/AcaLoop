import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory } from '../js/core/history.js';
import { snapShift, snapTargets } from '../js/core/snap.js';
import { pickMime, isSafari, extForMime } from '../js/core/mime.js';
import { newProject, normalize, addTrack, mediaFiles } from '../js/core/schema.js';

test('history', () => {
  const h = createHistory(3);
  h.push('a'); h.push('b');
  assert.equal(h.undo('c'), 'b');
  assert.equal(h.undo('b'), 'a');
  assert.equal(h.undo('a'), null);
  assert.equal(h.redo('a'), 'b');
  assert.ok(h.canRedo());
  h.push('x');
  assert.ok(!h.canRedo());
  h.push('1'); h.push('2'); h.push('3');
  let n = 0; let cur = '4';
  while (h.canUndo()) { cur = h.undo(cur); n++; }
  assert.equal(n, 3);
});

test('snap picks the closest target within tolerance', () => {
  const sn = snapShift([1.0, 3.0], [1.05, 2.98, 9], 0.1);
  assert.ok(Math.abs(sn.d + 0.02) < 1e-9 && sn.at === 2.98);
  assert.equal(snapShift([1], [2], 0.1), null);
  const t = snapTargets({ playhead: 5, r0: 0, skipClipId: 'x', beats: [{ t: 1 }],
    tracks: [{ clips: [{ id: 'x', at: 100, in: 0, out: 1, loops: 1 }, { id: 'y', at: 2, in: 0, out: 1, loops: 2 }] }] });
  assert.deepEqual(t, [5, 0, 2, 4, 1]);
});

test('mime selection per browser', () => {
  const all = () => true;
  const onlyWebm = (m) => m.includes('webm');
  const safariUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  const chromeUa = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36';
  assert.ok(isSafari(safariUa));
  assert.ok(!isSafari(chromeUa));
  assert.match(pickMime('av', all, safariUa), /^video\/mp4/);
  assert.match(pickMime('av', all, chromeUa), /^video\/mp4/);
  assert.match(pickMime('av', (m) => m.startsWith('video/webm'), chromeUa), /^video\/webm/);
  assert.match(pickMime('a', all, safariUa), /^audio\/mp4/);
  assert.match(pickMime('a', onlyWebm, safariUa), /^audio\/webm/);
  assert.equal(pickMime('a', () => false), '');
  assert.equal(extForMime('video/mp4;codecs=x'), 'mp4');
  assert.equal(extForMime('audio/mp4'), 'm4a');
});

test('schema: defaults, migration from v1 style tracks, unique keys', () => {
  const p = normalize({ title: 'x', tracks: [{ key: 'bass', file: 'b.mp4', off: -2 }] }, () => 5);
  assert.equal(p.v, 2);
  assert.deepEqual(p.tracks[0].clips[0].file, 'b.mp4');
  assert.equal(p.tracks[0].clips[0].at, 2);
  assert.equal(p.tracks[0].clips[0].out, 5);
  assert.equal(p.tracks[0].slot, 'lead');
  const q = normalize(newProject({}));
  addTrack(q); addTrack(q);
  q.tracks.splice(0, 1);
  const t = addTrack(q);
  assert.equal(new Set(q.tracks.map((x) => x.key)).size, q.tracks.length);
  assert.ok(t.key);
  assert.equal(mediaFiles(p).size, 1);
  assert.equal(p.theme.bg.length, 3);
  assert.equal(JSON.parse(JSON.stringify(q)).v, 2);
});
