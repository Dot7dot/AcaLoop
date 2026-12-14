// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// timeline.js — time axis (zoom/scroll) + lane geometry, and drawing of ruler, beat grid, clips, waveforms, volume line, enter marks, playhead, guides.
// ... [lines 2-6 not recovered] ...
export const V = { pps: 60, t0: -0.5, w: 0, snapAt: null, drop: null, volDrag: null, volTip: null };
// ... [lines 8-11 not recovered] ...
export const xOf = (ref) => (ref - r0() - V.t0) * V.pps;  // ref seconds -> px (axis shows video t = ref - r0)
export const refOf = (x) => x / V.pps + V.t0 + r0();
// ... [lines 14-39 not recovered] ...
  V.t0 = ref - r0() - anchorX / V.pps;
// ... [lines 41-43 not recovered] ...
export function scrollBy(dt) { V.t0 += dt; dirty = true; }
// ... [lines 45-48 not recovered] ...
  V.t0 = -0.5;
// ... [lines 50-54 not recovered] ...
  if (x > V.w - m || x < 0) { V.t0 = ref - r0() - m / V.pps; dirty = true; }
// ... [lines 56-111 not recovered] ...
    bx.fillStyle = rgba(tr.color || [200, 200, 200]);
// ... [lines 113-126 not recovered] ...
  bx.fillStyle = rgba(col, 0.2);
// ... [lines 128-154 not recovered] ...
  bx.strokeStyle = S.sel.clip === c.id ? tok('accent') : rgba(col, 0.9);
// ... [lines 156-166 not recovered] ...
  bx.fillStyle = rgba(col, 0.7);
// ... [lines 168-178 not recovered] ...
  bx.strokeStyle = rgba(col);
// ... [lines 180-225 not recovered] ...
  rx.fillRect(0, 0, W, H);
  rx.fillStyle = tok('line');
  rx.fillRect(0, H - 1, W, 1);
  if (!S.p) return;
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * V.pps >= tokPx('s5') * 2.5) || 600;
  rx.font = `${tok('fs-xs')} ${tok('font-num')}`;
  rx.textBaseline = 'top';
  for (let t = Math.max(0, Math.ceil(V.t0 / step) * step); (t - V.t0) * V.pps < W; t += step) {
    const x = Math.round((t - V.t0) * V.pps);
    rx.fillStyle = tok('line-strong');
    rx.fillRect(x, H * 0.45, 1, H * 0.55);
    rx.fillStyle = tok('text-dim');
    rx.fillText(step < 1 ? t.toFixed(1) : String(Math.round(t)), x + 3, 3);
  }
  for (const b of beatGrid(S.p.tempo, refOf(0), refOf(W), 2000)) {
    rx.fillStyle = b.bar ? tok('text-dim') : tok('line-strong');
    rx.fillRect(Math.round(xOf(b.t)), b.bar ? H * 0.6 : H * 0.8, 1, H);
  }
  const x = Math.round(xOf(ref)), d = tokPx('s1') + 1;
// ... [rest of file not recovered] ...
