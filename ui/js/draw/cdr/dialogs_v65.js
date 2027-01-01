// V6.5 B7b: CorelDRAW dialogs — New Document, upgraded Page Setup, Outline Pen
// / Fill routing, Object Properties routing, Options/Customize (Ctrl+J) and appearance.
// Modals mount on body; all document mutations go through ctx with one undo step.

const PRESETS = {
  a4: [794, 1123], a3: [1123, 1587], a5: [559, 794],
  letter: [816, 1056], legal: [816, 1344], business: [420, 240],
};
const UNITS = ['px', 'mm', 'cm', 'in', 'pt'];

function makeModal(ctx, id, titleKey, buildBody) {
  let dlg = document.querySelector('#' + id);
  if (dlg) dlg.remove();
  dlg = ctx.h('div', { class: 'v65-dlg-mask', id, hidden: true });
  const panel = ctx.h('div', { class: 'v65-dlg-panel', role: 'dialog', 'aria-modal': 'true' });
  const head = ctx.h('div', { class: 'v65-dlg-head' },
    ctx.h('b', {}, ctx.t(titleKey)),
    ctx.h('span', { class: 'grow' }),
    ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', title: ctx.t('common.close'), onclick: () => hide() }, '×'));
  const body = ctx.h('div', { class: 'v65-dlg-body' });
  let hide = () => { dlg.hidden = true; };
  const onKey = (e) => { if (e.key === 'Escape' && !dlg.hidden) hide(); };
  hide = () => {
    dlg.hidden = true;
    document.removeEventListener('keydown', onKey);
  };
  buildBody(body, hide, ctx);
  panel.append(head, body);
  dlg.appendChild(panel);
  document.body.appendChild(dlg);
  document.addEventListener('keydown', onKey);
  dlg.hidden = false;
  return { dlg, hide };
}

function row(ctx, ...children) {
  return ctx.h('div', { class: 'draw-row v65-dlg-row' }, ...children);
}

function select(ctx, id, opts, value) {
  return ctx.h('select', { id, class: 'draw-sel' }, ...opts.map(([v, label]) =>
    ctx.h('option', { value: v, ...(v === value ? { selected: true } : {}) }, label)));
}

/** Toggle the gray / white chrome appearance (view session only, 0 history). */
export function setAppearance(theme, ctx) {
  const next = theme === 'white' ? 'white' : 'gray';
  ctx.v65Session.appearance = next;
  document.body.dataset.cdrAppearance = next;
  ctx.flash(ctx.t(next === 'white' ? 'cdr.v65_appearance_white' : 'cdr.v65_appearance_gray'));
  return next;
}

function readPagePatch(ctx, root) {
  const q = (s) => (root || document).querySelector(s);
  const preset = q('#v65-nd-preset'), orient = q('#v65-nd-orient'), unit = q('#v65-nd-unit');
  const w = q('#v65-nd-w'), h = q('#v65-nd-h'), bg = q('#v65-nd-bg');
  return {
    preset: preset && preset.value !== 'custom' ? preset.value : undefined,
    orientation: orient ? orient.value : 'portrait',
    unit: unit ? unit.value : ctx.docUnit,
    width: w ? Number(w.value) : undefined,
    height: h ? Number(h.value) : undefined,
    background: bg ? bg.value : undefined,
  };
}

/** Dialog 1: New Document — preset/orientation/unit/background; one atomic undo step. */
export function openNewDoc(ctx) {
  const cur = ctx.pagesRef && ctx.pagesRef[ctx.activePageIndex || 0];
  const unit = ctx.docUnit || 'px';
  return makeModal(ctx, 'v65-new-doc', 'cdr.v65_dlg_new', (body, hide) => {
    const preset = select(ctx, 'v65-nd-preset', [
      ['a4', 'A4'], ['letter', 'Letter'], ['business', ctx.t('cdr.v65_preset_business')], ['custom', ctx.t('cdr.v65_preset_custom')],
    ], 'a4');
    const orient = select(ctx, 'v65-nd-orient', [
      ['portrait', ctx.t('cdr.v65_orient_portrait')], ['landscape', ctx.t('cdr.v65_orient_landscape')],
    ], 'portrait');
    const unitSel = select(ctx, 'v65-nd-unit', UNITS.map((u) => [u, u]), unit);
    const w = ctx.h('input', { id: 'v65-nd-w', class: 'draw-num', type: 'number', min: '1', step: 'any', value: '794' });
    const h = ctx.h('input', { id: 'v65-nd-h', class: 'draw-num', type: 'number', min: '1', step: 'any', value: '1123' });
    const bg = ctx.h('input', { id: 'v65-nd-bg', class: 'draw-color', type: 'color', value: cur && cur.background ? cur.background : '#ffffff' });
    const sync = () => {
      const p = preset.value;
      if (PRESETS[p]) {
        let [pw, ph] = PRESETS[p];
        if (orient.value === 'landscape' && pw < ph) [pw, ph] = [ph, pw];
        if (orient.value === 'portrait' && pw > ph) [pw, ph] = [ph, pw];
        w.value = String(Math.round(pw / (ctx.unitFactor ? ctx.unitFactor() : 1)));
        h.value = String(Math.round(ph / (ctx.unitFactor ? ctx.unitFactor() : 1)));
      }
    };
    sync();
    preset.addEventListener('change', sync);
    orient.addEventListener('change', sync);
    unitSel.addEventListener('change', sync);
    body.append(
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_preset_label')), preset),
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_orient_label')), orient),
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_unit_label')), unitSel),
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_width_label')), w,
        ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_height_label')), h),
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_bg_label')), bg),
    );
    const apply = (close) => {
      const patch = readPagePatch(ctx, body);
      ctx.v65NewDocument(patch);
      if (close) hide();
    };
    body.appendChild(ctx.h('div', { class: 'v65-dlg-actions' },
      ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => hide() }, ctx.t('cdr.cancel')),
      ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => apply(false) }, ctx.t('common.apply')),
      ctx.h('button', { class: 'dbtn dbtn--sm dbtn--primary', type: 'button', onclick: () => apply(true) }, ctx.t('common.ok'))));
  });
}

