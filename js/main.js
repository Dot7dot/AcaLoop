// AcaLoop boot + glue between state, engine, timeline, recorder, exporter and the DOM.
import { installIcons, icon } from './icons.js';
import { S, on, emit, edit, track, selClip, selTrack, findClip, undo, redo, canUndo, canRedo, openProject, createProject, loadSettings, saveSetting, saveNow, mutateQuiet, media } from './state.js';
import { db, requestPersistence } from './db.js';
import { engine } from './engine.js';
import { unlockAudio, resumeCtx, onAudioInterrupt } from './audio.js';
import { Preview } from './preview.js';
import { Timeline } from './ui/timeline.js';
import { openProjectSheet, openTrackSheet, openArrangeSheet, openLatencySheet, openHelpSheet, openFirstRunTip, openExportDone } from './ui/sheets.js';
import { sheetOpen, closeSheet } from './ui/dom.js';
import { startRecording, stopRecording, cancelRecording, interruptRecording } from './recorder.js';
import { addMedia } from './media.js';
import { exportVideo, exportWav } from './exporter.js';
import { addTrack, removeTrack } from './core/schema.js';
import { C, fmtTime, loopRange, musicEnd, mkClip, splitClip, clamp, clipEnd } from './core/time.js';
import { barSpan, hasBars, rangeLabel, removeRange, splitAtTimes } from './core/bars.js';
import { openContextMenu, closeContextMenu, contextMenuOpen } from './ui/ctxmenu.js';
import { copyClip, cutSelected, duplicateAfter, pasteClipboard, hasClipboard, copyRange, cutRange } from './clipboard.js';
import { denoiser } from './denoiser.js';
import { toast } from './toast.js';
import { frames } from './framecache.js';

const $ = (id) => document.getElementById(id);
installIcons();

/* ---------- service worker + update flow (independent of boot() succeeding) ---------- */
let swReg = null;
let lastSwCheck = 0;
let updateToast = null;
function checkForUpdate(force = false) {
  const now = Date.now();
  if (!swReg || (!force && now - lastSwCheck < 60000)) return;
  lastSwCheck = now;
  swReg.update().catch(() => {});
}
function offerUpdate() {
  if (updateToast) return;
  updateToast = toast('有新版本，點此更新', 0, '', { onClick: () => {
    updateToast = null;
    // never reload under a recording or an export
    if (S.rec || S.exporting) { toast('錄製或匯出結束後再按一次更新', 3500); offerUpdate(); return; }
    try { saveNow(); } catch { /* best effort */ }
    location.reload();
  } });
}
function setupServiceWorker() {
  try {
    if (!('serviceWorker' in navigator)) return;
    const sw = navigator.serviceWorker;
    const hadController = !!sw.controller; // false on the very first install: no banner then
    sw.addEventListener('controllerchange', () => { if (hadController) offerUpdate(); });
    sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      swReg = reg;
      window.__swReg = reg;
      if (reg.waiting && sw.controller) offerUpdate();
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) offerUpdate(); });
      });
      checkForUpdate(true);
    }).catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
  } catch { /* the app works without a service worker */ }
}
setupServiceWorker();

let preview, timeline;
let settleUntil = 0;
const exportSignal = { cancel: false };

/* ---------- app API used by UI modules ---------- */
const app = {
  seek, pauseOnly, resume, togglePlay, openTrackSheet: (k) => openTrackSheet(app, k), headAction, clipMenu, laneMenu, rangeMenu, setRange, clearRange,
  onProjectOpened() { engine.pause(); preview.reset(); timeline.headSig = ''; timeline.renderHeads(); timeline.resize(); timeline.fit(); refreshAll(); },
  refreshTitle, refreshLatency,
};

function r0() { return S.project ? S.project.timing.r0 || 0 : 0; }

/* ---------- transport ---------- */
function seek(ref, scrub = false) {
  S.playhead = Math.max(r0(), ref);
  if (S.playing && !scrub) engine.play(S.playhead);
  settle();
  emit('transport');
}
function pauseOnly() { engine.pause(); settle(); }
function resume() { engine.play(S.playhead); }
function settle() { settleUntil = performance.now() + 700; timeline && (timeline.dirty = true); }

