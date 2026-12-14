import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PRESET_ORDER, resolvePreset, effectiveMix, resolveTrackParams, applyMixPreset, roomImpulse } from '../js/core/mix.js';
import { newProject, normalize, addTrack } from '../js/core/schema.js';
import { createHistory } from '../js/core/history.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

test('every preset resolves to a complete explicit parameter set', () => {
  for (const id of PRESET_ORDER) {
    const r = resolvePreset(id);
    assert.equal(r.id, id);
    assert.ok(isNum(r.mix.lufs) && isNum(r.mix.tp) && isNum(r.mix.denoise), id);
    assert.ok('room' in r.mix, id + ' defines room explicitly');
    if (r.mix.room) {
      const rm = r.mix.room;
      assert.ok(isNum(rm.gainIn) && isNum(rm.gainOut) && isNum(rm.tail) && rm.taps.length > 0, id);
    } else assert.equal(r.mix.room, null);
    assert.ok(isNum(r.tracks['*'].hp));
  }
  assert.equal(resolvePreset('nope').id, 'acapella');
  assert.equal(resolvePreset(undefined).id, 'acapella');
});

test('resolvePreset returns independent copies', () => {
  const a = resolvePreset('hall');
  a.mix.room.taps.push([1, 1]); a.mix.lufs = 0;
  assert.equal(resolvePreset('hall').mix.room.taps.length, 4);
  assert.equal(resolvePreset('hall').mix.lufs, -15);
});

test('A -> B applies exactly B for all ordered pairs (no leakage)', () => {
  for (const a of PRESET_ORDER) for (const b of PRESET_ORDER) {
    const p = normalize(newProject({}));
    const t1 = addTrack(p); t1.role = 'lead';
    const t2 = addTrack(p); t2.role = 'bass';
    const t3 = addTrack(p);
    applyMixPreset(p, a);
    applyMixPreset(p, b);
    const fresh = normalize(newProject({}));
    for (const k of ['v1', 'v2', 'v3']) { const t = addTrack(fresh); t.role = { v1: 'lead', v2: 'bass', v3: '' }[k]; }
    applyMixPreset(fresh, b);
    assert.deepEqual(p.mix, fresh.mix, `${a}->${b} mix`);
    assert.deepEqual(p.mix.room, resolvePreset(b).mix.room, `${a}->${b} room`);
    assert.equal(p.mix.preset, b);
    assert.deepEqual(effectiveMix(p), resolvePreset(b).mix);
    for (let i = 0; i < 3; i++) {
      const t = p.tracks[i], f = fresh.tracks[i];
      assert.equal(t.hp, f.hp, `${a}->${b} hp`);
      assert.deepEqual(t.eq, f.eq, `${a}->${b} eq`);
      const r = resolveTrackParams(b, t.role, t.key);
      assert.equal(t.hp, r.hp);
      assert.deepEqual(t.eq || [], r.eq);
    }
  }
});

test('stale stored mix values never leak into effectiveMix', () => {
  const p = normalize(newProject({}));
  applyMixPreset(p, 'hall');
  p.mix.preset = 'acapella'; // stored room is still the hall one
  assert.deepEqual(effectiveMix(p).room, resolvePreset('acapella').mix.room);
  assert.equal(normalize(JSON.parse(JSON.stringify(p))).mix.room.tail, PRESETS.acapella.mix.room.tail);
});

test('hall has a clearly longer impulse than the other presets', () => {
  const len = (id) => roomImpulse(resolvePreset(id).mix.room, 48000).length;
  for (const id of ['acapella', 'lead_forward', 'bass_heavy']) assert.ok(len('hall') > 3 * len(id), id);
  assert.equal(roomImpulse(resolvePreset('dry_close').mix.room, 48000), null);
});

test('schema round trip keeps the preset', () => {
  for (const id of PRESET_ORDER) {
    const p = normalize(newProject({}));
    addTrack(p);
    applyMixPreset(p, id);
    const q = normalize(JSON.parse(JSON.stringify(p)));
    assert.equal(q.mix.preset, id);
    assert.deepEqual(q.mix, p.mix);
    assert.deepEqual(q.tracks[0].eq, p.tracks[0].eq);
  }
});

test('preset change is a single undo step restoring the previous preset', () => {
  const h = createHistory();
  const p = normalize(newProject({}));
  addTrack(p);
  const snap = () => JSON.stringify(p);
  h.push(snap()); applyMixPreset(p, 'hall');
  h.push(snap()); applyMixPreset(p, 'acapella');
  const hallSnap = h.undo(snap());
  assert.equal(JSON.parse(hallSnap).mix.preset, 'hall');
  assert.deepEqual(JSON.parse(hallSnap).mix.room, resolvePreset('hall').mix.room);
  const base = h.undo(hallSnap);
  assert.equal(JSON.parse(base).mix.preset, 'acapella');
  assert.equal(h.undo(base), null);
});
