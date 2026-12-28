// V6.1 D2: independent Transform docker page (#v61-transform).
// Reuses the V6.0 #v53-xform-* controls (migrated into this page, IDs preserved)
// and the existing cdr/xform.js percentage transform logic. No document state here.

const NEED_SEL = [
  '#v53-xf-x', '#v53-xf-y', '#v53-xf-w', '#v53-xf-h',
  '#v53-xf-rotate', '#v53-xf-skewx', '#v53-xf-skewy',
  '#v53-xform-wpct', '#v53-xform-hpct', '#v53-xform-center',
  '#v53-xform-apply', '#v53-xform-apply-copy', '#v53-repeat-go',
  '#v53-mirror-h', '#v53-mirror-v',
];

/** Read-only snapshot of the transform docker field values (debug hook). */
export function fields(ctx = null) {
  const q = (ctx && ctx.qs) || ((s) => document.querySelector(s));
  const val = (sel, def) => { const el = q(sel); return el ? el.value : def; };
  return {
    page: 'v61-transform',
    x: Number(val('#v53-xf-x', 0)) || 0,
    y: Number(val('#v53-xf-y', 0)) || 0,
    w: Number(val('#v53-xf-w', 0)) || 0,
    h: Number(val('#v53-xf-h', 0)) || 0,
    rotate: Number(val('#v53-xf-rotate', 0)) || 0,
    skewX: Number(val('#v53-xf-skewx', 0)) || 0,
    skewY: Number(val('#v53-xf-skewy', 0)) || 0,
    wpct: Number(val('#v53-xform-wpct', 100)) || 100,
    hpct: Number(val('#v53-xform-hpct', 100)) || 100,
    center: val('#v53-xform-center', 'center'),
    keep: !!(q('#v60-xform-keep') && q('#v60-xform-keep').checked),
    copies: Number(val('#v53-repeat-count', 2)) || 2,
  };
}

/** Context-dependent enable/disable: no editable selection ⇒ transform controls disabled. */
export function sync(ctx) {
  if (!ctx) return;
  const hasSel = typeof ctx.editableSelection === 'function' && ctx.editableSelection().length > 0;
  for (const sel of NEED_SEL) {
    const el = ctx.qs(sel);
    if (el) el.disabled = !hasSel;
  }
  const page = ctx.qs('#v61-transform');
  if (page) page.dataset.hasSelection = hasSel ? 'true' : 'false';
}

export function mount(ctx) {
  if (!ctx) return;
  const page = ctx.qs('#v61-transform');
  if (page) page.dataset.ready = 'true';
  // Explicit Enter handling for position/size/rotate/skew fields (change events are
  // already bound by draw.js; ensure Enter commits immediately on the independent page).
  const fieldsBySel = [
    ['#v53-xf-x', 'x'], ['#v53-xf-y', 'y'], ['#v53-xf-w', 'w'], ['#v53-xf-h', 'h'],
    ['#v53-xf-rotate', 'rotate'], ['#v53-xf-skewx', 'skewX'], ['#v53-xf-skewy', 'skewY'],
  ];
  for (const [sel, key] of fieldsBySel) {
    const el = ctx.qs(sel);
    if (!el) continue;
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (key === 'rotate' || key === 'skewX' || key === 'skewY') ctx.applyTransformField(key, el.value);
      else ctx.applyPropertyField(key, el.value);
    });
  }
  sync(ctx);
}
