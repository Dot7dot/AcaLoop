import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAME_VERSION, FRAME_FPS, CHUNK, MAX_SIDE, frameCount, frameIndex, slotsFor, fitSize, chunkOf, chunkKey, metaKey, keyPrefix,
  makeMeta, isValidMeta, estimateBytes, bitmapCost, Lru,
} from '../js/core/framecache.js';

test('frame count and index math', () => {
  assert.equal(frameCount(0), 0);
  assert.equal(frameCount(3), 45);
  assert.equal(frameCount(3.01), 46);
  assert.equal(frameCount(0.01), 1);
  assert.equal(frameIndex(0, 15, 45), 0);
  assert.equal(frameIndex(1, 15, 45), 15);
  assert.equal(frameIndex(1.066, 15, 45), 15);
  assert.equal(frameIndex(1.0667, 15, 45), 16);
  assert.equal(frameIndex(99, 15, 45), 44);
  assert.equal(frameIndex(-1, 15, 45), 0);
  assert.equal(frameIndex(1, 15, 0), 0);
});

test('slotsFor fills the slots a decoded frame covers, including gaps', () => {
  assert.deepEqual(slotsFor(0, 0, 15, 45), [0]);
  assert.deepEqual(slotsFor(0.02, 0, 15, 45), [0]);
  assert.deepEqual(slotsFor(0.03, 1, 15, 45), []);
  assert.deepEqual(slotsFor(0.2, 1, 15, 45), [1, 2, 3]);
  assert.deepEqual(slotsFor(99, 43, 15, 45), [43, 44]);
});

test('fitSize bounds the long side, keeps aspect, stays even, never upscales', () => {
  assert.deepEqual(fitSize(1080, 1920), { w: 406, h: 720 });
  assert.deepEqual(fitSize(1920, 1080), { w: 720, h: 406 });
  assert.deepEqual(fitSize(360, 640), { w: 360, h: 640 });
  assert.deepEqual(fitSize(0, 10), { w: 0, h: 0 });
  const r = fitSize(1081, 1919, 640);
  assert.ok(Math.max(r.w, r.h) <= 640 && r.w % 2 === 0 && r.h % 2 === 0);
  assert.equal(MAX_SIDE, 720);
});

test('keys and versioning', () => {
  assert.equal(chunkOf(0), 0);
  assert.equal(chunkOf(CHUNK - 1), 0);
  assert.equal(chunkOf(CHUNK), 1);
  assert.equal(chunkKey('m_a', 1, 3), 'm_a|v1|3');
  assert.equal(metaKey('m_a'), 'm_a|meta');
  assert.ok(chunkKey('m_a', 2, 0).startsWith(keyPrefix('m_a')));
  assert.ok(!chunkKey('m_ab', 1, 0).startsWith(keyPrefix('m_a')));
  const meta = makeMeta('m_a', { n: 45, w: 406, h: 720, dur: 3, bytes: 1000 });
  assert.equal(meta.v, FRAME_VERSION);
  assert.equal(meta.chunks, 2);
  assert.ok(isValidMeta(meta, 'm_a', 3));
  assert.ok(isValidMeta(meta, 'm_a', 3.1));
  assert.ok(!isValidMeta(meta, 'm_b', 3));
  assert.ok(!isValidMeta(meta, 'm_a', 9)); // media changed
  assert.ok(!isValidMeta({ ...meta, v: FRAME_VERSION + 1 }, 'm_a', 3)); // outdated format
  assert.ok(!isValidMeta({ ...meta, fps: FRAME_FPS + 1 }, 'm_a', 3));
  assert.ok(!isValidMeta(null, 'm_a', 3));
});

test('size estimates', () => {
  assert.equal(bitmapCost(100, 50), 20000);
  const per = estimateBytes(45, 406, 720);
  assert.ok(per > 500e3 && per < 3e6);
});

test('Lru evicts the least recently used by cost and reports evictions', () => {
  const ev = [];
  const l = new Lru(10, (k, v) => ev.push(k + ':' + v));
  l.set('a', 1, 4); l.set('b', 2, 4);
  assert.equal(l.get('a'), 1); // a is now newest
  l.set('c', 3, 4); // cost 12 > 10: evict b
  assert.deepEqual(ev, ['b:2']);
  assert.ok(l.has('a') && l.has('c') && !l.has('b'));
  assert.equal(l.cost, 8);
  assert.equal(l.peek('a'), 1);
  l.set('d', 4, 100); // bigger than the budget: keeps only the newest
  assert.equal(l.size, 1);
  assert.ok(l.has('d'));
  l.set('d', 5, 1); // replace evicts the old value
  assert.equal(ev[ev.length - 1], 'd:4');
  assert.equal(l.cost, 1);
  l.set('x1', 0, 1); l.set('x2', 0, 1);
  l.deleteWhere((k) => k.startsWith('x'));
  assert.equal(l.size, 1);
  l.setMax(0); l.set('y', 1, 1);
  assert.equal(l.size, 1);
  l.clear();
  assert.equal(l.size, 0);
  assert.equal(l.cost, 0);
});

import { whenReadyTimeoutMs, GenMap } from '../js/core/framecache.js';
import { createStallWatchdog } from '../js/core/time.js';

test('whenReady timeout scales with duration and has a floor', () => {
  assert.equal(whenReadyTimeoutMs([]), 60000);
  assert.equal(whenReadyTimeoutMs([5]), 60000);
  assert.equal(whenReadyTimeoutMs([10, 10, 10]), 120000);
  assert.ok(whenReadyTimeoutMs([60, 60]) > whenReadyTimeoutMs([10]));
  assert.equal(whenReadyTimeoutMs([-3, NaN]), 60000);
});

test('generation tokens invalidate older captures', () => {
  const g = new GenMap();
  const a = g.next('m1');
  assert.ok(g.valid('m1', a));
  const b = g.next('m1');
  assert.ok(!g.valid('m1', a));
  assert.ok(g.valid('m1', b));
  g.invalidate('m1');
  assert.ok(!g.valid('m1', b));
  assert.ok(!g.valid('other', 1));
  const c = g.next('m2');
  g.invalidate('m1');
  assert.ok(g.valid('m2', c));
});

test('stall watchdog fires only after the clock stops for the limit', () => {
  const w = createStallWatchdog(3000);
  assert.equal(w.feed(0, 0), false);
  assert.equal(w.feed(0.5, 500), false);
  assert.equal(w.feed(0.5, 2000), false);
  assert.equal(w.feed(0.5, 3500), true);
  assert.equal(w.feed(0.9, 3600), false); // advanced again
  assert.equal(w.feed(0.9, 6500), false);
  assert.equal(w.feed(0.9, 6600), true);
  w.reset();
  assert.equal(w.feed(0.9, 9999), false);
});
