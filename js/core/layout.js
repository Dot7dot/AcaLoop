// Grid geometry, slot assignment, pop-in animation and face crop (port of v1 render.py math).
import { C, clamp, trackEnter, musicEnd, r4 } from './time.js';

export const LAYOUTS = {
  grid_lead: { template: 'grid_lead', cols: 3, rows: 4, margin: 12, radius: 30, lead: [0, 0, 2, 2], tile: [0, 2] },
  grid: { template: 'grid', cols: 2, rows: 4, margin: 12, radius: 30, lead: null, tile: null },
};
export const VOICE_COLORS = ['#7FB5FF', '#F2C879', '#E58FA8', '#8FD6B0', '#B79CF0', '#F0A070', '#6FD0D8', '#C9D67A'];
export const WORK = [720, 1280];

export const THEMES = {
  night: { bg: [20, 21, 26], accent: [242, 200, 121], tile_bg: [30, 32, 40], text: [232, 234, 240], muted: [138, 144, 160], placeholder: [27, 29, 36] },
  rose: { bg: [22, 12, 17], accent: [255, 92, 138], tile_bg: [40, 20, 30], text: [255, 240, 244], muted: [230, 190, 205], placeholder: [34, 20, 27] },
  blush: { bg: [247, 225, 215], accent: [217, 112, 126], tile_bg: [255, 255, 255], text: [74, 87, 89], muted: [126, 139, 140], placeholder: [235, 213, 203] },
};

export function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const easeIO = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
export const easeBack = (u, s = 1.8) => 1 + (s + 1) * Math.pow(u - 1, 3) + s * Math.pow(u - 1, 2);

export function fade(t, a, b, c, d) {
  if (t <= a || t >= d) return 0;
  if (t < b) return (t - a) / (b - a);
  if (t <= c) return 1;
  return (d - t) / (d - c);
}

export function geometry(project) {
  const { w: W, h: H } = project.canvas;
  const L = project.layout;
  const M = L.margin, R = L.radius;
  const CW = (W - (L.cols + 1) * M) / L.cols;
  const CH = (H - (L.rows + 1) * M) / L.rows;
  const cell = (r, c, rs = 1, cs = 1) => [M + c * (CW + M), M + r * (CH + M), cs * CW + (cs - 1) * M, rs * CH + (rs - 1) * M];
  return { W, H, M, R, CW, CH, cell };
}

/** Free grid cells (row-major), excluding the lead block and the title tile. */
export function gridCells(layout) {
  const out = [];
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const L = layout.lead;
      if (L && r >= L[0] && r < L[0] + L[2] && c >= L[1] && c < L[1] + L[3]) continue;
      const T = layout.tile;
      if (T && r === T[0] && c === T[1]) continue;
      out.push([r, c]);
    }
  }
  return out;
}

export const maxVoices = (layout) => gridCells(layout).length + (layout.lead ? 1 : 0);

const sameCell = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

/** Fill color / label / slot / role for every track (idempotent). */
export function assignSlots(project) {
  const L = project.layout;
  const free = gridCells(L);
  const taken = [];
  for (const t of project.tracks) {
    if (Array.isArray(t.slot)) taken.push(t.slot);
  }
  let freeCells = free.filter((c) => !taken.some((s) => sameCell(s, c)));
  let leadTaken = project.tracks.some((t) => t.slot === 'lead') && !!L.lead;
  if (L.lead && !leadTaken && project.lead_key) {
    const cand = project.tracks.find((t) => t.key === project.lead_key && (t.slot === null || t.slot === undefined));
    if (cand) { cand.slot = 'lead'; leadTaken = true; }
  }
  project.tracks.forEach((t, i) => {
    if (!t.color) t.color = VOICE_COLORS[i % VOICE_COLORS.length];
    if (!t.en) t.en = String(t.key || 'v' + (i + 1)).toUpperCase();
    if (t.zh === undefined) t.zh = '';
    if (t.slot === 'lead' && !L.lead) t.slot = null;
    if (t.slot === undefined || t.slot === null) {
      if (L.lead && !leadTaken) { t.slot = 'lead'; leadTaken = true; }
      else t.slot = freeCells.length ? freeCells.shift() : null;
    }
    if (t.slot === 'lead' && !t.role) t.role = 'lead';
  });
  const ld = project.tracks.find((t) => t.slot === 'lead');
  if (ld && (!project.lead_key || !project.tracks.some((t) => t.key === project.lead_key))) project.lead_key = ld.key;
}

export function leadTrack(project) {
  return project.tracks.find((t) => t.slot === 'lead') || null;
}

