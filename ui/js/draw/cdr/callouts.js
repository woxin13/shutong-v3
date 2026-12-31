// V6.3 D1: CorelDRAW 5-kind callout library (line / arrow / roundrect / cloud / boxlead).
// Single-source geometry for Canvas drawShape and SVG buildSvg; all document state lives in draw.js.

export const CALLOUT_KINDS = ['line', 'arrow', 'roundrect', 'cloud', 'boxlead'];

export const CALLOUT_LABEL_KEYS = {
  line: 'cdr.callout_line',
  arrow: 'cdr.callout_arrow',
  roundrect: 'cdr.callout_roundrect',
  cloud: 'cdr.callout_cloud',
  boxlead: 'cdr.callout_boxlead',
};

export const CALLOUT_GLYPHS = {
  line: '╱', arrow: '➤', roundrect: '▢', cloud: '☁', boxlead: '▭',
};

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function f(v) { return Number(v).toFixed(2); }

/** Read the canonical callout text (sh.callout.text is the source of truth, sh.text mirrors it). */
export function textOf(sh) {
  if (!sh || sh.type !== 'callout') return '';
  const co = sh.callout && typeof sh.callout === 'object' ? sh.callout : {};
  if (co.text !== undefined && co.text !== null) return String(co.text);
  return String(sh.text || '');
}

/** Keep sh.callout.text and sh.text synchronized. */
export function setTextOf(sh, value) {
  if (!sh || sh.type !== 'callout') return '';
  const val = String(value === undefined || value === null ? '' : value);
  sh.text = val;
  if (!sh.callout || typeof sh.callout !== 'object') sh.callout = {};
  sh.callout.text = val;
  return val;
}

/** Normalize optional callout data without mutating the shape. */
export function normalizeCallout(sh) {
  const src = sh && sh.callout && typeof sh.callout === 'object' ? sh.callout : {};
  const kind = CALLOUT_KINDS.includes(src.kind) ? src.kind : 'line';
  const shCx = num(sh && sh.x, 240), shCy = num(sh && sh.y, 180);
  const leadSrc = src.lead && typeof src.lead === 'object' ? src.lead : {};
  const boxSrc = src.box && typeof src.box === 'object' ? src.box : {};
  const tailSrc = src.tail && typeof src.tail === 'object' ? src.tail : {};
  const lead = {
    x1: num(leadSrc.x1, num(sh && sh.x1, shCx - 120)),
    y1: num(leadSrc.y1, num(sh && sh.y1, shCy)),
    x2: num(leadSrc.x2, num(sh && sh.x2, shCx + 120)),
    y2: num(leadSrc.y2, num(sh && sh.y2, shCy)),
  };
  const box = {
    x: num(boxSrc.x, shCx),
    y: num(boxSrc.y, shCy),
    w: Math.max(40, num(boxSrc.w, num(sh && sh.w, 190))),
    h: Math.max(28, num(boxSrc.h, num(sh && sh.h, 84))),
    r: clamp(num(boxSrc.r, 8), 0, 40),
  };
  const tail = { x: num(tailSrc.x, lead.x2), y: num(tailSrc.y, lead.y2) };
  return { kind, text: textOf(sh), lead, tail, box };
}

/** Scalloped cloud outline; deterministic points shared by Canvas and SVG. */
function cloudPoints(box) {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const rx = Math.max(14, box.w / 2 - 5), ry = Math.max(12, box.h / 2 - 5);
  const n = 72, pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const scallop = 1 + 0.075 * Math.cos(a * 14);
    const ca = Math.cos(a), sa = Math.sin(a);
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.58);
    const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.58);
    pts.push({ x: cx + rx * sx * scallop, y: cy + ry * sy * scallop });
  }
  return pts;
}

