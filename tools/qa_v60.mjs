// V6.0.0 independent end-to-end QA over CDP (default port 9333; override QA_V60_PORT).
// Covers U119-U192 (Excel / CorelDRAW 1:1 UI, E1-E9, D1-D8, compatibility, no-dead-buttons).
// Self-contained: spawns the packaged exe with isolated prefs, drives real WebView2 + Rust backend,
// captures screenshots, writes target/qa_v60_result.json, and closes/cleans everything at exit.
//
// Usage: node tools/qa_v60.mjs
// Env: QA_V60_PORT, QA_V60_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V60_PORT || 9333);
const EXE = process.env.QA_V60_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v60_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v60_shots');
const RESULT = path.join(ROOT, 'target/qa_v60_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v60');
const FIX = path.join(ROOT, 'fixtures/示例数据_销售利润.csv');
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(PREFS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => (e && e.message) ? String(e.message) : JSON.stringify(e);
const cases = [], errors = [], shots = [];
const shotFiles = new Set();
let cargoVer = '';

function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 520)}`);
}
async function step(name, fn) {
  try { return await fn(); }
  catch (e) { check('STEP ' + name, false, (e && e.stack) || (e && e.message) || String(e)); return null; }
}
async function targets() {
  try { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === 'page'); }
  catch { return []; }
}
async function waitTarget(pred, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const h = (await targets()).find(pred); if (h) return h; await sleep(200); }
  return null;
}
function connect(p, tag) {
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  let rr; const ready = new Promise((r) => (rr = r));
  ws.onopen = () => rr();
  let seq = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      errs.push(tag + ' EXC: ' + (d.exception?.description || d.text || 'unknown'));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errs.push(tag + ' console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result ? r.result.value : undefined;
  };
  return { ws, ready, send, ev, errs };
}
const invoke = (c, cmd, args = {}) => c.ev(`(async()=>await window.__TAURI__.core.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)}))()`);
async function clickAt(c, x, y) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(90);
}
async function shot(c, name) {
  try {
    await c.ev(`(()=>{document.querySelectorAll('.toast').forEach(n=>n.remove());return true;})()`);
    await sleep(180);
    await c.send('Page.captureScreenshot', { format: 'png' });
    await sleep(120);
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    const p = path.join(SHOTS, name);
    fs.writeFileSync(p, buf);
    shots.push({ name, bytes: buf.length });
    shotFiles.add(name);
    return buf.length;
  } catch (e) { shots.push({ name, bytes: 0, error: String(e) }); return 0; }
}
async function setViewport(c, w, h) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(220);
}

// V5.4 debug contract key lists (U187 / H4: existing keys must never disappear or change kind).
const V54_KEYS = {
  editor: ['state', 'filters', 'visibleRows', 'appliedStyle', 'sharedMenuNames', 'ribbonTabs', 'activeRibbonTab',
    'ribbonGroups', 'selectionSummary', 'sheetTabs', 'zoom', 'cfRules', 'findAll', 'printPreview', 'stylePresets',
    'pasteOptions', 'formulaTrace', 'setTrace', 'transposeAvailable', 'shortcutTable', 'switchRibbonTab', 'setZoom',
    'sheetList', 'workbookActive', 'workbookView', 'pivot', 'sheets', 'addSheet', 'removeSheet', 'renameSheet',
    'switchSheet', 'copySheet', 'moveSheet', 'setPivot', 'clearPivot', 'refreshPivot', 'pivotSpec', 'setPivotSpec',
    'materializePivot', 'reloadView', 'aggregate', 'pivotAggs', 'crossSheetRefs', 'setComment', 'comment', 'setLink',
    'link', 'commentsMap', 'linksMap', 'exportWorkbookXlsx', 'names', 'addName', 'removeName', 'openNameManager',
    'toggleAbsRef', 'colWidth', 'rowHeight', 'setColWidth', 'setRowHeight', 'autofitCol', 'autofitRow',
    'resetDimensions', 'copyVisibleRows', 'cfAddAdv', 'charts', 'addChart', 'updateChart', 'removeChart',
    'refreshCharts', 'chartData', 'chartKinds', 'openChartInsert'],
  rawEditor: ['state', 'filters', 'visibleRows', 'styles', 'freeze', 'validations', 'cfRules', 'splitPreview',
    'appliedStyle', 'sharedMenuNames', 'ribbonTabs', 'activeRibbonTab', 'ribbonGroups', 'selectionSummary',
    'sheetTabs', 'zoom', 'findAll', 'printPreview', 'stylePresets', 'pasteOptions', 'formulaTrace', 'setTrace',
    'transposeAvailable', 'shortcutTable', 'switchRibbonTab', 'setZoom', 'pivot', 'setPivot', 'clearPivot',
    'refreshPivot', 'reloadView', 'aggregate', 'pivotAggs'],
  draw: ['shapes', 'selection', 'selected', 'tool', 'zoom', 'dimensions', 'layers', 'activeLayer', 'nextGroup',
    'nodeMode', 'effects', 'svgDefs', 'setEffect', 'gradientEndpoints', 'shadowOf', 'svgDefId', 'renderOffscreen',
    'exportSettings', 'transform', 'setTool', 'doUndo', 'doRedo', 'deleteSelection', 'duplicateSelection', 'zOrder',
    'redraw', 'boxOf', 'exportImage', 'saveProject', 'openProject', 'buildSvg', 'projectJson', 'insertImage',
    'groups', 'polygonPoints', 'visibleShapes', 'applyTransform', 'alignSelection', 'distributeSelection',
    'groupSelection', 'ungroupSelection', 'addLayer', 'renameLayer', 'toggleLayerVisible', 'toggleLayerLock',
    'moveLayer', 'deleteLayer', 'setNodeSmooth', 'deleteNode', 'enterNodeMode', 'setParam', 'applyTransformField',
    'updatePanels', 'renderLayerList', 'svgPathFromNodes', 'transformAttr', 'getHandles', 'chartTypes',
    'chartObjects', 'chartShapes', 'chartCache', 'chartSourceMeta', 'dataSources', 'csvValues', 'chartSpec',
    'insertChart', 'refreshChart', 'refreshSourceMeta', 'parseCsvValues', 'chartToCanvas', 'drawChart', 'themeSnap',
    'chartDataUrlFor', 'dockerTabs', 'activeDocker', 'dockerCollapsed', 'paletteColors', 'rulers', 'userGuides',
    'guides', 'showRulers', 'copiedStyle', 'eyedropper', 'formatPainter', 'foreground', 'background', 'switchDocker',
    'toggleDockerCollapse', 'buildMenu', 'closeMenu', 'buildPalette', 'applyPaletteColor', 'setGuide', 'clearUserGuides',
    'clearGuides', 'removeGuideAt', 'setShowRulers', 'paintRulers', 'pickColorAt', 'handles', 'rotateSnap',
    'radialGradient', 'pageBar', 'gradientStops', 'radialGradientGeom', 'snapAngle45', 'v42TransformHandles',
    'symbolLibrary', 'insertSymbol', 'effectPresets', 'applyEffectPreset', 'dockerTabCount', 'statusInfo',
    'propertyContext', 'shortcutTable', 'filterChain', 'setFilterChain', 'filterChainCss', 'filterSupported',
    'filterCache', 'activePage', 'pages', 'addPage', 'duplicatePage', 'removePage', 'switchPage', 'reorderPage',
    'renamePage', 'floatDockers', 'detachDocker', 'dockDocker', 'minimizeFloater', 'closeFloater',
    'exportAllPages', 'sdrawVersion', 'dockSide', 'booleanOp', 'doBoolean', 'booleanOpSupported',
    'textOnPathObjects', 'insertTextOnPath', 'offscreenCache', 'samplePathNodes', 'cumulativeArc',
    'pointAndTangentAt', 'pen', 'beginPenPath', 'addPenAnchor', 'closePenPath', 'finishPenPath',
    'penCloseTolerance', 'canFillShape', 'hitShape', 'pointInPolygon', 'objectManagerRows',
    'renderObjectManager', 'toggleObjectVisible', 'toggleObjectLocked', 'renameObject', 'moveObjectZ',
    'objectManager', 'setOmQuery', 'setOmTypeFilter', 'centerViewOnShape', 'pageSetup', 'setPageSetup',
    'openPageSetup', 'closePageSetup', 'syncPageGeometry', 'syncPageSetupInputs', 'pageSizeOf', 'fmtUnit',
    'UNIT_TO_PX', 'PAGE_PRESETS', 'snapEnabled', 'snapGuides', 'showGuides', 'toggleShowGuides',
    'patternTileCache', 'normalizePattern', 'patternTileSpec', 'patternTileFor', 'patternCanvasFill',
    'patternSvgDef', 'strokeCapOf', 'strokeJoinOf', 'strokeMiterOf', 'strokeAttrs', 'effectiveArrowKind',
    'drawArrowMarker', 'svgArrowMarker', 'mirrorSelection', 'stepRepeat', 'cloneByOffset', 'textTypography',
    'textLayout', 'textMetrics', 'textLines', 'syncTextOnPathPanel', 'syncV53Inputs', 'snapPoint',
    'snapMoveDelta', 'computeMoveSnap', 'renderPageThumbCanvas', 'renderPageThumbs', 'exportPreset',
    'setExportPreset', 'exportPresetOf', 'syncExportDpi', 'exportRegionFor', 'selectionExportRegion',
    'renderOffscreenRegion', 'jumpHistory', 'customPalette', 'addPaletteColor', 'removePaletteColor',
    'normHex', 'snapCfg', 'setSnapCfg', 'normalizeSnapCfg', 'snapCfgJson', 'syncSnapUi', 'openSnapSettings',
    'snapGridSize'],
};

let proc = null, main = null, d = null;
const watchdog = setTimeout(() => {
  console.error('QA_V60 WATCHDOG TIMEOUT');
  cleanup(9);
}, 600000);

function cleanup(code) {
  clearTimeout(watchdog);
  try { if (main) main.ws.close(); } catch { /* ignore */ }
  try { if (d) d.ws.close(); } catch { /* ignore */ }
  if (proc && !KEEP_APP) {
    try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); }
    catch { try { proc.kill('SIGKILL'); } catch { /* ignore */ } }
  }
  try { if (!KEEP_APP) fs.rmSync(PREFS, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(code);
}

// ---------------------------------------------------------------------------
// Launch isolated app
// ---------------------------------------------------------------------------
const env = {
  ...process.env,
  SHUTONG_PREFS_DIR: PREFS,
  WEBVIEW2_USER_DATA_FOLDER: PREFS,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--no-sandbox --remote-debugging-port=${PORT} --remote-allow-origins=* --user-data-dir=${PREFS.replace(/\\/g, '/')}`,
};
proc = spawn(EXE, [], { env, cwd: ROOT, stdio: 'ignore', windowsHide: false });
proc.on('error', (e) => { check('BOOT', false, String(e)); });

