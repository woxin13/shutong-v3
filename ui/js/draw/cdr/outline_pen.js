// V6.0 D3: Outline Pen modal with live preview. Uses only existing V5.3 stroke fields.

const WIDTH_PRESETS = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24];
const DASHES = ['solid', 'dashed', 'dotted', 'dashdot'];
const CAPS = ['butt', 'round', 'square'];
const JOINS = ['miter', 'round', 'bevel'];
const ARROWS = ['none', 'arrow', 'triangle', 'dot', 'diamond'];

function arrowSvg(kind, x, y, dir, color) {
  if (kind === 'none') return '';
  const s = 9;
  const pts = kind === 'triangle' || kind === 'arrow'
    ? `${x},${y} ${x - dir * s * 1.6},${y - s * 0.6} ${x - dir * s * 1.6},${y + s * 0.6}`
    : kind === 'dot' ? '' : `${x},${y} ${x - dir * s},${y - s * 0.7} ${x - dir * s * 2},${y} ${x - dir * s},${y + s * 0.7}`;
  if (kind === 'dot') return `<circle cx="${x - dir * 3}" cy="${y}" r="3.5" fill="${color}"/>`;
  return `<polygon points="${pts}" fill="${color}"/>`;
}

function previewSvg(fields) {
  const color = fields.stroke === 'none' ? 'none' : (fields.stroke || '#0f172a');
  const w = Math.max(0.25, Number(fields.width) || 0);
  const dash = fields.dash === 'dashed' ? '10 6' : fields.dash === 'dotted' ? '2 6' : fields.dash === 'dashdot' ? '12 5 2 5' : '';
  const dashAttr = w > 0 && dash ? ` stroke-dasharray="${dash}"` : '';
  const strokeAttr = w > 0 && color !== 'none' ? ` stroke="${color}" stroke-width="${w}"` : ' stroke="none"';
  const linecap = ` stroke-linecap="${fields.lineCap}" stroke-linejoin="${fields.lineJoin}" stroke-miterlimit="${fields.miterLimit}"`;
  return `<svg viewBox="0 0 340 56" xmlns="http://www.w3.org/2000/svg">`
    + `<path d="M 28 28 L 312 28" fill="none"${strokeAttr}${dashAttr}${linecap}/>`
    + (color !== 'none' ? arrowSvg(fields.startArrow, 28, 28, -1, color) + arrowSvg(fields.endArrow, 312, 28, 1, color) : '')
    + `</svg>`;
}

/** Read existing stroke fields from the primary selected shape or current style. */
function initialFields(ctx) {
  const sh = ctx.primary ? ctx.primary() : null;
  const src = sh || ctx.styleRef;
  return {
    stroke: src.stroke === 'none' ? 'none' : (src.stroke || '#0f172a'),
    width: src.width === undefined ? 3 : Number(src.width),
    dash: src.dash || 'solid',
    lineCap: ctx.strokeCapOf ? ctx.strokeCapOf(src) : 'round',
    lineJoin: ctx.strokeJoinOf ? ctx.strokeJoinOf(src) : 'round',
    miterLimit: ctx.strokeMiterOf ? ctx.strokeMiterOf(src) : 4,
    startArrow: ctx.effectiveArrowKind ? ctx.effectiveArrowKind(src, 'start') : 'none',
    endArrow: ctx.effectiveArrowKind ? ctx.effectiveArrowKind(src, 'end') : 'none',
    customDash: '',
  };
}

