// Timeline: ruler, lanes (canvas), track heads (DOM) and touch gestures.
import { S, edit, beginDrag, touch, endDrag, on, emit, track, selClip } from '../state.js';
import { media } from '../media.js';
import { C, r4, clamp, clipEnd, clipLen, span, trackEnter, trackGainLin, volMult, applyPercent, pctBetween, fmtPct, beatGrid, musicEnd } from '../core/time.js';
import { hasBars, barLines, barIndexAt, barStart, gridLevel, gridTargets, seekLimit } from '../core/bars.js';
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
const AXIS_LOCK = 10;      // px of one-finger movement after which the gesture locks to one axis
const PINCH_MIN = 24;      // px of finger-distance change before a two-finger gesture may zoom
const BAR_BAND = 24;       // top part of the ruler (px) that shows bar numbers and selects bars; the rest (>= 34 px) always scrubs
const FREE_MS = 250;       // stationary hold on a selected clip that arms free (two-axis) move; the menu still waits for LONG_PRESS_MS
const HEAD_GRAB = 24;      // px around the playhead triangle that always grab it, even inside the bar band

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
    this.rect = null;
    this.lockTouch = false;
    this.zoomReq = null; this.zoomRaf = 0;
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
    const P = S.project, bars = hasBars(P.tempo);
    this.barLabels = []; // bar numbers drawn this frame (read by the e2e tests)
    const num = getComputedStyle(document.body).getPropertyValue('--font-num') || 'sans-serif';
    c.textBaseline = 'top'; c.strokeStyle = k.lineStrong; c.lineWidth = 1;
    if (bars) {
      const lv = gridLevel(P.tempo, pps);
      const r = S.range;
      if (r) { // selected bar range
        const x1 = this.xOf(r.a), x2 = this.xOf(r.b);
        c.fillStyle = rgba(k.accent, 0.2); c.fillRect(x1, 0, x2 - x1, BAR_BAND);
        c.fillStyle = k.accent; c.fillRect(x1, BAR_BAND - 2, x2 - x1, 2);
      }
      if (lv.showBeats) {
        c.strokeStyle = k.lineStrong;
        for (const b of beatGrid(P.tempo, this.refOf(0), this.refOf(w), 3000)) {
          if (b.bar) continue;
          const x = Math.round(this.xOf(b.t)) + 0.5;
          c.beginPath(); c.moveTo(x, BAR_BAND - 7); c.lineTo(x, BAR_BAND); c.stroke();
        }
      }
      c.font = `700 11px ${num}`;
      for (const b of barLines(P.tempo, this.refOf(0), this.refOf(w), 3000)) {
        const x = Math.round(this.xOf(b.t)) + 0.5;
        c.strokeStyle = k.dim; c.globalAlpha = 0.55;
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, BAR_BAND); c.stroke();
        c.globalAlpha = 1;
        if (b.n % lv.labelEvery === 0) {
          const inR = r && b.n >= r.n0 && b.n <= r.n1;
          c.fillStyle = inR ? k.text : k.dim;
          c.fillText(String(b.number), x + 4, 6);
          this.barLabels.push(b.number);
        }
      }
      // time ticks live in the lower band: seconds, smaller and lighter
      c.font = `600 9px ${num}`; c.fillStyle = k.off; c.strokeStyle = k.lineStrong;
      for (let t = Math.max(0, Math.ceil(t0 / step) * step); t <= t1; t += step) {
        const x = Math.round((t - t0) * pps) + 0.5;
        c.beginPath(); c.moveTo(x, BAR_BAND + 2); c.lineTo(x, hh); c.stroke();
        c.fillText((step < 1 ? t.toFixed(1) : String(Math.round(t))) + 's', x + 3, BAR_BAND + 3);
      }
      c.strokeStyle = k.line; c.beginPath(); c.moveTo(0, BAR_BAND + 0.5); c.lineTo(w, BAR_BAND + 0.5); c.stroke();
    } else {
      c.font = `600 10px ${num}`; c.fillStyle = k.dim;
      for (let t = Math.max(0, Math.ceil(t0 / step) * step); t <= t1; t += step) {
        const x = Math.round((t - t0) * pps) + 0.5;
        c.beginPath(); c.moveTo(x, hh * 0.55); c.lineTo(x, hh); c.stroke();
        c.fillText(step < 1 ? t.toFixed(1) : String(Math.round(t)), x + 3, 4);
      }
    }
    // playhead marker
    const px = this.xOf(S.playhead);
    if (px >= -8 && px <= w + 8) {
      c.fillStyle = k.rec;
      c.beginPath(); c.moveTo(px - 9, 0); c.lineTo(px + 9, 0); c.lineTo(px, 15); c.closePath(); c.fill();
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
    if (hasBars(P.tempo)) {
      const lv = gridLevel(P.tempo, S.view.pps);
      const from = this.refOf(0), to = this.refOf(w), gh = n * lh;
      // subtle alternating bar shading (every second bar)
      c.fillStyle = rgba(k.dim, 0.06);
      const d = 60 / P.tempo.bpm * (P.tempo.beatsPerBar || P.tempo.beats || 4);
      for (const b of barLines(P.tempo, from - d, to, 3000)) {
        if (b.n % 2 !== 1) continue;
        const x1 = this.xOf(b.t), x2 = this.xOf(b.t + d);
        c.fillRect(x1, 0, x2 - x1, gh);
      }
      if (lv.showBeats) {
        c.strokeStyle = k.line;
        for (const b of beatGrid(P.tempo, from, to, 3000)) {
          if (b.bar) continue;
          const x = Math.round(this.xOf(b.t)) + 0.5;
          c.beginPath(); c.moveTo(x, 0); c.lineTo(x, gh); c.stroke();
        }
      }
      c.strokeStyle = rgba(k.dim, 0.4);
      for (const b of barLines(P.tempo, from, to, 3000)) {
        const x = Math.round(this.xOf(b.t)) + 0.5;
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, gh); c.stroke();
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
    // selected bar range
    if (S.range && hasBars(P.tempo)) {
      const x1 = this.xOf(S.range.a), x2 = this.xOf(S.range.b);
      c.fillStyle = rgba(k.accent, 0.12); c.fillRect(x1, 0, x2 - x1, n * lh);
      c.fillStyle = rgba(k.accent, 0.7);
      c.fillRect(Math.round(x1), 0, 1.5, n * lh); c.fillRect(Math.round(x2) - 1, 0, 1.5, n * lh);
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
    const lifted = this.g && this.g.free && this.g.mode === 'move' && this.g.hit.c === cl;
    if (lifted) { c.save(); c.shadowColor = rgba(k.accent, 0.8); c.shadowBlur = 12; path(); c.lineWidth = 3; c.strokeStyle = k.accent; c.stroke(); c.restore(); }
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

  /* ---------- gestures: lanes ----------
   * Axis lock: the lanes canvas uses touch-action: pan-y, so the browser scrolls the track list natively for
   * vertical swipes (it then sends pointercancel and we never see them). Horizontal one-finger drags pan time;
   * a two-finger gesture zooms only when the finger distance clearly dominates the centroid movement.
   * Pointer coordinates use a rect measured once per press, so move handlers never force layout. */
  pos(e, el = this.lanesEl) {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Song time for a canvas x, limited to what the playhead may be moved to by hand. */
  seekRef(x) { return clamp(this.refOf(x), this.r0, seekLimit(S.project)); }

  /** Position relative to the rect cached at pointerdown (no layout read). */
  posC(e) { return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top }; }

  bindLanes() {
    const cv = this.lanesEl;
    cv.addEventListener('pointerdown', (e) => this.onDown(e));
    cv.addEventListener('pointermove', (e) => this.onMove(e));
    cv.addEventListener('pointerup', (e) => this.onUp(e, false));
    cv.addEventListener('pointercancel', (e) => this.onUp(e, true));
    // touches that start on an edit target (selected clip, handles, volume line, entry diamond) must not scroll
    // the list: preventDefault on touchstart is the per-touch equivalent of touch-action: none
    cv.addEventListener('touchstart', (e) => { if (this.lockTouch && e.cancelable) e.preventDefault(); }, { passive: false });
    this.tmLock = (e) => { if (this.pinch && this.pinch.mode === 'zoom' && e.cancelable) e.preventDefault(); };
    // a selected clip starts as pan-y (native vertical scroll); once it is being moved, or armed for free move by a
    // short hold, the rest of the touch must not scroll the list
    cv.addEventListener('touchmove', (e) => {
      const g = this.g;
      if (g && g.mode === 'move' && (g.free || g.began) && e.cancelable) e.preventDefault();
    }, { passive: false });
    const wheel = (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.002), e.offsetX); } // trackpad pinch = ctrl+wheel
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); S.view.t0 += (e.deltaX || e.deltaY) / S.view.pps; this.dirty = true; }
      // plain vertical wheel is left to the browser: it scrolls the track list
    };
    cv.addEventListener('wheel', wheel, { passive: false });
    this.rulerEl.addEventListener('wheel', wheel, { passive: false });
  }

  onDown(e) {
    if (!S.project || S.exporting) return;
    if (e.pointerType === 'mouse' && e.button === 2) { // right click = long press on desktop
      const { x, y } = this.pos(e);
      this.openMenuFor(this.hit(x, y), x, e.clientX, e.clientY);
      return;
    }
    this.lanesEl.setPointerCapture(e.pointerId);
    this.rect = this.lanesEl.getBoundingClientRect(); // the only layout read of the gesture
    this.lockTouch = false;
    const { x, y } = this.posC(e);
    this.ptrs.set(e.pointerId, { x, y });
    if (this.ptrs.size === 2) { this.beginPinch(); return; }
    if (this.ptrs.size > 2) return;
    const hit = this.hit(x, y);
    const g = { id: e.pointerId, hit, sx: x, sy: y, x, y, t: performance.now(), mode: 'pending', began: false, touch: e.pointerType !== 'mouse' };
    this.g = g;
    const c = hit.c;
    switch (hit.type) {
      case 'enter': g.mode = 'enter'; g.e0 = trackEnter(hit.tr, S.project.timing); break;
      case 'trimL': g.mode = 'trimL'; g.in0 = c.in; g.at0 = c.at; break;
      case 'trimR': g.mode = 'trimR'; g.out0 = c.out; g.at0 = c.at; break;
      case 'loop': g.mode = 'loop'; break;
      case 'move':
        // clip body: starts as pan-y so a vertical swipe scrolls natively; horizontal drag moves; a 250 ms hold arms free move
        g.mode = 'move'; g.at0 = c.at; g.lane = hit.i; g.free = !g.touch;
        this.armLongPress(g);
        if (g.touch) g.freeTimer = setTimeout(() => this.armFree(g), FREE_MS);
        break;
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
        // an unselected clip: tap selects, a stationary long press opens the menu, a drag pans / scrolls
        g.mode = 'clipPending';
        this.armLongPress(g);
        break;
      case 'lane': case 'ghost':
        g.mode = 'pending';
        this.armLongPress(g);
        break;
      default: g.mode = 'pending';
    }
    this.lockTouch = ['enter', 'trimL', 'trimR', 'loop', 'vol'].includes(g.mode); // precise targets only; the clip body stays pan-y
  }

  armLongPress(g) { g.timer = setTimeout(() => this.longPress(g), LONG_PRESS_MS); }

  /** A short stationary hold on a selected clip: lift it so the next movement drags it in both axes. */
  armFree(g) {
    if (this.g !== g || g.mode !== 'move' || g.began || this.pinch) return;
    if (Math.hypot(g.x - g.sx, g.y - g.sy) >= SLOP) return;
    g.free = true;
    if (navigator.vibrate) navigator.vibrate(6);
    this.dirty = true;
  }

  /** A press that stayed put for LONG_PRESS_MS: select the target and open its context menu. */
  longPress(g) {
    if (this.g !== g || g.began || this.pinch) return;
    if (!['pending', 'clipPending', 'move', 'vol'].includes(g.mode) || g.decided) return;
    clearTimeout(g.freeTimer);
    if (Math.hypot(g.x - g.sx, g.y - g.sy) >= SLOP) return;
    g.mode = 'menu';
    if (navigator.vibrate) navigator.vibrate(10);
    this.openMenuFor(g.hit, g.sx, this.rect.left + g.x, this.rect.top + g.y);
    this.dirty = true;
  }

  /** Select what was pressed and show the matching menu at viewport position (cx, cy). */
  openMenuFor(hit, sx, cx, cy) {
    const at = Math.max(this.r0, this.refOf(sx));
    const R = S.range;
    // inside a selected bar range the range menu wins (selection is left alone: it picks the tracks acted on)
    if (R && hasBars(S.project.tempo) && at >= R.a && at < R.b && ['clip', 'move', 'vol', 'lane', 'ghost'].includes(hit.type)) {
      this.app.rangeMenu(cx, cy, { trackKey: hit.tr ? hit.tr.key : null, at });
      return;
    }
    if (hit.type === 'clip' || hit.type === 'move' || hit.type === 'vol') {
      this.selectClip(hit.tr, hit.c);
      this.app.clipMenu(cx, cy, hit.tr, hit.c);
    } else if (hit.type === 'lane') {
      S.sel = { track: hit.tr.key, clip: null }; emit('sel');
      this.app.laneMenu(cx, cy, { trackKey: hit.tr.key, at });
    } else if (hit.type === 'ghost') {
      S.sel = { track: null, clip: null }; emit('sel');
      this.app.laneMenu(cx, cy, { trackKey: null, at });
    }
  }

  selectClip(tr, c) { S.sel = { track: tr.key, clip: c.id }; emit('sel'); }

  onMove(e) {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    const { x, y } = this.posC(e);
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
        if (moved > AXIS_LOCK) {
          clearTimeout(g.timer);
          // lock the axis once: mostly horizontal pans time, mostly vertical is a list scroll (never both)
          g.mode = Math.abs(x - g.sx) >= Math.abs(y - g.sy) ? 'pan' : 'vscroll';
          if (g.mode === 'pan') { S.view.t0 -= (x - g.sx) / S.view.pps; this.dirty = true; }
        }
        return;
      case 'vscroll':
        // touch: the browser scrolls natively (we usually get pointercancel); a mouse drag is emulated
        if (!g.touch) this.scroll.scrollTop -= (y - py);
        return;
      case 'pan':
        S.view.t0 -= (x - px) / S.view.pps;
        this.dirty = true;
        return;
      case 'move': {
        if (!g.free && !g.began) {
          // touch on the clip body: decide by axis after AXIS_LOCK px. Vertical = native list scroll (the browser
          // sends pointercancel; a mouse never gets here), horizontal = move the clip
          if (moved < AXIS_LOCK) break;
          if (Math.abs(y - g.sy) > Math.abs(x - g.sx)) { clearTimeout(g.timer); clearTimeout(g.freeTimer); g.mode = 'vscroll'; return; }
        }
        if (moved < SLOP && !g.began) break;
        clearTimeout(g.timer); clearTimeout(g.freeTimer);
        ensure();
        const c = g.hit.c, len = clipLen(c);
        let at = g.at0 + dx;
        this.snapAt = null;
        if (S.snap) {
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: gridTargets(P.tempo, at - 5, at + len + 5, S.view.pps) });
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
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: gridTargets(P.tempo, g.at0 + d - 5, g.at0 + d + 5, S.view.pps) });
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
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: c.id, beats: gridTargets(P.tempo, edge - 5, edge + 5, S.view.pps) });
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
          const targets = snapTargets({ playhead: S.playhead, r0: this.r0, tracks: P.tracks, skipClipId: null, beats: gridTargets(P.tempo, v - 5, v + 5, S.view.pps) });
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
            g.mode = 'move'; g.free = true; g.at0 = g.hit.c.at; g.lane = g.hit.i; this.lastVolTap = null;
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
    if (this.pinch) { if (this.ptrs.size < 2) this.endPinch(); return; }
    const g = this.g;
    if (!had || !g || g.id !== e.pointerId) return;
    clearTimeout(g.timer); clearTimeout(g.freeTimer);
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
    if (moved > 8 || g.mode === 'pan' || g.mode === 'vscroll') return;
    // taps
    const hit = g.hit;
    if (hit.type === 'clip' || hit.type === 'move') { this.selectClip(hit.tr, hit.c); return; }
    if (hit.type === 'ghost') { S.sel = { track: null, clip: null }; emit('sel'); this.app.seek(this.seekRef(g.sx)); return; }
    if (hit.type === 'lane') {
      if (S.sel.track === hit.tr.key && !S.sel.clip) S.sel = { track: null, clip: null };
      else S.sel = { track: hit.tr.key, clip: null };
      emit('sel');
      this.app.seek(this.seekRef(g.sx));
      return;
    }
    if (hit.type === 'vol') return;
    if (hit.type === 'enter' || hit.type === 'trimL' || hit.type === 'trimR' || hit.type === 'loop') return;
  }

  beginPinch() {
    if (this.g) { clearTimeout(this.g.timer); clearTimeout(this.g.freeTimer); if (this.g.began) endDrag(); this.g = null; }
    this.volDrag = null;
    this.lockTouch = false;
    const [a, b] = [...this.ptrs.values()];
    this.pinch = { mode: 'undecided', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx0: (a.x + b.x) / 2, cy0: (a.y + b.y) / 2, lcx: (a.x + b.x) / 2, lcy: (a.y + b.y) / 2, pps0: S.view.pps, ref: 0 };
    this.lanesEl.addEventListener('touchmove', this.tmLock, { passive: false });
  }

  endPinch() {
    this.pinch = null; this.g = null;
    this.lanesEl.removeEventListener('touchmove', this.tmLock);
  }

  /**
   * Two fingers: zoom only when the change in finger distance is both > PINCH_MIN px and larger than the
   * centroid translation. Otherwise it is a two-finger drag: vertical movement is left to native scrolling
   * (never zooms), horizontal movement pans time.
   */
  updatePinch() {
    const pc = this.pinch;
    const [a, b] = [...this.ptrs.values()];
    if (!b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    if (pc.mode === 'undecided') {
      const dd = Math.abs(d - pc.d0), dc = Math.hypot(cx - pc.cx0, cy - pc.cy0);
      if (dd > PINCH_MIN && dd > dc) {
        // rebase so the zoom starts smoothly from the current spread
        pc.mode = 'zoom'; pc.d0 = d; pc.pps0 = S.view.pps; pc.ref = this.refOf(cx);
      } else if (dc > PINCH_MIN && dc >= dd) pc.mode = 'drag';
      if (pc.mode === 'drag') { this.twoFingerPan(cx, cy); return; }
      pc.lcx = cx; pc.lcy = cy;
      return;
    }
    if (pc.mode === 'zoom') {
      this.queueZoom(pc.pps0 * d / pc.d0, pc.ref, cx);
      pc.lcx = cx; pc.lcy = cy;
    } else this.twoFingerPan(cx, cy);
  }

  /** Two-finger drag: horizontal part pans time, vertical part scrolls the list (when the browser has not already). */
  twoFingerPan(cx, cy) {
    const pc = this.pinch;
    S.view.t0 -= (cx - pc.lcx) / S.view.pps;
    if (cy !== pc.lcy) this.scroll.scrollTop -= cy - pc.lcy;
    pc.lcx = cx; pc.lcy = cy;
    this.dirty = true;
  }

  /** Apply the latest zoom once per animation frame and redraw immediately (no extra frame of latency). */
  queueZoom(pps, ref, cx) {
    this.zoomReq = { pps, ref, cx };
    if (this.zoomRaf) return;
    this.zoomRaf = requestAnimationFrame(() => {
      this.zoomRaf = 0;
      const z = this.zoomReq; this.zoomReq = null;
      if (!z || !S.project) return;
      S.view.pps = clamp(z.pps, 4, 800);
      S.view.t0 = z.ref - this.r0 - z.cx / S.view.pps;
      this.draw();
    });
  }

  /* ---------- ruler: scrub + bar range ---------- */
  bindRuler() {
    const cv = this.rulerEl;
    let resume = false, mode = null, rect = null, down = null, timer = 0;
    const xy = (e) => ({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    const barAt = (x) => barIndexAt(S.project.tempo, this.refOf(x));
    const seekTo = (x) => this.app.seek(this.seekRef(x), true);
    /** Long press on a bar number: select that bar (when it is not already in the range) and open the range menu. */
    const barMenu = (d, cx, cy) => {
      if (d.n < 0) return;
      const r = S.range;
      if (!r || d.n < r.n0 || d.n > r.n1) this.app.setRange(d.n, d.n);
      d.menu = true;
      if (navigator.vibrate) navigator.vibrate(10);
      this.app.rangeMenu(cx, cy, { trackKey: S.sel.track, at: Math.max(this.r0, barStart(S.project.tempo, d.n)) });
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!S.project || S.exporting) return;
      cv.setPointerCapture(e.pointerId);
      rect = cv.getBoundingClientRect();
      const { x, y } = xy(e);
      const grabHead = Math.abs(x - this.xOf(S.playhead)) <= HEAD_GRAB && y < BAR_BAND + 8;
      if (hasBars(S.project.tempo) && y < BAR_BAND && !grabHead) {
        // bar band: tap selects / extends, dragging sweeps a range, a long press opens the range menu
        mode = 'bar'; down = { n: barAt(x), x, y, cx: e.clientX, cy: e.clientY, swept: false, menu: false };
        const d = down;
        timer = setTimeout(() => { if (mode === 'bar' && down === d && !d.swept) barMenu(d, d.cx, d.cy); }, LONG_PRESS_MS);
        return;
      }
      // scrub band (everything below the bar numbers) and the playhead head itself: always scrubs
      mode = 'scrub';
      resume = S.playing && !S.rec;
      if (resume) this.app.pauseOnly();
      seekTo(x);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!mode) return;
      const { x, y } = xy(e);
      if (mode === 'scrub') { seekTo(x); return; }
      if (down.menu) return;
      if (!down.swept && Math.hypot(x - down.x, y - down.y) < SLOP) return;
      down.swept = true; clearTimeout(timer);
      if (down.n >= 0) this.app.setRange(down.n, Math.max(0, barAt(x)));
    });
    const end = (e, cancelled) => {
      if (!mode) return;
      const m = mode; mode = null;
      clearTimeout(timer);
      if (m === 'scrub') { if (resume) this.app.resume(); return; }
      if (cancelled || down.swept || down.menu) return;
      const n = down.n, r = S.range;
      if (n < 0) this.app.clearRange();
      else if (!r) this.app.setRange(n, n);
      else if (n >= r.n0 && n <= r.n1) { if (r.n0 === r.n1) this.app.clearRange(); else this.app.setRange(n, n); }
      else this.app.setRange(Math.min(r.n0, n), Math.max(r.n1, n));
    };
    cv.addEventListener('pointerup', (e) => end(e, false));
    cv.addEventListener('pointercancel', (e) => end(e, true));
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
