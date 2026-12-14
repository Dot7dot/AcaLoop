// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// ... [lines 1-75 not recovered] ...
function placeholder(rect, a, r, th) {
  const [x, y, w, h] = rect, cx = x + w / 2, cy = y + h / 2;
  ctx.globalAlpha = a;
  rr(x, y, w, h, r);
  ctx.fillStyle = rgba(th.placeholder || [27, 29, 36]);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(th.muted || [138, 144, 160], 0.25);   // video-theme tones: the preview mirrors the export, not the UI
  ctx.stroke();
  ctx.strokeStyle = rgba(th.muted || [138, 144, 160], 0.6);
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, 30, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 13, cy); ctx.lineTo(cx + 13, cy); ctx.moveTo(cx, cy - 13); ctx.lineTo(cx, cy + 13); ctx.stroke();
}
function noVideo(tr, rect) {                      // audio-only voice: tinted cell + microphone line drawing
  const [x, y, w, h] = rect, cx = x + w / 2, cy = y + h / 2, k = Math.min(w, h) / 300;
  ctx.fillStyle = rgba(tr.color || [128, 128, 128], 0.16);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = rgba(tr.color || [200, 200, 200], 0.75);
  ctx.lineWidth = 5 * k;
  ctx.lineCap = 'round';
  rr(cx - 22 * k, cy - 60 * k, 44 * k, 80 * k, 22 * k); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy - 5 * k, 40 * k, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy + 35 * k); ctx.lineTo(cx, cy + 60 * k); ctx.moveTo(cx - 22 * k, cy + 60 * k);
  ctx.lineTo(cx + 22 * k, cy + 60 * k); ctx.stroke();
}
function pill(tr, rect, a, maxw) {
  const fam = tok('font-num'), en = tr.en || tr.key.toUpperCase(), zh = tr.zh || '';
  let size = 24, we = 0, wz = 0, w = 0;
  for (;;) {                                       // shrink like render.pill (24 px → 16 px)
    ctx.font = `700 ${size}px ${fam}`;
    we = ctx.measureText(en).width;
    wz = zh ? ctx.measureText(zh).width : 0;
    w = 32 + we + (wz ? 9 + wz : 0);
    if (w <= maxw || size <= 16) break;
    size -= 1;
  }
  const h = Math.round(size * 1.75), x = rect[0] + 18, y = rect[1] + 18;
  ctx.globalAlpha = a;
  rr(x, y, w, h, h / 2);
  ctx.fillStyle = rgba(tr.color || [200, 200, 200], 238 / 255);
  ctx.fill();
  ctx.fillStyle = rgba(S.p?.theme?.bg || [20, 21, 26]);
  ctx.textBaseline = 'middle';
  ctx.fillText(en, x + 16, y + h / 2);
  if (zh) ctx.fillText(zh, x + 16 + we + 9, y + h / 2 + 1);
}
function tile(sc, p, R, th) {                     // title tile: project title + "n/N" + join dots
  const [x, y, w, h] = sc.tile, k = h / 460, cx = x + w / 2, fam = tok('font-num');
  ctx.globalAlpha = sc.ga;
  rr(x, y, w, h, R);
  ctx.fillStyle = rgba(th.tile_bg || [30, 32, 40]);
  ctx.fill();
  ctx.strokeStyle = rgba(th.accent || [242, 200, 121], 150 / 255);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = rgba(th.text || [232, 234, 240]);
  ctx.font = `700 ${Math.round(46 * k)}px ${fam}`;
  ctx.fillText(p.title || '', cx, y + 104 * k, w - 30);
  ctx.fillStyle = rgba(th.accent || [242, 200, 121]);
  ctx.font = `700 ${Math.round(80 * k)}px ${fam}`;
  ctx.fillText(`${sc.live}/${sc.total}`, cx, y + 300 * k);
  const n = sc.total, step = Math.min(32, (w - 40) / Math.max(1, n)), r = Math.min(9, step * 0.3);
  const vis = [...sc.panels.map((q) => q.key), ...sc.holes.map((q) => q.key)];
  const keys = [...new Set(vis)];
  keys.forEach((key, j) => {
    const t = p.tracks.find((q) => q.key === key);
    ctx.beginPath();
    ctx.arc(cx + (j - (n - 1) / 2) * step, y + 412 * k, r, 0, Math.PI * 2);
    ctx.fillStyle = j < sc.live ? rgba(t?.color || [200, 200, 200]) : rgba(th.muted || [138, 144, 160], 0.35);
    ctx.fill();
  });
  ctx.textAlign = 'start';
}

// ---------------------------------------------------------------- frame
export function draw(ref, playing) {
  if (!ctx) return;
  const W = cv.width, H = cv.height, p = S.p, th = p?.theme || {};
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  // empty project (nothing to mirror yet): a soft UI well instead of the dark video background
  const blank = !liveVid && !(p && p.tracks.length);
  ctx.fillStyle = blank ? tok('sunken') : th.bg ? rgba(th.bg) : tok('bg');
  ctx.fillRect(0, 0, W, H);
  const used = new Set();
  if (liveVid && liveVid.videoWidth) {
    const s = Math.max(W / liveVid.videoWidth, H / liveVid.videoHeight);
    const dw = liveVid.videoWidth * s, dh = liveVid.videoHeight * s;
    ctx.translate(W, 0); ctx.scale(-1, 1);
    ctx.drawImage(liveVid, (W - dw) / 2, (H - dh) / 2, dw, dh);
  } else if (p && p.tracks.length) {
    const sc = scene(p, ref), work = p.work_size || CONST.work_size;
    const R = +(p._layout?.radius ?? 30), byKey = Object.fromEntries(p.tracks.map((t) => [t.key, t]));
// ... [lines 172-174 not recovered] ...
      if (sc.tile) tile(sc, p, R, th);
      for (const q of sc.holes) placeholder(q.rect, sc.ga, R, th);
// ... [lines 177-186 not recovered] ...
      else if (!m || !m.ready || !m.proxy) placeholder(q.rect, q.alpha, 0, th);
// ... [lines 188-194 not recovered] ...
        } else { ctx.fillStyle = rgba(th.tile_bg || [30, 32, 40]); ctx.fillRect(...q.rect); }
// ... [rest of file not recovered] ...
