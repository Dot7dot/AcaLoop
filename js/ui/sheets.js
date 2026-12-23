// Bottom sheets: projects, track details, arrangement, latency, help, export results.
import { S, edit, on, track, openProject, createProject, saveNow, mutateQuiet, saveSetting, emit } from '../state.js';
import { db } from '../db.js';
import { icon } from '../icons.js';
import { h, openSheet, closeSheet, confirmButton } from './dom.js';
import { PRESETS, PRESET_ORDER, ROLES, applyMixPreset, applyPresetToTrack, resolvePreset } from '../core/mix.js';
import { applyLayout, setLead, THEMES, maxVoices } from '../core/layout.js';
import { applyPercent, volMult, pctBetween, trackGainLin } from '../core/time.js';
import { removeTrack } from '../core/schema.js';
import { calibrateLatency } from '../latency.js';
import { denoiser } from '../denoiser.js';
import { toast } from '../toast.js';

const fmtDate = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

function field(label, value, max, onChange, attrs = {}) {
  const inp = h('input', { class: 'field', type: 'text', maxlength: max, value: value || '', autocomplete: 'off', ...attrs });
  inp.addEventListener('change', () => onChange(inp.value.trim()));
  return h('div', {}, h('div', { class: 'lbl' }, label), inp);
}

function chipRow(items, current, onPick) {
  const row = h('div', { class: 'chips' });
  for (const it of items) {
    row.append(h('button', { class: 'chip' + (it.id === current ? ' on' : ''), onClick: () => onPick(it.id), html: (it.icon ? icon(it.icon) : '') + `<span>${it.label}</span>` }));
  }
  return row;
}

