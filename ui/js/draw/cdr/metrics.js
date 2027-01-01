// V6.0 D6: read-only object metrics for the status bar (#st-metrics) and __draw.metricsInfo().

function typeLabel(ctx, sh) {
  const key = 'cdr.type_' + (sh.type === 'textOnPath' ? 'text' : sh.type);
  const label = ctx.t(key);
  if (label && label !== key) return label;
  const legacy = ctx.typeKey ? ctx.t(ctx.typeKey(sh)) : '';
  return legacy && !legacy.startsWith('draw.') ? legacy : (sh.type || '对象');
}

function nodeCount(sh) {
  if (Array.isArray(sh.nodes)) return sh.nodes.length;
  if (Array.isArray(sh.points)) return sh.points.length;
  if (sh.type === 'polygon' || sh.type === 'star') return Number(sh.n) || 0;
  if (sh.type === 'ellipse') return 4;
  if (sh.type === 'rect' || sh.type === 'roundrect' || sh.type === 'diamond' || sh.type === 'triangle') return 4;
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') return 2;
  return 0;
}

/** Return the status-bar metrics string for the current selection / page. */
export function metricsInfo(ctx) {
  const t = ctx.t;
  const u = ctx.dimensions.unit;
  const fmt = ctx.fmtUnit;
  const items = ctx.selection || [];
  if (!items.length) {
    return t('cdr.metrics_page', { w: fmt(ctx.dimensions.W), h: fmt(ctx.dimensions.H), u });
  }
  if (items.length === 1) {
    const sh = items[0];
    const b = ctx.boxOf(sh);
    let out = t('cdr.metrics_one', {
      type: typeLabel(ctx, sh), w: fmt(b.w), h: fmt(b.h), u,
      rot: Math.round(Number(sh.rotate) || 0), nodes: nodeCount(sh),
    });
    if (sh.type === 'text' || sh.type === 'textOnPath') {
      out += t('cdr.metrics_text', { size: Math.round(Number(sh.size || sh.fontSize) || 26), chars: Array.from(String(sh.text || '')).length });
    }
    out += t('cdr.v65_metrics_pos', { x: fmt(b.x), y: fmt(b.y), u });
    return out;
  }
  const boxes = items.map(ctx.boxOf).filter(Boolean);
  const b = boxes.length ? ctx.unionBox(boxes) : { w: 0, h: 0 };
  return t('cdr.metrics_multi', { n: items.length, w: fmt(b.w), h: fmt(b.h), u });
}

export function mount(ctx) {
  const el = ctx.qs('#st-metrics');
  if (el) el.textContent = metricsInfo(ctx);
}
