// V6.0 Excel 365 ribbon DSL (10 tabs / 42 groups) + unified builders.
// Dependency: xl/chrome.js only (no import of editor.js / gridui.js -> no cycles).

import { h } from '../../dom.js';
import { t } from '../../i18n.js';
import {
  buildTitleBar, buildEditBar, buildStatusBar, buildSheetTabBar,
  buildBackstage, buildHelp, selectionSummary, formatSelectionSummary, zoomPanel, TAB_COLORS,
} from './chrome.js';
import { wpsIcon, ACT_ICON, BIG_ACTS, DROP_ACTS, wpsIconCount } from './wps_icons.js';

export { wpsIcon, ACT_ICON, BIG_ACTS, DROP_ACTS, wpsIconCount };

/** All data-act label keys (D-07: no hardcoded Chinese in controls). */
export const ACT_LABELS = {
  paste: 'editor.paste', cut: 'editor.cut', copy: 'editor.copy', painter: 'editor.painter',
  paste_values: 'editor.paste_values', paste_options: 'xl.act_paste_options', transpose: 'editor.transpose',
  bold: 'editor.bold', italic: 'editor.italic', underline: 'xl.act_underline',
  color: 'editor.text_color', fillcolor: 'editor.fill_color', style: 'editor.style',
  font: 'xl.act_font', font_size: 'xl.act_font_size', font_inc: 'xl.act_font_inc', font_dec: 'xl.act_font_dec',
  align: 'editor.align_left', align_left: 'xl.act_align_left', align_center: 'xl.act_align_center', align_right: 'xl.act_align_right',
  valign_top: 'xl.act_valign_top', valign_middle: 'xl.act_valign_middle', valign_bottom: 'xl.act_valign_bottom',
  indent_dec: 'xl.act_indent_dec', indent_inc: 'xl.act_indent_inc', wrap: 'xl.act_wrap',
  merge: 'editor.merge', border: 'editor.border', valid: 'editor.valid', validation: 'editor.valid',
  clear_validation: 'xl.act_clear_validation',
  numfmt: 'editor.numfmt', 'numfmt-ccy': 'xl.act_numfmt_ccy', 'numfmt-percent': 'xl.act_numfmt_percent',
  'numfmt-thousands': 'xl.act_numfmt_thousands', 'numfmt-dec-inc': 'xl.act_numfmt_dec_inc', 'numfmt-dec-dec': 'xl.act_numfmt_dec_dec',
  cf: 'editor.cf', style_gallery: 'editor.style_gallery',
  table_style: 'xl.act_table_style', table_style_clear: 'xl.act_table_style_clear',
  border_paint: 'xl.border_paint', border_paint_erase: 'xl.border_paint_erase',
  insert_row: 'editor.insert_row', delete_row: 'editor.delete_row',
  insert_col: 'editor.insert_col', delete_col: 'editor.delete_col', format_cells: 'xl.act_format_cells',
  row_height: 'xl.act_row_height', col_width: 'xl.act_col_width',
  hide_rows: 'xl.act_hide_rows', hide_cols: 'xl.act_hide_cols',
  unhide_rows: 'xl.act_unhide_rows', unhide_cols: 'xl.act_unhide_cols',
  autosum: 'editor.autosum', fill_down: 'editor.fill_down', fill_right: 'editor.fill_right',
  series: 'editor.fill_series', clear: 'xl.act_clear', dedup: 'xl.act_dedup',
  sort_asc: 'editor.sort_asc', sort_desc: 'editor.sort_desc', sort_multi: 'xl.d7_sort_multi',
  filter: 'editor.filter', slicer: 'xl.act_slicer', clear_filter: 'xl.act_clear_filter', copy_visible_rows: 'xl.d7_copy_visible_rows',
  find: 'editor.find', find_all: 'editor.find_all', replace: 'xl.act_replace', goto: 'editor.goto',
  freeze: 'editor.freeze', freeze_quick: 'editor.freeze_quick', split: 'editor.split',
  grid: 'editor.grid_lines', zoom_in: 'editor.zoom_in', zoom_out: 'editor.zoom_out',
  zoom_100: 'xl.act_zoom_100', zoom_sel: 'xl.act_zoom_sel', zoom_fit: 'xl.act_zoom_fit',
  zoom_panel: 'xl.act_zoom_panel', zoom_pick: 'xl.zoom_title', zoom_apply: 'common.ok',
  print_preview: 'editor.print_preview', print_now: 'xl.act_print_now',
  print_gridlines: 'xl.act_print_gridlines', print_hidden_rows: 'xl.act_print_hidden_rows',
  print_titles: 'xl.act_print_titles', repeat_rows: 'xl.act_repeat_rows',
  print_width: 'xl.act_print_width', print_height: 'xl.act_print_height',
  page_margins: 'xl.act_page_margins', page_orient: 'xl.act_page_orient', page_size: 'xl.act_page_size',
  margin_normal: 'xl.act_margin_normal', margin_narrow: 'xl.act_margin_narrow', margin_wide: 'xl.act_margin_wide',
  orient_portrait: 'xl.act_orient_portrait', orient_landscape: 'xl.act_orient_landscape',
  paper_a4: 'xl.act_paper_a4', paper_letter: 'xl.act_paper_letter', paper_a3: 'xl.act_paper_a3',
  func: 'editor.func', func_cat: 'xl.act_func_cat', name_manager: 'xl.d7_name_manager',
  name_define: 'xl.act_name_define', name_insert: 'xl.act_name_insert',
  trace_precedents: 'editor.trace_precedents', trace_dependents: 'xl.act_trace_dependents',
  trace_clear: 'editor.trace_clear', show_formulas: 'xl.act_show_formulas', calc_toggle: 'xl.act_calc_toggle',
  pivot_create: 'xl.act_pivot', split_text: 'xl.act_split_text', spark: 'xl.act_spark',
  insert_chart: 'xl.d7_insert_chart', comment: 'xl.d7_comment', link: 'xl.d7_link',
  link_delete: 'xl.act_link_delete', comment_new: 'xl.act_comment_new', comment_edit: 'xl.act_comment_edit',
  comment_delete: 'xl.act_comment_delete', comment_toggle: 'xl.act_comment_toggle',
  show_comments: 'xl.act_show_comments', protect: 'xl.act_protect', unprotect: 'xl.act_unprotect',
  selection_pane: 'xl.act_selection_pane', z_up: 'xl.act_z_up', z_down: 'xl.act_z_down',
  z_top: 'xl.act_z_top', z_bottom: 'xl.act_z_bottom', chart_w: 'xl.act_chart_w', chart_h: 'xl.act_chart_h',
  snap_grid: 'xl.act_snap_grid', snap_shape: 'xl.act_snap_shape', refresh_charts: 'xl.act_refresh_charts',
  view_normal: 'xl.act_view_normal', view_pagelayout: 'xl.act_view_pagelayout', view_pagebreak: 'xl.act_view_pagebreak',
  shortcuts: 'editor.shortcuts', export_workbook: 'xl.d7_export_workbook',
  comment_entry: 'xl.comment_entry', autosave: 'xl.autosave', 'xl-search': 'xl.act_xl_search',
  'ed-cancel': 'xl.act_ed_cancel', 'ed-commit': 'xl.act_ed_commit', 'ed-fx': 'xl.act_fx',
  'qat-save': 'xl.act_qat_save', 'qat-custom': 'xl.act_qat_custom', 'qat-export': 'xl.qat_export',
  'bs-info': 'xl.bs_info', 'bs-new': 'xl.bs_new', 'bs-open': 'xl.bs_open',
  'bs-save': 'xl.bs_save', 'bs-print': 'xl.bs_print', 'bs-export': 'xl.bs_export',
  'bs-close': 'xl.bs_close', 'bs-options': 'xl.bs_options',
  'help-shortcuts': 'xl.help_shortcuts', 'help-version': 'xl.help_version', 'help-feedback': 'xl.help_feedback',
  'sheet-color': 'xl.act_sheet_color', 'spark-add': 'xl.act_spark', 'spark-edit': 'xl.act_spark_edit',
  'spark-remove': 'xl.act_spark_remove', 'status-ready': 'xl.act_status_ready',
  'zoom-range': 'editor.status_zoom', 'drawer-close': 'xl.act_drawer_close',
  /* V6.2 E2 + iconized label keys */
  text_rotation: 'xl.act_text_rotation', vertical_text: 'xl.act_vertical_text',
  insert_chart: 'xl.d7_insert_chart', export_workbook: 'xl.d7_export_workbook',
  func: 'editor.func', 'margin_normal': 'xl.act_margin_normal', 'margin_narrow': 'xl.act_margin_narrow',
  'margin_wide': 'xl.act_margin_wide', 'orient_portrait': 'xl.act_orient_portrait',
  'orient_landscape': 'xl.act_orient_landscape', 'paper_a4': 'xl.act_paper_a4',
  'paper_letter': 'xl.act_paper_letter', 'paper_a3': 'xl.act_paper_a3',
};

