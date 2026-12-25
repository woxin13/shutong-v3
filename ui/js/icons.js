// Inline SVG icon set (24 grid, stroke=currentColor). No emoji, no icon fonts.

export const ICONS = {
  import: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  upload: '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 20h16"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
  sliders: '<path d="M4 6h8M16 6h4M4 12h4M12 12h8M4 18h10M18 18h2"/><circle cx="14" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  model: '<rect x="5" y="5" width="14" height="14" rx="3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  params: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M1 14h6M9 8h6M17 16h6"/>',
  results: '<path d="M4 20v-9M10 20V4M16 20v-6M22 20H2"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>',
  play: '<path d="M7 4l12 8-12 8z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3M8 21v-7h8v7"/>',
  open: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  warn: '<path d="M12 3l9.5 16.5H2.5z"/><path d="M12 9v5M12 17.5v.5"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4l11-11-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>',
  fx: '<path d="M5 20V8a3 3 0 013-3h2"/><path d="M4 12h7"/><path d="M13 10l6 8M19 10l-6 8"/>',
  reset: '<path d="M4 4v6h6"/><path d="M4.6 15a8 8 0 101.6-7.4L4 10"/>',
  collapse: '<path d="M15 6l-6 6 6 6"/>',
  expand: '<path d="M9 6l6 6-6 6"/>',
  refresh: '<path d="M20 11A8 8 0 105.6 6.4L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0013.4 4.6L20 16"/><path d="M20 20v-4h-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.8 1.8M17.2 17.2L19 19M19 5l-1.8 1.8M6.8 17.2L5 19"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  drag: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  sigma: '<path d="M18 5H6l7 7-7 7h12"/>',
  brain: '<path d="M10 4a3 3 0 00-3 2.8A3.5 3.5 0 006 13a3 3 0 003 3h1v3h4v-3h1a3 3 0 003-3 3.5 3.5 0 00-1-6.2A3 3 0 0014 4a2.5 2.5 0 00-2 1 2.5 2.5 0 00-2-1z"/><path d="M12 4v15"/>',
  gauge: '<path d="M4 16a8 8 0 1116 0"/><path d="M12 16l4-5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
  export: '<path d="M12 3v12M7 11l5 5 5-5M4 20h16"/>',
  download: '<path d="M12 3v12M7 11l5 5 5-5M4 20h16"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  winMin: '<path d="M5 12h14"/>',
  winMax: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  winRestore: '<rect x="7" y="8" width="11" height="11" rx="2"/><path d="M5 15V7a2 2 0 012-2h8"/>',
  winClose: '<path d="M6 6l12 12M18 6L6 18"/>',
  lang: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 115 .5c0 1.5-2.5 2-2.5 3.5M12 16.5v.5"/>',
  wand: '<path d="M5 19L16 8"/><path d="M15 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/><path d="M19 13l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
  box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  pie: '<path d="M12 3a9 9 0 109 9h-9z"/><path d="M12 3a9 9 0 019 9h-3a6 6 0 00-6-6z"/>',
  line: '<path d="M4 18l5-7 4 3 6-9"/>',
  bar: '<path d="M4 20V10M8 20V5M12 20v-7M16 20V8M20 20v-4"/>',
  scatter: '<circle cx="7" cy="15" r="1.6"/><circle cx="12" cy="9" r="1.6"/><circle cx="17" cy="13" r="1.6"/><circle cx="15" cy="5" r="1.6"/><circle cx="6" cy="7" r="1.6"/>',
  radar: '<path d="M12 3l8 6-3 10H7L4 9z"/><path d="M12 8l4 3-1.5 5h-5L8 11z"/>',
  combo: '<path d="M4 20v-8M8 20v-5M12 20V8M16 20v-6"/><path d="M4 9l5-4 4 5 6-6"/>',
  fan: '<path d="M4 18c4-2 12-2 16 0M5 14c4-2 10-2 14 0M7 10c3-1 7-1 10 0"/>',
  tornado: '<path d="M4 6h16M6 10h12M8 14h8M10 18h4"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M8 11h6M11 8v6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M8 11h6"/>',
  heat: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  waterfall: '<path d="M4 18h4v-6H4zM10 12h4V6h-4zM16 8h4V4h-4z"/>',
  cdf: '<path d="M4 19c4 0 6-1 8-5s4-9 8-10"/>',
  dots: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 00-5 5L4 17l3 3 5.5-5.5a4 4 0 005-5l-2.5 2.5-2.5-2.5z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  hash: '<path d="M9 3L7 21M17 3l-2 18M4 8h17M3 16h17"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  funnel: '<path d="M3 5h18l-7 8v5l-4 2v-7z"/>',
  treemap: '<rect x="3" y="4" width="9" height="16" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="14" y="13" width="7" height="7" rx="1"/>',
  candle: '<path d="M7 4v3M7 17v3M17 3v4M17 16v5"/><rect x="5" y="7" width="4" height="10" rx="1"/><rect x="15" y="7" width="4" height="9" rx="1"/>',
  lollipop: '<path d="M4 7h9M4 12h13M4 17h7"/><circle cx="16" cy="7" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="14" cy="17" r="2"/>',
  step: '<path d="M3 18h5v-6h5V6h8"/>',
  qq: '<path d="M4 20L20 4"/><circle cx="6" cy="17" r="1.4"/><circle cx="10" cy="12" r="1.4"/><circle cx="15" cy="9" r="1.4"/><circle cx="19" cy="6" r="1.4"/>',
  rope: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};

export function icon(name, size = 18, cls = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

let markSeq = 0;
export function brandMark(size = 28) {
  const id = 'bm' + (++markSeq);
  return `<svg class="brand__mark" width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0" style="stop-color:var(--accent-teal)"/><stop offset=".46" style="stop-color:var(--accent-sky)"/><stop offset="1" style="stop-color:var(--accent-indigo)"/>
    </linearGradient></defs>
    <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#${id})" opacity=".14"/>
    <rect x="1" y="1" width="30" height="30" rx="9" stroke="url(#${id})" stroke-width="1.6"/>
    <path d="M5.5 22c3.2 0 3.4-11 6.8-11s3.6 8 6.4 8 3.3-5 7.8-5" stroke="url(#${id})" stroke-width="2.1" stroke-linecap="round"/>
    <path d="M7 25.5h18" stroke="url(#${id})" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>
  </svg>`;
}

// Label maps for the chart type picker
export const CHART_ICONS = {
  histogram: 'bar', bar: 'bar', barh: 'bar', stacked: 'layers', line: 'line', area: 'line', step: 'step', pie: 'pie', doughnut: 'pie',
  scatter: 'scatter', bubble: 'scatter', radar: 'radar', combo: 'combo', box: 'box', heatmap: 'heat', waterfall: 'waterfall',
  fan: 'fan', tornado: 'tornado', convergence: 'chart', cdf: 'cdf', gauge: 'gauge',
  lollipop: 'lollipop', pareto: 'bar', funnel: 'funnel', treemap: 'treemap', candlestick: 'candle', qq: 'qq',
  density: 'line', pp: 'qq', violin: 'box', ridgeline: 'area', errorbar: 'step', stackarea: 'layers', rose: 'pie',
  dumbbell: 'lollipop', bullet: 'bar', hexbin: 'heat', contour: 'heat', corr: 'heat', spectrum: 'bar', scalogram: 'heat',
  roc: 'line', residual: 'scatter',
};