async function togglePlay() {
  if (S.rec || S.exporting || !S.project) return;
  await unlockAudio();
  if (S.playing) engine.pause();
  else {
    let ref = S.playhead;
    if (ref >= musicEnd(S.project) + C.endCard - 0.05) ref = r0();
    await engine.play(ref);
  }
  settle();
  emit('transport');
}

function toStart() { if (S.rec) return; seek(r0()); if (!S.playing) { timeline.followPlayhead(); } S.view.t0 = Math.min(S.view.t0, -0.5); }

function toggleLoop() { S.loop = !S.loop; if (!S.loop) S.loopRange = null; emit('transport'); }

/* ---------- editing actions ---------- */
function split() {
  if (!S.project || S.rec) return;
  const ref = engine.now();
  const t = selTrack();
  if (!t) { toast('先選取一個聲部或片段，再切開'); return; }
  const sc = selClip();
  const targets = sc ? [sc] : t.clips.filter((c) => c.at < ref && ref < c.at + (c.out - c.in) * (c.loops || 1));
  let did = false;
  edit(() => {
    for (const c of targets) {
      const r = splitClip(c, ref);
      if (!r) continue;
      const i = t.clips.indexOf(c);
      t.clips.splice(i, 1, ...r.left, ...r.right);
      did = true;
      if (S.sel.clip === c.id) S.sel.clip = r.right[0].id;
    }
  });
  if (!did) toast('播放頭不在片段上');
}

function deleteClip() {
  const sc = selClip(), t = selTrack();
  if (!sc || !t) return;
  edit(() => { t.clips.splice(t.clips.indexOf(sc), 1); S.sel.clip = null; });
}

function bumpLoops(d) {
  const sc = selClip();
  if (!sc) return;
  edit(() => { sc.loops = clamp((sc.loops || 1) + d, 1, 64); });
}

let armTimer = 0;
function headAction(act, key) {
  const t = track(key);
  if (!t) return;
  if (act === 'mute') edit(() => { t.mute = !t.mute; });
  else if (act === 'solo') { if (S.solo.has(key)) S.solo.delete(key); else S.solo.add(key); S.dirtyAudio = true; emit('project'); }
  else if (act === 'del') {
    if (S.armed === key) { clearTimeout(armTimer); S.armed = null; edit((p) => removeTrack(p, key)); }
    else { S.armed = key; emit('sel'); clearTimeout(armTimer); armTimer = setTimeout(() => { S.armed = null; emit('sel'); }, 3000); }
  }
}

/* ---------- clip menu, copy / cut / paste ---------- */
function clipMenu(x, y, tr, c) {
  const here = S.playhead > c.at && S.playhead < clipEnd(c);
  openContextMenu(x, y, [
    { label: '複製', onClick: () => { copyClip(tr.key, c.id); emit('sel'); } },
    { label: '剪下', onClick: () => { cutSelected(tr.key, c.id); } },
    { label: '複製到後面', onClick: () => { duplicateAfter(tr.key, c.id); } },
    { label: '在播放頭切開', disabled: !here, onClick: () => { S.sel = { track: tr.key, clip: c.id }; split(); } },
    { sep: true },
    { label: '刪除', danger: true, onClick: () => { S.sel = { track: tr.key, clip: c.id }; deleteClip(); } },
  ]);
}

function laneMenu(x, y, { trackKey, at }) {
  openContextMenu(x, y, [trackKey
    ? { label: '貼上到這裡', disabled: !hasClipboard(), onClick: () => pasteClipboard({ trackKey, at }) }
    : { label: '貼成新聲部', disabled: !hasClipboard(), onClick: () => pasteClipboard({ newVoice: true, at }) }]);
}

/** Paste at the playhead on the selected track (new voice when no track is selected). */
function pasteAtPlayhead() {
  if (S.rec || S.exporting) return;
  const t = selTrack();
  pasteClipboard(t ? { trackKey: t.key, at: S.playhead } : { newVoice: true, at: S.playhead });
}
function copySel() { const t = selTrack(), c = selClip(); if (!t || !c) { toast('先選取一個片段'); return; } copyClip(t.key, c.id); emit('sel'); }
function cutSel() { const t = selTrack(), c = selClip(); if (!t || !c) { toast('先選取一個片段'); return; } cutSelected(t.key, c.id); }
function dupSel() { const t = selTrack(), c = selClip(); if (!t || !c) { toast('先選取一個片段'); return; } duplicateAfter(t.key, c.id); }

