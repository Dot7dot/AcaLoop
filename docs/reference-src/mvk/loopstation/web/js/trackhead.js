// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// ... [lines 1-16 not recovered] ...
  for (const h of box.querySelectorAll('.head[data-key]')) h.classList.toggle('sel', h.dataset.key === S.sel.track);
// ... [lines 18-19 not recovered] ...
function label(tr) {
  const lab = el('div', { class: 'label', 'data-tip': tr.zh ? `${tr.en} ${tr.zh}` : tr.en },
    el('span', { class: 'en' }, tr.en || tr.key), tr.zh ? el('span', { class: 'zh' }, tr.zh) : null);
  lab.addEventListener('dblclick', (e) => { e.stopPropagation(); editLabel(tr, lab); });
  return lab;
}

function editLabel(tr, lab) {
  const en = el('input', { class: 'in en', value: tr.en || '', 'aria-label': 'EN', maxlength: 24 });
  const zh = el('input', { class: 'in zh', value: tr.zh || '', 'aria-label': '中文', maxlength: 12 });
  const form = el('div', { class: 'label editing' }, en, zh);
  lab.replaceWith(form);
  en.focus();
  en.select();
  let done = false;
  const commit = (ok) => {
    if (done) return;
    done = true;
    if (ok && (en.value.trim() !== (tr.en || '') || zh.value.trim() !== (tr.zh || ''))) {
      edit(() => { tr.en = en.value.trim() || tr.en; tr.zh = zh.value.trim(); });
    }
    render(true);
  };
  for (const inp of [en, zh]) {
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit(true);
      if (e.key === 'Escape') commit(false);
    });
  }
  form.addEventListener('focusout', () => setTimeout(() => { if (!form.contains(document.activeElement)) commit(true); }, 0));
}

function trash(tr) {
  const b = iconButton('i-trash', '刪除聲部', '', 'ib sm trash');
  b.append(led());
  if (armed.has(tr.key)) b.classList.add('armed');
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (armed.has(tr.key)) {                    // second click within 3 s deletes
      clearTimeout(armed.get(tr.key));
      armed.delete(tr.key);
      removeTrack(tr.key);
      return;
    }
    armed.set(tr.key, setTimeout(() => { armed.delete(tr.key); render(); }, 3000));
    b.classList.add('armed');
  });
  return b;
}

function row(tr) {
  const mute = iconButton(tr.mute ? 'i-mute' : 'i-volume', '靜音', 'M', `ib sm mute${tr.mute ? ' on' : ''}`);
  mute.setAttribute('aria-pressed', String(!!tr.mute));
  mute.append(led());
  mute.addEventListener('click', (e) => { e.stopPropagation(); toggleMute(tr.key); });
  const solo = iconButton('i-solo', '獨奏', '', `ib sm solo${S.solo.has(tr.key) ? ' on' : ''}`);
  solo.setAttribute('aria-pressed', String(S.solo.has(tr.key)));
  solo.append(led());
  solo.addEventListener('click', (e) => { e.stopPropagation(); toggleSolo(tr.key); });
// ... [lines 80-82 not recovered] ...
    class: `head${S.sel.track === tr.key ? ' sel' : ''}${tr.mute ? ' muted' : ''}`, 'data-key': tr.key,
    style: `--c:${rgba(tr.color || [200, 200, 200])}`,
    onclick: () => select(tr.key, S.sel.clip && tr.clips?.some((c) => c.id === S.sel.clip) ? S.sel.clip : null),
// ... [rest of file not recovered] ...
