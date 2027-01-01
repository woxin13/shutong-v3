// V6.3 D2: uniform / pattern fill dialog with live preview and one-step undo.
// Pure module: document state stays in draw.js; preview never touches snapshot().

const PATTERN_KINDS = ['hatch', 'crosshatch', 'dots', 'checker', 'brick'];
const PATTERN_LABEL_KEYS = {
  hatch: 'cdr.fill_pat_hatch',
  crosshatch: 'cdr.fill_pat_crosshatch',
  dots: 'cdr.fill_pat_dots',
  checker: 'cdr.fill_pat_checker',
  brick: 'cdr.fill_pat_brick',
};

let activeCtx = null;
let state = { open: false, tab: 'uniform', preview: { mode: 'uniform', color: '#fef3c7', pattern: null } };

function q(sel, ctx = activeCtx) {
  return ctx && ctx.qs ? ctx.qs(sel) : document.querySelector(sel);
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Strict `#rrggbb` validator (returns lowercase hex or null). */
export function parseHex(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
}
export function hexToRgb(hex) {
  const h = parseHex(hex) || '#000000';
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
export function rgbToHex(rgb) {
  const c = (v) => clamp(Math.round(num(v, 0)), 0, 255).toString(16).padStart(2, '0');
  return '#' + c(rgb[0]) + c(rgb[1]) + c(rgb[2]);
}
export function rgbToHsl(r, g, b) {
  const rr = clamp(num(r), 0, 255) / 255, gg = clamp(num(g), 0, 255) / 255, bb = clamp(num(b), 0, 255) / 255;
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb), d = max - min;
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (d > 1e-9) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rr) h = ((gg - bb) / d) % 6;
    else if (max === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return [h, s * 100, l * 100];
}
export function hslToRgb(h, s, l) {
  const hh = ((num(h) % 360) + 360) % 360;
  const ss = clamp(num(s), 0, 100) / 100, ll = clamp(num(l), 0, 100) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs((hh / 60) % 2 - 1));
  const m = ll - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) { r = c; g = x; }
  else if (hh < 120) { r = x; g = c; }
  else if (hh < 180) { g = c; b = x; }
  else if (hh < 240) { g = x; b = c; }
  else if (hh < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
/** Reference CMYK percentages from RGB (no new color space is introduced). */
export function rgbToCmyk(rgb) {
  const r = clamp(num(rgb[0]), 0, 255) / 255;
  const g = clamp(num(rgb[1]), 0, 255) / 255;
  const b = clamp(num(rgb[2]), 0, 255) / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1 - 1e-9) return [0, 0, 0, 100];
  return [((1 - r - k) / (1 - k)) * 100, ((1 - g - k) / (1 - k)) * 100, ((1 - b - k) / (1 - k)) * 100, k * 100];
}

/** Read the dialog's current preview spec (uniform hex or normalized pattern). */
export function dialogState() {
  return { open: state.open, tab: state.tab, preview: JSON.parse(JSON.stringify(state.preview)) };
}

function currentSpec() {
  if (state.tab === 'gradient') {
    const gType = q('#v65-fill-grad-type');
    const from = parseHex(q('#v65-fill-grad-from')?.value || '') || '#ffffff';
    const to = parseHex(q('#v65-fill-grad-to')?.value || '') || '#4a90d9';
    return {
      mode: 'gradient', valid: true,
      gradient: {
        type: ['linear', 'radial', 'conical', 'square'].includes(gType ? gType.value : '') ? gType.value : 'linear',
        from, to, angle: num(q('#v65-fill-grad-angle')?.value, 0),
      },
    };
  }
  if (state.tab === 'pattern') {
    const kindEl = q('#v63-fill-pat-kind');
    const colorEl = q('#v63-fill-pat-color');
    const bgEl = q('#v63-fill-pat-bg');
    const bgOn = q('#v63-fill-pat-bg-on');
    const normalize = activeCtx && activeCtx.normalizePattern ? activeCtx.normalizePattern : (p) => p;
    return {
      mode: 'pattern',
      pattern: normalize({
        kind: kindEl ? kindEl.value : 'hatch',
        angle: num(q('#v63-fill-pat-angle')?.value, 0),
        spacing: num(q('#v63-fill-pat-spacing')?.value, 10),
        scale: num(q('#v63-fill-pat-scale')?.value, 1),
        color: colorEl ? colorEl.value : '#64748b',
        bg: bgOn && bgOn.checked && bgEl ? bgEl.value : '',
      }),
    };
  }
  const hexEl = q('#v63-fill-hex');
  const hex = parseHex(hexEl ? hexEl.value : '');
  return { mode: 'uniform', color: hex || '#fef3c7', valid: !!hex };
}

