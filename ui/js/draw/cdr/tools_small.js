// V6.0 D8: crop / zoom / pan / freehand / polyline / transparency / interactive-fill.
// Document-changing tools commit exactly one undo step; zoom/pan never touch the document.

export function isSmallAction(type) {
  return ['crop-rect', 'zoom-rect', 'pan', 'freehand', 'polyline', 'transparency', 'interactive-fill'].includes(type);
}

function rectOf(start, cur) {
  return { x: Math.min(start.x, cur.x), y: Math.min(start.y, cur.y),
    w: Math.abs(cur.x - start.x), h: Math.abs(cur.y - start.y) };
}

function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w), bt = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, bt - y) };
}

function contains(outer, inner) {
  return inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01
    && inner.x + inner.w <= outer.x + outer.w + 0.01
    && inner.y + inner.h <= outer.y + outer.h + 0.01;
}

/** Crop the document to a page-space rectangle (single undo step). */
export function cropTo(ctx, rect) {
  const r = rect && Number.isFinite(Number(rect.w)) && Number.isFinite(Number(rect.h))
    ? { x: Number(rect.x) || 0, y: Number(rect.y) || 0, w: Math.max(1, Number(rect.w)), h: Math.max(1, Number(rect.h)) }
    : null;
  if (!r) return false;
  const before = ctx.snapshot();
  const kept = [];
  for (const sh of ctx.shapesRef) {
    if (!ctx.isEditable(sh)) { kept.push(sh); continue; }
    const b = ctx.boxOf(sh);
    if (!b || !ctx.rectsOverlap(b, r)) continue; // fully outside → delete
    if (contains(r, b)) { kept.push(sh); continue; } // fully inside → keep
    const inter = intersect(b, r);
    if (inter.w < 1 || inter.h < 1) continue;
    if ((sh.type === 'path' || sh.type === 'polygon' || sh.type === 'star') && (Array.isArray(sh.nodes) || Array.isArray(sh.points))) {
      if (Array.isArray(sh.nodes)) {
        sh.nodes = sh.nodes.filter((n) => n.x >= r.x && n.x <= r.x + r.w && n.y >= r.y && n.y <= r.y + r.h);
        if (sh.nodes.length >= 2) {
          sh.closed = true;
          ctx.syncPoints(sh);
          kept.push(sh);
        }
      } else {
        sh.points = sh.points.filter((pt) => pt[0] >= r.x && pt[0] <= r.x + r.w && pt[1] >= r.y && pt[1] <= r.y + r.h);
        if (sh.points.length >= 2) { sh.closed = true; kept.push(sh); }
      }
      continue;
    }
    ctx.scaleShapeToBox(sh, b, inter);
    kept.push(sh);
  }
  ctx.shapesRef.length = 0;
  ctx.shapesRef.push(...kept);
  ctx.selection = [];
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  return true;
}

/** Handle pointerdown for the 7 V6.0 tools; returns true if consumed. */
export function startSmallTool(ctx, e, p) {
  const tool = ctx.tool;
  const setAction = ctx.setAction;
  const capture = () => { try { ctx.canvasRef.setPointerCapture(e.pointerId); } catch { /* ignore */ } };
  if (tool === 'crop') {
    setAction({ type: 'crop-rect', start: { ...p }, cur: { ...p } });
    capture();
    return true;
  }
  if (tool === 'zoom') {
    if (e.altKey || e.button === 2) { ctx.setZoom(ctx.zoom * 0.8); return true; }
    setAction({ type: 'zoom-rect', start: { ...p }, cur: { ...p }, clientX: e.clientX, clientY: e.clientY });
    capture();
    return true;
  }
  if (tool === 'pan') {
    const stage = ctx.stageRef;
    setAction({ type: 'pan', sx: e.clientX, sy: e.clientY, sl: stage ? stage.scrollLeft : 0, st: stage ? stage.scrollTop : 0 });
    capture();
    return true;
  }
  if (tool === 'freehand') {
    setAction({ type: 'freehand', pts: [[p.x, p.y]], before: ctx.snapshot() });
    capture();
    return true;
  }
  if (tool === 'polyline') {
    const a = ctx.actionRef;
    if (a && a.type === 'polyline') {
      a.pts.push([p.x, p.y]);
      ctx.redraw();
    } else {
      setAction({ type: 'polyline', pts: [[p.x, p.y]], before: ctx.snapshot() });
    }
    return true;
  }
  if (tool === 'transparency') {
    setAction({ type: 'transparency', x0: p.x, before: ctx.snapshot(), items: ctx.editableSelection(), changed: false });
    capture();
    return true;
  }
  if (tool === 'fill') {
    const items = ctx.editableSelection();
    if (items.some((s) => s.fill === 'pattern' || s.patternOn)) {
      ctx.flash(ctx.t('cdr.fill_pattern_conflict'), true);
      return true;
    }
    setAction({ type: 'interactive-fill', from: { ...p }, before: ctx.snapshot(), items, changed: false });
    capture();
    return true;
  }
  return false;
}

