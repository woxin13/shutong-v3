// V6.4 D2 (T07): CorelDRAW PowerClip container — initial version.
// CdrPowerClip.geometry() is the single source of clip contour for Canvas clip()
// and SVG <clipPath id="v64_pc_...">; all document state lives in draw.js.

export const CLIP_KINDS = ['rect', 'ellipse', 'polygon', 'path'];
const MAX_PATH_NODES = 200;

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function f(v) { return num(v).toFixed(2); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

/** Normalize a container's powerclip payload without mutating the shape. */
export function normalizePowerClip(sh) {
  const pc = sh && sh.powerclip && typeof sh.powerclip === 'object' ? sh.powerclip : {};
  const shape = CLIP_KINDS.includes(pc.shape) ? pc.shape : 'rect';
  const path = Array.isArray(pc.path)
    ? pc.path.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
      .slice(0, MAX_PATH_NODES).map((p) => [num(p[0]), num(p[1])])
    : null;
  const co = pc.contentOffset && typeof pc.contentOffset === 'object' ? pc.contentOffset : {};
  const cs = pc.contentScale && typeof pc.contentScale === 'object' ? pc.contentScale : {};
  return {
    shape,
    path: shape === 'path' ? path : null,
    children: Array.isArray(pc.children) ? pc.children.filter(Boolean) : [],
    contentOffset: { x: num(co.x), y: num(co.y) },
    contentScale: {
      sx: clamp(num(cs.sx, 1), 0.01, 100),
      sy: clamp(num(cs.sy, 1), 0.01, 100),
    },
  };
}

function boundsOf(sh) {
  const x = num(sh && sh.x), y = num(sh && sh.y);
  const w = Math.max(1, num(sh && sh.w, 100)), h = Math.max(1, num(sh && sh.h, 100));
  return { x, y, w, h };
}

function polygonVertices(b, n) {
  const count = clamp(Math.round(Number(n) || 6), 3, 24);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const rx = b.w / 2, ry = b.h / 2;
  const pts = [];
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
    pts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]);
  }
  return pts;
}

function customPathVertices(b) {
  const k = Math.min(b.w, b.h) * 0.22;
  return [
    [b.x + k, b.y], [b.x + b.w - k, b.y],
    [b.x + b.w, b.y + k], [b.x + b.w, b.y + b.h - k],
    [b.x + b.w - k, b.y + b.h], [b.x + k, b.y + b.h],
    [b.x, b.y + b.h - k], [b.x, b.y + k],
  ];
}

/**
 * Single-source clip geometry shared by Canvas clip() and SVG <clipPath>.
 * Returns { clipPath, clipOps, contentTransform, bounds, outlinePath }.
 */
export function geometry(sh) {
  const b = boundsOf(sh);
  const pc = normalizePowerClip(sh);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  let clipPath = '', clipOps = [];

  if (pc.shape === 'ellipse') {
    const rx = Math.max(0.1, b.w / 2), ry = Math.max(0.1, b.h / 2);
    clipPath = `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}"/>`;
    clipOps = [{ t: 'ellipse', cx, cy, rx, ry }];
  } else if (pc.shape === 'polygon') {
    const pts = polygonVertices(b, sh && sh.n);
    clipPath = `<polygon points="${pts.map((p) => `${f(p[0])},${f(p[1])}`).join(' ')}"/>`;
    clipOps = [{ t: 'polygon', points: pts }];
  } else if (pc.shape === 'path') {
    const pts = (pc.path && pc.path.length >= 3 ? pc.path : customPathVertices(b)).slice(0, MAX_PATH_NODES);
    const d = 'M ' + pts.map((p) => `${f(p[0])} ${f(p[1])}`).join(' L ') + ' Z';
    clipPath = `<path d="${d}"/>`;
    clipOps = [{ t: 'polygon', points: pts }];
  } else {
    clipPath = `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}"/>`;
    clipOps = [{ t: 'rect', ...b }];
  }

  const sx = pc.contentScale.sx, sy = pc.contentScale.sy;
  const contentTransform = {
    tx: b.x - pc.contentOffset.x * sx,
    ty: b.y - pc.contentOffset.y * sy,
    sx, sy,
  };
  return { clipPath, clipOps, contentTransform, bounds: b, outlinePath: clipPath };
}

