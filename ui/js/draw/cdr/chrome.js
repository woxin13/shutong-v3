// V6.0 B-line: CorelDRAW 2024 dark chrome — 12 menus, 16 toolbox slots with flyouts,
// 4 property-bar states, docker alias navigation and compact popover helper.
// Pure mounting/rendering layer: all document state is injected via ctx from draw.js.

export const MENU_KEYS = [
  'file', 'edit', 'view', 'layout', 'object', 'effects',
  'bitmap', 'text', 'table', 'tools', 'window', 'help',
];

export const TOOL_SLOTS = [
  { primary: 'select', fly: [], labelKey: 'draw.tool_select' },
  { primary: 'node', fly: [], labelKey: 'draw.tool_node' },
  { primary: 'crop', fly: [], labelKey: 'cdr.tool_crop' },
  { primary: 'zoom', fly: ['zoom', 'pan'], labelKey: 'cdr.tool_zoom' },
  { primary: 'freehand', fly: ['freehand', 'polyline'], labelKey: 'cdr.tool_freehand' },
  { primary: 'line', fly: ['line', 'arrow', 'darrow'], labelKey: 'draw.tool_line' },
  { primary: 'pen', fly: [], labelKey: 'draw.tool_pen' },
  { primary: 'rect', fly: ['rect', 'roundrect'], labelKey: 'draw.tool_rect' },
  { primary: 'ellipse', fly: [], labelKey: 'draw.tool_ellipse' },
  { primary: 'polygon', fly: ['polygon', 'star', 'diamond', 'triangle'], labelKey: 'draw.tool_polygon' },
  { primary: 'text', fly: [], labelKey: 'draw.tool_text' },
  { primary: 'table', fly: [], labelKey: 'cdr.tool_table' },
  { primary: 'transparency', fly: [], labelKey: 'cdr.tool_transparency' },
  { primary: 'fill', fly: [], labelKey: 'cdr.tool_fill' },
  { primary: 'eyedropper', fly: [], labelKey: 'draw.tool_eyedropper' },
  { primary: 'painter', fly: [], labelKey: 'draw.tool_painter' },
];

export const DOCKER_ALIASES = {
  transform: { page: 'v61-transform' },
  textprops: { page: 'properties', anchor: '#grp-font' },
};

export const TOOL_KEYS_CDR = {
  crop: 'cdr.tool_crop', zoom: 'cdr.tool_zoom', pan: 'cdr.tool_pan',
  freehand: 'cdr.tool_freehand', polyline: 'cdr.tool_polyline',
  transparency: 'cdr.tool_transparency', fill: 'cdr.tool_fill',
};

export const TOOL_GLYPHS_CDR = {
  crop: '⛶', zoom: '⌕', pan: '✋', freehand: '✎', polyline: '⌇',
  transparency: '◐', fill: '▧', table: '▦',
};