/** 7 legacy .editor-ribbon-tab definitions (42 groups across all tabs). */
export const RIBBON_TABS = [
  { id: 'home', labelKey: 'xl.tab_home', groups: [
    { labelKey: 'xl.grp_clipboard', controls: [
      { act: 'paste_options' }, { act: 'paste' }, { act: 'cut' }, { act: 'copy' },
      { act: 'paste_values', editorOnly: true }, { act: 'transpose' }, { act: 'painter', editorOnly: true },
    ] },
    { labelKey: 'xl.grp_font', controls: [
      { act: 'font', editorOnly: true, cls: 'xl-combo' }, { act: 'font_size', editorOnly: true, cls: 'xl-combo' },
      { act: 'font_dec', editorOnly: true }, { act: 'font_inc', editorOnly: true },
      { act: 'bold', editorOnly: true }, { act: 'italic', editorOnly: true }, { act: 'underline' },
      { act: 'color', editorOnly: true }, { act: 'fillcolor', editorOnly: true },
      { act: 'border' }, { act: 'style', rawOnly: true },
    ] },
    { labelKey: 'xl.grp_alignment', controls: [
      { act: 'valign_top' }, { act: 'valign_middle' }, { act: 'valign_bottom' },
      { act: 'align_left' }, { act: 'align_center' }, { act: 'align_right' },
      { act: 'indent_dec' }, { act: 'indent_inc' }, { act: 'wrap' },
      { act: 'text_rotation' }, { act: 'vertical_text' },
      { act: 'merge', editorOnly: true }, { act: 'align', rawOnly: true },
    ] },
    { labelKey: 'xl.grp_number', controls: [
      { act: 'numfmt', editorOnly: true },
      { act: 'numfmt-ccy', editorOnly: true }, { act: 'numfmt-percent', editorOnly: true },
      { act: 'numfmt-thousands', editorOnly: true },
      { act: 'numfmt-dec-inc', editorOnly: true }, { act: 'numfmt-dec-dec', editorOnly: true },
    ], rawNote: 'editor.raw_text' },
    { labelKey: 'xl.grp_styles', controls: [
      { act: 'cf' }, { act: 'style_gallery' },
      { act: 'table_style' }, { act: 'table_style_clear' },
      { act: 'valid', editorOnly: true }, { act: 'validation', rawOnly: true },
    ] },
    { labelKey: 'xl.grp_cells', controls: [
      { act: 'insert_row' }, { act: 'delete_row' }, { act: 'insert_col' }, { act: 'delete_col' },
      { act: 'format_cells' },
    ] },
    { labelKey: 'xl.grp_editing', controls: [
      { act: 'autosum', editorOnly: true }, { act: 'fill_down', editorOnly: true }, { act: 'fill_right', editorOnly: true },
      { act: 'series' }, { act: 'clear' }, { act: 'dedup' },
      { act: 'sort_asc' }, { act: 'sort_desc' }, { act: 'sort_multi', editorOnly: true },
      { act: 'filter', editorOnly: true }, { act: 'copy_visible_rows', editorOnly: true },
      { act: 'find' }, { act: 'replace' }, { act: 'goto' }, { act: 'find_all' },
      { act: 'freeze' }, { act: 'freeze_quick' }, { act: 'split' },
    ] },
  ] },
  { id: 'insert', labelKey: 'xl.tab_insert', groups: [
    { labelKey: 'xl.grp_tables', controls: [{ act: 'pivot_create' }, { act: 'split_text' }] },
    { labelKey: 'xl.grp_charts', controls: [{ act: 'insert_chart', editorOnly: true }] },
    { labelKey: 'xl.grp_sparklines', controls: [{ act: 'spark', editorOnly: true }] },
    { labelKey: 'xl.grp_comments', controls: [{ act: 'comment', editorOnly: true }, { act: 'comment_new', editorOnly: true }] },
    { labelKey: 'xl.grp_links', controls: [{ act: 'link', editorOnly: true }, { act: 'link_delete', editorOnly: true }] },
    { labelKey: 'xl.grp_names', controls: [{ act: 'name_manager', editorOnly: true }, { act: 'name_define', editorOnly: true }] },
  ] },
  { id: 'page', labelKey: 'xl.tab_page', groups: [
    { labelKey: 'xl.grp_page_setup', controls: [{ act: 'page_margins' }, { act: 'page_orient' }, { act: 'page_size' }] },
    { labelKey: 'xl.grp_margins', controls: [{ act: 'margin_normal' }, { act: 'margin_narrow' }, { act: 'margin_wide' }] },
    { labelKey: 'xl.grp_orientation', controls: [{ act: 'orient_portrait' }, { act: 'orient_landscape' }] },
    { labelKey: 'xl.grp_paper', controls: [{ act: 'paper_a4' }, { act: 'paper_letter' }, { act: 'paper_a3' }] },
    { labelKey: 'xl.grp_scale_fit', controls: [{ act: 'print_width' }, { act: 'print_height' }] },
    { labelKey: 'xl.grp_sheet_options', controls: [
      { act: 'grid' }, { act: 'print_gridlines' }, { act: 'print_hidden_rows' },
      { act: 'print_titles' }, { act: 'repeat_rows' },
    ] },
    { labelKey: 'xl.grp_print', controls: [
      { act: 'print_preview' }, { act: 'print_now' }, { act: 'export_workbook', editorOnly: true },
    ] },
  ] },
  { id: 'formulas', labelKey: 'xl.tab_formulas', groups: [
    { labelKey: 'xl.grp_func_lib', controls: [{ act: 'func' }, { act: 'autosum', editorOnly: true }] },
    { labelKey: 'xl.grp_func_groups', controls: [{ act: 'func_cat' }] },
    { labelKey: 'xl.grp_defined_names', controls: [
      { act: 'name_manager', editorOnly: true }, { act: 'name_insert', editorOnly: true },
    ] },
    { labelKey: 'xl.grp_audit', controls: [
      { act: 'trace_precedents' }, { act: 'trace_dependents' }, { act: 'trace_clear' }, { act: 'show_formulas' },
    ] },
    { labelKey: 'xl.grp_calc', controls: [{ act: 'calc_toggle' }] },
  ] },
  { id: 'data', labelKey: 'xl.tab_data', groups: [
    { labelKey: 'xl.grp_sort_filter', controls: [
      { act: 'sort_asc' }, { act: 'sort_desc' }, { act: 'sort_multi', editorOnly: true },
      { act: 'filter', editorOnly: true }, { act: 'clear_filter' },
    ] },
    { labelKey: 'xl.grp_data_tools', controls: [
      { act: 'split_text' }, { act: 'dedup' },
      { act: 'valid', editorOnly: true }, { act: 'validation', rawOnly: true },
    ] },
    { labelKey: 'xl.grp_validation', controls: [
      { act: 'valid', editorOnly: true }, { act: 'validation', rawOnly: true }, { act: 'clear_validation' },
    ] },
    { labelKey: 'xl.grp_visible_rows', controls: [
      { act: 'copy_visible_rows', editorOnly: true }, { act: 'clear_filter' },
    ] },
  ] },
  { id: 'review', labelKey: 'xl.tab_review', groups: [
    { labelKey: 'xl.grp_review_comments', controls: [
      { act: 'comment_new', editorOnly: true }, { act: 'comment_edit', editorOnly: true },
      { act: 'comment_delete', editorOnly: true }, { act: 'comment_toggle', editorOnly: true },
    ] },
    { labelKey: 'xl.grp_review_links', controls: [
      { act: 'link', editorOnly: true }, { act: 'link_delete', editorOnly: true },
    ] },
    { labelKey: 'xl.grp_protect', controls: [
      { act: 'protect', editorOnly: true }, { act: 'unprotect', editorOnly: true },
    ] },
    { labelKey: 'xl.grp_review_view', controls: [
      { act: 'show_comments' }, { act: 'show_formulas' },
    ] },
  ] },
  { id: 'view', labelKey: 'xl.tab_view', groups: [
    { labelKey: 'xl.grp_wb_views', controls: [
      { act: 'view_normal' }, { act: 'view_pagelayout' }, { act: 'view_pagebreak' },
    ] },
    { labelKey: 'xl.grp_show', controls: [
      { act: 'grid' }, { act: 'show_formulas' }, { act: 'show_comments' },
    ] },
    { labelKey: 'xl.grp_zoom', controls: [
      { act: 'zoom_out' }, { act: 'zoom_in' }, { act: 'zoom_100' },
      { act: 'zoom_sel' }, { act: 'zoom_fit' }, { act: 'zoom_panel' },
    ] },
    { labelKey: 'xl.grp_window', controls: [
      { act: 'freeze' }, { act: 'freeze_quick' }, { act: 'split' }, { act: 'shortcuts' },
    ] },
  ] },
];

