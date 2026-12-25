// V5.1 M4 — pure front-end polygon boolean engine (zero new crate).
// Uniform interface: booleanOp(kind, a, b) -> {ok:true, shape} | {ok:false, reason}.

const EPS = 1e-6;
const JITTER = 1e-5;

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function dist(p, q) { return Math.hypot(p[0] - q[0], p[1] - q[1]); }
function lerp(p, q, t) { return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; }

function boxOf(sh) {
  if (sh.type === 'ellipse' && Number.isFinite(sh.cx) && Number.isFinite(sh.rx)) {
    const rx = Math.abs(sh.rx), ry = Math.abs(sh.ry);
    return { x: sh.cx - rx, y: sh.cy - ry, w: rx * 2, h: ry * 2 };
  }
  const x0 = Math.min(sh.x, sh.x + sh.w), x1 = Math.max(sh.x, sh.x + sh.w);
  const y0 = Math.min(sh.y, sh.y + sh.h), y1 = Math.max(sh.y, sh.y + sh.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function regularPoints(sh, sides, inner = 0) {
  const b = boxOf(sh), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const n = clamp(Math.round(Number(sh.n) || Number(sh.sides) || sides), 3, 24);
  const rx = b.w / 2, ry = b.h / 2;
  const out = [];
  for (let i = 0; i < n * (inner > 0 ? 2 : 1); i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / (inner > 0 ? n : (n / 2));
    const r = inner > 0 && i % 2 === 1 ? inner : 1;
    out.push([cx + Math.cos(ang) * rx * r, cy + Math.sin(ang) * ry * r]);
  }
  return out;
}

/** Sample cubic/quadratic Bezier at 0.5px adaptive chord tolerance (max 2000 points). */
function sampleBezier(p0, p1, p2, p3, step = 0.5, out = []) {
  const evalAt = (t) => {
    const u = 1 - t;
    if (!p3) return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
    return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
  };
  const stack = [[0, 1, evalAt(0), evalAt(1)]];
  while (stack.length && out.length < 2000) {
    const [t0, t1, a, b] = stack.pop();
    const tm = (t0 + t1) / 2, m = evalAt(tm);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const flat = Math.hypot(m[0] - (a[0] + b[0]) / 2, m[1] - (a[1] + b[1]) / 2);
    if (chord <= step * 2 && flat <= step / 2) out.push(b);
    else { stack.push([tm, t1, m, b]); stack.push([t0, tm, a, m]); }
  }
  return out;
}

/** Discretize any supported shape into a closed simple polygon. */
export function shapeToPolygon(sh) {
  if (!sh) return null;
  const b = boxOf(sh);
  const T = sh.type;
  if (T === 'ellipse') {
    const pts = [], n = 96;
    const cx = Number.isFinite(sh.cx) ? sh.cx : b.x + b.w / 2;
    const cy = Number.isFinite(sh.cy) ? sh.cy : b.y + b.h / 2;
    const rx = Number.isFinite(sh.rx) ? Math.abs(sh.rx) : b.w / 2;
    const ry = Number.isFinite(sh.ry) ? Math.abs(sh.ry) : b.h / 2;
    for (let i = 0; i < n; i++) {
      const t = (i * 2 * Math.PI) / n;
      pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
    }
    return pts;
  }
  if (T === 'polygon' || T === 'star') return regularPoints(sh, T === 'star' ? (sh.sides || 5) : (sh.sides || 6), T === 'star' ? (sh.inner ?? 0.45) : 0);
  if (T === 'diamond') return [[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]];
  if (T === 'triangle') return [[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  if (T === 'path') {
    const nodes = sh.nodes || (sh.points || []).map((p) => ({ x: p[0], y: p[1], type: 'corner' }));
    if (nodes.length < 3) return null;
    const pts = [[nodes[0].x, nodes[0].y]];
    for (let i = 1; i < nodes.length; i++) {
      const prev = nodes[i - 1], cur = nodes[i];
      const p0 = [prev.x, prev.y], p3 = [cur.x, cur.y];
      if (prev.out || cur.in) {
        const p1 = prev.out ? [prev.x + prev.out[0], prev.y + prev.out[1]] : p0;
        const p2 = cur.in ? [cur.x + cur.in[0], cur.y + cur.in[1]] : p3;
        sampleBezier(p0, p1, p2, p3, 0.5, pts);
      } else pts.push(p3);
    }
    if (sh.closed && nodes.length > 2) {
      const prev = nodes[nodes.length - 1], cur = nodes[0];
      if (prev.out || cur.in) {
        const p1 = prev.out ? [prev.x + prev.out[0], prev.y + prev.out[1]] : [prev.x, prev.y];
        const p2 = cur.in ? [cur.x + cur.in[0], cur.y + cur.in[1]] : [cur.x, cur.y];
        sampleBezier([prev.x, prev.y], p1, p2, [cur.x, cur.y], 0.5, pts);
      }
    }
    return pts.length >= 3 ? pts : null;
  }
  if (['rect', 'roundrect', 'image', 'chart', 'textOnPath'].includes(T)) {
    const r = T === 'roundrect' ? clamp(sh.r ?? 28, 0, Math.min(b.w, b.h) / 2) : 0;
    if (r <= 0.01) return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    const pts = [];
    const corners = [
      [b.x + b.w - r, b.y + r, -Math.PI / 2, 0],
      [b.x + b.w - r, b.y + b.h - r, 0, Math.PI / 2],
      [b.x + r, b.y + b.h - r, Math.PI / 2, Math.PI],
      [b.x + r, b.y + r, Math.PI, 1.5 * Math.PI],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (let k = 0; k <= 8; k++) {
        const a = a0 + ((a1 - a0) * k) / 8;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    }
    return pts;
  }
  return null;
}

export function signedArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Remove duplicate/collinear points, enforce CCW, apply 1e-6 micro-jitter. */
export function normalizePolygon(poly) {
  const clean = [];
  for (const p of poly || []) {
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (!clean.length || dist(clean[clean.length - 1], p) > EPS) clean.push([p[0], p[1]]);
  }
  if (clean.length > 1 && dist(clean[0], clean[clean.length - 1]) <= EPS) clean.pop();
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const a = clean[(i - 1 + clean.length) % clean.length], b = clean[i], c = clean[(i + 1) % clean.length];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cross) > 1e-9 || dist(a, c) < EPS) out.push(b);
  }
  if (signedArea(out) < 0) out.reverse();
  // deterministic 1e-6 jitter to break vertex-on-edge degeneracy
  return out.map((p, i) => [p[0] + JITTER * ((i % 3) - 1), p[1] + JITTER * (((i + 1) % 3) - 1)]);
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function segIntersect(p, q, r, s) {
  const dx1 = q[0] - p[0], dy1 = q[1] - p[1];
  const dx2 = s[0] - r[0], dy2 = s[1] - r[1];
  const den = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r[0] - p[0]) * dy2 - (r[1] - p[1]) * dx2) / den;
  const u = ((r[0] - p[0]) * dy1 - (r[1] - p[1]) * dx1) / den;
  if (t > 1e-7 && t < 1 - 1e-7 && u > 1e-7 && u < 1 - 1e-7) return { t, u, pt: [p[0] + dx1 * t, p[1] + dy1 * t] };
  return null;
}

function allIntersections(a, b) {
  const hits = [];
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const h = segIntersect(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]);
      if (h) hits.push(h);
    }
  }
  return hits;
}

