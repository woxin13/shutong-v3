// V6.5 B3: 30 dedicated inline SVG tool icons + flyout variants + foreground/background chips.
// Pure inline <svg> strings, 0 emoji / 0 external url() / 0 <text> / 0 CJK.

const svg = (body) => `<svg viewBox="0 0 20 20" aria-hidden="true" style="pointer-events:none" `
  + `fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/** 24 data-tool keys + 6 data-tool-variant keys = 30. */
export const TOOL_SVG = {
  select: svg('<path d="M4 2 L4 15 L8 11 L11 17 L13 16 L10 10 L16 10 Z"/>'),
  node: svg('<path d="M3 15 L8 5 L13 12 L17 4"/><circle cx="3" cy="15" r="1.6"/><circle cx="8" cy="5" r="1.6"/><circle cx="13" cy="12" r="1.6"/><circle cx="17" cy="4" r="1.6"/>'),
  crop: svg('<path d="M5 2 V15 H18"/><path d="M2 5 H15 V18"/><path d="M5 5 H15 V15"/>'),
  zoom: svg('<circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.8 12.8 L17.5 17.5"/><path d="M8.5 6 V11 M6 8.5 H11"/>'),
  pan: svg('<path d="M7 9 V4.5 a1.2 1.2 0 0 1 2.4 0 V9 V3.5 a1.2 1.2 0 0 1 2.4 0 V9 V4.8 a1.2 1.2 0 0 1 2.4 0 V10 V7.5 a1.2 1.2 0 0 1 2.4 0 V12 c0 3-1.8 5-4.6 5 H9.4 c-1.6 0-2.5-.7-3.3-2 L3.6 11.4 a1.2 1.2 0 0 1 1.9-1.4 L7 11.8 Z"/>'),
  freehand: svg('<path d="M3 16 C5 8 7 5 9 9 C11 13 12 4 17 5"/><circle cx="3" cy="16" r="1"/>'),
  polyline: svg('<path d="M3 15 L7 5 L12 13 L17 4"/><circle cx="3" cy="15" r="1.2"/><circle cx="7" cy="5" r="1.2"/><circle cx="12" cy="13" r="1.2"/><circle cx="17" cy="4" r="1.2"/>'),
  line: svg('<path d="M3 17 L17 3"/><circle cx="3" cy="17" r="1.2"/><circle cx="17" cy="3" r="1.2"/>'),
  arrow: svg('<path d="M3 17 L16 4"/><path d="M10 4 H16 V10"/>'),
  darrow: svg('<path d="M4 16 L16 4"/><path d="M10 4 H16 V10"/><path d="M10 16 H4 V10"/>'),
  pen: svg('<path d="M3 17 L6 13 L14 5 L17 3 L15 8 L7 16 Z"/><path d="M6 13 L7 16"/>'),
  rect: svg('<rect x="3" y="4" width="14" height="12"/><circle cx="3" cy="4" r="1"/><circle cx="17" cy="16" r="1"/>'),
  roundrect: svg('<rect x="3" y="4" width="14" height="12" rx="3"/><circle cx="6" cy="7" r="1"/>'),
  ellipse: svg('<ellipse cx="10" cy="10" rx="7" ry="5.5"/><circle cx="10" cy="4.5" r="1"/>'),
  polygon: svg('<path d="M10 2.5 L17 7 L14.5 16 L5.5 16 L3 7 Z"/><circle cx="10" cy="2.5" r="1"/>'),
  star: svg('<path d="M10 2 L12.2 7.4 L18 8 L13.5 11.8 L15 17.5 L10 14.4 L5 17.5 L6.5 11.8 L2 8 L7.8 7.4 Z"/>'),
  diamond: svg('<path d="M10 2 L18 10 L10 18 L2 10 Z"/>'),
  triangle: svg('<path d="M10 3 L18 17 H2 Z"/>'),
  text: svg('<path d="M4 5 H16"/><path d="M10 5 V17"/><path d="M7 17 H13"/>'),
  table: svg('<rect x="2.5" y="3.5" width="15" height="13"/><path d="M2.5 8 H17.5 M2.5 12 H17.5 M8 3.5 V16.5 M13 3.5 V16.5"/>'),
  transparency: svg('<circle cx="10" cy="10" r="7"/><path d="M3 10 A7 7 0 0 1 17 10 Z" fill="currentColor" fill-opacity=".32" stroke="none"/><path d="M5 5 L15 15"/>'),
  fill: svg('<path d="M4 4 H16 V14 L10 18 L4 14 Z"/><path d="M4 10 Q7 8 10 10 T16 10"/><path d="M10 18 L10 5"/>'),
  eyedropper: svg('<path d="M13 3 L17 7 L9 15 L5 15 L5 11 Z"/><path d="M13 3 L17 7"/><path d="M4 18 H9"/>'),
  painter: svg('<path d="M5 3 L15 3 L15 8 L5 8 Z"/><path d="M10 8 V13"/><path d="M7 13 H13 V17 L10 18 L7 17 Z"/>'),
  'rect-3pt': svg('<path d="M3 16 L9 4 L17 8 L11 17 Z"/><circle cx="9" cy="4" r="1"/><circle cx="17" cy="8" r="1"/><circle cx="3" cy="16" r="1"/>'),
  'ellipse-3pt': svg('<ellipse cx="10" cy="10" rx="7" ry="5" transform="rotate(-18 10 10)"/><circle cx="10" cy="5" r="1"/><circle cx="17" cy="12" r="1"/>'),
  'basic-shapes': svg('<rect x="2.5" y="3" width="7" height="7"/><circle cx="14.5" cy="6.5" r="3.5"/><path d="M6 11 L10 18 H2 Z"/><path d="M14 11 L18 15 L14 18 L10 15 Z"/>'),
  mesh_fill: svg('<rect x="3" y="3" width="14" height="14"/><path d="M3 8 H17 M3 13 H17 M8 3 V17 M13 3 V17"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/>'),
  callout: svg('<path d="M3 4 H13 V11 H7 L4 15 V11 H3 Z"/><path d="M15 14 L17 17"/>'),
  powerclip: svg('<rect x="3" y="3" width="10" height="10"/><circle cx="14" cy="14" r="3.5"/><path d="M13 3 H17 V7"/>'),
};

export const icon = (name) => TOOL_SVG[name] || TOOL_SVG.select;

/** Six CorelDRAW flyout extension variants (do NOT carry data-tool). */
export const TOOL_VARIANTS = {
  7: [{ key: 'rect-3pt', labelKey: 'cdr.v65_tool_rect3pt', run: (c) => c.setTool('rect') }],
  8: [{ key: 'ellipse-3pt', labelKey: 'cdr.v65_tool_ellipse3pt', run: (c) => c.setTool('ellipse') }],
  9: [{ key: 'basic-shapes', labelKey: 'cdr.v65_tool_basicshapes', run: (c) => c.setTool('polygon') }],
  13: [{ key: 'mesh_fill', labelKey: 'cdr.v65_tool_meshfill', run: (c) => c.openFillDialog('pattern') }],
  15: [
    { key: 'callout', labelKey: 'cdr.v65_tool_callout', run: (c) => c.insertCallout('line', {}, c) },
    { key: 'powerclip', labelKey: 'cdr.v65_tool_powerclip', run: (c) => c.createPowerClip('rect', c.selection.map((s) => s.id)) },
  ],
};

export function mount(ctx) {
  const slots = document.querySelectorAll('.cdr-slot');
  for (const [idxStr, variants] of Object.entries(TOOL_VARIANTS)) {
    const slot = slots[Number(idxStr)];
    if (!slot) continue;
    let fly = slot.querySelector('.cdr-flyout');
    if (!fly) {
      fly = ctx.h('div', { class: 'cdr-flyout v65-tool-flyout', hidden: true });
      slot.appendChild(fly);
      const toggle = ctx.h('button', {
        class: 'cdr-fly-toggle v65-tool-toggle', type: 'button', title: ctx.t('cdr.tool_flyout'),
        onclick: (e) => {
          e.stopPropagation();
          document.querySelectorAll('.cdr-flyout').forEach((p) => { if (p !== fly) p.hidden = true; });
          fly.hidden = !fly.hidden;
          ctx.v65Session.flyoutOpen = fly.hidden ? null : 'slot-' + idxStr;
        },
      }, '▾');
      slot.appendChild(toggle);
    }
    for (const v of variants) {
      if (fly.querySelector(`[data-tool-variant="${v.key}"]`)) continue;
      fly.appendChild(ctx.h('button', {
        class: 'v41-tool-btn tool-btn v65-tool-variant', type: 'button',
        dataset: { toolVariant: v.key }, title: ctx.t(v.labelKey),
        html: icon(v.key),
        onclick: (e) => {
          e.stopPropagation();
          fly.hidden = true;
          ctx.v65Session.flyoutOpen = null;
          v.run(ctx);
        },
      }));
    }
  }

  // Foreground / background color chips: left = fill, right = outline; swap arrow exchanges them.
  const fg = ctx.qs('#v41-fg-chip'), bg = ctx.qs('#v41-bg-chip');
  if (fg) {
    fg.addEventListener('click', (e) => { e.stopPropagation(); ctx.applyPaletteColor(ctx.styleRef.stroke, 'fill'); });
    fg.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); ctx.applyPaletteColor(ctx.styleRef.stroke, 'stroke'); });
  }
  if (bg) {
    bg.addEventListener('click', (e) => { e.stopPropagation(); ctx.applyPaletteColor(ctx.styleRef.fill, 'fill'); });
    bg.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); ctx.applyPaletteColor(ctx.styleRef.fill, 'stroke'); });
  }
  const nocolor = ctx.qs('#cdr-tool-nocolor');
  if (nocolor) nocolor.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation(); ctx.applyPaletteColor(null, 'stroke');
  });
  const swap = ctx.qs('[data-act="v65-tool-swap"]');
  if (swap) swap.addEventListener('click', (e) => {
    e.stopPropagation();
    const a = ctx.styleRef.fill, b = ctx.styleRef.stroke;
    const before = ctx.snapshot();
    ctx.styleRef.fill = b && b !== 'none' ? b : a;
    ctx.styleRef.stroke = a && a !== 'none' ? a : b;
    ctx.applyStyle((s) => { s.fill = ctx.styleRef.fill; s.stroke = ctx.styleRef.stroke; });
    ctx.commitHistory(before);
    ctx.redraw();
    ctx.updatePanels();
    ctx.updateColorChips();
    ctx.flash(ctx.t('cdr.v65_tool_swapped'));
  });
}
