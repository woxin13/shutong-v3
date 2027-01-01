// V6.5 B1: CorelDRAW 2024 official Simplified Chinese 12-menu specification.
// Pure data + popover renderer; all document state lives in draw.js (ctx).
// Zero mutual imports with other V6.5 modules.

const sep = () => ({ sep: true });
const item = (key, run, extra = {}) => ({ key, run, ...extra });
const hint = (key) => (ctx) => ctx.flash(ctx.t(key));

/** All 12 official menus, in frozen MENU_KEYS order. */
export const MENU_SPECS_V65 = {
  file: [
    item('cdr.mi65_new', (c) => c.v65OpenNewDoc(), { shortcut: 'Ctrl+N', mnemonic: 'N' }),
    item('cdr.mi65_open', (c) => c.openProject(), { shortcut: 'Ctrl+O', mnemonic: 'O' }),
    item('cdr.mi65_recent', null, { sub: 'recent', mnemonic: 'R' }),
    item('cdr.mi65_close', (c) => { c.selection = []; c.closePageSetup(); c.flash(c.t('cdr.v65_close_hint')); }),
    sep(),
    item('cdr.mi65_save', (c) => c.saveProject(), { shortcut: 'Ctrl+S', mnemonic: 'S' }),
    item('cdr.mi65_saveas', (c) => c.saveProject(), { shortcut: 'Ctrl+Shift+S' }),
    item('cdr.mi65_backup', (c) => c.saveProject(), { mnemonic: 'B' }),
    item('cdr.mi65_restore', (c) => c.openProject(), { mnemonic: 'T' }),
    sep(),
    item('cdr.mi65_import', (c) => c.insertImage(), { shortcut: 'Ctrl+I', mnemonic: 'I' }),
    item('cdr.mi65_export', (c) => c.exportImage('png'), { shortcut: 'Ctrl+E', mnemonic: 'E' }),
    item('cdr.mi65_pubpdf', (c) => c.exportImage('pdf')),
    item('cdr.mi65_print', (c) => c.v65Print(), { shortcut: 'Ctrl+P', mnemonic: 'P' }),
    item('cdr.mi65_printpreview', (c) => c.openPrintPreview(true)),
    sep(),
    item('cdr.mi65_pagesetup', (c) => c.openPageSetup(), { mnemonic: 'G' }),
    item('cdr.mi65_docprops', (c) => c.openPageSetup()),
    sep(),
    { fileActions: true, sep: true },
    sep(),
    item('cdr.mi65_exit', hint('cdr.v65_exit_hint'), { shortcut: 'Ctrl+Q' }),
  ],
  edit: [
    item('cdr.mi65_undo', (c) => c.doUndo(), { shortcut: 'Ctrl+Z', mnemonic: 'U' }),
    item('cdr.mi65_redo', (c) => c.doRedo(), { shortcut: 'Ctrl+Y' }),
    sep(),
    item('cdr.mi65_cut', (c) => c.copySelection(true), { shortcut: 'Ctrl+X', mnemonic: 'T' }),
    item('cdr.mi65_copy', (c) => c.copySelection(false), { shortcut: 'Ctrl+C', mnemonic: 'C' }),
    item('cdr.mi65_paste', (c) => c.pasteClip(), { shortcut: 'Ctrl+V', mnemonic: 'P' }),
    item('cdr.mi65_pastespecial', (c) => c.pasteClip()),
    item('cdr.mi65_delete', (c) => c.deleteSelection(), { shortcut: 'Del' }),
    item('cdr.mi65_selectall', (c) => { c.selection = c.visibleShapes().filter(c.isEditable); }, { shortcut: 'Ctrl+A' }),
    item('cdr.mi65_deselect', (c) => { c.selection = []; }),
    sep(),
    item('cdr.mi65_duplicate', (c) => c.duplicateSelection(), { shortcut: 'Ctrl+D', mnemonic: 'D' }),
    item('cdr.mi65_steprepeat', (c) => c.stepRepeat(2, 24, 24), { shortcut: 'Ctrl+Shift+D' }),
    item('cdr.mi65_copysrc', (c) => c.openCopyProps()),
  ],
  view: [
    item('cdr.mi65_rulers', (c) => c.setShowRulers(!c.showRulers), { checked: (c) => c.showRulers, mnemonic: 'R' }),
    item('cdr.mi65_grid', (c) => c.toggleGrid(), { checked: (c) => c.gridOn, mnemonic: 'G' }),
    item('cdr.mi65_guides', (c) => c.toggleShowGuides(!c.showGuides), { checked: (c) => c.showGuides }),
    sep(),
    item('cdr.mi65_snaptoguides', (c) => c.setSnapCfg({ guides: !c.snapCfg.guides }),
      { checked: (c) => !!c.snapCfg.guides }),
    item('cdr.mi65_snaptogrid', (c) => c.setSnapCfg({ grid: !c.snapCfg.grid }),
      { checked: (c) => !!c.snapCfg.grid }),
    item('cdr.mi65_snapt.objects', (c) => c.setSnapCfg({ objects: !c.snapCfg.objects }),
      { checked: (c) => !!c.snapCfg.objects }),
    sep(),
    item('cdr.mi65_zoom', null, { sub: 'zoom', mnemonic: 'Z' }),
    item('cdr.mi65_pan', (c) => c.setTool('pan')),
    sep(),
    item('cdr.mi65_page', (c) => c.fitView()),
    item('cdr.mi65_workspace', (c) => c.v65OpenOptions('workspace')),
    sep(),
    item('cdr.mi65_options', (c) => c.v65OpenOptions(), { shortcut: 'Ctrl+J', mnemonic: 'O' }),
  ],
  layout: [
    item('cdr.mi65_pagesetup', (c) => c.openPageSetup(), { mnemonic: 'P' }),
    item('cdr.mi65_insertpage', (c) => c.addPage()),
    item('cdr.mi65_newpage', (c) => c.addPage()),
    item('cdr.mi65_duppage', (c) => c.duplicatePage()),
    item('cdr.mi65_delpage', (c) => c.removePage()),
    item('cdr.mi65_renamepage', (c) => c.v65RenamePage()),
    sep(),
    item('cdr.mi65_bg', (c) => c.openPageSetup(true)),
    item('cdr.mi65_pagenum', hint('cdr.flash_pagenum')),
    sep(),
    item('cdr.mi65_prevpage', (c) => c.switchPage(c.activePageIndex - 1), { shortcut: 'PgUp' }),
    item('cdr.mi65_nextpage', (c) => c.switchPage(c.activePageIndex + 1), { shortcut: 'PgDn' }),
  ],
  object: [
    item('cdr.mi65_transform', null, { sub: 'transform', mnemonic: 'T' }),
    item('cdr.mi65_align', (c) => c.switchDocker('align'), { shortcut: 'Ctrl+Shift+A' }),
    sep(),
    item('cdr.mi65_order', null, { sub: 'order' }),
    item('cdr.mi65_group', (c) => c.groupSelection(), { shortcut: 'Ctrl+G', mnemonic: 'G' }),
    item('cdr.mi65_ungroup', (c) => c.ungroupSelection(), { shortcut: 'Ctrl+U' }),
    sep(),
    item('cdr.mi65_outlinetoobj', (c) => c.v65OutlineToObject(), { shortcut: 'Ctrl+Shift+Q' }),
    item('cdr.mi65_tocurve', (c) => c.v65ToCurve(), { shortcut: 'Ctrl+Q' }),
    sep(),
    item('cdr.mi65_boolean', null, { sub: 'boolean' }),
    item('cdr.mi65_closepath', (c) => c.closePath()),
    sep(),
    item('cdr.mi65_callout_sub', null, { sub: 'callout' }),
    item('cdr.mi65_powerclip_sub', null, { sub: 'powerclip' }),
    sep(),
    item('cdr.mi65_objprops', (c) => c.switchDocker('object')),
    item('cdr.mi65_fill', (c) => c.openFillDialog()),
    item('cdr.mi65_outlinepen', (c) => c.openOutlinePen()),
  ],
  effects: [
    item('cdr.mi65_effectsdocker', (c) => c.switchDocker('effects'), { mnemonic: 'E' }),
    item('cdr.mi65_perspective', (c) => c.v65Effect('perspective')),
    item('cdr.mi65_envelope', (c) => c.v65Effect('envelope')),
    item('cdr.mi65_extrude', (c) => c.v65Effect('extrude')),
    item('cdr.mi65_contour', (c) => c.v65Effect('contour')),
    item('cdr.mi65_shadow', (c) => c.v65Effect('shadow')),
    item('cdr.mi65_transparency', (c) => c.setTool('transparency')),
    item('cdr.mi65_lens', (c) => c.v65Effect('lens')),
    sep(),
    item('cdr.mi65_filterchain', (c) => c.switchDocker('effects')),
    item('cdr.mi65_shadowtrans', (c) => c.switchDocker('effects')),
    sep(),
    item('cdr.mi65_cleareffects', (c) => c.clearEffects ? c.clearEffects() : c.v65Effect('clear')),
  ],
  bitmap: [
    item('cdr.mi65_tobitmap', (c) => c.v65Effect('bitmap')),
    item('cdr.mi65_editbitmap', (c) => c.v65Effect('bitmap')),
    item('cdr.mi65_cropbitmap', (c) => c.setTool('crop'), { shortcut: 'C' }),
    item('cdr.mi65_resample', (c) => c.v65Effect('bitmap')),
    item('cdr.mi65_trace', (c) => c.v65Effect('bitmap')),
    sep(),
    item('cdr.mi65_colormode', null, { sub: 'colormode' }),
    item('cdr.mi65_bitmapfx', null, { sub: 'bitmapfx' }),
    sep(),
    item('cdr.mi65_insertimage', (c) => c.insertImage(), { mnemonic: 'I' }),
  ],
  text: [
    item('cdr.mi65_texttool', (c) => c.setTool('text'), { shortcut: 'Ctrl+T', mnemonic: 'T' }),
    sep(),
    item('cdr.mi65_font', (c) => c.switchDocker('textprops')),
    item('cdr.mi65_paragraph', (c) => c.switchDocker('textprops')),
    item('cdr.mi65_character', (c) => c.switchDocker('textprops')),
    item('cdr.mi65_columns', (c) => c.switchDocker('textprops')),
    sep(),
    item('cdr.mi65_textpath', (c) => c.insertTextOnPath()),
    item('cdr.mi65_textframe', (c) => c.switchDocker('textprops')),
    item('cdr.mi65_insertsymbol', (c) => c.v65InsertSymbol(), { shortcut: 'Ctrl+F11' }),
    item('cdr.mi65_changecase', hint('cdr.v65_text_case_hint')),
  ],
  table: [
    item('cdr.mi65_inserttable', (c) => c.openInsertTable(), { mnemonic: 'I' }),
    sep(),
    item('cdr.mi65_celltext', (c) => c.tableOps.editSelectedCell()),
    item('cdr.mi65_mergecells', (c) => c.tableOps.mergeCells()),
    item('cdr.mi65_splitcells', (c) => c.tableOps.splitCell()),
    sep(),
    item('cdr.mi65_insertrow', (c) => c.tableOps.insertRow()),
    item('cdr.mi65_delrow', (c) => c.tableOps.deleteRow()),
    item('cdr.mi65_insertcol', (c) => c.tableOps.insertCol()),
    item('cdr.mi65_delcol', (c) => c.tableOps.deleteCol()),
    sep(),
    item('cdr.mi65_cellfill', (c) => c.tableOps.setCellStyle(null, null, { fill: c.styleRef.fill || '#bfdbfe' })),
    item('cdr.mi65_cellborder', (c) => c.tableOps.setCellStyle(null, null, { borderColor: c.styleRef.stroke || '#334155' })),
    item('cdr.mi65_tableprops', (c) => c.tableOps.tableProps()),
  ],
  tools: [
    item('cdr.mi65_options', (c) => c.v65OpenOptions(), { shortcut: 'Ctrl+J', mnemonic: 'O' }),
    item('cdr.mi65_customize', (c) => c.v65OpenOptions('customize')),
    item('cdr.mi65_appearance', null, { sub: 'appearance' }),
    sep(),
    item('cdr.mi65_colorstyle', (c) => c.switchDocker('style'), { shortcut: 'Ctrl+F6' }),
    item('cdr.mi65_objstyle', (c) => c.switchDocker('style')),
    sep(),
    item('cdr.mi65_steprepeat', (c) => c.stepRepeat(2, 24, 24), { shortcut: 'Ctrl+Shift+D' }),
    item('cdr.mi65_snapsettings', (c) => c.openSnapSettings()),
    sep(),
    item('cdr.mi65_freehand', (c) => c.setTool('freehand'), { shortcut: 'F' }),
    item('cdr.mi65_bezier', (c) => c.setTool('pen'), { shortcut: 'P' }),
    item('cdr.mi65_interactivefill', (c) => c.setTool('fill'), { shortcut: 'E' }),
    item('cdr.mi65_interactivetrans', (c) => c.setTool('transparency'), { shortcut: 'Q' }),
  ],
  window: [
    item('cdr.mi65_newwindow', hint('cdr.v65_newwindow_hint')),
    item('cdr.mi65_cascade', hint('cdr.v65_window_hint')),
    item('cdr.mi65_tileh', hint('cdr.v65_window_hint')),
    item('cdr.mi65_tilev', hint('cdr.v65_window_hint')),
    sep(),
    item('cdr.mi65_dockers', null, { sub: 'dockers', mnemonic: 'D' }),
    sep(),
    item('cdr.mi65_collapse', (c) => c.toggleDockerCollapse()),
    item('cdr.mi65_fullscreen', hint('cdr.v65_fullscreen_hint'), { shortcut: 'F9' }),
  ],
  help: [
    item('cdr.mi65_helptopics', hint('cdr.v65_help_hint'), { shortcut: 'F1', mnemonic: 'H' }),
    item('cdr.mi65_shortcuts', (c) => c.openShortcutModal({ groups: c.drawShortcutGroups() }), { shortcut: '?' }),
    item('cdr.mi65_about', (c) => c.flash(c.t('draw.menu_about') + ' · ' + c.t('draw.subtitle'))),
  ],
};