/** Draw tab groups (panel uses data-ribbon-tab="draw"; tab button uses .xl-tab). */
export const DRAW_TAB = {
  id: 'draw', labelKey: 'xl.tab_draw', kind: 'xl-tab', groups: [
    { labelKey: 'xl.grp_selection', controls: [{ act: 'selection_pane' }] },
    { labelKey: 'xl.grp_arrange', controls: [
      { act: 'z_up' }, { act: 'z_down' }, { act: 'z_top' }, { act: 'z_bottom' },
    ] },
    { labelKey: 'xl.grp_size', controls: [{ act: 'chart_w' }, { act: 'chart_h' }] },
    { labelKey: 'xl.grp_align', controls: [{ act: 'snap_grid' }, { act: 'snap_shape' }] },
    { labelKey: 'xl.grp_snap', controls: [{ act: 'refresh_charts' }] },
  ],
};

/** Display order of all 10 tabs (file, home, insert, draw, page, formulas, data, review, view, help). */
export const RIBBON_TAB_ALL = [
  { id: 'file', labelKey: 'xl.tab_file', kind: 'xl-tab', groups: [] },
  RIBBON_TABS[0], RIBBON_TABS[1], DRAW_TAB,
  RIBBON_TABS[2], RIBBON_TABS[3], RIBBON_TABS[4], RIBBON_TABS[5], RIBBON_TABS[6],
  { id: 'help', labelKey: 'xl.tab_help', kind: 'xl-tab', groups: [] },
];

