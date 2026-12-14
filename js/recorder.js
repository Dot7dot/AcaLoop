// Camera / microphone recording with count-in, monitoring and latency compensation.
import { S, edit, media, selTrack, emit } from './state.js';
import { engine, click } from './engine.js';
import { getCtx, resumeCtx, setAudioSession } from './audio.js';
import { addMedia } from './media.js';
import { addTrack } from './core/schema.js';
import { mkClip } from './core/time.js';
import { pickMime } from './core/mime.js';
import { profileFromCountIn } from './core/denoise.js';
import { toast } from './toast.js';

let session = null;
const MIN_TAKE = 0.3; // seconds; shorter takes are accidental taps

/**
 * Tap the microphone stream during the count-in (the singer is silent) to learn the ambient noise.
 * Uses a ScriptProcessor (works on every iOS/Android browser; the data only feeds a short statistic).
 * Returns {finish(clickTimesAbs): profile|null} or null when the tap cannot be created.
 */
function startNoiseTap(ctx, stream) {
  try {
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const chunks = [];
    const t0 = ctx.currentTime;
    proc.onaudioprocess = (e) => { chunks.push(Float32Array.from(e.inputBuffer.getChannelData(0))); };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    const dispose = () => { proc.onaudioprocess = null; try { src.disconnect(); proc.disconnect(); mute.disconnect(); } catch { /* ignore */ } };
    return {
      dispose,
      finish(clickTimesAbs) {
        dispose();
        const n = chunks.reduce((a, c) => a + c.length, 0);
        if (!n) return null;
        const all = new Float32Array(n);
        let o = 0;
        for (const c of chunks) { all.set(c, o); o += c.length; }
        try { return profileFromCountIn(all, ctx.sampleRate, clickTimesAbs.map((t) => t - t0), { latency: (S.latency || 0) / 1000 }); } catch { return null; }
      },
    };
  } catch { return null; }
}

export const isRecording = () => !!S.rec;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function openStream(kind) {
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  if (kind === 'a') return navigator.mediaDevices.getUserMedia({ audio, video: false });
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio,
      video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 30 } },
    });
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e;
    return navigator.mediaDevices.getUserMedia({ audio, video: true });
  }
}