/** Static shortcut reference for the options dialog and help table. */
export const MENU_SHORTCUTS_V65 = {
  'Ctrl+N': 'cdr.mi65_new', 'Ctrl+O': 'cdr.mi65_open', 'Ctrl+S': 'cdr.mi65_save',
  'Ctrl+Shift+S': 'cdr.mi65_saveas', 'Ctrl+I': 'cdr.mi65_import', 'Ctrl+E': 'cdr.mi65_export',
  'Ctrl+P': 'cdr.mi65_print', 'Ctrl+Q': 'cdr.mi65_tocurve', 'Ctrl+Z': 'cdr.mi65_undo',
  'Ctrl+Y': 'cdr.mi65_redo', 'Ctrl+X': 'cdr.mi65_cut', 'Ctrl+C': 'cdr.mi65_copy',
  'Ctrl+V': 'cdr.mi65_paste', 'Ctrl+D': 'cdr.mi65_duplicate', 'Ctrl+A': 'cdr.mi65_selectall',
  'Ctrl+G': 'cdr.mi65_group', 'Ctrl+U': 'cdr.mi65_ungroup', 'Ctrl+J': 'cdr.mi65_options',
  'Ctrl+T': 'cdr.mi65_texttool', 'Ctrl+F6': 'cdr.mi65_colorstyle', 'Ctrl+F11': 'cdr.mi65_insertsymbol',
  'Ctrl+Shift+A': 'cdr.mi65_align', 'Ctrl+Shift+D': 'cdr.mi65_steprepeat', 'Ctrl+Shift+Q': 'cdr.mi65_outlinetoobj',
  'Alt+F7': 'cdr.mi65_transform', 'PgUp': 'cdr.mi65_prevpage', 'PgDn': 'cdr.mi65_nextpage',
};

