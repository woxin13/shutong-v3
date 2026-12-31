// V6.0 Excel capability modals (E1 / E2 / E3 / E6 / E7 + selection pane).
// Takes ctx callbacks only; never imports editor.js or actions.js.

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { openModal, openPopover, closePopover, toast, pushLayer } from '../../layers.js';
import { qs } from '../../dom.js';
import { openTabColorMenu, TAB_COLORS } from './chrome.js';
import { colLetter } from '../gridkit.js';
import { wpsIcon, ACT_ICON } from './wps_icons.js';
import { SPARK_AXIS_MODES, SPARK_THEMES } from './grid_v6.js';

export { openTabColorMenu, TAB_COLORS, wpsIcon, pushLayer };

/** V6.3 X-1: 5 paste dropdown items and 6 AutoSum dropdown items. */
export const PASTE_DROP_ITEMS = [
  ['xl.paste_values_only', 'paste_values', 'paste_values'],
  ['xl.paste_formula', 'paste', 'paste'],
  ['xl.paste_format_options', 'clipboard', 'paste_options'],
  ['xl.paste_transpose', 'transpose', 'transpose'],
  ['xl.paste_options_panel', 'settings', 'paste_options'],
];
export const AUTOSUM_DROP_ITEMS = [
  ['xl.autosum_sum', 'autosum', 'SUM'],
  ['xl.autosum_avg', 'autosum', 'AVERAGE'],
  ['xl.autosum_count', 'autosum', 'COUNT'],
  ['xl.autosum_max', 'autosum', 'MAX'],
  ['xl.autosum_min', 'autosum', 'MIN'],
  ['xl.autosum_running', 'series', 'RUNNING'],
];

/** V6.3 X-1: 13 iconized mini-toolbar acts reusing the 82-key icon library. */
export const MINI_TOOLBAR_ACTS = [
  'font', 'font_size', 'bold', 'italic', 'underline', 'color', 'fillcolor', 'border',
  'align_center', 'merge', 'numfmt', 'autosum', 'clear',
];
export const MINI_TOOLBAR_ICONS = MINI_TOOLBAR_ACTS.map((act) => (ACT_ICON[act] || ['chevron_down'])[0]);
const CELL_CONTEXT_ITEMS = [
  ['xl.ctx_copy', 'copy', 'copy'], ['xl.ctx_cut', 'cut', 'cut'], ['xl.ctx_paste', 'clipboard', 'paste'],
  ['xl.paste_values_only', 'paste_values', 'paste_values'], ['xl.ctx_clear_contents', 'clear', 'clear'],
  ['xl.ctx_insert_row', 'insert_row', 'insert_row'], ['xl.ctx_insert_col', 'insert_col', 'insert_col'],
  ['xl.ctx_delete_row', 'delete_row', 'delete_row'], ['xl.ctx_delete_col', 'delete_col', 'delete_col'],
  ['xl.autosum_sum', 'autosum', 'autosum'],
];

function iconSpan(key, size = 16) {
  return h('span', { class: 'xl-ico', html: wpsIcon(key, { size }) });
}

function menuRow(labelKey, iconKey, act, disabled, onclick, cls = 'ed-mi') {
  return h('button', {
    class: cls, type: 'button', dataset: { act },
    disabled: disabled ? true : undefined,
    onclick,
  }, iconSpan(iconKey, 16), h('span', { class: 'xl-menu__label' }, t(labelKey)));
}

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

/** E1 (V6.2): protection password + 7 "allow" operation bit checkboxes. */
export const PROTECT_ALLOW_BITS = [1, 2, 4, 8, 16, 32, 64];

/** Full literal keys so the static i18n scan resolves every allow-bit label. */
function allowLabels() {
  return {
    1: t('xl.protect_allow_1'), 2: t('xl.protect_allow_2'), 4: t('xl.protect_allow_4'),
    8: t('xl.protect_allow_8'), 16: t('xl.protect_allow_16'), 32: t('xl.protect_allow_32'),
    64: t('xl.protect_allow_64'),
  };
}