/* ---------- bar range ---------- */
/** Select bars n0..n1 (0-based, inclusive). Needs a BPM. */
function setRange(n0, n1) {
  if (!S.project || !hasBars(S.project.tempo)) return;
  S.range = barSpan(S.project.tempo, n0, n1);
  emit('range');
}
function clearRange() { if (!S.range) return; S.range = null; emit('range'); }
/** Keep the range in step with the tempo (BPM edits, undo) and drop it when the BPM goes away. */
function syncRange() {
  if (!S.range) return;
  if (!hasBars(S.project.tempo)) S.range = null;
  else S.range = barSpan(S.project.tempo, S.range.n0, S.range.n1);
}
/** Range operations act on the selected track, or on every track when none is selected. */
const rangeKeys = () => (S.sel.track ? [S.sel.track] : null);
function rangeDo(act) {
  const r = S.range;
  if (!r || S.rec || S.exporting) return;
  const keys = rangeKeys();
  if (act === 'copy') { copyRange(r.a, r.b, keys); emit('sel'); }
  else if (act === 'cut') cutRange(r.a, r.b, keys);
  else if (act === 'delete') {
    let n = 0;
    edit((p) => { n = removeRange(p, r.a, r.b, keys); });
    toast(n ? '已刪除此段' : '這一段沒有片段');
  } else if (act === 'split') {
    let n = 0;
    edit((p) => { n = splitAtTimes(p, [r.a, r.b], keys); });
    toast(n ? `已在小節線切開（${n} 處）` : '小節線上沒有可切開的片段');
  } else if (act === 'loop') {
    S.loopRange = [r.a, r.b]; S.loop = true;
    seek(r.a);
    emit('transport');
    if (!S.playing) togglePlay();
  } else if (act === 'paste') pasteAtPlayhead();
}

function rangeMenu(x, y, { trackKey, at }) {
  const r = S.range;
  if (!r) return;
  openContextMenu(x, y, [
    { label: '複製此段', onClick: () => rangeDo('copy') },
    { label: '剪下此段', onClick: () => rangeDo('cut') },
    { label: '刪除此段', danger: true, onClick: () => rangeDo('delete') },
    { label: '在小節線切開', onClick: () => rangeDo('split') },
    { label: '循環播放此段', onClick: () => rangeDo('loop') },
    { sep: true },
    { label: '貼上到這裡', disabled: !hasClipboard(), onClick: () => pasteClipboard(trackKey ? { trackKey, at } : { newVoice: true, at }) },
  ]);
}

/* ---------- import ---------- */
async function importFiles(files) {
  if (!files.length || !S.project) return;
  toast('匯入中…', 1800);
  const entries = [];
  for (const f of files) {
    try { entries.push(await addMedia(S.project.id, f, { kind: 'import', name: f.name })); }
    catch { toast(`無法讀取：${f.name}`, 3500, 'err'); }
  }
  if (!entries.length) return;
  const target = S.sel.track;
  edit((p) => {
    entries.forEach((e, i) => {
      let tr = i === 0 && target ? p.tracks.find((t) => t.key === target) : null;
      if (!tr) tr = addTrack(p);
      tr.clips.push(mkClip(e.id, 0, e.dur, S.playhead));
      if (i === entries.length - 1) S.sel = { track: tr.key, clip: tr.clips[tr.clips.length - 1].id };
    });
  });
  toast(`已匯入 ${entries.length} 個檔案`);
}

/* ---------- recording UI ---------- */
function recKindPicker() {
  if (S.exporting) return;
  if (S.rec) { stopRecording(preview, () => {}); return; }
  const pop = $('rec-pop');
  pop.hidden = !pop.hidden;
}
async function recordWith(kind) {
  $('rec-pop').hidden = true;
  await unlockAudio();
  await startRecording(kind, preview);
}

/* ---------- export ---------- */
function setRing(p, cls = '') {
  const b = $('btn-export');
  $('ring-arc').style.strokeDashoffset = String(131.9 * (1 - p));
  b.classList.toggle('done', cls === 'done');
  b.classList.toggle('err', cls === 'err');
}

