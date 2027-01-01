// V6.5 B2: CorelDRAW 11 property-bar tool groups + single-source corner/arc geometry.
// Pure rendering + event delegation: all document state lives in draw.js (ctx).

/** Ordered match list; first match whose state equals the visible .cdr-props state wins. */
export const PROP_GROUP_SPEC = [
  { id: 'pick-empty', state: 'pick', match: (c) => (c.tool === 'select' || c.tool === 'pan') && c.selection.length === 0 },
  { id: 'zoom', state: 'pick', match: (c) => c.tool === 'zoom' || c.tool === 'pan' },
  { id: 'node', state: 'single', match: (c) => c.tool === 'node' && !!c.nodeModeRef },
  { id: 'rect', state: 'single', match: (c) => ['rect', 'roundrect'].includes(c.tool) || ['rect', 'roundrect'].includes(c.selection[0] && c.selection[0].type) },
  { id: 'ellipse', state: 'single', match: (c) => c.tool === 'ellipse' || (c.selection[0] && c.selection[0].type === 'ellipse') },
  { id: 'polygon', state: 'single', match: (c) => ['polygon', 'star', 'diamond', 'triangle'].includes(c.tool)
    || ['polygon', 'star', 'diamond', 'triangle'].includes(c.selection[0] && c.selection[0].type) },
  { id: 'table', state: 'single', match: (c) => c.tool === 'table' || (c.selection[0] && c.selection[0].type === 'table') },
  { id: 'freehand', state: 'single', match: (c) => ['freehand', 'polyline', 'pen', 'line', 'arrow', 'darrow'].includes(c.tool) },
  { id: 'object', state: 'single', match: (c) => c.selection.length === 1 },
  { id: 'multi', state: 'multi', match: (c) => c.selection.length > 1 },
  { id: 'text', state: 'text', match: (c) => c.tool === 'text' || (c.selection[0] && ['text', 'textOnPath'].includes(c.selection[0].type)) },
];

const f = (n) => Number((Number(n) || 0).toFixed(3));

/** Single-source SVG path d for rectangular corner variants (Canvas uses new Path2D(d)). */
export function cornerPath(b, sh) {
  const x = f(b.x), y = f(b.y), w = Math.max(0.1, f(b.w)), h = Math.max(0.1, f(b.h));
  const r = Math.max(0, Math.min(Number(sh && sh.r !== undefined ? sh.r : 28), w / 2, h / 2));
  const kind = (sh && sh.cornerType) || 'round';
  if (kind === 'none' || r <= 0) return `M ${x} ${y} L ${f(x + w)} ${y} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z`;
  if (kind === 'bevel') {
    return `M ${f(x + r)} ${y} L ${f(x + w - r)} ${y} L ${f(x + w)} ${f(y + r)} `
      + `L ${f(x + w)} ${f(y + h - r)} L ${f(x + w - r)} ${f(y + h)} `
      + `L ${f(x + r)} ${f(y + h)} L ${x} ${f(y + h - r)} L ${x} ${f(y + r)} Z`;
  }
  if (kind === 'scallop') {
    // Inward quarter-circle scallops (CorelDRAW 扇形角).
    const q = r * 0.5522847498;
    return `M ${f(x + r)} ${y} `
      + `Q ${f(x + r)} ${f(y + r)} ${f(x + r + q * 0.25)} ${f(y + r)} `
      + `L ${f(x + w - r)} ${f(y + r)} `
      + `Q ${f(x + w - r)} ${f(y + r)} ${f(x + w - r)} ${f(y + r + q * 0.25)} `
      + `L ${f(x + w - r)} ${f(y + h - r)} `
      + `Q ${f(x + w - r)} ${f(y + h - r)} ${f(x + w - r - q * 0.25)} ${f(y + h - r)} `
      + `L ${f(x + r)} ${f(y + h - r)} `
      + `Q ${f(x + r)} ${f(y + h - r)} ${f(x + r)} ${f(y + h - r - q * 0.25)} Z`;
  }
  return `M ${f(x + r)} ${y} L ${f(x + w - r)} ${y} Q ${f(x + w)} ${y} ${f(x + w)} ${f(y + r)} `
    + `L ${f(x + w)} ${f(y + h - r)} Q ${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)} `
    + `L ${f(x + r)} ${f(y + h)} Q ${x} ${f(y + h)} ${x} ${f(y + h - r)} `
    + `L ${x} ${f(y + r)} Q ${x} ${y} ${f(x + r)} ${y} Z`;
}