/* ---------- projects ---------- */
export async function openProjectSheet(app) {
  openSheet('專案', async (c, api) => {
    const render = async () => {
      const list = await db.listProjects();
      c.innerHTML = '';
      const inp = h('input', { class: 'field', type: 'text', maxlength: 60, placeholder: '新專案名稱', autocomplete: 'off' });
      const create = async () => {
        const t = inp.value.trim();
        api.close();
        await createProject(t);
        app.onProjectOpened();
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
      c.append(h('div', { class: 'fieldrow' }, inp, h('button', { class: 'key', 'aria-label': '建立專案', html: icon('plus'), onClick: create })));
      const ul = h('div', { class: 'list' });
      for (const p of list) {
        const cur = S.project && S.project.id === p.id;
        const row = h('div', { class: 'item' + (cur ? ' cur' : '') });
        const open = h('button', { class: 't', style: 'text-align:left;flex:1;min-width:0', onClick: async () => { api.close(); if (!cur) { await openProject(p.id); app.onProjectOpened(); } } },
          h('b', {}, p.title || '(未命名)'), h('small', {}, `${p.tracks} 軌 · ${fmtDate(p.updated)}`));
        const ren = h('button', { class: 'key flat k', 'aria-label': '重新命名', html: icon('edit'), onClick: () => {
          const ri = h('input', { class: 'field', type: 'text', maxlength: 60, value: p.title });
          const commit = async () => {
            const v = ri.value.trim() || p.title;
            if (S.project && S.project.id === p.id) { edit((pr) => { pr.title = v; }); await saveNow(); }
            else { const raw = await db.getProject(p.id); raw.title = v; await db.putProject(raw); }
            app.refreshTitle(); render();
          };
          ri.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
          ri.addEventListener('blur', commit);
          row.replaceChildren(ri);
          ri.focus(); ri.select();
        } });
        const del = confirmButton('', async () => {
          await db.deleteProject(p.id);
          if (cur) {
            const rest = await db.listProjects();
            if (rest.length) await openProject(rest[0].id); else await createProject('');
            app.onProjectOpened();
          }
          render();
        }, { cls: 'key flat k', html: icon('trash'), aria: '刪除專案（再按一次確認）' });
        row.append(open, ren, del);
        ul.append(row);
      }
      c.append(ul);
      const est = await db.estimate();
      if (est && est.quota) c.append(h('p', { style: 'margin-top:16px' }, `儲存空間：已用 ${fmtSize(est.usage || 0)} / 約 ${fmtSize(est.quota)}（資料只存在這支手機的瀏覽器裡）`));
    };
    await render();
  });
}

/* ---------- track details ---------- */
export function openTrackSheet(app, key) {
  if (!track(key)) return;
  let off = () => {};
  openSheet('聲部', (c, api) => {
    // always resolve the track from the live project: undo/redo replaces S.project (and its track objects)
    const T = () => track(key);
    let P = S.project;
    const rebuild = () => { const y = c.scrollTop; fill(); c.scrollTop = y; };
    off = on((type) => {
      if (type !== 'project' || !c.isConnected || S.project === P) return;
      if (!T()) { api.close(); return; }
      rebuild();
    });
    const fill = () => {
    P = S.project;
    const t = T();
    if (!t) { api.close(); return; }
    c.innerHTML = '';
    c.append(h('div', { class: 'fieldrow' },
      h('div', { style: 'flex:3' }, field('英文標籤（最多 24 字）', t.en, 24, (v) => edit(() => { const x = T(); if (x && v) x.en = v; }))),
      h('div', { style: 'flex:2' }, field('中文標籤（最多 12 字）', t.zh, 12, (v) => edit(() => { const x = T(); if (x) x.zh = v; })))));
    c.append(h('h3', {}, '降噪（戶外錄音的環境噪音）'));
    c.append(denoiseControls(app, T));
    c.append(h('h3', {}, '角色（混音預設會依角色調整）'));
    c.append(chipRow(ROLES.map((r) => ({ id: r.id, label: r.zh })), t.role, (id) => {
      edit(() => { const x = T(); if (x) { x.role = id; applyPresetToTrack(S.project, x); } });
      fill();
    }));
    if (P.layout.lead) {
      c.append(h('h3', {}, '主唱'));
      if (t.slot === 'lead') c.append(h('p', {}, '這個聲部目前是主唱（先全螢幕，再縮成大格）。'));
      else c.append(h('button', { class: 'pill', html: icon('star') + ' 設為主唱', onClick: () => { edit(() => setLead(S.project, key)); api.close(); } }));
    }
    c.append(h('h3', {}, '音量（以百分比累乘）'));
    const lcd = h('div', { class: 'lcd num' }, Math.round(volMult(t) * 100) + '%');
    const bump = (pct) => { edit(() => { const x = T(); if (x) applyPercent(x, pct); }); const x = T(); if (x) lcd.textContent = Math.round(volMult(x) * 100) + '%'; };
    c.append(h('div', { class: 'stepper' },
      h('button', { class: 'pill', onClick: () => bump(-10) }, '−10%'),
      lcd,
      h('button', { class: 'pill', onClick: () => bump(10) }, '+10%'),
      h('button', { class: 'pill', onClick: () => { const x = T(); const p = x && pctBetween(trackGainLin(x), 1); if (p) bump(p); } }, '100%')));
    if (t.vol_history && t.vol_history.length) c.append(h('p', { style: 'margin-top:8px' }, '調整紀錄：' + t.vol_history.join(' → ')));
    c.append(h('div', { class: 'row-actions' },
      confirmButton('刪除這個聲部', () => { edit((p) => removeTrack(p, key)); api.close(); }, { cls: 'pill danger' })));
    };
    fill();
  }, { onClose: () => { off(); if (S.abOrig) { S.abOrig = false; S.dirtyAudio = true; } } });
}

const DENOISE_LABELS = [['off', '關'], ['light', '輕'], ['medium', '中'], ['strong', '強']];

/** Segmented denoise control (關／輕／中／強), A/B switch (聽原音／聽降噪後) and live processing status. */
function denoiseControls(app, getT) {
  const wrap = h('div', { class: 'denoise' });
  const status = h('p', { class: 'dn-status', role: 'status' });
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '降噪強度' });
  const ab = h('div', { class: 'seg ab', role: 'radiogroup', 'aria-label': 'A/B 比較' });
  const refresh = () => {
    const t = getT();
    if (!t) return;
    for (const b of seg.children) { const on = b.dataset.id === t.denoise; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
    const active = t.denoise !== 'off';
    for (const b of ab.children) {
      const on = (b.dataset.id === 'orig') === !!S.abOrig;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.disabled = !active;
    }
    const files = [...new Set(t.clips.map((c) => c.file))];
    if (!active) status.textContent = '關閉。「輕／中／強」會用頻譜閘門壓低穩定的背景噪音（冷氣、車流、風扇）。';
    else if (!files.length) status.textContent = '這個聲部還沒有片段。';
    else if (files.some((f) => denoiser.hasFailed(f, t.denoise))) status.textContent = '降噪失敗，目前使用原音。';
    else if (files.some((f) => denoiser.isBusy(f, t.denoise))) {
      const pct = Math.round(100 * Math.min(...files.filter((f) => denoiser.isBusy(f, t.denoise)).map((f) => denoiser.progressOf(f, t.denoise))));
      status.textContent = `處理中… ${pct}%（處理完才會聽到降噪後的聲音）`;
    } else if (files.every((f) => denoiser.peek(f, t.denoise))) status.textContent = S.abOrig ? '正在聽原音（只影響預覽，匯出一定使用降噪後的聲音）。' : '已套用降噪。預覽與匯出都會使用降噪後的聲音。';
    else status.textContent = '準備中…';
  };
  for (const [id, label] of DENOISE_LABELS) {
    seg.append(h('button', { class: 'seg-b', 'data-id': id, role: 'radio', onClick: () => { const t = getT(); if (!t || t.denoise === id) return; edit(() => { const x = getT(); if (x) x.denoise = id; }); denoiser.syncProject(S.project); S.dirtyAudio = true; refresh(); } }, label));
  }
  for (const [id, label] of [['orig', '聽原音'], ['proc', '聽降噪後']]) {
    ab.append(h('button', { class: 'seg-b', 'data-id': id, role: 'radio', onClick: () => { S.abOrig = id === 'orig'; S.dirtyAudio = true; refresh(); } }, label));
  }
  wrap.append(seg, status, ab,
    h('div', { class: 'row-actions' }, h('button', { class: 'pill', html: icon('play') + ' 播放／暫停試聽', onClick: () => app.togglePlay() })));
  const off = on((type) => { if (!wrap.isConnected) { off(); return; } if (type === 'denoise') refresh(); });
  refresh();
  return wrap;
}

