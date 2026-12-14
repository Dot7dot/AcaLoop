// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// ... [lines 1-1 not recovered] ...
import { S, emit, flush, replace, track, select } from './store.js';
// ... [lines 3-45 not recovered] ...
  const list = kind === 'av'
// ... [lines 47-47 not recovered] ...
    : ['audio/webm;codecs=opus', 'audio/webm'];
// ... [lines 49-54 not recovered] ...
  const bpm = +(S.p.tempo?.bpm || 0), ac = audio.context();
  const n = bpm > 0 ? Math.max(1, +(S.p.tempo.beats || 4)) : 3, dt = bpm > 0 ? 60 / bpm : 1;
  const t0 = ac.currentTime + 0.05;
  if (bpm > 0) metronome.countIn(t0, n, dt);
  for (let i = 0; i < n && !st.cancelled; i++) {
    stage.countdown(n - i);
    await sleepUntil(ac, t0 + (i + 1) * dt);
  }
  stage.countdown(null);
}

export async function start(kind) {
  if (S.rec) return;
  try { await ensureProject(); } catch (e) { toastError('i-rec', e); return; }
  if (!S.latency) toast('i-latency', '', 'hint', 4000);       // never calibrated: nudge towards i-latency
  let stream;
  try { stream = await getMedia(kind); } catch (e) { toastError(kind === 'av' ? 'i-cam' : 'i-mic', e); return; }
  audio.pause();
  audio.context();
  const key = S.sel.track && track(S.sel.track) ? S.sel.track : null;
  const ref = S.playhead;
  st = { stream, kind, chunks: [], mr: null, cancelled: false };
  S.rec = { phase: 'count', track: key, lane: key ? S.p.tracks.findIndex((t) => t.key === key) : S.p.tracks.length, at: ref, kind };
  stage.setLive(kind === 'av' ? stream : null);
  document.body.classList.add('recording');
  emit('rec');
  await countIn();
  if (!st || st.cancelled) return;
  const mime = mimeFor(kind);
  let mr;
  try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch (e) { abort(); toastError('i-rec', e); return; }
  st.mr = mr;
  mr.ondataavailable = (e) => { if (e.data && e.data.size) st.chunks.push(e.data); };
  await new Promise((res) => { mr.onstart = res; mr.start(1000); });
  const wRec = performance.now();
  metronome.reset();
  const delay = audio.play(ref);                               // monitor the current mix from the same point
  const wPlay = performance.now() + delay * 1000;
  S.rec.at = ref - (wPlay - wRec) / 1000;                      // ref time of the file's t = 0 (server subtracts latency)
  S.rec.phase = 'rec';
  emit('rec');
  emit('transport');
}

function cleanup() {
  st?.stream.getTracks().forEach((t) => t.stop());
  stage.setLive(null);
  stage.countdown(null);
  document.body.classList.remove('recording');
}
function abort() {
  if (st) st.cancelled = true;
  cleanup();
  S.rec = null;
  st = null;
  emit('rec');
}

export async function stop() {
  if (!S.rec || S.rec.phase !== 'rec' || !st?.mr) return;
  const rec = S.rec, { mr, kind } = st;
  rec.phase = 'upload';
  emit('rec');
  await new Promise((res) => { mr.onstop = res; mr.stop(); });
  audio.pause();
  cleanup();
  const blob = new Blob(st.chunks, { type: mr.mimeType || (kind === 'av' ? 'video/webm' : 'audio/webm') });
  const busy = toast('i-rec', '', 'busy', 0);
  try {
    await flush();
// ... [lines 125-125 not recovered] ...
    const v = await api.record(S.name, blob, { track: rec.track || 'new', at: rec.at, latency: S.latency || 0, kind });
// ... [rest of file not recovered] ...
