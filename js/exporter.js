// On-device export: offline audio mix (+ loudness normalisation) then a real-time canvas capture.
import { getCtx, resumeCtx } from './audio.js';
import { buildMix } from './mixgraph.js';
import { drawFrame, VideoPool } from './stage.js';
import { media } from './media.js';
import { frames } from './framecache.js';
import { denoiser } from './denoiser.js';
import { noiseGate } from './core/analysis.js';
import { normalizeLoudness } from './core/lufs.js';
import { totalDuration } from './core/time.js';
import { effectiveMix } from './core/mix.js';
import { pickMime, extForMime } from './core/mime.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slug(s) {
  return (String(s || 'acaloop').replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_') || 'acaloop');
}

/** Mix all tracks with the preset chain and normalise loudness. Returns an AudioBuffer on the live context. */
export async function renderMix(project, onStep = () => {}) {
  const live = getCtx();
  const sr = live.sampleRate;
  const total = totalDuration(project);
  const r0 = project.timing.r0 || 0;
  const mixP = effectiveMix(project);
  const len = Math.ceil(total * sr);
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const off = new OAC(2, len, sr);
  // per (file, denoise strength): spectral denoise (cached), then the gentle gate on a private copy
  const cache = new Map();
  const pairs = new Map();
  for (const t of project.tracks) for (const c of t.clips) pairs.set(`${c.file}|${t.denoise || 'off'}`, { file: c.file, strength: t.denoise || 'off' });
  let i = 0;
  for (const [key, { file, strength }] of pairs) {
    const ent = media.get(file);
    if (!ent || !ent.buffer) continue;
    const tag = '降噪處理 ' + (++i) + '/' + pairs.size;
    onStep(tag);
    let src = ent.buffer, spectral = false;
    if (strength !== 'off') {
      try {
        const b = await denoiser.ensure(file, strength, (f) => onStep(tag + ' ' + Math.round(f * 100) + '%'));
        if (b) { src = b; spectral = true; }
      } catch { /* fall back to the original audio plus the gate */ }
    }
    const nb = off.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
    // the spectral denoiser already removed most noise: use a gentler gate (~6 dB instead of ~12 dB)
    const gate = effectiveMix(project).denoise - (spectral ? 5 : 0);
    for (let c = 0; c < nb.numberOfChannels; c++) {
      const d = Float32Array.from(src.getChannelData(c));
      noiseGate(d, nb.sampleRate, gate);
      nb.copyToChannel(d, c);
    }
    cache.set(key, nb);
    await sleep(0);
  }
  onStep('混音中');
  buildMix(off, off.destination, { project, media, startRef: r0, startCtx: 0, mode: 'export', bufferFor: (f, tr) => cache.get(`${f}|${tr.denoise || 'off'}`) });
  const rendered = await off.startRendering();
  onStep('響度正規化');
  await sleep(0);
  const chs = [];
  for (let c = 0; c < rendered.numberOfChannels; c++) chs.push(Float32Array.from(rendered.getChannelData(c)));
  const res = normalizeLoudness(chs, sr, mixP.lufs, mixP.tp);
  const out = live.createBuffer(2, rendered.length, sr);
  out.copyToChannel(chs[0], 0);
  out.copyToChannel(chs[chs.length > 1 ? 1 : 0], 1);
  return { buffer: out, loudness: res };
}

/**
 * @returns {Promise<{blob:Blob, name:string, mime:string, dur:number, loudness:object}>}
 */
export async function exportVideo(project, { draft = false, onProgress = () => {}, signal = { cancel: false } } = {}) {
  const W = draft ? 540 : 1080, H = draft ? 960 : 1920, fps = draft ? 15 : 30;
  const r0 = project.timing.r0 || 0;
  const total = totalDuration(project);
  if (!project.tracks.some((t) => t.clips.length)) throw new Error('empty');
  if (!window.MediaRecorder) throw new Error('nomr');
  await resumeCtx();
  const ctx = getCtx();

  // every visible video take must be in the frame cache first: live <video> elements freeze on phones with many takes
  const need = [];
  for (const t of project.tracks) {
    if (t.slot === null || t.slot === undefined) continue;
    for (const c of t.clips) { const e = media.get(c.file); if (e && e.hasVideo && !need.includes(e)) need.push(e); }
  }
  await frames.whenReady(need, (d, n) => onProgress(0.01 + 0.04 * (n ? d / n : 1), `準備影像中 ${d}/${n}`), signal);
  if (signal.cancel) throw new Error('cancel');
  const stats0 = { ...frames.stats };

  const { buffer, loudness } = await renderMix(project, (m) => onProgress(0.05, m));
  if (signal.cancel) throw new Error('cancel');

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = 'position:fixed;left:-99999px;top:0;width:2px;height:2px';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d', { alpha: false });
  const pool = new VideoPool(document.getElementById('pool'));
  let wake = null;
  try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch { /* optional */ }

  const stream = canvas.captureStream(fps);
  const msd = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(msd);
  msd.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  const mime = pickMime('av', (m) => MediaRecorder.isTypeSupported(m), navigator.userAgent);
  const mr = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: draft ? 2.5e6 : 8e6,
    audioBitsPerSecond: 192000,
  });
  const chunks = [];
  mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  const s = W / 1080;
  const io = {
    frame: (t, r) => pool.frameFor(t, r, true, fps),
    level: (t, r) => pool.level(t, r),
  };
  const paint = (ref) => {
    g.setTransform(s, 0, 0, s, 0, 0);
    drawFrame(g, project, ref, io);
  };

  onProgress(0.2, '準備畫面');
  await pool.prime(project, r0);
  paint(r0); // requests the first bitmaps
  for (let i = 0; i < 40 && (frames.pending.size || frames.inflight.size); i++) await sleep(50);
  paint(r0);
  mr.start(500);
  const tStart = ctx.currentTime + 0.2;
  src.start(tStart);

  let last = 0;
  await new Promise((resolve) => {
    const tick = () => {
      if (signal.cancel) return resolve();
      const ref = r0 + Math.max(0, ctx.currentTime - tStart);
      const done = ref >= r0 + total;
      const nowMs = performance.now();
      if (nowMs - last >= 1000 / fps - 3) { last = nowMs; paint(Math.min(ref, r0 + total)); }
      onProgress(0.2 + 0.78 * Math.min(1, (ref - r0) / total), '錄製成品 ' + Math.min(100, Math.round(100 * (ref - r0) / total)) + '%');
      if (done) return resolve();
      if (document.hidden) setTimeout(tick, 1000 / fps); else requestAnimationFrame(tick);
    };
    tick();
  });
  await sleep(250);
  const stopped = new Promise((r) => { mr.onstop = r; });
  try { mr.stop(); } catch { /* ignore */ }
  try { src.stop(); } catch { /* ignore */ }
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  pool.dispose();
  canvas.remove();
  if (wake) { try { await wake.release(); } catch { /* ignore */ } }
  if (signal.cancel) throw new Error('cancel');
  const type = mr.mimeType || mime || 'video/webm';
  const blob = new Blob(chunks, { type });
  const name = slug(project.title) + (draft ? '_draft' : '') + '.' + extForMime(type);
  onProgress(1, '完成');
  const frameStats = {};
  for (const k of Object.keys(frames.stats)) frameStats[k] = frames.stats[k] - stats0[k];
  return { blob, name, mime: type, dur: total, loudness, frameStats };
}
