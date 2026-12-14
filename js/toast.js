// Small floating toasts.
let root = null;
export function toast(msg, ms = 2600, kind = '') {
  if (!root) root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  el.setAttribute('role', 'status');
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, ms);
}