/** Dialog 6: Options / Customize (Ctrl+J) — workspace, general, appearance, shortcuts, guides. */
export function openOptions(ctx, tab = ctx.v65Session.optionsTab || 'general') {
  ctx.v65Session.optionsTab = tab;
  const tabKeys = [
    ['workspace', 'cdr.v65_opt_workspace'], ['general', 'cdr.v65_opt_general'],
    ['customize', 'cdr.v65_opt_customize'], ['appearance', 'cdr.v65_opt_appearance'],
    ['shortcuts', 'cdr.v65_opt_shortcuts'], ['guides', 'cdr.v65_opt_guides'],
  ];
  return makeModal(ctx, 'v65-options', 'cdr.v65_dlg_options', (body, hide) => {
    const tabRow = ctx.h('div', { class: 'v65-dlg-tabs' });
    const content = ctx.h('div', { class: 'v65-dlg-content' });
    const renderTab = (key) => {
      ctx.v65Session.optionsTab = key;
      tabRow.querySelectorAll('.v65-dlg-tab').forEach((b) => b.classList.toggle('is-on', b.dataset.v65OptTab === key));
      content.textContent = '';
      if (key === 'appearance') {
        const gray = ctx.h('input', { id: 'v65-opt-gray', type: 'radio', name: 'v65-appearance', value: 'gray',
          checked: ctx.v65Session.appearance === 'gray', onchange: () => setAppearance('gray', ctx) });
        const white = ctx.h('input', { id: 'v65-opt-white', type: 'radio', name: 'v65-appearance', value: 'white',
          checked: ctx.v65Session.appearance === 'white', onchange: () => setAppearance('white', ctx) });
        content.append(
          ctx.h('div', { class: 'draw-label' }, ctx.t('cdr.v65_appearance_label')),
          ctx.h('label', { class: 'draw-check' }, gray, ctx.t('cdr.v65_appearance_gray')),
          ctx.h('label', { class: 'draw-check' }, white, ctx.t('cdr.v65_appearance_white')),
        );
      } else if (key === 'shortcuts') {
        const rows = Object.entries(ctx.v65Shortcuts || {}).slice(0, 30);
        content.appendChild(ctx.h('div', { class: 'draw-label' }, ctx.t('cdr.v65_opt_shortcuts')));
        const list = ctx.h('div', { class: 'v65-dlg-shortcuts' });
        for (const [combo, labelKey] of rows) {
          list.appendChild(row(ctx, ctx.h('span', { class: 'mono' }, combo),
            ctx.h('span', { class: 'grow' }), ctx.h('span', {}, ctx.t(labelKey))));
        }
        content.appendChild(list);
      } else if (key === 'guides') {
        content.append(
          row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_opt_guides')),
            ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => { hide(); ctx.openGuidesPanel(); } },
              ctx.t('cdr.mi_guides_panel'))),
          row(ctx, ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => { hide(); ctx.openSnapSettings(); } },
            ctx.t('cdr.mi_snap_settings'))),
        );
      } else if (key === 'workspace') {
        content.append(
          row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_opt_workspace')),
            ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => ctx.toggleDockerCollapse() },
              ctx.t('cdr.mi65_collapse'))),
          row(ctx, ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => setAppearance('gray', ctx) },
            ctx.t('cdr.v65_appearance_gray'))),
        );
      } else {
        content.append(
          row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_unit_label')),
            ctx.h('span', { class: 'mono' }, ctx.docUnit || 'px')),
          row(ctx, ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => { hide(); ctx.v65OpenOptions('appearance'); } },
            ctx.t('cdr.v65_opt_appearance'))),
        );
      }
    };
    for (const [key, labelKey] of tabKeys) {
      tabRow.appendChild(ctx.h('button', {
        class: 'v65-dlg-tab', type: 'button', dataset: { v65OptTab: key },
        onclick: () => renderTab(key),
      }, ctx.t(labelKey)));
    }
    body.append(tabRow, content,
      ctx.h('div', { class: 'v65-dlg-actions' },
        ctx.h('button', { class: 'dbtn dbtn--sm dbtn--primary', type: 'button', onclick: () => hide() }, ctx.t('common.ok'))));
    renderTab(tab);
  });
}