async function runExport(draft) {
  if (S.exporting || S.rec || !S.project) return;
  if (!S.project.tracks.some((t) => t.clips.length)) { toast('還沒有任何片段可以匯出'); return; }
  await unlockAudio();
  if (S.playing) engine.pause();
  exportSignal.cancel = false;
  S.exporting = { progress: 0, msg: '準備中', draft };
  $('export-overlay').hidden = false;
  document.body.classList.add('exporting');
  setRing(0);
  const t0 = performance.now();
  try {
    const res = await exportVideo(S.project, {
      draft, signal: exportSignal,
      onProgress: (p, m) => { S.exporting.progress = p; S.exporting.msg = m; $('export-msg').textContent = (draft ? '草稿 · ' : '成品 · ') + m + '\n匯出中請保持螢幕開啟，不要切換 App'; setRing(p); },
    });
    const id = 'r_' + Date.now().toString(36);
    await db.putMedia({ id, project: S.project.id, kind: 'render', blob: res.blob, mime: res.mime, dur: res.dur, name: res.name, created: Date.now() });
    const rec = { id, name: res.name, size: res.blob.size, draft, at: Date.now(), mime: res.mime, dur: res.dur };
    mutateQuiet((p) => { p.renders = [...(p.renders || []), rec]; });
    window.__acaloop.lastBlob = res.blob;
    window.__acaloop.lastExport = { name: res.name, size: res.blob.size, mime: res.mime, draft, seconds: (performance.now() - t0) / 1000, frameStats: res.frameStats, lufs: res.loudness && res.loudness.after };
    setRing(1, 'done');
    openExportDone(app, { ...rec, blob: res.blob, loudness: res.loudness });
  } catch (e) {
    if (e && e.message === 'cancel') { toast('已取消匯出'); setRing(0); }
    else { console.warn('export failed', e); window.__acaloop.lastExportError = String(e && e.message || e); setRing(1, 'err'); toast(e && e.userMsg ? e.userMsg : '匯出失敗：' + (e && e.message === 'nomr' ? '此瀏覽器不支援錄製' : '請再試一次'), 5000, 'err'); }
  } finally {
    S.exporting = null;
    $('export-overlay').hidden = true;
    document.body.classList.remove('exporting');
    emit('transport'); // re-enable the export buttons
    settle();
  }
}

/** Audio-only export (.wav): same mix as the video soundtrack, saved as a render like videos. Leaves the film ring alone. */
async function runWavExport() {
  if (S.exporting || S.rec || !S.project) return;
  if (!S.project.tracks.some((t) => t.clips.length)) { toast('還沒有任何片段可以匯出'); return; }
  await unlockAudio();
  if (S.playing) engine.pause();
  exportSignal.cancel = false;
  S.exporting = { progress: 0, msg: '準備中', draft: false, kind: 'wav' };
  const show = (m) => { $('export-msg').textContent = '音訊 · ' + m + '\n匯出中請保持螢幕開啟，不要切換 App'; };
  show('準備中');
  $('export-overlay').hidden = false;
  document.body.classList.add('exporting');
  emit('transport'); // disable the export buttons right away
  const t0 = performance.now();
  try {
    const res = await exportWav(S.project, {
      signal: exportSignal,
      onProgress: (p, m) => { S.exporting.progress = p; S.exporting.msg = m; show(m); },
    });
    const id = 'r_' + Date.now().toString(36);
    await db.putMedia({ id, project: S.project.id, kind: 'render', blob: res.blob, mime: res.mime, dur: res.dur, name: res.name, created: Date.now() });
    const rec = { id, name: res.name, size: res.blob.size, draft: false, at: Date.now(), mime: res.mime, dur: res.dur };
    mutateQuiet((p) => { p.renders = [...(p.renders || []), rec]; });
    window.__acaloop.lastBlob = res.blob;
    window.__acaloop.lastExport = { name: res.name, size: res.blob.size, mime: res.mime, draft: false, kind: 'wav', dur: res.dur, seconds: (performance.now() - t0) / 1000, lufs: res.loudness && res.loudness.after };
    openExportDone(app, { ...rec, blob: res.blob, loudness: res.loudness });
  } catch (e) {
    if (e && e.message === 'cancel') toast('已取消匯出');
    else { console.warn('wav export failed', e); window.__acaloop.lastExportError = String(e && e.message || e); toast(e && e.userMsg ? e.userMsg : '匯出失敗：請再試一次', 5000, 'err'); }
  } finally {
    S.exporting = null;
    $('export-overlay').hidden = true;
    document.body.classList.remove('exporting');
    emit('transport');
    settle();
  }
}

