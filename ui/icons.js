// Minimal stroke icons (24×24 grid). Themes can recolour them via currentColor.
window.ICONS = (() => {
  const s = (d, extra = '') => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" ${extra}>${d}</svg>`
  return {
    back: s('<path d="M20 12H5M11 5l-7 7 7 7"/>'),
    forward: s('<path d="M4 12h15M13 5l7 7-7 7"/>'),
    reload: s('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
    stop: s('<path d="M6 6l12 12M18 6L6 18"/>'),
    plus: s('<path d="M12 4v16M4 12h16"/>'),
    close: s('<path d="M7 7l10 10M17 7L7 17"/>', 'width="12" height="12" stroke-width="2.5"'),
    star: s('<path d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z"/>', 'width="16" height="16"'),
    starOn: s('<path fill="currentColor" d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z"/>', 'width="16" height="16"'),
    menu: s('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    down: s('<path d="M12 4v12M6 11l6 6 6-6M4 21h16"/>'),
    up: s('<path d="M6 15l6-6 6 6"/>', 'width="14" height="14"'),
    dn: s('<path d="M6 9l6 6 6-6"/>', 'width="14" height="14"'),
    x: s('<path d="M7 7l10 10M17 7L7 17"/>', 'width="14" height="14"'),
    folder: s('<path d="M3 6h7l2 2h9v11H3z"/>', 'width="14" height="14"'),
    globe: s('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>', 'width="14" height="14"'),
    sound: s('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 8.5a5 5 0 0 1 0 7"/>', 'width="13" height="13"'),
    muted: s('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>', 'width="13" height="13"'),
    puzzle: s('<path d="M10 3h4v3a2 2 0 1 0 4 0V5h3v6h-2a2 2 0 1 0 0 4h2v6h-6v-2a2 2 0 1 0-4 0v2H5v-6h2a2 2 0 1 0 0-4H5V5h5z"/>'),
    note: s('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="17.5" cy="16" r="2.5" fill="currentColor"/>'),
    pip: s('<rect x="2.5" y="4.5" width="19" height="15"/><rect x="11.5" y="11.5" width="8" height="6" fill="currentColor" stroke="none"/>'),
    bolt: s('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 'width="15" height="15"'),
    boltOn: s('<path fill="currentColor" d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 'width="15" height="15"'),
    sideL: s('<rect x="3" y="4" width="18" height="16"/><path d="M9 4v16M15 9l-3 3 3 3"/>', 'width="15" height="15"'),
    sideR: s('<rect x="3" y="4" width="18" height="16"/><path d="M9 4v16M13 9l3 3-3 3"/>', 'width="15" height="15"'),
    split: s('<rect x="3" y="4" width="18" height="16"/><path d="M12 4v16"/>'),
    splitOn: s('<rect x="3" y="4" width="18" height="16"/><path d="M12 4v16"/><rect x="3" y="4" width="9" height="16" fill="currentColor" stroke="none"/>'),
    splitMark: s('<rect x="3" y="5" width="18" height="14"/><path d="M12 5v14"/>', 'width="11" height="11" stroke-width="2.5"'),
    more: s('<path d="M7 6l6 6-6 6M13 6l6 6-6 6"/>', 'width="14" height="14"'),
  }
})()
