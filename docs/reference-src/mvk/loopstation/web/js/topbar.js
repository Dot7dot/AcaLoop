// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// topbar.js — top bar: project menu (list + new), import / record, BPM, metronome / snap / latency, export with progress ring.
import { S, on, edit, emit, flush, persist } from './store.js';
import * as api from './api.js';
import { openProject, newProject, ensureProject } from './actions.js';
import * as recorder from './recorder.js';
import { calibrate } from './latency.js';
import { pickFiles } from './dropzone.js';
import { redraw } from './timeline.js';
import { $, el, icon, setIcon, retip, toastError } from './ui.js';

// ... [lines 11-33 not recovered] ...
  on('settings', (d) => $('#b-lat').classList.toggle('busy', !!d?.calibrating));
// ... [lines 35-44 not recovered] ...
  $('#b-metro').classList.toggle('on', !!S.metro);
  $('#b-metro').setAttribute('aria-pressed', String(!!S.metro));
  $('#b-magnet').classList.toggle('on', !!S.snap);
  $('#b-magnet').setAttribute('aria-pressed', String(!!S.snap));
// ... [lines 49-51 not recovered] ...
  rec.classList.toggle('live', live);
// ... [lines 53-64 not recovered] ...
    onclick: () => { closeMenu(); openProject(q.name).catch((e) => toastError('i-folder', e)); },
  }, icon('i-folder'), el('span', {}, q.title || q.name), el('span', { class: 'num dim' }, String(q.tracks))));
  const add = el('button', { class: 'item add', type: 'button', role: 'menuitem', 'aria-label': '新專案', 'data-tip': '新專案' },
    icon('i-plus'));
  add.addEventListener('click', () => {
    const inp = el('input', { class: 'in', 'aria-label': '新專案', maxlength: 60 });
    add.replaceWith(el('div', { class: 'item add editing' }, icon('i-plus'), inp));
    inp.focus();
    inp.addEventListener('keydown', async (e) => {
// ... [lines 74-74 not recovered] ...
      if (e.key === 'Escape') closeMenu();
      if (e.key !== 'Enter' || !inp.value.trim()) return;
      closeMenu();
      try { await newProject(inp.value.trim()); } catch (err) { toastError('i-plus', err); }
    });
  });
  m.replaceChildren(...items, add);
// ... [rest of file not recovered] ...
