// V6.0 Excel capability modals (E1 / E2 / E3 / E6 / E7 + selection pane).
// Takes ctx callbacks only; never imports editor.js or actions.js.

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { openModal, openPopover, closePopover, toast } from '../../layers.js';
import { openTabColorMenu, TAB_COLORS } from './chrome.js';
import { colLetter } from '../gridkit.js';

export { openTabColorMenu, TAB_COLORS };

/** E1: Remove duplicates — check key columns + header toggle + toast on result. */
export function openDedupModal(ctx = {}) {
  const cols = Array.isArray(ctx.cols) ? ctx.cols : [];
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const c0 = Math.max(1, Math.min(nr.c0, nr.c1));
  const c1 = Math.min(cols.length || c0, Math.max(nr.c0, nr.c1));
  const checks = [];
  const grid = h('div', { class: 'xl-checks', dataset: { act: 'dedup-cols' } });
  for (let c = c0; c <= c1; c++) {
    const chk = h('input', { type: 'checkbox', checked: true });
    checks.push({ c, chk });
    grid.appendChild(h('label', {}, chk, h('span', {}, cols[c - 1] || colLetter(c))));
  }
  const allChk = h('input', { type: 'checkbox', checked: true });
  allChk.addEventListener('change', () => checks.forEach(({ chk }) => { chk.checked = allChk.checked; }));
  const header = h('input', { type: 'checkbox', checked: true });
  const err = h('div', { class: 'xl-err' }, '');
  const body = h('div', { class: 'xl-modal-body' },
    h('div', { class: 'xl_form_inline' },
      h('label', { class: 'xl-checks', style: { display: 'inline-flex', border: 0, padding: 0 } }, allChk, t('xl.dedup_select_all')),
      h('span', { class: 'small dim' }, `${colLetter(c0)}${nr.r0}:${colLetter(c1)}${nr.r1}`)),
    h('div', {}, t('xl.dedup_key_cols')),
    grid,
    h('label', {}, header, ' ' + t('xl.dedup_header')),
    err);
  openModal({
    title: t('xl.dedup_title'),
    body,
    size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('xl.dedup_btn'), kind: 'primary', datasetAct: 'dedup-ok', onClick: () => {
        const keyCols = checks.filter(({ chk }) => chk.checked).map(({ c }) => c);
        if (!keyCols.length) { err.textContent = t('xl.dedup_empty_keys'); return false; }
        err.textContent = '';
        if (ctx.onApply) ctx.onApply(keyCols, header.checked);
      } },
    ],
  });
}

/** E2: Hide / unhide rows or columns from selection or row/column header context menu. */
export function openHideMenu(anchor, ctx = {}) {
  const item = (label, disabled, act, run) => h('button', {
    class: 'ed-mi', type: 'button', dataset: { act }, disabled: disabled ? true : undefined,
    onclick: () => { closePopover(); run(); },
  }, label);
  const menu = h('div', { class: 'xl-menu' },
    item(t('xl.hide_rows'), !!ctx.disableHideRows, 'hide-rows', () => ctx.onHideRows && ctx.onHideRows()),
    item(t('xl.hide_cols'), !!ctx.disableHideCols, 'hide-cols', () => ctx.onHideCols && ctx.onHideCols()),
    item(t('xl.unhide_rows'), !!ctx.disableUnhideRows, 'unhide-rows', () => ctx.onUnhideRows && ctx.onUnhideRows()),
    item(t('xl.unhide_cols'), !!ctx.disableUnhideCols, 'unhide-cols', () => ctx.onUnhideCols && ctx.onUnhideCols()));
  return openPopover(anchor, h('div', { class: 'xl-popover' }, menu), { width: 185 });
}

/** E6: Protect sheet confirmation (no password; explicitly states not encryption). */
export function openProtectModal(ctx = {}) {
  const body = h('div', { class: 'xl-modal-body' },
    h('p', { style: { margin: 0 } }, t('xl.protect_msg')),
    h('p', { style: { margin: 0, fontWeight: 600, color: 'var(--xl-error)' } }, t('xl.protect_note')));
  openModal({
    title: t('xl.protect_title'), body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('xl.protect_ok'), kind: 'primary', onClick: () => { if (ctx.onConfirm) ctx.onConfirm(); } },
    ],
  });
}

