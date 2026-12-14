// Small popover menu opened by a long press (clip actions, paste). One menu at a time.
import { h } from './dom.js';

let el = null;
let openedAt = 0;
let cleanup = [];

export function closeContextMenu() {
  for (const f of cleanup) f();
  cleanup = [];
  if (el) { const e = el; el = null; e.classList.remove('in'); setTimeout(() => e.remove(), 150); }
}

export const contextMenuOpen = () => !!el;

/**
 * @param {number} x viewport x of the finger
 * @param {number} y viewport y of the finger
 * @param {{label?:string, onClick?:Function, disabled?:boolean, danger?:boolean, sep?:boolean}[]} items
 */
export function openContextMenu(x, y, items) {
  closeContextMenu();
  const menu = h('div', { id: 'ctx-menu', role: 'menu' });
  for (const it of items) {
    if (it.sep) { menu.append(h('hr')); continue; }
    const b = h('button', { role: 'menuitem', class: it.danger ? 'danger' : '', disabled: it.disabled }, it.label);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (performance.now() - openedAt < 150) return; // ignore the tail of the long press itself
      closeContextMenu();
      if (it.onClick) it.onClick();
    });
    menu.append(b);
  }
  document.body.append(menu);
  el = menu;
  openedAt = performance.now();
  // place above the finger (so the hand does not cover it), flip below when there is no room, keep on screen
  const vw = window.innerWidth, vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  let left = Math.min(Math.max(8, x - r.width / 2), vw - r.width - 8);
  let top = y - r.height - 28;
  let below = false;
  if (top < 8) { top = Math.min(y + 28, vh - r.height - 8); below = true; }
  top = Math.max(8, top);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.style.setProperty('--ox', Math.round(x - left) + 'px');
  menu.style.setProperty('--oy', below ? '0%' : '100%');
  requestAnimationFrame(() => menu.classList.add('in'));

  const onDown = (e) => { if (!menu.contains(e.target)) closeContextMenu(); };
  const onKey = (e) => { if (e.key === 'Escape') closeContextMenu(); };
  // pointerdown in the capture phase so a tap elsewhere closes the menu first
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', closeContextMenu);
  cleanup.push(() => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', closeContextMenu); });
}
