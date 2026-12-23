// On-device export: offline audio mix (+ loudness normalisation) then a real-time canvas capture.
import { getCtx, resumeCtx } from './audio.js';
import { buildMix } from './mixgraph.js';
import { drawFrame, VideoPool } from './stage.js';
import { media } from './media.js';
import { frames } from './framecache.js';
import { denoiser } from './denoiser.js';
import { noiseGate } from './core/analysis.js';
import { normalizeLoudness } from './core/lufs.js';
import { totalDuration, createStallWatchdog } from './core/time.js';
import { effectiveMix } from './core/mix.js';
import { pickMime, extForMime } from './core/mime.js';
import { encodeWav } from './core/wav.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slug(s) {
  return (String(s || 'acaloop').replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_') || 'acaloop');
}


export const MSG_KEEP_OPEN = '匯出中請保持螢幕開啟，不要切換 App';
export const MSG_INTERRUPTED = '匯出被中斷（螢幕關閉或切換了 App），請再試一次';
export const MSG_STALLED = '匯出停住了（音訊時鐘沒有前進），請再試一次';
const STALL_MS = 3000;

/** Error carrying a user-facing Traditional Chinese message (main.js shows `userMsg` when present). */
const userError = (code, userMsg) => Object.assign(new Error(code), { userMsg });

let keepAwakeUrl = null;
/** A tiny black looping clip (generated once at runtime) used to keep iOS awake when the Wake Lock API is unusable. */
async function makeKeepAwakeUrl() {
  if (keepAwakeUrl) return keepAwakeUrl;
  const cv = document.createElement('canvas');
  cv.width = 32; cv.height = 32;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 32, 32);
  const st = cv.captureStream(10);
  const mime = pickMime('av', (m) => MediaRecorder.isTypeSupported(m), navigator.userAgent);
  const mr = new MediaRecorder(st, mime ? { mimeType: mime } : {});
  const parts = [];
  mr.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
  const done = new Promise((r) => { mr.onstop = r; });
  mr.start(200);
  const iv = setInterval(() => { g.fillRect(0, 0, 32, 32); }, 100); // keep the stream producing frames
  await sleep(1600);
  clearInterval(iv);
  mr.stop();
  await done;
  st.getTracks().forEach((t) => t.stop());
  keepAwakeUrl = URL.createObjectURL(new Blob(parts, { type: mr.mimeType || mime || 'video/webm' }));
  return keepAwakeUrl;
}

/** Screen wake lock with a looping muted <video> fallback. start() never throws. */
export class KeepAwake {
  constructor() { this.lock = null; this.video = null; this.active = false; this.onVis = () => { if (this.active && !document.hidden) this.acquire(); }; }
  async acquire() {
    let ok = false;
    try {
      if (navigator.wakeLock && !(this.lock && !this.lock.released)) {
        this.lock = await navigator.wakeLock.request('screen');
        ok = true;
      } else if (this.lock && !this.lock.released) ok = true;
    } catch { ok = false; }
    if (!ok) await this.startVideo();
  }
  async startVideo() {
    try {
      if (!this.video) {
        const url = await makeKeepAwakeUrl();
        if (!this.active) return;
        const v = document.createElement('video');
        v.muted = true; v.defaultMuted = true; v.loop = true; v.playsInline = true;
        v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
        v.style.cssText = 'position:fixed;left:-99999px;top:0;width:2px;height:2px;opacity:0.01';
        v.src = url;
        (document.getElementById('pool') || document.body).appendChild(v);
        this.video = v;
      }
      await this.video.play();
    } catch { /* best effort */ }
  }
  async start() {
    this.active = true;
    document.addEventListener('visibilitychange', this.onVis);
    await this.acquire();
  }
  async stop() {
    this.active = false;
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.lock) { try { await this.lock.release(); } catch { /* ignore */ } this.lock = null; }
    if (this.video) { try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); this.video.remove(); } catch { /* ignore */ } this.video = null; }
  }
}

