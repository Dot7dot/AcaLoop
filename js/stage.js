// Canvas compositor used by BOTH the live preview and the export (single layout formula).
import { computeFrame, cropBox, workToSource, fade, expandText, hexToRgb } from './core/layout.js';
import { frameSource, C } from './core/time.js';
import { rmsAt } from './core/analysis.js';
import { media } from './media.js';
import { frames } from './framecache.js';

const FONT_NUM = '"Montserrat", "SF Pro Rounded", ui-rounded, system-ui, "Segoe UI", Roboto, "Noto Sans TC", "PingFang TC", sans-serif';
const FONT_ZH = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", "Heiti TC", system-ui, sans-serif';

const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx, s, x, y, size, font, color, { stroke = false, align = 'center' } = {}) {
  ctx.font = `700 ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (stroke) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size / 14);
    ctx.strokeStyle = 'rgb(16,8,12)';
    ctx.strokeText(s, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

const measureCache = new Map();
function measure(ctx, s, size, font) {
  const k = size + font + s;
  let v = measureCache.get(k);
  if (v === undefined) {
    ctx.font = `800 ${size}px ${font}`;
    v = ctx.measureText(s).width;
    if (measureCache.size > 500) measureCache.clear();
    measureCache.set(k, v);
  }
  return v;
}

function pill(ctx, track, x, y, maxw, alpha, bgText) {
  if (alpha <= 0) return;
  const en = track.en || '', zh = track.zh || '';
  let size = 24;
  const pad = 16, gap = 9;
  const width = (sz) => 2 * pad + measure(ctx, en, sz, FONT_NUM) + (zh ? gap + measure(ctx, zh, sz, FONT_ZH) : 0);
  while (width(size) > maxw && size > 16) size--;
  const w = width(size), h = Math.floor(size * 1.75);
  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
  rr(ctx, x, y, w, h, h / 2);
  const col = hexToRgb(track.color || '#7FB5FF');
  ctx.fillStyle = rgb(col, 238 / 255);
  ctx.fill();
  const tc = bgText || [28, 14, 20];
  ctx.font = `800 ${size}px ${FONT_NUM}`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = rgb(tc);
  ctx.fillText(en, x + pad, y + h / 2 + 1);
  if (zh) {
    ctx.font = `700 ${size}px ${FONT_ZH}`;
    ctx.fillText(zh, x + pad + measure(ctx, en, size, FONT_NUM) + gap, y + h / 2 + 1);
  }
  ctx.restore();
}

function placeholder(ctx, r, theme, R, alpha) {
  const [x, y, w, h] = r;
  ctx.save();
  ctx.globalAlpha *= alpha;
  rr(ctx, x, y, w, h, R);
  ctx.fillStyle = rgb(theme.placeholder);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgb(theme.muted, 0.25);
  ctx.stroke();
  const cx = x + w / 2, cy = y + h / 2;
  ctx.strokeStyle = rgb(theme.muted, 0.6);
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, 30, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - 13, cy); ctx.lineTo(cx + 13, cy); ctx.moveTo(cx, cy - 13); ctx.lineTo(cx, cy + 13); ctx.stroke();
  ctx.restore();
}

/** Small status label at the bottom of a cell (frame cache still processing). */
function badge(ctx, rect, label) {
  const [x, y, w, h] = rect;
  const size = Math.max(16, Math.min(26, w / 12));
  ctx.save();
  ctx.font = `700 ${size}px ${FONT_ZH}`;
  const tw = ctx.measureText(label).width;
  const bw = Math.min(w - 16, tw + 24), bh = size * 1.8;
  rr(ctx, x + (w - bw) / 2, y + h - bh - 12, bw, bh, bh / 2);
  ctx.fillStyle = 'rgba(16,8,12,0.72)';
  ctx.fill();
  ctx.fillStyle = 'rgb(255,255,255)';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h - bh / 2 - 12 + 1, bw - 12);
  ctx.restore();
}

export function micIcon(ctx, rect, color) {
  const [x, y, w, h] = rect;
  const k = Math.min(w, h) / 300;
  const cx = x + w / 2, cy = y + h / 2;
  ctx.save();
  ctx.strokeStyle = rgb(color, 0.75);
  ctx.lineWidth = 5 * k; ctx.lineCap = 'round';
  rr(ctx, cx - 22 * k, cy - 60 * k, 44 * k, 80 * k, 22 * k); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy - 5 * k, 40 * k, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy + 35 * k); ctx.lineTo(cx, cy + 60 * k);
  ctx.moveTo(cx - 22 * k, cy + 60 * k); ctx.lineTo(cx + 22 * k, cy + 60 * k); ctx.stroke();
  ctx.restore();
}

function drawTile(ctx, project, T, theme) {
  const [x, y, w, h] = T.rect;
  const k = h / 460, cx = x + w / 2;
  const tx = project.texts.tile || [];
  ctx.save();
  rr(ctx, x, y, w, h, project.layout.radius);
  ctx.fillStyle = rgb(theme.tile_bg);
  ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = rgb(theme.accent, 150 / 255); ctx.stroke();
  const ex = (i) => expandText(tx[i], project);
  text(ctx, ex(0), cx, y + 46 * k, 20 * k, FONT_NUM, rgb(theme.accent));
  let ts = 46 * k;
  const title = ex(1);
  ctx.font = `700 ${ts}px ${FONT_NUM}`;
  while (ctx.measureText(title).width > w - 30 && ts > 20) { ts -= 2; ctx.font = `700 ${ts}px ${FONT_NUM}`; }
  text(ctx, title, cx, y + 104 * k, ts, FONT_NUM, rgb(theme.text));
  text(ctx, ex(2), cx, y + 148 * k, 22 * k, FONT_NUM, rgb(theme.muted));
  ctx.strokeStyle = rgb(theme.accent); ctx.lineWidth = 3; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(cx - 50, y + 180 * k); ctx.lineTo(cx + 50, y + 180 * k); ctx.stroke();
  text(ctx, ex(3), cx, y + 218 * k, 24 * k, FONT_ZH, rgb(theme.text));
  text(ctx, `${T.count}/${T.total}`, cx, y + 300 * k, 80 * k, FONT_NUM, rgb(theme.accent));
  text(ctx, project.texts.counter_label || '', cx, y + 366 * k, 22 * k, FONT_ZH, rgb(theme.muted));
  const N = Math.max(1, T.total);
  const step = Math.min(32, (w - 40) / N), r = Math.min(9, 0.3 * step);
  const vis = project.tracks.filter((t) => t.slot !== null && t.slot !== undefined);
  for (let j = 0; j < N; j++) {
    const dx = cx + (j - (N - 1) / 2) * step;
    ctx.beginPath(); ctx.arc(dx, y + 412 * k, r, 0, Math.PI * 2);
    ctx.fillStyle = j < T.count ? rgb(hexToRgb((vis[j] && vis[j].color) || '#ffffff')) : rgb(theme.muted, 0.35);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Draw one composed frame at design size (canvas.w x canvas.h); the caller sets the transform for scaling.
 * io = {frame(track, ref) -> {kind:'video'|'audio', el (video or ImageBitmap), vw, vh, ready, progress?} | null, level(track, ref) -> 0..1, live?}
 */
export function drawFrame(ctx, project, ref, io) {
  const theme = project.theme;
  const t = ref - (project.timing.r0 || 0);
  const F = computeFrame(project, ref);
  const { W, H, R } = F;
  ctx.fillStyle = rgb(theme.bg);
  ctx.fillRect(0, 0, W, H);

  if (F.ga > 0) {
    ctx.save();
    ctx.globalAlpha = F.ga;
    if (F.tile) drawTile(ctx, project, F.tile, theme);
    ctx.restore();
    for (const pr of F.placeholders) placeholder(ctx, pr, theme, R, F.ga);
  }

  const panels = [];
  if (F.lead) panels.push({ ...F.lead, lead: true });
  for (const v of F.voices) panels.push(v);
  const showPill = ref < F.musicEnd - 0.3;
  for (const P of panels) {
    const [x, y, w, h] = P.rect;
    if (w < 2 || h < 2) continue;
    const fr = io.frame(P.track, ref);
    ctx.save();
    ctx.globalAlpha = P.alpha;
    rr(ctx, x, y, w, h, P.radius);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = rgb(theme.placeholder);
    ctx.fillRect(x, y, w, h);
    if (fr && fr.kind === 'video' && fr.ready) {
      const box = cropBox(P.track.face, w, h);
      const [sx, sy, sw, sh] = workToSource(box, fr.vw, fr.vh);
      try { ctx.drawImage(fr.el, sx, sy, sw, sh, x, y, w, h); } catch { /* frame not decodable yet */ }
    } else if (fr && fr.kind === 'audio') {
      const col = hexToRgb(P.track.color || '#7FB5FF');
      ctx.fillStyle = rgb(col, 0.16);
      ctx.fillRect(x, y, w, h);
      micIcon(ctx, P.rect, col);
    } else {
      placeholder(ctx, P.rect, theme, P.radius, 1);
    }
    if (fr && fr.kind === 'video' && fr.progress !== undefined) badge(ctx, P.rect, '處理影像中… ' + Math.round(100 * fr.progress) + '%');
    ctx.restore();
    if (F.ga > 0.5) {
      const lv = io.level ? io.level(P.track, ref) : 0;
      rr(ctx, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(0, P.radius - 2.5));
      ctx.lineWidth = 5;
      ctx.strokeStyle = rgb(hexToRgb(P.track.color || '#7FB5FF'), (0.25 + 0.75 * lv) * F.ga);
      ctx.stroke();
    }
    ctx.restore();
    if (showPill) {
      const pa = P.lead ? F.ga : Math.min(1, (P.alpha - 0.6) / 0.4);
      ctx.save();
      pill(ctx, P.track, x + 18, y + 18, w - 40, pa, theme.bg);
      ctx.restore();
    }
  }

  // end card
  const aEnd = fade(ref, F.musicEnd - 0.3, F.musicEnd + 0.5, 1e9, 2e9);
  if (aEnd > 0) {
    ctx.fillStyle = rgb(theme.bg, 0.75 * aEnd);
    ctx.fillRect(0, 0, W, H);
    const e = project.texts.end || [];
    const y0 = H / 2 - 230;
    ctx.save();
    ctx.globalAlpha = aEnd;
    text(ctx, expandText(e[0], project), W / 2, y0 + 150, 110, FONT_ZH, 'rgb(255,255,255)', { stroke: true });
    text(ctx, expandText(e[1], project), W / 2, y0 + 268, 48, FONT_NUM, rgb(theme.accent), { stroke: true });
    text(ctx, expandText(e[2], project), W / 2, y0 + 340, 32, FONT_NUM, rgb(theme.muted), { stroke: true });
    ctx.restore();
  }
  // opening title (only with a lead phase, never over the faces of the grid)
  if (project.layout.lead && project.texts.opening) {
    const ot = project.texts.opening_time || [0.2, 0.5, 1.3, 1.7];
    const a = fade(t, ot[0], ot[1], ot[2], ot[3]);
    if (a > 0) {
      const o = project.texts.opening;
      ctx.save();
      ctx.globalAlpha = a;
      text(ctx, expandText(o[0], project), W / 2, 30 + 110, 92, FONT_NUM, rgb(theme.text), { stroke: true });
      text(ctx, expandText(o[1], project), W / 2, 30 + 200, 40, FONT_ZH, rgb(theme.accent), { stroke: true });
      ctx.restore();
    }
  }
  if (io.overlay) io.overlay(ctx, W, H);
}

/** Cover-fit (optionally mirrored) draw of the live camera over the whole canvas, plus count-in digits. */
export function drawLive(ctx, W, H, live) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const v = live.el;
  if (v && v.videoWidth) {
    const k = Math.max(W / v.videoWidth, H / v.videoHeight);
    const dw = v.videoWidth * k, dh = v.videoHeight * k;
    ctx.save();
    if (live.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.fillStyle = '#1b1c20';
    ctx.fillRect(0, 0, W, H);
    micIcon(ctx, [0, H / 2 - W / 2, W, W], [237, 175, 184]);
  }
  if (live.digit) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, 0, W, H);
    text(ctx, String(live.digit), W / 2, H / 2, 420, FONT_NUM, 'rgba(255,255,255,0.95)', { stroke: true });
  }
  if (live.recording) {
    ctx.fillStyle = 'rgb(217,112,126)';
    ctx.beginPath(); ctx.arc(60, 70, 22, 0, Math.PI * 2); ctx.fill();
  }
}

const LIVE_MAX = 3;       // live <video> fallbacks decoding at once (mobile decoder cap); other uncached cells show a placeholder
const STALL_MS = 700;    // a playing live element whose clock does not advance this long counts as not showing video

/**
 * Supplies the picture of every cell. Cached takes come from the frame cache (ImageBitmaps, no decoder needed);
 * a take whose cache is not ready (or failed) falls back to ONE live <video> per (track, file), at most LIVE_MAX of them.
 */
export class VideoPool {
  constructor(root) {
    this.root = root;
    this.map = new Map();
    this.envCache = new Map();
  }
  element(trackKey, file) {
    const k = trackKey + '|' + file;
    let el = this.map.get(k);
    if (!el) {
      const ent = media.get(file);
      el = document.createElement('video');
      el.muted = true; el.defaultMuted = true; el.playsInline = true; el.preload = 'auto';
      el.setAttribute('playsinline', ''); el.setAttribute('webkit-playsinline', ''); el.setAttribute('muted', '');
      el.disablePictureInPicture = true;
      el.src = ent.url;
      el._seekAt = 0; el._playAt = 0; el._ct = -1; el._ctAt = 0;
      this.root.appendChild(el);
      this.map.set(k, el);
    }
    return el;
  }
  sync(el, own, play, now = performance.now()) {
    if (!play) {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - own) > 0.03 && now - el._seekAt > 40) { el._seekAt = now; try { el.currentTime = own; } catch { /* metadata not ready */ } }
      return;
    }
    const d = el.currentTime - own;
    if (el.paused || Math.abs(d) > 0.15) {
      if (now - el._seekAt > 200 || el.paused) {
        el._seekAt = now;
        try { el.currentTime = own; } catch { /* ignore */ }
      }
      el.playbackRate = 1;
      // a rejected play() (decoder cap, autoplay policy) is retried at most once a second, never silently forever
      if (el.paused && now - el._playAt > 1000) {
        el._playAt = now;
        const pr = el.play();
        if (pr && pr.catch) pr.catch(() => { el._playFailed = true; });
      }
    } else if (Math.abs(d) > 0.04) el.playbackRate = d > 0 ? 0.97 : 1.03;
    else if (el.playbackRate !== 1) el.playbackRate = 1;
  }
  /** Drop the live element(s) of a file (its frame cache is ready, free the decoder). */
  release(file) {
    for (const [k, el] of this.map) {
      if (k.endsWith('|' + file)) { el.pause(); el.removeAttribute('src'); el.load(); el.remove(); this.map.delete(k); }
    }
  }
  /** io.frame implementation. */
  frameFor(track, ref, playing, fps = C.fps) {
    const fs = frameSource(track, ref, fps);
    if (!fs) return null;
    const file = fs.clip.file;
    const ent = media.get(file);
    if (!ent) return null;
    if (!ent.hasVideo) return { kind: 'audio' };
    const st = frames.status(file);
    if (st.state === 'ready') {
      if (this.map.size) this.release(file);
      const hit = frames.bitmapAt(file, fs.own);
      if (hit) return { kind: 'video', el: hit.bm, vw: hit.bm.width, vh: hit.bm.height, ready: true };
      return { kind: 'video', ready: false }; // first frame still decoding
    }
    const progress = st.state === 'queued' || st.state === 'working' ? st.progress : undefined;
    const key = track.key + '|' + file;
    if (!this.map.has(key) && this.map.size >= LIVE_MAX) return { kind: 'video', ready: false, progress };
    const el = this.element(track.key, file);
    const now = performance.now();
    this.sync(el, fs.own, playing && !fs.hold);
    // pause the other clips' elements of this track
    for (const [k, other] of this.map) {
      if (other !== el && k.startsWith(track.key + '|') && !other.paused) other.pause();
    }
    let ready = el.readyState >= 2 && el.videoWidth > 0;
    if (playing && !fs.hold && !el.paused) {
      // never present a frozen picture as live video: a clock that does not advance means a stalled decoder
      if (el.currentTime !== el._ct) { el._ct = el.currentTime; el._ctAt = now; } else if (now - el._ctAt > STALL_MS) ready = false;
    } else { el._ct = el.currentTime; el._ctAt = now; }
    return { kind: 'video', el, vw: el.videoWidth, vh: el.videoHeight, ready, progress };
  }
  level(track, ref) {
    const fs = frameSource(track, ref, C.fps);
    if (!fs || fs.hold) return 0;
    const ent = media.get(fs.clip.file);
    if (!ent || !ent.buffer) return 0;
    const v = rmsAt(ent.buffer.getChannelData(0), ent.buffer.sampleRate, fs.own, 1 / 30);
    return Math.max(0, Math.min(1, v / ent.p95));
  }
  /** Seek live (uncached) elements to the frames shown at ref and wait until ready (used before an export). */
  async prime(project, ref, timeoutMs = 4000) {
    const waits = [];
    for (const t of project.tracks) {
      const fs = frameSource(t, ref, C.fps);
      if (!fs) continue;
      const ent = media.get(fs.clip.file);
      if (!ent || !ent.hasVideo || frames.isReady(fs.clip.file)) continue;
      const el = this.element(t.key, fs.clip.file);
      try { el.currentTime = fs.own; } catch { /* ignore */ }
      waits.push(new Promise((res) => {
        const done = () => res();
        if (el.readyState >= 2 && !el.seeking) return done();
        el.addEventListener('seeked', done, { once: true });
        el.addEventListener('loadeddata', done, { once: true });
        setTimeout(done, timeoutMs);
      }));
    }
    await Promise.all(waits);
  }
  pauseAll() { for (const el of this.map.values()) if (!el.paused) el.pause(); }
  dispose() {
    for (const el of this.map.values()) { el.pause(); el.removeAttribute('src'); el.load(); el.remove(); }
    this.map.clear();
  }
}
