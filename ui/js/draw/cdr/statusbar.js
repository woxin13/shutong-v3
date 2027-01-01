// V6.5 B7a: CorelDRAW status bar — object type/size/position, CMYK/RGB values,
// color-chip double-click dialogs and zoom dropdown extensions.
// Read-only derivation from ctx; #st-* ids and #st-metrics single source remain frozen.

const LOCAL_UNIT_FACTORS = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };

function hexToRgb(hex) {
  const s = /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? String(hex) : '#bfdbfe';
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}

function rgbToCmyk([r, g, b]) {
  const k = 1 - Math.max(r, g, b) / 255;
  if (k >= 0.999) return [0, 0, 0, 100];
  return [Math.round((1 - r / 255 - k) / (1 - k) * 100),
    Math.round((1 - g / 255 - k) / (1 - k) * 100),
    Math.round((1 - b / 255 - k) / (1 - k) * 100),
    Math.round(k * 100)];
}

/** Read-only status summary for the .v65-st-color span and __draw.v65Status(). */
export function formatStatus(ctx) {
  const sel = ctx.selection || [];
  const one = sel.length === 1 ? sel[0] : null;
  const box = one ? ctx.boxOf(one) : null;
  const color = (one && one.fill && one.fill !== 'none' && /^#[0-9a-f]{6}$/i.test(one.fill))
    ? one.fill : (ctx.styleRef && /^#[0-9a-f]{6}$/i.test(ctx.styleRef.fill) ? ctx.styleRef.fill : '#bfdbfe');
  const rgb = hexToRgb(color);
  const cmyk = rgbToCmyk(rgb);
  const coord = ctx.statusCoord ? ctx.statusCoord() : { x: 0, y: 0 };
  const unit = ctx.dimensions ? ctx.dimensions.unit : 'px';
  const factor = LOCAL_UNIT_FACTORS[unit] || 1;
  const conv = (px) => String(Math.round((Number(px) || 0) / factor * 100) / 100);
  const cmykRgb = `CMYK ${cmyk[0]},${cmyk[1]},${cmyk[2]},${cmyk[3]}  RGB ${rgb[0]},${rgb[1]},${rgb[2]}`;
  return {
    type: one ? (one.type || 'object') : (sel.length > 1 ? 'multi' : 'page'),
    size: box ? `${conv(box.w)}×${conv(box.h)} ${unit}` : `${conv(ctx.dimensions.W)}×${conv(ctx.dimensions.H)} ${unit}`,
    pos: box ? `${conv(box.x)},${conv(box.y)} ${unit}` : `${conv(coord.x)},${conv(coord.y)} ${unit}`,
    cmyk, rgb, cmykRgb, zoom: ctx.zoom, coord,
  };
}

/** Update .v65-st-color text without touching #st-metrics (single source). */
export function update(ctx) {
  const el = document.querySelector('.v65-st-color');
  if (el) el.textContent = formatStatus(ctx).cmykRgb;
}

export function mount(ctx) {
  const fillChip = ctx.qs('#st-fill-chip');
  const strokeChip = ctx.qs('#st-stroke-chip');
  if (fillChip) fillChip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    ctx.openFillDialog('uniform');
  });
  if (strokeChip) strokeChip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    ctx.openOutlinePen();
  });
}