/* ---------- arrangement ---------- */
export function openArrangeSheet(app) {
  let off = () => {};
  openSheet('編排', (c, api) => {
    // always read the live project: undo/redo replaces S.project with a new object, so a captured copy would go stale
    let P = S.project;
    const rebuild = () => { const y = c.scrollTop; fill(); c.scrollTop = y; };
    off = on((type) => { if (type === 'project' && S.project !== P && c.isConnected) rebuild(); });
    const fill = () => {
    P = S.project;
    c.innerHTML = '';
    c.append(h('div', { class: 'fieldrow' },
      h('div', { style: 'flex:1' }, field('歌名', P.title, 60, (v) => { edit((p) => { p.title = v; }); app.refreshTitle(); })),
      h('div', { style: 'flex:1' }, field('演唱者', P.artist, 60, (v) => edit((p) => { p.artist = v; })))));
    c.append(h('h3', {}, `版面（最多 ${maxVoices(P.layout)} 個聲部）`));
    c.append(chipRow([{ id: 'grid_lead', label: '主唱大圖', icon: 'grid-lead' }, { id: 'grid', label: '均分格', icon: 'grid' }], P.layout.template,
      (id) => { edit((p) => applyLayout(p, id)); rebuild(); }));
    if (P.layout.lead && P.tracks.length) {
      c.append(h('h3', {}, '主唱（先全螢幕的那一位）'));
      c.append(chipRow(P.tracks.map((t) => ({ id: t.key, label: t.en + (t.zh ? ' ' + t.zh : ''), icon: t.slot === 'lead' ? 'star' : null })),
        (P.tracks.find((t) => t.slot === 'lead') || {}).key, (key) => { edit((p) => setLead(p, key)); rebuild(); }));
    }
    c.append(h('h3', {}, '混音預設'));
    c.append(chipRow(PRESET_ORDER.map((id) => ({ id, label: PRESETS[id].zh, icon: PRESETS[id].icon })), resolvePreset(P.mix.preset).id,
      (id) => { if (S.project.mix.preset !== id) { edit((p) => applyMixPreset(p, id)); saveNow(); } rebuild(); }));
    c.append(h('h3', {}, '影片配色'));
    c.append(chipRow([{ id: 'night', label: '夜色' }, { id: 'rose', label: '玫瑰' }, { id: 'blush', label: '粉彩' }], P.theme_name || 'night',
      (id) => { edit((p) => { p.theme_name = id; p.theme = { ...THEMES[id] }; }); rebuild(); }));
    c.append(h('h3', {}, '文字卡'));
    const tx = P.texts;
    const sub = (label, arr, i, max) => field(label, arr[i], max, (v) => edit(() => { arr[i] = v; }));
    c.append(sub('標題格上方小字', tx.tile, 0, 40), sub('標題格中文副標', tx.tile, 3, 40),
      sub('開場副標', tx.opening, 1, 60), sub('片尾大字', tx.end, 0, 20), sub('片尾英文', tx.end, 1, 40), sub('片尾署名', tx.end, 2, 60));
    c.append(h('h3', {}, '已匯出的作品'));
    c.append(rendersList(app));
    };
    fill();
  }, { onClose: () => off() });
}

