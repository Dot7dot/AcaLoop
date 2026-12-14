// Tiny DOM helpers and the bottom-sheet component.
import { icon } from '../icons.js';

export const $ = (s, r = document) => r.querySelector(s);

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

let current = null;

export function closeSheet() {
  if (!current) return;
  const { root, onClose } = current;
  current = null;
  root.classList.remove('open');
  setTimeout(() => { if (!current) root.innerHTML = ''; }, 350);
  if (onClose) onClose();
}

/** Open a bottom sheet. build(content, api) fills the body. Returns {content, close, setTitle}. */
export function openSheet(title, build, { onClose } = {}) {
  const root = document.getElementById('sheet-root');
  if (current) { root.innerHTML = ''; current = null; }
  const content = h('div', { class: 'content' });
  const titleEl = h('h2', {}, title);
  const closeBtn = h('button', { class: 'key flat', 'aria-label': '關閉', html: icon('close'), onClick: closeSheet });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-label': title },
    h('div', { class: 'grabber' }), h('header', {}, titleEl, closeBtn), content);
  const backdrop = h('div', { class: 'backdrop', onClick: closeSheet });
  root.innerHTML = '';
  root.append(backdrop, sheet);
  current = { root, onClose };
  const api = { content, close: closeSheet, setTitle: (t) => { titleEl.textContent = t; } };
  build(content, api);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));
  return api;
}

export const sheetOpen = () => !!current;

/** Button that needs a second tap within 3 s ("confirm tap"). Pass {html} for an icon-only button. */
export function confirmButton(label, onConfirm, { cls = 'pill danger', armedLabel = '再按一次確認', html = '', aria = '' } = {}) {
  let timer = 0;
  const b = h('button', { class: cls, 'aria-label': aria || label || undefined });
  const idle = () => { delete b.dataset.armed; b.classList.remove('armed'); if (html) b.innerHTML = html; else b.textContent = label; };
  idle();
  b.addEventListener('click', () => {
    if (b.dataset.armed) { clearTimeout(timer); idle(); onConfirm(); return; }
    b.dataset.armed = '1'; b.classList.add('armed');
    if (!html) b.textContent = armedLabel;
    timer = setTimeout(idle, 3000);
  });
  return b;
}
