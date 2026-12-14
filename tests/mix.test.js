import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, normalize, addTrack } from '../js/core/schema.js';
import { applyMixPreset, applyPresetToTrack, PRESETS, roomImpulse } from '../js/core/mix.js';

test('presets key on role, fixing the v1 role/key mismatch', () => {
  const p = normalize(newProject({}));
  const lead = addTrack(p);
  const b = addTrack(p);
  b.role = 'bass';
  applyMixPreset(p, 'bass_heavy');
  assert.equal(p.mix.preset, 'bass_heavy');
  assert.equal(b.hp, 40);
  assert.equal(b.eq[0].type, 'lowshelf');
  assert.equal(lead.hp, 100);
  b.role = '';
  applyPresetToTrack(p, b);
  assert.equal(b.hp, 100);
  assert.equal(b.eq, undefined);
  applyMixPreset(p, 'lead_forward');
  assert.equal(lead.hp, 90);
  assert.equal(lead.eq[0].g, 2);
  applyMixPreset(p, 'hall');
  assert.equal(p.mix.lufs, -15);
  assert.equal(lead.eq, undefined);
  applyMixPreset(p, 'dry_close');
  assert.equal(p.mix.room, null);
  assert.equal(p.mix.denoise, -25);
  assert.equal(Object.keys(PRESETS).length, 5);
});

test('room impulse', () => {
  assert.equal(roomImpulse(null, 48000), null);
  const ir = roomImpulse(PRESETS.hall.mix.room, 48000);
  assert.ok(ir.length > 48000 * 0.3);
  assert.ok(ir[0] > 0.5);
  assert.ok(ir[Math.floor(0.12 * 48000)] > 0.2);
});