/** Intersect the ray from box center toward target with the box boundary. */
function boxAnchor(box, target) {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const dx = target.x - cx, dy = target.y - cy;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: box.x + box.w, y: cy };
  const sx = Math.abs(dx) > 1e-6 ? (box.w / 2) / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 1e-6 ? (box.h / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

function pointsToSvgPath(pts) {
  if (!pts || !pts.length) return '';
  return 'M ' + pts.map((p) => `${f(p.x)} ${f(p.y)}`).join(' L ') + ' Z';
}

function arrowPolygon(tipX, tipY, fromX, fromY, size) {
  const ang = Math.atan2(tipY - fromY, tipX - fromX);
  const a = Math.PI / 6.5;
  return [
    { x: tipX, y: tipY },
    { x: tipX - size * Math.cos(ang - a), y: tipY - size * Math.sin(ang - a) },
    { x: tipX - size * Math.cos(ang + a), y: tipY - size * Math.sin(ang + a) },
  ];
}

/* ------------------------------------------------------------------ V6.4 D3: anchor snap & leader avoidance */
const SNAP_TOL = 8;
const MAX_AVOID_POINTS = 12;

function bboxOfShape(sh, ctx) {
  if (ctx && typeof ctx.boxOf === 'function') {
    try { return ctx.boxOf(sh); } catch { /* fall through */ }
  }
  const x = num(sh && sh.x), y = num(sh && sh.y);
  if ((sh && sh.type === 'ellipse') && sh.rx !== undefined) {
    return { x: num(sh.cx) - num(sh.rx), y: num(sh.cy) - num(sh.ry),
      w: 2 * Math.abs(num(sh.rx)), h: 2 * Math.abs(num(sh.ry)) };
  }
  if (sh && ['line', 'arrow', 'darrow'].includes(sh.type)) {
    const x0 = Math.min(num(sh.x1), num(sh.x2)), x1 = Math.max(num(sh.x1), num(sh.x2));
    const y0 = Math.min(num(sh.y1), num(sh.y2)), y1 = Math.max(num(sh.y1), num(sh.y2));
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }
  return { x, y, w: Math.max(1, num(sh && sh.w)), h: Math.max(1, num(sh && sh.h)) };
}

function collectCandidates(kind, pt, ctx, tol) {
  const out = [];
  const cfg = (ctx && ctx.snapCfg) || {};
  const shapes = (ctx && (ctx.shapesRef || ctx.shapes)) || [];
  const exclude = ctx && ctx.excludeId;
  const add = (x, y, k) => {
    const d = Math.hypot(x - pt.x, y - pt.y);
    if (d <= tol) out.push({ x, y, kind: k, d });
  };
  const dims = (ctx && ctx.dimensions) || { W: 1600, H: 1000 };
  const W = num(dims.W, 1600), H = num(dims.H, 1000);

  if (kind === 'object') {
    if (cfg.objects === false) return out;
    for (const sh of shapes) {
      if (!sh || sh.visible === false || (exclude && sh.id === exclude)) continue;
      const b = bboxOfShape(sh, ctx);
      const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      add(x0, y0, 'object'); add(x1, y0, 'object'); add(x1, y1, 'object'); add(x0, y1, 'object');
      add((x0 + x1) / 2, y0, 'object'); add((x0 + x1) / 2, y1, 'object');
      add(x0, (y0 + y1) / 2, 'object'); add(x1, (y0 + y1) / 2, 'object');
      // Closest point on each boundary edge for exact boundary alignment.
      add(clamp(pt.x, x0, x1), y0, 'object'); add(clamp(pt.x, x0, x1), y1, 'object');
      add(x0, clamp(pt.y, y0, y1), 'object'); add(x1, clamp(pt.y, y0, y1), 'object');
    }
  } else if (kind === 'node') {
    if (cfg.nodes === false) return out;
    for (const sh of shapes) {
      if (!sh || sh.visible === false || (exclude && sh.id === exclude)) continue;
      if (Array.isArray(sh.nodes)) for (const n of sh.nodes) if (n) add(num(n.x), num(n.y), 'node');
      if (Array.isArray(sh.points)) for (const p of sh.points) if (Array.isArray(p)) add(num(p[0]), num(p[1]), 'node');
      if (sh.type === 'polygon' || sh.type === 'star') {
        const b = bboxOfShape(sh, ctx), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        const rx = b.w / 2, ry = b.h / 2, n = clamp(Math.round(num(sh.n, 6)), 3, 24);
        const count = sh.type === 'star' ? n * 2 : n;
        for (let i = 0; i < count; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
          const k = sh.type === 'star' && i % 2 === 1 ? clamp(num(sh.inner, 0.45), 0.1, 0.95) : 1;
          add(cx + Math.cos(ang) * rx * k, cy + Math.sin(ang) * ry * k, 'node');
        }
      }
      if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
        add(num(sh.x1), num(sh.y1), 'node'); add(num(sh.x2), num(sh.y2), 'node');
      }
    }
  } else if (kind === 'page') {
    add(W / 2, H / 2, 'page');
    add(0, 0, 'page'); add(W, 0, 'page'); add(W, H, 'page'); add(0, H, 'page');
    add(W / 2, 0, 'page'); add(W / 2, H, 'page'); add(0, H / 2, 'page'); add(W, H / 2, 'page');
  } else if (kind === 'guide') {
    if (cfg.guides === false) return out;
    const guides = (ctx && (ctx.userGuidesRef || ctx.userGuides)) || [];
    for (const g of guides) {
      if (!g || g.visible === false) continue;
      const pos = num(g.pos, NaN);
      if (!Number.isFinite(pos)) continue;
      if (g.axis === 'x') add(pos, pt.y, 'guide');
      else if (g.axis === 'y') add(pt.x, pos, 'guide');
    }
  }
  return out;
}

/**
 * Pure anchor snap with fixed priority objects → nodes → page → guides.
 * Alt or snapOn===false returns the original point with kind 'none'.
 */