/** All 12 menu item specs; every item (including table) is a real action in V6.1. */
export function menuSpecs(ctx) {
  const t = ctx.t;
  return {
    file: [
      { key: 'draw.menu_open', run: () => ctx.openProject() },
      { key: 'draw.menu_save', run: () => ctx.saveProject() },
      { sep: true },
      { key: 'cdr.mi_pagesetup', run: () => ctx.openPageSetup() },
      { key: 'cdr.mi_pagebg', run: () => ctx.openPageSetup(true) },
      { sep: true },
      { key: 'draw.export_png', run: () => ctx.exportImage('png') },
      { key: 'draw.export_svg', run: () => ctx.exportImage('svg') },
      { key: 'draw.export_jpg', run: () => ctx.exportImage('jpg') },
      { key: 'draw.export_pdf', run: () => ctx.exportImage('pdf') },
      { sep: true },
      { key: 'cdr.print_preview_title', run: () => ctx.openPrintPreview(true) },
      { sep: true, fileActions: true },
    ],
    edit: [
      { key: 'draw.menu_undo', run: () => ctx.doUndo() },
      { key: 'draw.menu_redo', run: () => ctx.doRedo() },
      { sep: true },
      { key: 'draw.menu_copy', run: () => ctx.copySelection(false) },
      { key: 'draw.menu_cut', run: () => ctx.copySelection(true) },
      { key: 'draw.menu_paste', run: () => ctx.pasteClip() },
      { key: 'draw.menu_duplicate', run: () => ctx.duplicateSelection() },
      { sep: true },
      { key: 'draw.menu_delete', run: () => ctx.deleteSelection() },
      { key: 'draw.menu_select_all', run: () => { ctx.selection = ctx.visibleShapes().filter(ctx.isEditable); } },
      { key: 'draw.menu_clear', run: () => ctx.clearAll() },
    ],
    view: [
      { key: 'draw.menu_rulers', checked: () => ctx.showRulers, run: () => ctx.setShowRulers(!ctx.showRulers) },
      { key: 'draw.menu_guides', checked: () => ctx.showGuides, run: () => ctx.toggleShowGuides(!ctx.showGuides) },
      { key: 'cdr.mi_guides_panel', run: () => ctx.openGuidesPanel() },
      { key: 'draw.menu_clear_guides', run: () => ctx.clearUserGuides() },
      { sep: true },
      { key: 'draw.grid', checked: () => ctx.gridOn, run: () => ctx.toggleGrid() },
      { key: 'draw.snap', checked: () => ctx.snapEnabled, run: () => ctx.toggleSnap() },
      { key: 'cdr.mi_snap_settings', run: () => ctx.openSnapSettings() },
      { sep: true },
      { key: 'draw.menu_zoom_in', run: () => ctx.setZoom(ctx.zoom * 1.25) },
      { key: 'draw.menu_zoom_out', run: () => ctx.setZoom(ctx.zoom / 1.25) },
      { key: 'draw.menu_zoom_fit', run: () => ctx.fitView() },
    ],
    layout: [
      { key: 'cdr.mi_pagesetup', run: () => ctx.openPageSetup() },
      { key: 'cdr.mi_newpage', run: () => ctx.addPage() },
      { key: 'cdr.mi_duppage', run: () => ctx.duplicatePage() },
      { key: 'cdr.mi_delpage', run: () => ctx.removePage() },
      { sep: true },
      { key: 'cdr.mi_pagebg', run: () => ctx.openPageSetup(true) },
      { key: 'cdr.mi_pagenum', run: () => ctx.flash(t('cdr.flash_pagenum')) },
    ],
    object: [
      { key: 'draw.menu_group', run: () => ctx.groupSelection() },
      { key: 'draw.menu_ungroup', run: () => ctx.ungroupSelection() },
      { sep: true },
      { key: 'draw.menu_z_top', run: () => ctx.zOrder('top') },
      { key: 'draw.menu_z_bottom', run: () => ctx.zOrder('bottom') },
      { key: 'cdr.mi_outline_pen', run: () => ctx.openOutlinePen() },
      { key: 'cdr.mi_copy_props', run: () => ctx.openCopyProps() },
      { sep: true },
      { key: 'cdr.mi_boolean_union', run: () => ctx.doBoolean('union') },
      { key: 'cdr.mi_boolean_intersect', run: () => ctx.doBoolean('intersect') },
      { key: 'cdr.mi_boolean_subtract', run: () => ctx.doBoolean('subtract') },
      { key: 'cdr.mi_boolean_trim', run: () => ctx.doBoolean('trim') },
      { sep: true },
      { key: 'cdr.mi_mirror_h', run: () => ctx.mirrorSelection('h') },
      { key: 'cdr.mi_mirror_v', run: () => ctx.mirrorSelection('v') },
      { key: 'cdr.mi_align', run: () => ctx.switchDocker('align') },
      { sep: true },
      { key: 'cdr.mi_callout_sub', sub: 'callout' },
      { key: 'cdr.mi_powerclip_sub', sub: 'powerclip' },
      { key: 'cdr.mi_fill_dialog', run: () => ctx.openFillDialog() },
      { sep: true },
      { key: 'cdr.mi_transform', run: () => ctx.switchDocker('transform') },
    ],
    effects: [
      { key: 'cdr.mi_effects_docker', run: () => ctx.switchDocker('effects') },
      { key: 'cdr.mi_filter_chain', run: () => ctx.switchDocker('effects') },
      { key: 'cdr.mi_shadow_trans', run: () => ctx.switchDocker('effects') },
      { sep: true },
      { key: 'cdr.mi_outline_pen', run: () => ctx.openOutlinePen() },
      { key: 'cdr.mi_transparency', run: () => ctx.setTool('transparency') },
      { key: 'cdr.mi_interactive_fill', run: () => ctx.setTool('fill') },
    ],
    bitmap: [
      { key: 'draw.menu_insert_image', run: () => ctx.insertImage() },
      { key: 'draw.menu_eyedropper', run: () => ctx.setTool('eyedropper') },
      { key: 'cdr.mi_crop', run: () => ctx.setTool('crop') },
    ],
    text: [
      { key: 'draw.tool_text', run: () => ctx.setTool('text') },
      { key: 'draw.font', run: () => ctx.switchDocker('textprops') },
      { sep: true },
      { key: 'cdr.mi_textpath', run: () => ctx.switchDocker('object') },
      { key: 'cdr.mi_textpath_insert', run: () => ctx.insertTextOnPath() },
    ],
    table: [
      { key: 'cdr.mi_table_insert', run: () => ctx.openInsertTable() },
      { sep: true },
      { key: 'cdr.mi_table_text', run: () => ctx.tableOps.editSelectedCell() },
      { key: 'cdr.mi_table_merge', run: () => ctx.tableOps.mergeCells() },
      { key: 'cdr.mi_table_split', run: () => ctx.tableOps.splitCell() },
      { sep: true },
      { key: 'cdr.mi_table_row_insert', run: () => ctx.tableOps.insertRow() },
      { key: 'cdr.mi_table_row_delete', run: () => ctx.tableOps.deleteRow() },
      { key: 'cdr.mi_table_col_insert', run: () => ctx.tableOps.insertCol() },
      { key: 'cdr.mi_table_col_delete', run: () => ctx.tableOps.deleteCol() },
      { sep: true },
      { key: 'cdr.mi_table_fill', run: () => ctx.tableOps.setCellStyle(null, null, {
        fill: ctx.styleRef.fill && ctx.styleRef.fill !== 'none' ? ctx.styleRef.fill : '#bfdbfe',
      }) },
      { key: 'cdr.mi_table_border', run: () => ctx.tableOps.setCellStyle(null, null, {
        borderColor: ctx.styleRef.stroke && ctx.styleRef.stroke !== 'none' ? ctx.styleRef.stroke : '#334155',
      }) },
      { key: 'cdr.mi_table_props', run: () => ctx.tableOps.tableProps() },
    ],
    tools: [
      { key: 'draw.menu_eyedropper', run: () => ctx.setTool('eyedropper') },
      { key: 'draw.menu_painter', run: () => ctx.setTool('painter') },
      { key: 'cdr.mi_crop', run: () => ctx.setTool('crop') },
      { key: 'cdr.mi_zoom', run: () => ctx.setTool('zoom') },
      { key: 'cdr.mi_pan', run: () => ctx.setTool('pan') },
      { sep: true },
      { key: 'cdr.mi_freehand', run: () => ctx.setTool('freehand') },
      { key: 'cdr.mi_polyline', run: () => ctx.setTool('polyline') },
      { key: 'cdr.mi_transparency', run: () => ctx.setTool('transparency') },
      { key: 'cdr.mi_interactive_fill', run: () => ctx.setTool('fill') },
      { sep: true },
      { key: 'cdr.mi_snap_settings', run: () => ctx.openSnapSettings() },
      { key: 'cdr.mi_pagesetup', run: () => ctx.openPageSetup() },
    ],
    window: [
      { key: 'cdr.mi_objectmgr', run: () => ctx.switchDocker('objectmgr') },
      { key: 'cdr.mi_align', run: () => ctx.switchDocker('align') },
      { key: 'draw.layers', run: () => ctx.switchDocker('layers') },
      { key: 'cdr.mi_history', run: () => ctx.switchDocker('history') },
      { sep: true },
      { key: 'draw.docker_collapse', run: () => ctx.toggleDockerCollapse() },
      { key: 'cdr.mi_pagesetup', run: () => ctx.openPageSetup() },
    ],
    help: [
      { key: 'draw.shortcuts_menu', run: () => ctx.openShortcutModal({ groups: ctx.drawShortcutGroups() }) },
      { key: 'draw.menu_about', run: () => ctx.flash(ctx.t('draw.menu_about') + ' · ' + ctx.t('draw.subtitle')) },
    ],
  };
}