/** E7: Sparkline insert/edit modal (line | column, colour, markers, range & location). */
export function openSparkModal(ctx = {}) {
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const sp = ctx.existing || null;
  const cols = Array.isArray(ctx.cols) ? ctx.cols : [];
  const defRange = sp ? sp.range : (nr.r0 === nr.r1 && nr.c0 < nr.c1
    ? `${colLetter(nr.c0)}${nr.r0}:${colLetter(nr.c1)}${nr.r0}`
    : nr.c0 === nr.c1 && nr.r0 < nr.r1
      ? `${colLetter(nr.c0)}${nr.r0}:${colLetter(nr.c0)}${nr.r1}`
      : `A1:A5`);
  const defPos = sp ? `${colLetter(sp.c)}${sp.r}` : `${colLetter(Math.min(cols.length || 1, nr.c1 + 1))}${nr.r0}`;
  const rangeInp = h('input', { type: 'text', value: defRange, spellcheck: 'false' });
  const posInp = h('input', { type: 'text', value: defPos, spellcheck: 'false' });
  const kindSel = h('select', {},
    h('option', { value: 'line', selected: !sp || sp.kind === 'line' ? 'selected' : null }, t('xl.spark_line')),
    h('option', { value: 'column', selected: sp && sp.kind === 'column' ? 'selected' : null }, t('xl.spark_column')));
  const colorInp = h('input', { type: 'color', value: sp && /^#[0-9a-fA-F]{6}$/.test(sp.color) ? sp.color : '#107C41' });
  const markers = h('input', { type: 'checkbox', checked: !!(sp && sp.markers) });
  const err = h('div', { class: 'xl-err' }, '');
  const body = h('div', { class: 'xl-modal-body' },
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_range')), rangeInp),
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_pos')), posInp),
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_kind')), kindSel),
    h('div', { class: 'xl_form_inline' },
      h('span', {}, t('xl.spark_color')), colorInp,
      h('label', {}, markers, ' ' + t('xl.spark_markers'))),
    err);
  openModal({
    title: t(sp ? 'xl.spark_edit' : 'xl.spark_title'),
    body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', onClick: () => {
        const range = rangeInp.value.trim();
        const pos = posInp.value.trim();
        if (!/^[A-Za-z$0-9]+:[A-Za-z$0-9]+$/.test(range) || !/^[A-Za-z$0-9]+$/.test(pos)) {
          err.textContent = t('xl.spark_invalid'); return false;
        }
        err.textContent = '';
        if (ctx.onApply) ctx.onApply({ id: sp && sp.id, range, pos, kind: kindSel.value, color: colorInp.value, markers: markers.checked });
      } },
    ],
  });
}

/** E7 context popover shown when clicking a sparkline's host cell. */
export function sparkContextMenu(anchor, sp, ctx = {}) {
  return openPopover(anchor, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu', style: { minWidth: '140px' } },
      h('div', { style: { padding: '2px 8px 4px', fontSize: '11.5px', color: 'var(--xl-group-label)' } }, t('xl.spark_context')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'spark-edit' },
        onclick: () => { closePopover(); if (ctx.onEdit) ctx.onEdit(sp); } }, t('xl.spark_ctx_edit')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'spark-remove' },
        onclick: () => { closePopover(); if (ctx.onRemove) ctx.onRemove(sp); } }, t('xl.spark_ctx_remove')))), { width: 160 });
}

/** Draw tab selection pane: list charts + sparklines and select on click. */
export function openSelectionPane(ctx = {}) {
  const charts = Array.isArray(ctx.charts) ? ctx.charts : [];
  const sparks = Array.isArray(ctx.sparklines) ? ctx.sparklines : [];
  const list = h('div', { class: 'xl-menu', style: { maxHeight: '260px', overflow: 'auto' } });
  if (!charts.length && !sparks.length) list.appendChild(h('div', { style: { padding: '8px', color: 'var(--xl-group-label)' } }, t('xl.sel_pane_empty')));
  for (const ch of charts) {
    list.appendChild(h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'pane-chart', id: String(ch.id) },
      onclick: () => { closePopover(); if (ctx.onSelectChart) ctx.onSelectChart(ch.id); } }, `Chart #${ch.id} · ${ch.title || ch.kind || ''}`));
  }
  for (const sp of sparks) {
    list.appendChild(h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'pane-spark', id: String(sp.id) },
      onclick: () => { closePopover(); if (ctx.onSelectSpark) ctx.onSelectSpark(sp.id); } }, `Spark #${sp.id} · ${colLetter(sp.c)}${sp.r}`));
  }
  return openPopover(ctx.anchor || document.body, h('div', { class: 'xl-popover' },
    h('div', { style: { padding: '4px 8px', fontWeight: 600 } }, t('xl.sel_pane_title')), list), { width: 230 });
}

export { closePopover, toast };
