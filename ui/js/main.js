// App bootstrap: settings → theme/lang → shell wiring → pages → shortcuts → smoke test.

import { h, qs, qsa, clear, debounce } from './dom.js';
import { state, patch, on, emit } from './store.js';
import { call, on as onEvent, currentWindow, currentWebview } from './api.js';
import { t, setLang, applyI18n, getLang, distLabel } from './i18n.js';
import { icon, brandMark } from './icons.js';
import { segmented } from './widgets.js';
import { toast, openModal, confirmDialog, closeTopLayer, layerCount, initTooltips, pushLayer } from './layers.js';
import * as A from './actions.js';
import { createDataPage } from './pages/data.js';
import { createConfigPage } from './pages/config.js';
import { createModelPage } from './pages/model.js';
import { createParamsPage } from './pages/params.js';
import { createResultsPage } from './pages/results.js';
import { openStudio } from './studio/studio.js';
import * as R from './recent.js';

const consoleErrors = [];
const origError = console.error.bind(console);
console.error = (...args) => { consoleErrors.push(args.map((a) => (a && a.message) || String(a)).join(' ')); origError(...args); };

const PAGES = ['data', 'config', 'model', 'params', 'results'];
const pageViews = {};
let langSeg = null;
let win = null;
let allowClose = false;
/* V3.6: run progress + ETA tracking */
let runStartTs = 0;
let runPct = 0;
let runTimer = null;
let runHideTimer = null;

function bootThemeFromMirror() {
  try {
    const th = localStorage.getItem('st.theme');
    if (th === 'paper' || th === 'ink') document.documentElement.setAttribute('data-theme', th);
    const lg = localStorage.getItem('st.lang');
    if (lg === 'en' || lg === 'zh') document.documentElement.setAttribute('data-lang', lg);
  } catch { /* ignore */ }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'paper' ? 'paper' : 'ink');
  try { localStorage.setItem('st.theme', theme); } catch { /* ignore */ }
  const btn = qs('#theme-toggle');
  const dark = document.documentElement.getAttribute('data-theme') !== 'paper';
  btn.innerHTML = icon(dark ? 'sun' : 'moon', 17);
  btn.title = dark ? t('top.theme_to_paper') : t('top.theme_to_ink');
  btn.setAttribute('aria-label', t('top.theme'));
  emit('theme:changed', theme);
}

function paintTopbar() {
  qs('#brand-slot').innerHTML = brandMark(28);
  qs('#btn-studio').innerHTML = icon('chart', 15) + `<span>${t('top.studio')}</span>`;
  paintRunButton();
  // lang switch
  const host = qs('#lang-switch');
  clear(host);
  langSeg = segmented([{ id: 'zh', label: '中' }, { id: 'en', label: 'EN' }], getLang(), async (id) => {
    setLang(id);
    try { localStorage.setItem('st.lang', id); } catch { /* ignore */ }
    await call('set_settings', { patch: { lang: id } });
    if (state.settings) state.settings.lang = id;
    refreshAllText();
  }, { cls: 'segmented--sm' });
  host.appendChild(langSeg);
  qs('#theme-toggle').innerHTML = icon(document.documentElement.getAttribute('data-theme') === 'paper' ? 'moon' : 'sun', 17);
}

function paintRunButton() {
  const btn = qs('#btn-run');
  if (state.running) btn.innerHTML = icon('stop', 15) + `<span>${t('top.cancel')}</span>`;
  else btn.innerHTML = icon('play', 15) + `<span>${t('top.run')}</span><kbd>F5</kbd>`;
}

function setPill(st, text) {
  const pill = qs('#state-pill');
  pill.dataset.state = st;
  qs('#state-text').textContent = text;
}

