// Small floating toasts. ms = 0 keeps the toast until dismissed; opts.onClick makes it tappable.
let root = null;
let watching = false;

// Keep the toast stack above whatever is docked at the bottom (transport + clip/range toolbar),
// so toasts never cover interactive chrome. Exposed as the --toast-bottom CSS variable.
function updateOffset() {
  let top = window.innerHeight;
  for (const id of ['transport', 'clipbar', 'rangebar']) {
    const e = document.getElementById(id);
    if (!e || e.hidden) continue;
    const r = e.getBoundingClientRect();
    if (r.height > 0) top = Math.min(top, r.top);
  }
  document.documentElement.style.setProperty('--toast-bottom', Math.max(0, Math.round(window.innerHeight - top)) + 8 + 'px');
}
function watchChrome() {
  if (watching) return;
  watching = true;
  updateOffset();
  window.addEventListener('resize', updateOffset);
  window.addEventListener('orientationchange', updateOffset);
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(updateOffset);
    for (const id of ['app', 'transport', 'clipbar', 'rangebar']) { const e = document.getElementById(id); if (e) ro.observe(e); }
  }
}
export function toast(msg, ms = 2600, kind = '', opts = {}) {
  if (!root) root = document.getElementById('toasts');
  watchChrome();
  updateOffset();
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  el.setAttribute('role', 'status');
  const hide = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); };
  if (opts.onClick) {
    el.style.pointerEvents = 'auto';
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => { opts.onClick(); hide(); });
  }
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  if (ms > 0) setTimeout(hide, ms);
  return { el, hide };
}