let activeRibbonTab = 'home';
export function getActiveRibbonTab() { return activeRibbonTab; }

export function filterRibbonControls(controls, mode) {
  return (controls || []).filter((c) => !(c.editorOnly && mode === 'raw') && !(c.rawOnly && mode === 'editor'));
}

/** Switch visible tab / group panel / backstage / help; scoped to the drawer's .v41-ribbon-wrap. */
export function switchRibbonTab(tabId, root = document) {
  const wrap = root && root.querySelector ? (root.querySelector('.v41-ribbon-wrap') || root) : root;
  activeRibbonTab = tabId;
  if (!wrap || !wrap.querySelectorAll) return;
  wrap.querySelectorAll('.editor-ribbon-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.ribbonTab === tabId));
  wrap.querySelectorAll('.xl-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.xlTab === tabId));
  wrap.querySelectorAll('.v41-ribbon-group').forEach((g) => { g.hidden = g.dataset.ribbonTab !== tabId; });
  const bs = wrap.querySelector('.xl-backstage');
  if (bs) bs.hidden = tabId !== 'file';
  const help = wrap.querySelector('.xl-help-panel');
  if (help) help.hidden = tabId !== 'help';
}

/** ② 10-tab row (3 .xl-tab + 7 .editor-ribbon-tab). */
export function buildTabRow(ctx = {}) {
  const mode = ctx.mode === 'raw' ? 'raw' : 'editor';
  const tabs = h('div', { class: 'xl-tabbar editor-ribbon-tabs', role: 'tablist' });
  for (const tab of RIBBON_TAB_ALL) {
    if (mode === 'raw' && tab.id === 'draw') continue;
    const isXl = tab.kind === 'xl-tab';
    const btn = h('button', {
      class: isXl ? 'xl-tab' : 'editor-ribbon-tab',
      type: 'button', role: 'tab',
      dataset: isXl ? { xlTab: tab.id } : { ribbonTab: tab.id },
    }, t(tab.labelKey));
    btn.addEventListener('click', () => {
      switchRibbonTab(tab.id, ctx._wrap || document);
      if (ctx.onTabClick) ctx.onTabClick(tab.id);
    });
    tabs.appendChild(btn);
  }
  return tabs;
}

/** Strip trailing dropdown glyph; WPS uses the .xl-wps-btn__drop CSS arrow instead. */
function plainLabel(label) { return String(label || '').replace(/[▾▽▼]\s*$/, ''); }

/**
 * V6.2 X-2 / D-62-01: additive WPS iconization without changing element identity,
 * data-act, xlInline, onclick or disabled state.
 * - BUTTON -> .xl-wps-btn (36px/22px) or .xl-wps-mini (24px/16px) + .xl-ico + .xl-ico-label
 * - INPUT / composite (.ed-numfmt-wrap / .ed-seg) -> .xl-wps-ctl sibling wrapper, never inject into input
 * - SELECT -> untouched semantics, styled to 28px in CSS
 */
export function decorateControl(el, act, ctx = {}) {
  if (!el || el.nodeType !== 1) return el;
  const [iconKey, accent] = ACT_ICON[act] || ['chevron_down', 'var(--xl-icon)'];
  const isBig = BIG_ACTS.has(act);
  const isDrop = DROP_ACTS.has(act);
  const fallbackKey = ctx.labelKey || ACT_LABELS[act] || 'xl.act_fallback';
  const label = plainLabel(t(fallbackKey));
  const ico = (size) => h('span', { class: 'xl-ico', html: wpsIcon(iconKey, { size, accent }) });
  const tag = el.tagName;

  if (tag === 'BUTTON') {
    if (el.dataset.wpsDecorated === '1') return el;
    el.dataset.wpsDecorated = '1';
    el.classList.add(isBig ? 'xl-wps-btn' : 'xl-wps-mini');
    el.classList.remove('xl-big');
    if (isDrop) el.classList.add('xl-wps-btn__drop');
    if (!el.title) el.title = label;
    if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
    el.replaceChildren(ico(isBig ? 22 : 16), h('span', { class: 'xl-ico-label' }, label));
    return el;
  }
  if (tag === 'INPUT' || tag === 'SELECT' || el.classList.contains('ed-numfmt-wrap') || el.classList.contains('ed-seg')) {
    if (el.parentElement && el.parentElement.classList.contains('xl-wps-ctl')) return el.parentElement;
    const wrap = h('span', { class: 'xl-wps-ctl' + (isDrop ? ' xl-wps-btn__drop' : '') },
      ico(16), el, h('span', { class: 'xl-ico-label' }, label));
    return wrap;
  }
  return el;
}

/** Build one control: reuse ctx.controls[act] original element, else synthesize a .ed-btn. */
function makeControl(c, ctx, placed) {
  const orig = ctx.controls && ctx.controls[c.act];
  if (orig && !placed.has(orig)) {
    placed.add(orig);
    if (!orig.dataset || !orig.dataset.xlInline) {
      // Original inline-bound controls keep their own onclick; mark to avoid double dispatch.
      if (orig.hasAttribute('data-act')) orig.dataset.xlInline = '1';
    }
    return decorateControl(orig, c.act, { labelKey: c.labelKey });
  }
  const key = c.labelKey || ACT_LABELS[c.act] || c.act;
  const label = plainLabel(t(key));
  const btn = h('button', {
    class: c.cls ? `ed-btn ${c.cls}` : 'ed-btn',
    type: 'button',
    dataset: { act: c.act },
    title: label,
  }, label);
  return decorateControl(btn, c.act, { labelKey: c.labelKey });
}

/** Read-only WPS ribbon metrics for the __editor / __rawEditor debug contract. */
export function wpsRibbon(root = document) {
  const scope = root && root.classList && root.classList.contains('editor-drawer')
    ? root : (root && root.querySelector ? (root.querySelector('.editor-drawer') || root) : document);
  const btns = Array.from(scope.querySelectorAll('.ed-btn.xl-wps-btn'));
  const svgCount = scope.querySelectorAll('.xl-ico svg').length;
  const heights = btns.map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h > 0);
  return {
    bigButtonCount: btns.length,
    svgCount,
    minH: heights.length ? Math.min(...heights) : 0,
    maxH: heights.length ? Math.max(...heights) : 0,
  };
}

/** ③ All ribbon group panels; hidden toggled by switchRibbonTab. */
export function buildGroups(ctx = {}) {
  const mode = ctx.mode === 'raw' ? 'raw' : 'editor';
  const ribbon = h('div', { class: 'editor-ribbon' });
  const placed = new Set();
  for (const tab of RIBBON_TAB_ALL) {
    if (mode === 'raw' && tab.id === 'draw') continue;
    for (const g of (tab.groups || [])) {
      const list = filterRibbonControls(g.controls, mode);
      const body = h('div', { class: 'v41-ribbon-group__body' });
      if (list.length) for (const c of list) body.appendChild(makeControl(c, ctx, placed));
      else if (g.rawNote) body.appendChild(h('span', { class: 'v41-ribbon-note small dim' }, t(g.rawNote)));
      ribbon.appendChild(h('div', {
        class: 'v41-ribbon-group',
        dataset: { ribbonTab: tab.id, group: g.labelKey },
      }, body, h('div', { class: 'v41-ribbon-group__label' }, t(g.labelKey))));
    }
  }
  return ribbon;
}

/**
 * Build the complete Excel 365 shell: titlebar, tab row, ribbon groups, backstage, help.
 * Exported chrome builders are available for the two drawers to assemble their 7 zones.
 */
export function buildRibbon(ctx = {}) {
  const wrap = h('div', { class: 'v41-ribbon-wrap xl-shell' });
  ctx._wrap = wrap;
  const titlebar = buildTitleBar(ctx);
  const tabRow = buildTabRow(ctx);
  const groups = buildGroups(ctx);
  const backstage = buildBackstage(ctx);
  const help = buildHelp(ctx);
  wrap.append(titlebar, tabRow, groups, backstage, help);
  switchRibbonTab('home', wrap);
  return wrap;
}

export {
  buildTitleBar, buildEditBar, buildStatusBar, buildSheetTabBar, buildBackstage, buildHelp,
  selectionSummary, formatSelectionSummary, zoomPanel, TAB_COLORS,
};
