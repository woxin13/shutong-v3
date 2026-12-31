// V6.0 Excel unified data-act dispatch, disabled registry and E1–E9 action handlers.
// Imports xl/modals.js + gridui.js popovers; never imports editor.js / raw_editor.js.

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import { toast, openModal, openPopover, closePopover } from '../../layers.js';
import * as A from '../../actions.js';
import {
  openPasteOptions, openNumfmtMenu, openFuncMenu, openShortcutModal, EXCEL_SHORTCUT_GROUPS,
} from '../gridui.js';
import { colLetter } from '../gridkit.js';
import { clamp } from '../../dom.js';
import { hiddenSet, visWidth, wrapRowHeight } from './geom.js';
import { SAFE_FONTS } from './grid_v6.js';
import {
  zoomPanel, openXlInfo, formatSelectionSummary,
} from './chrome.js';
import { openTableStyleGallery } from './tablestyle.js';
import { fitZoom } from './zoom_wheel.js';
import {
  openDedupModal, openHideMenu, openProtectModal, openUnprotectModal, openSparkModal,
  sparkContextMenu, openSelectionPane, PROTECT_ALLOW_BITS,
  PASTE_DROP_ITEMS, AUTOSUM_DROP_ITEMS, MINI_TOOLBAR_ACTS, miniToolbarItems,
  isMiniToolbarVisible, setMiniToolbarVisible, openPasteDrop, openAutoSumDrop,
  openUndoHistory, openCellContextMenu, showMiniToolbar, closeMiniToolbar,
} from './modals.js';
import * as Slicer from './slicer.js';

export { ACT_LABELS, buildRibbon, buildTabRow, buildGroups, switchRibbonTab, filterRibbonControls, getActiveRibbonTab, RIBBON_TABS, RIBBON_TAB_ALL, decorateControl, wpsRibbon, wpsIconCount } from './ribbon.js';

/** V6.2 E1 protection allow bits (mirrors src/model.rs PROTECT_ALLOW_*). */
export const PROTECT_BITS = {
  SELECT_LOCKED: 0x01, SELECT_UNLOCKED: 0x02, FORMAT_CELLS: 0x04, INSERT: 0x08,
  DELETE: 0x10, SORT: 0x20, AUTOFILTER: 0x40, PROTECT_UNDO: 0x80,
  DEFAULT: 0x03,
};

/** Acts whose backend guard is op=0 (always rejected while protected, regardless of allow bits). */
const ALWAYS_PROTECTED_DISABLED = [
  'set', 'set_range', 'clear_range', 'undo', 'redo', 'qat-undo', 'qat-redo', 'protection', 'protect',
  'fill_down', 'fill_right', 'series', 'clear', 'dedup', 'paste', 'paste_options', 'paste_values',
  'cut', 'painter', 'transpose', 'copy_visible_rows', 'autosum',
];

/** Acts gated by each allow bit (aligned with src/cmd.rs ensure_editable op mapping). */
const ACTS_BY_BIT = {
  [PROTECT_BITS.FORMAT_CELLS]: [
    'style', 'valid', 'validation', 'clear_validation',
    'bold', 'italic', 'underline', 'color', 'fillcolor', 'align', 'align_left', 'align_center', 'align_right',
    'valign_top', 'valign_middle', 'valign_bottom', 'font', 'font_size', 'font_inc', 'font_dec',
    'wrap', 'indent_inc', 'indent_dec', 'merge', 'numfmt', 'text_rotation', 'vertical_text',
    'numfmt-ccy', 'numfmt-percent', 'numfmt-thousands', 'numfmt-dec-inc', 'numfmt-dec-dec',
    'border', 'cf', 'style_gallery', 'border_paint', 'border_paint_erase',
    'insert_chart', 'spark', 'spark-add', 'spark-edit', 'spark-remove',
    'comment', 'comment_new', 'comment_edit', 'comment_delete', 'link', 'link_delete', 'name_define',
    'format_cells', 'row_height', 'col_width', 'hide_rows', 'hide_cols', 'unhide_rows', 'unhide_cols',
    'auto_fit', 'dimensions_reset', 'pivot_create', 'split_text', 'table_style', 'table_style_clear',
    'freeze', 'freeze_quick', 'split',
  ],
  [PROTECT_BITS.INSERT]: ['insert_row', 'insert_col'],
  [PROTECT_BITS.DELETE]: ['delete_row', 'delete_col'],
  [PROTECT_BITS.SORT]: ['sort_asc', 'sort_desc', 'sort_multi'],
  [PROTECT_BITS.AUTOFILTER]: ['filter', 'clear_filter', 'slicer', 'slicer-add'],
};

/** Compute the exact disabled act set for a given allow bitmask (default 0b0011 = V6.1 baseline). */
export function disabledActsForAllow(allow = PROTECT_BITS.DEFAULT) {
  const bits = Number(allow) || 0;
  const out = new Set(ALWAYS_PROTECTED_DISABLED);
  for (const [bit, acts] of Object.entries(ACTS_BY_BIT)) {
    const mask = Number(bit);
    if ((bits & mask) !== mask) for (const act of acts) out.add(act);
  }
  return out;
}

/** Legacy baseline disabled set (allow=0x03) — equivalent to V6.1 PROTECTED_DISABLED_ACTS. */
export const PROTECTED_DISABLED_ACTS = disabledActsForAllow(PROTECT_BITS.DEFAULT);

const NUMFMT_BY_ACT = {
  'numfmt-ccy': '¥#,##0.00', 'numfmt-percent': '0.00%', 'numfmt-thousands': '#,##0',
};