function paintStatus() {
  const mode = state.model ? state.model.mode : 'fit';
  const modeLabel = t('model.' + mode);
  const sc = state.schema;
  qs('#sb-mode').innerHTML = icon('model', 13) + `<span>${modeLabel}</span>`;
  const left = qs('#sb-left');
  if (sc && sc.cols > 0) {
    left.textContent = `${sc.dataset} · ${sc.rows.toLocaleString('en-US')} × ${sc.cols} · ${t('cfg.summary', { e: sc.counts.enabled, n: sc.cols, o: sc.counts.output })}`;
  } else left.textContent = t('status.ready');
  const pk = state.precheck;
  qs('#sb-mem').innerHTML = pk ? `${icon('database', 13)}<span>${(pk.peak_memory_bytes / 1024 / 1024).toFixed(1)} MB</span>` : '';
  qs('#sb-right').textContent = `v${(state.info && state.info.version) || '5.1.0'} · Aurora${state.info && state.info.webview ? ' · WV ' + String(state.info.webview).split('.')[0] : ''}`;
  const proj = qs('#proj-name');
  const projT = proj.querySelector('.proj-btn__t');
  const projLabel = state.schema && state.schema.dataset ? state.schema.dataset : t('top.untitled');
  if (projT) projT.textContent = projLabel; else proj.textContent = projLabel;
  proj.classList.toggle('has-recent', (state.recent || []).length > 0);
  qs('#app').classList.toggle('is-dirty', !!state.dirty);
}

function refreshAllText() {
  applyI18n(document);
  paintTopbar();
  // nav labels are data-i18n → applied; update page views
  for (const k of PAGES) if (pageViews[k] && pageViews[k].update) pageViews[k].update();
  paintStatus();
}

function showPage(name) {
  qsa('.page').forEach((p) => {
    const on_ = p.dataset.page === name;
    p.hidden = !on_;
    if (on_) { p.classList.remove('is-enter'); void p.offsetWidth; p.classList.add('is-enter'); }
  });
  qsa('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.page === name));
  const pv = pageViews[name];
  if (pv && pv.update) pv.update();
  paintStatus();
}

function wireShell() {
  // nav
  qsa('.nav-item').forEach((b) => b.addEventListener('click', () => A.switchPage(b.dataset.page)));
  qsa('[data-ico]').forEach((el) => { el.innerHTML = icon(el.dataset.ico, 16); });

  // theme
  qs('#theme-toggle').addEventListener('click', async () => {
    const next = document.documentElement.getAttribute('data-theme') === 'paper' ? 'ink' : 'paper';
    applyTheme(next);
    if (state.settings) state.settings.theme = next;
    try { await call('set_settings', { patch: { theme: next } }); } catch { /* ignore */ }
  });

  // studio & run
  qs('#btn-studio').addEventListener('click', () => openStudio());

  // recent projects dropdown (top-bar project name)
  const projBtn = qs('#proj-name');
  if (projBtn) projBtn.addEventListener('click', () => R.openRecentPopover(qs('#proj-name')));
  qs('#btn-run').addEventListener('click', () => { if (state.running) A.cancelRun(); else A.runSimulation(); });

  // collapse sidebar
  qs('#btn-collapse').addEventListener('click', async () => {
    const app = qs('#app');
    const collapsed = !app.classList.contains('is-collapsed');
    app.classList.toggle('is-collapsed', collapsed);
    const lbl = qs('#btn-collapse span:last-child');
    if (lbl) lbl.textContent = collapsed ? t('nav.expand') : t('nav.collapse');
    qs('#btn-collapse').innerHTML = icon(collapsed ? 'expand' : 'collapse', 16) + `<span>${collapsed ? t('nav.expand') : t('nav.collapse')}</span>`;
    if (state.settings) state.settings.sidebar_collapsed = collapsed;
    try { await call('set_settings', { patch: { sidebar_collapsed: collapsed } }); } catch { /* ignore */ }
  });

  // window controls
  win = currentWindow();
  qsa('.winctrl__btn').forEach((b) => {
    b.innerHTML = icon(b.dataset.win === 'min' ? 'winMin' : b.dataset.win === 'max' ? 'winMax' : 'winClose', 15);
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!win) return;
      try {
        if (b.dataset.win === 'min') await win.minimize();
        else if (b.dataset.win === 'max') { await win.toggleMaximize(); refreshMaxIcon(); }
        else await win.close();
      } catch (err) { /* ignore */ }
    });
  });
  const topbar = qs('#topbar');
  topbar.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, input, select, textarea, .segmented, .winctrl')) return;
    if (win) { try { win.startDragging(); } catch { /* ignore */ } }
  });
  topbar.addEventListener('dblclick', async (e) => {
    if (e.target.closest('button, input, .segmented, .winctrl')) return;
    if (win) { try { await win.toggleMaximize(); refreshMaxIcon(); } catch { /* ignore */ } }
  });
  window.addEventListener('resize', debounce(refreshMaxIcon, 120));
  async function refreshMaxIcon() {
    if (!win) return;
    try {
      const max = await win.isMaximized();
      const b = qs('.winctrl__btn[data-win="max"]');
      if (b) b.innerHTML = icon(max ? 'winRestore' : 'winMax', 15);
    } catch { /* ignore */ }
  }
  refreshMaxIcon();

  // close interception (unsaved dirty state)
  try {
    if (win && win.onCloseRequested) {
      win.onCloseRequested(async (event) => {
        if (allowClose) return;
        if (!state.dirty) return;
        event.preventDefault();
        const ok = await confirmDialog({ title: t('modal.confirm_close_title'), message: t('modal.confirm_close_body'), danger: true });
        if (ok) {
          allowClose = true;
          // Destroying the window (or asking the Rust side to exit) avoids re-entering the close-requested
          // handler and guarantees the WebView2 child processes are torn down with the app.
          try { await call('quit_app'); } catch { try { await win.destroy(); } catch { try { await win.close(); } catch { /* ignore */ } } }
        }
      });
    }
  } catch { /* ignore */ }

  // drag & drop via Tauri webview events (real file paths)
  try {
    const wv = currentWebview();
    if (wv && wv.onDragDropEvent) {
      wv.onDragDropEvent((event) => {
        const p = event.payload || {};
        if (p.type === 'enter' || p.type === 'over') emit('drag:over', p);
        else if (p.type === 'leave') emit('drag:leave');
        else if (p.type === 'drop') {
          emit('drag:leave');
          const paths = p.paths || [];
          if (paths.length > 1) toast(t('toast.multi_drop'), 'info');
          if (paths.length) A.importFile(paths[0]);
        }
      });
    }
  } catch { /* ignore */ }
}

