// Builds a Web Audio graph for the project mix. Shared by live preview and the offline export mix.
import { C, clipEnd, clipOwn, span, trackEnter, trackGainLin, musicEnd } from './core/time.js';
import { roomImpulse, effectiveMix } from './core/mix.js';

const EQ_TYPES = { peaking: 'peaking', lowshelf: 'lowshelf', highshelf: 'highshelf' };

/**
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} o {project, media, startRef, startCtx, endRef, solo, mode:'preview'|'export', bufferFor(file, track)}
 * @returns {{sources:AudioScheduledSourceNode[], master:GainNode, dispose():void}}
 */
export function buildMix(ctx, dest, o) {
  const { project, media, startRef, startCtx, mode } = o;
  const solo = o.solo || new Set();
  const exp = mode === 'export';
  const timing = project.timing;
  const lead = timing.audio_lead ?? C.audioLead;
  const sources = [];
  const nodes = [];

  const master = ctx.createGain();
  nodes.push(master);
  // Reverb send: derived purely from the preset id (effectiveMix), rebuilt with every graph. A preset without a room
  // gets no convolver at all, so nothing from a previously selected preset can linger in the signal path.
  const room = effectiveMix(project).room;
  let wet = master;
  if (room) {
    const ir = roomImpulse(room, ctx.sampleRate);
    const buf = ctx.createBuffer(1, ir.length, ctx.sampleRate);
    buf.copyToChannel(ir, 0);
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = buf;
    master.connect(conv);
    nodes.push(conv);
    wet = conv;
  }
  if (exp) {
    wet.connect(dest);
    // song fade-out (cosine) around the music end
    const mEnd = musicEnd(project);
    const F0 = mEnd - 0.8, F1 = mEnd + 0.2;
    const curve = new Float32Array(64);
    for (let i = 0; i < 64; i++) curve[i] = 0.5 + 0.5 * Math.cos(Math.PI * (i / 63));
    const at = startCtx + (F0 - startRef);
    master.gain.setValueAtTime(1, Math.max(0, startCtx));
    if (at >= 0) master.gain.setValueCurveAtTime(curve, at, F1 - F0);
  } else {
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1; lim.knee.value = 0; lim.ratio.value = 20;
    lim.attack.value = 0.003; lim.release.value = 0.1;
    wet.connect(lim); lim.connect(dest);
    nodes.push(lim);
  }

  const anySolo = !exp && solo.size > 0;
  for (const tr of project.tracks) {
    if (tr.mute) continue;
    if (anySolo && !solo.has(tr.key)) continue;
    const clips = (tr.clips || []).filter((c) => span(c) > 0 && clipEnd(c) > startRef && (o.endRef === undefined || c.at < o.endRef));
    if (!clips.length) continue;

    const input = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = tr.hp || 80; hp.Q.value = 0.707;
    input.connect(hp);
    let node = hp;
    if (exp) {
      for (const e of tr.eq || []) {
        const f = ctx.createBiquadFilter();
        f.type = EQ_TYPES[e.type] || 'peaking';
        f.frequency.value = e.f; f.gain.value = e.g; f.Q.value = e.q || 1;
        node.connect(f); node = f;
      }
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -22; comp.ratio.value = 2.5; comp.knee.value = 6;
      comp.attack.value = 0.01; comp.release.value = 0.16;
      const mk = ctx.createGain(); mk.gain.value = Math.pow(10, 1.5 / 20);
      node.connect(comp); comp.connect(mk); node = mk;
      nodes.push(comp, mk);
    }
    const tg = ctx.createGain();
    const base = trackGainLin(tr);
    // head gate: silent until enter - audio_lead, then an 80 ms smoothstep-like opening
    const T = trackEnter(tr, timing) - lead;
    const gateStart = startCtx + (T - startRef);
    tg.gain.setValueAtTime(0, Math.max(0, startCtx));
    if (startRef >= T + C.headFade) tg.gain.setValueAtTime(base, Math.max(0, startCtx));
    else if (startRef >= T) {
      const f = (startRef - T) / C.headFade;
      tg.gain.setValueAtTime(base * f, Math.max(0, startCtx));
      tg.gain.linearRampToValueAtTime(base, startCtx + (T + C.headFade - startRef));
    } else {
      tg.gain.setValueAtTime(0, Math.max(0, gateStart));
      tg.gain.linearRampToValueAtTime(base, gateStart + C.headFade);
    }
    const pan = ctx.createStereoPanner();
    pan.pan.value = tr.pan || 0;
    node.connect(tg); tg.connect(pan); pan.connect(master);
    nodes.push(input, hp, tg, pan);

    for (const c of clips) {
      const ent = media.get(c.file);
      const buf = o.bufferFor ? o.bufferFor(c.file, tr) : ent && ent.buffer;
      if (!buf) continue;
      const loops = Math.max(1, c.loops || 1);
      const s = span(c);
      const from = Math.max(c.at, startRef);
      const own = clipOwn(c, from);
      if (own === null) continue;
      const when = startCtx + (from - startRef);
      const endCtx = startCtx + (clipEnd(c) - startRef);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      const norm = ent ? ent.norm : 1;
      const edge = C.edgeFade;
      g.gain.setValueAtTime(0, Math.max(0, when));
      g.gain.linearRampToValueAtTime(norm, Math.max(0, when) + edge);
      g.gain.setValueAtTime(norm, Math.max(0, endCtx - edge));
      g.gain.linearRampToValueAtTime(0, Math.max(0, endCtx));
      const out = Math.min(c.out, buf.duration);
      if (loops > 1) {
        src.loop = true; src.loopStart = c.in; src.loopEnd = out;
        src.start(Math.max(0, when), Math.min(own, buf.duration));
        src.stop(Math.max(0, endCtx));
      } else {
        const dur = Math.max(0.001, out - own);
        src.start(Math.max(0, when), Math.min(own, buf.duration), dur);
      }
      src.connect(g); g.connect(input);
      sources.push(src);
      nodes.push(g);
      void s;
    }
  }
  return {
    sources, master,
    dispose() {
      for (const s of sources) { try { s.stop(); } catch { /* not started */ } try { s.disconnect(); } catch { /* ignore */ } }
      for (const n of nodes) { try { n.disconnect(); } catch { /* ignore */ } }
    },
  };
}