/** Six degenerate guards; returns reason string or null. */
export function detectDegenerate(a, b, op = 'intersect') {
  if (!a || !b || a.length < 3 || b.length < 3 || Math.abs(signedArea(a)) < 1e-4 || Math.abs(signedArea(b)) < 1e-4) return 'zero_area';
  for (const poly of [a, b]) {
    for (const p of poly) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 'non_finite';
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      for (let j = i + 2; j < poly.length; j++) {
        if (i === 0 && j === poly.length - 1) continue;
        const h = segIntersect(p, q, poly[j], poly[(j + 1) % poly.length]);
        if (h) return 'self_intersect';
      }
    }
  }
  const hits = allIntersections(a, b);
  for (const h of hits) {
    for (const poly of [a, b]) {
      for (const v of poly) if (dist(h.pt, v) < 1e-6) return 'coincident_vertex';
    }
  }
  // collinear overlapping edge > 1e-6
  for (const p of a) {
    if (pointOnSegment(p, b) > 1e-6) return 'collinear_overlap';
  }
  for (const p of b) {
    if (pointOnSegment(p, a) > 1e-6) return 'collinear_overlap';
  }
  const aInB = pointInPolygon(a[0], b), bInA = pointInPolygon(b[0], a);
  if (!hits.length && !aInB && !bInA && op !== 'union') return 'no_intersection';
  return null;
}
function pointOnSegment(p, poly) {
  let maxOverlap = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (Math.abs(cross) < 1e-6) {
      const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / Math.max(1e-12, dist(a, b) ** 2);
      if (t > 0.001 && t < 0.999) maxOverlap = Math.max(maxOverlap, dist(a, b));
    }
  }
  return maxOverlap;
}

