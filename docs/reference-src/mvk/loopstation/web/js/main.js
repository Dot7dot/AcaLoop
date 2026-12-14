// PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
// Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
// gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
// main.js — boot: load state + last project, wire modules, media polling, the per-frame loop and keyboard shortcuts.
// ... [lines 2-54 not recovered] ...
const KEYS = {
  ' ': A.togglePlay, s: A.cut, delete: A.del, backspace: A.del, home: A.toStart, l: A.toggleLoop,
  r: recorder.toggle, m: () => A.toggleMute(), '+': A.zoomIn, '=': A.zoomIn, '-': A.zoomOut, _: A.zoomOut,
// ... [lines 58-93 not recovered] ...
  try {
    const st = await api.state();
    setConstants(st.constants);
    S.projects = st.projects || [];
    S.latency = +st.latency_ms || null;
    emit('settings');
    const name = S.projects.some((p) => p.name === st.last) ? st.last : S.projects[0]?.name;
    if (name) await A.openProject(name);
    else emit('transport');
  } catch (e) {
    toastError('i-folder', e);
  }
}

    if (!opened) emit('transport');
  } catch (e) {
    toastError('i-folder', e);
  }
}
// ... [rest of file not recovered] ...
