// Project schema v2 (adapted from the desktop project.json). Pure functions only.
import { LAYOUTS, THEMES, assignSlots } from './layout.js';
import { resolvePreset, applyPresetToTrack } from './mix.js';
import { C, mkClip, newId } from './time.js';

export const SCHEMA_V = 2;
export const DENOISE_IDS = ['off', 'light', 'medium', 'strong'];

export function newProject({ title = '', artist = '', layout = 'grid_lead', id } = {}) {
  const p = {
    v: SCHEMA_V,
    id: id || newId('p_', Math.random) + Date.now().toString(36),
    title, artist,
    created: Date.now(), updated: Date.now(),
    canvas: { w: 1080, h: 1920, fps: C.fps },
    work_size: [720, 1280],
    theme_name: 'night',
    theme: { ...THEMES.night },
    layout: { ...LAYOUTS[layout] },
    timing: { r0: 0, anim: C.anim, audio_lead: C.audioLead, end_card: C.endCard, music_end: null },
    mix: { preset: 'acapella', ...resolvePreset('acapella').mix },
    tempo: { bpm: 0, beats: 4, beatsPerBar: 4, anchor: 0 },
    texts: {
      counter_label: 'VOICES 聲部',
      opening_time: [0.2, 0.5, 1.3, 1.7],
      tile: ['A CAPPELLA COVER', '{title}', '{artist}', '一人多聲部 · 阿卡貝拉'],
      opening: ['{title}', 'A CAPPELLA COVER · 阿卡貝拉翻唱'],
      end: ['謝謝收聽', 'THANKS FOR LISTENING', '{title} - {artist} (cover)'],
    },
    tracks: [],
    renders: [],
  };
  return p;
}

/** Fill every missing default; migrate v1 style tracks (file/off) into clips. */
export function normalize(p, durOf = () => 0) {
  const d = newProject({ id: p.id });
  p.v = SCHEMA_V;
  p.canvas = { ...d.canvas, ...(p.canvas || {}) };
  p.work_size = p.work_size || d.work_size;
  p.theme = { ...THEMES.night, ...(p.theme || {}) };
  p.layout = { ...(LAYOUTS[p.layout?.template] || LAYOUTS.grid_lead), ...(p.layout || {}) };
  p.timing = { ...d.timing, ...(p.timing || {}) };
  p.mix = { ...d.mix, ...(p.mix || {}) };
  // the stored mix always mirrors its preset (older saves may hold stale or partial values)
  { const r = resolvePreset(p.mix.preset); p.mix = { ...p.mix, ...r.mix, preset: r.id }; }
  const old = p.tempo || {};
  p.tempo = { ...d.tempo, ...old };
  // beatsPerBar was introduced after `beats`: older projects only have `beats`; keep the two in step
  p.tempo.beatsPerBar = Math.max(1, Math.round(old.beatsPerBar || old.beats || 4));
  p.tempo.beats = p.tempo.beatsPerBar;
  p.texts = { ...d.texts, ...(p.texts || {}) };
  p.renders = p.renders || [];
  p.title = p.title || '';
  p.artist = p.artist || '';
  p.tracks = p.tracks || [];
  for (const t of p.tracks) {
    if (!t.clips && t.file) {
      const dur = durOf(t.file) || 0;
      const gs = (p.group_shift && p.group_shift[t.group]) || 0;
      t.clips = [mkClip(t.file, 0, dur, -((t.off || 0) + gs))];
    }
    t.clips = (t.clips || []).map((c) => ({ id: c.id || newId('c'), loops: 1, ...c }));
    t.vol = t.vol || [];
    t.vol_history = t.vol_history || [];
    t.gain_db = t.gain_db || 0;
    t.pan = t.pan || 0;
    t.mute = !!t.mute;
    if (!DENOISE_IDS.includes(t.denoise)) t.denoise = 'off'; // schema v2 -> existing projects stay untouched
    if (t.enter === undefined) t.enter = null;
    if (t.hp === undefined) applyPresetToTrack(p, t);
  }
  assignSlots(p);
  return p;
}

export function addTrack(p) {
  let n = p.tracks.length + 1;
  const keys = new Set(p.tracks.map((t) => t.key));
  while (keys.has('v' + n)) n++;
  const t = {
    key: 'v' + n, en: 'VOICE ' + (p.tracks.length + 1), zh: '', color: null, slot: null, role: '',
    enter: null, clips: [], gain_db: 0, vol: [], vol_history: [], pan: 0, mute: false, denoise: 'off',
  };
  p.tracks.push(t);
  assignSlots(p);
  applyPresetToTrack(p, t);
  return t;
}

export function removeTrack(p, key) {
  const i = p.tracks.findIndex((t) => t.key === key);
  if (i < 0) return null;
  const [t] = p.tracks.splice(i, 1);
  if (p.lead_key === key) delete p.lead_key;
  if (t.slot === 'lead' && p.layout.lead && p.tracks.length) {
    // promote the earliest remaining voice so the layout keeps a lead
    const next = p.tracks.find((x) => x.slot !== null) || p.tracks[0];
    next.slot = 'lead';
    if (!next.role || next.role === 'harmony') next.role = 'lead';
  }
  assignSlots(p);
  return t;
}

export function mediaFiles(p) {
  const s = new Set();
  for (const t of p.tracks) for (const c of t.clips) s.add(c.file);
  return s;
}
