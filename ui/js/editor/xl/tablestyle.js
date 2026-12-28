// V6.1 E2 Excel table-style gallery + pure cascade layers (12 presets: Light / Medium / Dark × 4).
// Depends only on dom.js / i18n.js / layers.js; never imports editor.js / raw_editor.js.

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { openPopover, closePopover } from '../../layers.js';

/** 12 Excel-style table presets (id 0..11). Colors are Excel 365 blue/green/orange/gray families. */
export const TABLE_STYLES = [
  { id: 0, family: 'light', labelKey: 'xl.ts_light_1', headerBg: '#D9E1F2', headerFg: '#1F3864', bandBg: '#F2F6FC', border: '#B4C6E7' },
  { id: 1, family: 'light', labelKey: 'xl.ts_light_2', headerBg: '#E2EFDA', headerFg: '#375623', bandBg: '#F3F9EE', border: '#C6E0B4' },
  { id: 2, family: 'light', labelKey: 'xl.ts_light_3', headerBg: '#FCE4D6', headerFg: '#833C0C', bandBg: '#FFF3EB', border: '#F8CBAD' },
  { id: 3, family: 'light', labelKey: 'xl.ts_light_4', headerBg: '#EDEDED', headerFg: '#262626', bandBg: '#F7F7F7', border: '#D0D0D0' },
  { id: 4, family: 'medium', labelKey: 'xl.ts_medium_1', headerBg: '#4472C4', headerFg: '#FFFFFF', bandBg: '#D9E1F2', border: '#8EA9DB' },
  { id: 5, family: 'medium', labelKey: 'xl.ts_medium_2', headerBg: '#70AD47', headerFg: '#FFFFFF', bandBg: '#E2EFDA', border: '#A9D18E' },
  { id: 6, family: 'medium', labelKey: 'xl.ts_medium_3', headerBg: '#ED7D31', headerFg: '#FFFFFF', bandBg: '#FCE4D6', border: '#F4B183' },
  { id: 7, family: 'medium', labelKey: 'xl.ts_medium_4', headerBg: '#7F7F7F', headerFg: '#FFFFFF', bandBg: '#EDEDED', border: '#BFBFBF' },
  { id: 8, family: 'dark', labelKey: 'xl.ts_dark_1', headerBg: '#1F3864', headerFg: '#FFFFFF', bandBg: '#2F5597', border: '#8EA9DB' },
  { id: 9, family: 'dark', labelKey: 'xl.ts_dark_2', headerBg: '#375623', headerFg: '#FFFFFF', bandBg: '#548235', border: '#A9D18E' },
  { id: 10, family: 'dark', labelKey: 'xl.ts_dark_3', headerBg: '#833C0C', headerFg: '#FFFFFF', bandBg: '#C55A11', border: '#F4B183' },
  { id: 11, family: 'dark', labelKey: 'xl.ts_dark_4', headerBg: '#262626', headerFg: '#FFFFFF', bandBg: '#404040', border: '#8C8C8C' },
];

export const TABLE_STYLE_FAMILIES = ['light', 'medium', 'dark'];

/** Look up one preset by numeric id; returns null for out-of-range ids. */
export function tableStylePreset(styleId) {
  const id = Number(styleId);
  return TABLE_STYLES[id] || null;
}

/**
 * Resolve the table-style render layer for a 1-based cell `(r, c)`.
 * `tableFormats` entries are `{range:[r0,c0,r1,c1], style}` with 0-based inclusive ranges.
 * Returns `null` when the cell is not covered by any table format, otherwise
 * `{bg, color, border, filter, header, band, style}` for the lowest-priority cascade layer.
 */
export function tableStyleLayers(r, c, tableFormats = []) {
  const rr = Number(r) - 1;
  const cc = Number(c) - 1;
  let hit = null;
  for (const tf of Array.isArray(tableFormats) ? tableFormats : []) {
    const rg = tf && Array.isArray(tf.range) ? tf.range : null;
    if (!rg || rg.length < 4) continue;
    const [r0, c0, r1, c1] = rg.map(Number);
    if (rr >= Math.min(r0, r1) && rr <= Math.max(r0, r1) && cc >= Math.min(c0, c1) && cc <= Math.max(c0, c1)) {
      // Later entries win if two bands overlap (normally the backend removes intersecting bands).
      hit = { range: [r0, c0, r1, c1], style: Number(tf.style) };
    }
  }
  if (!hit) return null;
  const p = tableStylePreset(hit.style);
  if (!p) return null;
  const header = rr === hit.range[0];
  const band = !header && ((rr - hit.range[0]) % 2 === 1);
  return {
    bg: header ? p.headerBg : (band ? p.bandBg : null),
    color: header ? p.headerFg : null,
    border: p.border,
    filter: header,
    header,
    band,
    style: p.id,
  };
}

/** Shorthand alias used by both drawers' rowNode cascade. */
export function tableStyleOf(r, c, tableFormats = []) { return tableStyleLayers(r, c, tableFormats); }

/**
 * Open the 12-preset table style gallery.
 * `ctx`: `{onPreview(styleId|null), onApply(styleId|null), currentStyle?:number}`.
 * Hover updates the temporary preview only; click calls onApply and closes the popover.
 */
export function openTableStyleGallery(anchor, ctx = {}) {
  const gallery = h('div', { id: 'v61-table-style-gallery', class: 'v61-ts-gallery' });
  const previewOf = (id) => {
    if (typeof ctx.onPreview === 'function') ctx.onPreview(id);
  };
  for (const family of TABLE_STYLE_FAMILIES) {
    const items = TABLE_STYLES.filter((p) => p.family === family);
    const title = family === 'light' ? t('xl.ts_family_light')
      : family === 'medium' ? t('xl.ts_family_medium') : t('xl.ts_family_dark');
    const row = h('div', { class: 'v61-ts-family' },
      h('div', { class: 'v61-ts-family__label small dim' }, title));
    for (const p of items) {
      const swatch = h('div', { class: 'v61-ts-swatch' },
        h('div', { class: 'v61-ts-head', style: { background: p.headerBg, color: p.headerFg } }, '▾'),
        h('div', { class: 'v61-ts-band', style: { background: p.bandBg } }),
        h('div', { class: 'v61-ts-band', style: { background: '#FFFFFF' } }));
      const item = h('button', {
        class: 'v61-ts-item' + (ctx.currentStyle === p.id ? ' is-on' : ''),
        type: 'button',
        dataset: { ts: String(p.id), family: p.family },
        title: t(p.labelKey),
      }, swatch, h('span', { class: 'v61-ts-item__label' }, t(p.labelKey)));
      item.addEventListener('mouseenter', () => previewOf(p.id));
      item.addEventListener('focus', () => previewOf(p.id));
      item.addEventListener('click', () => {
        previewOf(null);
        closePopover();
        if (typeof ctx.onApply === 'function') ctx.onApply(p.id);
      });
      row.appendChild(item);
    }
    gallery.appendChild(row);
  }
  gallery.addEventListener('mouseleave', () => previewOf(null));
  const clear = h('button', { class: 'ed-btn v61-ts-clear', type: 'button' }, t('xl.ts_clear'));
  clear.addEventListener('click', () => {
    previewOf(null);
    closePopover();
    if (typeof ctx.onApply === 'function') ctx.onApply(null);
  });
  const body = h('div', { class: 'xl-popover v61-ts-pop' },
    h('div', { class: 'v61-ts-title' }, t('xl.ts_gallery_title'),
      h('span', { class: 'small dim' }, t('xl.ts_hover_hint'))),
    gallery,
    clear);
  return openPopover(anchor, body, { width: 332 });
}
