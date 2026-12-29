// V6.2 D2: CorelDRAW effect docker — envelope / perspective / contour / extrude.
// Single-source geometry expansion consumed by both drawScene (Canvas) and buildSvg (SVG).
// Fixed computation order: envelope -> perspective -> contour -> extrude.

export const EFFECT_ORDER = ['envelope', 'perspective', 'contour', 'extrude'];
const SUPPORTED_TYPES = new Set([
  'rect', 'roundrect', 'ellipse', 'diamond', 'triangle', 'polygon', 'star',
  'path', 'line', 'arrow', 'darrow',
]);
const HEX_RE = /^#[0-9a-f]{6}$/i;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v))); }
function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function hex(v, fallback = '#334155') { const s = String(v === undefined || v === null ? '' : v).trim(); return HEX_RE.test(s) ? s : fallback; }
function f(v) { return Number(v || 0).toFixed(2); }
function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function dashArr(kind) { return kind === 'dashed' ? [12, 7] : kind === 'dotted' ? [2, 6] : []; }
function svgDash(kind) { return kind === 'dashed' ? ' stroke-dasharray="12 7"' : kind === 'dotted' ? ' stroke-dasharray="2 6"' : ''; }

/** Darken a hex color by `shade` (0.1..1) for extruded side walls. */
function shadeColor(value, shade) {
  const c = hex(value, '#64748b');
  const k = clamp(shade, 0.1, 1);
  const r = Math.round(parseInt(c.slice(1, 3), 16) * k);
  const g = Math.round(parseInt(c.slice(3, 5), 16) * k);
  const b = Math.round(parseInt(c.slice(5, 7), 16) * k);
  return '#' + [r, g, b].map((n) => clamp(n, 0, 255).toString(16).padStart(2, '0')).join('');
}

/** Clamp every effect parameter to its documented range; disabled entries are omitted. */
export function clampEffects(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of EFFECT_ORDER) {
    const e = raw[kind];
    if (!e || typeof e !== 'object' || e.enabled === false) continue;
    if (kind === 'extrude') {
      out.extrude = {
        enabled: true,
        dx: clamp(num(e.dx, 24), -400, 400),
        dy: clamp(num(e.dy, 18), -400, 400),
        steps: Math.round(clamp(num(e.steps, 6), 1, 20)),
        depth: clamp(num(e.depth, 0.35), 0, 1),
        sideShade: clamp(num(e.sideShade, 0.72), 0.1, 1),
      };
    } else if (kind === 'contour') {
      out.contour = {
        enabled: true,
        steps: Math.round(clamp(num(e.steps, 3), 1, 20)),
        offset: clamp(num(e.offset, 8), 1, 80),
        direction: e.direction === 'inner' ? 'inner' : 'outer',
        color: hex(e.color, '#2b6cb0'),
      };
    } else if (kind === 'perspective') {
      const pts = Array.isArray(e.points) && e.points.length === 4
        ? e.points.map((p) => (Array.isArray(p) && p.length >= 2
          ? [clamp(num(p[0], 0), -10000, 10000), clamp(num(p[1], 0), -10000, 10000)]
          : [0, 0]))
        : null;
      out.perspective = {
        enabled: true,
        points: pts,
        skewX: clamp(num(e.skewX, 0), -45, 45),
        skewY: clamp(num(e.skewY, 0), -45, 45),
      };
    } else if (kind === 'envelope') {
      const rows = Math.round(clamp(num(e.rows, 3), 2, 8));
      const cols = Math.round(clamp(num(e.cols, 3), 2, 8));
      const src = Array.isArray(e.points) ? e.points : [];
      const count = (rows + 1) * (cols + 1);
      const points = Array.from({ length: count }, (_, i) => {
        const p = src[i] && typeof src[i] === 'object' ? src[i] : {};
        return { dx: clamp(num(p.dx, 0), -200, 200), dy: clamp(num(p.dy, 0), -200, 200) };
      });
      out.envelope = { enabled: true, rows, cols, points };
    }
  }
  return out;
}