function paintRunProgress(pct) {
  const wrap = qs('#sb-prog');
  if (!wrap) return;
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  runPct = p;
  wrap.hidden = false;
  const fill = qs('#sb-prog-fill');
  if (fill) fill.style.width = p.toFixed(1) + '%';
  const pctEl = qs('#sb-prog-pct');
  if (pctEl) pctEl.textContent = Math.round(p) + '%';
  const etaEl = qs('#sb-prog-eta');
  if (!etaEl) return;
  if (p >= 100) { etaEl.textContent = t('status.eta_done'); return; }
  const elapsed = Math.max(0, (performance.now() - runStartTs) / 1000);
  // Average-throughput estimate; displayed as whole seconds (>= 1 while running).
  const rate = Math.max(p, 2) / Math.max(elapsed, 0.35);
  const eta = Math.max(1, Math.ceil((100 - p) / Math.max(rate, 1e-6)));
  etaEl.textContent = t('status.eta', { s: eta });
}

function startRunProgress() {
  const wrap = qs('#sb-prog');
  if (!wrap) return;
  runStartTs = performance.now();
  runPct = 0;
  clearTimeout(runHideTimer);
  clearInterval(runTimer);
  wrap.hidden = false;
  wrap.classList.add('is-running');
  paintRunProgress(0);
  runTimer = setInterval(() => { paintRunProgress(state.running ? runPct : 100); }, 500);
}

function stopRunProgress(done = true) {
  clearInterval(runTimer);
  runTimer = null;
  const wrap = qs('#sb-prog');
  if (!wrap) return;
  wrap.classList.remove('is-running');
  if (!done) { wrap.hidden = true; return; }
  paintRunProgress(100);
  clearTimeout(runHideTimer);
  runHideTimer = setTimeout(() => { if (!state.running) wrap.hidden = true; }, 1400);
}

function wireKeys() {
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    const inInput = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
    if (e.key === 'F5') { e.preventDefault(); if (state.running) A.cancelRun(); else A.runSimulation(); return; }
    if (e.key === 'Escape') {
      if (inInput) return;
      closeTopLayer();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); A.saveProjectFlow(); return; }
      if (k === 'o') { e.preventDefault(); A.openProjectFlow(); return; }
      if (['1', '2', '3', '4', '5'].includes(e.key)) { e.preventDefault(); A.switchPage(PAGES[Number(e.key) - 1]); return; }
    }
  });
}