/** Handle pointermove for the 7 V6.0 tools; returns true if consumed. */
export function moveSmallTool(ctx, e, p) {
  const a = ctx.actionRef;
  if (!a) return false;
  if (a.type === 'crop-rect' || a.type === 'zoom-rect') {
    a.cur = { ...p };
    ctx.setMarquee(rectOf(a.start, a.cur));
    ctx.redraw();
    return true;
  }
  if (a.type === 'pan') {
    const stage = ctx.stageRef;
    if (stage) {
      stage.scrollLeft = a.sl - (e.clientX - a.sx);
      stage.scrollTop = a.st - (e.clientY - a.sy);
    }
    return true;
  }
  if (a.type === 'freehand') {
    const last = a.pts[a.pts.length - 1];
    if (Math.hypot(p.x - last[0], p.y - last[1]) >= 2) {
      a.pts.push([p.x, p.y]);
      ctx.redraw();
    }
    return true;
  }
  if (a.type === 'polyline') { ctx.redraw(); return true; }
  if (a.type === 'transparency') {
    const v = ctx.clamp(100 - (p.x - a.x0), 0, 100) / 100;
    if (a.items.length) {
      for (const sh of a.items) sh.opacity = v;
    } else ctx.styleRef.opacity = v;
    a.changed = true;
    ctx.redraw(); ctx.updatePanels();
    return true;
  }
  if (a.type === 'interactive-fill') {
    const g = {
      from: ctx.styleRef.fill && ctx.styleRef.fill !== 'none' ? ctx.styleRef.fill : '#bfdbfe',
      to: ctx.styleRef.stroke && ctx.styleRef.stroke !== 'none' ? ctx.styleRef.stroke : '#2563eb',
      angle: ((Math.round(Math.atan2(p.y - a.from.y, p.x - a.from.x) * 180 / Math.PI) % 360) + 360) % 360,
    };
    ctx.styleRef.gradient = g;
    if (a.items.length) {
      for (const sh of a.items) {
        if (ctx.canFillShape(sh)) {
          if (sh.fill === 'none') sh.fill = g.from;
          sh.gradient = { ...g };
        }
      }
    }
    a.changed = true;
    ctx.redraw();
    return true;
  }
  return false;
}

function commitPath(ctx, pts) {
  if (pts.length < 2) return false;
  const before = ctx.snapshot();
  const sh = {
    type: 'path', points: pts.map((pt) => [pt[0], pt[1]]), closed: false,
    stroke: ctx.styleRef.stroke === 'none' ? '#0f172a' : ctx.styleRef.stroke,
    width: ctx.styleRef.width || 3, dash: ctx.styleRef.dash || 'solid',
    opacity: ctx.styleRef.opacity === undefined ? 1 : ctx.styleRef.opacity,
    layerId: ctx.activeLayerRef,
  };
  ctx.shapesRef.push(sh);
  ctx.selection = [sh];
  ctx.commitHistory(before);
  ctx.redraw(); ctx.updatePanels();
  return true;
}

/** Finish a polyline session (dblclick / Enter / Esc). */
export function finishPolyline(ctx) {
  const a = ctx.actionRef;
  if (!a || a.type !== 'polyline') return false;
  ctx.setAction(null);
  return commitPath(ctx, a.pts);
}

/** Handle pointerup for the 7 V6.0 tools; returns true if consumed. */
export function endSmallTool(ctx, e) {
  const a = ctx.actionRef;
  if (!a) return false;
  if (!['crop-rect', 'zoom-rect', 'pan', 'freehand', 'polyline', 'transparency', 'interactive-fill'].includes(a.type)) return false;
  ctx.setAction(null);
  if (a.type === 'crop-rect') {
    const r = ctx.marqueeRef;
    ctx.setMarquee(null);
    if (r && r.w >= 4 && r.h >= 4) cropTo(ctx, r);
    else { ctx.flash(ctx.t('cdr.crop_invalid')); ctx.redraw(); }
    return true;
  }
  if (a.type === 'zoom-rect') {
    const r = ctx.marqueeRef;
    ctx.setMarquee(null);
    if (r && r.w >= 8 && r.h >= 8) {
      const factor = Math.min(ctx.dimensions.W / r.w, ctx.dimensions.H / r.h);
      ctx.setZoom(ctx.clamp(ctx.zoom * factor, 0.25, 4));
    } else ctx.setZoom(ctx.zoom * 1.25);
    ctx.redraw();
    return true;
  }
  if (a.type === 'pan') { ctx.redraw(); return true; }
  if (a.type === 'freehand') { commitPath(ctx, a.pts); return true; }
  if (a.type === 'polyline') { ctx.setAction(a); return false; }
  if (a.type === 'transparency' || a.type === 'interactive-fill') {
    if (a.changed) ctx.commitHistory(a.before);
    ctx.redraw(); ctx.updatePanels();
    return true;
  }
  return false;
}

export function mount(ctx) {
  // Dispatched from draw.js pointer state machine.
}
