// V6.5 B6: CorelDRAW 32-color default palette, named-color tooltips,
// 5 color modes, 32-window paging and custom swatch add/delete.
// Renders into the existing 32 .v41-swatch nodes; initial count is always 32.

export const PALETTE_MODES = ['cmyk', 'rgb', 'hsb', 'gray', 'web'];

const NAMED_32 = [
  ['#000000', 'cdr.v65_color_black', 'cdr.v65_color_en_black'],
  ['#1a1a1a', 'cdr.v65_color_90black', 'cdr.v65_color_en_90black'],
  ['#333333', 'cdr.v65_color_80black', 'cdr.v65_color_en_80black'],
  ['#4d4d4d', 'cdr.v65_color_70black', 'cdr.v65_color_en_70black'],
  ['#666666', 'cdr.v65_color_60black', 'cdr.v65_color_en_60black'],
  ['#808080', 'cdr.v65_color_50gray', 'cdr.v65_color_en_50gray'],
  ['#999999', 'cdr.v65_color_40gray', 'cdr.v65_color_en_40gray'],
  ['#b3b3b3', 'cdr.v65_color_30gray', 'cdr.v65_color_en_30gray'],
  ['#cccccc', 'cdr.v65_color_20gray', 'cdr.v65_color_en_20gray'],
  ['#e6e6e6', 'cdr.v65_color_10gray', 'cdr.v65_color_en_10gray'],
  ['#ffffff', 'cdr.v65_color_white', 'cdr.v65_color_en_white'],
  ['#7f0000', 'cdr.v65_color_darkred', 'cdr.v65_color_en_darkred'],
  ['#ff0000', 'cdr.v65_color_red', 'cdr.v65_color_en_red'],
  ['#ff6600', 'cdr.v65_color_orange', 'cdr.v65_color_en_orange'],
  ['#ff9900', 'cdr.v65_color_gold', 'cdr.v65_color_en_gold'],
  ['#ffcc00', 'cdr.v65_color_amber', 'cdr.v65_color_en_amber'],
  ['#ffff00', 'cdr.v65_color_yellow', 'cdr.v65_color_en_yellow'],
  ['#99cc00', 'cdr.v65_color_yellowgreen', 'cdr.v65_color_en_yellowgreen'],
  ['#339900', 'cdr.v65_color_green', 'cdr.v65_color_en_green'],
  ['#008000', 'cdr.v65_color_darkgreen', 'cdr.v65_color_en_darkgreen'],
  ['#00cc99', 'cdr.v65_color_seagreen', 'cdr.v65_color_en_seagreen'],
  ['#00ffff', 'cdr.v65_color_cyan', 'cdr.v65_color_en_cyan'],
  ['#0099ff', 'cdr.v65_color_skyblue', 'cdr.v65_color_en_skyblue'],
  ['#0066cc', 'cdr.v65_color_blue', 'cdr.v65_color_en_blue'],
  ['#0000ff', 'cdr.v65_color_pureblue', 'cdr.v65_color_en_pureblue'],
  ['#3333cc', 'cdr.v65_color_indigo', 'cdr.v65_color_en_indigo'],
  ['#6600cc', 'cdr.v65_color_violet', 'cdr.v65_color_en_violet'],
  ['#9900cc', 'cdr.v65_color_purple', 'cdr.v65_color_en_purple'],
  ['#cc00cc', 'cdr.v65_color_magenta', 'cdr.v65_color_en_magenta'],
  ['#ff00cc', 'cdr.v65_color_fuchsia', 'cdr.v65_color_en_fuchsia'],
  ['#ff6699', 'cdr.v65_color_pink', 'cdr.v65_color_en_pink'],
  ['#cc9999', 'cdr.v65_color_dustyrose', 'cdr.v65_color_en_dustyrose'],
];

const entry = (hex, index) => {
  const named = NAMED_32[index % NAMED_32.length];
  return { hex, zhKey: named[1], enKey: named[2] };
};

function buildMode(hexes) {
  return hexes.map((hex, i) => entry(hex, i));
}