function wireEvents() {
  on('page:changed', (p) => showPage(p));
  on('run:start', () => {
    setPill('running', t('top.running'));
    qs('#runbar').hidden = false;
    startRunProgress();
    paintRunButton();
  });
  on('run:done', () => {
    qs('#runbar').hidden = true;
    stopRunProgress(true);
    paintRunButton();
    setPill(state.results ? 'done' : 'ready', state.results ? t('top.done') : t('top.ready'));
    paintStatus();
  });
  on('state:precheck', () => { paintStatus(); });
  on('state:results', () => {
    if (!state.running) setPill(state.results ? (state.stale ? 'stale' : 'done') : 'ready', state.results ? (state.stale ? t('top.stale') : t('top.done')) : t('top.ready'));
    paintStatus();
  });
  on('state:model', () => paintStatus());
  on('state:schema', () => paintStatus());
  on('state:recent', () => paintStatus());
  on('project:saved', () => paintStatus());
  onEvent('run_progress', (p) => {
    if (p && p.phase) {
      const phaseName = ({ prep: '准备', sample: '抽样', algo: '计算', stats: '统计', sens: '敏感性', conv: '收敛' })[p.phase] || p.phase;
      qs('#sb-left').textContent = `${getLang() === 'en' ? 'progress' : '进度'} · ${phaseName} ${Number(p.pct || 0).toFixed(0)}%`;
      if (runStartTs && state.running) paintRunProgress(p.pct);
    }
  });
  onEvent('state_stale', () => { /* pill handled via state */ });
}

async function smoke() {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const checks = [
    ['#app', !!qs('#app')], ['#topbar', !!qs('#topbar')], ['.sidebar', !!qs('.sidebar')], ['#statusbar', !!qs('#statusbar')],
    ['.page[data-page="data"]', !!qs('.page[data-page="data"]')], ['canvas?', true],
  ];
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const hasEmoji = emojiRe.test(document.body.innerText || '');
  const missing = checks.filter(([, ok]) => !ok).map(([n]) => n);
  const ok = missing.length === 0 && consoleErrors.length === 0 && !hasEmoji;
  const detail = ok ? 'ok' : `missing=${missing.join(',')}; errors=${consoleErrors.slice(0, 2).join(' | ')}; emoji=${hasEmoji}`;
  try { await call('smoke_report', { ok, detail }); } catch (e) { /* ignore */ }
}

async function boot() {
  bootThemeFromMirror();
  try {
    await A.initApp();
  } catch (e) {
    origError('init failed', e);
    document.body.appendChild(h('div', { class: 'modal' }, h('div', { class: 'modal__card' }, h('div', { class: 'modal__body' }, '初始化失败：' + ((e && e.message) || e)))));
    return;
  }
  const settings = state.settings || {};
  setLang(settings.lang || 'zh');
  applyTheme(settings.theme || 'ink');
  if (settings.sidebar_collapsed) qs('#app').classList.add('is-collapsed');
  paintTopbar();
  applyI18n(document);
  // collapse button initial
  qs('#btn-collapse').innerHTML = icon(settings.sidebar_collapsed ? 'expand' : 'collapse', 16) + `<span>${settings.sidebar_collapsed ? t('nav.expand') : t('nav.collapse')}</span>`;

  // mount pages
  const content = qs('#content');
  pageViews.data = createDataPage();
  pageViews.config = createConfigPage();
  pageViews.model = createModelPage();
  pageViews.params = createParamsPage();
  pageViews.results = createResultsPage();
  for (const k of PAGES) content.appendChild(pageViews[k].el);

  initTooltips();
  wireShell();
  wireKeys();
  wireEvents();

  showPage('data');
  paintStatus();

  // initial results state (if a prior run exists in state — not persisted, so usually none)
  if (!state.results) setPill('ready', t('top.ready'));
  try { await call('set_settings', { patch: { last_boot_ms: Math.round(performance.now()) } }); } catch { /* ignore */ }

  if (state.info && state.info.guismoke) {
    smoke();
  }
}

boot();