export function openProtectModal(ctx = {}) {
  const pwd = h('input', {
    class: 'input', type: 'password', placeholder: t('xl.protect_password_ph'),
    autocomplete: 'new-password', spellcheck: 'false', dataset: { act: 'protect-password' },
  });
  const labels = allowLabels();
  const checks = PROTECT_ALLOW_BITS.map((bit) => ({
    bit,
    inp: h('input', { type: 'checkbox', checked: bit === 1 || bit === 2, dataset: { act: 'protect-allow', bit: String(bit) } }),
  }));
  const body = h('div', { class: 'xl-modal-body' },
    h('p', { style: { margin: '0 0 8px' } }, t('xl.protect_msg')),
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.protect_password')), pwd),
    h('div', { style: { margin: '10px 0 4px', fontWeight: 600 } }, t('xl.protect_allow_title')),
    h('div', { class: 'xl-checks', dataset: { act: 'protect-allow-list' } },
      checks.map(({ bit, inp }) => h('label', {}, inp, ' ' + labels[bit]))),
    h('p', { style: { margin: '10px 0 0', fontWeight: 600, color: 'var(--xl-error)' } }, t('xl.protect_note')),
    h('p', { class: 'xl-protect-algo-note' }, t('xl.protect_sha256_note')));
  openModal({
    title: t('xl.protect_title'), body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('xl.protect_ok'), kind: 'primary', datasetAct: 'protect-ok', onClick: () => {
        const allow = checks.reduce((mask, { bit, inp }) => mask | (inp.checked ? bit : 0), 0);
        if (ctx.onConfirm) ctx.onConfirm({ password: pwd.value, allow });
      } },
    ],
  });
}

