// V6.5 B7b: additive CorelDRAW shortcut table, space temporary Select tool,
// and browser-reserved key guard. Existing draw.js keydown handler stays intact.

/** Read-only shortcut -> official label key map (used by Options / Help and __draw.v65Shortcuts). */
export const V65_SHORTCUTS = {
  'ctrl+n': 'cdr.mi65_new',
  'ctrl+shift+s': 'cdr.mi65_saveas',
  'ctrl+i': 'cdr.mi65_import',
  'ctrl+e': 'cdr.mi65_export',
  'ctrl+p': 'cdr.mi65_print',
  'ctrl+q': 'cdr.mi65_tocurve',
  'ctrl+shift+q': 'cdr.mi65_outlinetoobj',
  'ctrl+j': 'cdr.mi65_options',
  'ctrl+f6': 'cdr.mi65_colorstyle',
  'ctrl+shift+a': 'cdr.mi65_align',
  'ctrl+shift+d': 'cdr.mi65_steprepeat',
  'ctrl+f11': 'cdr.mi65_insertsymbol',
  'alt+f7': 'cdr.mi65_transform',
  'ctrl+u': 'cdr.mi65_ungroup',
  'ctrl+t': 'cdr.mi65_texttool',
  '+': 'cdr.mi65_zoomin',
  '-': 'cdr.mi65_zoomout',
  pageup: 'cdr.mi65_prevpage',
  pagedown: 'cdr.mi65_nextpage',
  f5: 'cdr.mi65_zoomfit',
  f9: 'cdr.mi65_fullscreen',
  f1: 'cdr.mi65_helptopics',
  space: 'cdr.v65_space_select',
};

const RESERVED = new Set(['ctrl+w', 'ctrl+t', 'ctrl+r']);

function normalize(e) {
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  const k = e.key.toLowerCase();
  if (['control', 'shift', 'alt', 'meta'].includes(k)) return '';
  parts.push(k === ' ' ? 'space' : k);
  return parts.join('+');
}

function actions(ctx) {
  return {
    'ctrl+n': () => ctx.v65OpenNewDoc(),
    'ctrl+shift+s': () => { ctx.saveProject(); ctx.flash(ctx.t('cdr.v65_saveas_hint')); },
    'ctrl+i': () => ctx.insertImage(),
    'ctrl+e': () => ctx.exportImage('png'),
    'ctrl+p': () => ctx.openPrintPreview(true),
    'ctrl+q': () => ctx.v65ToCurve(),
    'ctrl+shift+q': () => ctx.v65OutlineToObject(),
    'ctrl+j': () => ctx.v65OpenOptions(),
    'ctrl+f6': () => { ctx.switchDocker('style'); ctx.flash(ctx.t('cdr.v65_color_style_hint')); },
    'ctrl+shift+a': () => ctx.switchDocker('align'),
    'ctrl+shift+d': () => {
      const go = ctx.qs('#v53-repeat-go');
      if (go) go.click(); else ctx.stepRepeat(2, 24, 24);
    },
    'ctrl+f11': () => ctx.v65InsertSymbol(),
    'alt+f7': () => ctx.switchDocker('transform'),
    'ctrl+u': () => ctx.ungroupSelection(),
    'ctrl+t': () => ctx.setTool('text'),
    '+': () => ctx.setZoom(ctx.zoom * 1.25),
    '=': () => ctx.setZoom(ctx.zoom * 1.25),
    '-': () => ctx.setZoom(ctx.zoom / 1.25),
    '_': () => ctx.setZoom(ctx.zoom / 1.25),
    pageup: () => ctx.switchPage(ctx.activePageIndex - 1),
    pagedown: () => ctx.switchPage(ctx.activePageIndex + 1),
    f5: () => ctx.fitView(),
    f9: () => ctx.flash(ctx.t('cdr.v65_fullscreen_hint')),
    f1: () => ctx.flash(ctx.t('cdr.v65_help_hint')),
  };
}

function isEditing(e, ctx) {
  const tag = (e.target && e.target.tagName) || '';
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || !!ctx.editingTextRef || !!ctx.editingTableCell;
}

/** Returns true when one of the additive shortcuts consumed the event. */
export function handle(e, ctx) {
  if (isEditing(e, ctx)) return false;
  const combo = normalize(e);
  if (!combo || RESERVED.has(combo)) return false;
  const map = actions(ctx);
  const fn = map[combo];
  if (!fn) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  fn();
  return true;
}

export function mount(ctx) {
  window.addEventListener('keydown', (e) => {
    if (isEditing(e, ctx) || e.repeat) return;
    if (e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (ctx.v65Session.spaceHeldTool === null) {
        ctx.v65Session.spaceHeldTool = ctx.tool;
        ctx.setTool('select');
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }
    handle(e, ctx);
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' && ctx.v65Session.spaceHeldTool !== null) {
      const prev = ctx.v65Session.spaceHeldTool;
      ctx.v65Session.spaceHeldTool = null;
      if (prev) ctx.setTool(prev);
    }
  }, true);
}
