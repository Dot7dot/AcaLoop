// Timeline: ruler, lanes (canvas), track heads (DOM) and touch gestures.
import { S, edit, beginDrag, touch, endDrag, on, emit, track, selClip } from '../state.js';
import { media } from '../media.js';
import { C, r4, clamp, clipEnd, clipLen, span, trackEnter, trackGainLin, volMult, applyPercent, pctBetween, fmtPct, beatGrid, musicEnd } from '../core/time.js';
import { snapShift, snapTargets } from '../core/snap.js';
import { hexToRgb } from '../core/layout.js';
import { icon } from '../icons.js';
import { h } from './dom.js';
import { denoiser } from '../denoiser.js';

const CLIP_TOP = 16;
const CLIP_BOTTOM = 6;
const HANDLE = 22;
const DB_MIN = -18, DB_MAX = 12;
const LONG_PRESS_MS = 500; // stationary press that opens the context menu
const SLOP = 8;            // px of movement that turns a press into a drag

const rgba = (hex, a) => { const c = hexToRgb(hex || '#7FB5FF'); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };

export class Timeline {
  constructor(app) {
    this.app = app;
    this.scroll = document.getElementById('tl-scroll');
    this.rulerEl = document.getElementById('ruler');
    this.lanesEl = document.getElementById('lanes');
    this.heads = document.getElementById('heads');
    this.wrap = document.getElementById('lanes-wrap');
    this.rctx = this.rulerEl.getContext('2d');
    this.lctx = this.lanesEl.getContext('2d');
    this.ptrs = new Map();
    this.g = null;
    this.pinch = null;
    this.snapAt = null;
    this.volDrag = null;
    this.lastVolTap = null;
    this.headSig = '';
    this.dirty = true;
    this.colors = {};
    this.readColors();
    this.laneH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--track-h')) || 76;
    this.rulerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ruler-h')) || 36;
    new ResizeObserver(() => { this.resize(); }).observe(this.scroll);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { this.readColors(); this.dirty = true; });
    this.bindLanes();
    this.bindRuler();
    this.bindHeads();
    document.getElementById('btn-zoom-in').addEventListener('click', () => this.zoom(1.5));
    document.getElementById('btn-zoom-out').addEventListener('click', () => this.zoom(1 / 1.5));
    on((t) => { this.dirty = true; if (t === 'project' || t === 'sel' || t === 'open') this.renderHeads(); });
    this.resize();
  }

  readColors() {
    const cs = getComputedStyle(document.documentElement);
    const g = (n) => cs.getPropertyValue(n).trim();
    this.colors = { bg: g('--bg'), panel: g('--panel'), line: g('--line'), lineStrong: g('--line-strong'), text: g('--text'), dim: g('--text-dim'), off: g('--text-off'), accent: g('--accent'), rec: g('--rec'), sunken: g('--sunken'), blush: g('--blush') };
  }

  /* ---------- geometry ---------- */
  get pps() { return S.view.pps; }
  get r0() { return S.project ? S.project.timing.r0 || 0 : 0; }
  xOf(ref) { return (ref - this.r0 - S.view.t0) * S.view.pps; }
  refOf(x) { return x / S.view.pps + S.view.t0 + this.r0; }
  get nTracks() { return S.project ? S.project.tracks.length : 0; }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(50, this.wrap.clientWidth);
    const need = (this.nTracks + 1) * this.laneH;
    const h = Math.max(need + 8, this.scroll.clientHeight - this.rulerH);
    this.w = w; this.h = h;
    for (const [cv, ch] of [[this.lanesEl, h], [this.rulerEl, this.rulerH]]) {
      cv.style.width = w + 'px'; cv.style.height = ch + 'px';
      cv.width = Math.round(w * dpr); cv.height = Math.round(ch * dpr);
    }
    this.dpr = dpr;
    this.dirty = true;
  }

  zoom(f, cx = this.w / 2) {
    const ref = this.refOf(cx);
    S.view.pps = clamp(S.view.pps * f, 4, 800);
    S.view.t0 = ref - this.r0 - cx / S.view.pps;
    this.dirty = true;
  }

  fit() {
    if (!S.project) return;
    const len = Math.max(4, musicEnd(S.project) - this.r0 + 1);
    S.view.pps = clamp((this.w - 24) / len, 8, 200);
    S.view.t0 = -0.5;
    this.dirty = true;
  }

  followPlayhead() {
    const x = this.xOf(S.playhead);
    if (x > this.w - 24 || x < 0) S.view.t0 = S.playhead - this.r0 - 40 / S.view.pps;
  }

  /* ---------- drawing ---------- */
  draw() {
    if (!S.project) return;
    this.syncSize();
    this.animating = false;
    this.drawLanes();
    this.drawRuler();
    this.dirty = this.animating; // keep redrawing while a denoise spinner is visible
  }

  syncSize() {
    const need = (this.nTracks + 1) * this.laneH;
    const h = Math.max(need + 8, this.scroll.clientHeight - this.rulerH);
    if (h !== this.h || this.wrap.clientWidth !== this.w) this.resize();
  }

  drawRuler() {
    const c = this.rctx, k = this.colors, w = this.w, hh = this.rulerH;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = k.panel; c.fillRect(0, 0, w, hh);
    const pps = S.view.pps;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    let step = 600;
    for (const s of steps) if (s * pps >= 60) { step = s; break; }
    const t0 = S.view.t0, t1 = t0 + w / pps;
    c.font = `600 10px ${getComputedStyle(document.body).getPropertyValue('--font-num') || 'sans-serif'}`;
    c.textBaseline = 'top'; c.fillStyle = k.dim; c.strokeStyle = k.lineStrong; c.lineWidth = 1;
    const P = S.project;
    if (P.tempo.bpm > 0) {
      for (const b of beatGrid(P.tempo, this.refOf(0), this.refOf(w), 3000)) {
        const x = Math.round(this.xOf(b.t)) + 0.5;
        c.strokeStyle = b.bar ? k.dim : k.lineStrong;
        c.beginPath(); c.moveTo(x, hh * (b.bar ? 0.6 : 0.8)); c.lineTo(x, hh); c.stroke();
      }
    }
    c.strokeStyle = k.lineStrong;
    for (let t = Math.max(0, Math.ceil(t0 / step) * step); t <= t1; t += step) {
      const x = Math.round((t - t0) * pps) + 0.5;
      c.beginPath(); c.moveTo(x, hh * 0.55); c.lineTo(x, hh); c.stroke();
      c.fillText(step < 1 ? t.toFixed(1) : String(Math.round(t)), x + 3, 4);
    }
    // playhead marker
    const px = this.xOf(S.playhead);
    if (px >= -8 && px <= w + 8) {
      c.fillStyle = k.rec;
      c.beginPath(); c.moveTo(px - 7, 0); c.lineTo(px + 7, 0); c.lineTo(px, 12); c.closePath(); c.fill();
      c.fillRect(px - 1, 0, 2, hh);
    }
  }

  volY(m, y, hh) {
    const db = clamp(20 * Math.log10(Math.max(m, 1e-4)), DB_MIN, DB_MAX);
    return y + hh - 4 - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * (hh - 8);
  }

  drawLanes() {
    const c = this.lctx, k = this.colors, w = this.w, H = this.h;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = k.bg; c.fillRect(0, 0, w, H);
    const P = S.project, lh = this.laneH;
    const n = P.tracks.length;
    // lane backgrounds
    for (let i = 0; i <= n; i++) {
      const y = i * lh;
      const isSel = i < n && P.tracks[i].key === S.sel.track;
      c.fillStyle = i === n ? k.bg : (isSel ? k.bg : k.panel);
      c.fillRect(0, y, w, lh);
      c.fillStyle = k.line; c.fillRect(0, y + lh - 1, w, 1);
    }
    if (P.tempo.bpm > 0) {
      for (const b of beatGrid(P.tempo, this.refOf(0), this.refOf(w), 3000)) {
        const x = Math.round(this.xOf(b.t)) + 0.5;
        c.strokeStyle = b.bar ? k.lineStrong : k.line;
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, n * lh); c.stroke();
      }
    }
    // ghost lane: "new voice"
    {
      const y = n * lh + 8;
      c.save();
      c.setLineDash([6, 5]);
      c.strokeStyle = S.sel.track ? k.lineStrong : k.accent;
      c.lineWidth = 1.5;
      c.beginPath(); c.roundRect ? c.roundRect(8, y, w - 16, lh - 20, 14) : c.rect(8, y, w - 16, lh - 20);
      c.stroke();
      c.restore();
      c.fillStyle = S.sel.track ? k.off : k.accent;
      c.font = `600 13px ${getComputedStyle(document.body).getPropertyValue('--font-ui') || 'sans-serif'}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('＋ 新聲部（點此取消選取）', w / 2, y + (lh - 20) / 2);
      c.textAlign = 'left';
    }
    // clips
    P.tracks.forEach((tr, i) => {
      for (const cl of tr.clips) this.drawClip(c, tr, cl, i);
      // entry diamond
      const ex = this.xOf(trackEnter(tr, P.timing));
      if (ex > -12 && ex < w + 12) {
        const cy = i * lh + 8;
        c.fillStyle = tr.color; c.strokeStyle = k.bg; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(ex, cy - 7); c.lineTo(ex + 7, cy); c.lineTo(ex, cy + 7); c.lineTo(ex - 7, cy); c.closePath();
        c.fill(); c.stroke();
      }
    });
    // recording clip
    if (S.rec && S.rec.phase === 'rec') {
      const idx = S.rec.track ? P.tracks.findIndex((t) => t.key === S.rec.track) : n;
      if (idx >= 0) {
        const x1 = this.xOf(S.rec.at), x2 = this.xOf(S.playhead);
        const y = idx * lh + CLIP_TOP;
        c.fillStyle = 'rgba(217,112,126,.35)'; c.strokeStyle = k.rec; c.lineWidth = 1.5;
        c.beginPath(); c.roundRect ? c.roundRect(x1, y, Math.max(4, x2 - x1), lh - CLIP_TOP - CLIP_BOTTOM, 8) : c.rect(x1, y, x2 - x1, lh - CLIP_TOP - CLIP_BOTTOM);
        c.fill(); c.stroke();
      }
    }
    // snap guide
    if (this.snapAt !== null) {
      const x = Math.round(this.xOf(this.snapAt)) + 0.5;
      c.strokeStyle = k.accent; c.lineWidth = 1; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, n * lh); c.stroke(); c.setLineDash([]);
    }
    // playhead
    const px = this.xOf(S.playhead);
    c.fillStyle = k.rec; c.fillRect(px - 1, 0, 2, H);
  }

  drawClip(c, tr, cl, i) {
    const k = this.colors, lh = this.laneH;
    const x1 = this.xOf(cl.at), x2 = this.xOf(clipEnd(cl));
    if (x2 < -4 || x1 > this.w + 4) return;
    const y = i * lh + CLIP_TOP, hh = lh - CLIP_TOP - CLIP_BOTTOM;
    const sel = S.sel.clip === cl.id;
    const rw = Math.max(2, x2 - x1);
    const path = () => { c.beginPath(); c.roundRect ? c.roundRect(x1, y, rw, hh, 9) : c.rect(x1, y, rw, hh); };
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    path();
    c.fillStyle = rgba(tr.color, dark ? 0.22 : 0.26); c.fill();
    c.save(); path(); c.clip();
    const ent = media.get(cl.file);
    const mid = y + hh / 2;
    if (ent && ent.peaks) {
      c.fillStyle = rgba(tr.color, 0.85);
      const s = span(cl), pps = this.pps;
      const from = Math.max(0, Math.floor(x1)), to = Math.min(this.w, Math.ceil(x2));
      for (let px = from; px < to; px += 2) {
        const t = this.refOf(px);
        const own = cl.in + (((t - cl.at) % s) + s) % s;
        const i0 = Math.floor(own * 100);
        const i1 = Math.min(i0 + Math.max(1, Math.ceil(200 / pps)), i0 + 30);
        let m = 0;
        for (let j = i0; j <= i1; j++) { const v = ent.peaks[j] || 0; if (v > m) m = v; }
        const a = Math.max(1, (m / 127) * (hh / 2 - 5));
        c.fillRect(px, mid - a, 1.6, a * 2);
      }
    } else {
      c.fillStyle = rgba(tr.color, 0.25);
      for (let px = Math.max(0, x1); px < Math.min(this.w, x2); px += 8) c.fillRect(px, y + 6, 4, hh - 12);
    }
    // denoise in progress: dim the clip, show a spinner, a percentage and a thin progress bar
    if (tr.denoise && tr.denoise !== 'off' && denoiser.isBusy(cl.file, tr.denoise)) {
      this.animating = true;
      const frac = denoiser.progressOf(cl.file, tr.denoise);
      c.globalAlpha = 0.6; c.fillStyle = k.bg; c.fillRect(x1, y, rw, hh); c.globalAlpha = 1;
      const left = Math.max(x1, 0) + 16, a0 = (performance.now() / 500) % (Math.PI * 2);
      if (left < this.w - 40) {
        c.strokeStyle = k.accent; c.lineWidth = 2.5; c.lineCap = 'round';
        c.beginPath(); c.arc(left, mid, 8, a0, a0 + 4.2); c.stroke();
        c.fillStyle = k.text; c.textBaseline = 'middle';
        c.font = `600 12px ${getComputedStyle(document.body).getPropertyValue('--font-ui') || 'sans-serif'}`;
        c.fillText(`降噪中 ${Math.round(frac * 100)}%`, left + 15, mid);
      }
      c.fillStyle = k.accent; c.fillRect(x1, y + hh - 3, rw * clamp(frac, 0, 1), 3);
    }
    // loop seams
    if ((cl.loops || 1) > 1) {
      c.strokeStyle = rgba(tr.color, 0.9); c.setLineDash([4, 4]); c.lineWidth = 1;
      for (let j = 1; j < cl.loops; j++) {
        const x = this.xOf(cl.at + j * span(cl));
        c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + hh); c.stroke();
      }
      c.setLineDash([]);
    }
    // volume line
    const drag = this.volDrag && this.volDrag.tr === tr;
    const m = drag ? this.volDrag.m : trackGainLin(tr);
    const vy = this.volY(m, y, hh);
    c.strokeStyle = sel || drag ? k.text : rgba('#4A5759', 0.35);
    c.globalAlpha = sel || drag ? 0.75 : 0.55;
    c.lineWidth = sel || drag ? 2 : 1;
    c.beginPath(); c.moveTo(Math.max(x1, 0), vy); c.lineTo(Math.min(x2, this.w), vy); c.stroke();
    c.globalAlpha = 1;
    c.restore();
    // border
    path(); c.lineWidth = sel ? 2.5 : 1.2; c.strokeStyle = sel ? k.accent : rgba(tr.color, 0.9); c.stroke();
    if (sel) this.drawHandles(c, tr, cl, x1, x2, y, hh);
    if (drag) {
      const label = fmtPct(this.volDrag.m / this.volDrag.m0);
      c.font = `700 13px ${getComputedStyle(document.body).getPropertyValue('--font-num') || 'sans-serif'}`;
      const tw = c.measureText(label).width + 16;
      const lx = clamp((Math.max(0, x1) + Math.min(this.w, x2)) / 2 - tw / 2, 4, this.w - tw - 4);
      c.fillStyle = k.sunken; c.beginPath(); c.roundRect ? c.roundRect(lx, vy - 30, tw, 24, 12) : c.rect(lx, vy - 30, tw, 24); c.fill();
      c.fillStyle = k.text; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, lx + tw / 2, vy - 18); c.textAlign = 'left';
    }
  }

  drawHandles(c, tr, cl, x1, x2, y, hh) {
    const k = this.colors;
    c.fillStyle = k.accent;
    for (const [x, dir] of [[x1, -1], [x2, 1]]) {
      c.beginPath(); c.roundRect ? c.roundRect(x - 5 + dir * 2, y + hh / 2 - 15, 10, 30, 5) : c.rect(x - 5, y + hh / 2 - 15, 10, 30); c.fill();
      c.fillStyle = k.bg; c.fillRect(x - 1 + dir * 2, y + hh / 2 - 7, 2, 14); c.fillStyle = k.accent;
    }
    // loop handle
    const cx = x2 - 15, cy = y + hh - 13;
    c.fillStyle = k.bg; c.strokeStyle = k.accent; c.lineWidth = 2;
    c.beginPath(); c.arc(cx, cy, 11, 0, Math.PI * 2); c.fill(); c.stroke();
    c.lineWidth = 1.6; c.lineCap = 'round';
    c.beginPath(); c.arc(cx, cy, 5, -0.4, Math.PI * 1.5); c.stroke();
    c.beginPath(); c.moveTo(cx + 1, cy - 8); c.lineTo(cx + 5, cy - 5); c.lineTo(cx + 1, cy - 2); c.stroke();
    // entry position label
    void tr; void cl;
  }

  /* ---------- hit testing ---------- */
  hit(x, y) {
    const P = S.project, lh = this.laneH;
    const i = Math.floor(y / lh);
    if (i < 0) return { type: 'none' };
    if (i >= P.tracks.length) return { type: 'ghost' };
    const tr = P.tracks[i];
    const ly = y - i * lh;
    const ex = this.xOf(trackEnter(tr, P.timing));
    if (Math.abs(x - ex) <= 20 && ly <= 28) return { type: 'enter', tr, i };
    const cy = CLIP_TOP, hh = lh - CLIP_TOP - CLIP_BOTTOM;
    const selId = S.sel.track === tr.key ? S.sel.clip : null;
    const sc = selId ? tr.clips.find((c) => c.id === selId) : null;
    if (sc) {
      const x1 = this.xOf(sc.at), x2 = this.xOf(clipEnd(sc)), w = x2 - x1;
      const hz = Math.min(HANDLE, w / 3);
      if (Math.hypot(x - (x2 - 15), ly - (cy + hh - 13)) <= 24) return { type: 'loop', tr, c: sc, i };
      if (x >= x1 - HANDLE && x <= x1 + hz && ly >= cy && ly <= cy + hh) return { type: 'trimL', tr, c: sc, i };
      if (x <= x2 + HANDLE && x >= x2 - hz && ly >= cy && ly <= cy + hh) return { type: 'trimR', tr, c: sc, i };
      if (x > x1 && x < x2) {
        const vy = this.volY(trackGainLin(tr), cy, hh);
        if (Math.abs(ly - vy) <= 12) return { type: 'vol', tr, c: sc, i };
        if (ly >= cy && ly <= cy + hh) return { type: 'move', tr, c: sc, i };
      }
    }
    for (let j = tr.clips.length - 1; j >= 0; j--) {
      const c = tr.clips[j];
      const x1 = this.xOf(c.at), x2 = this.xOf(clipEnd(c));
      if (x >= x1 && x <= x2 && ly >= cy && ly <= cy + hh) return { type: c.id === selId ? 'move' : 'clip', tr, c, i };
    }
    return { type: 'lane', tr, i };
  }

  /* ---------- gestures: lanes ---------- */
  pos(e, el = this.lanesEl) {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  bindLanes() {
    const cv = this.lanesEl;
    cv.addEventListener('pointerdown', (e) => this.onDown(e));
    cv.addEventListener('pointermove', (e) => this.onMove(e));
    cv.addEventListener('pointerup', (e) => this.onUp(e, false));
    cv.addEventListener('pointercancel', (e) => this.onUp(e, true));
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * 0.002), this.pos(e).x);
      else { S.view.t0 += (e.deltaX || e.deltaY) / S.view.pps; this.dirty = true; }
    }, { passive: false });
  }

  onDown(e) {
    if (!S.project || S.exporting) return;
    if (e.pointerType === 'mouse' && e.button === 2) { // right click = long press on desktop
      const { x, y } = this.pos(e);
      this.openMenuFor(this.hit(x, y), x, e.clientX, e.clientY);
      return;
    }
    this.lanesEl.setPointerCapture(e.pointerId);
    const { x, y } = this.pos(e);
    this.ptrs.set(e.pointerId, { x, y });
    if (this.ptrs.size === 2) { this.beginPinch(); return; }
    if (this.ptrs.size > 2) return;
    const hit = this.hit(x, y);
    const g = { id: e.pointerId, hit, sx: x, sy: y, x, y, t: performance.now(), mode: 'pending', began: false, scrollTop: this.scroll.scrollTop };
    this.g = g;
    const c = hit.c;
    switch (hit.type) {
      case 'enter': g.mode = 'enter'; g.e0 = trackEnter(hit.tr, S.project.timing); break;
      case 'trimL': g.mode = 'trimL'; g.in0 = c.in; g.at0 = c.at; break;
      case 'trimR': g.mode = 'trimR'; g.out0 = c.out; g.at0 = c.at; break;
      case 'loop': g.mode = 'loop'; break;
      case 'move': g.mode = 'move'; g.at0 = c.at; g.lane = hit.i; this.armLongPress(g); break;
      case 'vol': {
        const now = performance.now();
        if (this.lastVolTap && now - this.lastVolTap.t < 350 && this.lastVolTap.id === c.id && Math.abs(x - this.lastVolTap.x) < 24) {
          this.lastVolTap = null; g.mode = 'none';
          const net = trackGainLin(hit.tr);
          const pct = pctBetween(net, 1);
          if (pct !== 0) edit(() => applyPercent(hit.tr, pct, '(reset)'));
          return;
        }
        this.lastVolTap = { t: now, id: c.id, x };
        g.mode = 'vol'; g.m0 = trackGainLin(hit.tr); g.m = g.m0;
        this.armLongPress(g); // a stationary press on the volume line still opens the menu
        break;
      }
      case 'clip':
        // an unselected clip: tap selects, a stationary long press opens the menu, a drag still pans
        g.mode = 'clipPending';
        this.armLongPress(g);
        break;
      case 'lane': case 'ghost':
        g.mode = 'pending';
        this.armLongPress(g);
        break;
      default: g.mode = 'pending';
    }
  }

  armLongPress(g) { g.timer = setTimeout(() => this.longPress(g), LONG_PRESS_MS); }

  /** A press that stayed put for LONG_PRESS_MS: select the target and open its context menu. */
  longPress(g) {
    if (this.g !== g || g.began || this.pinch) return;
    if (!['pending', 'clipPending', 'move', 'vol'].includes(g.mode) || g.decided) return;
    if (Math.hypot(g.x - g.sx, g.y - g.sy) >= SLOP) return;
    g.mode = 'menu';
    if (navigator.vibrate) navigator.vibrate(10);
    const r = this.lanesEl.getBoundingClientRect();
    this.openMenuFor(g.hit, g.sx, r.left + g.x, r.top + g.y);
    this.dirty = true;
  }

  /** Select what was pressed and show the matching menu at viewport position (cx, cy). */
  openMenuFor(hit, sx, cx, cy) {
    if (hit.type === 'clip' || hit.type === 'move' || hit.type === 'vol') {
      this.selectClip(hit.tr, hit.c);
      this.app.clipMenu(cx, cy, hit.tr, hit.c);
    } else if (hit.type === 'lane') {
      S.sel = { track: hit.tr.key, clip: null }; emit('sel');
      this.app.laneMenu(cx, cy, { trackKey: hit.tr.key, at: Math.max(this.r0, this.refOf(sx)) });
    } else if (hit.type === 'ghost') {
      S.sel = { track: null, clip: null }; emit('sel');
      this.app.laneMenu(cx, cy, { trackKey: null, at: Math.max(this.r0, this.refOf(sx)) });
    }
  }

  selectClip(tr, c) { S.sel = { track: tr.key, clip: c.id }; emit('sel'); }

  onMove(e) {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    const { x, y } = this.pos(e);
    const px = p.x, py = p.y;
    p.x = x; p.y = y;
    if (this.pinch) { this.updatePinch(); return; }
    const g = this.g;
    if (!g || g.id !== e.pointerId) return;
    g.x = x; g.y = y;
    const dx = (x - g.sx) / S.view.pps;
    const moved = Math.hypot(x - g.sx, y - g.sy);
    const P = S.project;
    const ensure = () => { if (!g.began) { g.began = true; beginDrag(); } };
    switch (g.mode) {
      case 'pending': case 'clipPending':
        if (moved > SLOP) { clearTimeout(g.timer); g.mode = 'pan'; }
        break;
      case 'pan':
        S.view.t0 -= (x - px) / S.view.pps;
        this.scroll.scrollTop -= (y - py);
        this.dirty = true;
        break;
      case 'move': {
        if (moved < SLOP && !g.began) break;
        clearTimeout(g.timer);
        ensure();
        const c = g.hit.c, len = clipLen(c);
        let at = g.at0 + dx;
        this.snapAt = null;
        if (S.snap) {
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: beatGrid(P.tempo, at - 5, at + len + 5, 400) });
          const res = snapShift([at, at + len], targets, 10 / S.view.pps);
          if (res) { at += res.d; this.snapAt = res.at; }
        }
        c.at = r4(at);
        const lane = clamp(Math.floor(y / this.laneH), 0, P.tracks.length - 1);
        if (lane !== g.lane) {
          const from = P.tracks[g.lane], to = P.tracks[lane];
          from.clips.splice(from.clips.indexOf(c), 1);
          to.clips.push(c);
          S.sel.track = to.key;
          g.lane = lane; g.hit.tr = to;
        }
        touch();
        break;
      }
      case 'menu': return;
      case 'trimL': {
        ensure();
        const c = g.hit.c, ent = media.get(c.file);
        let d = dx;
        d = clamp(d, -g.in0, (g.hit.c.out - g.in0) - C.minClip);
        this.snapAt = null;
        if (S.snap) {
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: beatGrid(P.tempo, g.at0 + d - 5, g.at0 + d + 5, 400) });
          const res = snapShift([g.at0 + d], targets, 10 / S.view.pps);
          if (res) { d += res.d; this.snapAt = res.at; d = clamp(d, -g.in0, (c.out - g.in0) - C.minClip); }
        }
        c.in = r4(g.in0 + d); c.at = r4(g.at0 + d);
        void ent;
        touch();
        break;
      }
      case 'trimR': {
        ensure();
        const c = g.hit.c, ent = media.get(c.file);
        const loops = Math.max(1, c.loops || 1);
        const maxOut = ent && ent.dur ? ent.dur : Infinity;
        let edge = g.at0 + (g.out0 - c.in) * loops + dx;
        this.snapAt = null;
        if (S.snap) {
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: beatGrid(P.tempo, edge - 5, edge + 5, 400) });
          const res = snapShift([edge], targets, 10 / S.view.pps);
          if (res) { edge += res.d; this.snapAt = res.at; }
        }
        c.out = r4(clamp(c.in + (edge - g.at0) / loops, c.in + C.minClip, maxOut));
        touch();
        break;
      }
      case 'loop': {
        ensure();
        const c = g.hit.c, s = span(c);
        if (s <= 0) break;
        c.loops = Math.max(1, Math.min(64, Math.round((this.refOf(x + 12) - c.at) / s)));
        touch();
        break;
      }
      case 'enter': {
        ensure();
        let v = g.e0 + dx;
        this.snapAt = null;
        if (S.snap) {
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: null, beats: beatGrid(P.tempo, v - 5, v + 5, 400) });
          const res = snapShift([v], targets, 10 / S.view.pps);
          if (res) { v += res.d; this.snapAt = res.at; }
        }
        g.hit.tr.enter = r4(v);
        touch();
        break;
      }
      case 'vol': {
        if (!g.decided) {
          if (moved < 6) break;
          g.decided = true; clearTimeout(g.timer);
          // a mostly horizontal drag on the volume line moves the clip instead
          if (Math.abs(x - g.sx) > 1.2 * Math.abs(y - g.sy)) {
            g.mode = 'move'; g.at0 = g.hit.c.at; g.lane = g.hit.i; this.lastVolTap = null;
            this.onMove(e);
            return;
          }
        }
        const hh = this.laneH - CLIP_TOP - CLIP_BOTTOM;
        const db = -(y - g.sy) * (DB_MAX - DB_MIN) / (hh - 8);
        g.m = clamp(g.m0 * Math.pow(10, db / 20), 0.03, 4);
        this.volDrag = { tr: g.hit.tr, m: g.m, m0: g.m0 };
        this.dirty = true;
        break;
      }
      default: break;
    }
    this.dirty = true;
  }

  onUp(e, cancelled) {
    const had = this.ptrs.delete(e.pointerId);
    if (this.pinch) { if (this.ptrs.size < 2) { this.pinch = null; this.g = null; } return; }
    const g = this.g;
    if (!had || !g || g.id !== e.pointerId) return;
    clearTimeout(g.timer);
    this.g = null;
    this.snapAt = null;
    if (g.mode === 'menu') { this.dirty = true; return; }
    if (g.mode === 'vol' && this.volDrag) {
      const pct = Math.round((g.m / g.m0 - 1) * 100);
      this.volDrag = null;
      if (pct !== 0 && !cancelled) edit(() => applyPercent(g.hit.tr, pct));
      this.dirty = true;
      return;
    }
    if (g.began) { endDrag(); this.dirty = true; return; }
    if (cancelled) return;
    const moved = Math.hypot(g.x - g.sx, g.y - g.sy);
    if (moved > 8 || g.mode === 'pan') return;
    // taps
    const hit = g.hit;
    if (hit.type === 'clip' || hit.type === 'move') { this.selectClip(hit.tr, hit.c); return; }
    if (hit.type === 'ghost') { S.sel = { track: null, clip: null }; emit('sel'); this.app.seek(this.refOf(g.sx)); return; }
    if (hit.type === 'lane') {
      if (S.sel.track === hit.tr.key && !S.sel.clip) S.sel = { track: null, clip: null };
      else S.sel = { track: hit.tr.key, clip: null };
      emit('sel');
      this.app.seek(Math.max(this.r0, this.refOf(g.sx)));
      return;
    }
    if (hit.type === 'vol') return;
    if (hit.type === 'enter' || hit.type === 'trimL' || hit.type === 'trimR' || hit.type === 'loop') return;
  }

  beginPinch() {
    if (this.g) { clearTimeout(this.g.timer); if (this.g.began) endDrag(); this.g = null; }
    this.volDrag = null;
    const [a, b] = [...this.ptrs.values()];
    this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, pps0: S.view.pps, ref: this.refOf((a.x + b.x) / 2) };
  }

  updatePinch() {
    const [a, b] = [...this.ptrs.values()];
    if (!b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const cx = (a.x + b.x) / 2;
    S.view.pps = clamp(this.pinch.pps0 * d / this.pinch.d0, 4, 800);
    S.view.t0 = this.pinch.ref - this.r0 - cx / S.view.pps;
    this.dirty = true;
  }

  /* ---------- ruler scrub ---------- */
  bindRuler() {
    const cv = this.rulerEl;
    let resume = false, active = false;
    cv.addEventListener('pointerdown', (e) => {
      if (!S.project || S.exporting) return;
      cv.setPointerCapture(e.pointerId);
      active = true;
      resume = S.playing && !S.rec;
      if (resume) this.app.pauseOnly();
      this.app.seek(Math.max(this.r0, this.refOf(this.pos(e, cv).x)), true);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!active) return;
      this.app.seek(Math.max(this.r0, this.refOf(this.pos(e, cv).x)), true);
    });
    const end = () => { if (!active) return; active = false; if (resume) this.app.resume(); };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  /* ---------- track heads ---------- */
  signature() {
    const P = S.project;
    return JSON.stringify([P.tracks.map((t) => [t.key, t.en, t.zh, t.color, t.mute, S.solo.has(t.key), Math.round(volMult(t) * 100), t.role]), S.sel.track, S.armed]);
  }

  renderHeads() {
    if (!S.project) { this.heads.innerHTML = ''; return; }
    const sig = this.signature();
    this.resize();
    if (sig === this.headSig) return;
    this.headSig = sig;
    const P = S.project;
    this.heads.innerHTML = '';
    for (const t of P.tracks) {
      const sel = S.sel.track === t.key;
      const pct = Math.round(volMult(t) * 100);
      const el = h('div', { class: 'head' + (sel ? ' sel' : ''), style: `--c:${t.color}`, 'data-key': t.key },
        h('div', { class: 'hl' }, h('b', {}, t.en), t.zh ? h('i', {}, t.zh) : null),
        h('span', { class: 'hv num' }, pct + '%'),
        h('div', { class: 'hb' },
          h('button', { class: 'mute' + (t.mute ? ' on' : ''), 'data-act': 'mute', 'aria-label': t.mute ? '取消靜音' : '靜音', html: icon(t.mute ? 'mute' : 'volume') + '<i class="led"></i>' }),
          h('button', { class: 'solo' + (S.solo.has(t.key) ? ' on' : ''), 'data-act': 'solo', 'aria-label': '獨奏', html: icon('solo') + '<i class="led"></i>' }),
          h('button', { class: 'del' + (S.armed === t.key ? ' on' : ''), 'data-act': 'del', 'aria-label': S.armed === t.key ? '再按一次刪除聲部' : '刪除聲部', html: icon('trash') + '<i class="led"></i>' })));
      this.heads.append(el);
    }
    this.heads.append(h('div', { class: 'head ghost', 'data-key': '' }, h('div', { class: 'hl' }, '新聲部')));
    this.dirty = true;
  }

  bindHeads() {
    const hd = this.heads;
    let press = null;
    hd.addEventListener('pointerdown', (e) => {
      const head = e.target.closest('.head');
      if (!head || e.target.closest('button')) return;
      press = { key: head.dataset.key, x: e.clientX, y: e.clientY, t: performance.now(), long: false };
      press.timer = setTimeout(() => {
        if (!press) return;
        press.long = true;
        if (navigator.vibrate) navigator.vibrate(12);
        if (press.key) this.app.openTrackSheet(press.key);
      }, 450);
    });
    hd.addEventListener('pointermove', (e) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) { clearTimeout(press.timer); press = null; }
    });
    const cancel = () => { if (press) clearTimeout(press.timer); press = null; };
    hd.addEventListener('pointercancel', cancel);
    let lastTap = { t: 0, key: null };
    hd.addEventListener('pointerup', () => {
      if (!press) return;
      clearTimeout(press.timer);
      const p = press; press = null;
      if (p.long) return;
      const now = performance.now();
      if (p.key && lastTap.key === p.key && now - lastTap.t < 320) {
        lastTap = { t: 0, key: null };
        S.sel = { track: p.key, clip: S.sel.clip };
        emit('sel');
        this.app.openTrackSheet(p.key);
        return;
      }
      lastTap = { t: now, key: p.key };
      if (!p.key || S.sel.track === p.key) S.sel = { track: null, clip: null };
      else S.sel = { track: p.key, clip: null };
      emit('sel');
    });
    hd.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const key = b.closest('.head').dataset.key;
      this.app.headAction(b.dataset.act, key);
    });
  }
}
export { track, selClip, trackEnter, volMult };