const voiceLabel = (project, id) => {
  const names = project.tracks.filter((t) => t.clips.some((c) => c.file === id)).map((t) => t.zh || t.en || t.key);
  return names.join('、') || id;
};

/** Ask what to do about frame caches that could not be built. Resolves true = continue, false = cancel. */
function askContinue(names, signal) {
  const host = document.getElementById('export-overlay') || document.body;
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.id = 'export-failed-box';
    box.setAttribute('role', 'alertdialog');
    box.style.cssText = 'max-width:320px;padding:14px;border-radius:12px;background:rgba(0,0,0,.55);display:flex;flex-direction:column;gap:10px;font-size:14px';
    const p = document.createElement('div');
    p.textContent = '以下聲部的影像準備失敗：' + names.join('、') + '。若繼續匯出，該格會顯示為靜態畫面或佔位。';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:center';
    const mk = (id, label, val) => {
      const b = document.createElement('button');
      b.className = 'pill'; b.id = id; b.type = 'button'; b.textContent = label;
      b.onclick = () => finish(val);
      return b;
    };
    const iv = setInterval(() => { if (signal.cancel) finish(false); }, 150);
    const finish = (v) => { clearInterval(iv); box.remove(); resolve(v); };
    row.append(mk('export-continue', '繼續匯出（該格顯示為靜態畫面或佔位）', true), mk('export-abort', '取消', false));
    box.append(p, row);
    host.appendChild(box);
  });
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
  const keep = new KeepAwake();
  await keep.start(); // before any long preparation: the screen must stay on for the whole export
  try {
    return await doExport();
  } finally { await keep.stop(); }

  async function doExport() {

  // every visible video take must be in the frame cache first: live <video> elements freeze on phones with many takes
  const need = [];
  for (const t of project.tracks) {
    if (t.slot === null || t.slot === undefined) continue;
    for (const c of t.clips) { const e = media.get(c.file); if (e && e.hasVideo && !need.includes(e)) need.push(e); }
  }
  const total0 = need.length;
  let status = await frames.whenReady(need, (d, n) => onProgress(0.01 + 0.04 * (n ? d / n : 1), `準備影像中 ${d}/${n}`), signal);
  if (signal.cancel) throw new Error('cancel');
  // failed / timed-out caches: retry once, then let the user decide
  let bad = need.filter((e) => status.get(e.id) !== 'ready');
  if (bad.length) {
    for (const e of bad) frames.retry(e.id, true);
    status = await frames.whenReady(bad, (d, n) => onProgress(0.01 + 0.04 * (n ? d / n : 1), `準備影像中 ${total0 - n + d}/${total0}`), signal);
    if (signal.cancel) throw new Error('cancel');
    bad = bad.filter((e) => status.get(e.id) !== 'ready');
    if (bad.length) {
      onProgress(0.05, '部分影像準備失敗');
      const go = await askContinue(bad.map((e) => voiceLabel(project, e.id)), signal);
      if (!go || signal.cancel) throw new Error('cancel');
    }
  }
  const stats0 = { ...frames.stats };

  const { buffer, loudness } = await renderMix(project, (m) => onProgress(0.05, m));
  if (signal.cancel) throw new Error('cancel');

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = 'position:fixed;left:-99999px;top:0;width:2px;height:2px';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d', { alpha: false });
  const pool = new VideoPool(document.getElementById('pool'));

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

  let abortErr = null;          // set by the visibility / audio-state / stall monitors
  let wake = () => {};          // resolves the record loop early
  const abort = (err) => { if (!abortErr) { abortErr = err; wake(); } };
  const onVis = () => { if (document.hidden || document.visibilityState === 'hidden') abort(userError('interrupted', MSG_INTERRUPTED)); };
  const onCtxState = () => { if (ctx.state !== 'running') abort(userError('interrupted', MSG_INTERRUPTED)); };
  let monitor = null;
  const cleanup = async () => {
    document.removeEventListener('visibilitychange', onVis);
    ctx.removeEventListener('statechange', onCtxState);
    if (monitor) clearInterval(monitor);
    try { if (mr.state !== 'inactive') { const st = new Promise((r) => { mr.onstop = r; }); mr.stop(); await Promise.race([st, sleep(2000)]); } } catch { /* ignore */ }
    try { src.stop(); } catch { /* ignore */ }
    try { src.disconnect(); } catch { /* ignore */ }
    stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
    pool.dispose();
    canvas.remove();
  };

  try {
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
    if (signal.cancel) throw new Error('cancel');
    paint(r0);
    if (document.hidden) throw userError('interrupted', MSG_INTERRUPTED);
    document.addEventListener('visibilitychange', onVis);
    ctx.addEventListener('statechange', onCtxState);
    if (ctx.state !== 'running') await resumeCtx();
    if (ctx.state !== 'running') throw userError('interrupted', MSG_INTERRUPTED);
    mr.start(500);
    const tStart = ctx.currentTime + 0.2;
    src.start(tStart);
    const dog = createStallWatchdog(STALL_MS);
    monitor = setInterval(() => {
      if (document.hidden) return abort(userError('interrupted', MSG_INTERRUPTED));
      if (ctx.state !== 'running') return abort(userError('interrupted', MSG_INTERRUPTED));
      if (dog.feed(ctx.currentTime, performance.now())) abort(userError('stalled', MSG_STALLED));
    }, 500);

    let last = 0;
    await new Promise((resolve) => {
      wake = resolve;
      const tick = () => {
        if (signal.cancel || abortErr) return resolve();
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
    if (abortErr) throw abortErr;
    if (signal.cancel) throw new Error('cancel');
    await sleep(250);
    const stopped = new Promise((r) => { mr.onstop = r; });
    try { mr.stop(); } catch { /* ignore */ }
    try { src.stop(); } catch { /* ignore */ }
    await Promise.race([stopped, sleep(5000)]);
    if (abortErr) throw abortErr;
  } finally {
    await cleanup();
  }
  const type = mr.mimeType || mime || 'video/webm';
  const blob = new Blob(chunks, { type });
  const name = slug(project.title) + (draft ? '_draft' : '') + '.' + extForMime(type);
  onProgress(1, '完成');
  const frameStats = {};
  for (const k of Object.keys(frames.stats)) frameStats[k] = frames.stats[k] - stats0[k];
  return { blob, name, mime: type, dur: total, loudness, frameStats };
  }
}

/**
 * Audio-only export: the same offline mix as the video soundtrack (renderMix), encoded as 16-bit PCM WAV.
 * @returns {Promise<{blob:Blob, name:string, mime:string, dur:number, loudness:object}>}
 */
export async function exportWav(project, { onProgress = () => {}, signal = { cancel: false } } = {}) {
  if (!project.tracks.some((t) => t.clips.length)) throw new Error('empty');
  await resumeCtx();
  const keep = new KeepAwake();
  await keep.start();
  try {
    onProgress(0.02, '準備中');
    const { buffer, loudness } = await renderMix(project, (m) => {
      onProgress(/^降噪/.test(m) ? 0.1 : m === '混音中' ? 0.5 : 0.8, m);
    });
    if (signal.cancel) throw new Error('cancel');
    onProgress(0.9, '寫入 WAV');
    await sleep(0); // let the overlay paint before the (synchronous) encode
    const ab = encodeWav([buffer.getChannelData(0), buffer.getChannelData(1)], buffer.sampleRate);
    if (signal.cancel) throw new Error('cancel');
    onProgress(1, '完成');
    return { blob: new Blob([ab], { type: 'audio/wav' }), name: slug(project.title) + '.wav', mime: 'audio/wav', dur: buffer.length / buffer.sampleRate, loudness };
  } finally { await keep.stop(); }
}