/** Nested submenu definitions; every leaf calls a real ctx action or observable flash. */
const SUBMENUS = {
  recent: () => [
    { key: 'cdr.v65_recent_empty', run: (c) => c.flash(c.t('cdr.v65_recent_empty')) },
  ],
  zoom: () => [
    { key: 'cdr.mi65_zoomin', shortcut: '+', run: (c) => c.setZoom(c.zoom * 1.25) },
    { key: 'cdr.mi65_zoomout', shortcut: '−', run: (c) => c.setZoom(c.zoom / 1.25) },
    { key: 'cdr.mi65_zoomfit', run: (c) => c.fitView() },
    { key: 'cdr.mi65_zoomwidth', run: (c) => c.v65ZoomWidth() },
    { key: 'cdr.mi65_zoomall', run: (c) => c.v65ZoomAll() },
    { key: 'cdr.zoom_100', run: (c) => c.setZoom(1) },
  ],
  transform: () => [
    { key: 'cdr.mi65_tr_position', shortcut: 'Alt+F7', run: (c) => c.switchDocker('transform') },
    { key: 'cdr.mi65_tr_rotate', run: (c) => c.switchDocker('transform') },
    { key: 'cdr.mi65_tr_scale', run: (c) => c.switchDocker('transform') },
    { key: 'cdr.mi65_tr_skew', run: (c) => c.switchDocker('transform') },
  ],
  order: () => [
    { key: 'cdr.mi65_z_top', run: (c) => c.zOrder('top') },
    { key: 'cdr.mi65_z_up', run: (c) => c.zOrder('up') },
    { key: 'cdr.mi65_z_down', run: (c) => c.zOrder('down') },
    { key: 'cdr.mi65_z_bottom', run: (c) => c.zOrder('bottom') },
  ],
  boolean: () => [
    { key: 'cdr.mi_boolean_union', run: (c) => c.doBoolean('union') },
    { key: 'cdr.mi_boolean_intersect', run: (c) => c.doBoolean('intersect') },
    { key: 'cdr.mi_boolean_subtract', run: (c) => c.doBoolean('subtract') },
    { key: 'cdr.mi_boolean_trim', run: (c) => c.doBoolean('trim') },
  ],
  colormode: () => [
    { key: 'cdr.v65_cm_cmyk', run: hint('cdr.v65_cm_cmyk') },
    { key: 'cdr.v65_cm_rgb', run: hint('cdr.v65_cm_rgb') },
    { key: 'cdr.v65_cm_gray', run: hint('cdr.v65_cm_gray') },
  ],
  bitmapfx: () => [
    { key: 'cdr.v65_fx_blur', run: (c) => c.v65Effect('blur') },
    { key: 'cdr.v65_fx_brightness', run: (c) => c.v65Effect('brightness') },
    { key: 'cdr.v65_fx_contrast', run: (c) => c.v65Effect('contrast') },
  ],
  appearance: () => [
    { key: 'cdr.v65_appearance_gray', checked: (c) => c.v65Session.appearance === 'gray',
      run: (c) => c.setAppearance('gray') },
    { key: 'cdr.v65_appearance_white', checked: (c) => c.v65Session.appearance === 'white',
      run: (c) => c.setAppearance('white') },
  ],
  dockers: () => [
    { key: 'cdr.mi65_objprops', run: (c) => c.switchDocker('object') },
    { key: 'cdr.mi65_objectmgr', run: (c) => c.switchDocker('objectmgr') },
    { key: 'cdr.mi65_transform', shortcut: 'Alt+F7', run: (c) => c.switchDocker('transform') },
    { key: 'cdr.mi65_textprops', run: (c) => c.switchDocker('textprops') },
    { key: 'cdr.mi65_effectsdocker', run: (c) => c.switchDocker('effects') },
    { key: 'cdr.mi65_align', shortcut: 'Ctrl+Shift+A', run: (c) => c.switchDocker('align') },
    { key: 'cdr.mi65_colorstyle', shortcut: 'Ctrl+F6', run: (c) => c.switchDocker('style') },
    { key: 'cdr.mi65_symbols', run: (c) => c.switchDocker('properties') },
    { key: 'cdr.mi65_history', run: (c) => c.switchDocker('history') },
    { key: 'cdr.mi65_layers', run: (c) => c.switchDocker('layers') },
  ],
};