/** Sample a shape's editable nodes / outline into page-coordinate points. */
function sampleShapePoints(sh, ctx) {
  const box = ctx && ctx.boxOf ? ctx.boxOf(sh) : { x: num(sh.x, 0), y: num(sh.y, 0), w: num(sh.w, 100), h: num(sh.h, 100) };
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
    return { points: [[num(sh.x1, box.x), num(sh.y1, box.y)], [num(sh.x2, box.x + box.w), num(sh.y2, box.y + box.h)]], closed: false };
  }
  if (sh.type === 'path') {
    if (Array.isArray(sh.nodes) && sh.nodes.length >= 2) {
      return { points: sh.nodes.map((n) => [num(n.x, box.x), num(n.y, box.y)]), closed: !!sh.closed };
    }
    if (Array.isArray(sh.points) && sh.points.length >= 2) {
      return { points: sh.points.map((p) => [num(p[0], box.x), num(p[1], box.y)]), closed: !!sh.closed };
    }
  }
  if (sh.type === 'polygon' || sh.type === 'star') {
    const pts = ctx && ctx.polygonPoints ? ctx.polygonPoints(sh) : [];
    if (pts.length >= 2) return { points: pts.map((p) => [num(p[0], box.x), num(p[1], box.y)]), closed: true };
  }
  if (sh.type === 'ellipse') {
    const rx = Math.abs(num(sh.rx, box.w / 2)), ry = Math.abs(num(sh.ry, box.h / 2));
    const ecx = num(sh.cx, cx), ecy = num(sh.cy, cy);
    const pts = Array.from({ length: 36 }, (_, i) => {
      const a = (i / 36) * Math.PI * 2;
      return [ecx + Math.cos(a) * rx, ecy + Math.sin(a) * ry];
    });
    return { points: pts, closed: true };
  }
  // rect / roundrect / diamond / triangle / fallback: bounding box corners.
  return {
    points: [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]],
    closed: true,
  };
}