/** Trace the single-source clipOps onto a Canvas 2D path (no clip/fill/stroke). */
export function canvasTrace(c, geo) {
  c.beginPath();
  for (const op of geo.clipOps) {
    if (op.t === 'rect') {
      c.rect(op.x, op.y, op.w, op.h);
    } else if (op.t === 'ellipse') {
      c.ellipse(op.cx, op.cy, op.rx, op.ry, 0, 0, Math.PI * 2);
    } else if (op.t === 'polygon' && op.points && op.points.length >= 2) {
      c.moveTo(op.points[0][0], op.points[0][1]);
      for (let i = 1; i < op.points.length; i++) c.lineTo(op.points[i][0], op.points[i][1]);
      c.closePath();
    }
  }
}

/** Apply the single-source clipOps to a Canvas 2D context (caller handles save/restore). */
export function canvasClip(c, geo) {
  canvasTrace(c, geo);
  c.clip();
}

/** Inline SVG <clipPath> definition with userSpaceOnUse coordinates (no external url()). */
export function svgClipPath(sh, geo, id) {
  const cid = id || `v64_pc_${String(sh && sh.id || 'c').replace(/[^a-z0-9_-]/gi, '')}`;
  return `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse">${geo.clipPath}</clipPath>`;
}

/** Deep-clone a shape and remap every coordinate/geometry field through (tx,ty,sx,sy). */
export function mapShapeGeom(sh, tx, ty, sx = 1, sy = 1) {
  if (!sh || typeof sh !== 'object') return null;
  const c = clone(sh);
  const sMin = Math.min(Math.abs(sx), Math.abs(sy)) || 1;
  switch (c.type) {
    case 'path':
      if (Array.isArray(c.nodes)) {
        c.nodes = c.nodes.map((n) => ({
          ...n, x: tx(n.x), y: ty(n.y),
          in: n.in ? [n.in[0] * sx, n.in[1] * sy] : undefined,
          out: n.out ? [n.out[0] * sx, n.out[1] * sy] : undefined,
        }));
      }
      if (Array.isArray(c.points)) c.points = c.points.map((p) => [tx(p[0]), ty(p[1])]);
      break;
    case 'line': case 'arrow': case 'darrow':
      c.x1 = tx(c.x1); c.y1 = ty(c.y1); c.x2 = tx(c.x2); c.y2 = ty(c.y2);
      break;
    case 'ellipse':
      c.cx = tx(c.cx); c.cy = ty(c.cy);
      c.rx = Math.abs(num(c.rx) * sx); c.ry = Math.abs(num(c.ry) * sy);
      break;
    case 'callout': {
      const co = c.callout && typeof c.callout === 'object' ? c.callout : {};
      const lead = co.lead || {}, box = co.box || {}, tail = co.tail || {};
      c.callout = {
        ...co,
        lead: { x1: tx(lead.x1), y1: ty(lead.y1), x2: tx(lead.x2), y2: ty(lead.y2) },
        tail: { x: tx(tail.x), y: ty(tail.y) },
        box: { ...box, x: tx(box.x), y: ty(box.y),
          w: Math.max(40, Math.abs(num(box.w) * sx)), h: Math.max(28, Math.abs(num(box.h) * sy)),
          r: Math.max(0, num(box.r) * sMin) },
      };
      c.x = c.callout.lead.x1; c.y = c.callout.lead.y1;
      c.w = Math.max(1, Math.abs(c.callout.lead.x2 - c.callout.lead.x1));
      c.h = Math.max(1, Math.abs(c.callout.lead.y2 - c.callout.lead.y1));
      break;
    }
    case 'powerclip': {
      const pc = normalizePowerClip(c);
      c.x = tx(c.x); c.y = ty(c.y); c.w = Math.max(1, Math.abs(num(c.w) * sx)); c.h = Math.max(1, Math.abs(num(c.h) * sy));
      c.powerclip = {
        ...pc,
        contentOffset: { x: tx(pc.contentOffset.x), y: ty(pc.contentOffset.y) },
        contentScale: { sx: clamp(pc.contentScale.sx * Math.abs(sx), 0.01, 100),
          sy: clamp(pc.contentScale.sy * Math.abs(sy), 0.01, 100) },
      };
      break;
    }
    case 'text':
      c.x = tx(c.x); c.y = ty(c.y);
      if (c.size !== undefined) c.size = Math.max(6, Math.round(num(c.size) * sMin));
      break;
    case 'textOnPath':
      if (Array.isArray(c.nodes)) c.nodes = c.nodes.map((n) => ({ ...n, x: tx(n.x), y: ty(n.y) }));
      c.x = tx(c.x); c.y = ty(c.y); c.w = Math.max(1, Math.abs(num(c.w) * sx)); c.h = Math.max(1, Math.abs(num(c.h) * sy));
      break;
    default:
      if (c.x !== undefined) c.x = tx(c.x);
      if (c.y !== undefined) c.y = ty(c.y);
      if (c.w !== undefined) c.w = Math.max(1, Math.abs(num(c.w) * sx));
      if (c.h !== undefined) c.h = Math.max(1, Math.abs(num(c.h) * sy));
      if (c.type === 'table' && c.table) {
        if (Array.isArray(c.table.colWidths)) c.table.colWidths = c.table.colWidths.map((v) => Math.abs(v * sx));
        if (Array.isArray(c.table.rowHeights)) c.table.rowHeights = c.table.rowHeights.map((v) => Math.abs(v * sy));
        if (c.table.width !== undefined) c.table.width = Math.abs(num(c.table.width) * sx);
        if (c.table.height !== undefined) c.table.height = Math.abs(num(c.table.height) * sy);
      }
      break;
  }
  delete c.groupId;
  return c;
}