export function anchorSnap(pt, ctx = {}) {
  const p = { x: num(pt && pt.x), y: num(pt && pt.y) };
  const c = ctx || {};
  if (c.alt || c.snapEnabled === false) return { ...p, kind: 'none' };
  const tol = clamp(num(c.snapTol, SNAP_TOL), 1, 40);
  for (const kind of ['object', 'node', 'page', 'guide']) {
    const cands = collectCandidates(kind, p, c, tol);
    if (!cands.length) continue;
    let best = cands[0];
    for (const q of cands) if (q.d < best.d - 1e-6) best = q;
    return { x: best.x, y: best.y, kind };
  }
  return { ...p, kind: 'none' };
}

function segRectHit(a, b, r) {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  if (!clip(-dx, a.x - r.x) || !clip(dx, r.x + r.w - a.x)
    || !clip(-dy, a.y - r.y) || !clip(dy, r.y + r.h - a.y)) return null;
  return t0;
}

function orient(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function segsCross(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d);
  const o3 = orient(c, d, a), o4 = orient(c, d, b);
  return ((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6))
    && ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6));
}
function pathSelfCrosses(pts) {
  for (let i = 1; i < pts.length - 1; i++) {
    for (let j = i + 2; j < pts.length - 1; j++) {
      if (segsCross(pts[i - 1], pts[i], pts[j], pts[j + 1])) return true;
    }
  }
  return false;
}

function obstacleBoxes(ctx, radius) {
  const c = ctx || {};
  const shapes = c.obstacles || c.shapesRef || c.shapes || [];
  const exclude = c.excludeId;
  const boxes = [];
  for (const sh of shapes) {
    if (!sh || sh.visible === false || (exclude && sh.id === exclude) || sh.type === 'callout') continue;
    const b = bboxOfShape(sh, c);
    if (b.w < 1 || b.h < 1) continue;
    boxes.push({ x: b.x - radius, y: b.y - radius, w: b.w + radius * 2, h: b.h + radius * 2 });
  }
  return boxes;
}

function detourFor(a, b, r, side) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  if (horizontal) {
    const y = side > 0 ? r.y + r.h : r.y;
    const x0 = clamp(a.x, r.x - 4, r.x + r.w + 4);
    const x1 = clamp(b.x, r.x - 4, r.x + r.w + 4);
    return [
      { x: x0, y },
      { x: x1, y },
    ];
  }
  const x = side > 0 ? r.x + r.w : r.x;
  const y0 = clamp(a.y, r.y - 4, r.y + r.h + 4);
  const y1 = clamp(b.y, r.y - 4, r.y + r.h + 4);
  return [
    { x, y: y0 },
    { x, y: y1 },
  ];
}

/**
 * Pure leader avoidance: detour around overlapping object boxes with minimum spacing `radius`.
 * Returns the original points verbatim when radius === 0 or Alt is held (V6.3 equivalence).
 * Waypoint count is capped at 12 and adjacent-segment self-crossings are rejected.
 */
export function avoidLead(points, ctx = {}) {
  const c = ctx || {};
  const r = clamp(num(c.calloutAvoidRadius, 0), 0, 80);
  if (r <= 0 || c.alt || !Array.isArray(points) || points.length < 2) return points;
  const start = { x: num(points[0] && points[0].x), y: num(points[0] && points[0].y) };
  const goal = { x: num(points[points.length - 1] && points[points.length - 1].x),
    y: num(points[points.length - 1] && points[points.length - 1].y) };
  const boxes = obstacleBoxes(c, r);
  if (!boxes.length) return points;
  const out = [start];
  let cur = start;
  for (let guard = 0; guard < 4; guard++) {
    let best = null;
    for (const box of boxes) {
      const t = segRectHit(cur, goal, box);
      if (t !== null && (!best || t < best.t)) best = { t, box };
    }
    if (!best || out.length >= MAX_AVOID_POINTS - 2) break;
    const rbox = best.box;
    let chosen = null;
    // Choose the shorter side first, test both sides for self-intersection.
    const sides = Math.abs(cur.x - (rbox.x + rbox.w / 2)) >= Math.abs(cur.y - (rbox.y + rbox.h / 2))
      ? [cur.y < rbox.y + rbox.h / 2 ? -1 : 1, cur.y < rbox.y + rbox.h / 2 ? 1 : -1]
      : [cur.x < rbox.x + rbox.w / 2 ? -1 : 1, cur.x < rbox.x + rbox.w / 2 ? 1 : -1];
    for (const side of sides) {
      const cand = detourFor(cur, goal, rbox, side);
      const trial = out.concat(cand, [goal]);
      if (!pathSelfCrosses(trial)) { chosen = cand; break; }
    }
    if (!chosen) break;
    for (const p of chosen) if (out.length < MAX_AVOID_POINTS - 1) out.push(p);
    cur = out[out.length - 1];
    if (Math.hypot(cur.x - goal.x, cur.y - goal.y) < 2) break;
  }
  out.push(goal);
  if (out.length > MAX_AVOID_POINTS) {
    const trimmed = out.slice(0, MAX_AVOID_POINTS);
    trimmed[trimmed.length - 1] = goal;
    return trimmed;
  }
  return out;
}