function paintPreview() {
  const preview = q('#v63-fill-preview');
  const gradPreview = q('#v65-fill-grad-preview');
  const canvas = q('#v63-fill-preview-canvas');
  const errEl = q('#v63-fill-error');
  const applyBtn = q('#v63-fill-apply');
  const spec = currentSpec();
  if (spec.mode === 'uniform') {
    const hex = parseHex(q('#v63-fill-hex')?.value || '');
    if (preview) preview.style.background = hex || '#fef3c7';
    if (errEl) {
      errEl.hidden = !!hex;
      errEl.textContent = hex ? '' : (activeCtx ? activeCtx.t('cdr.fill_invalid_hex') : '');
    }
    if (hexElInvalid()) q('#v63-fill-hex')?.classList.add('is-invalid');
    else q('#v63-fill-hex')?.classList.remove('is-invalid');
    if (applyBtn) applyBtn.disabled = !hex;
    if (canvas) {
      const c = canvas.getContext('2d');
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.fillStyle = hex || '#fef3c7';
      c.fillRect(0, 0, canvas.width, canvas.height);
    }
    const rgb = hexToRgb(hex || '#fef3c7');
    const cmyk = rgbToCmyk(rgb);
    const hint = q('#v63-fill-cmyk');
    if (hint && activeCtx) {
      hint.textContent = `${activeCtx.t('cdr.fill_cmyk_hint')} C ${Math.round(cmyk[0])}% · M ${Math.round(cmyk[1])}% · Y ${Math.round(cmyk[2])}% · K ${Math.round(cmyk[3])}%`;
    }
    state.preview = { mode: 'uniform', color: hex || '#fef3c7', pattern: null, valid: !!hex };
  } else if (spec.mode === 'gradient') {
    if (applyBtn) applyBtn.disabled = false;
    if (errEl) errEl.hidden = true;
    const gradBg = `linear-gradient(${spec.gradient.angle}deg, ${spec.gradient.from}, ${spec.gradient.to})`;
    if (preview) preview.style.background = gradBg;
    if (gradPreview) gradPreview.style.background = gradBg;
    if (canvas) {
      const c = canvas.getContext('2d');
      const gr = c.createLinearGradient(0, 0, canvas.width, 0);
      gr.addColorStop(0, spec.gradient.from);
      gr.addColorStop(1, spec.gradient.to);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.fillStyle = gr;
      c.fillRect(0, 0, canvas.width, canvas.height);
    }
    state.preview = { mode: 'gradient', gradient: JSON.parse(JSON.stringify(spec.gradient)), pattern: null, valid: true };
  } else {
    if (applyBtn) applyBtn.disabled = false;
    if (errEl) errEl.hidden = true;
    const p = spec.pattern;
    if (preview) preview.style.background = p.bg || '#ffffff';
    if (canvas) {
      const c = canvas.getContext('2d');
      c.clearRect(0, 0, canvas.width, canvas.height);
      if (p.bg) { c.fillStyle = p.bg; c.fillRect(0, 0, canvas.width, canvas.height); }
      const pat = activeCtx && activeCtx.patternCanvasFill
        ? activeCtx.patternCanvasFill(c, { pattern: p }, { x: 0, y: 0, w: canvas.width, h: canvas.height })
        : null;
      if (pat) { c.fillStyle = pat; c.fillRect(0, 0, canvas.width, canvas.height); }
      else {
        // Fallback tile draw using patternTileSpec (identical primitive source).
        const tileSpec = activeCtx && activeCtx.patternTileSpec ? activeCtx.patternTileSpec(p) : null;
        if (tileSpec) {
          c.fillStyle = tileSpec.color;
          c.strokeStyle = tileSpec.color;
          for (let tx = 0; tx < canvas.width + tileSpec.w; tx += tileSpec.w) {
            for (let ty = 0; ty < canvas.height + tileSpec.h; ty += tileSpec.h) {
              for (const it of tileSpec.items) {
                if (it.type === 'line') {
                  c.lineWidth = it.width; c.beginPath();
                  c.moveTo(tx + it.x1, ty + it.y1); c.lineTo(tx + it.x2, ty + it.y2); c.stroke();
                } else if (it.type === 'circle') {
                  c.beginPath(); c.arc(tx + it.cx, ty + it.cy, it.r, 0, Math.PI * 2); c.fill();
                } else if (it.type === 'rect') {
                  c.fillRect(tx + it.x, ty + it.y, it.w, it.h);
                }
              }
            }
          }
        }
      }
    }
    state.preview = { mode: 'pattern', color: p.color, pattern: JSON.parse(JSON.stringify(p)), valid: true };
  }
}

function hexElInvalid() {
  const el = q('#v63-fill-hex');
  return !!el && !parseHex(el.value);
}

