// V6.5 B5: CorelDRAW docker chrome — 24px title bar, pin/close/scroll,
// subtabs, collapsible parameter groups and Apply / Apply to Duplicate / Reset row.
// Zero new top-level [data-docker-tab] or [data-docker-alias].

export const DOCKER_CHROME_SPEC = {
  titlebarH: 24,
  actions: ['apply', 'applyDuplicate', 'reset'],
  subtabs: ['general', 'objects', 'styles'],
  groups: ['parameters', 'appearance', 'options'],
};

const DOCKER_ICON_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true" style="pointer-events:none" '
  + 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">'
  + '<rect x="2" y="2.5" width="12" height="11"/><path d="M2 6 H14 M5.5 6 V13.5"/></svg>';

let titleEl = null;
let pinEl = null;
let capturedParams = null;

function activeTabLabel(ctx) {
  const on = document.querySelector('.v41-docker-tab.is-on');
  return on ? on.textContent.trim() : ctx.t('cdr.docker_object');
}

/** Update the 24px title bar from the active docker tab. */
export function syncTitle(ctx) {
  if (!titleEl) return;
  titleEl.textContent = activeTabLabel(ctx);
}

/** Return read-only chrome state for __draw.v65DockerChrome(). */
export function state(ctx) {
  const subtabs = document.querySelectorAll('.v65-docker-subtabs .v65-docker-sub').length;
  const groups = document.querySelectorAll('.v65-docker-group').length;
  const actions = document.querySelectorAll('.v65-docker-actions button').length;
  return {
    pinned: !!(ctx.v65Session && ctx.v65Session.dockerPinned),
    title: titleEl ? titleEl.textContent : '',
    subtabs, groups, actions,
  };
}

function captureParams() {
  const ids = ['#v53-xform-wpct', '#v53-xform-hpct', '#v53-xform-center', '#v53-repeat-count'];
  capturedParams = {};
  for (const sel of ids) {
    const el = document.querySelector(sel);
    if (el) capturedParams[sel] = el.value;
  }
}

function restoreParams(ctx) {
  const before = ctx.snapshot();
  if (capturedParams) {
    for (const [sel, val] of Object.entries(capturedParams)) {
      const el = document.querySelector(sel);
      if (el) el.value = val;
    }
  }
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  ctx.flash(ctx.t('cdr.v65_docker_reset'));
}