/* ---------- renders ---------- */
async function getBlob(id) { const r = await db.getMedia(id); return r ? r.blob : null; }

const fileCache = new Map(); // render id -> File, so navigator.share can run synchronously inside the tap (iOS user activation)
const PRELOAD_MAX = 3;
const mkFile = (r, blob) => new File([blob], r.name, { type: r.mime || blob.type || 'video/mp4' });
const isAudio = (r) => /^audio\//.test(r.mime || '');
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

/** Load a render's File into memory ahead of the tap (keeps only the newest few). */
export async function prepareShare(r) {
  if (fileCache.has(r.id)) return fileCache.get(r.id);
  const blob = r.blob || await getBlob(r.id);
  if (!blob) return null;
  const f = mkFile(r, blob);
  fileCache.set(r.id, f);
  while (fileCache.size > PRELOAD_MAX) fileCache.delete(fileCache.keys().next().value);
  return f;
}

export function shareRender(r) {
  const file = r.blob ? mkFile(r, r.blob) : fileCache.get(r.id);
  if (!file) {
    // not loaded yet: load now; a second tap shares synchronously (awaiting IndexedDB here would lose user activation)
    prepareShare(r).then((f) => toast(f ? '已準備好，請再點一次分享' : '找不到檔案'));
    return;
  }
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: r.name }).catch((e) => {
      if (e && e.name === 'AbortError') return;
      if (e && e.name === 'NotAllowedError') { toast('請再點一次分享'); return; }
      toast('分享失敗，可改用下載鍵');
    });
    return;
  }
  if (isStandalone()) { toast('此裝置無法直接分享，請改用下載鍵'); return; }
  downloadBlob(file, r.name);
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function rendersList(app) {
  const P = S.project;
  const wrap = h('div', { class: 'list' });
  if (!P.renders || !P.renders.length) return h('p', {}, '還沒有匯出的作品。');
  const newest = [...P.renders].reverse();
  for (const r of newest.slice(0, PRELOAD_MAX)) prepareShare(r).catch(() => {});
  for (const r of newest) {
    wrap.append(h('div', { class: 'item' },
      h('div', { class: 't' }, h('b', {}, r.name), h('small', {}, `${fmtSize(r.size)} · ${fmtDate(r.at)}${r.draft ? ' · 草稿' : ''}${isAudio(r) ? ' · 音訊' : ''}`)),
      h('button', { class: 'key flat k', 'aria-label': '分享', html: icon('share'), onClick: () => shareRender(r) }),
      h('button', { class: 'key flat k', 'aria-label': '下載', html: icon('download'), onClick: async () => downloadBlob(await getBlob(r.id), r.name) }),
      confirmButton('', async () => { await db.deleteMedia(r.id); fileCache.delete(r.id); mutateQuiet((p) => { p.renders = p.renders.filter((x) => x.id !== r.id); }); wrap.replaceWith(rendersList(app)); },
        { cls: 'key flat k', html: icon('trash'), aria: '刪除（再按一次確認）' })));
  }
  return wrap;
}