function renderMnemonic(label, mn) {
  if (!mn) return document.createTextNode(label);
  const pos = label.toLowerCase().indexOf(mn.toLowerCase());
  const wrap = document.createElement('span');
  if (pos < 0) {
    const u = document.createElement('u');
    u.textContent = mn;
    wrap.appendChild(u);
    wrap.appendChild(document.createTextNode(' ' + label));
    return wrap;
  }
  wrap.appendChild(document.createTextNode(label.slice(0, pos)));
  const u = document.createElement('u');
  u.textContent = label.slice(pos, pos + mn.length);
  wrap.appendChild(u);
  wrap.appendChild(document.createTextNode(label.slice(pos + mn.length)));
  return wrap;
}

function makeItem(ctx, spec, closeMenu, nested = false) {
  const t = ctx.t;
  const label = t(spec.key);
  const btn = ctx.h('button', {
    class: nested ? 'v41-mi cdr-mi-subitem' : 'v41-mi',
    type: 'button',
    onclick: (e) => {
      e.stopPropagation();
      if (!spec.run) return;
      closeMenu();
      spec.run(ctx);
    },
  });
  const left = ctx.h('span', { class: 'cdr-mi-label' });
  if (spec.checked && spec.checked(ctx)) {
    left.appendChild(ctx.h('span', { class: 'cdr-mi-check' }, '✓'));
  }
  left.appendChild(renderMnemonic(label, spec.mnemonic));
  btn.appendChild(left);
  if (spec.sub && spec.sub !== 'callout' && spec.sub !== 'powerclip') {
    btn.appendChild(ctx.h('span', { class: 'cdr-mi-sub' }, '▸'));
  } else if (spec.sub === 'callout' || spec.sub === 'powerclip') {
    btn.appendChild(ctx.h('span', { class: 'cdr-mi-sub' }, '▸'));
  }
  if (spec.shortcut) btn.appendChild(ctx.h('span', { class: 'v41-mi__key cdr-mi-shortcut' }, spec.shortcut));
  return btn;
}

