// Overlay layer stack: toast, modal, confirm, popover, tooltip. Esc closes the topmost layer.

import { h, qs, qsa } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const stack = [];
export function pushLayer(closeFn) { stack.push(closeFn); }
export function popLayer() { const fn = stack.pop(); if (fn) { try { fn(); } catch { /* ignore */ } } return !!fn; }
export function closeTopLayer() { if (stack.length) { const fn = stack.pop(); try { fn(); } catch { /* ignore */ } return true; } return false; }
export function layerCount() { return stack.length; }

function layersRoot() { return qs('#layers') || document.body; }

/* ---------------- toast ---------------- */
let toastHost = null;
export function toast(msg, kind = 'info', opts = {}) {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host', id: 'toast-host' });
    document.body.appendChild(toastHost);
  }
  while (toastHost.children.length >= 3) toastHost.removeChild(toastHost.firstChild);
  const ic = kind === 'ok' ? 'check' : kind === 'err' ? 'error' : kind === 'warn' ? 'warn' : 'info';
  const el = h('div', { class: `toast toast--${kind}`, role: 'status', html: `${icon(ic, 16)}<span class="toast__msg"></span>` });
  el.querySelector('.toast__msg').textContent = msg;
  if (opts.action) {
    const btn = h('button', { class: 'toast__act', onclick: () => { try { opts.action.onClick(); } finally { dismiss(); } } }, opts.action.label);
    el.appendChild(btn);
  }
  const host = toastHost;
  const dur = kind === 'err' ? 6000 : 4000;
  let timer = setTimeout(dismiss, dur);
  function dismiss() {
    clearTimeout(timer);
    if (!el.parentNode) return;
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 220);
  }
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, 1800); });
  host.appendChild(el);
  requestAnimationFrame(() => { host.scrollTop = host.scrollHeight; });
  return dismiss;
}

/* ---------------- modal ---------------- */
export function openModal({ title, body, buttons = [], size = '', onClose = null, dismissible = true }) {
  const card = h('div', { class: `modal__card ${size ? 'modal__card--' + size : ''}`, role: 'dialog', 'aria-modal': 'true' });
  const head = h('div', { class: 'modal__head' });
  if (title) head.appendChild(h('div', { class: 'modal__title' }, title));
  head.appendChild(h('span', { class: 'grow' }));
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': t('common.close'), html: icon('close', 16), onclick: () => close() });
  head.appendChild(closeBtn);
  card.appendChild(head);
  const bodyEl = h('div', { class: 'modal__body' });
  if (typeof body === 'string') bodyEl.textContent = body;
  else if (body) bodyEl.appendChild(body);
  card.appendChild(bodyEl);
  let foot = null;
  if (buttons.length) {
    foot = h('div', { class: 'modal__foot' });
    for (const b of buttons) {
      const btn = h('button', { class: `btn ${b.kind ? 'btn--' + b.kind : 'btn--ghost'}`, onclick: async () => {
        if (b.onClick) { const r = await b.onClick(close); if (r === false) return; }
        close();
      } }, b.label);
      if (b.id) btn.dataset.act = b.id;
      foot.appendChild(btn);
    }
    card.appendChild(foot);
  }
  const modal = h('div', { class: 'modal' }, card);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    modal.remove();
    const i = stack.indexOf(close);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  }
  if (dismissible) {
    modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
    pushLayer(close);
  }
  layersRoot().appendChild(modal);
  const first = card.querySelector('input, textarea, select, .btn--primary, .btn');
  if (first) setTimeout(() => { try { first.focus(); } catch { /* ignore */ } }, 30);
  return { close, el: card, body: bodyEl, foot };
}

