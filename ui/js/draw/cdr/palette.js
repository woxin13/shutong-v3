// V6.0 D1: CorelDRAW palette semantics — left = fill, right = outline, "No Color" clears.
// Every application is a single atomic undo step; state chips follow __draw.style.

import { hidePopover } from './chrome.js';

/** Apply a palette color (hex or null) to fill / stroke / none. */
export function applyPaletteColorV2(ctx, hex, target = 'fill') {
  const color = hex === undefined || hex === null ? null : String(hex);
  const mode = target === 'none' ? 'fill' : (target === 'stroke' ? 'stroke' : 'fill');
  // V6.1 D1: on a table object, left click paints selected cell fill, right click cell border color.
  const one = ctx.selection && ctx.selection.length === 1 ? ctx.selection[0] : null;
  if (one && one.type === 'table' && ctx.tableOps) {
    const t = one.table || {};
    if (!ctx.tableSelection) ctx.tableSelection = { r0: 0, c0: 0, r1: (t.rows || 1) - 1, c1: (t.cols || 1) - 1 };
    if (mode === 'stroke') {
      ctx.styleRef.stroke = color || 'none';
      ctx.tableOps.setCellStyle(null, null, { borderColor: color || 'none' });
    } else {
      ctx.styleRef.fill = color || 'none';
      ctx.styleRef.fillOn = !!color;
      ctx.tableOps.setCellStyle(null, null, { fill: color || 'none' });
    }
    ctx.updateColorChips();
    return { fill: ctx.styleRef.fill, stroke: ctx.styleRef.stroke };
  }
  const before = ctx.snapshot();
  if (mode === 'stroke') {
    ctx.styleRef.stroke = color || 'none';
    ctx.applyStyle((s) => { s.stroke = ctx.styleRef.stroke; });
  } else if (color) {
    ctx.styleRef.fill = color;
    ctx.styleRef.fillOn = true;
    ctx.applyStyle((s) => {
      if (!ctx.canFillShape(s)) return;
      if (s.gradient) {
        // Preserve gradient structure; retint its primary color (D1 / U172).
        s.gradient.from = color;
        if (s.fill === 'none') s.fill = color;
      } else if (s.fill === 'pattern' && s.pattern) {
        s.pattern.color = color;
      } else {
        s.fill = color;
      }
    });
    const fc = ctx.qs('#fill-color'), fn = ctx.qs('#fill-none');
    if (fc) fc.value = color;
    if (fn) fn.checked = false;
  } else {
    ctx.styleRef.fill = 'none';
    ctx.styleRef.fillOn = false;
    ctx.applyStyle((s) => {
      if (ctx.canFillShape(s)) {
        s.fill = 'none';
        if (s.gradient) { /* gradient stays dormant until re-enabled via effects */ }
      }
    });
    const fn = ctx.qs('#fill-none');
    if (fn) fn.checked = true;
  }
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  ctx.updateColorChips();
  return { fill: ctx.styleRef.fill, stroke: ctx.styleRef.stroke };
}

/** Bind no-color swatch, no-fill / no-stroke buttons and status bar chips. */
export function bindPaletteEvents(ctx) {
  const q = ctx.qs;
  const nocolor = q('#v41-nocolor');
  if (nocolor) {
    nocolor.addEventListener('click', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'fill'); });
    nocolor.addEventListener('contextmenu', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'stroke'); });
  }
  const noFill = q('#v41-no-fill'), noStroke = q('#v41-no-stroke');
  if (noFill) {
    noFill.addEventListener('click', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'fill'); });
    noFill.addEventListener('contextmenu', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'stroke'); });
  }
  if (noStroke) {
    noStroke.addEventListener('click', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'stroke'); });
    noStroke.addEventListener('contextmenu', (e) => { e.preventDefault(); applyPaletteColorV2(ctx, null, 'fill'); });
  }
  document.querySelectorAll('#v41-swatches .v41-swatch').forEach((el) => {
    el.title = `${el.dataset.color || ''} · ${ctx.t('cdr.palette_swatch_hint')}`;
  });
  const fillChip = q('#st-fill-chip'), strokeChip = q('#st-stroke-chip');
  if (fillChip) fillChip.addEventListener('click', (e) => {
    // V6.5 D-65-06: single-click only; double-click opens the uniform fill dialog.
    if (e.detail !== 1) return;
    applyPaletteColorV2(ctx, ctx.styleRef.fill && ctx.styleRef.fill !== 'none' ? ctx.styleRef.fill : null, 'fill');
  });
  if (strokeChip) {
    strokeChip.addEventListener('click', () => {
      hidePopover();
      ctx.styleRef.strokeChipTarget = true;
      strokeChip.classList.add('is-on');
      if (fillChip) fillChip.classList.remove('is-on');
      ctx.flash(ctx.t('cdr.palette_swatch_hint'));
    });
    strokeChip.addEventListener('dblclick', () => ctx.openOutlinePen());
  }
}