/** Build unified action handlers for one drawer. */
export function makeActions(ctx = {}) {
  const xlErrors = [];
  const get = () => (ctx.getState ? ctx.getState() : {});
  const legacy = (act) => (ctx.legacyHandlers && typeof ctx.legacyHandlers[act] === 'function' ? ctx.legacyHandlers[act] : null);
  const guard = (fn) => (...args) => {
    try { return fn(...args); }
    catch (e) { xlErrors.push(String(e && e.stack || e)); toast(A.errText(e), 'err'); return null; }
  };
  const runLegacy = (act, el) => {
    const fn = legacy(act);
    if (!fn) { xlErrors.push('[xl] missing handler: ' + act); toast(t('xl.err_missing_handler') + ': ' + act, 'err'); return null; }
    return fn(el);
  };
  const allowBits = () => Number(get().protectAllow ?? PROTECT_BITS.DEFAULT) || 0;
  const apply = (patchObj) => {
    const st = get();
    if (st.protected && ctx.mode !== 'raw' && !(allowBits() & PROTECT_BITS.FORMAT_CELLS)) {
      toast(t('xl.protect_guard'), 'err'); return Promise.resolve(null);
    }
    const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
    return ctx.applyStyle ? ctx.applyStyle(patchObj, nr) : ctx.callPatch?.(
      ctx.mode === 'raw' ? 'raw_style' : 'editor_style',
      { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: patchObj });
  };
  const activeSt = () => {
    const st = get();
    const row = st.rowsData && st.rowsData[(st.active ? st.active.r : 1) - 1];
    return (row && row.styles && row.styles[(st.active ? st.active.c : 1) - 1]) || {};
  };
  const patchCall = (cmd, args) => ctx.callPatch ? ctx.callPatch(cmd, args) : Promise.resolve(null);
  const wrapPromise = (p, onOk) => Promise.resolve(p).then((pt) => { if (pt && onOk) onOk(pt); return pt; });

  const doZoomSel = guard(() => {
    const st = get();
    const gridEl = ctx.gridEl;
    if (!gridEl) return;
    const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
    const cw = ctx.visibleWidth ? ctx.visibleWidth(nr.c0, nr.c1) : (nr.c1 - nr.c0 + 1) * 96;
    const ch = ctx.visibleHeight ? ctx.visibleHeight(nr.r0, nr.r1) : (nr.r1 - nr.r0 + 1) * 30;
    const zx = gridEl.clientWidth / Math.max(60, cw);
    const zy = gridEl.clientHeight / Math.max(60, ch);
    const z = clamp(Math.round(Math.min(zx, zy) * 100) / 100, 0.1, 4);
    ctx.setZoom(z);
    if (ctx.scrollToSelection) ctx.scrollToSelection(nr);
    toast(t('xl.zoom_applied'), 'info');
  });
  const doZoomFit = guard(() => {
    const gridEl = ctx.gridEl;
    if (!gridEl || !ctx.totalVisibleWidth) return;
    const w = ctx.totalVisibleWidth();
    const h = ctx.totalVisibleHeight ? ctx.totalVisibleHeight() : gridEl.clientHeight;
    const z = fitZoom(gridEl, w, h);
    ctx.setZoom(z);
    toast(t('xl.zoom_fit_status'), 'info');
  });
  const doTableStyleGallery = guard((el) => {
    const st = get();
    const anchor = el || ctx.activeAnchor || document.body;
    const tf = st.tableFormats || [];
    const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
    const current = (() => {
      for (let i = tf.length - 1; i >= 0; i--) {
        const rg = tf[i] && tf[i].range;
        if (!rg || rg.length < 4) continue;
        const r0 = Math.min(rg[0], rg[2]), r1 = Math.max(rg[0], rg[2]);
        const c0 = Math.min(rg[1], rg[3]), c1 = Math.max(rg[1], rg[3]);
        if (nr.r0 - 1 >= r0 && nr.r0 - 1 <= r1 && nr.c0 - 1 >= c0 && nr.c0 - 1 <= c1) return Number(tf[i].style);
      }
      return null;
    })();
    return openTableStyleGallery(anchor, {
      currentStyle: current,
      onPreview: (id) => ctx.previewTableStyle?.(id),
      onApply: (id) => ctx.applyTableStyle?.(id),
    });
  });
  const doHide = guard((axis, unhide) => {
    const st = get();
    const hidden = st.hidden || { rows: [], cols: [] };
    const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
    const hs = hiddenSet(hidden[axis === 'row' ? 'rows' : 'cols']);
    const total = axis === 'row' ? (st.total || 0) : (st.cols ? st.cols.length : 0);
    const a = Math.max(1, Math.min(axis === 'row' ? nr.r0 : nr.c0, axis === 'row' ? nr.r1 : nr.c1));
    const b = Math.min(total, Math.max(axis === 'row' ? nr.r0 : nr.c0, axis === 'row' ? nr.r1 : nr.c1));
    let next = new Set(hs);
    if (unhide) {
      for (let i = a; i <= b; i++) next.delete(i);
      if (next.size === hs.size) next = new Set(); // selection spans hidden indices: unhide all on axis
    } else {
      for (let i = a; i <= b; i++) next.add(i);
      if (next.size >= total) { toast(t('xl.hide_last_visible'), 'warn'); return; }
    }
    const rows = axis === 'row' ? Array.from(next).sort((x, y) => x - y) : hidden.rows;
    const cols = axis === 'col' ? Array.from(next).sort((x, y) => x - y) : hidden.cols;
    ctx.setHidden(rows, cols);
    ctx.repaintAll?.();
    toast(unhide ? t('xl.action_done') : t('xl.hide_done'), 'info');
  });
  const doDedup = guard(() => {
    const st = get();
    if (st.protected && ctx.mode !== 'raw') { toast(t('xl.protect_guard'), 'err'); return; }
    openDedupModal({
      cols: st.cols || [], nr: st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 },
      onApply: (keyCols, hasHeader) => {
        const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
        const cmd = ctx.mode === 'raw' ? 'raw_remove_duplicates' : 'editor_remove_duplicates';
        wrapPromise(patchCall(cmd, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, key_cols: keyCols, has_header: hasHeader }), (pt) => {
          const removed = Number(pt.duplicates_removed || 0);
          const span = Math.max(0, nr.r1 - nr.r0 + 1 - (hasHeader ? 1 : 0));
          toast(removed ? t('xl.dedup_done', { n: removed, m: Math.max(0, span - removed) }) : t('xl.dedup_none'), removed ? 'ok' : 'info');
        });
      },
    });
  });
  const doSpark = guard((existing = null) => {
    const st = get();
    if (ctx.mode === 'raw') { toast(t('xl.err_not_supported'), 'warn'); return; }
    if (st.protected && !(allowBits() & PROTECT_BITS.FORMAT_CELLS)) { toast(t('xl.protect_guard'), 'err'); return; }
    openSparkModal({
      cols: st.cols || [], nr: st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 }, existing,
      onApply: (args) => {
        const rc = /^([A-Za-z]+)([0-9]+)$/.exec(args.pos);
        if (!rc) { toast(t('xl.spark_invalid'), 'warn'); return; }
        let c = 0; for (const ch of rc[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
        const r = Number(rc[2]);
        const payload = {
          r, c, range: args.range, kind: args.kind, color: args.color, markers: args.markers,
          opts: {
            show_axes: !!args.show_axes, high_low: !!args.high_low,
            axis_label: args.axis_label || 'none', theme: args.theme || '',
          },
        };
        if (existing && existing.id) {
          wrapPromise(patchCall('editor_spark_remove', { id: existing.id }), () => {
            wrapPromise(patchCall('editor_spark_add', payload), () => toast(t('xl.spark_done'), 'ok'));
          });
        } else {
          wrapPromise(patchCall('editor_spark_add', payload), () => toast(t('xl.spark_done'), 'ok'));
        }
      },
    });
  });
  const doSparkRemove = guard((sp) => {
    if (!sp || !sp.id) return;
    wrapPromise(patchCall('editor_spark_remove', { id: sp.id }), () => toast(t('xl.spark_remove'), 'ok'));
  });

  const VIEW_MODE_KEYS = {
    normal: 'xl.view_mode_normal',
    pagelayout: 'xl.view_mode_pagelayout',
    pagebreak: 'xl.view_mode_pagebreak',
  };
  const setViewMode = guard((mode) => {
    ctx.setViewMode?.(mode);
    toast(t(VIEW_MODE_KEYS[mode] || VIEW_MODE_KEYS.normal), 'info');
  });
  const chartTarget = () => {
    const st = get();
    const id = ctx.selectedChartId ? ctx.selectedChartId() : (st.charts && st.charts[0] && st.charts[0].id);
    if (!id) { toast(t('xl.chart_none'), 'warn'); return null; }
    return id;
  };
  const chartZ = (mode) => {
    const id = chartTarget();
    if (!id) return;
    const st = get();
    const charts = (st.charts || []).slice().sort((a, b) => (Number(a.z) || 0) - (Number(b.z) || 0) || a.id - b.id);
    const idx = charts.findIndex((c) => c.id === id);
    const cur = Number(charts[idx]?.z) || idx;
    const zs = charts.map((c) => Number(c.z) || 0);
    const maxZ = zs.length ? Math.max(...zs) : 0;
    const minZ = zs.length ? Math.min(...zs) : 0;
    let z = cur;
    if (mode === 'up') z = cur + 1;
    else if (mode === 'down') z = Math.max(0, cur - 1);
    else if (mode === 'top') z = maxZ + 1;
    else if (mode === 'bottom') z = Math.max(0, minZ - 1);
    wrapPromise(ctx.updateChart?.(id, { z }), () => toast(t('xl.chart_moved'), 'ok'));
  };
  const chartSize = guard((field) => {
    const id = chartTarget();
    if (!id) return;
    const st = get();
    const ch = (st.charts || []).find((c) => c.id === id);
    const inp = h('input', { class: 'input', type: 'number', min: '40', max: '2000', step: '10', value: String(Math.round(Number(ch?.[field]) || (field === 'w' ? 420 : 260))) });
    const err = h('div', { class: 'xl-err' }, '');
    openPopover(ctx.activeAnchor || document.body, h('div', { class: 'xl-popover', style: { padding: '8px' } },
      h('div', { style: { marginBottom: '6px' } }, t(field === 'w' ? 'xl.act_chart_w' : 'xl.act_chart_h')),
      h('div', { class: 'xl_form_inline' }, inp,
        h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'chart-size-ok' }, onclick: () => {
          const v = Number(inp.value);
          if (!Number.isFinite(v) || v < 40 || v > 2000) { err.textContent = t('xl.chart_size_invalid'); return; }
          closePopover();
          wrapPromise(ctx.updateChart?.(id, { [field]: v }), () => toast(t('xl.chart_resized'), 'ok'));
        } }, t('common.ok'))), err), { width: 180 });
  });
  const printOpt = guard((patch, msgKey) => {
    ctx.setPrintOpts?.(patch);
    if (msgKey) toast(t(msgKey), 'info');
  });
  const openChoice = (anchor, titleKey, items) => openPopover(anchor, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu', style: { minWidth: '150px' } },
      h('div', { style: { padding: '2px 8px 4px', fontSize: '11.5px', color: 'var(--xl-group-label)' } }, t(titleKey)),
      ...items.map(([labelKey, act, run]) => h('button', {
        class: 'ed-mi', type: 'button', dataset: { act },
        onclick: () => { closePopover(); run(); },
      }, t(labelKey))))), { width: 175 });

  const xlHandlers = {
    /* ---- edit bar / QAT / titlebar ---- */
    'ed-cancel': guard(() => ctx.cancelEdit?.()),
    'ed-commit': guard(() => ctx.commitEdit?.()),
    'ed-fx': guard((el) => openFuncMenu(el || ctx.activeAnchor || document.body, (it) => ctx.insertFunction?.(it))),
    'qat-save': guard(() => ctx.exportEdited?.()),
    'qat-export': guard(() => ctx.exportWorkbookXlsx?.()),
    'undo': guard(() => ctx.doUndo?.()),
    'redo': guard(() => ctx.doRedo?.()),
    /* V6.3 E1: QAT undo▾ never natively disabled; empty history shows an inert placeholder. */
    'undo_history': guard(async (el) => {
      let entries = [];
      try { entries = ctx.undoHistory ? (await ctx.undoHistory()) || [] : []; }
      catch (e) { entries = []; }
      return openUndoHistory(el || ctx.activeAnchor || document.body, {
        entries,
        onJump: (idx) => ctx.jumpToHistory ? ctx.jumpToHistory(idx) : null,
      });
    }),
    /* V6.3 X-1: compound dropdown hooks (D-63-02, retaining xlInline + original actions). */
    'paste': guard((el) => {
      if (disabledRegistry().has('paste')) { toast(t('xl.protect_guard'), 'err'); return; }
      return openPasteDrop(el || ctx.activeAnchor || document.body, {
        disabled: disabledRegistry(),
        onPick: (kind) => {
          if (kind === 'paste_values') return ctx.pasteValues ? ctx.pasteValues() : runLegacy('paste_values', el);
          if (kind === 'paste') return ctx.pasteKeep ? ctx.pasteKeep() : runLegacy('paste', el);
          if (kind === 'transpose') return ctx.transpose ? ctx.transpose() : runLegacy('transpose', el);
          return xlHandlers['paste_options'](el);
        },
      });
    }),
    'autosum': guard((el) => {
      if (disabledRegistry().has('autosum')) { toast(t('xl.protect_guard'), 'err'); return; }
      return openAutoSumDrop(el || ctx.activeAnchor || document.body, {
        disabled: disabledRegistry(),
        onPick: (func) => {
          if (func === 'RUNNING') return ctx.autoSumRunning ? ctx.autoSumRunning() : runLegacy('autosum', el);
          if (ctx.autoSumFunc) return ctx.autoSumFunc(func);
          return runLegacy('autosum', el);
        },
      });
    }),
    /* V6.3 E2: slicer entry (insert / data tabs); guard mirrors AUTOFILTER backend bit. */
    'slicer': guard((el) => {
      if (ctx.mode === 'raw') { toast(t('xl.err_not_supported'), 'warn'); return; }
      if (get().protected && !(allowBits() & PROTECT_BITS.AUTOFILTER)) {
        toast(t('xl.protect_guard'), 'err'); return;
      }
      const st = get();
      const c = (st.nr && st.nr.c0) || (st.active && st.active.c) || 1;
      if ((st.slicers || []).some((s) => Number(s.col) === c) || (st.slicers || []).length >= Slicer.MAX_SLICERS) {
        toast(t('xl.slicer_limit'), 'warn'); return;
      }
      return ctx.addSlicer ? ctx.addSlicer(c) : null;
    }),
    'qat-custom': guard((el) => {
      const items = ctx.qatItems ? ctx.qatItems() : ['save', 'undo', 'redo'];
      const opts = [['save', 'xl.qat_save'], ['undo', 'xl.qat_undo'], ['redo', 'xl.qat_redo'], ['export', 'xl.qat_export']];
      const body = h('div', { class: 'xl-menu' }, opts.map(([id, key]) => {
        const chk = h('input', { type: 'checkbox', checked: items.includes(id) });
        chk.addEventListener('change', () => {
          const next = opts.filter(([oid]) => (oid === id ? chk.checked : (ctx.qatItems ? ctx.qatItems() : items).includes(oid))).map(([oid]) => oid);
          ctx.setQatItems?.(next);
        });
        return h('label', { class: 'xl-mi' }, chk, t(key));
      }));
      openPopover(el, h('div', { class: 'xl-popover' }, body), { width: 210 });
    }),
    'autosave': guard(() => { /* input change handler in chrome.js owns state */ }),
    'xl-search': guard(() => {}),
    'comment': guard(() => runLegacy('comment') || ctx.doInsertComment?.()),
    'status-ready': guard(() => {}),

    /* ---- backstage / help ---- */
    'bs-info': guard(() => { ctx.syncBackstage?.(); }),
    'bs-new': guard(() => openXlInfo('xl.bs_info_title', 'xl.bs_new_hint')),
    'bs-open': guard(() => openXlInfo('xl.bs_info_title', 'xl.bs_open_hint')),
    'bs-save': guard(() => ctx.exportEdited?.()),
    'bs-print': guard(() => runLegacy('print_preview') || ctx.printPreview?.()),
    'bs-export': guard(() => ctx.exportWorkbookXlsx ? ctx.exportWorkbookXlsx() : ctx.exportEdited?.()),
    'bs-close': guard(() => ctx.requestClose?.()),
    'bs-options': guard(() => {
      const st = get();
      const a = h('input', { type: 'checkbox', checked: !!st.autoSave });
      const f = h('input', { type: 'checkbox', checked: !!st.showFormulas });
      const g = h('input', { type: 'checkbox', checked: ctx.gridOn ? ctx.gridOn() : true });
      a.addEventListener('change', () => ctx.setAutoSave?.(a.checked));
      f.addEventListener('change', () => ctx.setShowFormulas?.(f.checked));
      g.addEventListener('change', () => ctx.toggleGrid?.(g.checked));
      openModal({ title: t('xl.bs_options_title'), size: 'sm',
        body: h('div', { class: 'xl-modal-body' },
          h('label', {}, a, ' ' + t('xl.bs_opt_autosave')),
          h('label', {}, f, ' ' + t('xl.bs_opt_show_formulas')),
          h('label', {}, g, ' ' + t('xl.bs_opt_gridlines'))),
        buttons: [{ label: t('common.close'), kind: 'ghost' }] });
    }),
    'help-shortcuts': guard(() => openShortcutModal({ groups: EXCEL_SHORTCUT_GROUPS })),
    'help-version': guard(() => openXlInfo('xl.help_version', 'xl.help_version_desc')),
    'help-feedback': guard(() => openXlInfo('xl.help_feedback', 'xl.help_feedback_desc')),
    'shortcuts': guard(() => openShortcutModal({ groups: EXCEL_SHORTCUT_GROUPS })),

    /* ---- E1 duplicates ---- */
    'dedup': doDedup,

    /* ---- E2 hide/unhide & format menu ---- */
    'hide-rows': guard(() => doHide('row', false)),
    'hide-cols': guard(() => doHide('col', false)),
    'unhide-rows': guard(() => doHide('row', true)),
    'unhide-cols': guard(() => doHide('col', true)),
    'row_height': guard(() => {
      const st = get();
      const r = st.active ? st.active.r : 1;
      const inp = h('input', { class: 'input', type: 'number', min: '24', max: '160', value: String(Math.round(ctx.rowHeight?.(r) || 30)) });
      openModal({ title: t('xl.format_row_h'), size: 'sm',
        body: h('div', { class: 'xl-modal-body' }, h('label', { class: 'xl-field' }, h('span', {}, t('xl.format_row_h')), inp)),
        buttons: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.ok'), kind: 'primary', onClick: () => {
          const v = clamp(Number(inp.value) || 30, 24, 160);
          if (ctx.mode === 'raw') { toast(t('xl.err_not_supported'), 'warn'); return; }
          wrapPromise(patchCall('editor_row_height', { row: r, height: v }), () => {
            ctx.setRowHeight?.(r, v); ctx.repaintAll?.();
          });
        } }] });
    }),
    'col_width': guard(() => {
      const st = get();
      const c = st.active ? st.active.c : 1;
      const inp = h('input', { class: 'input', type: 'number', min: '48', max: '480', value: String(Math.round(ctx.colWidth?.(c) || 96)) });
      openModal({ title: t('xl.format_col_w'), size: 'sm',
        body: h('div', { class: 'xl-modal-body' }, h('label', { class: 'xl-field' }, h('span', {}, t('xl.format_col_w')), inp)),
        buttons: [{ label: t('common.cancel'), kind: 'ghost' }, { label: t('common.ok'), kind: 'primary', onClick: () => {
          const v = clamp(Number(inp.value) || 96, 48, 480);
          if (ctx.mode === 'raw') { toast(t('xl.err_not_supported'), 'warn'); return; }
          wrapPromise(patchCall('editor_col_width', { col: c, width: v }), () => {
            ctx.setColWidth?.(c, v); ctx.repaintAll?.();
          });
        } }] });
    }),
    'format_cells': guard((el) => {
      const st = get();
      const hidden = st.hidden || { rows: [], cols: [] };
      const items = [
        ['xl.format_row_h', 'row-height', () => xlHandlers.row_height()],
        ['xl.format_col_w', 'col-width', () => xlHandlers.col_width()],
        ['xl.format_autofit', 'auto-fit', () => runLegacy('auto_fit') || ctx.autoFitSelection?.()],
        ['xl.format_reset', 'dimensions-reset', () => runLegacy('dimensions_reset') || ctx.resetDimensions?.()],
        ['xl.hide_rows', 'hide-rows', () => doHide('row', false)],
        ['xl.hide_cols', 'hide-cols', () => doHide('col', false)],
        ['xl.unhide_rows', 'unhide-rows', () => doHide('row', true)],
        ['xl.unhide_cols', 'unhide-cols', () => doHide('col', true)],
      ];
      openPopover(el, h('div', { class: 'xl-popover' },
        h('div', { class: 'xl-menu' }, items.map(([key, act, run]) => h('button', {
          class: 'ed-mi', type: 'button', dataset: { act },
          disabled: ((act === 'unhide-rows' && !hidden.rows.length) || (act === 'unhide-cols' && !hidden.cols.length)) ? true : undefined,
          onclick: () => { closePopover(); run(); },
        }, t(key))))), { width: 195 });
    }),

    /* ---- E4 show formulas ---- */
    'show_formulas': guard(() => {
      const st = get();
      ctx.setShowFormulas?.(!st.showFormulas);
      ctx.repaintAll?.();
    }),

    /* ---- E5 zoom ---- */
    'zoom-pick': guard((el) => { ctx.setZoom?.(Number(el?.dataset?.val || 100) / 100); }),
    'zoom-apply': guard(() => {}),
    'zoom-in': guard(() => ctx.setZoom?.((get().zoom || 1) + 0.1)),
    'zoom-out': guard(() => ctx.setZoom?.((get().zoom || 1) - 0.1)),
    'zoom_in': guard(() => ctx.setZoom?.((get().zoom || 1) + 0.1)),
    'zoom_out': guard(() => ctx.setZoom?.((get().zoom || 1) - 0.1)),
    'zoom_100': guard(() => ctx.setZoom?.(1)),
    'zoom_sel': doZoomSel,
    'zoom_fit': doZoomFit,
    'zoom-panel': guard((el) => zoomPanel(el || ctx.activeAnchor || document.body, {
      zoom: () => get().zoom || 1, onZoom: (z) => ctx.setZoom?.(z), onZoomSel: doZoomSel, onZoomFit: doZoomFit,
    })),
    'zoom_panel': guard((el) => xlHandlers['zoom-panel'](el)),

    /* ---- E1 protection (password + allow bitmask) ---- */
    'protect': guard(() => {
      const st = get();
      if (st.protected) { toast(t('xl.protect_done'), 'info'); return; }
      openProtectModal({ onConfirm: ({ password, allow }) => {
        wrapPromise(patchCall('editor_sheet_protect', { on: true, password: String(password || ''), allow: Number(allow) || 0, algo: 'sha256' }), (pt) => {
          ctx.setProtected?.(true, pt && pt.protect_allow !== undefined ? pt.protect_allow : allow);
          ctx.syncDisabled?.();
          toast(t('xl.protect_done'), 'ok');
        });
      } });
    }),
    'unprotect': guard(() => {
      const doUnprotect = (password) => wrapPromise(
        patchCall('editor_sheet_protect', { on: false, password: String(password || '') }), () => {
          ctx.setProtected?.(false, PROTECT_BITS.DEFAULT);
          ctx.syncDisabled?.();
          toast(t('xl.protect_unprotected'), 'ok');
        });
      if (get().protectHash) openUnprotectModal({ onConfirm: doUnprotect });
      else doUnprotect('');
    }),

    /* ---- E7 sparklines ---- */
    'spark': guard(() => doSpark(null)),
    'spark-add': guard(() => doSpark(null)),
    'spark-edit': guard((el) => {
      const st = get();
      const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
      const sp = (st.sparklines || []).find((s) => s.r === nr.r0 && s.c === nr.c0);
      if (sp) doSpark(sp);
      else toast(t('xl.chart_none'), 'warn');
    }),
    'spark-remove': guard((el) => {
      const st = get();
      const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
      let sp = el && el.dataset && el.dataset.sparkId
        ? (st.sparklines || []).find((s) => String(s.id) === el.dataset.sparkId)
        : (st.sparklines || []).find((s) => s.r === nr.r0 && s.c === nr.c0);
      if (!sp) { const first = (st.sparklines || [])[0]; sp = first; }
      if (sp) doSparkRemove(sp); else toast(t('xl.chart_none'), 'warn');
    }),

    /* ---- V6.1 E2 table styles & E3 border paint ---- */
    'table_style': doTableStyleGallery,
    'table_style_clear': guard(() => ctx.applyTableStyle?.(null)),
    'border_paint': guard(() => ctx.setBorderPaint?.('draw')),
    'border_paint_erase': guard(() => ctx.setBorderPaint?.('erase')),

    /* ---- E8/E9 cell formatting ---- */
    'underline': guard(() => apply({ underline: !activeSt().underline })),
    'wrap': guard(() => {
      const st = get();
      const next = !activeSt().wrap;
      wrapPromise(apply({ wrap: next }), () => {
        if (ctx.recalcRowOffsets) ctx.recalcRowOffsets();
        ctx.repaintAll?.();
        void st;
      });
    }),
    'align': guard((el) => openChoice(el, 'xl.grp_alignment', [
      ['xl.act_align_left', 'align-left', () => apply({ align: 'left' })],
      ['xl.act_align_center', 'align-center', () => apply({ align: 'center' })],
      ['xl.act_align_right', 'align-right', () => apply({ align: 'right' })],
    ])),
    /* ---- V6.2 E2 text direction / vertical text ---- */
    'text_rotation': guard((el) => {
      const st = activeSt();
      const inp = h('input', { class: 'input', type: 'number', min: '-45', max: '180', step: '1',
        value: String(Number(st.text_rotation) || 0), dataset: { act: 'text-rotation-input' } });
      const err = h('div', { class: 'xl-err' }, '');
      const commit = (deg) => {
        const n = Number(deg);
        if (!Number.isFinite(n) || (n !== -45 && (n < 0 || n > 180))) { err.textContent = t('xl.rot_invalid'); return; }
        closePopover();
        wrapPromise(apply({ text_rotation: n, vertical_text: false }), () => toast(t('xl.rot_applied'), 'ok'));
      };
      const presets = [0, 45, 90, 135, -45];
      openPopover(el || ctx.activeAnchor || document.body, h('div', { class: 'xl-popover', style: { padding: '8px' } },
        h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, t('xl.rot_title')),
        h('div', { class: 'xl-menu' }, presets.map((deg) => h('button', {
          class: 'ed-mi', type: 'button', dataset: { act: 'text-rotation-pick', deg: String(deg) },
          onclick: () => commit(deg),
        }, deg + '°'))),
        h('div', { style: { marginTop: '6px' } }, t('xl.rot_custom')),
        h('div', { class: 'xl_form_inline', style: { marginTop: '4px' } }, inp,
          h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'text-rotation-apply' }, onclick: () => commit(inp.value) }, t('common.ok'))),
        err), { width: 175 });
    }),
    'vertical_text': guard(() => {
      const next = !activeSt().vertical_text;
      wrapPromise(apply({ vertical_text: next, ...(next ? { text_rotation: 0 } : {}) }),
        () => toast(t('xl.rot_applied'), 'ok'));
    }),
    'indent_inc': guard(() => apply({ indent: clamp((Number(activeSt().indent) || 0) + 1, 0, 5) })),
    'indent_dec': guard(() => apply({ indent: clamp((Number(activeSt().indent) || 0) - 1, 0, 5) })),
    'valign_top': guard(() => apply({ valign: 'top' })),
    'valign_middle': guard(() => apply({ valign: 'middle' })),
    'valign_bottom': guard(() => apply({ valign: 'bottom' })),
    'align_left': guard(() => apply({ align: 'left' })),
    'align_center': guard(() => apply({ align: 'center' })),
    'align_right': guard(() => apply({ align: 'right' })),
    'font': guard((el) => openPopover(el, h('div', { class: 'xl-popover' },
      h('div', { class: 'xl-menu', style: { minWidth: '150px' } },
        h('div', { style: { padding: '2px 8px 4px', fontSize: '11.5px', color: 'var(--xl-group-label)' } }, t('xl.act_font')),
        ...SAFE_FONTS.map((f) => h('button', {
          class: 'ed-mi', type: 'button', dataset: { act: 'font-pick', font: f },
          style: { fontFamily: `"${f}",sans-serif` },
          onclick: () => { closePopover(); apply({ font: f }); },
        }, f)))), { width: 165 })),
    'font_size': guard((el) => {
      const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];
      return openPopover(el, h('div', { class: 'xl-popover' },
        h('div', { class: 'xl-menu', style: { maxHeight: '220px', overflow: 'auto' } },
          sizes.map((n) => h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'font-size-pick', val: String(n) },
            onclick: () => { closePopover(); apply({ font_size: n }); } }, String(n))))), { width: 110 });
    }),
    'font_inc': guard(() => apply({ font_size: clamp((Number(activeSt().font_size) || 11) + 1, 8, 36) })),
    'font_dec': guard(() => apply({ font_size: clamp((Number(activeSt().font_size) || 11) - 1, 8, 36) })),
    'numfmt-ccy': guard(() => apply({ numfmt: NUMFMT_BY_ACT['numfmt-ccy'] })),
    'numfmt-percent': guard(() => apply({ numfmt: NUMFMT_BY_ACT['numfmt-percent'] })),
    'numfmt-thousands': guard(() => apply({ numfmt: NUMFMT_BY_ACT['numfmt-thousands'] })),
    'numfmt-dec-inc': guard(() => adjustDecimals(1)),
    'numfmt-dec-dec': guard(() => adjustDecimals(-1)),
    'clear': guard((el) => openChoice(el, 'xl.clear_title', [
      ['xl.clear_content', 'clear-content', () => {
        const st = get(); const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
        wrapPromise(patchCall((ctx.mode === 'raw' ? 'raw' : 'editor') + '_clear_range', nr), () => toast(t('xl.clear_done'), 'ok'));
      }],
      ['xl.clear_formats', 'clear-formats', () => wrapPromise(apply({
        bold: false, italic: false, underline: false, wrap: false, indent: 0, valign: '',
        font: '', font_size: 0, color: '', bg: '', align: '', numfmt: '',
        text_rotation: 0, vertical_text: false,
        borders: [false, false, false, false],
      }), () => toast(t('xl.clear_done'), 'ok'))],
      ['xl.clear_all', 'clear-all', () => {
        const st = get(); const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
        wrapPromise(patchCall((ctx.mode === 'raw' ? 'raw' : 'editor') + '_clear_range', nr), () =>
          wrapPromise(apply({ bold: false, italic: false, underline: false, wrap: false, indent: 0, valign: '',
            font: '', font_size: 0, color: '', bg: '', align: '', numfmt: '', borders: [false, false, false, false] }),
          () => toast(t('xl.clear_done'), 'ok')));
      }],
    ])),

    /* ---- shared ribbon actions (delegate to legacy handlers) ---- */
    'paste_options': guard((el) => openPasteOptions(el || document.body, {
      onSelect: (mode) => ctx.applyPasteMode?.(mode),
    })),
    'numfmt': guard((el) => openNumfmtMenu(el, { ...(ctx.menuCtx ? ctx.menuCtx() : {}), cmd: 'editor_style', nr: get().nr })),
    'replace': guard(() => ctx.toggleFind?.(true)),
    'find_all': guard(() => ctx.doFindAll?.()),
    'clear_filter': guard(() => ctx.clearFilter?.() || toast(t('xl.sort_filter_clear'), 'info')),
    'pivot_create': guard(() => ctx.doPivotAction?.('create')),
    'split_text': guard((el) => runLegacy('split', el)),
    'func_cat': guard((el) => openFuncMenu(el, (it) => ctx.insertFunction?.(it))),
    'name_insert': guard((el) => {
      const names = ctx.definedNames ? ctx.definedNames() : [];
      return openPopover(el, h('div', { class: 'xl-menu' }, names.length
        ? names.map((n) => h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'name-pick' },
          onclick: () => { closePopover(); ctx.insertFunction?.({ name: n.name }); } }, n.name))
        : h('div', { class: 'ed-mi', disabled: true }, t('xl.sel_pane_empty'))), { width: 160 });
    }),
    'name_define': guard(() => ctx.doNameManager?.()),
    'trace_dependents': guard(() => ctx.toggleTrace?.()),
    'calc_toggle': guard(() => {
      const on = !get().calcManual;
      ctx.setCalcManual?.(on);
      toast(t('xl.calc_manual_hint'), 'info');
    }),
    'comment_new': guard(() => ctx.doInsertComment?.()),
    'comment_edit': guard(() => ctx.doInsertComment?.()),
    'comment_delete': guard(() => {
      const a = get().active || { r: 1, c: 1 };
      return ctx.setComment?.(a.r, a.c, '');
    }),
    'comment_toggle': guard(() => ctx.toggleCommentTips?.()),
    'show_comments': guard(() => ctx.toggleCommentTips?.()),
    'link_delete': guard(() => {
      const a = get().active || { r: 1, c: 1 };
      return ctx.setLink?.(a.r, a.c, '');
    }),
    'clear_validation': guard((el) => {
      const st = get();
      const nr = st.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
      return patchCall((ctx.mode === 'raw' ? 'raw' : 'editor') + '_validation_clear', nr);
    }),

    /* ---- draw tab (floating charts) ---- */
    'selection_pane': guard((el) => openSelectionPane({ ...get(), anchor: el,
      onSelectChart: (id) => ctx.selectChart?.(id),
      onSelectSpark: (id) => {
        const sp = (get().sparklines || []).find((s) => s.id === id);
        if (sp) { ctx.goToCell?.(sp.r, sp.c); sparkContextMenu(ctx.activeAnchor || el, sp, { onEdit: doSpark, onRemove: doSparkRemove }); }
      },
    })),
    'z_up': guard(() => chartZ('up')),
    'z_down': guard(() => chartZ('down')),
    'z_top': guard(() => chartZ('top')),
    'z_bottom': guard(() => chartZ('bottom')),
    'chart_w': guard((el) => { ctx.activeAnchor = el; chartSize('w'); }),
    'chart_h': guard((el) => { ctx.activeAnchor = el; chartSize('h'); }),
    'snap_grid': guard(() => { const on = !get().snapGrid; ctx.setSnapGrid?.(on); toast(t(on ? 'xl.snap_on' : 'xl.snap_off'), 'info'); }),
    'snap_shape': guard(() => { const on = !get().snapShape; ctx.setSnapShape?.(on); toast(t(on ? 'xl.snap_on' : 'xl.snap_off'), 'info'); }),
    'refresh_charts': guard(() => { ctx.refreshCharts?.(); toast(t('xl.action_done'), 'info'); }),

    /* ---- page layout / print options ---- */
    'page_margins': guard((el) => openChoice(el, 'xl.page_margins_title', [
      ['xl.page_margins_normal', 'margin-normal', () => printOpt({ margins: 'normal' }, 'xl.scale_applied')],
      ['xl.page_margins_narrow', 'margin-narrow', () => printOpt({ margins: 'narrow' }, 'xl.scale_applied')],
      ['xl.page_margins_wide', 'margin-wide', () => printOpt({ margins: 'wide' }, 'xl.scale_applied')],
    ])),
    'page_orient': guard((el) => openChoice(el, 'xl.page_orient_title', [
      ['xl.page_portrait', 'orient-portrait', () => printOpt({ orient: 'portrait' }, 'xl.scale_applied')],
      ['xl.page_landscape', 'orient-landscape', () => printOpt({ orient: 'landscape' }, 'xl.scale_applied')],
    ])),
    'page_size': guard((el) => openChoice(el, 'xl.page_size_title', [
      ['xl.page_a4', 'paper-a4', () => printOpt({ paper: 'A4' }, 'xl.scale_applied')],
      ['xl.page_letter', 'paper-letter', () => printOpt({ paper: 'Letter' }, 'xl.scale_applied')],
      ['xl.page_a3', 'paper-a3', () => printOpt({ paper: 'A3' }, 'xl.scale_applied')],
    ])),
    'margin_normal': guard(() => printOpt({ margins: 'normal' }, 'xl.scale_applied')),
    'margin_narrow': guard(() => printOpt({ margins: 'narrow' }, 'xl.scale_applied')),
    'margin_wide': guard(() => printOpt({ margins: 'wide' }, 'xl.scale_applied')),
    'orient_portrait': guard(() => printOpt({ orient: 'portrait' }, 'xl.scale_applied')),
    'orient_landscape': guard(() => printOpt({ orient: 'landscape' }, 'xl.scale_applied')),
    'paper_a4': guard(() => printOpt({ paper: 'A4' }, 'xl.scale_applied')),
    'paper_letter': guard(() => printOpt({ paper: 'Letter' }, 'xl.scale_applied')),
    'paper_a3': guard(() => printOpt({ paper: 'A3' }, 'xl.scale_applied')),
    'print_width': guard(() => printOpt({ scale: Math.max(10, Math.min(400, Number(get().printOpts?.scale || 100))) }, 'xl.scale_applied')),
    'print_height': guard(() => printOpt({ scale: Math.max(10, Math.min(400, Number(get().printOpts?.scale || 100))) }, 'xl.scale_applied')),
    'print_gridlines': guard(() => printOpt({ gridlines: !get().printOpts?.gridlines }, 'xl.scale_applied')),
    'print_hidden_rows': guard(() => {
      const on = !get().printOpts?.printHidden;
      printOpt({ printHidden: on }, on ? 'xl.print_hidden_on' : 'xl.print_hidden_off');
    }),
    'print_titles': guard(() => printOpt({ titles: !get().printOpts?.titles }, 'xl.scale_applied')),
    'repeat_rows': guard(() => printOpt({ repeatRows: !get().printOpts?.repeatRows }, 'xl.repeat_rows_hint')),
    'print_now': guard(() => { ctx.printPreview?.(); toast(t('xl.print_now_hint'), 'info'); }),

    /* ---- view ---- */
    'view_normal': guard(() => setViewMode('normal')),
    'view_pagelayout': guard(() => setViewMode('pagelayout')),
    'view_pagebreak': guard(() => setViewMode('pagebreak')),
    'view-normal': guard(() => setViewMode('normal')),
    'view-pagelayout': guard(() => setViewMode('pagelayout')),
    'view-pagebreak': guard(() => setViewMode('pagebreak')),
    'sheet-prev': guard(() => ctx.sheetNav?.(-1)),
    'sheet-next': guard(() => ctx.sheetNav?.(1)),
  };

  function adjustDecimals(delta) {
    const st = activeSt();
    const cur = String(st.numfmt || '0.00');
    const m = /^(.*?)(\.)(0+)(.*)$/.exec(cur);
    let next;
    if (m) {
      const nd = clamp(m[3].length + delta, 0, 6);
      next = nd === 0 ? m[1] : m[1] + '.' + '0'.repeat(nd) + m[4];
    } else {
      next = (cur || '0') + '.' + '0'.repeat(delta > 0 ? 1 : 2);
    }
    return apply({ numfmt: next });
  }

  /** Acts whose DOM nodes own an inline onclick (h() attaches via addEventListener, not el.onclick). */
  const INLINE_DISPATCH_ACTS = new Set([
    'undo', 'redo', 'qat-save', 'qat-export', 'find-all', 'drawer-close', 'copy_visible_rows',
    'sheet-prev', 'sheet-next', 'sheet-tab', 'sheet-add',
    'pivot-create', 'pivot-refresh', 'pivot-clear',
    'chart-refresh', 'chart-remove', 'chart-obj', 'crossref',
    'tab-color', 'sheet-color', 'zoom-sel', 'zoom-fit', 'zoom-pick', 'zoom-apply',
  ]);

  /** Mark inline-bound [data-act] controls so the unified dispatcher never treats them as dead. */
  function markInline(root = document) {
    root.querySelectorAll('[data-act]').forEach((el) => {
      if (el.dataset.xlInline === '1') return;
      if (INLINE_DISPATCH_ACTS.has(el.dataset.act) || typeof el.onclick === 'function' || el.hasAttribute('onclick')) {
        el.dataset.xlInline = '1';
      }
    });
  }

  /** Unified click dispatcher for all synthesized [data-act] controls. */
  function dispatch(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || el.disabled || el.hidden) return;
    if (el.dataset.xlInline === '1' || typeof el.onclick === 'function' || el.hasAttribute('onclick')) return;
    if (el.closest('.popover, .modal')) return; // popover/modal items own their inline onclick
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
    const act = el.dataset.act;
    ctx.activeAnchor = el;
    const fn = xlHandlers[act] || legacy(act);
    if (!fn) {
      xlErrors.push('[xl] missing handler: ' + act);
      toast(t('xl.err_missing_handler') + ': ' + act, 'err');
      return;
    }
    try { fn(el); }
    catch (err) { xlErrors.push(String(err && err.stack || err)); toast(A.errText(err), 'err'); }
  }

  /** Active disabled acts by protect_allow bitmask (protected mode only; U131/U192 legal exceptions). */
  function disabledRegistry(allow) {
    const isProtected = ctx.getState ? !!get().protected : !!ctx.protected;
    if (!isProtected) return new Set();
    const bits = allow === undefined ? (get().protectAllow ?? PROTECT_BITS.DEFAULT) : allow;
    return disabledActsForAllow(bits);
  }

  function syncDisabled(root = document) {
    markInline(root);
    const disabled = disabledRegistry();
    root.querySelectorAll('[data-act]').forEach((el) => {
      if (!['BUTTON', 'INPUT', 'SELECT'].includes(el.tagName)) return;
      const act = el.dataset.act;
      // D-63-04: QAT undo_history NEVER gets native disabled (U120 disabled<=1);
      // empty history / protected state only use aria-disabled + .is-prot greying.
      if (act === 'undo_history') {
        const inert = disabled.size > 0 || (ctx.undoDepth ? ctx.undoDepth() === 0 : false);
        el.disabled = false;
        el.setAttribute('aria-disabled', inert ? 'true' : 'false');
        el.classList.toggle('is-prot', inert);
        return;
      }
      const should = disabled.has(act);
      // QAT undo/redo also reflect empty history; never force-enable a disabled legacy button.
      if (el.dataset.xlLegacyDisabled === '1') return;
      el.disabled = should;
      el.classList.toggle('is-prot', should);
    });
  }

  const wpsDropdown = () => ({
    paste: PASTE_DROP_ITEMS.map(([labelKey, icon, act]) => ({ act, labelKey, icon })),
    autosum: AUTOSUM_DROP_ITEMS.map(([labelKey, icon, func]) => ({ act: 'autosum', func, labelKey, icon })),
  });
  const miniToolbar = () => ({ visible: isMiniToolbarVisible(), items: miniToolbarItems() });

  return {
    handlers: xlHandlers, xlHandlers, disabledRegistry, syncDisabled, markInline, dispatch, xlErrors,
    wpsDropdown, miniToolbar,
    openCellContextMenu, showMiniToolbar, closeMiniToolbar,
    setMiniToolbarVisible, isMiniToolbarVisible, MINI_TOOLBAR_ACTS,
    slicerCards: Slicer,
  };
}

export { zoomPanel, formatSelectionSummary, visWidth, wrapRowHeight, hiddenSet, colLetter };