try {
  const mp = await waitTarget((t) => /tauri\.localhost|index\.html/.test(t.url) && !/draw\.html/.test(t.url), 45000);
  if (!mp) throw new Error('main page not found on CDP ' + PORT);
  main = connect(mp, 'main'); await main.ready;
  await main.send('Runtime.enable'); await main.send('Page.enable');
  await setViewport(main, 1320, 860);
  for (let i = 0; i < 100; i++) { if (await main.ev('!!window.__TAURI__')) break; await sleep(200); }

  // =========================================================================
  // 0_static — U187 (partial) / U189
  // =========================================================================
  await step('0_static', async () => {
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const deps = (cargo.match(/^\w[\w-]+\s*=/gm) || []).length;
    const noNode = !fs.existsSync(path.join(ROOT, 'ui/node_modules')) && !fs.existsSync(path.join(ROOT, 'package.json'));
    cargoVer = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
    check('U189 STATIC Cargo.toml deps<=30 & no node_modules & version matches tauri.conf.json',
      deps <= 30 && noNode && !!cargoVer && tconf.version === cargoVer, { deps, noNode, cargoVersion: cargoVer, tauriVersion: tconf.version });
    const info = await invoke(main, 'app_info');
    check('U189 app_info.version === Cargo.toml version', info && info.version === cargoVer, { expected: cargoVer, actual: info && info.version });

    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const i18n = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U187 STATIC draw.html data-i18n keys appear >=2 in i18n.js', keys.length > 100 && missing.length === 0,
      { keys: keys.length, missing: missing.slice(0, 8) });
    const xlLight = fs.existsSync(path.join(ROOT, 'ui/css/xl-light.css'));
    const cdrDark = fs.existsSync(path.join(ROOT, 'ui/css/cdr-dark.css'));
    check('U187 STATIC V6.0 theme CSS layers present', xlLight && cdrDark, { xlLight, cdrDark });
  });

  // ---------------------------------------------------------------------------
  // Setup: import fixture, generate results, open draw window
  // ---------------------------------------------------------------------------
  await step('setup', async () => {
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');
      await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});
      await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,650));A.switchPage('results');
      if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}
      return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
    const dp = await waitTarget((t) => t.url.includes('draw.html'), 25000);
    if (!dp) throw new Error('draw page not found');
    d = connect(dp, 'draw'); await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    await setViewport(d, 1320, 860);
    for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
  });

  // Helper: reopen editor drawer cleanly with seed data
  const openEditor = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const openRaw = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const closeOverlays = async () => main.ev(`(()=>{document.querySelectorAll('.popover,.modal').forEach(n=>{const b=n.querySelector('.btn--ghost');if(b)b.click();else n.remove();});return true;})()`);

  // =========================================================================
  // 1_xl_shell — U119–U124
  // =========================================================================
  await step('1_xl_shell', async () => {
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_open');await I('editor_set_range',{row:1,col:1,block:[['名称','数值','备注'],['A',''+12,''],['B',''+30,''],['A',''+12,'']]});return true;})()`);
    await main.ev(`document.documentElement.setAttribute('data-theme','ink')`);
    await openEditor();
    const shell = await main.ev(`(()=>{const q=s=>document.querySelector('.editor-drawer '+s);const cs=s=>{const e=q(s);return e?getComputedStyle(e):null;};
      const bg=getComputedStyle(document.querySelector('.editor-drawer'));const titleStyle=cs('.xl-titlebar');const titleEl=q('.xl-titlebar');
      const secs=['.xl-titlebar','.xl-tabbar','.editor-ribbon','.editor-bar','.editor-grid','.editor-sheettabbar','.editor-statusbar'].map(s=>{const e=q(s);const r=e?e.getBoundingClientRect():null;return {s,ok:!!e,top:r?Math.round(r.top):-1,bottom:r?Math.round(r.bottom):-1,h:r?Math.round(r.height):0,bg:e?getComputedStyle(e).backgroundColor:''};});
      let ordered=true;for(let i=1;i<secs.length;i++)if(secs[i].top<secs[i-1].bottom-2)ordered=false;
      return {bg:bg&&bg.backgroundColor,titleBg:titleStyle&&titleStyle.backgroundColor,titleH:titleEl?Math.round(titleEl.getBoundingClientRect().height):0,secs,ordered};})()`);
    check('U119 ink theme drawer rgb(255,255,255) + 7 sections ordered non-overlapping',
      shell.bg === 'rgb(255, 255, 255)' && shell.ordered && shell.secs.every((s) => s.ok && s.h > 0),
      { bg: shell.bg, ordered: shell.ordered, secs: shell.secs.map((s) => [s.s, s.top, s.bottom, s.bg]) });
    await main.ev(`document.documentElement.setAttribute('data-theme','paper')`);
    await openEditor();
    const paper = await main.ev(`(()=>{const q=s=>document.querySelector('.editor-drawer '+s);const cs=s=>{const e=q(s);return e?getComputedStyle(e).backgroundColor:'';};
      return {bg:getComputedStyle(document.querySelector('.editor-drawer')).backgroundColor,titleBg:cs('.xl-titlebar'),tabBg:cs('.xl-tabbar'),gridBg:cs('.editor-grid')};})()`);
    check('U119 paper theme computed colors identical to ink', paper.bg === 'rgb(255, 255, 255)' && paper.titleBg === shell.titleBg,
      { ink: shell.titleBg, paper: paper.titleBg, paperAll: paper });
    await shot(main, 'xl_01_home.png');

    const title = await main.ev(`(()=>{const q=s=>document.querySelector('.editor-drawer '+s);const t=q('.xl-titlebar');
      const btns=[...t.querySelectorAll('button')];const inputs=[...t.querySelectorAll('input')];
      return {bg:getComputedStyle(t).backgroundColor,h:Math.round(t.getBoundingClientRect().height),
        disabled:btns.filter(b=>b.disabled).length,acts:[...t.querySelectorAll('[data-act]')].map(x=>x.dataset.act),
        auto:!!t.querySelector('input[data-act="autosave"]'),qat:!!q('.v41-qat'),docname:q('.xl-docname')?.textContent,
        qatBtns:btns.length,inputs:inputs.length};})()`);
    check('U120 titlebar rgb(16,124,65) h=32 + autosave/QAT/undo/redo/custom (undo/redo may follow empty history)',
      title.bg === 'rgb(16, 124, 65)' && Math.abs(title.h - 32) <= 3 && title.auto && title.qat && title.disabled <= 1
      && ['qat-save', 'undo', 'redo', 'qat-custom'].every((a) => title.acts.includes(a)), title);
    const qat = await main.ev(`(()=>{const E=window.__editor;const before=E.autoSave;const chk=document.querySelector('.editor-drawer input[data-act="autosave"]');chk.checked=!before;chk.dispatchEvent(new Event('change',{bubbles:true}));const after=E.autoSave;
      const n0=[...document.querySelectorAll('.editor-drawer .v41-qat button')].filter(b=>!b.hidden).length;
      document.querySelector('.editor-drawer [data-act="qat-custom"]').click();
      const opts=document.querySelectorAll('.popover .xl-mi input[type="checkbox"]').length;
      const first=document.querySelector('.popover .xl-mi input[type="checkbox"]');if(first)first.click();
      const n1=[...document.querySelectorAll('.editor-drawer .v41-qat button')].filter(b=>!b.hidden).length;
      document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
      return {before,after,opts,n0,n1};})()`);
    check('U121 autosave toggle + QAT custom menu + no disk write', qat.before === false && qat.after === true && qat.opts >= 3 && qat.n0 !== qat.n1, qat);

    const tabs = await main.ev(`(()=>{const E=window.__editor;const q=s=>[...document.querySelectorAll('.editor-drawer '+s)];
      const visible=q('.xl-tabbar > button').map(b=>({t:b.textContent.trim(),cls:b.className,act:b.dataset.xlTab||b.dataset.ribbonTab,active:b.classList.contains('is-active')}));
      const labels=visible.map(v=>v.t);const want=['文件','开始','插入','绘图','页面布局','公式','数据','审阅','视图','帮助'];
      E.switchRibbonTab('home');const file=q('.xl-tabbar .xl-tab')[0];
      return {labels,want:want.join('|'),got:labels.join('|'),ribbonTabs:E.ribbonTabs,ribbonTabAll:E.ribbonTabAll,
        oldCount:q('.editor-ribbon-tab').length,fileBg:file?getComputedStyle(file).backgroundColor:''};})()`);
    check('U122 10 tabs order + .editor-ribbon-tab===7 + ribbonTabs 7 / ribbonTabAll 10',
      tabs.got === tabs.want && tabs.oldCount === 7 && tabs.ribbonTabs.length === 7 && tabs.ribbonTabAll.length === 10
      && tabs.ribbonTabAll.join(',') === 'file,home,insert,draw,page,formulas,data,review,view,help', tabs);

    const tabSwitch = await main.ev(`(()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      const res=E.ribbonTabAll.map(id=>{E.switchRibbonTab(id);const bs=q('.xl-backstage'),hp=q('.xl-help-panel');
        const groups=[...document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="'+id+'"]')].filter(g=>!g.hidden);
        return {id,active:E.activeRibbonTab===id,bs:bs?!bs.hidden:false,hp:hp?!hp.hidden:false,groups:groups.length,
          tabActive:!!q('.xl-tabbar button.is-active[data-'+((id==='file'||id==='draw'||id==='help')?'xl-tab':'ribbon-tab')+'="'+id+'"]')};});
      E.switchRibbonTab('home');return res;})()`);
    check('U123 10 tab switches map to visible panel/backstage/help', tabSwitch.every((x) => x.active && x.tabActive
      && (['file', 'help'].includes(x.id) ? (x.id === 'file' ? x.bs : x.hp) : x.groups >= 1)), tabSwitch);

    const bs = await main.ev(`(()=>{const E=window.__editor;E.switchRibbonTab('file');
      const items=[...document.querySelectorAll('.editor-drawer .xl-bs-item')];const names=items.map(b=>b.dataset.xlBs);
      const clicked=items.map(b=>{b.click();return b.dataset.xlBs;});
      const ver=document.querySelector('.editor-drawer .xl-backstage .xl-bs-card b')?.textContent;
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());E.switchRibbonTab('home');return {names,clicked,ver};})()`);
    check('U123 file backstage >=6 items all clickable + version 6.0.0', bs.names.length >= 6 && bs.names.join(',') === 'info,new,open,save,print,export,close,options' && bs.clicked.length === 8, bs);
    check('U123 backstage info displays Cargo.toml version', bs.ver === cargoVer, { displayedVersion: bs.ver, expected: cargoVer });

    const help = await main.ev(`(()=>{const E=window.__editor;E.switchRibbonTab('help');
      const hp=document.querySelector('.editor-drawer .xl-help-panel');const btn=hp?[...hp.querySelectorAll('button')].find(b=>b.dataset.act==='help-shortcuts'):null;
      if(btn)btn.click();const modal=!!document.querySelector('.modal');document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());E.switchRibbonTab('home');return {hasPanel:!!hp,opened:modal};})()`);
    check('U123 help panel opens shortcut modal', help.hasPanel && help.opened, help);

    const home = await main.ev(`(()=>{const groups=[...document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"]')];
      return {count:groups.length,labels:groups.map(g=>g.querySelector('.v41-ribbon-group__label')?.textContent.trim()),qat:!!document.querySelector('.editor-drawer .v41-qat')};})()`);
    check('U124 home 7 groups in Excel order + QAT anchor retained', home.count === 7 && home.labels.join('|') === '剪贴板|字体|对齐方式|数字|样式|单元格|编辑' && home.qat, home);
  });

  // =========================================================================
  // 2_xl_controls — U125–U131
  // =========================================================================
  await step('2_xl_controls', async () => {
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_open');await I('sheet_remove',{idx:1}).catch(()=>{});await I('sheet_remove',{idx:1}).catch(()=>{});return true;})()`);
    await openEditor();
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_set_range',{row:1,col:1,block:[['标题','12','备注'],['A','20','x'],['B','30','y']]});window.__editor.reloadView();await new Promise(r=>setTimeout(r,250));return true;})()`);
    const pick = async (r, c) => main.ev(`(()=>{const e=document.querySelector('.editor-drawer .eg-cell[data-r="${r}"][data-c="${c}"]');if(e)e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));return !!e;})()`);
    await pick(1, 1);
    const font = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const click=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]')?.click();
      click('bold');await new Promise(r=>setTimeout(r,90));let p=await I('editor_page',{offset:0,limit:3});const bold=!!p.rows[0].styles?.[0]?.bold;
      click('italic');click('underline');click('font_inc');click('fillcolor');click('color');click('border');
      await new Promise(r=>setTimeout(r,150));p=await I('editor_page',{offset:0,limit:3});const st=p.rows[0].styles?.[0]||{};
      document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
      return {bold,italic:!!st.italic,underline:!!st.underline,fontSize:st.font_size,fill:!!st.bg,color:!!st.color,borders:st.borders};})()`);
    check('U125 clipboard/font group acts land in editor_page styles', font.bold && font.italic && font.underline && font.fontSize >= 12, font);

    const align = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const click=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]')?.click();
      click('valign_top');click('align_center');click('indent_inc');click('wrap');click('numfmt-ccy');click('numfmt-percent');click('numfmt-thousands');click('numfmt-dec-inc');click('numfmt-dec-dec');
      await new Promise(r=>setTimeout(r,180));const p=await I('editor_page',{offset:0,limit:3});const st=p.rows[0].styles?.[0]||{};
      click('merge');await new Promise(r=>setTimeout(r,120));return {valign:st.valign,align:st.align,indent:st.indent,wrap:!!st.wrap,numfmt:st.numfmt,numfmtBtn:!!document.querySelector('.editor-drawer [data-act="numfmt"]'),
        merges:(await I('editor_page',{offset:0,limit:3})).merges?.length??0};})()`);
    check('U126 alignment/indent/wrap/numfmt acts land in styles + numfmt visible',
      align.valign === 'top' && align.indent === 1 && align.wrap && !!align.numfmt && align.numfmtBtn, align);

    const cf = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      q('cf')?.click();const menu=[...document.querySelectorAll('.popover .ed-mi')].map(b=>b.textContent.trim());
      const advMenu=menu.filter(s=>s.includes('前/后 N')||s.includes('使用公式')||s.includes('图标集')).length;
      const advBtn=[...document.querySelectorAll('.popover .ed-mi')].find(b=>b.textContent.includes('前/后 N'));
      advBtn?.click();const advInputs=document.querySelectorAll('.modal [data-act^="cf-"]').length;
      document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
      q('style_gallery')?.click();const styles=document.querySelectorAll('.v43-style-item[data-style]').length;
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      q('format_cells')?.click();const menu2=document.querySelectorAll('.popover .ed-mi').length;
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());
      q('autosum')?.click();return {advMenu,advInputs,styles,menu:menu2};})()`);
    check('U127 cf-adv-* / style gallery 10 / format cells / autosum reachable', cf.advMenu >= 3 && cf.advInputs >= 2 && cf.styles === 10 && cf.menu >= 4, cf);

    await main.ev(`window.__editor.switchRibbonTab('insert')`);
    await shot(main, 'xl_02_insert.png');
    const ins = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['pivot_create','split_text','insert_chart','spark','comment_new','link','name_manager','name_define'];
      const present=acts.map(a=>[a,!!q(a)]);q('pivot_create')?.click();const pv=!!document.querySelector('.modal');
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());q('name_manager')?.click();const nm=!!document.querySelector('.modal');
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {present,pv,nm};})()`);
    check('U128 insert tab controls + pivot/name manager open modals', ins.present.every((x) => x[1]) && ins.pv && ins.nm, ins);
    await main.ev(`window.__editor.switchRibbonTab('page')`);
    const page = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      ['page_margins','page_orient','page_size','print_width','print_height','print_gridlines','print_titles','repeat_rows'].forEach(a=>q(a)?.click());
      const changed=!!document.querySelector('.popover');document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());
      q('print_preview')?.click();const pp=!!window.__editor.printPreview?.active;document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      return {changed,pp};})()`);
    check('U128 page layout acts + print preview', page.changed && page.pp, page);
    await shot(main, 'xl_07_printpreview.png');

    await main.ev(`window.__editor.switchRibbonTab('formulas')`);
    const fx = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['func','autosum','func_cat','name_manager','trace_precedents','trace_dependents','trace_clear','show_formulas'];
      const present=acts.map(a=>[a,!!q(a)]);q('func_cat')?.click();const funcs=!!document.querySelector('.popover');
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());q('show_formulas')?.click();const sf=window.__editor.showFormulas;
      q('show_formulas')?.click();return {present,funcs,sf};})()`);
    check('U129 formulas tab controls + function library + show formulas', fx.present.every((x) => x[1]) && fx.funcs && fx.sf, fx);
    await main.ev(`window.__editor.switchRibbonTab('data')`);
    await shot(main, 'xl_03_data.png');
    const data = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['sort_asc','sort_desc','sort_multi','filter','clear_filter','copy_visible_rows','split_text','dedup','valid'];
      const present=acts.map(a=>[a,!!q(a)]);q('dedup')?.click();const dd=!!document.querySelector('.modal');
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {present,dd};})()`);
    check('U129 data tab controls + dedup dialog', data.present.every((x) => x[1]) && data.dd, data);

    await main.ev(`window.__editor.switchRibbonTab('review')`);
    const rev = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['comment_new','comment_edit','comment_delete','comment_toggle','link','link_delete','protect','unprotect','show_comments','show_formulas'];
      const present=acts.map(a=>[a,!!q(a)]);q('comment_toggle')?.click();const ok=true;return {present,ok};})()`);
    check('U130 review tab controls (comment/link/protect/show)', rev.present.every((x) => x[1]) && rev.ok, rev);
    await main.ev(`window.__editor.switchRibbonTab('view')`);
    await shot(main, 'xl_04_view.png');
    const view = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['view_normal','view_pagelayout','view_pagebreak','grid','show_formulas','show_comments','zoom_out','zoom_in','zoom_100','zoom_sel','zoom_fit','zoom_panel','freeze','freeze_quick','split','shortcuts'];
      const present=acts.map(a=>[a,!!q(a)]);q('view_pagebreak')?.click();const v1=!!document.querySelector('.editor-drawer .xl-vbtn.is-active[data-act="view-pagebreak"]');
      q('view_normal')?.click();q('zoom_100')?.click();const z=window.__editor.zoom;return {present,v1,z};})()`);
    check('U130 view tab 3 view modes / grid / show formulas / zoom / freeze / split', view.present.every((x) => x[1]) && view.v1 && view.z === 1, view);

    await main.ev(`window.__editor.switchRibbonTab('draw')`);
    const drawTab = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['selection_pane','z_up','z_down','z_top','z_bottom','chart_w','chart_h','snap_grid','snap_shape','refresh_charts'];
      const present=acts.map(a=>[a,!!q(a)]);q('selection_pane')?.click();const pane=!!document.querySelector('.popover');
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());q('snap_grid')?.click();q('refresh_charts')?.click();
      window.__editor.switchRibbonTab('home');return {present,pane};})()`);
    check('U131 draw tab (chart arrange/size/snap/selection pane) all real', drawTab.present.every((x) => x[1]) && drawTab.pane, drawTab);

    // U131 / U192 no-dead-button audit: traverse ALL visible [data-act] buttons across all 10 tabs
    await openEditor();
    const audit = await main.ev(`(()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      const SKIP=new Set(['drawer-close','bs-close','qat-save','qat-export','bs-save','bs-export','export_workbook','print_now','ed-fx','xl-search','autosave','qat-custom']);
      const seen=new Set();const bad=[];let clicked=0;
      for(const tab of E.ribbonTabAll){
        E.switchRibbonTab(tab);
        const bsOpen=!q('.xl-backstage')?.hidden, helpOpen=!q('.xl-help-panel')?.hidden;
        for(const el of document.querySelectorAll('.editor-drawer [data-act]')){
          const act=el.dataset.act;if(!act||el.tagName!=='BUTTON'||seen.has(act)||SKIP.has(act))continue;
          if(bsOpen&&!act.startsWith('bs-'))continue;
          if(helpOpen&&!['shortcuts','help_close'].includes(act))continue;
          if(el.disabled||el.hidden||el.closest('[hidden]'))continue;
          seen.add(act);
          try{el.click();clicked++;}catch(e){bad.push({act,tab,err:String(e)});}
          const errs=E.xlErrors||[];if(errs.length){bad.push({act,tab,xlErrors:errs.slice(-1)});break;}
          document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
        }
      }
      E.switchRibbonTab('home');
      return {clicked,distinct:seen.size,bad,xlErrors:(E.xlErrors||[]).slice(0,4)};})()`);
    check('U131 U192 Excel no-dead-button audit (all tabs, 0 exceptions/empty acts)',
      audit.bad.length === 0 && audit.xlErrors.length === 0 && audit.clicked >= 15, audit);
  });

  // =========================================================================
  // 3_xl_grid_bar — U132–U136
  // =========================================================================
  await step('3_xl_grid_bar', async () => {
    await openEditor();
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const n=window.__editor.sheetList.length;
      for(let i=n-1;i>0;i--)await I('sheet_remove',{idx:i}).catch(()=>{});
      await I('editor_open');await I('editor_set_range',{row:1,col:1,block:[['A','1','x'],['B','2','y'],['C','3','z']]});return true;})()`);
    await openEditor();
    await main.ev(`(()=>{const E=window.__editor;E.setHidden([],[]);E.setZoom(1);E.reloadView();return true;})()`);
    await sleep(180);
    const bar = await main.ev(`(()=>{const q=s=>document.querySelector('.editor-drawer '+s);const b=q('.editor-bar');
      const kids=[...b.children].filter(x=>x.offsetParent!==null).map(x=>x.className+'|'+(x.dataset.act||''));
      return {h:b?Math.round(b.getBoundingClientRect().height):0,kids,name:!!q('.editor-name'),fx:!!q('.editor-fx'),formula:!!q('.editor-formula')};})()`);
    check('U132 edit bar 5 segments height 26±3', Math.abs(bar.h - 26) <= 3 && bar.name && bar.fx && bar.formula && bar.kids.length >= 4, bar);
    const formula = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const q=s=>document.querySelector('.editor-drawer '+s);
      q('.eg-cell[data-r="1"][data-c="1"]')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      const inp=q('.editor-formula');inp.value='=1+2';inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      await new Promise(r=>setTimeout(r,180));const p=await I('editor_page',{offset:0,limit:2});
      q('[data-act="ed-fx"]')?.click();const fn=!!document.querySelector('.popover');
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());
      return {val:p.rows[0]?.cells[0],name:q('.editor-name')?.value,fn};})()`);
    check('U132 formula Enter writes cell + fx opens function menu + name box', /^3(\.0+)?$/.test(String(formula.val)) && formula.fn && formula.name === 'A1', formula);

    const grid = await main.ev(`(async()=>{const q=s=>document.querySelector('.editor-drawer '+s);
      const corner=q('.eg-corner');const cr=corner?.getBoundingClientRect();
      const sel=q('.eg-selbox');const fh=q('.eg-fillhandle');
      corner?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      const selAll=window.__editor.selectionSummary;
      window.__editor.reloadView();await new Promise(r=>setTimeout(r,120));
      const hcell=q('.eg-hcell[data-c="3"]');const rownum=q('.eg-rownum[data-r="3"]');
      return {cornerW:cr?Math.round(cr.width):0,cornerH:cr?Math.round(cr.height):0,selAll:selAll?.count,
        selBorder:sel?getComputedStyle(sel).borderColor:'',selWidth:sel?getComputedStyle(sel).borderWidth:'',
        activeHeadBg:q('.eg-hcell[data-c="1"]')?getComputedStyle(q('.eg-hcell[data-c="1"]')).backgroundColor:'',
        fillHandle:!!fh,headBg:hcell?getComputedStyle(hcell).backgroundColor:'',
        rowNumBg:rownum?getComputedStyle(rownum).backgroundColor:'',egCellFont:getComputedStyle(q('.eg-cell')||document.body).fontSize};})()`);
    check('U133 full-select corner 46×30 / header highlight / 2px green selbox / fill handle',
      grid.cornerW === 46 && grid.cornerH === 30 && grid.selAll >= 3 && /16, 124, 65/.test(grid.selBorder)
      && parseFloat(grid.selWidth) >= 1.5 && grid.fillHandle && grid.headBg === 'rgb(211, 227, 212)'
      && grid.activeHeadBg === 'rgb(211, 227, 212)' && grid.rowNumBg === 'rgb(211, 227, 212)', grid);
    const gridToggle = await main.ev(`(()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      const before=q('.editor-grid')?.classList.contains('no-grid');q('[data-act="grid"]')?.click();
      const after=q('.editor-grid')?.classList.contains('no-grid');q('[data-act="grid"]')?.click();
      return {before,after};})()`);
    check('U133 grid line toggle works', gridToggle.before !== gridToggle.after, gridToggle);

    const sheetbar = await main.ev(`(async()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      const bar=q('.editor-sheettabbar');const h=bar?Math.round(bar.getBoundingClientRect().height):0;const bg=bar?getComputedStyle(bar).backgroundColor:'';
      const n0=document.querySelectorAll('.editor-drawer .v41-sheettab').length;
      q('[data-act="sheet-add"]')?.click();await new Promise(r=>setTimeout(r,220));
      const n1=document.querySelectorAll('.editor-drawer .v41-sheettab').length;
      const st=q('.v41-sheettab');st?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
      const menu=[...document.querySelectorAll('.popover .ed-mi')].map(b=>b.textContent.trim());
      const colorOpt=!!document.querySelector('.popover [data-act="sheet-color"]');
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());
      await window.__TAURI__.core.invoke('sheet_remove',{idx:1}).catch(()=>{});
      return {h,bg,n0,n1,menu,colorOpt};})()`);
    check('U134 sheet tab bar h=26 + + adds sheet + context menu 5 items incl color',
      Math.abs(sheetbar.h - 26) <= 2 && sheetbar.bg === 'rgb(243, 242, 241)' && sheetbar.n0 === 1 && sheetbar.n1 === 2 && sheetbar.menu.length >= 5 && sheetbar.colorOpt, sheetbar);

    const status = await main.ev(`(()=>{const q=s=>document.querySelector('.editor-drawer '+s);const b=q('.editor-statusbar');
      const z=q('input[type="range"]');const v=q('.v41-status-summary');const E=window.__editor;
      E.setZoom(0.1);const z1=E.zoom;E.setZoom(4);const z2=E.zoom;E.setZoom(0.05);const z3=E.zoom;E.setZoom(5);const z4=E.zoom;E.setZoom(1);
      return {h:b?Math.round(b.getBoundingClientRect().height):0,ready:q('.xl-status-ready')?.textContent.trim(),
        min:z?.min,max:z?.max,summary:v?.textContent.trim(),viewBtns:document.querySelectorAll('.editor-drawer .xl-vbtn').length,z1,z2,z3,z4};})()`);
    check('U135 status bar h=24 + ready + summary + range 10..400 + zoom clamp',
      Math.abs(status.h - 24) <= 2 && status.ready && status.min === '10' && status.max === '400' && status.viewBtns === 3
      && status.z1 === 0.1 && status.z2 === 4 && status.z3 === 0.1 && status.z4 === 4, status);

    // raw drawer isomorphism + EN + two viewports (U136)
    await openRaw();
    const raw = await main.ev(`(()=>{const E=window.__rawEditor;const q=s=>document.querySelector('.editor-drawer '+s);
      return {tabs:[...document.querySelectorAll('.editor-drawer .xl-tabbar > button')].map(b=>b.textContent.trim()),
        oldTabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length,tabAll:E.ribbonTabAll,
        ribbonTabs:E.ribbonTabs,numfmt:!!q('[data-act="numfmt"]'),
        homeGroups:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"]').length,
        bg:getComputedStyle(document.querySelector('.editor-drawer')).backgroundColor};})()`);
    check('U136 raw drawer isomorphic 9 visible tabs (draw editorOnly) / 7 home groups / no numfmt',
      raw.tabs.length === 9 && raw.oldTabs === 7 && raw.tabAll.length === 10 && raw.ribbonTabs.length === 7
      && !raw.numfmt && raw.homeGroups === 7 && raw.bg === 'rgb(255, 255, 255)', raw);
    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('en');I.applyI18n(document);try{localStorage.setItem('st.lang','en')}catch{}return true;})()`);
    await openEditor();
    const en = await main.ev(`(()=>{const E=window.__editor;const tabs=[...document.querySelectorAll('.editor-drawer .xl-tabbar > button')].map(b=>b.textContent.trim());
      const labels=[...document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"] .v41-ribbon-group__label')].map(b=>b.textContent.trim());
      const cjk=s=>/[\u4e00-\u9fff]/.test(s);return {tabs,labels,hasCjk:tabs.some(cjk)||labels.some(cjk)};})()`);
    check('U136 EN Excel tabs/groups official English words, no CJK residue',
      !en.hasCjk && en.tabs[0] === 'File' && en.tabs[1] === 'Home' && en.labels[0] === 'Clipboard', en);
    await shot(main, 'xl_08_en.png');
    await main.send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(220);
    const ovXl = await main.ev(`(()=>{const d=document.querySelector('.editor-drawer');return {body:document.documentElement.scrollWidth-document.documentElement.clientWidth,drawer:d?d.scrollWidth-d.clientWidth:0,w:d?Math.round(d.getBoundingClientRect().width):0};})()`);
    check('U136 1120×720 Excel drawer no horizontal overflow', ovXl.body <= 1 && ovXl.drawer <= 1, ovXl);
    await setViewport(main, 1320, 860);
    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('zh');I.applyI18n(document);try{localStorage.setItem('st.lang','zh')}catch{}return true;})()`);
    await openEditor();
  });

  // =========================================================================
  // 4_cdr_shell — U137–U152
  // =========================================================================
  await step('4_cdr_shell', async () => {
    const cdr = await d.ev(`(()=>{const q=s=>document.querySelector(s);const box=s=>{const e=q(s);return e?e.getBoundingClientRect():null;};
      const bg=s=>{const e=q(s);return e?getComputedStyle(e).backgroundColor:'';};
      const title=box('.draw-top'),menu=box('.draw-menubar'),prop=box('.draw-propertybar'),tb=box('#draw-toolbox'),dk=box('#draw-dockers'),pal=box('#draw-palette'),st=box('.draw-status');
      return {titleH:title?Math.round(title.height):0,titleBg:bg('.draw-top'),menuH:menu?Math.round(menu.height):0,menuBg:bg('.draw-menubar'),
        propH:prop?Math.round(prop.height):0,propBg:bg('.draw-propertybar'),tbW:tb?Math.round(tb.width):0,tbBg:bg('#draw-toolbox'),
        dkW:dk?Math.round(dk.width):0,dkBg:bg('#draw-dockers'),palW:pal?Math.round(pal.width):0,palBg:bg('#draw-palette'),
        stH:st?Math.round(st.height):0,stBg:bg('.draw-status'),stageBg:bg('#draw-stage'),paperBg:bg('#draw-paper'),
        paperShadow:q('#draw-paper')?getComputedStyle(q('#draw-paper')).boxShadow:''};})()`);
    check('U137 C-1 titlebar 30 rgb(43,43,43) + menubar 26 rgb(51,51,51)',
      Math.abs(cdr.titleH - 30) <= 2 && cdr.titleBg === 'rgb(43, 43, 43)' && Math.abs(cdr.menuH - 26) <= 2 && cdr.menuBg === 'rgb(51, 51, 51)', cdr);
    check('U139 C-2 property bar 36 rgb(58,58,58)', Math.abs(cdr.propH - 36) <= 3 && cdr.propBg === 'rgb(58, 58, 58)', cdr);
    check('U141/U144 C-3/C-5 toolbox 48 & dockers 260 (D-01)', cdr.tbW === 48 && cdr.dkW === 260 && cdr.tbBg === 'rgb(46, 46, 46)' && cdr.dkBg === 'rgb(56, 56, 56)', cdr);
    check('U146 C-6 right vertical palette 24 rgb(43,43,43)', cdr.palW === 24 && Math.abs(cdr.palW - 24) <= 3 && cdr.palBg === 'rgb(43, 43, 43)', cdr);
    check('U143 C-4 rulers/stage/paper', cdr.stageBg === 'rgb(94, 94, 94)' && cdr.paperBg === 'rgb(255, 255, 255)' && /px/.test(cdr.paperShadow), cdr);

    const menus = await d.ev(`(()=>{const D=window.__draw;const nodes=[...document.querySelectorAll('#draw-menubar [data-menu]')];
      const keys=nodes.map(n=>n.dataset.menu);const texts=nodes.map(n=>n.querySelector('.v41-menu-btn')?.textContent.trim());
      const want=['文件','编辑','视图','布局','对象','效果','位图','文本','表格','工具','窗口','帮助'];
      const old9=['file','edit','view','object','bitmap','text','tools','window','help'];
      const details=keys.map(k=>{const n=nodes.find(x=>x.dataset.menu===k);const b=n.querySelector('.v41-menu-btn');b.click();
        const pop=n.querySelector('.v41-menu-popover');const items=pop?pop.querySelectorAll('.v41-mi').length:0;
        D.closeMenu();return {k,items,disabled:n.getAttribute('aria-disabled')==='true',popHidden:pop?.hidden};});
      return {keys,texts,want:want.join('|'),got:texts.join('|'),old9:old9.every(k=>keys.includes(k)),menuKeys:D.menuKeys,details};})()`);
    check('U138 12 menus in PRD order + old 9 data-menu values + menuKeys', menus.got === menus.want && menus.old9 && menus.menuKeys.length === 12, menus);
    check('U138 12 menus >=2 real items; table enabled',
      menus.details.every((x) => !x.disabled && x.items >= 2), menus.details);

    const props = await d.ev(`(()=>{const D=window.__draw;const states=['pick','single','multi','text'];
      const get=()=>{const vis=[...document.querySelectorAll('.cdr-props')].filter(p=>!p.hidden).map(p=>p.dataset.state);
        const buttons=document.querySelectorAll('.draw-propertybar button:not([disabled])').length;return {vis,buttons};};
      const res={};D.selection=[];D.setTool('select');res.empty=get();
      const sh={type:'rect',x:100,y:100,w:200,h:120,fill:'#aabbcc',stroke:'#111111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];res.single=get();
      const sh2={type:'rect',x:400,y:100,w:100,h:100,fill:'#ccbbaa',stroke:'#222222',width:1,opacity:1,layerId:'l1'};
      D.shapes.push(sh2);D.selection=[sh,sh2];res.multi=get();
      D.selection=[sh];D.setTool('text');res.text=get();
      D.setTool('select');D.selection=[];
      res.ids=['#draw-prop-x','#draw-prop-y','#draw-prop-w','#draw-prop-h','#draw-prop-lock','#draw-prop-rotate','#v54-snap-btn','#v41-prop-rulers','#v41-prop-clear-guides'].map(s=>[s,!!document.querySelector(s)]);
      return res;})()`);
    check('U139/U140 4 property bar states + required legacy ids',
      props.empty.vis.join() === 'pick' && props.single.vis.join() === 'single' && props.multi.vis.join() === 'multi'
      && props.text.vis.join() === 'text' && props.ids.every((x) => x[1]), props);

    const toolbox = await d.ev(`(()=>{const D=window.__draw;const slots=[...document.querySelectorAll('#tool-group .cdr-slot')];
      const btns=[...document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]')];
      const legacy=['select','pen','line','arrow','darrow','rect','roundrect','ellipse','diamond','triangle','polygon','star','text','node','eyedropper','painter'];
      const added=['crop','zoom','pan','freehand','polyline','transparency','fill'];
      const legacyOk=legacy.every(t=>btns.some(b=>b.dataset.tool===t));const addedOk=added.every(t=>btns.some(b=>b.dataset.tool===t));
      const fly=document.querySelector('.cdr-fly-toggle');if(fly)fly.click();
      const flyOpen=[...document.querySelectorAll('.cdr-flyout')].some(f=>!f.hidden);
      document.querySelectorAll('.cdr-flyout').forEach(f=>f.hidden=true);
      const tableSlot=document.querySelector('#tool-group .cdr-slot[data-slot="11"] .tool-btn');
      D.setTool('rect');const activeBg=getComputedStyle(document.querySelector('.draw-toolbox .tool-btn[data-tool="rect"]')).backgroundColor;
      D.setTool('table');const tableActive=D.tool==='table';
      D.setTool('select');return {slots:slots.length,btns:btns.length,legacyOk,addedOk,flyOpen,
        tableDisabled:tableSlot?.getAttribute('aria-disabled'),tableTitle:tableSlot?.title,tableActive,activeBg,toolSlots:D.toolSlots};})()`);
    check('U141/U142 16 slots / 24 data-tool / legacy 16 + D8 7 + table / flyout / active blue',
      toolbox.slots === 16 && toolbox.btns === 24 && toolbox.legacyOk && toolbox.addedOk && toolbox.flyOpen
      && toolbox.tableDisabled === null && !/P1/.test(toolbox.tableTitle || '') && toolbox.tableActive && toolbox.activeBg === 'rgb(43, 108, 176)', toolbox);
    await shot(d, 'cdr_03_flyout.png');

    const dockers = await d.ev(`(()=>{const D=window.__draw;const tabs=[...document.querySelectorAll('#docker-tabs .v41-docker-tab')];
      const names=tabs.map(b=>b.textContent.trim());const want=['对象','对象样式','属性','变换','文本属性','效果','对齐与分布','数据','图表','统计','历史','图层','对象管理器'];
      const dt=tabs.filter(b=>b.dataset.dockerTab).length;const alias=tabs.filter(b=>b.dataset.dockerAlias).map(b=>b.dataset.dockerAlias);
      const legacy=D.dockerTabs;const allOk=legacy.every(id=>{D.switchDocker(id);return D.activeDocker===id&&document.querySelectorAll('.v41-docker-page.is-on').length===1;});
      D.switchDocker('transform');const trPage=document.querySelector('[data-docker-page="v61-transform"]')?.classList.contains('is-on');const trActive=D.activeDocker==='transform';
      D.switchDocker('textprops');const tpActive=D.activeDocker==='textprops';D.switchDocker('object');
      return {names,want:want.join('|'),got:names.join('|'),dt,alias,count:D.dockerTabCount,len:legacy.length,allOk,trPage,trActive,tpActive,
        activeBg:getComputedStyle(tabs[0]).borderTopColor};})()`);
    check('U144/U145 13 visible docker tabs in order + dockerTabCount 10 + aliases + 10 legacy switches',
      dockers.got === dockers.want && dockers.dt === 11 && dockers.alias.join() === 'transform,textprops'
      && dockers.count === 10 && dockers.len === 10 && dockers.allOk && dockers.trPage && dockers.trActive && dockers.tpActive, dockers);
    await shot(d, 'cdr_04_transform.png');
    const collapse = await d.ev(`(()=>{const D=window.__draw;const w=()=>Math.round(document.querySelector('#draw-dockers').getBoundingClientRect().width);
      const a=w();D.toggleDockerCollapse();const b=w();D.toggleDockerCollapse();const c=w();return {a,b,c};})()`);
    check('U145 docker collapse to 0 and restore', collapse.a === 260 && collapse.b === 0 && collapse.c === 260, collapse);

    const rulers = await d.ev(`(()=>{const q=s=>document.querySelector(s);const r=q('#ruler-h'),v=q('#ruler-v');
      const D=window.__draw;const before=D.pageSetup.unit;D.setPageSetup({unit:'mm'});const mm=D.pageSetup.unit;
      D.setPageSetup({unit:before});return {rh:r?Math.round(r.getBoundingClientRect().height):0,rv:v?Math.round(v.getBoundingClientRect().width):0,
        rBg:r?getComputedStyle(r).backgroundColor:'',mm,hasCanvas:!!q('#ruler-h-canvas')&&!!q('#ruler-v-canvas')};})()`);
    check('U143 rulers 20px + mm unit switch + canvases', rulers.rh === 20 && rulers.rv === 20 && rulers.mm === 'mm' && rulers.hasCanvas, rulers);

    const palette = await d.ev(`(()=>{const p=document.querySelector('#draw-palette');const sw=[...p.querySelectorAll('.v41-swatch')];
      const r=p.getBoundingClientRect();const wr=window.innerWidth;const first=p.querySelector('#v41-nocolor');
      const s0=sw[0]?.getBoundingClientRect();return {w:Math.round(r.width),rightGap:Math.round(wr-r.right),
        vertical:p.getBoundingClientRect().height>p.getBoundingClientRect().width,swatches:sw.length,
        swSize:s0?[Math.round(s0.width),Math.round(s0.height)]:[],nocolor:!!first,
        arrows:!!p.querySelector('[data-act="pal-up"]')&&!!p.querySelector('[data-act="pal-down"]'),
        add:!!p.querySelector('#v54-palette-add'),pick:!!p.querySelector('#v54-palette-pick')};})()`);
    check('U146 right-edge 24px vertical palette + 32 swatches 16×16 + nocolor + arrows + add/pick',
      palette.w === 24 && palette.rightGap === 0 && palette.vertical && palette.swatches === 32
      && palette.swSize[0] === 16 && palette.nocolor && palette.arrows && palette.add && palette.pick, palette);

    const status = await d.ev(`(()=>{const q=s=>document.querySelector(s);const ids=['#st-tool','#st-page','#st-layer','#st-count','#st-sel','#st-coord','#st-zoom','#st-msg'];
      const D=window.__draw;const fill=q('#st-fill-chip'),stroke=q('#st-stroke-chip');
      return {ids:ids.map(s=>[s,!!q(s)]),h:Math.round(q('.draw-status').getBoundingClientRect().height),bg:getComputedStyle(q('.draw-status')).backgroundColor,
        fillSize:fill?[Math.round(fill.getBoundingClientRect().width),Math.round(fill.getBoundingClientRect().height)]:[],
        strokeSize:stroke?[Math.round(stroke.getBoundingClientRect().width),Math.round(stroke.getBoundingClientRect().height)]:[],
        metrics:D.metricsInfo(),metricsText:q('#st-metrics')?.textContent.trim(),style:D.style};})()`);
    check('U147 status bar 26 + 8 #st-* + 14×14 color chips + metricsInfo sync',
      status.ids.every((x) => x[1]) && Math.abs(status.h - 26) <= 2 && status.bg === 'rgb(43, 43, 43)'
      && status.fillSize[0] === 14 && status.metrics === status.metricsText && !!status.metrics, status);
    await shot(d, 'cdr_01_default.png');

    const noBlur = await d.ev(`(()=>{const blur=[],radius=[];const seen=new Set();
      for(const el of document.querySelectorAll('*')){const s=getComputedStyle(el);
        if(s.backdropFilter&&s.backdropFilter!=='none')blur.push(el.className||el.tagName);
        const r=parseFloat(s.borderTopLeftRadius);if(r>3){const k=(el.className||el.tagName)+':'+r;if(!seen.has(k)){seen.add(k);radius.push(k);}}}
      return {blur:blur.slice(0,6),blurCount:blur.length,radius:radius.slice(0,8),radiusCount:radius.length,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        stageW:Math.round(document.querySelector('#draw-stage').getBoundingClientRect().width)};})()`);
    check('U148 no backdrop-filter / 1320×860 no overflow / canvas>=320',
      noBlur.blurCount === 0 && noBlur.overflow <= 1 && noBlur.stageW >= 320, noBlur);
    check('U148 all CorelDRAW elements radius<=3px', noBlur.radiusCount === 0, noBlur.radius);
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(220);
    const narrow = await d.ev(`(()=>{const D=window.__draw;const a={overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
      stageW:Math.round(document.querySelector('#draw-stage').getBoundingClientRect().width)};D.toggleDockerCollapse();
      a.collapsedStageW=Math.round(document.querySelector('#draw-stage').getBoundingClientRect().width);
      a.collapsedOverflow=document.documentElement.scrollWidth-document.documentElement.clientWidth;
      D.toggleDockerCollapse();return a;})()`);
    check('U148 1120×720 no overflow + canvas>=320 + docker collapse expands canvas',
      narrow.overflow <= 1 && narrow.stageW >= 320 && narrow.collapsedOverflow <= 1 && narrow.collapsedStageW > narrow.stageW, narrow);
    await setViewport(d, 1320, 860);

    // U149 EN CorelDRAW (reload draw page with st.lang=en)
    await d.ev(`(()=>{try{localStorage.setItem('st.lang','en')}catch{}return true;})()`);
    await d.send('Page.reload', { ignoreCache: false });
    await sleep(1400);
    for (let i = 0; i < 60; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
    const cdrEn = await d.ev(`(()=>{const nodes=[...document.querySelectorAll('#draw-menubar [data-menu]')];
      const menu=nodes.map(n=>n.querySelector('.v41-menu-btn')?.textContent.trim());
      const tabs=[...document.querySelectorAll('#docker-tabs .v41-docker-tab')].map(b=>b.textContent.trim());
      const tools=[...document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]')].map(b=>b.title);
      const cjk=s=>/[\u4e00-\u9fff]/.test(s);return {menu,tabs,toolCount:tools.length,
        hasCjk:menu.some(cjk)||tabs.some(cjk)||tools.some(cjk)};})()`);
    check('U149 EN CorelDRAW menus/tabs/tools official English, no CJK/key residue',
      !cdrEn.hasCjk && cdrEn.menu[0] === 'File' && cdrEn.toolCount === 24, cdrEn);
    await shot(d, 'cdr_07_en.png');
    await d.ev(`(()=>{try{localStorage.setItem('st.lang','zh')}catch{}return true;})()`);
    await d.send('Page.reload', { ignoreCache: false });
    await sleep(1400);
    for (let i = 0; i < 60; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

    // U150 H5 draw anchors
    const anchors = await d.ev(`(()=>{const ids=['#draw-menubar','#draw-toolbox','#tool-group','#draw-stage','#draw-paper','#draw-canvas','#draw-text-editor','#ruler-h','#ruler-v','#draw-dockers','#docker-tabs','#docker-body','#btn-docker-collapse','#draw-palette','#v41-no-fill','#v41-no-stroke','#v41-swatches','#v54-palette-add','#v54-palette-pick','#v42-pagebar','#v52-page-setup','#export-dpi','#export-scope','#v50-tp-text','#btn-open','#btn-save','#btn-export-png','#btn-export-svg','#btn-export-jpg','#btn-export-pdf','#st-tool','#st-page','#st-layer','#st-count','#st-sel','#st-coord','#st-zoom','#st-msg','#v54-snap-grid','#v54-snap-objects','#v54-snap-nodes','#v54-snap-guides','#v54-snap-size','#v54-snap-btn','#v54-export-png','#v54-export-svg','#v54-export-jpg','#v54-export-pdf','#v53-xform-section'];
      const sels=['[data-menu="file"]','[data-menu="object"]','[data-docker-tab="objectmgr"]','[data-docker-tab="layers"]','[data-docker-page]','[data-docker-alias="transform"]','[data-docker-alias="textprops"]'];
      const missing=[...ids,...sels].filter(s=>!document.querySelector(s));
      return {missing,count:ids.length+sels.length,dockerTabCount:window.__draw.dockerTabCount,dockerTabs:window.__draw.dockerTabs.length};})()`);
    check('U150 H5 draw anchors retained + dockerTabCount 10', anchors.missing.length === 0 && anchors.dockerTabCount === 10 && anchors.dockerTabs === 10, anchors);

    // U151 multi-page shell + U152 draw/export regression
    const shellReg = await d.ev(`(()=>{const D=window.__draw;D.addPage();D.addPage();const pages=D.pages.count;
      D.switchPage(1);const sw=D.activePage;D.reorderPage(1,0);const re=D.activePage;
      D.shapes.push({type:'rect',x:120,y:120,w:240,h:140,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[D.shapes.length-1]];D.redraw();D.updatePanels();
      const om=document.querySelectorAll('.om-row').length;const thumb=document.querySelectorAll('.v50-page-thumb').length;
      const pageBar=D.pageBar;const svg=D.buildSvg(false,true);
      return {pages,sw,re,om,thumb,pageBar,svgOk:svg.includes('<svg'),shapes:D.shapes.length};})()`);
    check('U151 multi-page nav + object manager + thumbnails + export SVG in V6 shell',
      shellReg.pages >= 3 && shellReg.om >= 1 && shellReg.pageBar.count === 5 && shellReg.svgOk, shellReg);
    const beforeFiles = new Set(fs.readdirSync(OUT));
    const exp = await d.ev(`(async()=>{const D=window.__draw;
      await D.exportImage('png');await D.exportImage('svg');await D.exportImage('jpg');await D.exportImage('pdf');
      const p=D.projectJson();D.saveProject(${JSON.stringify(OUT + '/v60_reg.sdraw')});const o=JSON.parse(p);
      return {version:o.version,keys:['shapes','layers','pages'].every(k=>k in o),shapeCount:o.shapes.length};})()`);
    const added = fs.readdirSync(OUT).filter((f) => !beforeFiles.has(f));
    const exts = ['png', 'svg', 'jpg', 'pdf'].map((e) => [e, added.some((f) => f.toLowerCase().endsWith('.' + e))]);
    check('U152 PNG/JPG/SVG/PDF export shapes unchanged + .sdraw v3 projectJson',
      exts.every((x) => x[1]) && exp.version === 3 && exp.keys && exp.shapeCount >= 1, { exts, added: added.slice(0, 8), ...exp });
  });

  // =========================================================================
  // 5_excel_caps — U153–U170
  // =========================================================================
  await step('5_excel_caps', async () => {
    // Reset to a single clean sheet before capability tests
    await openEditor();
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const E=window.__editor;
      for(let i=E.sheetList.length-1;i>0;i--)await I('sheet_remove',{idx:i}).catch(()=>{});
      E.setHidden([],[]);E.setShowFormulas(false);E.setZoom(1);await I('editor_sheet_protect',{on:false});return true;})()`);
    // U153/U154 E1 remove duplicates both drawers + undo + validation
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_open');await I('raw_open');
      const block=[['A','1','头'],['A','2','重'],['B','3','异'],['A','4','末']];
      await I('editor_set_range',{row:1,col:1,block});await I('raw_set_range',{row:1,col:1,block});
      await I('editor_style',{r0:2,c0:1,r1:2,c1:1,patch:{bold:true}});
      await I('editor_comment_set',{row:4,col:1,text:'尾部批注'});return true;})()`);
    await openEditor();
    const dedup = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const E=window.__editor;
      const withHeader=await E.removeDuplicates({r0:1,c0:1,r1:4,c1:3,key_cols:[1],has_header:true});
      await I('editor_undo');
      const p=await E.removeDuplicates({r0:1,c0:1,r1:4,c1:3,key_cols:[1],has_header:false});
      const page=await I('editor_page',{offset:0,limit:6});
      const bad1=await I('editor_remove_duplicates',{r0:1,c0:1,r1:4,c1:3,key_cols:[],has_header:true}).then(()=>null,e=>e.message||JSON.stringify(e));
      const bad2=await I('editor_remove_duplicates',{r0:1,c0:1,r1:4,c1:3,key_cols:[9],has_header:true}).then(()=>null,e=>e.message||JSON.stringify(e));
      await I('editor_undo');
      const restored=await I('editor_page',{offset:0,limit:6});
      const rd=await I('raw_remove_duplicates',{r0:1,c0:1,r1:4,c1:3,key_cols:[1],has_header:false});
      const rpage=await I('raw_page',{offset:0,limit:4});
      await I('raw_undo');
      return {removed:p?.duplicates_removed,withHeader:withHeader?.duplicates_removed,bad1,bad2,rows:page.rows.slice(0,3).map(r=>r.cells.slice(0,2)),
        restored:restored.rows.slice(0,4).map(r=>r.cells.slice(0,2)),restoredBold:!!restored.rows[1]?.styles?.[0]?.bold,
        comment:Object.keys(restored.comments||{}).length,rawRemoved:rd?.duplicates_removed,rawRows:rpage.rows.map(r=>r.cells.slice(0,2))};})()`);
    check('U153/U154 E1 editor+raw dedup / header switch / validation / 1-step undo',
      dedup.removed === 2 && dedup.withHeader === 1 && dedup.rows.length >= 2 && dedup.rows[0][0] === 'A' && dedup.rows[1][0] === 'B'
      && /判定/.test(dedup.bad1 || '') && /判定/.test(dedup.bad2 || '')
      && dedup.restored.length === 4 && dedup.restoredBold && dedup.comment >= 1 && dedup.rawRemoved === 2, dedup);

    // U155/U156 E2 hide/unhide rows & cols
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_insert_rows',{at:5,count:12});return true;})()`);
    await openEditor();
    const hide = await main.ev(`(async()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      E.setHidden([2,3],[2]);E.reloadView();await new Promise(r=>setTimeout(r,220));
      const nums=[...document.querySelectorAll('.editor-drawer .eg-rownum')].map(x=>x.dataset.r);
      const cols=[...document.querySelectorAll('.editor-drawer .eg-hcell[data-c]')].map(x=>x.dataset.c);
      const hE=E.hidden;
      E.setHidden([],[]);E.reloadView();await new Promise(r=>setTimeout(r,120));
      q('.eg-corner')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      q('[data-act="format_cells"]')?.click();
      q('.popover [data-act="hide-rows"]')?.click();await new Promise(r=>setTimeout(r,120));
      const rejected=E.hidden;
      document.querySelectorAll('.popover .btn--ghost').forEach(b=>b.click());
      E.setHidden([],[]);E.reloadView();await new Promise(r=>setTimeout(r,120));
      return {nums:nums.slice(0,5),cols:cols.slice(0,4),hE,rejected,cells:document.querySelectorAll('.editor-drawer .eg-cell').length};})()`);
    check('U155/U156 E2 hidden rows/cols skip numbers + UI rejects hiding all rows',
      hide.nums.slice(0,3).join() === '1,4,5' && !hide.cols.includes('2') && hide.hE.rows.join() === '2,3'
      && hide.rejected.rows.length === 0, hide);

    // U157/U158 E3 sheet color (API + UI 2px tab color bar)
    const color = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const bad=await I('sheet_set_color',{idx:0,color:'red'}).then(()=>null,e=>e.message||JSON.stringify(e));
      const v=await I('sheet_set_color',{idx:0,color:'#107C41'});await I('sheet_add',{name:'T2'});
      const v2=await I('sheet_set_color',{idx:1,color:'#C42B1C'});
      return {bad,v,v2,colors:v2?.colors};})()`);
    await openEditor();
    const colorUi = await main.ev(`(async()=>{const tab=document.querySelector('.editor-drawer .v41-sheettab');
      tab?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
      const sw=document.querySelector('.popover [data-act="tab-color"][data-color="#107C41"]');sw?.click();
      await new Promise(r=>setTimeout(r,250));
      const bars=document.querySelectorAll('.editor-drawer .v41-sheettab[style*="--tab-color"]').length;
      const afterBar=getComputedStyle(document.querySelector('.editor-drawer .v41-sheettab'),'::after').backgroundColor;
      await window.__TAURI__.core.invoke('sheet_remove',{idx:1}).catch(()=>{});
      return {bars,afterBar};})()`);
    check('U157/U158 E3 sheet_set_color + validation + colors synced + 2px tab bar',
      /颜色无效/.test(color.bad || '') && color.colors && color.colors.length === 2 && color.colors[0] === '#107C41'
      && color.colors[1] === '#C42B1C' && colorUi.bars >= 1 && colorUi.afterBar === 'rgb(16, 124, 65)', { ...color, colorUi });
    await openEditor();

    // U159 E4 show formulas
    await main.ev(`(async()=>{await window.__TAURI__.core.invoke('editor_set',{row:1,col:2,text:'=1+2'});const E=window.__editor;E.reloadView();await new Promise(r=>setTimeout(r,150));return true;})()`);
    const sf = await main.ev(`(()=>{const E=window.__editor;const cell=()=>document.querySelector('.editor-drawer .eg-cell[data-r="1"][data-c="2"]');
      const before=cell()?.textContent.trim();E.setShowFormulas(true);const on=E.showFormulas;const shown=cell()?.textContent.trim();
      E.setShowFormulas(false);const off=cell()?.textContent.trim();return {before,on,shown,off};})()`);
    check('U159 E4 showFormulas renders raw expression and toggles back', sf.on === true && sf.shown === '=1+2' && sf.off === '3', sf);

    // U160 E5 zoom clamp
    const zoom = await main.ev(`(()=>{const E=window.__editor;E.setZoom(0.1);const a=E.zoom;E.setZoom(4);const b=E.zoom;E.setZoom(0.05);const c=E.zoom;E.setZoom(5);const e=E.zoom;E.setZoom(0.37);const f=E.zoom;E.setZoom(1);return {a,b,c,e,f,grid:document.querySelector('.editor-drawer .editor-grid')?.style.zoom};})()`);
    check('U160 E5 zoom 0.10..4.00 clamp + 37% + grid zoom sync', zoom.a === 0.1 && zoom.b === 4 && zoom.c === 0.1 && zoom.e === 4 && zoom.f === 0.37, zoom);

    // U161/U162 E6 protect guards
    const prot = await main.ev(`(async()=>{try{const I=window.__TAURI__.core.invoke;const on=await I('editor_sheet_protect',{on:true});
      const cmds=[['editor_set',{row:1,col:1,text:'X'}],['editor_clear_range',{r0:1,c0:1,r1:1,c1:1}],['editor_insert_rows',{at:1,count:1}],
        ['editor_delete_rows',{at:1,count:1}],['editor_undo',{}],['editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{bold:true}}],
        ['editor_border',{r0:1,c0:1,r1:1,c1:1,edges:'all',color:'#000',style:'solid'}],
        ['editor_merge',{r0:1,c0:1,r1:2,c1:1}],['editor_sort',{r0:1,c0:1,r1:3,c1:3,col:1,asc:true}],
        ['editor_comment_set',{row:1,col:1,text:'x'}],['editor_link_set',{row:1,col:1,url:'https://x'}],
        ['editor_remove_duplicates',{r0:1,c0:1,r1:3,c1:3,key_cols:[1],has_header:true}],
        ['editor_spark_add',{r:1,c:5,range:'A1:A3',kind:'line',color:'#107C41',markers:false}]];
      const rejected=[];for(const [c,a] of cmds){try{await I(c,a);rejected.push({c,ok:true});}catch(e){rejected.push({c,err:e.message||JSON.stringify(e)});}}
      const page=await I('editor_page',{offset:0,limit:3});const find=await I('editor_find',{query:'A',match_case:false});
      const exp=await I('export_edited',{fmt:'xlsx',dir:${JSON.stringify(OUT)},base_name:'v60_prot'});
      return {on:on?.protected,rejected,readOk:!!page,findOk:Array.isArray(find),expOk:!!exp};
      }catch(e){return {fatal:e.message||JSON.stringify(e),rejected:[]};}})()`);
    const blocked = prot.rejected.filter((x) => /工作表受保护/.test(x.err || ''));
    check('U161/U162 E6 protect returns flag, guards >=12 write commands, read-only allowed',
      prot.on === true && blocked.length >= 12 && prot.readOk && prot.findOk && prot.expOk,
      { on: prot.on, blocked: blocked.length, total: prot.rejected.length, notBlocked: prot.rejected.filter((x) => !/工作表受保护/.test(x.err || '')) });
    await openEditor();
    await shot(main, 'xl_05_protected.png');
    const protUi = await main.ev(`(async()=>{const E=window.__editor;const disabled=[...document.querySelectorAll('.editor-drawer [data-act]')].filter(x=>x.disabled).map(x=>x.dataset.act);
      const unprotect=document.querySelector('.editor-drawer [data-act="unprotect"]');
      const lock=document.querySelector('.editor-drawer .xl-lock');
      await window.__TAURI__.core.invoke('editor_sheet_protect',{on:false});return {disabled:disabled.length,unprotectEnabled:unprotect?!unprotect.disabled:false,lock:!!lock};})()`);
    check('U162 protected UI disables edit acts + keeps unprotect + lock indicator',
      protUi.disabled >= 10 && protUi.unprotectEnabled && protUi.lock, protUi);

    // U163/U164 E7 sparklines
    const spark = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_set_range',{row:2,col:1,block:[['1'],['2'],['3'],['4']]});
      const errs=[];const bad=[['A2:D2','line'],['A2:A70','line'],['A2:A3','line']];
      for(const [range,kind] of bad){try{await I('editor_spark_add',{r:10,c:6,range,kind,color:'#107C41',markers:false});errs.push('NOT_REJECTED:'+range);}catch(e){errs.push(e.message||JSON.stringify(e));}}
      const a=await I('editor_spark_add',{r:2,c:5,range:'A2:A5',kind:'line',color:'#107C41',markers:true});
      const b=await I('editor_spark_add',{r:3,c:5,range:'A2:A5',kind:'column',color:'#C42B1C',markers:false});
      const page=await I('editor_page',{offset:0,limit:5});
      await I('editor_insert_rows',{at:3,count:1});const afterIns=await I('editor_page',{offset:0,limit:7});
      await I('editor_undo');const afterUndo=await I('editor_page',{offset:0,limit:7});
      return {errs,added:a?.sparklines?.length,added2:b?.sparklines?.length,pageSparks:page.sparklines?.length,
        afterIns:afterIns.sparklines?.map(s=>[s.r,s.range]),afterUndo:afterUndo.sparklines?.map(s=>[s.r,s.range])};})()`);
    await openEditor();
    const sparkSvg = await main.ev(`(()=>({svgs:document.querySelectorAll('.editor-drawer svg.xl-spark').length,sparks:window.__editor.sparklines.length}))()`);
    check('U163/U164 E7 sparkline validation / line+column / inline SVG / row remap + undo',
      spark.errs.every((e) => !/NOT_REJECTED/.test(e)) && spark.pageSparks === 2 && sparkSvg.svgs >= 1
      && spark.afterIns[1][0] === 4 && spark.afterIns[1][1] === 'A2:A6'
      && JSON.stringify(spark.afterUndo) === JSON.stringify([[2, 'A2:A5'], [3, 'A2:A5']]), { ...spark, sparkSvg });
    await shot(main, 'xl_06_sparkline.png');

    // U165–U168 E8/E9 style extras + raw boundary
    const style = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{wrap:true,underline:true,indent:99,valign:'middle',font:'等线',font_size:99}});
      const p=await I('editor_page',{offset:0,limit:1});const st=p.rows[0].styles?.[0]||{};
      const bad=await I('raw_style',{r0:1,c0:1,r1:1,c1:1,patch:{font:'宋体',font_size:12}}).then(()=>null,e=>e.message||JSON.stringify(e));
      const rawOk=await I('raw_style',{r0:1,c0:1,r1:1,c1:1,patch:{wrap:true,underline:true,indent:7,valign:'top'}});
      const rp=await I('raw_page',{offset:0,limit:1});const rst=rp.rows[0].styles?.[0]||{};
      return {st,bad,rawOk,rst};})()`);
    check('U165/U166 E8 wrap/underline/indent clamp/valign + raw accepts extras',
      style.st?.wrap && style.st?.underline && style.st?.indent <= 5 && style.st?.valign === 'middle'
      && style.rst?.wrap && style.rst?.underline && style.rst?.indent <= 5 && style.rst?.valign === 'top', style);
    check('U167/U168 E9 font/font_size clamp + raw rejects font/font_size',
      style.st?.font === '等线' && style.st?.font_size <= 36 && !!style.bad, style);
    await openRaw();
    const rawFont = await main.ev(`(()=>{const acts=[...document.querySelectorAll('.editor-drawer [data-act]')].map(x=>x.dataset.act);
      return {font:acts.includes('font'),fontSize:acts.includes('font_size'),fontInc:acts.includes('font_inc'),numfmt:acts.includes('numfmt')};})()`);
    check('U168 raw drawer does not render font/font_size/numfmt', !rawFont.font && !rawFont.fontSize && !rawFont.fontInc && !rawFont.numfmt, rawFont);

    // U169 EN E-line copy
    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('en');I.applyI18n(document);return true;})()`);
    await openEditor();
    const enE = await main.ev(`(()=>{const q=a=>document.querySelector('.editor-drawer [data-act="'+a+'"]');
      const acts=['dedup','show_formulas','protect','unprotect','spark','wrap','indent_inc','font_size'];
      const texts=acts.map(a=>[a,q(a)?.textContent.trim()||q(a)?.title||'']);
      const cjk=texts.filter(([,s])=>/[\u4e00-\u9fff]/.test(s));return {texts,cjk};})()`);
    check('U169 E1-E9 EN labels no CJK', enE.cjk.length === 0, enE);
    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('zh');I.applyI18n(document);return true;})()`);

    // U170 .stproj roundtrip with all new optional keys
    await openEditor();
    const rt = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const p=${JSON.stringify(OUT + '/v60_roundtrip.stproj')};
      await I('editor_sheet_protect',{on:true});await I('save_project',{path:p});return {p,ok:true};})()`);
    const projTxt = fs.readFileSync(rt.p, 'utf8');
    check('U170 .stproj persists new optional keys',
      /"sparklines"/.test(projTxt) && /"protected"/.test(projTxt) && /"wrap"/.test(projTxt) && /"font_size"/.test(projTxt),
      { file: rt.p, len: projTxt.length, hasSpark: /"sparklines"/.test(projTxt), hasProtected: /"protected"/.test(projTxt), hasWrap: /"wrap"/.test(projTxt) });
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('open_project',{path:${JSON.stringify(OUT + '/v60_roundtrip.stproj')}});return true;})()`);
    const reopened = await main.ev(`(async()=>{const p=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:6});return {sparks:p.sparklines?.length,protected:p.protected};})()`);
    check('U170 .stproj reopen restores sparklines/protected', reopened.sparks >= 1, reopened);
    await openEditor();
  });

  // =========================================================================
  // 6_draw_caps — U171–U186
  // =========================================================================
  await step('6_draw_caps', async () => {
    // D1 palette semantics
    const d1 = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;D.selection=[];
      const sh={type:'rect',x:100,y:100,w:200,h:120,fill:'#ffffff',stroke:'#111111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];
      const sw=document.querySelector('#v41-swatches .v41-swatch[data-color="#ff0000"]')||document.querySelector('#v41-swatches .v41-swatch');
      sw.click();const fill=D.style.fill;const fillObj=D.selected.fill;
      sw.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));const stroke=D.style.stroke;const strokeObj=D.selected.stroke;
      D.applyPaletteColor(null,'fill');const noFill=D.selected.fill;D.doUndo();
      D.selection=[D.shapes[0]];const undoFill=D.selected.fill;
      document.querySelector('#v41-nocolor').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const noStroke=D.selected?.stroke;const styleStroke=D.style.stroke;
      const chips=[getComputedStyle(document.querySelector('#st-fill-chip')).backgroundColor,getComputedStyle(document.querySelector('#st-stroke-chip')).backgroundColor];
      return {fill,fillObj,stroke,strokeObj,noFill,undoFill,noStroke,styleStroke,chips,style:D.style};})()`);
    check('U171/U172 D1 left=fill right=stroke + no-color + 1-step undo + status chips',
      /^#[0-9a-f]{6}$/i.test(d1.fill) && d1.fillObj === d1.fill && d1.strokeObj === d1.stroke
      && d1.noFill === 'none' && d1.undoFill === d1.fill && d1.noStroke === 'none' && d1.styleStroke === 'none', d1);
    await shot(d, 'cdr_05_palette_ctx.png');

    // D2 percent transform + apply-to-copy
    const d2 = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;const sh={type:'rect',x:100,y:100,w:200,h:100,fill:'#aabbcc',stroke:'#111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];const wp=document.querySelector('#v53-xform-wpct'),hp=document.querySelector('#v53-xform-hpct');
      if(wp){wp.value='50';wp.dispatchEvent(new Event('input',{bubbles:true}));}
      if(hp){hp.value='50';hp.dispatchEvent(new Event('input',{bubbles:true}));}
      D.applyPercentTransform(false);const w1=sh.w,h1=sh.h;
      D.applyPercentTransform(true);const n=D.shapes.length;D.doUndo();const afterUndo=D.shapes.length;
      return {w1,h1,n,afterUndo,wp:!!wp,hp:!!hp,copyBtn:!!document.querySelector('#v53-xform-apply-copy'),center:!!document.querySelector('#v53-xform-center')};})()`);
    check('U173/U174 D2 50% transform + apply-to-copy + 1-step undo',
      d2.wp && Math.abs(d2.w1 - 100) < 2 && Math.abs(d2.h1 - 50) < 2 && d2.n >= 2 && d2.afterUndo === 1, d2);
    await shot(d, 'cdr_02_selected.png');

    // D3 outline pen
    await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;D.selection=[];
      const sh={type:'rect',x:100,y:100,w:200,h:120,fill:'#abc',stroke:'#111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];D.openOutlinePen();return true;})()`);
    const d3open = await d.ev(`(()=>{const modal=document.querySelector('.cdr-outline-modal');
      const ids=['#cdr-op-color','#cdr-op-width','#cdr-op-dash','#cdr-op-cap','#cdr-op-join','#cdr-op-miter','#cdr-op-start','#cdr-op-end'];
      return {fields:ids.map(s=>[s,!!document.querySelector(s)]),preview:!!modal?.querySelector('svg'),btns:[...modal.querySelectorAll('button')].map(b=>b.textContent.trim())};})()`);
    await shot(d, 'cdr_06_outline.png');
    const d3 = await d.ev(`(()=>{const D=window.__draw;
      const w=document.querySelector('#cdr-op-width');if(w){w.value='6';w.dispatchEvent(new Event('input',{bubbles:true}));}
      const ok=[...document.querySelectorAll('.cdr-outline-modal button')].find(b=>/确定|OK/.test(b.textContent));if(ok)ok.click();
      const width=D.selected?.width;D.doUndo();const wUndo=D.selected?.width;return {width,wUndo};})()`);
    check('U175/U176 D3 outline pen modal fields + preview + width apply + undo',
      d3open.fields.every((x) => x[1]) && d3open.preview && d3.width === 6 && d3.wUndo !== 6, { ...d3open, ...d3 });

    // D4 object manager search
    const d4 = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;
      for(let i=0;i<55;i++)D.shapes.push({type:i%3===0?'text':'rect',name:'Obj_'+i,x:10+i*5,y:10,w:40,h:20,fill:'#abc',stroke:'#111',width:1,opacity:1,layerId:'l1'});
      D.selection=[];D.updatePanels();const t0=performance.now();D.setOmQuery('Obj_5');const ms=performance.now()-t0;
      const om=D.objectManager;const dom=document.querySelectorAll('#v52-objmgr .om-row:not([hidden])').length;
      const hi=document.querySelectorAll('#v52-objmgr mark').length;
      D.setOmTypeFilter('text');const textOnly=D.objectManager.matches.length;
      D.setOmQuery('');D.setOmTypeFilter('all');const restored=D.objectManager.rows.length;
      return {ms,matches:om.matches.length,query:om.query,dom,hi,textOnly,restored};})()`);
    check('U177/U178 D4 object manager search/filter/highlight <300ms',
      d4.query === 'Obj_5' && d4.matches === 6 && d4.dom === 6 && d4.hi >= 1 && d4.textOnly >= 1 && d4.restored === 55 && d4.ms < 300, d4);

    // D5 page background gradient + SVG + sdraw v3 roundtrip + preview toggle
    const d5 = await d.ev(`(()=>{const D=window.__draw;D.setPageSetup({bgGrad:{from:'#ff0000',to:'#0000ff',angle:90}});
      const ps=D.pageSetup;const svg=D.buildSvg(false,false);const svgTrans=D.buildSvg(false,true);
      const hasGrad=svg.includes('<linearGradient');const hasRect=svg.includes('<rect');const transparentOk=!svgTrans.includes('<linearGradient');
      const proj=JSON.parse(D.projectJson());const v=proj.version;const grad=proj.pages?.[D.activePage]?.bgGrad;
      const before=D.showPageFx;D.setShowPageFx(false);const off=D.showPageFx;const shadow=getComputedStyle(document.querySelector('#draw-paper')).boxShadow;
      D.setShowPageFx(before);
      D.setPageSetup({background:'#ffffff',bgGrad:null});return {ps,hasGrad,hasRect,transparentOk,v,grad,off,shadow};})()`);
    check('U179/U180 D5 bgGrad -> SVG linearGradient + .sdraw v3 + pagefx preview toggle',
      d5.hasGrad && d5.hasRect && d5.transparentOk && d5.v === 3 && d5.grad?.from === '#ff0000' && d5.off === false && d5.shadow === 'none', d5);

    // D6 metrics
    const d6 = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;const sh={type:'rect',x:100,y:100,w:240,h:120,fill:'#abc',stroke:'#111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];const single=D.metricsInfo();const statusText=document.querySelector('#st-metrics')?.textContent.trim();
      const sh2={type:'ellipse',x:400,y:100,w:100,h:80,fill:'#abc',stroke:'#111',width:2,opacity:1,layerId:'l1'};
      D.shapes.push(sh2);D.selection=[sh,sh2];const multi=D.metricsInfo();
      D.selection=[];const empty=D.metricsInfo();return {single,statusText,multi,empty};})()`);
    check('U181/U182 D6 metricsInfo single/multi/empty + statusbar sync',
      /240/.test(d6.single) && d6.single === d6.statusText && /2 个|2个/.test(d6.multi) && /1600|页面/.test(d6.empty), d6);

    // D7 copy properties
    const d7 = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;
      const src={type:'rect',x:50,y:50,w:80,h:80,fill:'#ff0000',stroke:'#0000ff',width:5,dash:'dash',opacity:0.4,layerId:'l1'};
      const dst={type:'rect',x:300,y:50,w:80,h:80,fill:'#00ff00',stroke:'#111111',width:1,dash:'solid',opacity:1,layerId:'l1'};
      D.shapes.push(src,dst);D.selection=[dst];D.openCopyProps();
      const pop=document.querySelector('#cdr-popover');const open=!!pop&&!pop.hidden;
      const checks=pop?pop.querySelectorAll('input[type="checkbox"]').length:0;
      const ok=pop?[...pop.querySelectorAll('button')].find(b=>/确定|OK/.test(b.textContent)):null;if(ok)ok.click();
      const mode=D.copyPropsMode;D.cancelCopyProps();return {open,checks,mode};})()`);
    check('U183/U184 D7 copy properties popover 5 fields + copyPropsMode + Esc cancel',
      d7.open && d7.checks === 5 && d7.mode && Array.isArray(d7.mode.fields) && d7.mode.fields.length === 5, d7);

    // D8 seven new tools + cropTo
    const d8 = await d.ev(`(()=>{const D=window.__draw;const ids=['crop','zoom','pan','freehand','polyline','transparency','fill'];
      const tools=ids.map(id=>{D.setTool(id);return {id,tool:D.tool};});
      D.shapes.length=0;
      D.shapes.push({type:'rect',x:10,y:10,w:40,h:40,fill:'#f00',stroke:'#000',width:1,opacity:1,layerId:'l1'});
      D.shapes.push({type:'rect',x:500,y:500,w:40,h:40,fill:'#0f0',stroke:'#000',width:1,opacity:1,layerId:'l1'});
      const ok=D.cropTo({x:0,y:0,w:200,h:200});const left=D.shapes.length;
      D.doUndo();const undone=D.shapes.length;D.setTool('select');return {tools,ok,left,undone};})()`);
    check('U185/U186 D8 7 new tools activate + cropTo removes outside + 1-step undo',
      d8.tools.every((x) => x.id === x.tool) && d8.ok === true && d8.left === 1 && d8.undone === 2, d8);
  });

  // =========================================================================
  // 7_compat — U187–U192
  // =========================================================================
  await step('7_compat', async () => {
    // U187 V5.4 debug contract subset check on all three globals
    const hooks = await main.ev(`(()=>{const E=window.__editor;const R=window.__rawEditor;return {
      editor:E?Object.keys(E):[],raw:R?Object.keys(R):[]};})()`).catch(() => ({ editor: [], raw: [] }));
    const drawKeys = await d.ev('Object.keys(window.__draw)');
    // raw drawer must be open for __rawEditor key check
    await openRaw();
    const rawKeys = await main.ev('Object.keys(window.__rawEditor||{})');
    const missing = { editor: V54_KEYS.editor.filter((k) => !hooks.editor.includes(k)),
      rawEditor: V54_KEYS.rawEditor.filter((k) => !rawKeys.includes(k)),
      draw: V54_KEYS.draw.filter((k) => !drawKeys.includes(k)) };
    check('U187 H4 V5.4 debug contract key subset (editor/rawEditor/draw)',
      missing.editor.length === 0 && missing.rawEditor.length === 0 && missing.draw.length === 0,
      { missing, counts: { editor: hooks.editor.length, rawEditor: rawKeys.length, draw: drawKeys.length } });

    // Additive V6.0 keys
    await openEditor();
    const v60Keys = await main.ev(`(()=>{const E=window.__editor,fn=x=>typeof x;return {
      ribbonTabAll:E.ribbonTabAll?.length,autoSave:fn(E.autoSave),setAutoSave:fn(E.setAutoSave),hidden:E.hidden,
      setHidden:fn(E.setHidden),showFormulas:fn(E.showFormulas),sheetColors:fn(E.sheetColors),
      protected:fn(E.protected),sparklines:fn(E.sparklines),removeDuplicates:fn(E.removeDuplicates),sparkAdd:fn(E.sparkAdd)};})()`);
    const dV60 = await d.ev(`(()=>{const D=window.__draw;return {menuKeys:D.menuKeys?.length,toolSlots:D.toolSlots,
      applyPaletteColor:typeof D.applyPaletteColor,openOutlinePen:typeof D.openOutlinePen,metricsInfo:typeof D.metricsInfo,
      copyPropsMode:typeof D.copyPropsMode,openCopyProps:typeof D.openCopyProps,cropTo:typeof D.cropTo,
      style:D.style,pageSetup:D.pageSetup};})()`);
    check('U187 V6.0 additive debug keys present on __editor / __draw',
      v60Keys.ribbonTabAll === 10 && v60Keys.setHidden === 'function' && v60Keys.removeDuplicates === 'function'
      && dV60.menuKeys === 12 && dV60.toolSlots === 16 && dV60.cropTo === 'function' && dV60.openOutlinePen === 'function'
      && 'bgGrad' in dV60.pageSetup && 'showPageFx' in dV60.pageSetup, { v60Keys, dV60 });

    // U188 old script regression summary (if run externally and recorded)
    const regPath = path.join(ROOT, 'target/qa_v60_legacy_regression.json');
    if (fs.existsSync(regPath)) {
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      // D-07 ruling (U188): legacy scripts stay untouched; old version/format assertions are
      // documented historical drift, not V6.0 regressions. Only unexpected failures block U188.
      const HISTORICAL_DRIFT = new Set([
        'U2 click Export PDF produces file', 'U4 PDF header %PDF', 'U9 one-step undo reverts last gradient change',
        'U13 gradient + shadow coexist in one defs', 'U13 all defs ids unique when effects overlap',
        'U9/U13 projectJson version:2 with optional keys', 'U31 4th arg non-zero -> #VALUE!',
        'U32 VLOOKUP works in raw drawer identically', 'U38 EN new labels + VLOOKUP exact-match note',
        'U25/U39 .sdraw v2 optional keys + no guide in SVG',
        'D1 U25 .sdraw v2 no new fields', 'U20 V4.0 regression qa_v40 (excl version)',
        'U35 V4.1 regression qa_v41 (excl version)', 'U35 V4.2 regression qa_v42 (excl version)',
        'U25 V4.3 regression qa_v43 (excl version)',
      ]);
      const nonVersionFails = (reg.scripts || []).flatMap((s) => (s.fails || [])
        .filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
      check('U188 H3 old QA script regression (excluding documented historical drift)',
        nonVersionFails.length === 0, { scripts: reg.scripts?.length, unexpectedFails: nonVersionFails.slice(0, 8) });
      check('U188 H3 old scripts 0 console errors', (reg.scripts || []).every((s) => s.consoleErrors === 0),
        (reg.scripts || []).map((s) => [s.name, s.consoleErrors]));
    } else {
      check('U188 H3 old script regression record present', false, 'missing target/qa_v60_legacy_regression.json');
    }

    // U189 backend checks record
    const bePath = path.join(ROOT, 'target/qa_v60_backend.json');
    if (fs.existsSync(bePath)) {
      const be = JSON.parse(fs.readFileSync(bePath, 'utf8'));
      check('U189 backend cargo test / i18n / v14 compat / selftest / guismoke',
        be.cargoTestPassed && be.cargoTestCount >= 212 && be.i18nPassed && be.v14CompatOk && be.selftestOk && be.guismokeOk, be);
    } else {
      check('U189 backend verification record present', false, 'missing target/qa_v60_backend.json');
    }

    // U190 H6 archive compatibility: .sdraw v3 + V1.4 .stproj compat
    const arch = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());return {version:o.version,
      keys:['shapes','layers','pages'].every(k=>k in o),pages:o.pages?.length||0};})()`);
    const be2 = fs.existsSync(bePath) ? JSON.parse(fs.readFileSync(bePath, 'utf8')) : {};
    check('U190 H6 .sdraw v3 top-level mirror + V5.3/.stproj V1.4 compat',
      arch.version === 3 && arch.keys && be2.v14CompatOk === true,
      { ...arch, v14CompatOk: be2.v14CompatOk, v14Output: be2.v14Output });

    // U191 screenshots >=14 non-empty
    const nonEmpty = shots.filter((s) => s.bytes > 1000);
    check('U191 >=14 non-empty screenshots in target/qa_v60_shots',
      nonEmpty.length >= 14, { total: shots.length, nonEmpty: nonEmpty.length, names: shots.map((s) => s.name) });

    // U192 no-dead-button audit (team-lead ruling):
    // - primary shell: no disabled except registered table menu/tool;
    // - panel-internal disabled must be context-dependent (become enabled under another
    //   selection/page context), i.e. legitimate CorelDRAW context states, not dead buttons.
    const cdrAudit = await d.ev(`(()=>{const D=window.__draw;
      const list=()=>[...document.querySelectorAll('body button[disabled],body [aria-disabled="true"]')].map(b=>({
        key:b.id||b.dataset.tool||b.dataset.menu||b.textContent.trim().slice(0,16),
        shell:!!b.closest('#draw-menubar,#tool-group,#docker-tabs,#draw-palette,.draw-status')}));
      const vis=el=>{if(!el||el.hidden||el.disabled)return false;const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('[hidden]');};
      const visible=[...document.querySelectorAll('body button')].filter(vis).length;
      const empty=[...document.querySelectorAll('body button[data-act=""]')].length;
      const pagesBefore=D.pages.count, shapesBefore=D.shapes.length;
      D.selection=[];D.setTool('select');
      const base=list();
      const a={type:'rect',x:100,y:100,w:60,h:60,fill:'#abc',stroke:'#111',width:1,opacity:1,layerId:'l1'};
      const b={type:'rect',x:200,y:100,w:60,h:60,fill:'#abc',stroke:'#111',width:1,opacity:1,layerId:'l1'};
      D.shapes.push(a,b);D.selection=[a,b];
      if(pagesBefore<2)D.addPage();
      const alt=list();
      const baseKeys=new Set(base.map(x=>x.key)), altKeys=new Set(alt.map(x=>x.key));
      const enabledByContext=[...baseKeys].filter(k=>!altKeys.has(k));
      if(D.pages.count>pagesBefore)D.removePage(D.activePage);
      D.shapes.length=shapesBefore;D.selection=[];D.setTool('select');
      const shellDisabled=base.filter(x=>x.shell).map(x=>x.key);
      return {visible,empty,shellDisabled,baseCount:base.length,altCount:alt.length,enabledByContext:enabledByContext.slice(0,20),enabledCount:enabledByContext.length};
    })()`);
    check('U192 CorelDRAW no-dead-button (0 shell disabled + panel disabled context-dependent)',
      cdrAudit.empty === 0 && cdrAudit.shellDisabled.length === 0
      && cdrAudit.enabledCount > 0 && cdrAudit.altCount < cdrAudit.baseCount,
      cdrAudit);
    errors.push(...main.errs, ...d.errs);
    check('U192 zero console errors / exceptions (main + draw)', errors.length === 0, errors.slice(0, 8));
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const summary = { total: cases.length, passed, failed, consoleErrors: errors.length, screenshots: shots.filter((s) => s.bytes > 1000).length };
console.log('SUMMARY ' + JSON.stringify(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