function syncUniformInputs(hex) {
  const clean = parseHex(hex) || '#fef3c7';
  const [r, g, b] = hexToRgb(clean);
  const [h, s, l] = rgbToHsl(r, g, b);
  const set = (sel, v) => { const el = q(sel); if (el && document.activeElement !== el) el.value = String(v); };
  set('#v63-fill-hex', clean);
  set('#v63-fill-r', r); set('#v63-fill-g', g); set('#v63-fill-b', b);
  set('#v63-fill-h', Math.round(h)); set('#v63-fill-s', Math.round(s)); set('#v63-fill-l', Math.round(l));
}

function syncPatternInputs(p) {
  const norm = activeCtx && activeCtx.normalizePattern ? activeCtx.normalizePattern(p || {}) : p;
  const q = (s) => document.querySelector(s);
  const kind = q('#v63-fill-pat-kind'); if (kind) kind.value = norm.kind;
  const color = q('#v63-fill-pat-color'); if (color) color.value = norm.color;
  const bg = q('#v63-fill-pat-bg'); if (bg) bg.value = norm.bg || '#ffffff';
  const bgOn = q('#v63-fill-pat-bg-on'); if (bgOn) bgOn.checked = !!norm.bg;
  const set = (sel, v) => { const el = q(sel); if (el && document.activeElement !== el) el.value = String(v); };
  set('#v63-fill-pat-angle', norm.angle);
  set('#v63-fill-pat-spacing', norm.spacing);
  set('#v63-fill-pat-scale', norm.scale);
}

function selectTab(tab, ctx = activeCtx) {
  const next = ['pattern', 'gradient'].includes(tab) ? tab : 'uniform';
  state.tab = next;
  document.querySelectorAll('[data-fill-tab]').forEach((b) => b.classList.toggle('is-on', b.dataset.fillTab === next));
  document.querySelectorAll('[data-fill-panel]').forEach((p) => { p.hidden = p.dataset.fillPanel !== next; });
  paintPreview();
  return next;
}

/** Open the dialog (optionally on a given tab) and seed inputs from current selection. */
export function open(tab = 'uniform', ctx = null) {
  const c = ctx || activeCtx;
  if (!c) return null;
  activeCtx = c;
  const dlg = q('#v63-fill-dialog', c);
  if (!dlg) return null;
  const sh = c.primary && c.primary();
  const rawFill = sh && sh.fill ? (c.resolveColor ? c.resolveColor(sh, 'fill') : sh.fill) : (c.styleRef && c.styleRef.fill);
  const uniformHex = parseHex(rawFill === 'pattern' ? (sh?.pattern?.color || '#fef3c7') : rawFill) || '#fef3c7';
  syncUniformInputs(uniformHex);
  syncPatternInputs(sh && sh.pattern ? sh.pattern : (c.styleRef && c.styleRef.pattern ? c.styleRef.pattern : {
    kind: 'hatch', angle: 0, spacing: 10, scale: 1, color: '#64748b', bg: '#ffffff',
  }));
  dlg.hidden = false;
  state.open = true;
  selectTab(tab, c);
  return dlg;
}

export function close(ctx = activeCtx) {
  const dlg = q('#v63-fill-dialog', ctx);
  if (dlg) dlg.hidden = true;
  state.open = false;
  return true;
}

/**
 * Apply uniform or pattern fill to editable selection in one undo step.
 * Explicitly drops any `colorStyle:` reference when setting a literal uniform color (U309).
 */
export function applyFill(spec, ctx = activeCtx) {
  if (!ctx || !spec || typeof spec !== 'object') return false;
  const items = ctx.editableSelection ? ctx.editableSelection() : [];
  if (!items.length) { ctx.flash && ctx.flash(ctx.t('cdr.objstyle_none'), true); return false; }
  let applied = false;
  const before = ctx.snapshot();
  if (spec.mode === 'gradient' && spec.gradient) {
    const g = JSON.parse(JSON.stringify(spec.gradient));
    for (const sh of items) {
      sh.gradient = g;
      sh.fill = g.from;
      delete sh.pattern;
    }
    if (ctx.styleRef) {
      ctx.styleRef.gradient = g;
      ctx.styleRef.fill = g.from;
      ctx.styleRef.fillOn = true;
      ctx.styleRef.patternOn = false;
    }
    applied = true;
  } else if (spec.mode === 'pattern' || spec.pattern) {
    const norm = ctx.normalizePattern ? ctx.normalizePattern(spec.pattern || spec) : (spec.pattern || spec);
    for (const sh of items) {
      delete sh.colorStyleRef;
      sh.fill = 'pattern';
      sh.pattern = JSON.parse(JSON.stringify(norm));
    }
    if (ctx.styleRef) {
      ctx.styleRef.fill = 'pattern';
      ctx.styleRef.fillOn = true;
      ctx.styleRef.patternOn = true;
      ctx.styleRef.pattern = JSON.parse(JSON.stringify(norm));
    }
    applied = true;
  } else {
    const hex = parseHex(spec.color || '');
    if (!hex) { ctx.flash && ctx.flash(ctx.t('cdr.fill_invalid_hex'), true); return false; }
    for (const sh of items) {
      if (typeof sh.fill === 'string' && /^colorStyle:(.+)$/.test(sh.fill)) {
        // Explicitly release the named-color link so the literal color is authoritative.
        delete sh.colorStyleRef;
      }
      delete sh.pattern;
      sh.fill = hex;
    }
    if (ctx.styleRef) {
      ctx.styleRef.fill = hex;
      ctx.styleRef.fillOn = true;
      ctx.styleRef.patternOn = false;
    }
    applied = true;
  }
  if (applied) {
    ctx.redraw(); ctx.updatePanels();
    if (ctx.updateColorChips) ctx.updateColorChips();
    ctx.commitHistory(before);
  }
  return applied;
}

