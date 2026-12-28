// V6.1 E4 Ctrl+wheel cursor-anchored zoom + fit-window helper (view state only; never persisted).
// Pure event binding / geometry math; no imports from editor.js / raw_editor.js.

import { clamp } from '../../dom.js';
import { visWidths } from './geom.js';

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4.0;

/** Zoom contract: clamp 10–400% rounded to two decimals (keeps 1.2 / 1.1 exact). */
export function clampZoom(z) {
  const n = Number(z);
  return clamp(Math.round((Number.isFinite(n) ? n : 1) * 100) / 100, ZOOM_MIN, ZOOM_MAX);
}

/**
 * Map a visible (unzoomed, header-excluded) coordinate to the 1-based logical cell.
 * Uses visWidths / rowOffsets so hidden rows and columns are folded out.
 */
export function logicalCellAtVisible(geom, visX, visY) {
  const widths = geom.widths || [];
  const hiddenCols = (geom.hidden && geom.hidden.cols) || [];
  const rowOffsets = geom.rowOffsets || [0];
  const total = Math.max(1, Number(geom.total) || 0);
  const colsCount = Math.max(1, Number(geom.colsCount || widths.length) || 1);
  const vw = visWidths(widths, hiddenCols);
  let c = 1, acc = 0;
  for (let i = 0; i < vw.length; i++) {
    if (acc + vw[i] > visX) { c = i + 1; break; }
    acc += vw[i];
    c = Math.min(colsCount, i + 2);
  }
  let r = 1;
  for (let i = 1; i <= total; i++) {
    if ((rowOffsets[i] || 0) > visY) { r = i; break; }
    r = Math.min(total, i + 1);
  }
  return { r, c };
}

/**
 * Read the unzoomed visible geometry that the drawers render from visWidths / visOffsets.
 * `offsetWidth` / inline `style.top` are layout px (unaffected by CSS `zoom`), and the
 * rendered `.eg-hcell[data-c]` / `.eg-row[data-r]` already skip hidden rows/columns,
 * preserving logical row/column jump numbers.
 */
function readVisibleGeom(gridEl, api) {
  if (typeof api.geom === 'function') {
    const g = api.geom();
    if (g && Array.isArray(g.rowOffsets)) return g;
  }
  const head = gridEl.querySelector('.eg-head');
  const corner = head ? head.querySelector('.eg-corner') : null;
  const headH = head ? (parseFloat(head.style.height) || head.offsetHeight || 30) : 30;
  const rowNumW = corner ? (parseFloat(corner.style.width) || corner.offsetWidth || 46) : 46;
  const cols = [];
  let accX = rowNumW;
  if (head) {
    for (const cell of head.querySelectorAll('.eg-hcell[data-c]')) {
      const w = parseFloat(cell.style.width) || cell.offsetWidth || 96;
      cols.push({ c: Number(cell.dataset.c), start: accX, width: w });
      accX += w;
    }
  }
  const rows = [];
  for (const row of gridEl.querySelectorAll('.eg-row[data-r]')) {
    const top = parseFloat(row.style.top);
    const height = parseFloat(row.style.height) || row.offsetHeight || 30;
    if (!Number.isFinite(top)) continue;
    rows.push({ r: Number(row.dataset.r), start: top, height });
  }
  rows.sort((a, b) => a.start - b.start);
  return { headH, rowNumW, cols, rows };
}

/** Resolve the exact logical cell point under a content coordinate (unzoomed layout px). */
function anchorAt(geom, contentX, contentY) {
  const cols = geom.cols || [];
  let col = cols[cols.length - 1] || null;
  for (const c of cols) {
    if (contentX >= c.start && contentX < c.start + c.width) { col = c; break; }
    if (contentX < c.start) break;
  }
  const rows = geom.rows || [];
  let row = rows[rows.length - 1] || null;
  for (const r of rows) {
    if (contentY >= r.start && contentY < r.start + r.height) { row = r; break; }
    if (contentY < r.start) break;
  }
  const colStart = col ? col.start : (geom.rowNumW || 46);
  const rowStart = row ? row.start : (geom.headH || 30);
  return {
    r: row ? row.r : 1,
    c: col ? col.c : 1,
    colStart,
    rowStart,
    offsetX: contentX - colStart,
    offsetY: contentY - rowStart,
  };
}

const restoreTokens = new WeakMap();

/**
 * Keep the anchor scroll offsets stable after CSS `zoom` changes.
 * The drawer's `scroll` -> rAF paintWindow -> ensureVisible(active cell) path can
 * snap `scrollTop` back to 0 on the next frame; guard that until the browser has
 * settled, then restore on double rAF + short timers while respecting user input
 * and zoom changes.
 */