/** Render one popover from MENU_SPECS_V65; preserves callout/powerclip submenus and #cdr-file-actions. */
export function renderPopover(ctx, menuKey, pop, closeMenu, extra = {}) {
  const list = MENU_SPECS_V65[menuKey] || [];
  const fileHolder = extra.fileActions || ctx.qs('#cdr-file-actions');
  for (const it of list) {
    if (it.sep || it.fileActions) {
      pop.appendChild(ctx.h('div', { class: 'v41-mi--sep cdr-mi-sep' }));
      if (it.fileActions && fileHolder) {
        fileHolder.hidden = false;
        pop.appendChild(fileHolder);
      }
      continue;
    }
    if (it.sub === 'callout') {
      const sub = ctx.h('div', { class: 'v63-menu-sub' },
        ctx.h('div', { class: 'v63-menu-sub-title' }, ctx.h('span', { class: 'cdr-mi-sub' }, '▸'), ctx.t(it.key)));
      for (const spec of extra.callouts || []) {
        sub.appendChild(ctx.h('button', {
          class: 'cdr-callout-btn', type: 'button', dataset: { callout: spec.kind },
          title: ctx.t(spec.labelKey),
          onclick: (e) => { e.stopPropagation(); closeMenu(); spec.run(ctx); },
        }, ctx.t(spec.labelKey)));
      }
      pop.appendChild(sub);
      continue;
    }
    if (it.sub === 'powerclip') {
      const sub = ctx.h('div', { class: 'v63-menu-sub' },
        ctx.h('div', { class: 'v63-menu-sub-title' }, ctx.h('span', { class: 'cdr-mi-sub' }, '▸'), ctx.t(it.key)));
      for (const spec of extra.powerclip || []) {
        sub.appendChild(ctx.h('button', {
          class: `v64-pc-btn${spec.enabled ? '' : ' is-dim'}`, type: 'button',
          onclick: (e) => { e.stopPropagation(); closeMenu(); spec.run(ctx); },
        }, ctx.t(spec.labelKey)));
      }
      pop.appendChild(sub);
      continue;
    }
    if (it.sub) {
      const sub = ctx.h('div', { class: 'v63-menu-sub' },
        ctx.h('div', { class: 'v63-menu-sub-title' }, ctx.h('span', { class: 'cdr-mi-sub' }, '▸'), ctx.t(it.key)));
      for (const leaf of (SUBMENUS[it.sub] ? SUBMENUS[it.sub](ctx) : [])) {
        sub.appendChild(makeItem(ctx, leaf, closeMenu, true));
      }
      pop.appendChild(sub);
      continue;
    }
    pop.appendChild(makeItem(ctx, it, closeMenu));
  }
  if (menuKey === 'file' && fileHolder && !fileHolder.parentNode) {
    fileHolder.hidden = false;
    pop.appendChild(fileHolder);
  } else if (menuKey === 'file' && fileHolder && fileHolder.parentNode !== pop) {
    fileHolder.hidden = false;
    pop.appendChild(fileHolder);
  }
}

/** Alt+<mnemonic> menu opener; returns true when handled. */
export function handleMnemonic(e, ctx) {
  if (!e.altKey || e.ctrlKey || e.metaKey) return false;
  const k = e.key.toLowerCase();
  const menus = Array.from(document.querySelectorAll('#draw-menubar [data-menu]'));
  const hit = menus.find((m) => {
    const key = m.dataset.menu;
    const first = (MENU_SPECS_V65[key] || []).find((it) => !it.sep && it.mnemonic);
    return first && first.mnemonic.toLowerCase() === k;
  });
  if (!hit) return false;
  const btn = hit.querySelector('.v41-menu-btn');
  if (btn) btn.click();
  return true;
}

export function mount(ctx) {
  // Menu rendering is driven by draw.js::buildMenu() consuming MENU_SPECS_V65.
  window.addEventListener('keydown', (e) => { if (handleMnemonic(e, ctx)) e.preventDefault(); });
}