export function mount(ctx) {
  const head = document.querySelector('.v41-docker-head');
  const dockers = ctx.qs('#draw-dockers');
  const main = document.querySelector('.draw-main');
  if (!head || !dockers) return;

  const bar = ctx.h('div', { class: 'v65-docker-titlebar' });
  const iconWrap = ctx.h('span', { class: 'v65-docker-icon', html: DOCKER_ICON_SVG });
  titleEl = ctx.h('span', { class: 'v65-docker-title' }, activeTabLabel(ctx));
  pinEl = ctx.h('button', {
    class: 'v65-docker-pin is-on', type: 'button',
    title: ctx.t('cdr.v65_docker_pin'),
    onclick: (e) => {
      e.stopPropagation();
      const pinned = !ctx.v65Session.dockerPinned;
      ctx.v65Session.dockerPinned = pinned;
      pinEl.classList.toggle('is-on', pinned);
      dockers.classList.toggle('is-auto-hide', !pinned);
      if (main) main.classList.toggle('is-docker-autohide', !pinned);
      ctx.flash(ctx.t(pinned ? 'cdr.v65_docker_pinned' : 'cdr.v65_docker_autohide'));
    },
  }, '');
  // Pure inline SVG pin (no emoji).
  pinEl.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" style="pointer-events:none" '
    + 'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M6 2.5 L9.5 2.5 L9 7 L12 9.5 L11 10.5 L8.5 9.5 L8 13.5"/></svg>';

  const closeBtn = ctx.h('button', {
    class: 'v65-docker-close', type: 'button', title: ctx.t('cdr.v65_docker_close'),
    onclick: (e) => {
      e.stopPropagation();
      ctx.toggleDockerCollapse(true);
      ctx.flash(ctx.t('cdr.v65_docker_closed'));
    },
  }, '×');
  const scrollUp = ctx.h('button', {
    class: 'v65-docker-scroll', type: 'button', title: ctx.t('cdr.v65_docker_scroll'),
    onclick: (e) => { e.stopPropagation(); const tabs = ctx.qs('#docker-tabs'); if (tabs) tabs.scrollLeft -= 96; },
  }, '▲');
  const scrollDown = ctx.h('button', {
    class: 'v65-docker-scroll', type: 'button', title: ctx.t('cdr.v65_docker_scroll'),
    onclick: (e) => { e.stopPropagation(); const tabs = ctx.qs('#docker-tabs'); if (tabs) tabs.scrollLeft += 96; },
  }, '▼');
  bar.append(iconWrap, titleEl, ctx.h('span', { class: 'grow' }), pinEl, closeBtn, scrollUp, scrollDown);
  head.insertAdjacentElement('afterend', bar);

  dockers.addEventListener('pointerenter', () => {
    if (!ctx.v65Session.dockerPinned) dockers.classList.add('is-hover-open');
  });
  dockers.addEventListener('pointerleave', () => {
    dockers.classList.remove('is-hover-open');
  });

  // Per-page subtabs + collapsible parameter group + standard action row.
  document.querySelectorAll('.v41-docker-page').forEach((page) => {
    if (page.querySelector('.v65-docker-subtabs')) return;
    const subs = ctx.h('div', { class: 'v65-docker-subtabs' });
    const labels = ['cdr.v65_docker_sub_general', 'cdr.v65_docker_sub_objects', 'cdr.v65_docker_sub_styles'];
    for (const [i, key] of labels.entries()) {
      subs.appendChild(ctx.h('button', {
        class: `v65-docker-sub${i === 0 ? ' is-on' : ''}`, type: 'button',
        dataset: { v65Sub: key }, title: ctx.t(key),
        onclick: (e) => {
          e.stopPropagation();
          subs.querySelectorAll('.v65-docker-sub').forEach((b) => b.classList.remove('is-on'));
          e.currentTarget.classList.add('is-on');
        },
      }, ctx.t(key)));
    }
    page.insertBefore(subs, page.firstChild);

    const group = ctx.h('details', { class: 'v65-docker-group', open: true });
    group.appendChild(ctx.h('summary', {}, ctx.t('cdr.v65_docker_group_params')));
    group.appendChild(ctx.h('div', { class: 'v65-docker-group-body' }, ctx.t('cdr.v65_docker_group_hint')));
    group.addEventListener('toggle', () => { group.dataset.open = group.open ? 'true' : 'false'; });
    page.appendChild(group);

    const actions = ctx.h('div', { class: 'v65-docker-actions' });
    actions.appendChild(ctx.h('button', {
      class: 'dbtn dbtn--sm', type: 'button', title: ctx.t('cdr.v65_docker_apply'),
      onclick: (e) => {
        e.stopPropagation();
        captureParams();
        const ok = ctx.applyPercentTransform(false);
        ctx.flash(ctx.t(ok ? 'cdr.v65_applied' : 'cdr.flash_no_selection'), !ok);
      },
    }, ctx.t('cdr.v65_docker_apply')));
    actions.appendChild(ctx.h('button', {
      class: 'dbtn dbtn--sm', type: 'button', title: ctx.t('cdr.v65_docker_applydup'),
      onclick: (e) => {
        e.stopPropagation();
        captureParams();
        const ok = ctx.applyPercentTransform(true);
        ctx.flash(ctx.t(ok ? 'cdr.v65_applied' : 'cdr.flash_no_selection'), !ok);
      },
    }, ctx.t('cdr.v65_docker_applydup')));
    actions.appendChild(ctx.h('button', {
      class: 'dbtn dbtn--sm', type: 'button', title: ctx.t('cdr.v65_docker_reset'),
      onclick: (e) => { e.stopPropagation(); restoreParams(ctx); },
    }, ctx.t('cdr.v65_docker_reset')));
    page.appendChild(actions);
  });

  // Keep the title in sync with tab switches via DOM mutation (no state duplication).
  const tabs = ctx.qs('#docker-tabs');
  if (tabs) {
    new MutationObserver(() => syncTitle(ctx)).observe(tabs, { attributes: true, subtree: true, attributeFilter: ['class'] });
  }
}