/* ---------- UI refresh ---------- */
function refreshTitle() { $('proj-name').textContent = (S.project && S.project.title) || '未命名'; }
function refreshLatency() { $('lat-ms').textContent = S.latency ? S.latency + '' : ''; }
function refreshTarget() {
  const el = $('rec-target');
  if (S.rec) { el.textContent = S.rec.phase === 'rec' ? '錄製中…' : S.rec.phase === 'count' ? '倒數中…' : '處理中…'; return; }
  const t = selTrack();
  el.textContent = t ? `錄到：${t.en}${t.zh ? ' ' + t.zh : ''}` : '錄到：新聲部';
}

let lastTc = '';
function refreshAll() {
  if (!S.project) return;
  refreshTitle(); refreshTarget(); refreshLatency();
  const bpm = $('bpm');
  if (document.activeElement !== bpm) bpm.value = S.project.tempo.bpm > 0 ? String(S.project.tempo.bpm) : '';
  $('btn-metro').setAttribute('aria-pressed', String(S.metro));
  $('btn-snap').setAttribute('aria-pressed', String(S.snap));
  $('btn-loop').setAttribute('aria-pressed', String(S.loop));
  $('btn-play').setAttribute('aria-pressed', String(S.playing));
  $('btn-play').querySelector('use').setAttribute('href', S.playing ? '#i-pause' : '#i-play');
  $('btn-undo').disabled = !canUndo();
  $('btn-redo').disabled = !canRedo();
  $('empty-hint').hidden = S.project.tracks.length > 0;
  const sc = selClip();
  const clip = hasClipboard();
  $('clipbar').hidden = !sc && !clip;
  for (const id of ['cb-loop-', 'cb-loops', 'cb-loop+', 'cb-del']) $(id).hidden = !sc;
  $('cb-paste').disabled = !clip;
  const rg = S.range;
  $('rangebar').hidden = !rg;
  document.body.classList.toggle('has-range', !!rg);
  if (rg) {
    const st = selTrack();
    $('rb-label').textContent = `${rangeLabel(rg.n0, rg.n1)} · ${rg.a.toFixed(1)}–${rg.b.toFixed(1)} 秒 · ${st ? st.en : '全部聲部'}`;
    $('rb-paste').disabled = !clip;
  }
  if (sc) $('cb-loops').textContent = '×' + (sc.loops || 1);
  $('btn-rec').setAttribute('aria-label', S.rec ? '停止錄製' : '錄製');
  const busy = !!S.exporting;
  for (const id of ['btn-wav', 'btn-draft', 'btn-export']) $(id).disabled = busy;
  lastTc = '';
}

let lastHidden = 0;
on((type) => {
  if (type === 'open') { lastHidden = 0; denoiser.clear(); closeContextMenu(); }
  if ((type === 'project' || type === 'open') && S.project) denoiser.syncProject(S.project);
  if (type === 'project' && S.project) {
    const hidden = S.project.tracks.filter((t) => t.slot === null || t.slot === undefined).length;
    if (hidden > lastHidden) toast('格子已滿：多出的聲部不會出現在影片中', 4500);
    lastHidden = hidden;
  }
  if (type === 'project' && S.project) syncRange();
  if (type === 'project' || type === 'sel' || type === 'open' || type === 'rec' || type === 'transport' || type === 'range') refreshAll();
  if (type === 'project') settle();
  if (type === 'sel') settle();
});

