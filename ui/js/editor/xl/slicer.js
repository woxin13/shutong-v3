// V6.3 E2: pure slicer counting / filterState synchronization + card mount(ctx).
// Dependency direction: no imports of actions.js / modals.js / editor.js (no cycles).

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { visibleRowNumbers } from '../gridkit.js';

export const MAX_SLICERS = 8;
export const MAX_UNIQUE_VALUES = 200;

/** Distinct display values of a 1-based column in stable first-seen order. */
export function uniqueValues(rowsData = [], col = 1) {
  const out = [];
  if (!col || col < 1) return out;
  for (const row of rowsData || []) {
    const v = String(row && row.cells ? row.cells[col - 1] ?? '' : '');
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * V6.3 E2 (D-63-08): count each unique value over rows visible under all filters
 * EXCEPT this card's own column, so the card's own selection never affects its badges.
 */
export function cardCounts(sp, rowsData = [], filterState = null) {
  const counts = new Map();
  const col = Number(sp && sp.col) || 0;
  if (!col) return counts;
  const all = uniqueValues(rowsData, col);
  for (const v of all) counts.set(v, 0);
  const sub = new Map();
  if (filterState && filterState.filters) {
    for (const [k, v] of filterState.filters.entries()) {
      if (Number(k) !== col) sub.set(k, v);
    }
  }
  const visible = sub.size
    ? visibleRowNumbers(rowsData || [], sub)
    : (rowsData || []).map((row) => row.r);
  const visibleSet = new Set(visible);
  for (const row of rowsData || []) {
    if (!visibleSet.has(row.r)) continue;
    const v = String(row.cells ? row.cells[col - 1] ?? '' : '');
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  return counts;
}

/**
 * Single write path from slicer cards into `filterState.filters` (multi-column AND).
 * `selected.length === allValues.length` (or empty, meaning "all") deletes the rule.
 */
export function syncSlicerFilterState(slicers = [], filterState, rowsData = []) {
  if (!filterState || !filterState.filters) return filterState;
  for (const sp of slicers) {
    const col = Number(sp.col);
    if (!col) continue;
    const all = uniqueValues(rowsData, col);
    const sel = Array.isArray(sp.selected) && sp.selected.length ? sp.selected : all;
    if (!all.length || sel.length >= all.length) {
      filterState.filters.delete(col);
    } else {
      const values = new Set(sel);
      filterState.filters.set(col, {
        mode: 'values', values, emptyIncluded: values.has(''),
        op: 'eq', v1: '', v2: '', search: '',
      });
    }
  }
  return filterState;
}

/* ---- V6.4 E2: independent derived pivot-input layer (no filterState writes) ---- */

/** 1-based source columns participating in a pivot spec's row / col / filter dimensions. */
export function pivotDimCols(spec, cols = []) {
  const out = new Set();
  if (!spec || typeof spec !== 'object') return out;
  const resolve = (f) => {
    const n = Number(f);
    if (Number.isFinite(n) && n >= 1) return Math.floor(n);
    if (typeof f === 'string') {
      const idx = (Array.isArray(cols) ? cols : []).indexOf(f);
      return idx >= 0 ? idx + 1 : 0;
    }
    return 0;
  };
  for (const key of ['rowFields', 'colFields']) {
    if (Array.isArray(spec[key])) {
      for (const f of spec[key]) { const c = resolve(f); if (c) out.add(c); }
    }
  }
  if (Array.isArray(spec.filters)) {
    for (const flt of spec.filters) { const c = resolve(flt && flt.field); if (c) out.add(c); }
  }
  return out;
}

/** Slicers whose column matches a pivot dimension and whose selection is a real subset. */
export function activeSlicerCols(slicers = [], rowsData = [], spec = null, cols = []) {
  const dims = pivotDimCols(spec, cols);
  const active = [];
  for (const sp of slicers || []) {
    const col = Number(sp && sp.col);
    if (!col || !dims.has(col)) continue;
    const all = uniqueValues(rowsData, col);
    const sel = Array.isArray(sp && sp.selected) && sp.selected.length ? sp.selected : all;
    if (all.length && sel.length < all.length) active.push(sp);
  }
  return active;
}

/**
 * V6.4 E2: sparse pivot-input derivation of the exact same length as `rowsData`.
 * Matching rows keep their original object (row index & `source` never drift);
 * non-matching source rows become `null` so `buildPivot` skips them.
 * Multiple matching slicers intersect (AND); clearing/all-selecting restores all rows.
 * `filterState.filters` is never read or written here.
 */
export function slicerFilteredRows(rowsData = [], slicers = [], spec = null, cols = []) {
  const rows = Array.isArray(rowsData) ? rowsData : [];
  const active = activeSlicerCols(slicers, rows, spec, cols);
  if (!active.length) return rows.slice();
  const src = (spec && spec.source) || { r0: 1, c0: 1, r1: rows.length, c1: (cols || []).length };
  const r0 = Math.max(1, Number(src.r0) || 1);
  const r1 = Math.min(rows.length, Number(src.r1) || rows.length);
  const checks = active.map((sp) => ({
    col: Number(sp.col),
    set: new Set(Array.isArray(sp.selected) && sp.selected.length ? sp.selected.map(String) : []),
  }));
  return rows.map((row, i) => {
    const r = i + 1;
    if (r <= r0 || r > r1) return row;
    const cells = row && row.cells ? row.cells : [];
    for (const ck of checks) {
      if (!ck.set.has(String(cells[ck.col - 1] ?? ''))) return null;
    }
    return row;
  });
}

/** Cross-counts of each slicer's values against the pivot input excluding its own card. */
export function pivotBadgeCounts(rowsData = [], slicers = [], spec = null, cols = []) {
  const out = new Map();
  const dims = pivotDimCols(spec, cols);
  const sparse = slicerFilteredRows(rowsData, slicers, spec, cols);
  for (const sp of slicers || []) {
    const col = Number(sp && sp.col);
    if (!col) continue;
    const counts = new Map();
    for (const v of uniqueValues(rowsData, col)) counts.set(v, 0);
    if (!dims.has(col)) continue; // non-dimension cards keep filterState-based counts
    for (const row of sparse) {
      if (!row || !row.cells) continue;
      const v = String(row.cells[col - 1] ?? '');
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    out.set(String(sp.id || col), counts);
  }
  return out;
}

/** Build one `.v63-slicer` card element for a `SlicerSpec`. */
function buildCard(sp, counts, ctx, index) {
  const id = String(sp.id || '');
  const col = Number(sp.col) || 1;
  const all = Array.from(counts.keys());
  const sel = Array.isArray(sp.selected) && sp.selected.length ? sp.selected : all;
  const selectedSet = new Set(sel);
  const card = h('div', {
    class: 'v63-slicer', dataset: { slicerId: id, col: String(col) },
  });
  const head = h('div', { class: 'v63-slicer__head' },
    h('span', { class: 'v63-slicer__title', title: sp.title }, sp.title || t('xl.slicer_title')),
    h('button', {
      class: 'v63-slicer__x', type: 'button', dataset: { act: 'slicer-remove', id, xlInline: '1' },
      title: t('xl.slicer_remove'),
      onclick: (e) => { e.stopPropagation(); if (ctx.onRemove) ctx.onRemove(id); },
    }, '×'));
  const actions = h('div', { class: 'v63-slicer__actions' },
    h('button', { class: 'v63-slicer__act', type: 'button', dataset: { act: 'slicer-all', id, xlInline: '1' },
      onclick: () => { if (ctx.onSelect) ctx.onSelect(id, []); } }, t('xl.slicer_all')),
    h('button', { class: 'v63-slicer__act', type: 'button', dataset: { act: 'slicer-clear', id, xlInline: '1' },
      onclick: () => { if (ctx.onSelect) ctx.onSelect(id, []); } }, t('xl.slicer_clear')));
  const list = h('div', { class: 'v63-slicer__list' },
    ...(all.length ? all.map((v) => h('button', {
      class: 'v63-slicer__val' + (selectedSet.has(v) ? ' is-on' : ''),
      type: 'button', dataset: { act: 'slicer-value', id, value: v, xlInline: '1' },
      onclick: () => {
        const next = selectedSet.has(v) ? sel.filter((x) => x !== v) : [...sel, v];
        if (ctx.onSelect) ctx.onSelect(id, next);
      },
    },
      h('span', { class: 'v63-slicer__chk' }, selectedSet.has(v) ? '☑' : '☐'),
      h('span', { class: 'v63-slicer__name' }, v === '' ? t('xl.slicer_blank') : v),
      h('span', { class: 'v63-slicer__badge' }, String(counts.get(v) || 0))))
      : h('div', { class: 'v63-slicer__empty' }, t('xl.slicer_empty'))));
  card.append(head, actions, list);
  if (ctx.position) ctx.position(card, index);
  bindDrag(head, card, ctx);
  return card;
}

function clampPos(card, x, y, ctx) {
  const host = ctx.host;
  const maxX = Math.max(2, (host ? host.clientWidth : 900) - (card.offsetWidth || 190) - 4);
  const maxY = Math.max(2, (host ? host.clientHeight : 500) - (card.offsetHeight || 180) - 4);
  return {
    left: Math.round(Math.max(2, Math.min(maxX, x))),
    top: Math.round(Math.max(2, Math.min(maxY, y))),
  };
}

function bindDrag(head, card, ctx) {
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target && e.target.closest && e.target.closest('button'))) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    const l0 = parseFloat(card.style.left) || 0, t0 = parseFloat(card.style.top) || 0;
    const move = (ev) => {
      const p = clampPos(card, l0 + ev.clientX - x0, t0 + ev.clientY - y0, ctx);
      card.style.left = p.left + 'px';
      card.style.top = p.top + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
}

/**
 * Mount slicer cards into `ctx.host` (typically the editor grid, never `.editor-ribbon`).
 * Returns `{ sync(slicers), destroy() }`; card state is driven solely by `ctx.onSelect` /
 * `ctx.onRemove` callbacks so this module never holds document state.
 */
export function mount(ctx = {}) {
  const host = ctx.host || document.body;
  const cards = new Map();
  const controller = {
    sync(slicers = []) {
      const keep = new Set();
      slicers.forEach((sp, index) => {
        const id = String(sp.id || '');
        keep.add(id);
        const rows = ctx.rowsData ? ctx.rowsData() : [];
        const fs = ctx.filterState ? ctx.filterState() : null;
        const counts = cardCounts(sp, rows, fs);
        const existing = cards.get(id);
        const card = buildCard(sp, counts, ctx, index);
        if (existing) existing.replaceWith(card);
        else host.appendChild(card);
        cards.set(id, card);
      });
      for (const [id, card] of cards.entries()) {
        if (!keep.has(id)) { card.remove(); cards.delete(id); }
      }
    },
    cards() { return Array.from(cards.values()); },
    destroy() {
      for (const card of cards.values()) card.remove();
      cards.clear();
    },
  };
  return controller;
}
