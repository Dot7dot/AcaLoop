// Mix presets and their pure resolution.
// Reverb "room" is described as echo taps (ms, decay) plus a diffuse tail; the audio engine turns it into an impulse response.
// Every preset below lists EVERY field explicitly (room: null means "no reverb at all"), so resolving a preset never
// depends on what was active before. Nothing here may be merged with a previous preset's values.
const ROOM_A = { gainIn: 0.85, gainOut: 0.8, tail: 0.25, taps: [[41, 0.22], [73, 0.15], [109, 0.10], [151, 0.06]] };
const ROOM_H = { gainIn: 0.8, gainOut: 0.85, tail: 1.8, taps: [[60, 0.3], [120, 0.2], [200, 0.12], [300, 0.07]] };

export const PRESETS = {
  acapella: { icon: 'wave', zh: '阿卡貝拉', en: 'Clean', mix: { lufs: -14, tp: -1.5, denoise: -30, room: ROOM_A }, tracks: { '*': { hp: 80 } } },
  lead_forward: {
    icon: 'mic', zh: '主唱突出', en: 'Lead forward', mix: { lufs: -14, tp: -1.5, denoise: -30, room: ROOM_A },
    tracks: { '*': { hp: 80 }, lead: { hp: 90, eq: [{ type: 'peaking', f: 3000, q: 1, g: 2 }] } },
  },
  bass_heavy: {
    icon: 'bass', zh: '厚低音', en: 'Bass heavy', mix: { lufs: -14, tp: -1.5, denoise: -30, room: ROOM_A },
    tracks: { '*': { hp: 100 }, bass: { hp: 40, eq: [{ type: 'lowshelf', f: 110, q: 0.7, g: 4 }] } },
  },
  dry_close: { icon: 'dry', zh: '乾聲近距離', en: 'Dry close', mix: { lufs: -14, tp: -1.5, denoise: -25, room: null }, tracks: { '*': { hp: 80 } } },
  hall: { icon: 'hall', zh: '大廳殘響', en: 'Hall', mix: { lufs: -15, tp: -1.5, denoise: -30, room: ROOM_H }, tracks: { '*': { hp: 80 } } },
};
export const PRESET_ORDER = ['acapella', 'lead_forward', 'bass_heavy', 'dry_close', 'hall'];
export const DEFAULT_PRESET = 'acapella';

const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * Pure: the complete, explicit parameter set of a preset. Unknown ids fall back to the default preset.
 * @returns {{id:string, mix:{lufs:number,tp:number,denoise:number,room:null|{gainIn:number,gainOut:number,tail:number,taps:number[][]}}, tracks:object}}
 */
export function resolvePreset(id) {
  const rid = PRESETS[id] ? id : DEFAULT_PRESET;
  const p = PRESETS[rid];
  const m = p.mix;
  const room = m.room ? { gainIn: m.room.gainIn, gainOut: m.room.gainOut, tail: m.room.tail, taps: clone(m.room.taps) } : null;
  return { id: rid, mix: { lufs: m.lufs, tp: m.tp, denoise: m.denoise, room }, tracks: clone(p.tracks) };
}

/** Pure: the mix parameters in effect for a project (always derived from its preset id, never from stale stored values). */
export function effectiveMix(project) {
  return resolvePreset(project && project.mix && project.mix.preset).mix;
}

/** Pure: per-track filter parameters of a preset for a role/key, e.g. {hp:100, eq:[...]} (eq is always an array). */
export function resolveTrackParams(id, role, key) {
  const p = resolvePreset(id);
  const out = { hp: 80, eq: [] };
  for (const sel of ['*', role, key]) {
    const o = sel && p.tracks[sel];
    if (o) { if (o.hp !== undefined) out.hp = o.hp; if (o.eq) out.eq = clone(o.eq); }
  }
  return out;
}

export const ROLES = [
  { id: 'lead', zh: '主唱', en: 'LEAD' },
  { id: 'harmony', zh: '和聲', en: 'HARMONY' },
  { id: 'bass', zh: '低音', en: 'BASS' },
  { id: 'perc', zh: '節奏', en: 'PERC' },
  { id: 'other', zh: '其他', en: 'OTHER' },
];

/** Apply the resolved preset (`*`, then role, then key) to one track; hp/eq are always reset first. */
export function applyPresetToTrack(project, track) {
  const r = resolveTrackParams(project.mix.preset, track.role, track.key);
  track.hp = r.hp;
  if (r.eq.length) track.eq = r.eq; else delete track.eq;
}

/** Set the project's preset: every mix field is replaced by the preset's explicit value (no leakage). */
export function applyMixPreset(project, id) {
  if (!PRESETS[id]) return false;
  const r = resolvePreset(id);
  project.mix = { ...project.mix, ...r.mix, preset: id };
  for (const t of project.tracks) applyPresetToTrack(project, t);
  return true;
}

/** Build a stereo-friendly impulse response (Float32Array) from an echo-tap room description. */
export function roomImpulse(room, sr, tailSec = room && room.tail !== undefined ? room.tail : 0.5, seed = 7) {
  if (!room) return null;
  const n = Math.floor(sr * (Math.max(...room.taps.map((t) => t[0])) / 1000 + tailSec));
  const ir = new Float32Array(n);
  ir[0] = room.gainIn * 1.0;
  for (const [ms, d] of room.taps) {
    const i = Math.floor((ms / 1000) * sr);
    if (i < n) ir[i] += room.gainOut * d * 2.2;
  }
  // soft diffuse tail (deterministic noise) so echoes do not sound metallic
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const start = Math.floor(sr * 0.03);
  for (let i = start; i < n; i++) {
    const t = (i - start) / sr;
    ir[i] += rnd() * 0.05 * room.gainOut * Math.exp(-t / (tailSec / 3));
  }
  return ir;
}