export function confirmDialog({ title = t('modal.confirm_title'), message, okLabel = t('common.ok'), cancelLabel = t('common.cancel'), danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title,
      body: h('div', {}, message),
      size: 'sm',
      buttons: [
        { label: cancelLabel, kind: 'ghost', onClick: () => { result = false; } },
        { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: () => { result = true; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

/* ---------------- popover ---------------- */
let activePop = null;
export function closePopover() {
  if (activePop) {
    const p = activePop;
    activePop = null;
    // Drop the outside-click listener together with the popover: a leftover listener from an
    // earlier popover would otherwise close whatever popover is opened next.
    if (p._onDown) { document.removeEventListener('mousedown', p._onDown, true); p._onDown = null; }
    p.remove();
    const i = stack.indexOf(p._close);
    if (i >= 0) stack.splice(i, 1);
  }
}
export function openPopover(anchor, content, opts = {}) {
  closePopover();
  const pop = h('div', { class: 'popover', role: 'dialog' });
  if (typeof content === 'string') pop.innerHTML = content; else pop.appendChild(content);
  if (opts.width) pop.style.width = opts.width + 'px';
  layersRoot().appendChild(pop);
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = r.left;
  if (left + pr.width > window.innerWidth - 12) left = Math.max(12, r.right - pr.width);
  let top = r.bottom + 6;
  if (top + pr.height > window.innerHeight - 12) top = Math.max(12, r.top - pr.height - 6);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  const close = () => closePopover();
  pop._close = close;
  activePop = pop;
  pushLayer(close);
  const onDown = (e) => {
    if (activePop !== pop) { document.removeEventListener('mousedown', onDown, true); pop._onDown = null; return; }
    if (!pop.contains(e.target) && !anchor.contains(e.target)) { document.removeEventListener('mousedown', onDown, true); pop._onDown = null; close(); }
  };
  pop._onDown = onDown;
  setTimeout(() => { if (activePop === pop) document.addEventListener('mousedown', onDown, true); }, 0);
  return pop;
}

/* ---------------- tooltip (data-tip) ---------------- */
let tipEl = null;
let tipTimer = null;
export function initTooltips() {
  document.addEventListener('mouseover', (e) => {
    const target = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (!target) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(target), 350);
  });
  document.addEventListener('mouseout', (e) => {
    const target = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (target) hideTip();
  });
  document.addEventListener('mousedown', hideTip, true);
  window.addEventListener('blur', hideTip);
}
function showTip(target) {
  const text = target.getAttribute('data-tip');
  if (!text) return;
  hideTip();
  tipEl = h('div', { class: 'tip' });
  tipEl.textContent = text;
  document.body.appendChild(tipEl);
  const r = target.getBoundingClientRect();
  const tr = tipEl.getBoundingClientRect();
  let left = r.left + r.width / 2 - tr.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - tr.width - 8));
  let top = r.top - tr.height - 8;
  if (top < 8) top = r.bottom + 8;
  tipEl.style.left = left + 'px';
  tipEl.style.top = top + 'px';
}
function hideTip() {
  clearTimeout(tipTimer);
  if (tipEl) { tipEl.remove(); tipEl = null; }
}

/* ---------------- drawer ---------------- */
export function openDrawer({ title, iconName = 'sliders', body, foot, wide = false, onClose = null, headerExtra = null }) {
  const drawer = h('div', { class: `drawer ${wide ? 'drawer--wide' : ''}`, role: 'dialog', 'aria-modal': 'true' });
  drawer.appendChild(h('div', { class: 'drawer__edge' }));
  const head = h('div', { class: 'drawer__head' });
  head.appendChild(h('div', { class: 'drawer__title', html: `${icon(iconName, 18)}<span></span>` }));
  head.querySelector('span').textContent = title;
  if (headerExtra) head.appendChild(headerExtra);
  head.appendChild(h('span', { class: 'grow' }));
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': t('common.close'), html: icon('close', 17), onclick: () => close() });
  head.appendChild(closeBtn);
  drawer.appendChild(head);
  const bodyEl = h('div', { class: 'drawer__body' });
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  drawer.appendChild(bodyEl);
  if (foot) drawer.appendChild(foot);
  const scrim = h('div', { class: 'scrim', onclick: () => close() });
  layersRoot().appendChild(scrim);
  layersRoot().appendChild(drawer);
  const bodyShell = qs('.body');
  if (bodyShell) bodyShell.setAttribute('inert', '');
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    drawer.classList.add('is-leaving');
    scrim.style.opacity = '0';
    scrim.style.transition = 'opacity 180ms';
    if (bodyShell) bodyShell.removeAttribute('inert');
    setTimeout(() => { drawer.remove(); scrim.remove(); }, 190);
    const i = stack.indexOf(close);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  }
  pushLayer(close);
  return { close, el: drawer, body: bodyEl, foot, head };
}
