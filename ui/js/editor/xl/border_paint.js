// V6.1 E3 border-paint state machine + drag rectangle -> one atomic border command per stroke.
// Pure ctx injection: never imports editor.js / raw_editor.js.

import { clamp } from '../../dom.js';
import { t } from '../../i18n.js';
import { toast } from '../../layers.js';

export const BORDER_WIDTH_MIN = 0.5;
export const BORDER_WIDTH_MAX = 4.0;
export const BORDER_PAINT_MODES = ['off', 'draw', 'erase'];

/** Clamp a border width (pt) to 0.5–4.0; non-finite / <=0 becomes 1pt. */
export function clampBorderWidth(pt) {
  const n = Number(pt);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return clamp(Math.round(n * 10) / 10, BORDER_WIDTH_MIN, BORDER_WIDTH_MAX);
}

/**
 * Per-cell border flags [top, right, bottom, left] for a painted drag rectangle.
 * `mode==='erase'` clears all four sides; `'draw'` paints the outer sides of the
 * drag rectangle; `edges==='all'` paints every side of every covered cell.
 */
export function computePaintEdges(r0, c0, r1, c1, r, c, mode = 'draw', edges = 'outer') {
  if (mode === 'erase') return [false, false, false, false];
  if (edges === 'all') return [true, true, true, true];
  if (edges === 'none') return [false, false, false, false];
  return [
    Number(r) === Math.min(r0, r1),
    Number(c) === Math.max(c0, c1),
    Number(r) === Math.max(r0, r1),
    Number(c) === Math.min(c0, c1),
  ];
}

/** Normalize a drag rectangle to 1-based inclusive bounds. */
export function normPaintRect(a, b) {
  return {
    r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c),
    r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c),
  };
}

/**
 * Switch border-paint mode. `ctx` is the drawer-owned paint state object:
 * `{mode, gridEl, overlay, onModeChange}`.
 */
export function setBorderPaint(ctx, mode = 'off') {
  const next = BORDER_PAINT_MODES.includes(mode) ? mode : 'off';
  ctx.mode = next;
  if (ctx.gridEl) ctx.gridEl.classList.toggle('v61-border-paint-on', next !== 'off');
  if (ctx.overlay) ctx.overlay.hidden = next === 'off' || !ctx.rect;
  if (typeof ctx.onModeChange === 'function') ctx.onModeChange(next);
  return next;
}

/**
 * Bind mousedown -> mousemove -> mouseup + Esc to one grid element.
 * `ctx` supplies `{gridEl, overlay, getSel, setSel, getOpts, getGeometry,
 * isProtected, commit, repaint}`.
 * `commit(rect, mode, opts)` must issue exactly one `editor_border` / `raw_border` call.
 * Returns an unbind function.
 */
export function bindBorderPaint(ctx) {
  const gridEl = ctx.gridEl;
  if (!gridEl) return () => {};
  let dragging = false;
  let start = null;
  let rect = null;
  let savedSel = null;

  const placeOverlay = () => {
    if (!ctx.overlay || !rect || ctx.mode === 'off') {
      if (ctx.overlay) ctx.overlay.hidden = true;
      return;
    }
    const g = ctx.getGeometry();
    const x = g.colX(rect.c0);
    const y = g.rowY(rect.r0);
    let w = 0;
    for (let c = rect.c0; c <= rect.c1; c++) w += g.visWidth(c);
    let hgt = 0;
    for (let r = rect.r0; r <= rect.r1; r++) hgt += g.rowH(r);
    Object.assign(ctx.overlay.style, {
      left: x + 'px', top: y + 'px',
      width: Math.max(0, w) + 'px', height: Math.max(0, hgt) + 'px',
    });
    ctx.overlay.hidden = false;
  };

  const cellFromPoint = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest ? el.closest('.eg-cell[data-r][data-c]') : null;
    if (!cell || !gridEl.contains(cell)) return null;
    const r = Number(cell.dataset.r), c = Number(cell.dataset.c);
    return Number.isInteger(r) && Number.isInteger(c) ? { r, c } : null;
  };

  const onDown = (e) => {
    if (!ctx.mode || ctx.mode === 'off' || e.button !== 0) return;
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    e.preventDefault();
    e.stopPropagation();
    if (ctx.isProtected && ctx.isProtected()) { toast(t('xl.protect_guard'), 'err'); return; }
    dragging = true;
    start = cell;
    rect = normPaintRect(cell, cell);
    ctx.rect = rect;
    savedSel = ctx.getSel ? { ...ctx.getSel() } : null;
    placeOverlay();
  };
  const onMove = (e) => {
    if (!dragging || !start) return;
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    rect = normPaintRect(start, cell);
    ctx.rect = rect;
    placeOverlay();
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    const done = rect;
    const mode = ctx.mode;
    rect = null;
    start = null;
    ctx.rect = null;
    if (ctx.overlay) ctx.overlay.hidden = true;
    if (done && ctx.commit) {
      const opts = ctx.getOpts ? ctx.getOpts() : {};
      const result = ctx.commit(done, mode, opts);
      if (result && typeof result.then === 'function') {
        result.then(() => {
          if (savedSel && ctx.setSel) ctx.setSel(savedSel);
          ctx.repaint?.();
        });
      } else {
        if (savedSel && ctx.setSel) ctx.setSel(savedSel);
        ctx.repaint?.();
      }
    } else if (savedSel && ctx.setSel) {
      ctx.setSel(savedSel);
      ctx.repaint?.();
    }
  };
  const onEsc = (e) => {
    if (e.key !== 'Escape' || !ctx.mode || ctx.mode === 'off') return;
    if (document.querySelector('.modal') || document.querySelector('.popover')) return;
    e.stopPropagation();
    e.preventDefault();
    dragging = false;
    rect = null;
    start = null;
    ctx.rect = null;
    if (ctx.overlay) ctx.overlay.hidden = true;
    setBorderPaint(ctx, 'off');
  };

  gridEl.addEventListener('mousedown', onDown, true);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  document.addEventListener('keydown', onEsc, true);
  return () => {
    gridEl.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.removeEventListener('keydown', onEsc, true);
  };
}