/** Split a CCW ring at all intersections with `other`, tagging inside/outside midpoints. */
function splitRing(poly, other) {
  const edges = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const ts = [0, 1];
    for (let j = 0; j < other.length; j++) {
      const h = segIntersect(p, q, other[j], other[(j + 1) % other.length]);
      if (h) ts.push(h.t);
    }
    ts.sort((x, y) => x - y);
    for (let k = 0; k < ts.length - 1; k++) {
      if (ts[k + 1] - ts[k] < 1e-7) continue;
      const a = lerp(p, q, ts[k]), b = lerp(p, q, ts[k + 1]);
      if (dist(a, b) < EPS) continue;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      edges.push({ a, b, inside: pointInPolygon(mid, other), src: 'A' });
    }
  }
  return edges;
}

function chainEdges(edges, tol = 1e-3) {
  const used = new Array(edges.length).fill(false);
  const loops = [];
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const loop = [edges[i].a, edges[i].b];
    let tail = edges[i].b;
    for (let guard = 0; guard < edges.length + 2; guard++) {
      let next = -1;
      for (let k = 0; k < edges.length; k++) if (!used[k] && dist(edges[k].a, tail) <= tol) { next = k; break; }
      if (next < 0) break;
      used[next] = true;
      loop.push(edges[next].b);
      tail = edges[next].b;
      if (dist(tail, loop[0]) <= tol) break;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Greiner-Hormann / Weiler-Atherton style sub-edge chaining for union/intersect/subtract/trim. */
export function greinerHormann(polyA, polyB, op) {
  const ea = splitRing(polyA, polyB);
  const eb = splitRing(polyB, polyA);
  const keepA = (e) => (op === 'intersect' || op === 'trim' ? e.inside : !e.inside);
  const keepB = (e) => {
    const insideA = e.inside;
    if (op === 'union') return !insideA;
    if (op === 'intersect' || op === 'trim') return insideA;
    if (op === 'subtract') return insideA;
    return false;
  };
  const selected = ea.filter(keepA);
  for (const e of eb) {
    if (!keepB(e)) continue;
    selected.push(op === 'subtract' ? { a: e.b, b: e.a, inside: e.inside, src: 'B' } : { a: e.a, b: e.b, inside: e.inside, src: 'B' });
  }
  const loops = chainEdges(selected);
  if (!loops.length) return null;
  loops.sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)));
  const best = normalizePolygon(loops[0]);
  if (best.length < 3 || !Number.isFinite(signedArea(best)) || Math.abs(signedArea(best)) < 1e-4) return null;
  return best;
}

/** Convert result polygon into a standard editable `type:'path'` shape. */
export function polygonToPath(poly, style = {}) {
  const pts = poly.map((p) => [Number(p[0].toFixed(3)), Number(p[1].toFixed(3))]);
  const nodes = pts.map(([x, y]) => ({ x, y, type: 'corner' }));
  const sh = {
    type: 'path', points: pts, nodes, closed: true,
    stroke: style.stroke ?? '#0f172a', fill: style.fill ?? '#bfdbfe',
    width: style.width ?? 2, dash: style.dash ?? 'solid', opacity: style.opacity ?? 1,
    layerId: style.layerId ?? 'l1', groupId: style.groupId ?? 0,
    rotate: style.rotate ?? 0, skewX: style.skewX ?? 0, skewY: style.skewY ?? 0,
    name: style.name || '布尔路径',
  };
  if (style.gradient) sh.gradient = JSON.parse(JSON.stringify(style.gradient));
  if (style.shadow) sh.shadow = { ...style.shadow };
  if (style.filterChain) sh.filterChain = JSON.parse(JSON.stringify(style.filterChain));
  return sh;
}

/** Uniform boolean operation interface (degenerate → {ok:false, reason}, inputs untouched). */
export function booleanOp(kind, a, b) {
  if (!['union', 'intersect', 'subtract', 'trim'].includes(kind)) return { ok: false, reason: 'invalid_op' };
  const pa = normalizePolygon(shapeToPolygon(a) || []);
  const pb = normalizePolygon(shapeToPolygon(b) || []);
  const reason = detectDegenerate(pa, pb, kind);
  if (reason) return { ok: false, reason };
  const out = greinerHormann(pa, pb, kind);
  if (!out) return { ok: false, reason: 'empty_result' };
  const style = kind === 'trim' || kind === 'subtract' ? a : (b && (b.layerId || b.z) ? b : a);
  return { ok: true, shape: polygonToPath(out, style) };
}