function boxUnion(boxes) {
  if (!boxes || !boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/**
 * Place 1..N selected shapes into a PowerClip container (one undo step).
 * `ids` may be shape ids or shape objects; an existing container may be used as host.
 */
export function create(kind = 'rect', ids = [], ctx = null) {
  if (!ctx || !Array.isArray(ctx.shapesRef)) return null;
  const shapeKind = CLIP_KINDS.includes(kind) ? kind : 'rect';
  const idSet = new Set((ids || []).map((s) => (s && typeof s === 'object' ? s.id : s)));
  const targets = ctx.shapesRef.filter((s) => s && (idSet.has(s.id) || (typeof s === 'object' && (ids || []).includes(s))));
  if (!targets.length) return null;
  const host = targets.find((s) => s.type === 'powerclip');
  const contents = targets.filter((s) => s !== host);
  if (!contents.length) return null;

  const before = ctx.snapshot();
  let container = host;
  if (!container) {
    const boxes = contents.map((s) => ctx.boxOf ? ctx.boxOf(s) : boundsOf(s)).filter(Boolean);
    const cb = boxUnion(boxes);
    if (!cb) return null;
    container = {
      id: `pc_${Date.now().toString(36)}_${Math.floor(Math.random() * 10000)}`,
      type: 'powerclip',
      name: ctx.t ? ctx.t('cdr.powerclip_name') : 'PowerClip',
      x: cb.x, y: cb.y, w: cb.w, h: cb.h,
      layerId: contents[0].layerId || ctx.activeLayerRef || 'l1',
      fill: '', stroke: '#0f172a', width: 1, opacity: 1,
      powerclip: {
        shape: shapeKind,
        path: shapeKind === 'path' ? customPathVertices(cb) : null,
        children: [],
        contentOffset: { x: cb.x, y: cb.y },
        contentScale: { sx: 1, sy: 1 },
      },
    };
  }
  const pc = normalizePowerClip(container);
  const cb = boxUnion(contents.map((s) => ctx.boxOf ? ctx.boxOf(s) : boundsOf(s)));
  const b = boundsOf(container);
  let off = pc.contentOffset, sc = pc.contentScale;
  // Only a freshly created container adopts the content union as its offset/scale frame;
  // an existing host keeps its own mapping so previously clipped children stay aligned.
  if (!host && cb) {
    sc = {
      sx: clamp(b.w / Math.max(1, cb.w), 0.01, 100),
      sy: clamp(b.h / Math.max(1, cb.h), 0.01, 100),
    };
    off = { x: cb.x, y: cb.y };
  }
  const tx = (x) => off.x + (x - b.x) / sc.sx;
  const ty = (y) => off.y + (y - b.y) / sc.sy;
  for (const sh of contents) {
    const child = mapShapeGeom(sh, tx, ty, 1 / sc.sx, 1 / sc.sy);
    child.clipOf = container.id;
    pc.children.push(child);
    const idx = ctx.shapesRef.indexOf(sh);
    if (idx >= 0) ctx.shapesRef.splice(idx, 1);
  }
  pc.contentOffset = off;
  pc.contentScale = sc;
  container.powerclip = pc;
  if (!host) ctx.shapesRef.push(container);
  ctx.selection = [container];
  ctx.redraw();
  ctx.updatePanels();
  ctx.commitHistory(before);
  return container;
}

/** Extract all children of a container back to top-level shapes (one undo step). */
export function extract(id, ctx = null) {
  if (!ctx || !Array.isArray(ctx.shapesRef)) return [];
  const container = ctx.shapesRef.find((s) => s && s.type === 'powerclip' && (s.id === id || s === id));
  if (!container) return [];
  const pc = normalizePowerClip(container);
  if (!pc.children.length) return [];
  const before = ctx.snapshot();
  const geo = geometry(container);
  const ct = geo.contentTransform;
  const restored = pc.children.map((ch) => {
    const out = mapShapeGeom(ch, (x) => ct.tx + x * ct.sx, (y) => ct.ty + y * ct.sy, ct.sx, ct.sy);
    delete out.clipOf;
    return out;
  });
  const idx = ctx.shapesRef.indexOf(container);
  ctx.shapesRef.splice(idx, 1, ...restored);
  ctx.selection = restored;
  ctx.redraw();
  ctx.updatePanels();
  ctx.commitHistory(before);
  return restored;
}

/** Keep container contentOffset/contentScale synchronized when the container box is scaled. */
export function transform(sh, oldBox, newBox) {
  if (!sh || sh.type !== 'powerclip') return;
  const pc = normalizePowerClip(sh);
  const sx = oldBox && oldBox.w > 1e-6 ? newBox.w / oldBox.w : 1;
  const sy = oldBox && oldBox.h > 1e-6 ? newBox.h / oldBox.h : 1;
  sh.x = newBox.x; sh.y = newBox.y; sh.w = newBox.w; sh.h = newBox.h;
  pc.contentScale = {
    sx: clamp(pc.contentScale.sx * Math.abs(sx), 0.01, 100),
    sy: clamp(pc.contentScale.sy * Math.abs(sy), 0.01, 100),
  };
  if (pc.shape === 'path' && pc.path) {
    pc.path = pc.path.map((p) => [
      newBox.x + (p[0] - oldBox.x) * sx,
      newBox.y + (p[1] - oldBox.y) * sy,
    ]).slice(0, MAX_PATH_NODES);
  }
  sh.powerclip = pc;
}

/** Enter content edit mode; returns a read-only descriptor of the editing container. */
export function enterEdit(id, ctx = null) {
  if (!ctx) return null;
  const container = (ctx.shapesRef || []).find((s) => s && s.type === 'powerclip' && (s.id === id || s === id));
  if (!container) return null;
  const pc = normalizePowerClip(container);
  ctx.editingPowerClip = { id: container.id, shape: pc.shape, childCount: pc.children.length };
  ctx.selection = pc.children.slice();
  ctx.redraw();
  ctx.updatePanels();
  return { ...ctx.editingPowerClip };
}

/** Exit content edit mode and commit the entire edit as one history entry. */
export function exitEdit(ctx = null) {
  if (!ctx || !ctx.editingPowerClip) return false;
  const before = ctx.editingPowerClipBefore;
  ctx.editingPowerClip = null;
  ctx.editingPowerClipBefore = null;
  if (before) ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  return true;
}

/** Mount hook (pure mounting layer; document state stays in draw.js). */
export function mount(ctx) {
  if (!ctx) return;
  window.__cdrPowerClipCtx = ctx;
}