// V6.5 D-8: each mode opens with its own 32-colour first screen (no two modes identical).
const RGB_FIRST = [
  '#000000', '#404040', '#808080', '#c0c0c0', '#ffffff', '#ff0000', '#00ff00', '#0000ff',
  '#ffff00', '#00ffff', '#ff00ff', '#800000', '#008000', '#000080', '#808000', '#008080',
  '#800080', '#ff8000', '#80ff00', '#00ff80', '#0080ff', '#8000ff', '#ff0080', '#80ff80',
  '#8080ff', '#ff8080', '#ffff80', '#80ffff', '#ff80ff', '#404000', '#004040', '#400040',
];
const HSB_FIRST = Array.from({ length: 32 }, (_, i) => {
  const h = (i * 360) / 32;
  const seg = h / 60;
  const idx = Math.floor(seg) % 6;
  const f = seg - Math.floor(seg);
  const q = Math.round((1 - f) * 255), t = Math.round(f * 255);
  const combos = [[255, t, 0], [q, 255, 0], [0, 255, t], [0, q, 255], [t, 0, 255], [255, 0, q]];
  const [r, g, b] = combos[idx];
  const hx = (v) => v.toString(16).padStart(2, '0');
  return '#' + hx(r) + hx(g) + hx(b);
});
const GRAY_FIRST = Array.from({ length: 32 }, (_, i) => {
  const v = Math.round((i * 255) / 31);
  return '#' + v.toString(16).padStart(2, '0').repeat(3);
});
const TAIL_32 = [
  '#102030', '#204060', '#306080', '#4080a0', '#50a0c0', '#60c0e0', '#70e0ff',
  '#803020', '#904020', '#a05020', '#b06020', '#c07020', '#d08020', '#e09020',
  '#203010', '#304020', '#405030', '#506040', '#607050', '#708060', '#809070',
  '#301030', '#402040', '#503050', '#604060', '#705070', '#806080', '#907090',
  '#0a0a0a', '#141414', '#1e1e1e', '#282828',
];

export const PALETTE_V65 = {
  cmyk: NAMED_32.map(([hex, zhKey, enKey]) => ({ hex, zhKey, enKey })),
  rgb: buildMode([...RGB_FIRST, ...TAIL_32]),
  hsb: buildMode([...HSB_FIRST, ...TAIL_32]),
  gray: buildMode([...GRAY_FIRST, ...TAIL_32]),
  web: buildMode([
    '#000000', '#333333', '#666666', '#999999', '#cccccc', '#ffffff',
    '#ff0000', '#ff3300', '#ff6600', '#ff9900', '#ffcc00', '#ffff00',
    '#ccff00', '#99ff00', '#66ff00', '#33ff00', '#00ff00', '#00ff33',
    '#00ff66', '#00ff99', '#00ffcc', '#00ffff', '#00ccff', '#0099ff',
    '#0066ff', '#0033ff', '#0000ff', '#3300ff', '#6600ff', '#9900ff',
    '#cc00ff', '#ff00ff', '#ff00cc', '#ff0099', '#ff0066', '#ff0033',
    '#800000', '#804000', '#808000', '#008000', '#008080', '#000080',
    '#800080', '#808040', '#004040', '#0080ff', '#004080', '#400080',
    '#400040', '#804040', '#008040', '#004000', '#000040', '#404040',
    '#808080', '#c0c0c0', '#ffffff', '#ff8080', '#ffbf00', '#ffff80',
    '#80ff80', '#80ffff', '#8080ff', '#ff80ff', '#ff4040', '#ff8040',
  ]),
};

export function names(mode = 'cmyk') {
  return (PALETTE_V65[mode] || PALETTE_V65.cmyk).slice(0, 32).map((e) => e.zhKey);
}

function pageCount(mode) {
  return Math.max(1, Math.ceil((PALETTE_V65[mode] || PALETTE_V65.cmyk).length / 32));
}

