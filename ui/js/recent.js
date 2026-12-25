// Recent projects (F1): shared UI for the top-bar popover and the data-page card.
//
// `state.recent` is the single source of truth (RecentProject[] newest first, from Rust).
// Both entry points re-render on the `state:recent` event.

import { h, qs } from './dom.js';
import { state, patch } from './store.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { badge } from './widgets.js';
import { toast, confirmDialog, openPopover, closePopover } from './layers.js';
import { call } from './api.js';
import { refreshAllAfterProject, relocateModal, errText } from './actions.js';

/** File name without a trailing `.stproj` (case-insensitive). */
export function baseName(p) {
  const s = String(p || '').trim();
  const base = s.split(/[\\/]/).pop() || '';
  return base.toLowerCase().endsWith('.stproj') ? base.slice(0, -7) : base;
}

/** Middle-ellipsis for long paths: keep the head (drive / first segment) and the file name. */
export function shortPath(p, max = 34) {
  const s = String(p || '');
  if (s.length <= max) return s;
  const parts = s.split(/[\\/]/).filter((x) => x !== '');
  const tail = parts.length ? parts[parts.length - 1] : s;
  const keep = Math.max(2, max - tail.length - 2);
  return s.slice(0, keep) + '…' + '\\' + tail;
}

/** Pull the authoritative list from Rust. */
export async function refreshRecent() {
  try { patch({ recent: await call('recent_projects') }); } catch { /* keep the last list */ }
}

/** Build the `.rcpt-list` node shared by the popover and the data-page card. */
export function recentRows(items, opts = {}) {
  const list = h('div', { class: 'rcpt-list' });
  for (const it of items || []) {
    const gone = it.exists === false;
    const row = h('div', {
      class: `rcpt-row ${gone ? 'is-gone' : ''}`,
      role: 'button', tabindex: '0',
      dataset: { path: it.path },
      title: it.path,
      onclick: () => { if (opts.onPick) opts.onPick(it.path); else openRecentProject(it.path); },
      onkeydown: (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (opts.onPick) opts.onPick(it.path); else openRecentProject(it.path);
      },
    },
    h('span', { class: 'rcpt-row__main' },
      h('span', { class: 'rcpt-row__name trunc' }, it.name || baseName(it.path)),
      h('span', { class: 'rcpt-row__path trunc', title: it.path }, shortPath(it.path)),
      h('span', { class: 'rcpt-row__time' }, it.opened_at || ''),
      gone ? badge(t('recent.missing'), 'badge--warn rcpt-row__badge') : null),
    h('button', {
      class: 'rcpt-row__x', type: 'button', 'aria-label': t('recent.remove'), title: t('recent.remove'),
      html: icon('trash', 14),
      onclick: (e) => { e.stopPropagation(); removeRecent(it.path); },
    }));
    list.appendChild(row);
  }
  return list;
}

/** Top-bar dropdown: recent list + open / clear actions. */
export function openRecentPopover(anchor) {
  const items = state.recent || [];
  const panel = h('div', { class: 'rcpt-pop' },
    h('div', { class: 'rcpt-pop__head' }, h('span', { class: 'card__title', html: icon('clock', 15) + `<span>${t('recent.title')}</span>` })),
    items.length ? recentRows(items, { onPick: (p) => { closePopover(); openRecentProject(p); } })
      : h('div', { class: 'rcpt-pop__empty small dim' }, t('recent.empty')),
    h('div', { class: 'rcpt-pop__foot' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', html: icon('open', 14) + `<span>${t('recent.open_project')}</span>`, onclick: () => { closePopover(); openProjectFlowSafe(); } }),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', disabled: !items.length, html: icon('trash', 14) + `<span>${t('recent.clear')}</span>`, onclick: () => clearRecent() })));
  openPopover(anchor, panel, { width: 320 });
  const pop = qs('.popover');
  if (pop) pop.classList.add('popover--rcpt');
}

/** If the recent-projects popover is currently open, rebuild it from the fresh `state.recent`. */
function refreshOpenPopover() {
  const pop = qs('.popover--rcpt');
  const anchor = qs('#proj-name');
  if (pop && anchor) openRecentPopover(anchor);
}

/** Deferred import keeps recent.js free of a hard dependency on the project-open flow. */
async function openProjectFlowSafe() {
  try {
    const A = await import('./actions.js');
    await A.openProjectFlow();
  } catch { /* ignore */ }
}

/** Open a project straight from the recent list (no system file dialog). */
export async function openRecentProject(path) {
  const item = (state.recent || []).find((r) => r.path === path);
  if (!item || !item.exists) {
    const ok = await confirmDialog({
      title: t('recent.gone_title'), message: t('recent.gone_body', { path }),
      okLabel: t('recent.gone_remove'), cancelLabel: t('common.cancel'), danger: true,
    });
    if (ok) await removeRecent(path);
    return;
  }
  try {
    const r = await call('open_project', { path });
    if (r.relocation) { relocateModal(r.relocation, r.path); return; }
    await refreshAllAfterProject();
    patch({ dirty: false, projectPath: r.path });
    await refreshRecent();
    if (r.warnings && r.warnings.length) toast(r.warnings[0], 'warn');
    toast(t('toast.opened', { name: baseName(r.path) }), 'ok');
  } catch (e) { toast(errText(e), 'err'); }
}

/** Remove one entry (idempotent; never opens the project, never asks for confirmation). */
export async function removeRecent(path) {
  try {
    const recent = await call('recent_remove', { path });
    patch({ recent });
    refreshOpenPopover();
    toast(t('recent.removed'), 'ok');
  } catch (e) { toast(errText(e), 'err'); }
}

/** Clear the whole list after an explicit confirmation. */
export async function clearRecent() {
  const ok = await confirmDialog({ title: t('recent.clear_confirm_title'), message: t('recent.clear_confirm_body'), okLabel: t('recent.clear'), cancelLabel: t('common.cancel'), danger: true });
  if (!ok) return;
  try {
    const recent = await call('recent_clear');
    patch({ recent: recent || [] });
    refreshOpenPopover();
    toast(t('recent.cleared'), 'info');
  } catch (e) { toast(errText(e), 'err'); }
}
