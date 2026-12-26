// V6.0 D7: Copy Properties From — checkbox popover + crosshair source pick state.
// Never enters the legacy painter tool; Esc cancels with no document mutation.

import { showPopover, hidePopover } from './chrome.js';

export const COPY_LABEL_KEYS = {
  fill: 'cdr.copyprops_fill',
  stroke: 'cdr.copyprops_stroke',
  text: 'cdr.copyprops_text',
  effects: 'cdr.copyprops_effects',
  opacity: 'cdr.copyprops_opacity',
};

export const COPY_FIELDS = {
  fill: ['fill', 'fillOn', 'gradient', 'pattern'],
  stroke: ['stroke', 'width', 'dash', 'lineCap', 'lineJoin', 'miterLimit', 'startArrow', 'endArrow'],
  text: ['font', 'size', 'fontSize', 'bold', 'italic', 'textAlign', 'letterSpacing', 'lineHeight', 'wrapWidth', 'vertical'],
  effects: ['gradient', 'shadow', 'pattern', 'filterChain'],
  opacity: ['opacity'],
};

let copyPropsMode = null;

export function getCopyPropsMode() {
  return copyPropsMode ? { active: true, fields: copyPropsMode.fields.slice() } : null;
}

export function resetMode() { copyPropsMode = null; }

export function cancelCopyProps(ctx) {
  if (!copyPropsMode) return false;
  copyPropsMode = null;
  if (ctx.canvasRef) ctx.canvasRef.style.cursor = 'crosshair';
  ctx.flash(ctx.t('cdr.copyprops_cancelled'));
  return true;
}

export function openCopyProps(ctx) {
  const anchor = ctx.qs('#cdr-prop-copyprops') || ctx.qs('#cdr-multi-copyprops');
  const t = ctx.t;
  const chosen = { fill: true, stroke: true, text: true, effects: true, opacity: true };
  showPopover(anchor, (pop) => {
    pop.appendChild(ctx.h('div', { class: 'cdr-pop-title' }, t('cdr.copyprops_title')));
    const box = ctx.h('div', { class: 'cdr-pop-checks' });
    for (const key of Object.keys(COPY_FIELDS)) {
      const cb = ctx.h('input', { type: 'checkbox', checked: true });
      cb.addEventListener('change', () => { chosen[key] = cb.checked; });
      box.appendChild(ctx.h('label', {}, cb, ctx.h('span', {}, t(COPY_LABEL_KEYS[key]))));
    }
    pop.appendChild(box);
    pop.appendChild(ctx.h('div', { class: 'cdr-pop-actions' },
      ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => hidePopover() }, t('cdr.cancel')),
      ctx.h('button', { class: 'dbtn dbtn--sm dbtn--primary', type: 'button', onclick: () => {
        const fields = Object.keys(COPY_FIELDS).filter((k) => chosen[k]);
        hidePopover();
        if (!fields.length) { ctx.flash(ctx.t('cdr.copyprops_cancelled')); return; }
        copyPropsMode = { active: true, fields };
        if (ctx.canvasRef) ctx.canvasRef.style.cursor = 'crosshair';
        ctx.flash(t('cdr.copyprops_pick'));
      } }, t('cdr.ok'))));
  });
  return getCopyPropsMode();
}

/** Apply the selected field groups from src to current selection. One undo step. */
export function applyCopiedFields(ctx, src) {
  if (!copyPropsMode || !src || !ctx.selection || !ctx.selection.length) return false;
  const snap = ctx.styleSnapshot(src);
  const fields = new Set();
  for (const group of copyPropsMode.fields) for (const k of (COPY_FIELDS[group] || [])) fields.add(k);
  const before = ctx.snapshot();
  for (const dst of ctx.selection) {
    for (const k of fields) {
      if (snap[k] === undefined) continue;
      if (k === 'gradient' || k === 'pattern' || k === 'shadow' || k === 'filterChain') {
        dst[k] = snap[k] ? JSON.parse(JSON.stringify(snap[k])) : undefined;
      } else dst[k] = snap[k];
    }
  }
  ctx.commitHistory(before);
  copyPropsMode = null;
  if (ctx.canvasRef) ctx.canvasRef.style.cursor = 'crosshair';
  ctx.redraw(); ctx.updatePanels(); ctx.updateColorChips();
  return true;
}

export function mount(ctx) {
  // Entry points are wired from property bar and object menu.
}
