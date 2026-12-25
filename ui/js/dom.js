// DOM helpers: tiny hyperscript `h`, query helpers, formatters, misc utilities.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') {
        if (typeof v === 'string') el.style.cssText = v;
        else for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
        }
      } else if (k === 'dataset') {
        for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
      } else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === 'html') {
        el.innerHTML = v;
      } else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') {
        el[k] = v;
      } else if (v === true) {
        el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
  } else if (attrs !== undefined && attrs !== null && attrs !== false && attrs !== true) {
    if (attrs instanceof Node) children.unshift(attrs);
    else children.unshift(document.createTextNode(String(attrs)));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === undefined || c === null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

export function qs(sel, root = document) { return root.querySelector(sel); }
export function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }
export function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); return el; }

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms = 120) {
  let t = null;
  return function (...args) {
    if (t) clearTimeout(t);
    t = setTimeout(() => { t = null; fn.apply(this, args); }, ms);
  };
}

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

let toastFn = null;
export function setToast(fn) { toastFn = fn; }
export function toast(msg, kind = 'info', opts = {}) { if (toastFn) toastFn(msg, kind, opts); }

export const fmt = {
  isNum(v) { return typeof v === 'number' && isFinite(v); },
  num(v, d = 2) {
    if (!this.isNum(v)) return '—';
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  },
  auto(v) {
    if (!this.isNum(v)) return '—';
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e9 || a < 1e-4)) return v.toExponential(3);
    if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (a >= 100) return v.toFixed(2);
    if (a >= 1) return v.toFixed(3);
    return v.toFixed(4);
  },
  pct(v, d = 1) { return this.isNum(v) ? (v * 100).toFixed(d) + '%' : '—'; },
  bytes(n) {
    if (!this.isNum(n)) return '—';
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  },
  int(v) { return this.isNum(v) ? Math.round(v).toLocaleString('en-US') : '—'; },
};

export function parseNum(s, def = NaN) {
  if (typeof s === 'number') return isFinite(s) ? s : def;
  const t = String(s ?? '').trim().replace(/,/g, '');
  if (t === '') return def;
  const v = Number(t);
  return Number.isFinite(v) ? v : def;
}

export function deepGet(o, path, def = undefined) {
  try {
    const parts = Array.isArray(path) ? path : String(path).split('.');
    let cur = o;
    for (const p of parts) { if (cur == null) return def; cur = cur[p]; }
    return cur === undefined ? def : cur;
  } catch { return def; }
}

export function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }
export function idle(ms = 0) { return new Promise((r) => setTimeout(r, ms)); }
