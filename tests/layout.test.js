import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, normalize, addTrack, removeTrack } from '../js/core/schema.js';
import { geometry, gridCells, computeFrame, cropBox, workToSource, setLead, applyLayout, easeIO, easeBack, fade, leadTrack } from '../js/core/layout.js';
import { mkClip } from '../js/core/time.js';

function proj(n, layout = 'grid_lead') {
  const p = normalize(newProject({ title: 'T', layout }));
  for (let i = 0; i < n; i++) {
    const t = addTrack(p);
    t.clips.push(mkClip('f' + i, 0, 4, i * 2));
    t.enter = i * 2 + 0.12;
  }
  return p;
}

test('grid geometry matches the v1 numbers', () => {
  const p = proj(0);
  const G = geometry(p);
  assert.equal(G.CW, 344);
  assert.equal(G.CH, 465);
  assert.deepEqual(G.cell(0, 0, 2, 2), [12, 12, 700, 942]);
  assert.deepEqual(G.cell(0, 2), [724, 12, 344, 465]);
  const g2 = geometry(proj(0, 'grid'));
  assert.equal(g2.CW, 522);
});

test('free cells: 7 for grid_lead, 8 for grid', () => {
  assert.equal(gridCells(proj(0).layout).length, 7);
  assert.equal(gridCells(proj(0, 'grid').layout).length, 8);
  assert.deepEqual(gridCells(proj(0).layout)[0], [1, 2]);
});

test('slot assignment: first track is lead, grid fills, 9th hidden', () => {
  const p = proj(9);
  assert.equal(p.tracks[0].slot, 'lead');
  assert.deepEqual(p.tracks[1].slot, [1, 2]);
  assert.deepEqual(p.tracks[7 - 0].slot, [3, 2]);
  assert.equal(p.tracks[8].slot, null);
  assert.equal(p.tracks[0].role, 'lead');
});

test('pop-in animation timeline', () => {
  const p = proj(3);
  // 2nd voice (v2) enters at 2.12 => lead shrink starts at 2.12-0.38
  let f = computeFrame(p, 0.5);
  assert.equal(f.e0, 0);
  assert.deepEqual(f.lead.rect, [0, 0, 1080, 1920]);
  assert.equal(f.voices.length, 0);
  assert.equal(f.tile.count, 1);
  f = computeFrame(p, 2.12);
  assert.equal(f.e0, 1);
  assert.deepEqual(f.lead.rect, [12, 12, 700, 942]);
  const v = f.voices.find((x) => x.track.key === 'v2');
  assert.equal(v.alpha, 1);
  assert.ok(Math.abs(v.rect[2] - 344) < 1e-6 || v.rect[2] > 340);
  assert.equal(f.tile.count, 2);
  f = computeFrame(p, 4.5);
  assert.equal(f.tile.count, 3);
  assert.equal(f.tile.total, 3);
  assert.equal(f.placeholders.length, 0);
  assert.ok(Math.abs(easeIO(0.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(easeBack(1) - 1) < 1e-12);
  assert.ok(easeBack(0.8) > 1); // overshoot
  assert.ok(Math.abs(fade(0.35, 0.2, 0.5, 1.3, 1.7) - 0.5) < 1e-9);
});

test('single voice: lead shrink anchored to music end', () => {
  const p = proj(1);
  assert.equal(computeFrame(p, 3).e0, 0);
  assert.equal(computeFrame(p, 4.0).e0, 1);
});

test('equal grid has no lead phase', () => {
  const p = proj(2, 'grid');
  const f = computeFrame(p, 0);
  assert.equal(f.ga, 1);
  assert.equal(f.lead, null);
  assert.equal(f.tile, null);
});

test('set lead swaps cells; layout switch keeps lead', () => {
  const p = proj(3);
  const cell = p.tracks[2].slot;
  assert.ok(setLead(p, 'v3'));
  assert.equal(leadTrack(p).key, 'v3');
  assert.deepEqual(p.tracks[0].slot, cell);
  assert.equal(p.tracks[2].role, 'lead');
  assert.equal(p.tracks[0].role, 'harmony');
  applyLayout(p, 'grid');
  assert.equal(p.tracks.every((t) => Array.isArray(t.slot)), true);
  applyLayout(p, 'grid_lead');
  assert.equal(leadTrack(p).key, 'v3');
});

test('removing the lead promotes another voice', () => {
  const p = proj(3);
  removeTrack(p, 'v1');
  assert.ok(leadTrack(p));
});

test('crop box stays inside the work frame', () => {
  for (const [w, h] of [[344, 465], [700, 942], [1080, 1920]]) {
    const b = cropBox(null, w, h);
    assert.ok(b[0] >= 0 && b[1] >= 0 && b[2] <= 720 && b[3] <= 1280);
    assert.ok(Math.abs((b[2] - b[0]) / (b[3] - b[1]) - w / h) < 1e-6);
  }
  const s = workToSource([0, 0, 720, 1280], 1280, 720);
  assert.ok(s[2] > 0 && s[0] >= 0 && s[0] + s[2] <= 1280 + 1e-6);
  assert.ok(Math.abs(s[2] / s[3] - 720 / 1280) < 1e-6);
});