function commitFromDialog(ctx) {
  const spec = currentSpec();
  if (spec.mode === 'uniform' && !spec.valid) return false;
  const ok = applyFill(spec, ctx);
  if (ok) close(ctx);
  return ok;
}

/** Mount dialog controls, property-bar / palette / object menu entry points. */
export function mount(ctx) {
  if (!ctx || !ctx.qs) return;
  activeCtx = ctx;
  const dlg = ctx.qs('#v63-fill-dialog');
  if (!dlg) return;

  const swHost = ctx.qs('#v63-fill-swatches');
  if (swHost) {
    for (const color of ctx.paletteColors || []) {
      swHost.appendChild(ctx.h('button', {
        class: 'v63-fill-swatch', type: 'button', dataset: { color },
        style: { background: color }, title: color,
        onclick: () => { syncUniformInputs(color); paintPreview(); },
      }));
    }
  }
  // Tab labels from literal i18n keys (no dynamic t() concatenation).
  const kindSel = ctx.qs('#v63-fill-pat-kind');
  if (kindSel) {
    for (const k of PATTERN_KINDS) {
      kindSel.appendChild(ctx.h('option', { value: k }, ctx.t(PATTERN_LABEL_KEYS[k])));
    }
  }
  document.querySelectorAll('[data-fill-tab]').forEach((b) => {
    b.addEventListener('click', () => selectTab(b.dataset.fillTab, ctx));
  });
  const onInput = (sel, fn) => {
    const el = ctx.qs(sel);
    if (!el) return;
    el.addEventListener('input', fn);
    el.addEventListener('change', fn);
  };
  onInput('#v63-fill-hex', () => {
    const hex = parseHex(ctx.qs('#v63-fill-hex').value);
    if (hex) syncUniformInputs(hex);
    paintPreview();
  });
  for (const sel of ['#v63-fill-r', '#v63-fill-g', '#v63-fill-b']) {
    onInput(sel, () => {
      const arr = ['#v63-fill-r', '#v63-fill-g', '#v63-fill-b'].map((s) =>
        clamp(Math.round(num(ctx.qs(s)?.value, 0)), 0, 255));
      syncUniformInputs(rgbToHex(arr));
      paintPreview();
    });
  }
  for (const sel of ['#v63-fill-h', '#v63-fill-s', '#v63-fill-l']) {
    onInput(sel, () => {
      const h = clamp(num(ctx.qs('#v63-fill-h')?.value, 0), 0, 360);
      const s = clamp(num(ctx.qs('#v63-fill-s')?.value, 0), 0, 100);
      const l = clamp(num(ctx.qs('#v63-fill-l')?.value, 0), 0, 100);
      syncUniformInputs(rgbToHex(hslToRgb(h, s, l)));
      paintPreview();
    });
  }
  for (const sel of ['#v63-fill-pat-kind', '#v63-fill-pat-color', '#v63-fill-pat-bg',
    '#v63-fill-pat-bg-on', '#v63-fill-pat-angle', '#v63-fill-pat-spacing', '#v63-fill-pat-scale',
    '#v65-fill-grad-type', '#v65-fill-grad-from', '#v65-fill-grad-to', '#v65-fill-grad-angle']) {
    onInput(sel, paintPreview);
  }
  ctx.qs('#v63-fill-apply')?.addEventListener('click', () => commitFromDialog(ctx));
  ctx.qs('#v63-fill-cancel')?.addEventListener('click', () => close(ctx));
  ctx.qs('#v63-fill-close')?.addEventListener('click', () => close(ctx));

  // D-63-11: container blank-area right-click opens dialog; single swatch right-click keeps outline semantics.
  const palette = ctx.qs('#draw-palette');
  if (palette) {
    palette.addEventListener('contextmenu', (e) => {
      if (e.target && e.target.closest && e.target.closest('.v41-swatch, .v54-custom-swatch-wrap, button, input')) return;
      e.preventDefault();
      open('uniform', ctx);
    });
  }
}
