// Snapping: find the smallest shift that aligns any dragged edge with any target.
export function snapShift(edges, targets, tol) {
  let best = null;
  for (const e of edges) {
    for (const t of targets) {
      const d = t - e;
      if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
    }
  }
  return best; // {d, at} or null
}

/** Build the list of snap targets: playhead, r0, other clip edges, beats. */
export function snapTargets({ playhead, r0, tracks, skipClipId, beats }) {
  const out = [playhead, r0];
  for (const tr of tracks) {
    for (const c of tr.clips || []) {
      if (c.id === skipClipId) continue;
      const s = Math.max(0, c.out - c.in) * Math.max(1, c.loops || 1);
      out.push(c.at, c.at + s);
    }
  }
  for (const b of beats || []) out.push(b.t);
  return out;
}