function boundsOf(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

/** Bilinear displacement of shape nodes on an envelope control grid. */
function applyEnvelope(points, box, env) {
  const { rows, cols, points: ctrl } = env;
  const at = (i, j) => ctrl[j * (cols + 1) + i] || { dx: 0, dy: 0 };
  return points.map(([x, y]) => {
    const u = clamp((x - box.x) / box.w, 0, 1) * cols;
    const v = clamp((y - box.y) / box.h, 0, 1) * rows;
    const i0 = Math.min(cols - 1, Math.floor(u)), j0 = Math.min(rows - 1, Math.floor(v));
    const fx = u - i0, fy = v - j0;
    const a = at(i0, j0), b = at(i0 + 1, j0), c = at(i0 + 1, j0 + 1), d = at(i0, j0 + 1);
    const dx = (1 - fx) * (1 - fy) * a.dx + fx * (1 - fy) * b.dx + fx * fy * c.dx + (1 - fx) * fy * d.dx;
    const dy = (1 - fx) * (1 - fy) * a.dy + fx * (1 - fy) * b.dy + fx * fy * c.dy + (1 - fx) * fy * d.dy;
    return [x + dx, y + dy];
  });
}

/** Four-corner projective mapping or X/Y skew of shape nodes. */
function applyPerspective(points, box, per) {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  if (per.points) {
    const [p0, p1, p2, p3] = per.points;
    return points.map(([x, y]) => {
      const u = clamp((x - box.x) / box.w, 0, 1);
      const v = clamp((y - box.y) / box.h, 0, 1);
      const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w11 = u * v, w01 = (1 - u) * v;
      return [
        w00 * p0[0] + w10 * p1[0] + w11 * p2[0] + w01 * p3[0],
        w00 * p0[1] + w10 * p1[1] + w11 * p2[1] + w01 * p3[1],
      ];
    });
  }
  const tx = Math.tan(per.skewX * Math.PI / 180), ty = Math.tan(per.skewY * Math.PI / 180);
  return points.map(([x, y]) => [x + tx * (y - cy), y + ty * (x - cx)]);
}

/**
 * Expand one shape into a deterministic draw-command sequence.
 * Returns an array with `.isPlain`, `.order` and `.applied` metadata.
 * Plain shapes return a single `kind:'base'` command so legacy rendering is 0-change.
 */
export function expand(sh, ctx = null) {
  const eff = clampEffects(sh && sh.effects);
  const applied = EFFECT_ORDER.filter((k) => !!eff[k]);
  const base = { kind: 'base', shape: sh, stage: 'base', zRank: 2, points: null };
  const meta = (arr, isPlain) => {
    arr.isPlain = isPlain;
    arr.order = EFFECT_ORDER.slice();
    arr.applied = applied;
    return arr;
  };
  if (!sh || !applied.length || !SUPPORTED_TYPES.has(sh.type)) return meta([base], true);

  const sampled = sampleShapePoints(sh, ctx);
  const initialBox = boundsOf(sampled.points);
  const fillRaw = ctx && ctx.resolveColor ? ctx.resolveColor(sh, 'fill') : sh.fill;
  const strokeRaw = ctx && ctx.resolveColor ? ctx.resolveColor(sh, 'stroke') : sh.stroke;
  const fillCol = fillRaw && fillRaw !== 'none' && fillRaw !== 'pattern' ? hex(fillRaw, '#bfdbfe') : 'none';
  const strokeCol = strokeRaw && strokeRaw !== 'none' ? hex(strokeRaw, '#0f172a') : '';
  const strokeWidth = Math.max(0.5, num(sh.width, 1));
  const opacity = clamp(num(sh.opacity, 1), 0.05, 1);
  const dash = dashArr(sh.dash);

  // 1 -> 2: geometry deformation (envelope then perspective)
  let pts = sampled.points;
  let stage = 'base';
  if (eff.envelope) { pts = applyEnvelope(pts, initialBox, eff.envelope); stage = 'envelope'; }
  if (eff.perspective) { pts = applyPerspective(pts, initialBox, eff.perspective); stage = 'perspective'; }

  const cmds = [{
    kind: 'path', stage, role: 'base', points: pts, closed: sampled.closed,
    fill: sampled.closed ? fillCol : 'none', stroke: strokeCol, strokeWidth,
    opacity, dash, zRank: 2,
  }];

  // 3: concentric contour rings (computed after deformation)
  if (eff.contour) {
    const c = eff.contour;
    const b = boundsOf(pts);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const radius = Math.max(20, Math.max(
      ...pts.map(([x, y]) => Math.hypot(x - cx, y - cy)),
    ));
    const sign = c.direction === 'inner' ? -1 : 1;
    for (let i = 1; i <= c.steps; i++) {
      const scale = clamp(1 + sign * (c.offset * i) / radius, 0.04, 5);
      cmds.push({
        kind: 'path', stage: 'contour', role: 'contour',
        points: pts.map(([x, y]) => [cx + (x - cx) * scale, cy + (y - cy) * scale]),
        closed: sampled.closed, fill: 'none', stroke: c.color,
        strokeWidth, opacity, dash: [], zRank: 3,
      });
    }
  }

  // 4: extruded side walls (deepest first, painted behind base)
  if (eff.extrude) {
    const e = eff.extrude;
    const wall = shadeColor(fillCol === 'none' ? '#64748b' : fillCol, e.sideShade);
    for (let i = e.steps; i >= 1; i--) {
      const k = (i / e.steps) * (0.6 + 0.4 * e.depth);
      cmds.push({
        kind: 'path', stage: 'extrude', role: 'extrude',
        points: pts.map(([x, y]) => [x + e.dx * k, y + e.dy * k]),
        closed: true, fill: wall, stroke: strokeCol ? shadeColor(strokeCol, e.sideShade) : '',
        strokeWidth, opacity, dash: [], zRank: 0,
      });
    }
  }
  return meta(cmds, false);
}

/** Canvas single-source renderer for an expanded effect command. */
export function drawEffectCommand(c, cmd) {
  if (!c || !cmd || cmd.kind !== 'path' || !Array.isArray(cmd.points) || cmd.points.length < 2) return;
  c.save();
  c.globalAlpha = clamp(num(cmd.opacity, 1), 0.05, 1);
  c.lineWidth = Math.max(0.5, num(cmd.strokeWidth, 1));
  c.setLineDash(Array.isArray(cmd.dash) ? cmd.dash : []);
  c.beginPath();
  c.moveTo(cmd.points[0][0], cmd.points[0][1]);
  for (let i = 1; i < cmd.points.length; i++) c.lineTo(cmd.points[i][0], cmd.points[i][1]);
  if (cmd.closed) c.closePath();
  if (cmd.fill && cmd.fill !== 'none') { c.fillStyle = cmd.fill; c.fill(); }
  if (cmd.stroke) { c.strokeStyle = cmd.stroke; c.stroke(); }
  c.restore();
}

/** SVG single-source renderer for an expanded effect command. */
export function effectCommandSvg(cmd) {
  if (!cmd || cmd.kind !== 'path' || !Array.isArray(cmd.points) || cmd.points.length < 2) return '';
  const tag = cmd.closed ? 'polygon' : 'polyline';
  const pts = cmd.points.map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
  const fill = cmd.fill && cmd.fill !== 'none' ? esc(cmd.fill) : 'none';
  const stroke = cmd.stroke ? esc(cmd.stroke) : 'none';
  const op = num(cmd.opacity, 1) < 0.999 ? ` opacity="${f(num(cmd.opacity, 1))}"` : '';
  return `<${tag} points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${f(Math.max(0.5, num(cmd.strokeWidth, 1)))}"${svgDash(cmd.dash && cmd.dash.length ? (cmd.dash.length === 2 && cmd.dash[0] === 12 ? 'dashed' : 'dotted') : 'solid')}${op}/>`;
}

/** Set or disable one effect on the primary selection (one undo step). */
export function setEffectEx(kind, params, ctx) {
  if (!ctx) return false;
  if (!EFFECT_ORDER.includes(kind)) return false;
  const sh = ctx.primary && ctx.primary();
  if (!sh || !SUPPORTED_TYPES.has(sh.type)) { ctx.flash(ctx.t('cdr.effect_unsupported'), true); return false; }
  const before = ctx.snapshot();
  const fx = sh.effects && typeof sh.effects === 'object' ? { ...sh.effects } : {};
  if (params === null || params === false || params === undefined) {
    delete fx[kind];
  } else {
    const merged = Object.assign({}, fx[kind], params && typeof params === 'object' ? params : {});
    merged.enabled = params.enabled !== false;
    const clamped = clampEffects({ [kind]: merged });
    if (clamped[kind]) fx[kind] = clamped[kind];
    else delete fx[kind];
  }
  if (Object.keys(fx).length) sh.effects = fx;
  else delete sh.effects;
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Clear all four effects on the primary selection (one undo step). */
export function clearEffects(ctx) {
  if (!ctx) return false;
  const sh = ctx.primary && ctx.primary();
  if (!sh) return false;
  const before = ctx.snapshot();
  delete sh.effects;
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Read-only echo of the primary selection's effects object. */
export function shapeEffects(ctx) {
  const sh = ctx && ctx.primary && ctx.primary();
  return sh && sh.effects ? JSON.parse(JSON.stringify(sh.effects)) : {};
}

/** Echo the active shape's effect parameters into the four docker folds. */
export function syncPanels(ctx) {
  if (!ctx || !ctx.qs) return;
  const sh = ctx.primary && ctx.primary();
  const fx = sh && sh.effects ? clampEffects(sh.effects) : {};
  const ok = !!(sh && SUPPORTED_TYPES.has(sh.type));
  const folds = document.querySelectorAll('.v62-effect-fold');
  for (const fold of folds) {
    const kind = fold.dataset.effect;
    const on = ctx.qs(`#v62-fx-${kind}-on`);
    const clear = ctx.qs(`#v62-fx-${kind}-clear`);
    if (on) { on.disabled = !ok; on.checked = !!fx[kind]; }
    if (clear) clear.disabled = !ok || !fx[kind];
  }
  const setVal = (sel, val) => {
    const el = ctx.qs(sel);
    if (el && document.activeElement !== el && val !== undefined) el.value = String(val);
  };
  const e = fx.extrude, c = fx.contour, p = fx.perspective, env = fx.envelope;
  setVal('#v62-fx-extrude-dx', e ? e.dx : 24);
  setVal('#v62-fx-extrude-dy', e ? e.dy : 18);
  setVal('#v62-fx-extrude-steps', e ? e.steps : 6);
  setVal('#v62-fx-extrude-depth', e ? e.depth : 0.35);
  setVal('#v62-fx-extrude-shade', e ? e.sideShade : 0.72);
  setVal('#v62-fx-contour-steps', c ? c.steps : 3);
  setVal('#v62-fx-contour-offset', c ? c.offset : 8);
  setVal('#v62-fx-contour-dir', c ? c.direction : 'outer');
  setVal('#v62-fx-contour-color', c ? c.color : '#2b6cb0');
  setVal('#v62-fx-perspective-skewx', p ? p.skewX : 0);
  setVal('#v62-fx-perspective-skewy', p ? p.skewY : 0);
  setVal('#v62-fx-envelope-rows', env ? env.rows : 3);
  setVal('#v62-fx-envelope-cols', env ? env.cols : 3);
  drawEnvelopeGrid(ctx, env);
}

/** Small interactive envelope control-point grid (drag to deform nodes). */
function drawEnvelopeGrid(ctx, env) {
  const cv = ctx.qs('#v62-envelope-grid');
  if (!cv) return;
  const g = cv.getContext('2d');
  if (!g) return;
  const w = cv.width, h = cv.height;
  const rows = env ? env.rows : 3, cols = env ? env.cols : 3;
  const pts = env ? env.points : [];
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#1e293b'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(148,163,184,.45)'; g.lineWidth = 1;
  for (let i = 0; i <= cols; i++) {
    const x = 12 + (i / cols) * (w - 24);
    g.beginPath(); g.moveTo(x, 10); g.lineTo(x, h - 10); g.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = 10 + (j / rows) * (h - 20);
    g.beginPath(); g.moveTo(12, y); g.lineTo(w - 12, y); g.stroke();
  }
  g.fillStyle = '#38bdf8';
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const p = pts[j * (cols + 1) + i] || { dx: 0, dy: 0 };
      const x = 12 + (i / cols) * (w - 24) + p.dx * 0.25;
      const y = 10 + (j / rows) * (h - 20) + p.dy * 0.25;
      g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
    }
  }
}

/** Bind fold enable/param/clear inputs and envelope grid dragging. */
export function mount(ctx) {
  if (!ctx || !ctx.qs) return;
  window.__cdrEffectsCtx = ctx;
  const fields = {
    envelope: { rows: '#v62-fx-envelope-rows', cols: '#v62-fx-envelope-cols' },
    perspective: { skewX: '#v62-fx-perspective-skewx', skewY: '#v62-fx-perspective-skewy' },
    contour: { steps: '#v62-fx-contour-steps', offset: '#v62-fx-contour-offset', direction: '#v62-fx-contour-dir', color: '#v62-fx-contour-color' },
    extrude: { dx: '#v62-fx-extrude-dx', dy: '#v62-fx-extrude-dy', steps: '#v62-fx-extrude-steps', depth: '#v62-fx-extrude-depth', sideShade: '#v62-fx-extrude-shade' },
  };
  for (const kind of EFFECT_ORDER) {
    const on = ctx.qs(`#v62-fx-${kind}-on`);
    const clr = ctx.qs(`#v62-fx-${kind}-clear`);
    if (on) on.addEventListener('change', () => {
      if (on.checked) {
        const params = {};
        for (const [k, sel] of Object.entries(fields[kind])) {
          const el = ctx.qs(sel);
          if (el) params[k] = el.type === 'number' ? Number(el.value) : el.value;
        }
        setEffectEx(kind, params, ctx);
      } else setEffectEx(kind, null, ctx);
    });
    if (clr) clr.addEventListener('click', () => setEffectEx(kind, null, ctx));
    for (const [k, sel] of Object.entries(fields[kind])) {
      const el = ctx.qs(sel);
      if (!el) continue;
      el.addEventListener('change', () => {
        const params = { [k]: el.type === 'number' ? Number(el.value) : el.value };
        setEffectEx(kind, params, ctx);
      });
    }
  }
  const cv = ctx.qs('#v62-envelope-grid');
  if (cv) {
    let dragging = null;
    const pointAt = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (cv.width / Math.max(1, r.width)),
        y: (e.clientY - r.top) * (cv.height / Math.max(1, r.height)) };
    };
    cv.addEventListener('pointerdown', (e) => {
      const sh = ctx.primary && ctx.primary();
      if (!sh || !SUPPORTED_TYPES.has(sh.type)) return;
      const fx = clampEffects(sh.effects);
      const env = fx.envelope || { enabled: true, rows: 3, cols: 3, points: [] };
      const p = pointAt(e);
      const rows = env.rows, cols = env.cols;
      let best = -1, bestD = 14;
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const idx = j * (cols + 1) + i;
          const c = env.points[idx] || { dx: 0, dy: 0 };
          const gx = 12 + (i / cols) * (cv.width - 24) + c.dx * 0.25;
          const gy = 10 + (j / rows) * (cv.height - 20) + c.dy * 0.25;
          const d = Math.hypot(p.x - gx, p.y - gy);
          if (d < bestD) { bestD = d; best = idx; }
        }
      }
      if (best >= 0) { dragging = { idx: best, start: p, env }; cv.setPointerCapture(e.pointerId); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const p = pointAt(e);
      const pts = dragging.env.points.map((q) => ({ dx: q.dx, dy: q.dy }));
      const prev = pts[dragging.idx] || { dx: 0, dy: 0 };
      pts[dragging.idx] = {
        dx: clamp(prev.dx + (p.x - dragging.start.x) / 0.25, -200, 200),
        dy: clamp(prev.dy + (p.y - dragging.start.y) / 0.25, -200, 200),
      };
      dragging.start = p;
      dragging.env.points = pts;
      setEffectEx('envelope', dragging.env, ctx);
    });
    const done = () => { dragging = null; };
    cv.addEventListener('pointerup', done);
    cv.addEventListener('pointercancel', done);
  }
  syncPanels(ctx);
}
