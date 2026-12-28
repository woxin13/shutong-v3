// V6.1 D4: HTML5 drag-and-drop reordering of #v50-page-thumbs page thumbnails.
// Reuses draw.js reorderPage(from,to) so page order, activePage and undo stay single-source.

let dragFrom = null;

function thumbIndex(el) {
  if (!el || !el.dataset) return -1;
  const n = Number(el.dataset.index);
  return Number.isInteger(n) ? n : -1;
}

export function mount(ctx) {
  if (!ctx) return;
  const host = ctx.qs('#v50-page-thumbs');
  if (!host) return;

  const clearIndicators = () => {
    host.querySelectorAll('.is-dragover').forEach((b) => b.classList.remove('is-dragover'));
    host.querySelectorAll('.is-dragging').forEach((b) => b.classList.remove('is-dragging'));
  };

  host.addEventListener('dragstart', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.v50-page-thumb[data-index]') : null;
    const from = thumbIndex(btn);
    if (from < 0 || !ctx.pagesRef || ctx.pagesRef.length <= 1) { e.preventDefault(); return; }
    dragFrom = from;
    ctx.syncPageFromState();
    btn.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(from)); } catch { /* ignore */ }
    }
  });

  host.addEventListener('dragover', (e) => {
    if (dragFrom === null || dragFrom < 0) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const btn = e.target && e.target.closest ? e.target.closest('.v50-page-thumb[data-index]') : null;
    host.querySelectorAll('.is-dragover').forEach((b) => { if (b !== btn) b.classList.remove('is-dragover'); });
    if (btn && thumbIndex(btn) >= 0) btn.classList.add('is-dragover');
  });

  host.addEventListener('drop', (e) => {
    if (dragFrom === null || dragFrom < 0) return;
    e.preventDefault();
    const btn = e.target && e.target.closest ? e.target.closest('.v50-page-thumb[data-index]') : null;
    const to = thumbIndex(btn);
    const from = dragFrom;
    dragFrom = null;
    clearIndicators();
    if (to < 0 || to === from || !ctx.pagesRef || from >= ctx.pagesRef.length || to >= ctx.pagesRef.length) return;
    ctx.syncPageFromState();
    ctx.reorderPage(from, to);
    ctx.flash(ctx.t('cdr.page_reordered'));
  });

  host.addEventListener('dragend', () => {
    dragFrom = null;
    clearIndicators();
  });
}