/** Build 16 toolbox slots; primary + 7 flyout tools = 24 .tool-btn[data-tool]. */
export function buildToolbox(ctx) {
  const host = ctx.qs('#tool-group');
  if (!host) return;
  ctx.clear(host);
  for (const [i, slot] of TOOL_SLOTS.entries()) {
    const wrap = ctx.h('div', { class: 'cdr-slot', dataset: { slot: String(i) } });
    let fly = null;
    let holdTimer = null;
    const showFly = () => { if (fly && fly.querySelector('.tool-btn')) fly.hidden = false; };
    const cancelHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
    const primaryBtn = ctx.h('button', {
      class: `v41-tool-btn tool-btn ${ctx.tool === slot.primary ? 'is-on' : ''}`,
      type: 'button', dataset: { tool: slot.primary }, title: ctx.t(slot.labelKey),
      html: ctx.glyph(slot.primary),
      onclick: () => { cancelHold(); if (fly) fly.hidden = true; ctx.setTool(slot.primary); },
    });
    primaryBtn.addEventListener('pointerdown', () => {
      if (slot.fly && slot.fly.length > 1) holdTimer = setTimeout(showFly, 250);
    });
    primaryBtn.addEventListener('pointerup', cancelHold);
    primaryBtn.addEventListener('pointerleave', cancelHold);
    wrap.appendChild(primaryBtn);
    const extras = (slot.fly || []).filter((name) => name !== slot.primary);
    if (extras.length) {
      fly = ctx.h('div', { class: 'cdr-flyout', hidden: true });
      for (const name of extras) {
        fly.appendChild(ctx.h('button', {
          class: `v41-tool-btn tool-btn ${ctx.tool === name ? 'is-on' : ''}`,
          type: 'button', dataset: { tool: name }, title: ctx.t(ctx.toolKeys[name]),
          html: ctx.glyph(name),
          onclick: () => { fly.hidden = true; ctx.setTool(name); },
        }));
      }
      wrap.appendChild(ctx.h('button', {
        class: 'cdr-fly-toggle', type: 'button', title: ctx.t('cdr.tool_flyout'),
        onclick: (e) => { e.stopPropagation(); fly.hidden = !fly.hidden; },
      }, '▾'));
      wrap.appendChild(fly);
    }
    host.appendChild(wrap);
  }
}