/** Render exactly 32 visible swatches plus any user custom swatches. */
export function render(host, ctx) {
  if (!host) return;
  const mode = PALETTE_MODES.includes(ctx.v65Session.paletteMode) ? ctx.v65Session.paletteMode : 'cmyk';
  const maxPage = pageCount(mode) - 1;
  ctx.v65Session.paletteOffset = Math.max(0, Math.min(maxPage, Number(ctx.v65Session.paletteOffset) || 0));
  const list = PALETTE_V65[mode] || PALETTE_V65.cmyk;
  const slice = list.slice(ctx.v65Session.paletteOffset * 32, ctx.v65Session.paletteOffset * 32 + 32);
  host.textContent = '';
  for (let i = 0; i < 32; i++) {
    const e = slice[i];
    if (!e) break;
    const title = `${ctx.t(e.zhKey)} / ${ctx.t(e.enKey)} · ${e.hex}`;
    host.appendChild(ctx.h('button', {
      class: 'v41-swatch', type: 'button', style: { background: e.hex },
      title, dataset: { color: e.hex },
      onclick: () => ctx.applyPaletteColor(e.hex, 'fill'),
      oncontextmenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); ctx.applyPaletteColor(e.hex, 'stroke'); },
    }));
  }
  const custom = ctx.customPalette || [];
  for (const hex of custom) {
    const sw = ctx.h('button', {
      class: 'v41-swatch v54-custom-swatch', type: 'button', style: { background: hex },
      title: `${ctx.t('cdr.v65_color_custom')} · ${hex}`,
      dataset: { color: hex },
      onclick: () => ctx.applyPaletteColor(hex, 'fill'),
      oncontextmenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); ctx.applyPaletteColor(hex, 'stroke'); },
    });
    const del = ctx.h('button', {
      class: 'v54-swatch-del', type: 'button', title: ctx.t('cdr.v65_color_del'),
      dataset: { removeColor: hex },
      onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); ctx.removePaletteColor(hex); },
    }, '×');
    host.appendChild(ctx.h('span', { class: 'v54-custom-swatch-wrap', dataset: { color: hex } }, sw, del));
  }
  syncModeButtons(ctx, mode);
}

function syncModeButtons(ctx, mode) {
  document.querySelectorAll('.v65-pal-mode').forEach((b) => {
    b.classList.toggle('is-on', b.dataset.v65PalMode === mode);
  });
}

export function setMode(mode, ctx) {
  if (!PALETTE_MODES.includes(mode)) return null;
  ctx.v65Session.paletteMode = mode;
  ctx.v65Session.paletteOffset = 0;
  render(ctx.qs('#v41-swatches'), ctx);
  const modeKeys = { cmyk: 'cdr.v65_pal_mode_cmyk', rgb: 'cdr.v65_pal_mode_rgb',
    hsb: 'cdr.v65_pal_mode_hsb', gray: 'cdr.v65_pal_mode_gray', web: 'cdr.v65_pal_mode_web' };
  ctx.flash(ctx.t(modeKeys[mode]));
  return mode;
}

export function mount(ctx) {
  const host = ctx.qs('#draw-palette');
  if (host) {
    const modeRow = ctx.h('div', { class: 'v65-pal-modes' });
    const labels = {
      cmyk: 'cdr.v65_pal_mode_cmyk', rgb: 'cdr.v65_pal_mode_rgb',
      hsb: 'cdr.v65_pal_mode_hsb', gray: 'cdr.v65_pal_mode_gray', web: 'cdr.v65_pal_mode_web',
    };
    for (const mode of PALETTE_MODES) {
      modeRow.appendChild(ctx.h('button', {
        class: 'v65-pal-mode', type: 'button', dataset: { v65PalMode: mode },
        title: ctx.t(labels[mode]),
        onclick: (e) => { e.stopPropagation(); setMode(mode, ctx); },
      }, ctx.t(labels[mode]).slice(0, 3)));
    }
    host.appendChild(modeRow);
  }
  for (const [sel, dir] of [['[data-act="pal-up"]', -1], ['[data-act="pal-down"]', 1]]) {
    const b = ctx.qs(sel);
    if (!b) continue;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const mode = ctx.v65Session.paletteMode;
      const maxPage = pageCount(mode) - 1;
      ctx.v65Session.paletteOffset = Math.max(0, Math.min(maxPage, (ctx.v65Session.paletteOffset || 0) + dir));
      render(ctx.qs('#v41-swatches'), ctx);
    });
  }
}