/** Single-source geometry: both Canvas and SVG renderers consume `ops` verbatim.
 * Optional `ctx` enables V6.4 leader avoidance; radius=0 / omitted ctx is V6.3 identical. */
export function geometry(sh, ctx = null) {
  const co = normalizeCallout(sh);
  const radius = ctx && !ctx.alt ? clamp(num(ctx.calloutAvoidRadius, 0), 0, 80) : 0;
  const { kind, lead, box, text } = co;
  const ops = [];
  const lines = [];
  let boxPath = null, boxPoints = null, arrow = null, textPos = null;
  const leadHandle = { x: lead.x2, y: lead.y2 };
  const size = clamp(Math.max(10, num(sh && sh.size, 14)), 8, 96);
  const font = String((sh && sh.font) || 'msyh');
  const bold = !!(sh && sh.bold);
  const labelLines = String(text || '').split('\n');

  if (kind === 'line' || kind === 'arrow') {
    const seg = { x1: lead.x1, y1: lead.y1, x2: lead.x2, y2: lead.y2 };
    lines.push(seg);
    ops.push({ t: 'line', ...seg });
    if (kind === 'arrow') {
      arrow = { tipX: lead.x2, tipY: lead.y2, fromX: lead.x1, fromY: lead.y1, size: 13 };
      ops.push({ t: 'arrow', ...arrow });
    }
    textPos = {
      x: (lead.x1 + lead.x2) / 2,
      y: (lead.y1 + lead.y2) / 2 - size * 0.9,
      align: 'center', size, font, bold, lines: labelLines,
      box: { x: Math.min(lead.x1, lead.x2) - 40, y: Math.min(lead.y1, lead.y2) - size * 2.2,
        w: Math.abs(lead.x2 - lead.x1) + 80, h: Math.abs(lead.y2 - lead.y1) + size * 2.2 },
    };
  } else {
    if (kind === 'cloud') {
      boxPoints = cloudPoints(box);
      boxPath = pointsToSvgPath(boxPoints);
      ops.push({ t: 'poly', points: boxPoints, closed: true, fill: true });
    } else if (kind === 'roundrect') {
      boxPoints = [
        { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
        { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
      ];
      boxPath = `M ${f(box.x + box.r)} ${f(box.y)} H ${f(box.x + box.w - box.r)} Q ${f(box.x + box.w)} ${f(box.y)} ${f(box.x + box.w)} ${f(box.y + box.r)} V ${f(box.y + box.h - box.r)} Q ${f(box.x + box.w)} ${f(box.y + box.h)} ${f(box.x + box.w - box.r)} ${f(box.y + box.h)} H ${f(box.x + box.r)} Q ${f(box.x)} ${f(box.y + box.h)} ${f(box.x)} ${f(box.y + box.h - box.r)} V ${f(box.y + box.r)} Q ${f(box.x)} ${f(box.y)} ${f(box.x + box.r)} ${f(box.y)} Z`;
      ops.push({ t: 'roundrect', ...box, fill: true });
    } else {
      boxPoints = [
        { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
        { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
      ];
      boxPath = pointsToSvgPath(boxPoints);
      ops.push({ t: 'rect', ...box, fill: true });
    }
    const start = boxAnchor(box, lead);
    const seg = { x1: start.x, y1: start.y, x2: lead.x2, y2: lead.y2 };
    lines.push(seg);
    ops.push({ t: 'line', ...seg });
    if (kind === 'boxlead' && Math.hypot(lead.x2 - start.x, lead.y2 - start.y) >= 8) {
      arrow = { tipX: lead.x2, tipY: lead.y2, fromX: start.x, fromY: start.y, size: 10 };
      ops.push({ t: 'arrow', ...arrow });
    }
    textPos = {
      x: kind === 'boxlead' ? box.x + 12 : box.x + box.w / 2,
      y: box.y + box.h / 2,
      align: kind === 'boxlead' ? 'left' : 'center',
      size, font, bold, lines: labelLines, box: { ...box },
    };
  }
  ops.push({ t: 'text', ...textPos, text });

  // Bounding hull for hit-testing and boxOf(): union of box and lead endpoints.
  const hull = [];
  if (kind === 'line' || kind === 'arrow') {
    hull.push({ x: lead.x1, y: lead.y1 }, { x: lead.x2, y: lead.y2 });
  } else {
    hull.push({ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h });
    hull.push({ x: lead.x2, y: lead.y2 });
  }
  const minX = Math.min(...hull.map((p) => p.x)), maxX = Math.max(...hull.map((p) => p.x));
  const minY = Math.min(...hull.map((p) => p.y)), maxY = Math.max(...hull.map((p) => p.y));
  const hitPoly = [
    { x: minX, y: minY }, { x: maxX, y: minY },
    { x: maxX, y: maxY }, { x: minX, y: maxY },
  ];
  let avoidPoints = null;
  if (radius > 0 && lines.length) {
    const avoidCtx = {
      ...ctx,
      calloutAvoidRadius: radius,
      excludeId: (ctx && ctx.excludeId) || (sh && sh.id),
    };
    const newLines = [];
    const newOps = [];
    let arrowFrom = null;
    for (const op of ops) {
      if (op.t === 'line') {
        const pts = avoidLead([{ x: op.x1, y: op.y1 }, { x: op.x2, y: op.y2 }], avoidCtx);
        if (!avoidPoints) avoidPoints = pts;
        for (let i = 1; i < pts.length; i++) {
          const seg = { x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y };
          newLines.push(seg);
          newOps.push({ t: 'line', ...seg });
        }
        arrowFrom = { x: pts[pts.length - 2].x, y: pts[pts.length - 2].y };
      } else if (op.t === 'arrow') {
        const src = arrowFrom || { x: op.fromX, y: op.fromY };
        const a = { ...op, fromX: src.x, fromY: src.y };
        arrow = a;
        newOps.push(a);
      } else newOps.push(op);
    }
    lines.length = 0;
    lines.push(...newLines);
    ops.length = 0;
    ops.push(...newOps);
  }
  return { kind, ops, lines, boxPath, boxPoints, arrow, textPos, leadHandle, hitPoly, hull, box, lead, avoidPoints };
}

function resolveColor(ctx, sh, target, fallback) {
  let raw = sh && sh[target];
  if (typeof raw === 'string' && /^colorStyle:(.+)$/.test(raw) && ctx && ctx.resolveColor) {
    raw = ctx.resolveColor(sh, target);
  }
  return raw && raw !== 'none' && raw !== '' ? raw : fallback;
}

/** Canvas renderer (consumes geometry().ops). */
export function renderCanvas(c, sh, ctx = null) {
  const g = geometry(sh, ctx);
  const strokeCol = resolveColor(ctx, sh, 'stroke', '#0f172a');
  const fillRaw = resolveColor(ctx, sh, 'fill', '#fef3c7');
  const width = Math.max(0.5, num(sh && sh.width, 2));
  const dash = sh && sh.dash === 'dashed' ? [12, 7] : sh && sh.dash === 'dotted' ? [2, 6] : [];
  c.save();
  c.lineWidth = width;
  c.strokeStyle = strokeCol;
  c.fillStyle = fillRaw === 'pattern' && ctx && ctx.patternCanvasFill
    ? (ctx.patternCanvasFill(c, sh, { x: g.box.x, y: g.box.y, w: g.box.w, h: g.box.h }) || fillRaw)
    : fillRaw;
  c.setLineDash(dash);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const op of g.ops) {
    if (op.t === 'line') {
      c.beginPath(); c.moveTo(op.x1, op.y1); c.lineTo(op.x2, op.y2); c.stroke();
    } else if (op.t === 'rect') {
      c.beginPath(); c.rect(op.x, op.y, op.w, op.h); c.fill(); c.stroke();
    } else if (op.t === 'roundrect') {
      const r = clamp(op.r, 0, op.w / 2, op.h / 2);
      c.beginPath();
      c.moveTo(op.x + r, op.y);
      c.lineTo(op.x + op.w - r, op.y); c.quadraticCurveTo(op.x + op.w, op.y, op.x + op.w, op.y + r);
      c.lineTo(op.x + op.w, op.y + op.h - r); c.quadraticCurveTo(op.x + op.w, op.y + op.h, op.x + op.w - r, op.y + op.h);
      c.lineTo(op.x + r, op.y + op.h); c.quadraticCurveTo(op.x, op.y + op.h, op.x, op.y + op.h - r);
      c.lineTo(op.x, op.y + r); c.quadraticCurveTo(op.x, op.y, op.x + r, op.y);
      c.closePath();
      c.fill(); c.stroke();
    } else if (op.t === 'poly' && op.points && op.points.length) {
      c.beginPath(); c.moveTo(op.points[0].x, op.points[0].y);
      for (let i = 1; i < op.points.length; i++) c.lineTo(op.points[i].x, op.points[i].y);
      if (op.closed) c.closePath();
      c.fill(); c.stroke();
    } else if (op.t === 'arrow') {
      const pts = arrowPolygon(op.tipX, op.tipY, op.fromX, op.fromY, op.size);
      c.setLineDash([]);
      c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
      c.lineTo(pts[1].x, pts[1].y); c.lineTo(pts[2].x, pts[2].y);
      c.closePath(); c.fillStyle = strokeCol; c.fill();
      c.setLineDash(dash);
    } else if (op.t === 'text' && op.lines && op.lines.length && op.lines.some((l) => l.length)) {
      c.setLineDash([]);
      const fam = ctx && ctx.fontStack ? ctx.fontStack(op.font) : '"Microsoft YaHei UI",sans-serif';
      c.font = `${op.bold ? '700 ' : ''}${op.size}px ${fam}`;
      c.fillStyle = strokeCol;
      c.textAlign = op.align === 'left' ? 'left' : 'center';
      c.textBaseline = 'middle';
      const lh = op.size * 1.3;
      const y0 = op.y - ((op.lines.length - 1) * lh) / 2;
      op.lines.forEach((ln, i) => c.fillText(ln, op.x, y0 + i * lh));
    }
  }
  c.restore();
}

/** SVG renderer (consumes the same geometry().ops; escapes text via ctx.svgEscape). */
export function renderSvg(sh, ctx = null, opts = null) {
  const g = geometry(sh, ctx);
  const o = opts || {};
  const esc = ctx && ctx.svgEscape ? ctx.svgEscape : escapeXml;
  const st = o.st || resolveColor(ctx, sh, 'stroke', '#0f172a');
  const fillAttr = o.fillAttr || resolveColor(ctx, sh, 'fill', '#fef3c7');
  const sw = o.sw !== undefined ? o.sw : Math.max(0.5, num(sh && sh.width, 2));
  const dash = o.dash !== undefined ? o.dash : (sh && sh.dash === 'dashed' ? ' stroke-dasharray="12 7"' : sh && sh.dash === 'dotted' ? ' stroke-dasharray="2 6"' : '');
  const sattr = o.sattr || '';
  const out = [];
  for (const op of g.ops) {
    if (op.t === 'line') {
      out.push(`<line x1="${f(op.x1)}" y1="${f(op.y1)}" x2="${f(op.x2)}" y2="${f(op.y2)}" stroke="${esc(st)}" stroke-width="${f(sw)}"${dash}${sattr}/>`);
    } else if (op.t === 'rect') {
      out.push(`<rect x="${f(op.x)}" y="${f(op.y)}" width="${f(op.w)}" height="${f(op.h)}" fill="${esc(fillAttr)}" stroke="${esc(st)}" stroke-width="${f(sw)}"${dash}${sattr}/>`);
    } else if (op.t === 'roundrect') {
      out.push(`<rect x="${f(op.x)}" y="${f(op.y)}" width="${f(op.w)}" height="${f(op.h)}" rx="${f(clamp(op.r, 0, op.w / 2, op.h / 2))}" ry="${f(clamp(op.r, 0, op.w / 2, op.h / 2))}" fill="${esc(fillAttr)}" stroke="${esc(st)}" stroke-width="${f(sw)}"${dash}${sattr}/>`);
    } else if (op.t === 'poly' && op.points && op.points.length) {
      const pts = op.points.map((p) => `${f(p.x)},${f(p.y)}`).join(' ');
      out.push(`<polygon points="${pts}" fill="${esc(fillAttr)}" stroke="${esc(st)}" stroke-width="${f(sw)}"${dash}${sattr}/>`);
    } else if (op.t === 'arrow') {
      const pts = arrowPolygon(op.tipX, op.tipY, op.fromX, op.fromY, op.size);
      const ps = pts.map((p) => `${f(p.x)},${f(p.y)}`).join(' ');
      out.push(`<polygon points="${ps}" fill="${esc(st)}"/>`);
    } else if (op.t === 'text' && op.lines && op.lines.length && op.lines.some((l) => l.length)) {
      const fam = String((ctx && ctx.fontStack ? ctx.fontStack(op.font) : '"Microsoft YaHei UI",sans-serif')).replace(/"/g, "'");
      const anchor = op.align === 'left' ? 'start' : 'middle';
      const lh = op.size * 1.3;
      const y0 = op.y - ((op.lines.length - 1) * lh) / 2;
      const tspans = op.lines.map((ln, i) => `<tspan x="${f(op.x)}" y="${f(y0 + i * lh)}">${esc(ln)}</tspan>`).join('');
      out.push(`<text fill="${esc(st)}" font-family="${esc(fam)}" font-size="${f(op.size)}" font-weight="${op.bold ? 700 : 400}" text-anchor="${anchor}" dominant-baseline="middle">${tspans}</text>`);
    }
  }
  return out.join('');
}

/** Hit-test callout outline/box/lead in page coordinates. */
export function hitTest(sh, x, y) {
  if (!sh || sh.type !== 'callout' || sh.visible === false || sh.locked === true) return false;
  const g = geometry(sh);
  const tol = Math.max(8, (num(sh.width, 2) || 2) / 2 + 7);
  for (const ln of g.lines) {
    const dx = ln.x2 - ln.x1, dy = ln.y2 - ln.y1;
    const l2 = dx * dx + dy * dy;
    const t0 = l2 > 0 ? clamp(((x - ln.x1) * dx + (y - ln.y1) * dy) / l2, 0, 1) : 0;
    if (Math.hypot(x - (ln.x1 + t0 * dx), y - (ln.y1 + t0 * dy)) <= tol) return true;
  }
  const b = g.box;
  if (g.kind !== 'line' && g.kind !== 'arrow' && x >= b.x - 5 && x <= b.x + b.w + 5 && y >= b.y - 5 && y <= b.y + b.h + 5) return true;
  if (g.textPos && g.textPos.box) {
    const tb = g.textPos.box;
    if (x >= tb.x && x <= tb.x + tb.w && y >= tb.y && y <= tb.y + tb.h) return true;
  }
  return false;
}

/** Insert one callout shape in a single undo step. */
export function insertCallout(kind, opts = {}, ctx = null) {
  if (!ctx || !CALLOUT_KINDS.includes(kind)) return null;
  const before = ctx.snapshot();
  const dims = ctx.dimensions || { W: 1600, H: 1000 };
  const count = (ctx.shapesRef || []).filter((s) => s && s.type === 'callout').length;
  const text = opts.text !== undefined ? String(opts.text) : ctx.t('cdr.callout_default');
  const cx = num(opts.x, 320 + (count % 4) * 70);
  const cy = num(opts.y, 220 + (count % 4) * 48);
  let lead, box, tail, x, y, w, h;
  if (kind === 'line' || kind === 'arrow') {
    lead = { x1: cx - 110, y1: cy, x2: cx + 110, y2: cy };
    box = { x: cx - 110, y: cy - 30, w: 220, h: 60, r: 8 };
    x = lead.x1; y = lead.y1; w = 220; h = 60;
  } else {
    box = { x: cx - 100, y: cy - 45, w: 200, h: 90, r: 8 };
    lead = { x1: box.x + box.w, y1: box.y + box.h / 2, x2: box.x + box.w + 90, y2: box.y + box.h + 45 };
    x = box.x; y = box.y; w = box.w; h = box.h;
  }
  tail = { x: lead.x2, y: lead.y2 };
  // V6.4 D3: explicit coordinates opt into anchor snapping; default V6.3 insert stays byte-identical.
  if (ctx && typeof ctx.calloutCtx === 'function' && (opts.x !== undefined || opts.y !== undefined) && opts.snap !== false) {
    const cctx = ctx.calloutCtx(!!opts.alt, null);
    const snap = anchorSnap({ x: lead.x2, y: lead.y2 }, cctx);
    if (snap.kind !== 'none') { lead.x2 = snap.x; lead.y2 = snap.y; tail = { x: snap.x, y: snap.y }; }
    if (ctx.setCalloutLastAnchor) ctx.setCalloutLastAnchor(snap);
  }
  const sh = {
    id: opts.id || `co_${Date.now().toString(36)}_${Math.floor(Math.random() * 10000)}`,
    type: 'callout',
    name: opts.name || ctx.t(CALLOUT_LABEL_KEYS[kind]),
    x, y, w, h,
    layerId: opts.layerId || ctx.activeLayerRef || 'l1',
    fill: opts.fill || '#fef3c7',
    stroke: opts.stroke || '#0f172a',
    width: num(opts.width, 2),
    dash: opts.dash || 'solid',
    opacity: num(opts.opacity, 1),
    size: num(opts.size, 14),
    font: opts.font || 'msyh',
    text,
    callout: { kind, text, lead, tail, box },
  };
  if (cx > dims.W || cy > dims.H) { /* still accepted: page-space coordinates remain valid */ }
  ctx.shapesRef.push(sh);
  ctx.selection = [sh];
  ctx.redraw();
  ctx.updatePanels();
  ctx.commitHistory(before);
  return sh;
}

/** Enter inline text editing for a callout (delegates to draw.js text session). */
export function beginEdit(sh, ctx) {
  if (!sh || sh.type !== 'callout' || !ctx || !ctx.startTextEdit) return false;
  ctx.startTextEdit(sh, false);
  return true;
}

/** Translate callout geometry from an original normalized snapshot by dx/dy (drag/move). */
export function translateFrom(sh, orig, dx, dy) {
  const co = orig && orig.lead ? orig : normalizeCallout(sh);
  sh.x = co.lead.x1 + dx;
  sh.y = co.lead.y1 + dy;
  if (!sh.callout || typeof sh.callout !== 'object') sh.callout = {};
  sh.callout.lead = { x1: co.lead.x1 + dx, y1: co.lead.y1 + dy, x2: co.lead.x2 + dx, y2: co.lead.y2 + dy };
  sh.callout.tail = { x: co.tail.x + dx, y: co.tail.y + dy };
  sh.callout.box = { ...co.box, x: co.box.x + dx, y: co.box.y + dy };
  if (sh.callout.kind === 'line' || sh.callout.kind === 'arrow') {
    sh.x = sh.callout.lead.x1; sh.y = sh.callout.lead.y1;
    sh.w = Math.abs(sh.callout.lead.x2 - sh.callout.lead.x1);
    sh.h = Math.abs(sh.callout.lead.y2 - sh.callout.lead.y1);
  } else {
    sh.x = sh.callout.box.x; sh.y = sh.callout.box.y;
    sh.w = sh.callout.box.w; sh.h = sh.callout.box.h;
  }
}

/** Translate callout geometry by dx/dy relative to its current position. */
export function translate(sh, dx, dy) { return translateFrom(sh, normalizeCallout(sh), dx, dy); }

/** Scale callout geometry from oldBox into newBox (used by draw.js resize). */
export function scaleToBox(sh, orig, oldBox, newBox) {
  const co = normalizeCallout(orig);
  const sx = oldBox.w > 1e-6 ? newBox.w / oldBox.w : 1;
  const sy = oldBox.h > 1e-6 ? newBox.h / oldBox.h : 1;
  const tx = (v) => newBox.x + (v - oldBox.x) * sx;
  const ty = (v) => newBox.y + (v - oldBox.y) * sy;
  if (!sh.callout || typeof sh.callout !== 'object') sh.callout = {};
  sh.callout.lead = { x1: tx(co.lead.x1), y1: ty(co.lead.y1), x2: tx(co.lead.x2), y2: ty(co.lead.y2) };
  sh.callout.tail = { x: tx(co.tail.x), y: ty(co.tail.y) };
  sh.callout.box = { ...co.box, x: tx(co.box.x), y: ty(co.box.y), w: Math.max(40, co.box.w * sx), h: Math.max(28, co.box.h * sy) };
  sh.x = co.kind === 'line' || co.kind === 'arrow' ? sh.callout.lead.x1 : sh.callout.box.x;
  sh.y = co.kind === 'line' || co.kind === 'arrow' ? sh.callout.lead.y1 : sh.callout.box.y;
  sh.w = co.kind === 'line' || co.kind === 'arrow' ? Math.abs(sh.callout.lead.x2 - sh.callout.lead.x1) : sh.callout.box.w;
  sh.h = co.kind === 'line' || co.kind === 'arrow' ? Math.abs(sh.callout.lead.y2 - sh.callout.lead.y1) : sh.callout.box.h;
}

/** Mount toolbox callout flyout and global [data-callout] activation (object menu included). */
/** Create the independent callout flyout in the `line` toolbox slot (idempotent). */
export function ensureFlyout(ctx) {
  if (!ctx || !ctx.qs || ctx.qs('.cdr-callout-flyout')) return;
  const host = Array.from(document.querySelectorAll('.cdr-slot'))
    .find((s) => Array.from(s.children || []).some((c) => c.matches && c.matches('.tool-btn[data-tool="line"]')))
    || document.querySelector('.cdr-slot');
  if (!host) return;
  const fly = ctx.h('div', { class: 'cdr-flyout cdr-callout-flyout', hidden: true });
  for (const kind of CALLOUT_KINDS) {
    fly.appendChild(ctx.h('button', {
      class: 'cdr-callout-btn', type: 'button', dataset: { callout: kind },
      title: ctx.t(CALLOUT_LABEL_KEYS[kind]),
      onclick: (e) => {
        e.stopPropagation();
        fly.hidden = true;
        ctx.closeMenu();
        insertCallout(kind, {}, ctx);
      },
    }, CALLOUT_GLYPHS[kind]));
  }
  const toggle = ctx.h('button', {
    class: 'cdr-fly-toggle cdr-callout-fly-toggle', type: 'button',
    title: ctx.t('cdr.callout_flyout'),
    onclick: (e) => {
      e.stopPropagation();
      document.querySelectorAll('.cdr-flyout').forEach((p) => { if (p !== fly) p.hidden = true; });
      fly.hidden = !fly.hidden;
    },
  }, '标▾');
  host.appendChild(toggle);
  host.appendChild(fly);
}

export function mount(ctx) {
  if (!ctx || !ctx.qs) return;
  ctx.ensureCalloutFlyout = () => ensureFlyout(ctx);
  ensureFlyout(ctx);
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-callout]') : null;
    if (btn && !btn.closest('.cdr-callout-flyout')) {
      const kind = btn.dataset.callout;
      if (CALLOUT_KINDS.includes(kind)) {
        e.stopPropagation();
        ctx.closeMenu();
        insertCallout(kind, {}, ctx);
      }
    }
    if (e.target && e.target.closest && !e.target.closest('.cdr-callout-flyout, .cdr-callout-fly-toggle')) {
      const fly = ctx.qs('.cdr-callout-flyout');
      if (fly) fly.hidden = true;
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const fly = ctx.qs('.cdr-callout-flyout');
      if (fly) fly.hidden = true;
    }
  });
}
