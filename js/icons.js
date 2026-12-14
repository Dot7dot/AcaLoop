// Inline SVG sprite (24px grid, stroke 1.5, round caps). Use: icon('play') -> <svg><use href="#i-play"/></svg>
const P = {
  play: '<path d="M8 5.2v13.6a.6.6 0 0 0 .9.5l10.6-6.8a.6.6 0 0 0 0-1L8.9 4.7a.6.6 0 0 0-.9.5z" fill="currentColor"/>',
  pause: '<rect x="6.5" y="5" width="3.8" height="14" rx="1.2" fill="currentColor"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.2" fill="currentColor"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/>',
  'to-start': '<path d="M6 5v14"/><path d="M19 5.5v13L9.5 12z" fill="currentColor"/>',
  loop: '<path d="M17 3l3 3-3 3"/><path d="M4 11v-1a4 4 0 0 1 4-4h12"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v1a4 4 0 0 1-4 4H4"/>',
  cut: '<circle cx="6" cy="6.5" r="2.8"/><circle cx="6" cy="17.5" r="2.8"/><path d="M8.3 8.2L20 18.5"/><path d="M8.3 15.8L20 5.5"/>',
  rec: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>',
  cam: '<rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 10.5L21 7.5v9l-5.5-3"/>',
  import: '<path d="M12 3.5v11"/><path d="M7.5 10.5l4.5 4.5 4.5-4.5"/><path d="M4 16.5v2a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-2"/>',
  export: '<path d="M12 15V4"/><path d="M7.5 8l4.5-4.5L16.5 8"/><path d="M4 16.5v2A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-2"/>',
  share: '<path d="M12 3.5v11"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M6 12H5.5A1.5 1.5 0 0 0 4 13.5v5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-5a1.5 1.5 0 0 0-1.5-1.5H18"/>',
  download: '<path d="M12 4v11"/><path d="M7.5 11l4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>',
  draft: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
  film: '<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8.5 3.5v17M15.5 3.5v17M4 8.5h4.5M4 15.5h4.5M15.5 8.5H20M15.5 15.5H20"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  volume: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  solo: '<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.8"/>',
  metronome: '<path d="M9.5 3h5l3.5 18H6z"/><path d="M12 16.5L16 7"/><path d="M9.5 21h5"/>',
  magnet: '<path d="M6 3.5v8a6 6 0 0 0 12 0v-8"/><path d="M6 7.5h4v-4M14 7.5h4"/>',
  latency: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4.5l2.5 2"/><path d="M9.5 3h5"/>',
  trash: '<path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l.9 12.5h9.2L17.5 7"/><path d="M10 11v5M14 11v5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chevron: '<path d="M6.5 9.5l5.5 5.5 5.5-5.5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7"/><path d="M12 16.8v.2"/>',
  folder: '<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  'grid-lead': '<rect x="3.5" y="3.5" width="11" height="11" rx="2"/><rect x="16.5" y="3.5" width="4" height="5" rx="1.2"/><rect x="16.5" y="10.5" width="4" height="5" rx="1.2"/><rect x="3.5" y="16.5" width="4" height="4" rx="1.2"/><rect x="9.5" y="16.5" width="5" height="4" rx="1.2"/><rect x="16.5" y="17" width="4" height="3.5" rx="1.2"/>',
  grid: '<rect x="3.5" y="3.5" width="7.5" height="7" rx="2"/><rect x="13" y="3.5" width="7.5" height="7" rx="2"/><rect x="3.5" y="13.5" width="7.5" height="7" rx="2"/><rect x="13" y="13.5" width="7.5" height="7" rx="2"/>',
  wave: '<path d="M4 12h1.5M8 8v8M12 4.5v15M16 8v8M20 11v2"/>',
  bass: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path d="M15.5 12h5"/>',
  dry: '<path d="M12 4c3 4 5 6.5 5 9.5a5 5 0 0 1-10 0C7 10.5 9 8 12 4z"/>',
  hall: '<path d="M4 20V10a8 8 0 0 1 16 0v10"/><path d="M9 20v-5.5a3 3 0 0 1 6 0V20"/>',
  star: '<path d="M12 3.8l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 17l-5.2 2.8 1-5.8L3.6 9.9l5.8-.8z"/>',
  edit: '<path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
  drop: '<rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-dasharray="3 3"/><path d="M12 8v7M8.8 12l3.2 3.2 3.2-3.2"/>',
  logo: '<path d="M12 4.5a7.5 7.5 0 1 0 7.5 7.5"/><circle cx="17.5" cy="6.5" r="2.2" fill="currentColor"/>',
  paste: '<rect x="5" y="4.5" width="14" height="16" rx="2.5"/><path d="M9 4.5v-1h6v1"/><path d="M9 11h6M9 15h4"/>',
  tip: '<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.8"/>',
};

export function installIcons() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('style', 'position:absolute;width:0;height:0');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = Object.entries(P).map(([k, v]) =>
    `<symbol id="i-${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${v}</symbol>`).join('');
  document.body.prepend(svg);
}

export function icon(name, cls = '') {
  return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}