/* ---------- main loop ---------- */
let loopGuard = false;
function tick() {
  requestAnimationFrame(tick);
  if (!S.project) return;
  const now = performance.now();
  if (S.playing) {
    S.playhead = engine.now();
    engine.pump();
    if (S.dirtyAudio && !S.drag) { engine.reschedule(); S.dirtyAudio = false; }
    if (!S.rec) {
      if (S.loop) {
        const [a, b] = S.loopRange || loopRange(S.project, selClip());
        if (S.playhead >= b && !loopGuard) { loopGuard = true; engine.play(a).then(() => { loopGuard = false; }); }
      } else if (S.playhead >= musicEnd(S.project) + C.endCard) {
        engine.pause(); S.playhead = musicEnd(S.project) + C.endCard; refreshAll();
      }
    }
    timeline.followPlayhead();
    timeline.dirty = true;
  }
  const tc = fmtTime(S.playhead - r0());
  if (tc !== lastTc) { lastTc = tc; $('timecode').textContent = tc; }
  if (S.exporting) return;
  if (S.playing || S.rec || preview.live || now < settleUntil || preview.dirty) { preview.render(S.playhead, S.playing); preview.dirty = false; }
  if (timeline.dirty) timeline.draw();
}

/* ---------- wiring ---------- */
function bind() {
  $('btn-project').onclick = () => openProjectSheet(app);
  $('btn-import').onclick = () => $('file').click();
  $('file').onchange = async (e) => { const f = [...e.target.files]; e.target.value = ''; await importFiles(f); };
  $('btn-wav').onclick = runWavExport;
  $('btn-draft').onclick = () => runExport(true);
  $('btn-export').onclick = () => runExport(false);
  $('btn-export-cancel').onclick = () => { exportSignal.cancel = true; };
  $('btn-rec').onclick = recKindPicker;
  $('rec-cam').onclick = () => recordWith('av');
  $('rec-mic').onclick = () => recordWith('a');
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#rec-wrap')) $('rec-pop').hidden = true; });
  const bpm = $('bpm');
  const setBpm = (v) => { if (S.project && v !== S.project.tempo.bpm) edit((p) => { p.tempo.bpm = v; }); };
  // inputmode=numeric has no Done key on iOS, so `change` may never fire: commit while typing (debounced) as well
  let bpmTimer = 0;
  bpm.addEventListener('input', () => {
    clearTimeout(bpmTimer);
    bpmTimer = setTimeout(() => {
      const n = parseInt(bpm.value, 10);
      if (n >= 30 && n <= 300) setBpm(n);
    }, 400);
  });
  const commitBpm = () => {
    clearTimeout(bpmTimer);
    const raw = parseInt(bpm.value, 10) || 0;
    const v = raw > 0 ? clamp(raw, 30, 300) : 0;
    bpm.value = v > 0 ? String(v) : '';
    setBpm(v);
  };
  bpm.onchange = commitBpm;
  bpm.addEventListener('blur', commitBpm);
  // tapping anywhere outside a text field dismisses the keyboard (and so commits)
  document.addEventListener('pointerdown', (e) => {
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && e.target !== a && !e.target.closest('label')) a.blur();
  }, true);
  // iOS ignores user-scalable=no: block pinch-zoom of the page itself
  for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  bpm.addEventListener('keydown', (e) => { if (e.key === 'Enter') bpm.blur(); });
  $('btn-metro').onclick = () => { S.metro = !S.metro; saveSetting('metro', S.metro); refreshAll(); };
  $('btn-snap').onclick = () => { S.snap = !S.snap; saveSetting('snap', S.snap); refreshAll(); };
  $('btn-latency').onclick = () => openLatencySheet(app);
  $('btn-arrange').onclick = () => openArrangeSheet(app);
  $('btn-help').onclick = openHelpSheet;
  $('btn-start').onclick = toStart;
  $('btn-play').onclick = togglePlay;
  $('btn-loop').onclick = toggleLoop;
  $('btn-cut').onclick = split;
  $('btn-undo').onclick = async () => { await undo(); };
  $('btn-redo').onclick = async () => { await redo(); };
  $('cb-del').onclick = deleteClip;
  $('cb-paste').onclick = pasteAtPlayhead;
  for (const [id, act] of [['rb-copy', 'copy'], ['rb-cut', 'cut'], ['rb-del', 'delete'], ['rb-split', 'split'], ['rb-loop', 'loop'], ['rb-paste', 'paste']]) $(id).onclick = () => rangeDo(act);
  $('rb-close').onclick = clearRange;
  $('cb-loop+').onclick = () => bumpLoops(1);
  $('cb-loop-').onclick = () => bumpLoops(-1);
  $('preview').onclick = () => { if (!S.rec) togglePlay(); };
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || sheetOpen()) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); (e.shiftKey ? redo() : undo()); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'c') { e.preventDefault(); copySel(); return; }
    if (mod && k === 'x') { e.preventDefault(); cutSel(); return; }
    if (mod && k === 'v') { e.preventDefault(); pasteAtPlayhead(); return; }
    if (mod && k === 'd') { e.preventDefault(); dupSel(); return; }
    if (mod) return;
    if (k === 'escape') { if (S.range && !contextMenuOpen()) clearRange(); return; }
    const map = {
      ' ': togglePlay, home: toStart, r: recKindPicker, s: split, l: toggleLoop,
      delete: deleteClip, backspace: deleteClip,
      m: () => { const t = selTrack(); if (t) headAction('mute', t.key); },
      '+': () => timeline.zoom(1.3), '=': () => timeline.zoom(1.3), '-': () => timeline.zoom(1 / 1.3), _: () => timeline.zoom(1 / 1.3),
      arrowleft: () => seek(S.playhead - (e.shiftKey ? 1 : 1 / 30)), arrowright: () => seek(S.playhead + (e.shiftKey ? 1 : 1 / 30)),
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  });
  window.addEventListener('resize', () => { preview.resize(); timeline.resize(); });
  document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveNow();
    else resumeCtx().catch(() => {});
  });
  // phone call / app switch: the context leaves "running"; pause so the playhead and the UI stay consistent
  onAudioInterrupt(() => {
    if (S.rec) { interruptRecording(); return; }
    if (engine.playing) { engine.pause(); settle(); emit('transport'); }
  });
  // output route changed (e.g. Bluetooth headphones): latency may differ now
  let devTimer = 0;
  try {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      clearTimeout(devTimer);
      devTimer = setTimeout(() => { if (!S.rec && S.project) toast('音訊裝置已變更；若改用藍牙耳機，建議重新校準延遲', 5000); }, 1200);
    });
  } catch { /* no mediaDevices */ }
  window.addEventListener('pagehide', saveNow);
  // iOS unlocks audio on the first touch
  document.addEventListener('pointerdown', () => unlockAudio().catch(() => {}), { once: true });
  // later gestures revive a context that an interruption left suspended
  document.addEventListener('pointerdown', () => { resumeCtx().catch(() => {}); });
}