export function syncToolbox(ctx) {
  document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => {
    b.classList.toggle('is-on', b.dataset.tool === ctx.tool);
  });
}

/** Show/hide the 4 .cdr-props states according to current tool and selection. */
export function syncPropertyBarState(ctx) {
  const sel = ctx.selection || [];
  const one = sel.length === 1 ? sel[0] : null;
  let state = 'pick';
  if (ctx.tool === 'text' || (one && one.type === 'text')) state = 'text';
  else if (sel.length === 1) state = 'single';
  else if (sel.length > 1) state = 'multi';
  document.querySelectorAll('.cdr-props').forEach((p) => { p.hidden = p.dataset.state !== state; });
  const size = ctx.qs('#cdr-prop-pagesize');
  if (size) {
    const fmt = ctx.fmtUnit || ((v) => String(Math.round(v)));
    size.textContent = `${fmt(ctx.dimensions.W)} × ${fmt(ctx.dimensions.H)} ${ctx.dimensions.unit}`;
  }
  const zsel = ctx.qs('#cdr-prop-zoom');
  if (zsel && document.activeElement !== zsel) zsel.value = String(Math.round(ctx.zoom * 100) / 100);
  const multi = ctx.qs('#cdr-multi-count');
  if (multi) multi.textContent = String(sel.length);
  const op = ctx.qs('#cdr-prop-opacity');
  if (op && document.activeElement !== op) {
    const src = one || ctx.styleRef;
    op.value = String(Math.round((src.opacity === undefined ? 1 : Number(src.opacity)) * 100));
  }
  // Mirror the docker typography controls in the text state.
  const setVal = (sel2, val) => { const el = ctx.qs(sel2); if (el && document.activeElement !== el) el.value = String(val); };
  const ty = one && one.type === 'text' ? ctx.textTypography(one) : null;
  setVal('#cdr-tp-font', (ty && ty.font) || ctx.styleRef.font);
  setVal('#cdr-tp-size', (ty && ty.size) || ctx.styleRef.fontSize);
  setVal('#cdr-tp-align', (ty && ty.textAlign) || ctx.styleRef.textAlign);
  setVal('#cdr-tp-letter-spacing', (ty && ty.letterSpacing) || 0);
  setVal('#cdr-tp-line-height', (ty && ty.lineHeight) || 1.3);
  const bold = ctx.qs('#cdr-tp-bold'), italic = ctx.qs('#cdr-tp-italic');
  if (bold) bold.classList.toggle('is-on', !!(ty ? ty.bold : ctx.styleRef.bold));
  if (italic) italic.classList.toggle('is-on', !!(ty ? ty.italic : ctx.styleRef.italic));
  if (ctx.v65SyncPropGroups) ctx.v65SyncPropGroups(ctx);
}