export function openExportDone(app, r) {
  const audio = isAudio(r);
  openSheet(audio ? '音訊完成' : r.draft ? '草稿完成' : '成品完成', (c, api) => {
    c.append(h('p', {}, `${r.name} · ${fmtSize(r.size)}`));
    if (r.loudness && Number.isFinite(r.loudness.after)) c.append(h('p', {}, `響度約 ${r.loudness.after.toFixed(1)} LUFS`));
    const src = URL.createObjectURL(r.blob);
    c.append(audio
      ? h('audio', { src, controls: true, preload: 'metadata', style: 'width:100%' })
      : h('video', { src, controls: true, playsinline: true, style: 'width:100%;max-height:46vh;border-radius:14px;background:#000' }));
    c.append(h('div', { class: 'row-actions' },
      h('button', { class: 'pill primary', html: icon('share') + (audio ? ' 分享／存到檔案' : ' 分享／存到相簿'), onClick: () => shareRender(r) }),
      h('button', { class: 'pill', html: icon('download') + ' 下載', onClick: () => downloadBlob(r.blob, r.name) })));
    c.append(h('p', { style: 'margin-top:12px' }, audio ? 'iPhone：在分享選單選「儲存到檔案」即可存成 .wav 檔。' : 'iPhone：在分享選單選「儲存影片」即可存進相簿。'));
  }, { onClose: () => {} });
}

/* ---------- latency ---------- */
export function openLatencySheet(app) {
  openSheet('延遲校準', (c, api) => {
    c.append(h('p', {}, '手機錄音一定有延遲（藍牙耳機更明顯）。校準後，新錄的片段會自動往前補償，疊起來才會對齊。'));
    c.append(h('p', {}, '步驟：拔掉耳機，讓麥克風靠近喇叭，保持安靜，按下開始。會播放 4 聲點擊並錄下來。更換麥克風、耳機或藍牙裝置後請重做。'));
    const out = h('div', { class: 'big-num num' }, S.latency ? S.latency + ' ms' : '— ms');
    c.append(out);
    const btn = h('button', { class: 'pill primary', html: icon('latency') + ' 開始校準' });
    btn.addEventListener('click', async () => {
      btn.disabled = true; out.textContent = '…';
      try {
        const r = await calibrateLatency();
        if (r.ms === null) { out.textContent = '失敗'; toast('沒聽到點擊聲：請拔掉耳機、調高音量，並讓麥克風靠近喇叭', 5000, 'err'); }
        else {
          S.latency = r.ms; await saveSetting('latency', r.ms); out.textContent = r.ms + ' ms'; app.refreshLatency();
          if (r.ms > 150) toast('延遲超過 150 ms，可能是藍牙裝置', 5000);
        }
      } catch { out.textContent = '失敗'; toast('無法使用麥克風，請檢查權限', 4000, 'err'); }
      btn.disabled = false;
    });
    c.append(h('div', { class: 'row-actions' }, btn));
    c.append(h('h3', {}, '手動設定（毫秒）'));
    const man = h('input', { class: 'field num', type: 'text', inputmode: 'numeric', maxlength: 3, value: S.latency || '' });
    man.addEventListener('change', async () => {
      const v = Math.max(0, Math.min(500, parseInt(man.value, 10) || 0));
      S.latency = v; await saveSetting('latency', v); out.textContent = v + ' ms'; app.refreshLatency();
    });
    c.append(man);
  });
}