export async function startRecording(kind, preview) {
  if (S.rec || !S.project) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast('此瀏覽器不支援錄音／錄影'); return; }
  if (!S.latency) toast('尚未校準延遲：建議先按碼錶鍵校準', 4000);
  let stream;
  try {
    setAudioSession('play-and-record');
    await resumeCtx();
    stream = await openStream(kind);
  } catch (e) {
    setAudioSession('playback');
    toast(kind === 'av' ? '無法使用相機或麥克風，請檢查權限' : '無法使用麥克風，請檢查權限', 4000, 'err');
    return;
  }
  if (S.playing) engine.pause();
  const ref = S.playhead;
  const sess = { stream, kind, cancel: false, chunks: [], ref };
  session = sess;
  S.rec = { phase: 'count', track: S.sel.track, at: ref, kind, digit: 0 };
  let liveEl = null;
  if (kind === 'av') {
    liveEl = document.createElement('video');
    liveEl.muted = true; liveEl.playsInline = true; liveEl.setAttribute('playsinline', '');
    liveEl.srcObject = stream;
    // stays inside the viewport (tiny and almost transparent): WebKit may pause off-screen video
    liveEl.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
    document.body.appendChild(liveEl);
    try { await liveEl.play(); } catch { /* shown once metadata arrives */ }
  }
  preview.live = { el: liveEl, mirror: true, digit: 0, recording: false };
  document.body.classList.add('recording');
  emit('rec');

  const cleanup = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (liveEl) { liveEl.srcObject = null; liveEl.remove(); }
    preview.live = null;
    document.body.classList.remove('recording');
    session = null;
    document.removeEventListener('visibilitychange', onHidden);
    setAudioSession('playback');
  };
  sess.cleanup = cleanup;

  // interruption (track ended/muted by a call or the system, app sent to the background): keep what was recorded
  const interrupt = () => {
    if (session !== sess || sess.interrupted) return;
    sess.interrupted = true;
    if (S.rec && S.rec.phase === 'rec') { toast('錄音被中斷，已保留目前內容', 4500, 'err'); stopRecording(preview, () => {}); }
    else if (S.rec && S.rec.phase === 'count') { sess.cancel = true; toast('錄音被中斷', 3000, 'err'); }
  };
  sess.interrupt = interrupt;
  const onHidden = () => { if (document.hidden) interrupt(); };
  document.addEventListener('visibilitychange', onHidden);
  // Some Android devices emit transient mute/unmute on live tracks: only stop if a track stays muted.
  const muteTimers = new Map();
  for (const t of stream.getTracks()) {
    t.addEventListener('ended', interrupt);
    t.addEventListener('mute', () => {
      clearTimeout(muteTimers.get(t));
      muteTimers.set(t, setTimeout(() => { muteTimers.delete(t); if (t.muted) interrupt(); }, 1500));
    });
    t.addEventListener('unmute', () => { clearTimeout(muteTimers.get(t)); muteTimers.delete(t); });
  }
  const prevCleanup = sess.cleanup;
  sess.cleanup = () => { for (const id of muteTimers.values()) clearTimeout(id); muteTimers.clear(); prevCleanup(); };

  // count-in
  const ctx = getCtx();
  const bpm = S.project.tempo.bpm;
  const n = bpm > 0 ? Math.max(1, S.project.tempo.beatsPerBar || S.project.tempo.beats || 4) : 3;
  const dt = bpm > 0 ? 60 / bpm : 1;
  const t0 = ctx.currentTime + 0.05;
  const tap = startNoiseTap(ctx, stream);
  const disposeTap = () => { if (tap) tap.dispose(); };
  const clickTimes = [];
  if (bpm > 0) for (let i = 0; i < n; i++) clickTimes.push(t0 + i * dt);
  if (bpm > 0) for (let i = 0; i < n; i++) click(ctx, t0 + i * dt, i === 0);
  for (let i = 0; i < n && !sess.cancel; i++) {
    S.rec.digit = n - i; preview.live.digit = n - i;
    while (!sess.cancel && ctx.currentTime < t0 + (i + 1) * dt) await sleep(15);
  }
  if (sess.cancel) { disposeTap(); cleanup(); S.rec = null; emit('rec'); return; }
  preview.live.digit = 0; S.rec.digit = 0;
  sess.noise = tap ? tap.finish(clickTimes) : null; // ambient noise profile for the denoiser (may be null)

  // MediaRecorder
  const mime = pickMime(kind, (m) => MediaRecorder.isTypeSupported(m), navigator.userAgent);
  let mr;
  try {
    mr = new MediaRecorder(stream, mime ? { mimeType: mime, ...(kind === 'av' ? { videoBitsPerSecond: 4e6 } : {}) } : undefined);
  } catch { mr = new MediaRecorder(stream); }
  sess.mr = mr;
  mr.ondataavailable = (e) => { if (e.data && e.data.size) sess.chunks.push(e.data); };
  await new Promise((res) => { mr.onstart = res; mr.start(1000); });
  const wRec = performance.now();
  const delay = await engine.play(ref, { monitor: true });
  const wPlay = performance.now() + delay * 1000;
  S.rec.at = ref - (wPlay - wRec) / 1000;
  S.rec.phase = 'rec';
  S.rec.t0 = wRec;
  preview.live.recording = true;
  emit('rec');
  sess.wRec = wRec;
}

export async function stopRecording(preview, getTarget) {
  const sess = session;
  if (!sess || !S.rec) return;
  if (S.rec.phase === 'count') { sess.cancel = true; return; }
  if (S.rec.phase !== 'rec') return;
  const rec = S.rec;
  rec.phase = 'upload';
  emit('rec');
  const mr = sess.mr;
  const done = new Promise((res) => { mr.onstop = res; });
  const lengthSec = (performance.now() - sess.wRec) / 1000;
  const endRef = engine.now();
  engine.pause();
  S.playhead = endRef;
  try { mr.stop(); } catch { /* already stopped */ }
  await done;
  const type = mr.mimeType || (sess.kind === 'av' ? 'video/webm' : 'audio/webm');
  const blob = new Blob(sess.chunks, { type });
  sess.cleanup();
  try {
    if (!blob.size) throw new Error('empty');
    if (lengthSec < MIN_TAKE) { toast('錄音太短，已捨棄'); S.rec = null; emit('rec'); return; }
    const entry = await addMedia(S.project.id, blob, { kind: 'take', durHint: lengthSec, noise: sess.noise });
    const dur = entry.dur || lengthSec;
    const at = rec.at - (S.latency || 0) / 1000;
    let key = null;
    edit((p) => {
      let tr = rec.track ? p.tracks.find((t) => t.key === rec.track) : null;
      if (!tr) { tr = addTrack(p); tr.denoise = 'medium'; } // new recorded voices start with medium denoise
      tr.clips.push(mkClip(entry.id, 0, dur, at));
      key = tr.key;
      S.sel = { track: key, clip: tr.clips[tr.clips.length - 1].id };
    });
    if (getTarget) getTarget(key);
  } catch (e) {
    toast('錄音失敗：沒有取得有效的檔案', 4000, 'err');
  }
  S.rec = null;
  emit('rec');
}

export function interruptRecording() {
  if (session && session.interrupt) session.interrupt();
}

export function cancelRecording() {
  if (session) session.cancel = true;
}
export { media, selTrack };