/** Generic anchored popover for zoom levels, copy-properties fields, etc. */
export function showPopover(anchor, build) {
  const pop = document.querySelector('#cdr-popover');
  if (!pop) return null;
  document.querySelectorAll('.cdr-popover').forEach((p) => { if (p !== pop) p.hidden = true; });
  if (pop.dataset.openFor === (anchor && anchor.id) && !pop.hidden) {
    pop.hidden = true;
    pop.dataset.openFor = '';
    return null;
  }
  pop.textContent = '';
  build(pop);
  pop.hidden = false;
  pop.dataset.openFor = (anchor && anchor.id) || '';
  if (anchor && anchor.getBoundingClientRect) {
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth || 160;
    pop.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, r.left)) + 'px';
    pop.style.top = Math.max(4, Math.min(window.innerHeight - (pop.offsetHeight || 160) - 4, r.bottom + 2)) + 'px';
  }
  return pop;
}
export function hidePopover() {
  const pop = document.querySelector('#cdr-popover');
  if (pop) { pop.hidden = true; pop.dataset.openFor = ''; }
}

/** Mount chrome interactions that are not tied to the main drawing state machine. */
export function mount(ctx) {
  const q = ctx.qs;
  buildToolbox(ctx);

  // Docker tab strip ‹ › scrolling + alias buttons
  const tabs = q('#docker-tabs');
  for (const [sel, dir] of [['[data-act="docker-prev"]', -1], ['[data-act="docker-next"]', 1]]) {
    const b = q(sel);
    if (b) b.addEventListener('click', () => { if (tabs) tabs.scrollLeft += dir * 96; });
  }
  document.querySelectorAll('[data-docker-alias]').forEach((b) => {
    b.addEventListener('click', () => ctx.switchDocker(b.dataset.dockerAlias));
  });

  // Property bar state-specific buttons
  const bind = (sel, fn) => { const el = q(sel); if (el) el.addEventListener('click', fn); };
  bind('#cdr-prop-outline', () => ctx.openOutlinePen());
  bind('#cdr-prop-fill', () => ctx.openFillDialog());
  bind('#cdr-prop-copyprops', () => ctx.openCopyProps());
  bind('#cdr-multi-copyprops', () => ctx.openCopyProps());
  bind('#cdr-prop-align', () => ctx.switchDocker('align'));
  bind('#cdr-prop-transform', () => ctx.switchDocker('transform'));
  bind('#cdr-multi-group', () => ctx.groupSelection());
  bind('#cdr-multi-ungroup', () => ctx.ungroupSelection());
  bind('#cdr-tool-nocolor', () => ctx.applyPaletteColor(null, 'fill'));
  const propZoom = q('#cdr-prop-zoom');
  if (propZoom) propZoom.addEventListener('change', () => {
    if (propZoom.value === 'fit') ctx.fitView();
    else ctx.setZoom(Number(propZoom.value) || 1);
  });
  const propOp = q('#cdr-prop-opacity');
  if (propOp) propOp.addEventListener('change', () => {
    const v = ctx.clamp(Number(propOp.value) || 0, 0, 100) / 100;
    ctx.styleRef.opacity = v;
    ctx.applyStyle((s) => { s.opacity = v; });
    ctx.endStyleEdit();
    ctx.redraw(); ctx.updatePanels();
  });
  const tpBold = q('#cdr-tp-bold'), tpItalic = q('#cdr-tp-italic');
  if (tpBold) tpBold.addEventListener('click', () => {
    ctx.styleRef.bold = !ctx.styleRef.bold;
    tpBold.classList.toggle('is-on', ctx.styleRef.bold);
    ctx.applyStyle((s) => { if (s.type === 'text') s.bold = ctx.styleRef.bold; });
    ctx.endStyleEdit();
  });
  if (tpItalic) tpItalic.addEventListener('click', () => {
    ctx.styleRef.italic = !ctx.styleRef.italic;
    tpItalic.classList.toggle('is-on', ctx.styleRef.italic);
    ctx.applyStyle((s) => { if (s.type === 'text') s.italic = ctx.styleRef.italic; });
    ctx.endStyleEdit();
  });
  const tpFont = q('#cdr-tp-font');
  if (tpFont) tpFont.addEventListener('change', () => {
    ctx.styleRef.font = tpFont.value;
    ctx.applyStyle((s) => { if (s.type === 'text') s.font = tpFont.value; });
    ctx.endStyleEdit();
  });
  const tpSize = q('#cdr-tp-size');
  if (tpSize) tpSize.addEventListener('change', () => {
    const v = ctx.clamp(Number(tpSize.value) || 26, 8, 160);
    ctx.styleRef.fontSize = v;
    ctx.applyStyle((s) => { if (s.type === 'text') s.size = v; });
    ctx.endStyleEdit();
  });
  const tpCtrl = [
    ['#cdr-tp-align', 'textAlign', (v) => ['left', 'center', 'right'].includes(v) ? v : 'left'],
    ['#cdr-tp-letter-spacing', 'letterSpacing', (v) => ctx.clamp(Number(v) || 0, -10, 80)],
    ['#cdr-tp-line-height', 'lineHeight', (v) => ctx.clamp(Number(v) || 1.3, 0.6, 4)],
  ];
  for (const [sel, key, norm] of tpCtrl) {
    const el = q(sel);
    if (!el) continue;
    el.addEventListener('change', () => {
      const v = norm(el.value);
      ctx.styleRef[key] = v;
      ctx.applyStyle((s) => { if (s.type === 'text') s[key] = v; });
      ctx.endStyleEdit();
    });
  }

  // Status bar zoom dropdown
  const stZoom = q('#st-zoom');
  if (stZoom) stZoom.addEventListener('click', (e) => {
    e.stopPropagation();
    const levels = [['fit', 'cdr.zoom_fit'], ['fitwidth', 'cdr.v65_zoom_fitwidth'],
      ['fitall', 'cdr.v65_zoom_fitall'], [1, 'cdr.zoom_100'], [2, 'cdr.zoom_200'],
      [1.5, 'cdr.zoom_150'], [0.75, 'cdr.zoom_75'], [0.5, 'cdr.zoom_50']];
    showPopover(stZoom, (pop) => {
      pop.appendChild(ctx.h('div', { class: 'cdr-pop-title' }, ctx.t('cdr.status_zoom')));
      for (const [v, key] of levels) {
        pop.appendChild(ctx.h('button', {
          class: `cdr-pop-row ${(typeof v !== 'number' || Math.abs(ctx.zoom - v) >= 0.01) ? '' : 'is-checked'}`,
          type: 'button', onclick: () => {
            hidePopover();
            if (v === 'fit') ctx.fitView();
            else if (v === 'fitwidth') ctx.v65ZoomWidth();
            else if (v === 'fitall') ctx.v65ZoomAll();
            else ctx.setZoom(v);
          },
        }, ctx.t(key)));
      }
    });
  });

  // Vertical palette scroll arrows
  for (const [sel, dir] of [['[data-act="pal-up"]', -1], ['[data-act="pal-down"]', 1]]) {
    const b = q(sel);
    if (b) b.addEventListener('click', () => {
      const sw = q('#v41-swatches');
      if (sw) sw.scrollTop += dir * 64;
    });
  }

  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && !e.target.closest('#cdr-popover')) hidePopover();
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePopover(); });
}