/** E1 (V6.2): password confirmation before removing sheet protection. */
export function openUnprotectModal(ctx = {}) {
  const pwd = h('input', {
    class: 'input', type: 'password', placeholder: t('xl.protect_unprotect_ph'),
    autocomplete: 'current-password', spellcheck: 'false', dataset: { act: 'unprotect-password' },
  });
  const err = h('div', { class: 'xl-err' }, '');
  const body = h('div', { class: 'xl-modal-body' },
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.protect_unprotect_title')), pwd),
    err);
  openModal({
    title: t('xl.protect_unprotect_title'), body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('xl.protect_unprotect'), kind: 'primary', datasetAct: 'unprotect-ok', onClick: () => {
        err.textContent = '';
        if (ctx.onConfirm) ctx.onConfirm(pwd.value);
      } },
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
    ...[['line', 'xl.spark_line'], ['column', 'xl.spark_column'],
      ['winloss', 'xl.spark_winloss'], ['stacked', 'xl.spark_stacked']].map(([v, key]) =>
      h('option', { value: v, selected: (sp ? sp.kind : 'line') === v ? 'selected' : null }, t(key))));
  const colorInp = h('input', { type: 'color', value: sp && /^#[0-9a-fA-F]{6}$/.test(sp.color) ? sp.color : '#107C41' });
  const markers = h('input', { type: 'checkbox', checked: !!(sp && (sp.markers || sp.high_low)) });
  const showAxes = h('input', { type: 'checkbox', checked: !!(sp && sp.show_axes), dataset: { act: 'spark-axes' } });
  const highLow = h('input', { type: 'checkbox', checked: !!(sp && sp.high_low), dataset: { act: 'spark-high-low' } });
  const axisSel = h('select', { dataset: { act: 'spark-axis-label' } },
    ...SPARK_AXIS_MODES.map((v) => {
      const labelKey = 'xl.spark_axis_' + v;
      return h('option', { value: v,
        selected: (sp && sp.axis_label === v) || (!sp && v === 'none') ? 'selected' : null },
      t(labelKey));
    }));
  const themeSel = h('select', { dataset: { act: 'spark-theme' } },
    h('option', { value: '', selected: !(sp && sp.theme) ? 'selected' : null }, t('xl.spark_theme_none')),
    ...Object.keys(SPARK_THEMES).map((v) => {
      const labelKey = 'xl.spark_theme_' + v;
      return h('option', { value: v,
        selected: sp && sp.theme === v ? 'selected' : null }, t(labelKey));
    }));
  const err = h('div', { class: 'xl-err' }, '');
  const body = h('div', { class: 'xl-modal-body' },
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_range')), rangeInp),
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_pos')), posInp),
    h('label', { class: 'xl-field' }, h('span', {}, t('xl.spark_kind')), kindSel),
    h('div', { class: 'xl_form_inline' },
      h('span', {}, t('xl.spark_color')), colorInp,
      h('label', {}, markers, ' ' + t('xl.spark_markers'))),
    h('div', { class: 'xl_form_inline', style: { marginTop: '6px' } },
      h('label', {}, showAxes, ' ' + t('xl.spark_axes')),
      h('label', {}, highLow, ' ' + t('xl.spark_high_low'))),
    h('label', { class: 'xl-field', style: { marginTop: '6px' } }, h('span', {}, t('xl.spark_axis_label')), axisSel),
    h('label', { class: 'xl-field', style: { marginTop: '6px' } }, h('span', {}, t('xl.spark_theme')), themeSel),
    err);
  openModal({
    title: t(sp ? 'xl.spark_edit' : 'xl.spark_title'),
    body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', datasetAct: 'spark-ok', onClick: () => {
        const range = rangeInp.value.trim();
        const pos = posInp.value.trim();
        if (!/^[A-Za-z$0-9]+:[A-Za-z$0-9]+$/.test(range) || !/^[A-Za-z$0-9]+$/.test(pos)) {
          err.textContent = t('xl.spark_invalid'); return false;
        }
        err.textContent = '';
        if (ctx.onApply) ctx.onApply({
          id: sp && sp.id, range, pos, kind: kindSel.value, color: colorInp.value,
          markers: markers.checked, show_axes: showAxes.checked, high_low: highLow.checked,
          axis_label: axisSel.value, theme: themeSel.value,
        });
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

/* ---------------- V6.3 X-1: WPS compound dropdowns & floating mini toolbar ---------------- */

/** Paste▾: 5 real actions (values / formulas / formats / transpose / paste options). */
export function openPasteDrop(anchor, ctx = {}) {
  const disabled = ctx.disabled || new Set();
  const rows = PASTE_DROP_ITEMS.map(([labelKey, icon, kind]) => menuRow(
    labelKey, icon, kind, disabled.has(kind),
    () => { closePopover(); if (ctx.onPick) ctx.onPick(kind); },
  ));
  return openPopover(anchor || document.body, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu xl-drop-menu' },
      h('div', { class: 'xl-menu__title' }, t('xl.act_paste_options')), ...rows)), { width: 190 });
}

/** AutoSum▾: SUM/AVERAGE/COUNT/MAX/MIN + cumulative sum via editor_set_range. */
export function openAutoSumDrop(anchor, ctx = {}) {
  const disabled = ctx.disabled || new Set();
  const rows = AUTOSUM_DROP_ITEMS.map(([labelKey, icon, func]) => menuRow(
    labelKey, icon, func === 'RUNNING' ? 'series' : 'autosum', disabled.has('autosum'),
    () => { closePopover(); if (ctx.onPick) ctx.onPick(func); },
  ));
  return openPopover(anchor || document.body, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu xl-drop-menu' },
      h('div', { class: 'xl-menu__title' }, t('editor.autosum')), ...rows)), { width: 190 });
}

/** V6.3 X-1: cell right-click context menu (kept intact; mini toolbar floats above it). */
export function openCellContextMenu(anchor, ctx = {}) {
  const disabled = ctx.disabled || new Set();
  const rows = CELL_CONTEXT_ITEMS.map(([labelKey, icon, act]) => menuRow(
    labelKey, icon, act, disabled.has(act),
    () => { closePopover(); if (ctx.dispatchAct) ctx.dispatchAct(act, anchor); },
  ));
  const toggle = menuRow('xl.mini_toggle', 'settings', 'mini-toolbar-toggle', false, () => {
    const next = !isMiniToolbarVisible();
    setMiniToolbarVisible(next);
    toast(t(next ? 'xl.mini_enable' : 'xl.mini_disable'), 'info');
  });
  return openPopover(anchor || document.body, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu xl-cell-menu' }, ...rows, h('div', { class: 'ed-mi--sep' }), toggle)), { width: 195 });
}

let miniToolbarVisible = true;
let miniToolbarEl = null;
let miniCleanup = null;

export function isMiniToolbarVisible() { return miniToolbarVisible; }
export function setMiniToolbarVisible(on) {
  miniToolbarVisible = !!on;
  if (!miniToolbarVisible) closeMiniToolbar();
}

export function miniToolbarItems() {
  return MINI_TOOLBAR_ACTS.map((act, i) => ({ act, icon: MINI_TOOLBAR_ICONS[i] }));
}

export function closeMiniToolbar() {
  if (miniCleanup) { miniCleanup(); miniCleanup = null; }
  if (miniToolbarEl) { miniToolbarEl.remove(); miniToolbarEl = null; }
}

/** Build the 13-icon mini toolbar; mounted independently on #layers (never via openPopover). */
export function buildMiniToolbar(ctx = {}) {
  const disabled = ctx.disabled || new Set();
  const bar = h('div', { class: 'xl-mini-toolbar', role: 'toolbar', 'aria-label': t('xl.mini_toolbar') },
    ...miniToolbarItems().map(({ act, icon }) => {
      const titleKey = 'xl.ico_' + icon;
      return h('button', {
      class: 'xl-mini-toolbar__btn', type: 'button', dataset: { act, xlInline: '1' },
      title: t(titleKey), disabled: disabled.has(act) ? true : undefined,
      onclick: (e) => {
        const btn = e.currentTarget;
        closeMiniToolbar();
        closePopover();
        if (ctx.dispatchAct) ctx.dispatchAct(act, btn);
      },
      }, iconSpan(icon, 16));
    }));
  return bar;
}

/** Show mini toolbar above the context menu; keep both visible without overflowing 1120x720. */
export function showMiniToolbar(clientX, clientY, ctx = {}) {
  if (!miniToolbarVisible) return null;
  closeMiniToolbar();
  const bar = buildMiniToolbar(ctx);
  const root = qs('#layers') || document.body;
  root.appendChild(bar);
  miniToolbarEl = bar;
  const bw = bar.getBoundingClientRect().width || 318;
  const bh = bar.getBoundingClientRect().height || 28;
  const menuRect = ctx.menuEl && ctx.menuEl.getBoundingClientRect ? ctx.menuEl.getBoundingClientRect() : null;
  let top = menuRect ? menuRect.top - bh - 6 : clientY - bh - 34;
  if (top < 4) top = menuRect ? Math.min(window.innerHeight - bh - 6, menuRect.bottom + 6) : clientY + 8;
  top = Math.max(4, Math.min(window.innerHeight - bh - 4, top));
  const left = Math.max(4, Math.min(window.innerWidth - bw - 4, clientX - bw / 2));
  bar.style.left = Math.round(left) + 'px';
  bar.style.top = Math.round(top) + 'px';
  // Context menu height can settle after openPopover; keep toolbar strictly above it.
  const adjust = () => {
    if (miniToolbarEl !== bar || !ctx.menuEl || !ctx.menuEl.isConnected) return;
    const mr = ctx.menuEl.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    if (br.bottom > mr.top - 6) {
      bar.style.top = Math.round(Math.max(4, mr.top - br.height - 8)) + 'px';
    }
  };
  const t1 = setTimeout(adjust, 40);
  const t2 = setTimeout(adjust, 140);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(adjust);

  const onDown = (e) => {
    if (!bar.contains(e.target) && !(ctx.menuEl && ctx.menuEl.contains(e.target))) closeMiniToolbar();
  };
  const onKey = (e) => { if (e.key === 'Escape') closeMiniToolbar(); };
  const onResize = () => closeMiniToolbar();
  setTimeout(() => {
    if (miniToolbarEl === bar) document.addEventListener('mousedown', onDown, true);
  }, 0);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  let obs = null;
  if (ctx.menuEl && typeof MutationObserver !== 'undefined') {
    obs = new MutationObserver(() => {
      if (!ctx.menuEl.isConnected) closeMiniToolbar();
    });
    obs.observe(root, { childList: true });
  }
  miniCleanup = () => {
    clearTimeout(t1); clearTimeout(t2);
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    if (obs) obs.disconnect();
  };
  return bar;
}

/* ---------------- V6.3 E1: undo history panel ---------------- */

/** QAT Undo▾ panel: up to 50 labelled rows; empty history shows an inert placeholder. */
export function openUndoHistory(anchor, ctx = {}) {
  const entries = Array.isArray(ctx.entries) ? ctx.entries.slice(0, 50) : [];
  const rows = entries.length
    ? entries.map((e) => h('button', {
      class: 'ed-mi xl-undo-history__row', type: 'button',
      dataset: { act: 'history-jump', idx: String(e.idx) },
      onclick: () => { closePopover(); if (ctx.onJump) ctx.onJump(e.idx); },
    }, iconSpan(e.icon || 'settings', 16), h('span', { class: 'xl-menu__label' }, t(e.label || 'xl.hist_generic'))))
    : [h('div', { class: 'xl-undo-history__empty' }, t('xl.undo_history_empty'))];
  const list = h('div', { class: 'xl-undo-history' }, ...rows);
  return openPopover(anchor || document.body, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu xl-drop-menu' },
      h('div', { class: 'xl-menu__title' }, t('xl.undo_history_title')), list)), { width: 215 });
}

/* ---------------- V6.3 E3: sparkline axis label + 6 palette themes ---------------- */