/** Single-source SVG path d for ellipse pie / arc variants. */
export function ellipseArcPath(sh) {
  const cx = f(sh.cx), cy = f(sh.cy), rx = Math.max(0.1, f(Math.abs(sh.rx))), ry = Math.max(0.1, f(Math.abs(sh.ry)));
  const kind = (sh && sh.pieType) || 'full';
  const a0 = ((Number(sh && sh.arcStart !== undefined ? sh.arcStart : 0) || 0) * Math.PI) / 180;
  const a1 = ((Number(sh && sh.arcEnd !== undefined ? sh.arcEnd : 90) || 0) * Math.PI) / 180;
  const pt = (a) => [f(cx + rx * Math.cos(a)), f(cy + ry * Math.sin(a))];
  if (kind === 'full' || Math.abs(a1 - a0) >= Math.PI * 2 - 1e-4) {
    return `M ${f(cx - rx)} ${f(cy)} A ${rx} ${ry} 0 1 0 ${f(cx + rx)} ${f(cy)} `
      + `A ${rx} ${ry} 0 1 0 ${f(cx - rx)} ${f(cy)} Z`;
  }
  const [sx, sy] = pt(a0), [ex, ey] = pt(a1);
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
  const sweep = a1 >= a0 ? 1 : 0;
  const arc = `A ${rx} ${ry} 0 ${large} ${sweep} ${ex} ${ey}`;
  if (kind === 'arc') return `M ${sx} ${sy} ${arc}`;
  return `M ${f(cx)} ${f(cy)} L ${sx} ${sy} ${arc} Z`;
}

/** Compute exactly one visible .v65-prop-group[data-toolgroup] for the current state. */
export function syncGroups(ctx) {
  const groups = Array.from(document.querySelectorAll('.v65-prop-group[data-toolgroup]'));
  const visibleState = Array.from(document.querySelectorAll('.cdr-props[data-state]'))
    .find((p) => !p.hidden);
  const state = visibleState ? visibleState.dataset.state : 'pick';
  const hit = PROP_GROUP_SPEC.find((g) => g.state === state && g.match(ctx))
    || PROP_GROUP_SPEC.find((g) => g.state === state);
  for (const g of groups) g.hidden = g.dataset.toolgroup !== (hit ? hit.id : '');
  if (hit && hit.id === 'pick-empty') {
    const unit = ctx.qs('#v65-pb-page-unit');
    if (unit && document.activeElement !== unit) unit.value = ctx.dimensions.unit;
    const z = ctx.qs('#cdr-prop-zoom');
    if (z && document.activeElement !== z) z.value = String(Math.round(ctx.zoom * 100) / 100);
  }
  return hit ? hit.id : null;
}

/** Single atomic document mutation template: snapshot -> mutate -> commitHistory. */
function writeProp(ctx, field, value, mutateExtra = null) {
  const items = ctx.editableSelection ? ctx.editableSelection() : [];
  if (!items.length) {
    ctx.styleRef[field] = value;
    if (mutateExtra) mutateExtra(null, value);
    ctx.flash(ctx.t('cdr.v65_style_saved'));
    ctx.updatePanels();
    return false;
  }
  const before = ctx.snapshot();
  for (const sh of items) {
    sh[field] = value;
    if (mutateExtra) mutateExtra(sh, value);
  }
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  ctx.updateColorChips();
  return true;
}

function num(el, fallback = 0) {
  const v = Number(el && el.value);
  return Number.isFinite(v) ? v : fallback;
}

function readAct(el) {
  const btn = el.closest('[data-act]');
  return btn ? btn.dataset.act : '';
}

