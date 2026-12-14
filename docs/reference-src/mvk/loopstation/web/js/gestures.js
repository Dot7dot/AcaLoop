// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// gestures.js — pointer gestures on the timeline: select, move/re-track, trim, loop handle, volume line (Rule 8 %), enter mark, scrub, wheel.
import { S, begin, touch, end, select, emit } from './store.js';
import { CONST, r4, clipEnd, clipLen, clipSpan, trackEnter, netGain, beatGrid, pctBetween, fmtPct } from './time.js';
import { V, xOf, refOf, laneOf, trackH, clipRect, volY, multAtY, redraw, setZoom, scrollBy } from './timeline.js';
import * as audio from './audio.js';
import { sendPercent } from './actions.js';
import { $, tokPx } from './ui.js';

const EDGE = 6, SNAP = 8;            // px: trim zone, snap tolerance (UI spec)
const CURSOR = { trimL: 'ew-resize', trimR: 'ew-resize', loop: 'ew-resize', vol: 'ns-resize', enter: 'ew-resize', body: 'grab' };

function hit(x, y) {
  const lane = laneOf(y), tr = S.p?.tracks[lane];
  if (!tr) return { type: 'none', lane };
  const ex = xOf(trackEnter(tr, S.p.timing || {})), ey = lane * trackH() + tokPx('s1');
  if (Math.abs(x - ex) <= EDGE && Math.abs(y - ey) <= EDGE) return { type: 'enter', tr, lane };
  const clips = tr.clips || [];
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i], r = clipRect(lane, c);
    if (x < r.x - 1 || x > r.x + r.w + 1 || y < r.y || y > r.y + r.h) continue;
    const base = { tr, c, lane, r };
    if (x - r.x <= EDGE && r.w > EDGE * 2) return { type: 'trimL', ...base };
    if (r.x + r.w - x <= EDGE) return { type: 'trimR', ...base };
    const g = tokPx('s3') * 1.4;
    if (x > r.x + r.w - g && y > r.y + r.h - g && r.w > tokPx('s5') * 1.5) return { type: 'loop', ...base };
    if (Math.abs(y - volY(netGain(tr), r)) <= 3) return { type: 'vol', ...base };
    return { type: 'body', ...base };
  }
  return { type: 'lane', tr, lane };
}

// ---------------------------------------------------------------- snapping
function targets(exclude) {
  const t = [S.playhead, +(S.p.timing?.r0 || 0)];
  for (const tr of S.p.tracks) for (const c of tr.clips || []) if (c !== exclude) t.push(+c.at, clipEnd(c));
  for (const b of beatGrid(S.p.tempo, refOf(-200), refOf(V.w + 200), 3000)) t.push(b.t);
  return t;
}
// edges: candidate ref times of the dragged thing -> {d, t} shift to apply, or null
function snap(edges, cands, e) {
  V.snapAt = null;
  if (!S.snap || e.altKey) return 0;
  const tol = SNAP / V.pps;
  let best = null;
  for (const a of edges) for (const t of cands) {
// ... [lines 46-70 not recovered] ...
        S.sel.track = dest.key;
// ... [lines 72-105 not recovered] ...
  if (h.type === 'vol') {
// ... [lines 107-107 not recovered] ...
    V.volDrag = { track: tr.key, mult: base };
// ... [lines 109-111 not recovered] ...
      V.volDrag = up ? null : { track: tr.key, mult };
      V.volTip = up ? null : { x: p.x, y: p.y, text: fmtPct(mult / base) };
// ... [lines 114-119 not recovered] ...
    begin();
    return (ev) => {
      let en = e0 + dt(ev);
      en += snap([en], ec, ev);
      tr.enter = r4(en);
      redraw(); touch();
    };
  }
  return null;
}

function pos(e) {
  const r = $('#lanes-fg').getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function scrub(e, cv) {
  const r = cv.getBoundingClientRect();
  audio.seek(refOf(Math.max(0, e.clientX - r.left)));
  emit('transport');
}

export function init() {
  const fg = $('#lanes-fg'), ru = $('#ruler');
  fg.addEventListener('pointermove', (e) => {
    if (fg.hasPointerCapture(e.pointerId) || !S.p) return;
    const { x, y } = pos(e);
    fg.style.cursor = CURSOR[hit(x, y).type] || 'default';
  });
  fg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !S.p || S.rec) return;
    const { x, y } = pos(e), h = hit(x, y);
    if (h.type === 'none' || h.type === 'lane') {
      select(h.tr?.key ?? null, null);
      audio.seek(refOf(x));
      emit('transport');
      redraw();
      return;
    }
    select(h.tr.key, h.c ? h.c.id : null);
    redraw();
    const move = gesture(h, e, x, y);
    if (!move) return;
    fg.setPointerCapture(e.pointerId);
    if (h.type === 'body') fg.style.cursor = 'grabbing';
    const onMove = (ev) => move(ev, false);
    const onUp = (ev) => {
      fg.removeEventListener('pointermove', onMove);
      fg.removeEventListener('pointerup', onUp);
      fg.removeEventListener('pointercancel', onUp);
      move(ev, true);
      V.snapAt = null;
      if (h.type !== 'vol') end();
      fg.style.cursor = CURSOR[h.type] || 'default';
      redraw();
    };
    fg.addEventListener('pointermove', onMove);
    fg.addEventListener('pointerup', onUp);
    fg.addEventListener('pointercancel', onUp);
  });
  fg.addEventListener('dblclick', (e) => {             // double-click the volume line: back to 100 %
    if (!S.p) return;
    const { x, y } = pos(e), h = hit(x, y);
    if (h.type !== 'vol') return;
    const pct = pctBetween(netGain(h.tr), 1);
    if (pct) sendPercent(h.tr.key, pct);
  });
  ru.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !S.p) return;
    ru.setPointerCapture(e.pointerId);
    const was = audio.isPlaying();
    if (was) audio.pause();
    scrub(e, ru);
    const mv = (ev) => scrub(ev, ru);
    const up = () => {
      ru.removeEventListener('pointermove', mv);
      ru.removeEventListener('pointerup', up);
      if (was) audio.play(S.playhead);
      emit('transport');
    };
    ru.addEventListener('pointermove', mv);
    ru.addEventListener('pointerup', up);
  });
  const wheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const r = fg.getBoundingClientRect();
      setZoom(V.pps * Math.exp(-e.deltaY * 0.002), e.clientX - r.left);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      scrollBy(((e.shiftKey ? e.deltaY : 0) + e.deltaX) / V.pps);
    }
  };
  fg.addEventListener('wheel', wheel, { passive: false });
  ru.addEventListener('wheel', wheel, { passive: false });
}

// ... [rest of file not recovered] ...