function restoreAnchorScroll(gridEl, api, next, targetLeft, targetTop) {
  const prev = restoreTokens.get(gridEl);
  if (prev) prev.cancel();
  let active = true;
  const timers = [];
  const rafs = [];
  const native = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  const nativeGet = native && native.get;
  const nativeSet = native && native.set;
  let guarded = false;

  const cancel = () => {
    if (!active) return;
    active = false;
    timers.forEach(clearTimeout);
    rafs.forEach(cancelAnimationFrame);
    gridEl.removeEventListener('wheel', onUserInput, true);
    gridEl.removeEventListener('pointerdown', onUserInput, true);
    gridEl.removeEventListener('touchstart', onUserInput, true);
    gridEl.removeEventListener('keydown', onUserInput, true);
    if (guarded) { delete gridEl.scrollTop; guarded = false; }
    if (restoreTokens.get(gridEl) === token) restoreTokens.delete(gridEl);
  };
  const token = { cancel };
  restoreTokens.set(gridEl, token);

  // Only needed when the vertical anchor requires a positive scrollTop: ignore
  // `ensureVisible`'s snap-to-active-cell zero writes during this short window.
  if (targetTop > 0 && nativeGet && nativeSet) {
    Object.defineProperty(gridEl, 'scrollTop', {
      configurable: true,
      get() { return nativeGet.call(gridEl); },
      set(v) { if (Number(v) === 0) return; nativeSet.call(gridEl, v); },
    });
    guarded = true;
  }
  function onUserInput(e) {
    if (e.type === 'wheel' && (e.ctrlKey || e.metaKey)) return; // ctrl+wheel is zoom, not scroll
    cancel();
  }
  gridEl.addEventListener('wheel', onUserInput, true);
  gridEl.addEventListener('pointerdown', onUserInput, true);
  gridEl.addEventListener('touchstart', onUserInput, true);
  gridEl.addEventListener('keydown', onUserInput, true);

  const apply = () => {
    if (!active) return;
    if (typeof api.zoom === 'function' && clampZoom(api.zoom()) !== next) { cancel(); return; }
    if (Math.abs(gridEl.scrollTop - targetTop) > 1) gridEl.scrollTop = targetTop;
    if (Math.abs(gridEl.scrollLeft - targetLeft) > 1) gridEl.scrollLeft = targetLeft;
  };
  rafs.push(requestAnimationFrame(() => {
    if (!active) return;
    apply();
    rafs.push(requestAnimationFrame(apply));
  }));
  for (const ms of [0, 60, 180]) timers.push(setTimeout(apply, ms));
  timers.push(setTimeout(cancel, 260));
}

/**
 * Zoom to `z` while keeping the logical cell point under `(clientX, clientY)` fixed.
 * `api`: `{zoom(), setZoom(z), geom?()}`. Anchor math is expressed in visible geometry
 * (`HEAD_H`, `ROWNUM_W`, visWidths / visOffsets rendered positions), so hidden
 * rows/columns folding is respected on both axes.
 */
export function zoomAtPoint(gridEl, api, z, clientX, clientY) {
  const next = clampZoom(z);
  const z0 = clampZoom(api.zoom ? api.zoom() : 1);
  const r0 = gridEl.getBoundingClientRect();
  const lx0 = Number(clientX) - r0.left;
  const ly0 = Number(clientY) - r0.top;
  const geom = readVisibleGeom(gridEl, api);
  // Content coordinates in unzoomed visible geometry (visOffsets / visWidths space).
  const contentX = gridEl.scrollLeft + lx0 / z0;
  const contentY = gridEl.scrollTop + ly0 / z0;
  const anchor = anchorAt(geom, contentX, contentY);
  if (gridEl.style) gridEl.style.overflowAnchor = 'none';
  api.setZoom(next);
  const r1 = gridEl.getBoundingClientRect();
  const lx1 = Number(clientX) - r1.left;
  const ly1 = Number(clientY) - r1.top;
  // Same logical anchor point back under the cursor at the new zoom factor.
  const targetLeft = Math.max(0, Math.round(anchor.colStart + anchor.offsetX - lx1 / next));
  const targetTop = Math.max(0, Math.round(anchor.rowStart + anchor.offsetY - ly1 / next));
  restoreAnchorScroll(gridEl, api, next, targetLeft, targetTop);
  gridEl.scrollLeft = targetLeft;
  gridEl.scrollTop = targetTop;
  return next;
}

/**
 * Bind Ctrl+wheel (and trackpad pinch, which emits ctrlKey wheel) to anchor zoom.
 * Non-Ctrl wheel is left untouched for native scrolling.
 * `api`: `{zoom(), zoomAt(z, clientX, clientY)}`.
 */
export function bindZoomWheel(gridEl, api) {
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const dy = Number(e.deltaY) || 0;
    const factor = clamp(Math.exp(-dy / 250), 0.2, 5);
    const next = clampZoom((Number(api.zoom()) || 1) * factor);
    if (typeof api.zoomAt === 'function') api.zoomAt(next, e.clientX, e.clientY);
    else if (typeof api.setZoom === 'function') api.setZoom(next);
  };
  gridEl.addEventListener('wheel', onWheel, { passive: false });
  return () => gridEl.removeEventListener('wheel', onWheel);
}

/** Compute fit-to-window zoom from visible width & height, clamped to 10–400% / 2 decimals. */
export function fitZoom(gridEl, visibleW, visibleH) {
  if (!gridEl || !gridEl.clientWidth || !gridEl.clientHeight) return 1;
  const zx = gridEl.clientWidth / Math.max(60, Number(visibleW) || 60);
  const zy = gridEl.clientHeight / Math.max(60, Number(visibleH) || 60);
  return clampZoom(Math.min(zx, zy));
}