/** Delegate all grouped property-bar controls to real ctx state. */
export function mount(ctx) {
  const bar = document.querySelector('.draw-propertybar');
  if (!bar) return;
  bar.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || !el.closest('.v65-prop-group')) return;
    const act = el.dataset.act;
    const t = ctx.t;
    switch (act) {
      case 'v65-pb-fitpage': ctx.fitView(); break;
      case 'v65-pb-snap': ctx.toggleSnap(); ctx.flash(t('cdr.v65_snap_toggled')); break;
      case 'v65-obj-opacity': {
        const inp = ctx.qs('#v65-obj-opacity');
        const v = ctx.clamp(num(inp, 100), 0, 100) / 100;
        writeProp(ctx, 'opacity', v);
        break;
      }
      case 'v65-obj-outline': ctx.openOutlinePen(); break;
      case 'v65-obj-fill': ctx.openFillDialog('uniform'); break;
      case 'v65-obj-copyprops': ctx.openCopyProps(); break;
      case 'v65-obj-align': ctx.switchDocker('align'); break;
      case 'v65-obj-transform': ctx.switchDocker('transform'); break;
      case 'v65-multi-distribute': ctx.distributeSelection('h'); break;
      case 'v65-multi-align': ctx.switchDocker('align'); break;
      case 'v65-multi-transform': ctx.switchDocker('transform'); break;
      case 'v65-node-cusp':
      case 'v65-node-smooth':
      case 'v65-node-symmetric':
        ctx.setNodeSmooth(act === 'v65-node-cusp' ? 'cusp' : act === 'v65-node-smooth' ? 'smooth' : 'symmetric');
        break;
      case 'v65-node-insert': ctx.insertNode(); break;
      case 'v65-node-delete': ctx.deleteNode(); break;
      case 'v65-node-close': ctx.closePath(); break;
      case 'v65-node-reverse': ctx.reversePath(); break;
      case 'v65-rect-radius': {
        const inp = ctx.qs('#v65-rect-radius');
        writeProp(ctx, 'r', ctx.clamp(num(inp, 28), 0, 400));
        break;
      }
      case 'v65-ellipse-start': {
        const inp = ctx.qs('#v65-ellipse-start');
        writeProp(ctx, 'arcStart', ((num(inp, 0) % 360) + 360) % 360);
        break;
      }
      case 'v65-ellipse-end': {
        const inp = ctx.qs('#v65-ellipse-end');
        writeProp(ctx, 'arcEnd', ((num(inp, 90) % 360) + 360) % 360);
        break;
      }
      case 'v65-tp-bold': {
        const cur = !!(ctx.styleRef.bold);
        const next = !cur;
        ctx.styleRef.bold = next;
        writeProp(ctx, 'bold', next, (sh) => { if (sh) sh.bold = next; });
        break;
      }
      case 'v65-tp-italic': {
        const next = !ctx.styleRef.italic;
        ctx.styleRef.italic = next;
        writeProp(ctx, 'italic', next, (sh) => { if (sh) sh.italic = next; });
        break;
      }
      case 'v65-tp-underline': {
        const next = !ctx.styleRef.underline;
        ctx.styleRef.underline = next;
        writeProp(ctx, 'underline', next, (sh) => { if (sh) sh.underline = next; });
        ctx.flash(t('cdr.v65_applied'));
        break;
      }
      case 'v65-tp-vertical': {
        const next = !ctx.styleRef.vertical;
        ctx.styleRef.vertical = next;
        writeProp(ctx, 'vertical', next);
        break;
      }
      case 'v65-tp-fitpath': ctx.insertTextOnPath(); break;
      case 'v65-fh-smooth': {
        const next = !ctx.styleRef.smooth;
        ctx.styleRef.smooth = next;
        writeProp(ctx, 'smooth', next);
        break;
      }
      case 'v65-fh-autoclose': {
        const next = !ctx.styleRef.autoClose;
        ctx.styleRef.autoClose = next;
        writeProp(ctx, 'autoClose', next);
        break;
      }
      case 'v65-fh-width': {
        const inp = ctx.qs('#v65-fh-width');
        writeProp(ctx, 'width', ctx.clamp(num(inp, 3), 0.25, 100));
        break;
      }
      case 'v65-zoom-pct': {
        const inp = ctx.qs('#v65-zoom-pct');
        ctx.setZoom(ctx.clamp(num(inp, 100) / 100, 0.1, 8));
        break;
      }
      case 'v65-zoom-fitpage': ctx.fitView(); break;
      case 'v65-zoom-fitwidth': ctx.v65ZoomWidth(); break;
      case 'v65-zoom-fitall': ctx.v65ZoomAll(); break;
      case 'v65-tbl-row-add': ctx.tableOps.insertRow(); break;
      case 'v65-tbl-row-del': ctx.tableOps.deleteRow(); break;
      case 'v65-tbl-col-add': ctx.tableOps.insertCol(); break;
      case 'v65-tbl-col-del': ctx.tableOps.deleteCol(); break;
      case 'v65-tbl-cell-fill': ctx.tableOps.setCellStyle(null, null, { fill: ctx.styleRef.fill || '#bfdbfe' }); break;
      case 'v65-tbl-cell-border': ctx.tableOps.setCellStyle(null, null, { borderColor: ctx.styleRef.stroke || '#334155' }); break;
      case 'v65-tbl-merge': ctx.tableOps.mergeCells(); break;
      case 'v65-tbl-split': ctx.tableOps.splitCell(); break;
      case 'v65-crop-apply': {
        const box = ctx.selection && ctx.selection.length
          ? ctx.unionBox(ctx.selection.map(ctx.boxOf))
          : { x: 0, y: 0, w: ctx.dimensions.W, h: ctx.dimensions.H };
        ctx.cropTo(box);
        break;
      }
      case 'v65-trans-opacity': {
        const inp = ctx.qs('#v65-trans-opacity');
        const v = ctx.clamp(num(inp, 100), 0, 100) / 100;
        writeProp(ctx, 'opacity', v);
        break;
      }
      case 'v65-fill-kind': ctx.openFillDialog('pattern'); break;
      case 'v65-pick-color': ctx.setTool('eyedropper'); break;
      case 'v65-paint-style': ctx.setTool('painter'); break;
      default: break;
    }
    syncGroups(ctx);
  });

  bar.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !el.closest || !el.closest('.v65-prop-group')) return;
    const act = readAct(el);
    switch (act) {
      case 'v65-pb-page-unit': ctx.applyPageSetup({ unit: el.value }); break;
      case 'v65-rect-radius': {
        const sel = ctx.qs('#v65-rect-corner');
        writeProp(ctx, 'cornerType', sel ? sel.value : 'round', (sh) => {
          if (sh) { sh.r = ctx.clamp(num(el, 28), 0, 400); if (sh.type === 'rect') sh.type = 'roundrect'; }
        });
        break;
      }
      case 'v65-rect-corner': {
        const v = ['round', 'scallop', 'bevel'].includes(el.value) ? el.value : 'round';
        ctx.styleRef.cornerType = v;
        writeProp(ctx, 'cornerType', v, (sh) => { if (sh) sh.type = 'roundrect'; });
        break;
      }
      case 'v65-ellipse-kind': {
        const v = ['full', 'pie', 'arc'].includes(el.value) ? el.value : 'full';
        ctx.styleRef.pieType = v;
        writeProp(ctx, 'pieType', v, (sh) => {
          if (sh && sh.arcStart === undefined) sh.arcStart = 0;
          if (sh && sh.arcEnd === undefined) sh.arcEnd = 90;
        });
        break;
      }
      case 'v65-poly-n': ctx.setParam('n', ctx.clamp(Math.round(num(el, 6)), 3, 24)); break;
      case 'v65-star-inner': ctx.setParam('inner', ctx.clamp(num(el, 0.45), 0.1, 0.95)); break;
      case 'v65-star-sharpness': writeProp(ctx, 'inner', ctx.clamp(num(el, 0.45), 0.1, 0.95)); break;
      case 'v65-tp-underline': writeProp(ctx, 'underline', el.checked); break;
      case 'v65-tp-vertical': writeProp(ctx, 'vertical', el.checked); break;
      case 'v65-tp-letter-spacing': writeProp(ctx, 'letterSpacing', ctx.clamp(num(el, 0), -10, 80)); break;
      case 'v65-tp-line-height': writeProp(ctx, 'lineHeight', ctx.clamp(num(el, 1.3), 0.6, 4)); break;
      case 'v65-fh-smooth': writeProp(ctx, 'smooth', el.checked); break;
      case 'v65-fh-autoclose': writeProp(ctx, 'autoClose', el.checked); break;
      default: break;
    }
    syncGroups(ctx);
  });
}