/** Dialog: rename the active page (D-11) — inline modal, commits one undo step. */
export function openRenamePage(ctx) {
  const idx = ctx.activePageIndex || 0;
  const cur = (ctx.pagesRef && ctx.pagesRef[idx] && ctx.pagesRef[idx].name) || '';
  return makeModal(ctx, 'v65-rename-page', 'cdr.mi65_renamepage', (body, hide) => {
    const input = ctx.h('input', {
      id: 'v65-rename-input', class: 'draw-text', type: 'text', value: cur,
      placeholder: ctx.t('cdr.v65_page_name'),
    });
    body.append(
      row(ctx, ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_page_name')), input),
      ctx.h('div', { class: 'v65-dlg-actions' },
        ctx.h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: () => hide() }, ctx.t('cdr.cancel')),
        ctx.h('button', {
          class: 'dbtn dbtn--sm dbtn--primary', type: 'button',
          onclick: () => {
            const name = String(input.value || '').trim();
            if (name && name !== cur) {
              ctx.renamePage(idx, name);
              ctx.flash(ctx.t('cdr.v65_page_renamed'));
            } else {
              ctx.flash(ctx.t('cdr.v65_page_name'));
            }
            hide();
          },
        }, ctx.t('common.ok'))));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const name = String(input.value || '').trim();
        if (name && name !== cur) { ctx.renamePage(idx, name); ctx.flash(ctx.t('cdr.v65_page_renamed')); }
        hide();
      }
    });
  });
}

/** Dialog 2: upgrade existing #v52-pagesetup with business card, cm/pt, dpi, color mode, OK button. */
export function upgradePageSetup(ctx) {
  const preset = ctx.qs('#v52-ps-preset');
  if (preset && !preset.querySelector('option[value="business"]')) {
    preset.appendChild(ctx.h('option', { value: 'business' }, ctx.t('cdr.v65_preset_business')));
  }
  const unit = ctx.qs('#v52-ps-unit');
  if (unit) {
    for (const u of ['cm', 'pt']) {
      if (!unit.querySelector(`option[value="${u}"]`)) unit.appendChild(ctx.h('option', { value: u }, u));
    }
  }
  const firstRow = ctx.qs('#v52-pagesetup .v52-pagesetup__panel');
  if (firstRow && !ctx.qs('#v65-ps-dpi')) {
    const dpiRow = ctx.h('div', { class: 'draw-row' },
      ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_dpi_label')),
      select(ctx, 'v65-ps-dpi', [['72', '72'], ['96', '96'], ['150', '150'], ['300', '300']], '96'),
      ctx.h('span', { class: 'draw-label' }, ctx.t('cdr.v65_colormode_label')),
      select(ctx, 'v65-ps-colormode', [['CMYK', 'CMYK'], ['RGB', 'RGB']], 'CMYK'));
    const foot = ctx.qs('#v52-pagesetup .v52-pagesetup__foot');
    if (foot) foot.insertAdjacentElement('beforebegin', dpiRow);
    if (foot && !ctx.qs('#v65-ps-ok')) {
      foot.insertBefore(ctx.h('button', {
        class: 'dbtn dbtn--sm dbtn--primary', id: 'v65-ps-ok', type: 'button',
      }, ctx.t('common.ok')), foot.firstChild);
    }
  }
}

export function mount(ctx) {
  upgradePageSetup(ctx);
  const ok = ctx.qs('#v65-ps-ok');
  if (ok) ok.addEventListener('click', () => {
    const applyBtn = ctx.qs('#v52-ps-apply');
    if (applyBtn) applyBtn.click();
    ctx.closePageSetup();
  });
}
