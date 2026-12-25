// Preview bootstrap: installs the browser mock for __TAURI__, boots the real UI, then drives a scenario from location.hash.
document.documentElement.setAttribute('data-reduced', '1');
const hash = (location.hash || '#data').replace('#', '') || 'data';
const hashTokens = hash.split('-');
const isPaper = hashTokens.includes('paper');
const isEn = hashTokens.includes('en');
try {
  localStorage.setItem('st.theme', isPaper ? 'paper' : 'ink');
  localStorage.setItem('st.lang', isEn ? 'en' : 'zh');
} catch { /* ignore */ }

window.addEventListener('error', (e) => { document.documentElement.setAttribute('data-err', String((e && e.message) || e)); });
window.addEventListener('unhandledrejection', (e) => { document.documentElement.setAttribute('data-rej', String((e.reason && (e.reason.stack || e.reason.message)) || e.reason)); });
const { installMock } = await import('./preview-mock.js');
installMock();

await import('./main.js');
const A = await import('./actions.js');
const S = await import('./store.js');
const { openStudio } = await import('./studio/studio.js');
const { openEditor } = await import('./editor/editor.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms = 8000) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    try { if (pred()) return true; } catch { /* ignore */ }
    await sleep(40);
  }
  return false;
}

await waitFor(() => !!S.state.params && !!S.state.model && !!S.state.info);
await sleep(120);
const rest = hashTokens.filter((tk) => tk !== 'paper' && tk !== 'en').join('-');
let base = rest;
let chartType = null;
if (rest.startsWith('studio-')) { chartType = rest.slice('studio-'.length); base = 'studio'; }
const wantPaper = isPaper;

if (base !== 'data-empty') {
  await A.importFile('C:\\mock\\示例数据_销售利润.csv');
  await sleep(120);
  await A.fitPreview();
  await sleep(80);
}

if (base === 'config') {
  A.switchPage('config');
  await sleep(300);
} else if (base === 'model-fit') {
  A.switchPage('model');
  await A.setModel({ mode: 'fit' }, { silent: true });
  await A.fitPreview();
  await sleep(200);
} else if (base === 'model-formula') {
  A.switchPage('model');
  await A.setModel({ mode: 'formula' }, { silent: true });
  await A.setModel({ formula: { expr: '(price - cost) * qty - 50', bindings: ['price = 售价', 'cost = 成本', 'qty = 销量'] } }, { silent: true });
  await A.validateFormula('(price - cost) * qty - 50', ['price = 售价', 'cost = 成本', 'qty = 销量']);
  await sleep(200);
} else if (base === 'model-algo') {
  A.switchPage('model');
  await A.setModel({ mode: 'algorithm' }, { silent: true });
  await A.setModel({ algorithm: { name: '利润模型', params: { price_col: '售价', cost_col: '成本', qty_col: '销量', fixed_cost: 50 } } }, { silent: true });
  await sleep(300);
} else if (base === 'params') {
  A.switchPage('params');
  await sleep(200);
} else if (base === 'results') {
  await A.setModel({ mode: 'algorithm' }, { silent: true });
  await A.setModel({ algorithm: { name: '利润模型', params: { price_col: '售价', cost_col: '成本', qty_col: '销量', fixed_cost: 50 } } }, { silent: true });
  await A.runSimulation();
  A.switchPage('results');
  await sleep(300);
} else if (base === 'results-fit') {
  await A.setModel({ mode: 'fit' }, { silent: true });
  await A.runSimulation();
  A.switchPage('results');
  await sleep(300);
} else if (base === 'studio') {
  await A.setModel({ mode: 'algorithm' }, { silent: true });
  await A.setModel({ algorithm: { name: '利润模型', params: { price_col: '售价', cost_col: '成本', qty_col: '销量', fixed_cost: 0 } } }, { silent: true });
  await A.runSimulation();
  A.switchPage('results');
  await sleep(200);
  openStudio();
  await sleep(500);
  if (chartType) {
    const btn = document.querySelector(`.ctype[data-type="${chartType}"]`);
    if (btn) btn.click();
    await sleep(900);
  }
  await sleep(700);
  const cvs = document.querySelector('.studio-stage canvas');
  const stg = document.querySelector('.studio-stage');
  document.documentElement.setAttribute('data-dbg', JSON.stringify({ cw: cvs && cvs.width, ch: cvs && cvs.height, sw: stg && stg.clientWidth, sh: stg && stg.clientHeight, note: (document.querySelector('.chart-note')||{}).hidden }));
} else if (base === 'editor') {
  await A.setModel({ mode: 'algorithm' }, { silent: true });
  await A.runSimulation();
  A.switchPage('results');
  await sleep(200);
  await openEditor();
  await sleep(500);
} else if (base === 'data') {
  A.switchPage('data');
  await sleep(200);
}

if (wantPaper) {
  const { applyI18n } = await import('./i18n.js');
  void applyI18n;
}
await sleep(500);
document.documentElement.setAttribute('data-preview-ready', '1');