/** Open the Outline Pen dialog. Esc / Cancel never mutate the document. */
export function openOutlinePen(ctx) {
  const host = ctx.qs('#v50-float-host');
  if (!host) return null;
  const existing = host.querySelector('.cdr-outline-modal');
  if (existing) existing.remove();
  const t = ctx.t;
  const f = initialFields(ctx);
  const h = ctx.h;
  const sel = (id, opts, value) => h('select', { id, class: 'draw-sel', ...opts },
    ...value.map(([v, label]) => h('option', { value: v, ...(String(f[id.replace('cdr-op-', '')]) === v ? { selected: true } : {}) }, label)));
  const colorInput = h('input', { id: 'cdr-op-color', type: 'color', class: 'draw-color', value: /^#[0-9a-f]{6}$/i.test(f.stroke) ? f.stroke : '#0f172a' });
  const noColor = h('button', { id: 'cdr-op-nocolor', class: 'dbtn dbtn--sm', type: 'button' }, t('cdr.op_nocolor'));
  const widthInput = h('input', { id: 'cdr-op-width', type: 'number', class: 'draw-num', min: '0', max: '100', step: '0.25', value: String(f.width) });
  const dashInput = h('input', { id: 'cdr-op-dash', type: 'text', class: 'draw-sel', placeholder: t('cdr.op_dash_custom'), value: f.customDash || '' });
  const miterInput = h('input', { id: 'cdr-op-miter', type: 'number', class: 'draw-num', min: '1', max: '20', step: '1', value: String(f.miterLimit) });
  const preview = h('div', { class: 'v60-outline-preview' });
  const colorState = { none: f.stroke === 'none' };
  const read = () => ({
    stroke: colorState.none ? 'none' : colorInput.value.toLowerCase(),
    width: ctx.clamp(Number(widthInput.value) || 0, 0, 100),
    dash: dashSel.value === 'custom' ? (dashInput.value || 'solid') : dashSel.value,
    lineCap: capSel.value,
    lineJoin: joinSel.value,
    miterLimit: ctx.clamp(Number(miterInput.value) || 4, 1, 20),
    startArrow: startSel.value,
    endArrow: endSel.value,
  });
  const repaint = () => { preview.innerHTML = previewSvg(read()); };
  const dashSel = sel('cdr-op-dash-sel', {}, [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['dashdot', 'Dash-Dot'], ['custom', 'Custom']]);
  dashSel.value = DASHES.includes(f.dash) && f.dash !== 'dashdot' ? f.dash : (/^[0-9 ,.]+$/.test(f.dash) && f.dash ? 'custom' : 'solid');
  if (dashSel.value === 'custom') dashInput.value = f.dash;
  const capSel = sel('cdr-op-cap', {}, CAPS.map((x) => [x, x]));
  capSel.value = f.lineCap;
  const joinSel = sel('cdr-op-join', {}, JOINS.map((x) => [x, x]));
  joinSel.value = f.lineJoin;
  const startSel = sel('cdr-op-start', {}, ARROWS.map((x) => [x, x]));
  startSel.value = f.startArrow;
  const endSel = sel('cdr-op-end', {}, ARROWS.map((x) => [x, x]));
  endSel.value = f.endArrow;

  const close = () => { modal.remove(); window.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const commit = () => {
    const fields = read();
    const before = ctx.snapshot();
    ctx.styleRef.stroke = fields.stroke;
    ctx.styleRef.width = fields.width;
    ctx.styleRef.dash = fields.dash;
    ctx.styleRef.lineCap = fields.lineCap;
    ctx.styleRef.lineJoin = fields.lineJoin;
    ctx.styleRef.miterLimit = fields.miterLimit;
    ctx.styleRef.startArrow = fields.startArrow;
    ctx.styleRef.endArrow = fields.endArrow;
    ctx.applyStyle((s) => Object.assign(s, fields));
    ctx.commitHistory(before);
    close();
    ctx.redraw(); ctx.updatePanels(); ctx.updateColorChips();
  };

  const modal = h('div', { class: 'v50-float-docker cdr-outline-modal', id: 'cdr-outline-pen', style: { left: '50%', top: '15%', width: '360px', transform: 'translateX(-50%)' } },
    h('div', { class: 'v50-float-head' }, h('span', { class: 'v50-float-title' }, t('cdr.op_title')),
      h('button', { type: 'button', title: t('common.close'), onclick: close }, '×')),
    h('div', { class: 'v50-float-body' },
      h('div', { class: 'v60-outline-row' }, h('span', { class: 'draw-label' }, t('cdr.op_color')), colorInput, noColor),
      h('div', { class: 'v60-outline-row' }, h('span', { class: 'draw-label' }, t('cdr.op_width')), widthInput,
        h('div', { class: 'v60-outline-presets' }, ...WIDTH_PRESETS.map((n) => h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => { widthInput.value = String(n); repaint(); } }, String(n))))),
      h('div', { class: 'v60-outline-row' }, h('span', { class: 'draw-label' }, t('cdr.op_dash')), dashSel, dashInput),
      h('div', { class: 'v60-outline-grid' },
        h('label', { class: 'v53-field' }, h('span', {}, t('cdr.op_cap')), capSel),
        h('label', { class: 'v53-field' }, h('span', {}, t('cdr.op_join')), joinSel),
        h('label', { class: 'v53-field' }, h('span', {}, t('cdr.op_miter')), miterInput),
        h('label', { class: 'v53-field' }, h('span', {}, t('cdr.op_start')), startSel),
        h('label', { class: 'v53-field' }, h('span', {}, t('cdr.op_end')), endSel)),
      h('div', { class: 'draw-label' }, t('cdr.op_preview')), preview,
      h('div', { class: 'v60-outline-foot' },
        h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: close }, t('cdr.cancel')),
        h('button', { class: 'dbtn dbtn--sm dbtn--primary', id: 'cdr-op-ok', type: 'button', onclick: commit }, t('cdr.ok')))));
  for (const el of [colorInput, noColor, widthInput, dashSel, dashInput, capSel, joinSel, miterInput, startSel, endSel]) {
    el.addEventListener('input', repaint);
    el.addEventListener('change', repaint);
  }
  noColor.addEventListener('click', () => { colorState.none = !colorState.none; noColor.classList.toggle('is-on', colorState.none); repaint(); });
  host.appendChild(modal);
  window.addEventListener('keydown', onKey, true);
  repaint();
  return modal;
}

export function mount(ctx) {
  // Entry points are wired from draw.js menus, property bar and status bar chip.
}