/* ---------- boot ---------- */
async function boot() {
  window.__acaloop = { S, media, engine, edit, addTrack, mkClip, denoiser };
  denoiser.onChange = (kind) => { if (kind === 'ready') S.dirtyAudio = true; emit('denoise'); };
  preview = new Preview($('preview'), $('pool'));
  window.__acaloop.frames = frames;
  frames.shouldPause = () => !!S.rec && S.rec.phase === 'rec'; // never compete with a running recording
  let notedBusy = false;
  const onFrames = frames.onChange;
  frames.onChange = () => {
    onFrames && onFrames();
    const sm = frames.summary();
    if (sm.working > 0 && !notedBusy) { notedBusy = true; toast('處理影像中…（背景進行，完成前預覽可能較不順）', 3200); }
    if (sm.working === 0) notedBusy = false;
  };
  timeline = new Timeline(app);
  window.__acaloop.timeline = timeline;
  window.__acaloop.preview = preview;
  bind();
  await loadSettings();
  requestPersistence();
  const list = await db.listProjects();
  const last = await db.getSetting('last');
  if (list.length) await openProject(list.find((p) => p.id === last) ? last : list[0].id);
  else await createProject('');
  app.onProjectOpened();
  requestAnimationFrame(tick);
  if (!(await db.getSetting('seenTip', false))) setTimeout(openFirstRunTip, 400);
  document.documentElement.dataset.ready = '1';
}

window.addEventListener('error', (e) => console.error('uncaught', e.message));
boot().catch((e) => { console.error('boot failed', e); toast('啟動失敗：' + e.message, 8000, 'err'); });
export { icon, closeSheet };
