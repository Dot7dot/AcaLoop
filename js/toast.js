// Small floating toasts. ms = 0 keeps the toast until dismissed; opts.onClick makes it tappable.
let root = null;
export function toast(msg, ms = 2600, kind = '', opts = {}) {
  if (!root) root = document.getElementById('toasts');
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