/** Make `key` the lead; the old lead takes over the new lead's former cell. */
export function setLead(project, key) {
  if (!project.layout.lead) return false;
  const nl = project.tracks.find((t) => t.key === key);
  if (!nl || nl.slot === 'lead') return false;
  const old = leadTrack(project);
  const former = nl.slot;
  project.lead_key = key;
  nl.slot = 'lead';
  nl.role = 'lead';
  if (old) {
    old.slot = former;
    if (old.role === 'lead') old.role = 'harmony';
  }
  assignSlots(project);
  return true;
}

/** Switch grid template; the current lead stays the lead where the layout has one. */
export function applyLayout(project, name) {
  const tpl = LAYOUTS[name];
  if (!tpl) return;
  const lead = project.tracks.find((t) => t.key === project.lead_key) || leadTrack(project);
  project.layout = { ...tpl };
  for (const t of project.tracks) t.slot = null;
  if (lead && tpl.lead) lead.slot = 'lead';
  assignSlots(project);
}

export function cropBox(face, w, h, SW = WORK[0], SH = WORK[1]) {
  const f = face || [SW / 2, SH * 0.4, SH * 0.3];
  const [fx, fy, fh] = f;
  const a = w / h;
  const ch = Math.min(SH, SW / a, Math.max(fh * 2.2, h * 0.67));
  const cw = ch * a;
  const cx = clamp(fx, cw / 2, SW - cw / 2);
  const cy = clamp(fy + 0.10 * ch, ch / 2, SH - ch / 2);
  return [Math.max(0, cx - cw / 2), Math.max(0, cy - ch / 2), Math.min(SW, cx + cw / 2), Math.min(SH, cy + ch / 2)];
}

/** Map a 720x1280 work-frame box to source-pixel coordinates of a vw x vh video (cover-fit then crop). */
export function workToSource(box, vw, vh, SW = WORK[0], SH = WORK[1]) {
  const k = Math.max(SW / vw, SH / vh);
  const ox = (vw - SW / k) / 2;
  const oy = (vh - SH / k) / 2;
  return [ox + box[0] / k, oy + box[1] / k, (box[2] - box[0]) / k, (box[3] - box[1]) / k];
}

export function visibleTracks(project) {
  return project.tracks.filter((t) => t.slot !== null && t.slot !== undefined);
}

/** Everything the renderer needs for a given song time. */
export function computeFrame(project, ref) {
  const G = geometry(project);
  const { W, H, R } = G;
  const L = project.layout;
  const timing = project.timing;
  const anim = timing.anim ?? C.anim;
  const vis = visibleTracks(project);
  const lead = L.lead ? vis.find((t) => t.slot === 'lead') : null;
  const voices = vis.filter((t) => t !== lead)
    .map((t, i) => ({ t, i, e: trackEnter(t, timing) }))
    .sort((a, b) => a.e - b.e || a.i - b.i);
  const mEnd = musicEnd(project);
  let e0 = 1;
  if (L.lead) {
    const first = voices.length ? voices[0].e - anim : mEnd - anim;
    e0 = easeIO(clamp((ref - first) / anim, 0, 1));
  }
  const ga = L.lead ? e0 : 1;
  const out = { W, H, R, e0, ga, lead: null, voices: [], placeholders: [], tile: null, musicEnd: mEnd, order: voices.map((v) => v.t.key) };
  if (lead) {
    const lr = G.cell(...L.lead);
    const rect = [lr[0] * e0, lr[1] * e0, W + (lr[2] - W) * e0, H + (lr[3] - H) * e0];
    out.lead = { track: lead, rect, radius: R * e0, alpha: 1 };
  }
  let live = lead ? 1 : 0;
  for (const v of voices) {
    const cr = G.cell(v.t.slot[0], v.t.slot[1]);
    const st = v.e - anim;
    if (ref < st) { out.placeholders.push(cr); continue; }
    const u = Math.min(1, (ref - st) / anim);
    const s = 0.5 + 0.5 * easeBack(u);
    const rect = [cr[0] + cr[2] * (1 - s) / 2, cr[1] + cr[3] * (1 - s) / 2, cr[2] * s, cr[3] * s];
    const alpha = Math.min(1, 2.5 * u);
    if (alpha >= 1) live++;
    else out.placeholders.push(cr);
    out.voices.push({ track: v.t, rect, alpha, radius: R });
  }
  if (L.tile) out.tile = { rect: G.cell(...L.tile), count: live, total: vis.length };
  return out;
}

export function expandText(s, project) {
  return String(s ?? '').replace(/\{title\}/g, project.title || '').replace(/\{artist\}/g, project.artist || '');
}

export { r4 };