/* ---------- help ---------- */
export function openHelpSheet() {
  openSheet('怎麼用 AcaLoop', (c) => {
    c.className += ' help';
    c.append(h('div', { class: 'item', style: 'margin-bottom:12px' }, h('span', { html: icon('tip') }), h('div', { class: 't' }, h('b', {}, '請戴上耳機'), h('small', {}, '錄音時才聽得到已錄好的聲部，也不會把喇叭聲錄進去。'))));
    c.append(h('ol', {},
      h('li', { html: '<b>先在紙上排好聲部</b>：最多 8 格最好看。想好每個聲部什麼時候進來、BPM 多少。<b>第一個錄的聲部會成為大格主唱</b>，所以先錄主唱。直式拍攝、臉在畫面中上方。' }),
      h('li', { html: '<b>建專案、校準延遲</b>：點上方專案名稱新增專案。拔掉耳機按碼錶鍵校準一次。設定 BPM、開節拍器（耳機才聽得到，不會進成品）。' }),
      h('li', { html: '<b>錄主唱</b>：回到開頭，按粉紅錄製鍵，選相機（錄影＋錄音）或麥克風（只錄音）。倒數一小節（沒設 BPM 則 3 秒）後開始，再按一次停止。' }),
      h('li', { html: '<b>疊其他聲部</b>：已錄的聲部會從耳機播出。點時間軸最下方的「＋ 新聲部」取消選取，再錄就是新聲部；若選了某聲部，則錄進該聲部（重錄）。長按或連點聲部名稱可改名、換角色。' }),
      h('li', { html: '<b>對齊與彈入時間</b>：選取片段後拖動即可移動（會吸附播放頭、片段邊緣與拍子）。拖每軌左上角的菱形，決定這一格何時彈出。' }),
      h('li', { html: '<b>剪裁與循環</b>：選取片段，拖兩端的把手裁切；播放頭位置按剪刀切開；右下 ⟲ 把手往右拖就會重複（低音、節奏很好用）。' }),
      h('li', { html: '<b>用百分比調平衡</b>：選取片段，上下拖片段裡的細線調音量（顯示 +30%／−20%），連點細線回到 100%。M 靜音、耳機鍵獨奏。建議順序：先低音，再讓主唱最清楚，最後把和聲收進去。' }),
      h('li', { html: '<b>先出草稿，再匯出成品</b>：閃電鍵做低畫質草稿；綠色圓鍵匯出 1080×1920 成品（即時錄製，匯出時請保持螢幕開啟、不要切換 App）。完成後可分享或存到相簿。' }),
      h('li', { html: '<b>匯出音訊</b>：波形鍵把目前的混音匯出成 .wav 檔（和成品影片同樣的聲音），完成後可分享或存到「檔案」。' })));
    c.append(h('h3', {}, '手勢'));
    c.append(h('p', {}, '點空白處選聲部並移動播放頭 · 一指拖曳空白處平移 · 兩指捏合縮放 · 在刻度尺上拖曳可拖動播放頭 · 選取片段後拖曳可移動 · 長按片段開啟選單（複製、剪下、複製到後面、切開、刪除）· 長按空白處貼上 · 連點／長按聲部名稱編輯。'));
    c.append(h('h3', {}, '戶外錄音與降噪'));
    c.append(h('p', {}, '戶外請戴耳機、倒數時保持不動不出聲（App 會用倒數的環境聲學習噪音）、麥克風加防風罩；降噪對穩定的噪音（冷氣、車流、風扇）效果最好，聲部設定裡可選 關／輕／中／強。'));
    c.append(h('h3', {}, '鍵盤（外接鍵盤時）'));
    c.append(h('p', { html: '<span class="kbd">Space</span> 播放 · <span class="kbd">Home</span> 回開頭 · <span class="kbd">R</span> 錄製 · <span class="kbd">S</span> 切開 · <span class="kbd">Del</span> 刪片段 · <span class="kbd">L</span> 循環 · <span class="kbd">M</span> 靜音 · <span class="kbd">+</span><span class="kbd">−</span> 縮放 · <span class="kbd">Ctrl+Z</span>/<span class="kbd">Ctrl+Y</span> 復原／重做 · <span class="kbd">Ctrl+C</span>/<span class="kbd">X</span>/<span class="kbd">V</span> 複製／剪下／貼上 · <span class="kbd">Ctrl+D</span> 複製到後面' }));
    c.append(h('p', { style: 'margin-top:12px' }, 'AcaLoop works entirely on your device. Nothing is uploaded.'));
  });
}

export function openFirstRunTip() {
  openSheet('歡迎使用 AcaLoop', (c, api) => {
    c.append(h('div', { class: 'big-num', html: icon('tip', 'big') }));
    c.append(h('p', { style: 'text-align:center;font-size:16px;color:var(--text)' }, '請戴上耳機再開始錄音。'));
    c.append(h('p', { style: 'text-align:center' }, '這樣才聽得到已錄好的聲部，也不會把喇叭的聲音錄進去。第一次使用建議先按碼錶鍵校準延遲。'));
    c.append(h('div', { class: 'row-actions' },
      h('button', { class: 'pill', onClick: () => { api.close(); openHelpSheet(); } }, '看說明'),
      h('button', { class: 'pill primary', onClick: () => api.close() }, '知道了')));
  }, { onClose: () => saveSetting('seenTip', true) });
}

export { closeSheet, on, emit };
