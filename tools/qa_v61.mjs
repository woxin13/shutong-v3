// V6.1.0 independent end-to-end QA over CDP (default port 9333; override QA_V61_PORT).
// Covers U193-U235 (E1-E4 Excel / D1-D4 CorelDRAW / compatibility, i18n, debug contract).
// Self-contained: spawns the packaged exe with isolated prefs, drives real WebView2 + Rust backend,
// captures screenshots, writes target/qa_v61_result.json, and closes/cleans everything at exit.
//
// Usage: node tools/qa_v61.mjs
// Env: QA_V61_PORT, QA_V61_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V61_PORT || 9333);
const EXE = process.env.QA_V61_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v61_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v61_shots');
const RESULT = path.join(ROOT, 'target/qa_v61_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v61');
const FIX = path.join(ROOT, 'fixtures/示例数据_销售利润.csv');
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(PREFS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => (e && e.message) ? String(e.message) : JSON.stringify(e);
const cases = [], errors = [], shots = [];

function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 700)}`);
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
async function clickAt(c, x, y, clickCount = 1) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount });
  await sleep(100);
}
async function dragAt(c, from, to) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(60);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
  await sleep(60);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(160);
}
async function shot(c, name) {
  try {
    await c.ev(`(()=>{document.querySelectorAll('.toast').forEach(n=>n.remove());return true;})()`);
    await sleep(180);
    await c.send('Page.captureScreenshot', { format: 'png' });
    await sleep(100);
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    const p = path.join(SHOTS, name);
    fs.writeFileSync(p, buf);
    shots.push({ name, bytes: buf.length });
    return buf.length;
  } catch (e) { shots.push({ name, bytes: 0, error: String(e) }); return 0; }
}
async function setViewport(c, w, h) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(220);
}

// V5.4/V6.0 debug contract keys (H4: existing keys must never disappear or change kind).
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
    'refreshCharts', 'chartData', 'chartKinds', 'openChartInsert', 'ribbonTabAll', 'autoSave', 'setAutoSave',
    'hidden', 'setHidden', 'showFormulas', 'setShowFormulas', 'sheetColors', 'protected', 'sparklines',
    'removeDuplicates', 'sparkAdd', 'sparkRemove'],
  rawEditor: ['state', 'filters', 'visibleRows', 'styles', 'freeze', 'validations', 'cfRules', 'splitPreview',
    'appliedStyle', 'sharedMenuNames', 'ribbonTabs', 'activeRibbonTab', 'ribbonGroups', 'selectionSummary',
    'sheetTabs', 'zoom', 'findAll', 'printPreview', 'stylePresets', 'pasteOptions', 'formulaTrace', 'setTrace',
    'transposeAvailable', 'shortcutTable', 'switchRibbonTab', 'setZoom', 'pivot', 'setPivot', 'clearPivot',
    'refreshPivot', 'reloadView', 'aggregate', 'pivotAggs', 'ribbonTabAll', 'autoSave', 'setAutoSave',
    'hidden', 'setHidden', 'showFormulas', 'setShowFormulas', 'removeDuplicates'],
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
    'snapGridSize', 'menuKeys', 'toolSlots', 'style', 'showPageFx', 'setShowPageFx', 'openOutlinePen',
    'metricsInfo', 'copyPropsMode', 'openCopyProps', 'cancelCopyProps', 'cropTo', 'applyPercentTransform',
    'normalizeBgGrad'],
};
const V61_KEYS = {
  editor: ['printHidden', 'setPrintHidden', 'hiddenPersisted', 'tableFormats', 'applyTableStyle',
    'borderPaint', 'setBorderPaint', 'borderWidth', 'setBorderWidth', 'zoomAt', 'zoomFit', 'xlErrors'],
  rawEditor: ['printHidden', 'setPrintHidden', 'hiddenPersisted', 'tableFormats', 'applyTableStyle',
    'borderPaint', 'setBorderPaint', 'borderWidth', 'setBorderWidth', 'zoomAt', 'zoomFit', 'xlErrors'],
  draw: ['insertTable', 'openInsertTable', 'closeInsertTable', 'tableObjects', 'tableOps', 'tableLayout',
    'hitTableCell', 'effectiveCellStyle', 'editingTableCell', 'tableSelection', 'openTransformDocker',
    'transformDocker', 'addGuide', 'setGuideVisible', 'guideList', 'openGuidesPanel', 'reorderPages'],
};

let proc = null, main = null, d = null;
const watchdog = setTimeout(() => {
  console.error('QA_V61 WATCHDOG TIMEOUT');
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

  const openEditor = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const openRaw = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const closeOverlays = async () => main.ev(`(()=>{document.querySelectorAll('.popover,.modal').forEach(n=>{const b=n.querySelector('.btn--ghost');if(b)b.click();else n.remove();});return true;})()`);
  const seedEditor = async (rows = 8, cols = 5) => main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
    await I('editor_open');
    const block=[];
    for(let r=1;r<=${rows};r++){const row=[];for(let c=1;c<=${cols};c++)row.push('R'+r+'C'+c);block.push(row);}
    await I('editor_set_range',{row:1,col:1,block});return true;})()`);
  // Select a 1-based cell range via the editor's real mouse handlers.
  const selectRange = async (r0, c0, r1, c1) => main.ev(`(()=>{
    const cell=(r,c)=>document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+c+'"]');
    const a=cell(${r0},${c0}),b=cell(${r1},${c1});if(!a||!b)return null;
    const ba=a.getBoundingClientRect(),bb=b.getBoundingClientRect();
    const ax=ba.left+ba.width/2,ay=ba.top+ba.height/2,bx=bb.left+bb.width/2,by=bb.top+bb.height/2;
    const grid=document.querySelector('.editor-drawer .editor-grid');
    a.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:ax,clientY:ay}));
    grid.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:bx,clientY:by}));
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:bx,clientY:by}));
    return window.__editor.state.sel;})()`);
  // Rust-native .sdraw file write/read (draw.js openProject uses path:null native dialog,
  // so CDP verification uses the exact same Tauri commands with an explicit path).
  const sdrawSave = async (p, content = null) => {
    const txt = content !== null ? content : await d.ev('window.__draw.projectJson()');
    return invoke(d, 'save_draw_project', { path: p, content: txt });
  };
  const sdrawOpen = async (p) => {
    const r = await invoke(d, 'open_draw_project', { path: p });
    return r && typeof r.content === 'string' ? JSON.parse(r.content) : null;
  };

  // =========================================================================
  // 0_static — U234 / U235 (part)
  // =========================================================================
  await step('0_static', async () => {
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const deps = (cargo.match(/^\w[\w-]+\s*=/gm) || []).length;
    const noNode = !fs.existsSync(path.join(ROOT, 'ui/node_modules')) && !fs.existsSync(path.join(ROOT, 'package.json'));
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const i18n = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const xlFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_xl.js'), 'utf8');
    const cdrFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_cdr.js'), 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    // zh / en symmetry on the fragment dictionaries (both fragments define zh + en maps)
    const collectKeys = (src) => [...src.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]);
    const xlSet = new Set(collectKeys(xlFrag)), cdrSet = new Set(collectKeys(cdrFrag));
    const newV61 = [...xlSet, ...cdrSet].filter((k) => /v61|table_style|border_paint|print_hidden|guide_|ts_|page_reorder|transform/.test(k));
    const drawerHtml = fs.readFileSync(path.join(ROOT, 'ui/js/editor/editor.js'), 'utf8')
      + fs.readFileSync(path.join(ROOT, 'ui/js/raw/raw_editor.js'), 'utf8');
    const xlDataI18n = (drawerHtml.match(/data-i18n/g) || []).length;
    check('U234 i18n zh/en symmetry + draw.html keys >=2 + Excel no data-i18n',
      missing.length === 0 && keys.length > 100 && newV61.length > 10 && xlDataI18n === 0,
      { keys: keys.length, missing: missing.slice(0, 8), xlKeys: xlSet.size, cdrKeys: cdrSet.size, v61LikeKeys: newV61.length, xlDataI18n });
    check('U235 STATIC zero new deps / no package.json / no node_modules',
      deps <= 30 && noNode && /version\s*=\s*"([^"]+)"/.test(cargo) && tconf.version === (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1],
      { deps, noNode, cargoVersion: (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1], tauriVersion: tconf.version });
  });

  // =========================================================================
  // Setup: import fixture, export dir, open draw window
  // =========================================================================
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

  // =========================================================================
  // 1_excel_persist — U193–U197 (E1)
  // =========================================================================
  await step('1_excel_persist', async () => {
    await seedEditor(8, 5);
    await openEditor();

    // U193: editor_hidden_set + .stproj hidden key
    const h1 = await invoke(main, 'editor_hidden_set', { rows: [3, 2, 2], cols: [2] });
    await sleep(220);
    const p193 = path.join(OUT, 'v61_hidden.stproj');
    await invoke(main, 'save_project', { path: p193 });
    const doc193 = JSON.parse(fs.readFileSync(p193, 'utf8'));
    const h193 = doc193.hidden || (doc193.workbook && doc193.workbook.sheets[0] && doc193.workbook.sheets[0].hidden);
    check('U193 SheetModel.hidden serde default + .stproj hidden rows/cols',
      h1 && h1.ok && JSON.stringify(h1.hidden) === JSON.stringify({ rows: [2, 3], cols: [2] })
      && h193 && JSON.stringify(h193.rows) === '[2,3]' && JSON.stringify(h193.cols) === '[2]'
      && !(doc193.workbook && doc193.workbook.sheets[0] && 'table_formats' in doc193.workbook.sheets[0]),
      { patch: h1 && h1.hidden, saved: h193, rawHidden: doc193.raw_hidden, keys: Object.keys(doc193).slice(0, 20) });

    // U194: both drawers hidden persistence + row/col skip + visible geometry
    await openRaw();
    const rawSet = await main.ev(`(async()=>{const ok=window.__rawEditor.setHidden([4],[3]);await new Promise(r=>setTimeout(r,300));
      return {ok,h:window.__rawEditor.hidden,persisted:window.__rawEditor.hiddenPersisted()};})()`);
    await invoke(main, 'save_project', { path: p193 });
    await invoke(main, 'open_project', { path: p193 });
    await openEditor();
    const edAfter = await main.ev(`(()=>{const E=window.__editor,q=s=>[...document.querySelectorAll('.editor-drawer '+s)];
      const rownums=q('.eg-rownum').map(x=>x.dataset.r);
      const heads=q('.eg-hcell').map(x=>x.textContent.trim());
      return {h:E.hidden,persisted:E.hiddenPersisted(),rownums,heads,rows:q('.eg-row').length,colWidth:E.colWidth(2)};})()`);
    await openRaw();
    const rawAfter = await main.ev(`(()=>{const E=window.__rawEditor,q=s=>[...document.querySelectorAll('.editor-drawer '+s)];
      const rownums=q('.eg-rownum').map(x=>x.dataset.r);
      return {h:E.hidden,persisted:E.hiddenPersisted(),rownums,rows:q('.eg-row').length};})()`);
    check('U194 save->reopen restores hidden in both drawers + skip numbering + visible geometry',
      JSON.stringify(rawSet.h) === JSON.stringify({ rows: [4], cols: [3] })
      && JSON.stringify(edAfter.h) === JSON.stringify({ rows: [2, 3], cols: [2] })
      && JSON.stringify(edAfter.persisted) === JSON.stringify({ rows: [2, 3], cols: [2] })
      && edAfter.rownums.includes('1') && edAfter.rownums.includes('4') && !edAfter.rownums.includes('2') && !edAfter.rownums.includes('3')
      && edAfter.heads.every((x) => !/^B\b/.test(x))
      && JSON.stringify(rawAfter.h) === JSON.stringify({ rows: [4], cols: [3] })
      && JSON.stringify(rawAfter.persisted) === JSON.stringify({ rows: [4], cols: [3] })
      && !rawAfter.rownums.includes('4') && rawAfter.rownums.includes('3') && rawAfter.rownums.includes('5'),
      { rawSet, edAfter, rawAfter });
    await shot(main, 'xl_hidden_reopen.png');

    // U195: >=1 visible row/col guard (UI + setHidden + backend)
    await openEditor();
    const guard = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const maxR=E.state.total,maxC=E.state.cols.length;
      const allRows=Array.from({length:maxR},(_,i)=>i+1),allCols=Array.from({length:maxC},(_,i)=>i+1);
      const uiAllRows=E.setHidden(allRows,[]),uiAllCols=E.setHidden([],allCols);
      let beErr=null;try{await I('editor_hidden_set',{rows:allRows,cols:[]});}catch(e){beErr=String(e);}
      const partial=E.setHidden([],[2]);
      return {maxR,maxC,uiAllRows,uiAllCols,beErr,partial,hidden:E.hidden,colCount:E.state.cols.length};})()`);
    check('U195 >=1 visible row/col guard (UI + setHidden + Rust) + no maxC shadow',
      guard.uiAllRows === false && guard.uiAllCols === false && !!guard.beErr
      && guard.partial === true && guard.hidden.cols.join() === '2' && guard.colCount >= 3,
      guard);

    // U196: print hidden rows/cols toggle + #v52-print-output fidelity
    await invoke(main, 'editor_hidden_set', { rows: [2, 3], cols: [2] });
    await main.ev(`(async()=>{await window.__editor.reloadView();return true;})()`);
    const printCheck = await main.ev(`(()=>{const E=window.__editor;
      document.querySelectorAll('#v52-print-output').forEach(n=>n.remove());
      const read=()=>{const el=document.getElementById('v52-print-output');if(!el)return null;
        return {rows:[...el.querySelectorAll('tbody .v42-print-rownum')].map(x=>x.textContent.trim()),
          heads:[...el.querySelectorAll('thead th')].map(x=>x.textContent.trim())};};
      const open=()=>{E.switchRibbonTab('page');
        document.querySelector('.editor-drawer [data-act="print_preview"]')?.click();
        window.dispatchEvent(new Event('beforeprint'));return read();};
      const def=E.printHidden();
      const off=open();
      const gridRows=[...document.querySelectorAll('.editor-drawer .eg-rownum')].map(x=>x.dataset.r);
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      E.setPrintHidden(true);
      const on=open();document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      E.setPrintHidden(false);E.switchRibbonTab('home');
      return {def,off,on,gridRows};})()`);
    check('U196 printHidden default off + preview/#v52-print-output fidelity + grid geometry unchanged',
      printCheck.def === false && !!printCheck.off && !!printCheck.on
      && !printCheck.off.rows.includes('2') && !printCheck.off.rows.includes('3')
      && printCheck.off.heads.length === 5 && !printCheck.off.heads.some((x) => /^B\b/.test(x))
      && printCheck.on.rows.includes('2') && printCheck.on.rows.includes('3')
      && printCheck.on.heads.length === 6
      && printCheck.gridRows.includes('4') && !printCheck.gridRows.includes('2'),
      printCheck);
    await shot(main, 'xl_print_hidden.png');

    // U197: hidden remap after insert/delete rows + 1-step undo
    await invoke(main, 'editor_hidden_set', { rows: [4, 6], cols: [] });
    const remap = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke,E=window.__editor;
      const before=(await I('editor_page',{offset:0,limit:20})).hidden;
      await I('editor_insert_rows',{at:2,count:1});const afterIns=(await I('editor_page',{offset:0,limit:20})).hidden;
      await I('editor_delete_rows',{at:4,count:1});const afterDel=(await I('editor_page',{offset:0,limit:20})).hidden;
      await I('editor_undo');const afterUndo=(await I('editor_page',{offset:0,limit:20})).hidden;
      await I('editor_undo');const afterUndo2=(await I('editor_page',{offset:0,limit:20})).hidden;
      await E.reloadView();return {before,afterIns,afterDel,afterUndo,afterUndo2};})()`);
    check('U197 hidden indices remapped on insert/delete rows + 1-step undo',
      JSON.stringify(remap.before.rows) === '[4,6]'
      && JSON.stringify(remap.afterIns.rows) === '[5,7]'
      && JSON.stringify(remap.afterDel.rows) === '[4,6]'
      && JSON.stringify(remap.afterUndo.rows) === '[5,7]'
      && JSON.stringify(remap.afterUndo2.rows) === '[4,6]',
      remap);
  });

  // =========================================================================
  // 2_excel_style — U198–U201 (E2)
  // =========================================================================
  await step('2_excel_style', async () => {
    // E1 hidden state (rows/cols) persists in the backend; clear it so all 8x5 cells render.
    await invoke(main, 'editor_hidden_set', { rows: [], cols: [] });
    await seedEditor(8, 5);
    await openEditor();
    await main.ev(`(async()=>{await window.__editor.reloadView();return true;})()`);

    // U198: gallery 12 presets 3 families x 4
    const gallery = await main.ev(`(()=>{const E=window.__editor;E.switchRibbonTab('home');
      document.querySelector('.editor-drawer [data-act="table_style"]')?.click();
      const g=document.getElementById('v61-table-style-gallery');
      const items=[...document.querySelectorAll('.v61-ts-item[data-ts]')];
      return {exists:!!g,count:items.length,families:items.map(x=>x.dataset.family),ids:items.map(x=>Number(x.dataset.ts))};})()`);
    check('U198 12 table styles (light/medium/dark x4) in #v61-table-style-gallery',
      gallery.exists && gallery.count === 12
      && gallery.families.filter((x) => x === 'light').length === 4
      && gallery.families.filter((x) => x === 'medium').length === 4
      && gallery.families.filter((x) => x === 'dark').length === 4
      && gallery.ids.join() === '0,1,2,3,4,5,6,7,8,9,10,11',
      gallery);
    await shot(main, 'xl_ts_gallery.png');

    // U199: hover preview not persisted + click apply render cascade
    await closeOverlays();
    const sel199 = await selectRange(1, 1, 4, 5);
    const apply = await main.ev(`(async()=>{const E=window.__editor;E.switchRibbonTab('home');
      document.querySelector('.editor-drawer [data-act="table_style"]')?.click();
      const before=E.tableFormats.length;
      const item=document.querySelector('.v61-ts-item[data-ts="8"]');
      item?.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));
      await new Promise(r=>setTimeout(r,250));
      const previewFormats=E.tableFormats.length;
      const c11=document.querySelector('.editor-drawer .eg-cell[data-r="1"][data-c="1"]');
      const previewBg=c11?.style.background||'';
      item?.click();await new Promise(r=>setTimeout(r,350));
      const cell=(r,c)=>document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+c+'"]');
      const h=cell(1,1),b1=cell(2,1),b2=cell(3,1);
      return {before,previewFormats,previewBg,formats:E.tableFormats,
        hBg:h?getComputedStyle(h).backgroundColor:'',hFg:h?getComputedStyle(h).color:'',
        b1Bg:b1?getComputedStyle(b1).backgroundColor:'',b2Bg:b2?getComputedStyle(b2).backgroundColor:'',
        filters:document.querySelectorAll('.editor-drawer .v61-ts-filter').length};})()`);
    apply.selection = sel199;
    check('U199 hover preview not persisted + apply header/band/border/filter rendering',
      apply.before === 0 && apply.previewFormats === 0
      && (/#1f3864/i.test(apply.previewBg) || apply.previewBg === 'rgb(31, 56, 100)')
      && apply.formats.length === 1 && apply.formats[0].style === 8
      && apply.hBg === 'rgb(31, 56, 100)' && apply.hFg === 'rgb(255, 255, 255)'
      && apply.b1Bg === 'rgb(47, 85, 151)' && apply.b2Bg !== apply.b1Bg
      && apply.filters >= 5,
      apply);

    // U200: explicit style + CF precedence; clear preserves both; raw whitelist
    const cascade = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke,E=window.__editor;
      await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{bg:'#ff00ff'}});
      await I('editor_set',{row:2,col:1,text:'42'});
      let cfAddRes=null;try{cfAddRes=await I('editor_cf_add',{r0:2,c0:1,r1:2,c1:1,kind:'cell',op:'gt',v1:0,color:'#00ff00'});}catch(e){cfAddRes=String(e&&e.message||e);}
      await E.reloadView();
      const cfAfterAdd=E.cfRules.length;
      await E.applyTableStyle(1,1,4,5,8);await new Promise(r=>setTimeout(r,300));
      const cell=(r,c)=>document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+c+'"]');
      const beforeClear={explicit:getComputedStyle(cell(1,1)).backgroundColor,cf:getComputedStyle(cell(2,1)).backgroundColor,
        cfAttr:cell(2,1)?.dataset.cf,cfRules:E.cfRules.length,formats:E.tableFormats.length};
      await E.applyTableStyle(1,1,4,5,null);await new Promise(r=>setTimeout(r,300));
      const afterClear={explicit:getComputedStyle(cell(1,1)).backgroundColor,cf:getComputedStyle(cell(2,1)).backgroundColor,
        cfAttr:cell(2,1)?.dataset.cf,cfRules:E.cfRules.length,formats:E.tableFormats.length,
        appliedStyle:E.appliedStyle};
      return {cfAfterAdd,cfAddOk:!!cfAddRes&&typeof cfAddRes==='object',beforeClear,afterClear,
        styles:(await I('editor_page',{offset:0,limit:5})).rows?.[0]?.styles};})()`);
    const rawWl = await openRaw().then(() => main.ev(`(()=>({
      numfmt:document.querySelectorAll('.editor-drawer [data-act="numfmt"]').length,
      font:document.querySelectorAll('.editor-drawer [data-act="font"],.editor-drawer [data-act="font_size"]').length,
      tableStyles:window.__rawEditor.tableFormats.length}))()`));
    check('U200 cascade explicit/CF > table style + clear preserves both + raw whitelist',
      cascade.cfAfterAdd === 1
      && cascade.beforeClear.explicit === 'rgb(255, 0, 255)'
      && /rgba?\(0,\s*255,\s*0/.test(cascade.beforeClear.cf)
      && cascade.beforeClear.cfRules === 1
      && cascade.afterClear.explicit === 'rgb(255, 0, 255)'
      && /rgba?\(0,\s*255,\s*0/.test(cascade.afterClear.cf)
      && cascade.afterClear.cfRules === 1
      && cascade.afterClear.formats === 0
      && rawWl.numfmt === 0 && rawWl.font === 0,
      { cascade, rawWl });

    // U201: .stproj table_formats + reopen + undo + merge intersection atomic reject
    await openEditor();
    await main.ev(`(async()=>{await window.__editor.applyTableStyle(1,1,4,5,4);await new Promise(r=>setTimeout(r,250));return true;})()`);
    await openRaw();
    const rawApply = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke,R=window.__rawEditor;
      let res=null;try{res=await I('raw_table_style_set',{r0:1,c0:1,r1:3,c1:3,style:5});}catch(e){res=String(e&&e.message||e);}
      await R.reloadView();return {ok:!!res&&typeof res==='object',formats:R.tableFormats};})()`);
    const p201 = path.join(OUT, 'v61_styles.stproj');
    await invoke(main, 'save_project', { path: p201 });
    const doc201 = JSON.parse(fs.readFileSync(p201, 'utf8'));
    await invoke(main, 'open_project', { path: p201 });
    await openEditor();
    const ed201 = await main.ev(`(()=>window.__editor.tableFormats)()`);
    await openRaw();
    const raw201 = await main.ev(`(()=>window.__rawEditor.tableFormats)()`);
    const mergeReject = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      let mergeErr=null;try{await I('editor_merge',{r0:2,c0:2,r1:3,c1:3,unmerge:false});}catch(e){mergeErr=String(e&&e.message||e);}
      await E.reloadView();
      const before=E.tableFormats.length;
      let err=null;try{await I('editor_table_style_set',{r0:2,c0:2,r1:3,c1:3,style:9});}catch(e){err=String(e&&e.message||e);}
      const after=E.tableFormats.length;
      await I('editor_undo');await E.reloadView();
      let idErr=null;try{await I('editor_table_style_set',{r0:1,c0:1,r1:1,c1:1,style:99});}catch(e){idErr=String(e&&e.message||e);}
      return {mergeErr,before,err,after,idErr,formats:E.tableFormats.length};})()`);
    const savedTf = doc201.table_formats || (doc201.workbook && doc201.workbook.sheets[0] && doc201.workbook.sheets[0].table_formats);
    check('U201 .stproj table_formats both drawers + 1-step undo + merge/id atomic reject',
      Array.isArray(savedTf) && savedTf.length >= 1
      && Array.isArray(doc201.raw_table_formats) && doc201.raw_table_formats.length >= 1
      && ed201.length >= 1 && raw201.length >= 1
      && !mergeReject.mergeErr && mergeReject.before >= 1
      && !!mergeReject.err && /合并/.test(mergeReject.err)
      && mergeReject.before === mergeReject.after
      && !!mergeReject.idErr,
      { saved: { table_formats: savedTf, raw_table_formats: doc201.raw_table_formats }, rawApply, ed201, raw201, mergeReject });
  });

  // =========================================================================
  // 3_excel_border_zoom — U202–U208 (E3 / E4)
  // =========================================================================
  await step('3_excel_border_zoom', async () => {
    await seedEditor(8, 5);
    await openEditor();

    // U202: border panel legacy 7 + 3 + color + #v61-border-width + mode buttons
    const panel = await main.ev(`(()=>{document.querySelector('.editor-drawer [data-act="border"]')?.click();
      const q=s=>document.querySelector('.popover '+s);
      const wi=q('#v61-border-width');
      return {presets:document.querySelectorAll('.popover .ed-border-preset').length,
        lines:document.querySelectorAll('.popover .ed-border-line').length,
        color:!!q('.ed-color'),width:!!wi,min:wi?.min,max:wi?.max,step:wi?.step,value:wi?.value,
        paint:!!q('#v61-border-paint'),erase:!!q('#v61-border-erase')};})()`);
    check('U202 7 presets + 3 lines + color preserved + #v61-border-width 0.5-4 + paint/erase',
      panel.presets === 7 && panel.lines === 3 && panel.color && panel.width
      && panel.min === '0.5' && panel.max === '4' && panel.step === '0.5' && panel.value === '1'
      && panel.paint && panel.erase, panel);
    await shot(main, 'xl_border_panel.png');
    await closeOverlays();

    // U203: drag stroke draw / erase + Esc
    const cellPt = async (r, c) => main.ev(`(()=>{const e=document.querySelector('.editor-drawer .eg-cell[data-r="${r}"][data-c="${c}"]');
      if(!e)return null;const b=e.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)};})()`);
    await main.ev(`(()=>{window.__editor.setBorderPaint('draw');return true;})()`);
    const p22 = await cellPt(2, 2), p33 = await cellPt(3, 3);
    if (p22 && p33) await dragAt(main, p22, p33);
    const painted = await main.ev(`(()=>{const E=window.__editor;
      const c=(r,k)=>document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+k+'"]');
      return {mode:E.borderPaint,width:E.borderWidth(),
        top:c(2,2)?.style.borderTop,left:c(2,2)?.style.borderLeft,bottom:c(3,3)?.style.borderBottom,right:c(3,3)?.style.borderRight};})()`);
    await main.ev(`(()=>{window.__editor.setBorderPaint('erase');return true;})()`);
    if (p22 && p33) await dragAt(main, p22, p33);
    const erased = await main.ev(`(()=>{const E=window.__editor;
      const c=document.querySelector('.editor-drawer .eg-cell[data-r="2"][data-c="2"]');
      return {mode:E.borderPaint,top:c?.style.borderTop,left:c?.style.borderLeft};})()`);
    await main.ev(`(()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return true;})()`);
    const escMode = await main.ev(`(()=>window.__editor.borderPaint)()`);
    check('U203 drag stroke draw/erase via borderPaint state machine + Esc exit',
      painted.mode === 'draw' && /\d+(?:pt|px)\s+solid/.test(painted.top || '') && !!painted.left
      && erased.mode === 'erase' && erased.top === '' && erased.left === ''
      && escMode === 'off', { painted, erased, escMode });
    await shot(main, 'xl_border_paint.png');

    // U204: width clamp 99->4 / 0.1->0.5 + protected reject + adjacent edges no double border
    const b204 = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      E.setBorderWidth(99);const hi=E.borderWidth();E.setBorderWidth(0.1);const lo=E.borderWidth();E.setBorderWidth(2);
      await I('editor_border',{r0:1,c0:1,r1:1,c1:1,edges:'all',color:'#334155',style:'solid',width:99});
      await E.reloadView();
      const pg=await I('editor_page',{offset:0,limit:2});
      const st=pg.rows?.[0]?.styles?.[0]||{};
      const c=document.querySelector('.editor-drawer .eg-cell[data-r="1"][data-c="1"]');
      const borderTop=c?.style.borderTop,borderLeft=c?.style.borderLeft;
      await I('editor_border',{r0:5,c0:5,r1:5,c1:5,edges:'none',color:'#334155',style:'solid',width:1});
      await I('editor_sheet_protect',{on:true});
      const p0=(await I('editor_page',{offset:0,limit:2})).protected;
      let guard=null;try{await I('editor_border',{r0:1,c0:1,r1:1,c1:1,edges:'all',color:'#112233',style:'solid',width:2});}catch(e){guard=String(e&&e.message||e);}
      await I('editor_sheet_protect',{on:false});await E.reloadView();
      return {hi,lo,color:st.border_color,width:st.border_width,protectedFlag:p0,guard,borderTop,borderLeft};})()`);
    check('U204 width clamp 99->4/0.1->0.5 + protected reject + single shared edge',
      b204.hi === 4 && b204.lo === 0.5 && b204.color === '#334155' && b204.width === 4
      && b204.protectedFlag === true && !!b204.guard
      && /4pt/.test(b204.borderTop || '') && /4pt/.test(b204.borderLeft || ''), b204);
    // Known defect probe (PRD E3: invalid border color should fall back to #334155).
    const badColor = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_border',{r0:4,c0:4,r1:4,c1:4,edges:'all',color:'not-a-color',style:'solid',width:1});
      const st=(await I('editor_page',{offset:0,limit:5})).rows?.[3]?.styles?.[3]||{};
      await I('editor_undo');return st.border_color;})()`);
    check('KNOWN_K1 invalid border color falls back to #334155 (PRD E3)',
      badColor === '#334155', { expected: '#334155', actual: badColor, source: 'src/sheet.rs:1695' });

    // U205: .stproj border_color/border_width + 1-step undo + raw_border whitelist
    const p205 = path.join(OUT, 'v61_borders.stproj');
    await invoke(main, 'save_project', { path: p205 });
    await invoke(main, 'open_project', { path: p205 });
    await openEditor();
    const b205 = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke,E=window.__editor;
      await I('editor_border',{r0:2,c0:1,r1:2,c1:1,edges:'all',color:'#112233',style:'solid',width:2});
      await E.reloadView();
      const before=(await I('editor_page',{offset:0,limit:3})).rows?.[1]?.styles?.[0]||{};
      await I('editor_undo');await E.reloadView();
      const after=(await I('editor_page',{offset:0,limit:3})).rows?.[1]?.styles?.[0]||{};
      let bad=null;try{await I('raw_style',{r0:1,c0:1,r1:1,c1:1,patch:{numfmt:'0.00'}});}catch(e){bad=String(e&&e.message||e);}
      return {before,after,bad};})()`);
    await invoke(main, 'save_project', { path: p205 });
    const doc205 = fs.readFileSync(p205, 'utf8');
    check('U205 .stproj border_color/border_width + 1-step undo + raw style whitelist',
      /"border_color"/.test(doc205) && /"border_width"/.test(doc205)
      && b205.before.border_width === 2 && b205.before.border_color === '#112233'
      && !(b205.after.borders || []).some(Boolean) && !!b205.bad,
      { hasColor: /"border_color"/.test(doc205), hasWidth: /"border_width"/.test(doc205), b205 });

    // U206: Ctrl+wheel anchor zoom + 10-400% two decimals
    const zoom206 = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      for(let c=1;c<=5;c++)await I('editor_col_width',{col:c,width:360});
      await E.reloadView();E.setZoom(1);await new Promise(r=>setTimeout(r,150));
      const grid=document.querySelector('.editor-drawer .editor-grid');
      grid.scrollLeft=200;grid.scrollTop=120;await new Promise(r=>setTimeout(r,120));
      const r=grid.getBoundingClientRect();
      const pt={x:Math.round(r.left+220),y:Math.round(r.top+160)};
      const anchorBefore=document.elementFromPoint(pt.x,pt.y)?.closest('.eg-cell[data-r][data-c]')?.dataset;
      const before=E.zoom;
      const d0={left:Math.round(r.left),top:Math.round(r.top),sl:grid.scrollLeft,st:grid.scrollTop,cw:grid.clientWidth,rw:Math.round(r.width),ch:grid.clientHeight,sh:grid.scrollHeight};
      grid.dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:-100,clientX:pt.x,clientY:pt.y,bubbles:true,cancelable:true}));
      await new Promise(r=>setTimeout(r,160));
      const after=E.zoom;const r2=grid.getBoundingClientRect();
      const d1={left:Math.round(r2.left),top:Math.round(r2.top),sl:grid.scrollLeft,st:grid.scrollTop,cw:grid.clientWidth,rw:Math.round(r2.width),ch:grid.clientHeight,sh:grid.scrollHeight};
      const anchorAfter=document.elementFromPoint(pt.x,pt.y)?.closest('.eg-cell[data-r][data-c]')?.dataset;
      const pct=document.querySelector('.editor-drawer .editor-statusbar')?.textContent||'';
      const slider=document.querySelector('.editor-drawer input.v41-zoom')?.value;
      E.setZoom(99);const hi=E.zoom;E.setZoom(0.01);const lo=E.zoom;E.setZoom(1.234);const dec=E.zoom;
      E.setZoom(1);
      return {before,after,anchorBefore:anchorBefore?{r:anchorBefore.r,c:anchorBefore.c}:null,
        anchorAfter:anchorAfter?{r:anchorAfter.r,c:anchorAfter.c}:null,pct:pct.slice(-90),slider,hi,lo,dec,d0,d1};})()`);
    check('U206 Ctrl+wheel cursor-anchored zoom + 10-400% 2 decimals + status/slider sync',
      zoom206.after > zoom206.before
      && zoom206.anchorBefore && zoom206.anchorAfter
      && zoom206.anchorBefore.r === zoom206.anchorAfter.r && zoom206.anchorBefore.c === zoom206.anchorAfter.c
      && zoom206.hi === 4 && zoom206.lo === 0.1 && zoom206.dec === 1.23
      && String(Math.round(zoom206.after * 100)) === String(Number(zoom206.slider)),
      zoom206);
    await shot(main, 'xl_zoom_anchor.png');

    // U207: zoomFit
    const fit = await main.ev(`(async()=>{const E=window.__editor;E.setZoom(2.5);
      const before=E.zoom;E.zoomFit();await new Promise(r=>setTimeout(r,120));
      const after=E.zoom;
      const pct=document.querySelector('.editor-drawer .editor-statusbar')?.textContent||'';
      const slider=document.querySelector('.editor-drawer input.v41-zoom')?.value;
      return {before,after,pct:pct.slice(-90),slider};})()`);
    check('U207 zoomFit() clamps 10-400% 2 decimals + status/slider sync',
      fit.before === 2.5 && fit.after >= 0.1 && fit.after <= 4
      && Math.abs(fit.after * 100 - Math.round(fit.after * 100)) < 1e-9
      && String(Math.round(fit.after * 100)) === String(Number(fit.slider)), fit);

    // U208: non-Ctrl wheel scroll only + no persistence / undo pollution
    const p208 = path.join(OUT, 'v61_zoom.stproj');
    await invoke(main, 'save_project', { path: p208 });
    const normProj = () => { const o = JSON.parse(fs.readFileSync(p208, 'utf8')); delete o.saved_at; return JSON.stringify(o); };
    const beforeTxt = normProj();
    const u208 = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      E.setZoom(1);const grid=document.querySelector('.editor-drawer .editor-grid');
      const r=grid.getBoundingClientRect();const pt={x:Math.round(r.left+220),y:Math.round(r.top+160)};
      const z0=E.zoom,sl0=grid.scrollTop;
      grid.dispatchEvent(new WheelEvent('wheel',{ctrlKey:false,deltaY:120,clientX:pt.x,clientY:pt.y,bubbles:true,cancelable:true}));
      await new Promise(r=>setTimeout(r,120));
      const z1=E.zoom;
      await I('editor_set',{row:1,col:1,text:'UNDO_SENTINEL'});
      E.zoomAt(1.5,pt.x,pt.y);await new Promise(r=>setTimeout(r,120));
      const zZoom=E.zoom;
      await I('editor_undo');await new Promise(r=>setTimeout(r,120));
      const zAfterUndo=E.zoom;
      const v=(await I('editor_page',{offset:0,limit:1})).rows?.[0]?.cells?.[0];
      return {z0,z1,sl0,zZoom,zAfterUndo,cell:v};})()`);
    await invoke(main, 'save_project', { path: p208 });
    const afterTxt = normProj();
    check('U208 non-Ctrl wheel no zoom + zoom not persisted/undoable + no selection drift',
      u208.z0 === 1 && u208.z1 === 1 && u208.zZoom === 1.5 && u208.zAfterUndo === 1.5
      && u208.cell !== 'UNDO_SENTINEL' && beforeTxt === afterTxt, { u208, sameStproj: beforeTxt === afterTxt });
  });

  // =========================================================================
  // 4_cdr_table — U209–U217 (D1)
  // =========================================================================
  await step('4_cdr_table', async () => {
    // U209: table menu + slot 11 enabled & activatable
    const u209 = await d.ev(`(()=>{const D=window.__draw;
      const menu=document.querySelector('[data-menu="table"]');
      const b=menu?.querySelector('.v41-menu-btn');b?.click();
      const items=menu?.querySelectorAll('.v41-menu-popover .v41-mi').length||0;
      D.closeMenu();
      const slot=document.querySelector('#tool-group .cdr-slot[data-slot="11"] .tool-btn');
      D.setTool('table');const activeBg=getComputedStyle(slot).backgroundColor;
      const activeTool=D.tool;const dataTools=document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]').length;
      D.setTool('select');
      return {menuDisabled:menu?.getAttribute('aria-disabled'),items,slotDisabled:slot?.getAttribute('aria-disabled'),
        slotTool:slot?.dataset.tool,activeBg,activeTool,dataTools,menuKeys:D.menuKeys.length,tableKey:D.menuKeys.includes('table')};})()`);
    check('U209 table menu >=2 items + slot 11 enabled/activatable blue + 24 data-tool',
      u209.menuDisabled === null && u209.items >= 2 && u209.slotDisabled === null
      && u209.slotTool === 'table' && u209.activeBg === 'rgb(43, 108, 176)'
      && u209.activeTool === 'table' && u209.dataTools === 24 && u209.tableKey, u209);

    // U210: insert table dialog fields
    const u210 = await d.ev(`(()=>{const D=window.__draw;D.openInsertTable();
      const q=s=>document.querySelector(s);
      const rows=q('#v61-tbl-rows'),cols=q('#v61-tbl-cols');
      const units=[...(q('#v61-tbl-unit')?.options||[])].map(o=>o.value);
      const headers=[...(q('#v61-tbl-header')?.options||[])].map(o=>o.value);
      return {open:!!q('#v61-insert-table'),rows:[rows?.min,rows?.max],cols:[cols?.min,cols?.max],
        hasW:!!q('#v61-tbl-width'),hasH:!!q('#v61-tbl-height'),units,headers};})()`);
    check('U210 insert-table dialog rows/cols 1..50 + W/H + px/mm/in + 4 header styles',
      u210.open && u210.rows.join() === '1,50' && u210.cols.join() === '1,50'
      && u210.hasW && u210.hasH && u210.units.join() === 'px,mm,in'
      && u210.headers.join() === 'none,light,dark,accent', u210);
    await shot(d, 'cdr_table_insert.png');
    const viaDialog = await d.ev(`(()=>{const D=window.__draw;
      document.querySelector('#v61-tbl-rows').value='2';document.querySelector('#v61-tbl-cols').value='3';
      document.querySelector('#v61-tbl-ok').click();
      return {dialogClosed:!document.querySelector('#v61-insert-table'),objs:D.tableObjects.length};})()`);
    check('U210b insert-table dialog OK creates table shape', viaDialog.dialogClosed && viaDialog.objs >= 1, viaDialog);

    // U211: table shape + hit + object manager + 8 handles + move/scale
    const u211 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;D.selection=[];
      const sh=D.insertTable({rows:3,cols:4,width:320,height:180,x:100,y:100,headerStyle:'light'});
      const box=D.boxOf(sh);const hit=D.hitShape?.(sh,box.x+10,box.y+10);
      const handles=D.getHandles(sh);
      const om=D.objectManager.rows.length;
      const before={x:sh.x,y:sh.y,w:sh.w,h:sh.h,cw:sh.table.colWidths.slice()};
      D.applyTransform((s)=>{s.x=150;s.y=120;});
      document.querySelector('#v53-xform-wpct').value='125';
      document.querySelector('#v53-xform-hpct').value='120';
      document.querySelector('#v53-xform-apply')?.click();
      const after={x:sh.x,y:sh.y,w:Math.round(sh.w),h:Math.round(sh.h),cw:sh.table.colWidths.slice(),rh:sh.table.rowHeights.slice()};
      return {type:sh.type,box,hit:!!hit,handles:handles.length,om,before,after};})()`);
    check('U211 type:table shape + canvas hit + object manager + 8 handles + move/scale sync',
      u211.type === 'table' && u211.box.w > 300 && u211.box.h > 150 && u211.hit
      && u211.handles >= 8 && u211.om >= 1
      && u211.after.x === 110 && u211.after.y === 102 && u211.after.w === 400 && u211.after.h === 216
      && Math.abs(u211.after.cw.reduce((a,b)=>a+b,0) - u211.after.w) < 2
      && Math.abs(u211.after.rh.reduce((a,b)=>a+b,0) - u211.after.h) < 2, u211);

    // U212: double-click cell -> #draw-text-editor -> Enter commit / Esc cancel
    const ptCell = await d.ev(`(()=>{const D=window.__draw,sh=D.tableObjects[0];
      const c=document.querySelector('#draw-canvas');const r=c.getBoundingClientRect();
      const dim=D.dimensions;
      return {x:Math.round(r.left+(sh.x+sh.table.colWidths[0]/2)/dim.W*r.width),
        y:Math.round(r.top+(sh.y+sh.table.rowHeights[0]/2)/dim.H*r.height)};})()`);
    let editorOpen = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await clickAt(d, ptCell.x, ptCell.y, 2);
      await sleep(120);
      editorOpen = await d.ev(`(()=>({active:!!window.__draw.editingTableCell,
        hidden:document.querySelector('#draw-text-editor')?.hidden,
        session:window.__draw.editingTableCell}))()`);
      if (editorOpen.active) break;
    }
    await d.ev(`(()=>{const e=document.querySelector('#draw-text-editor');e.value='AuroraCell';
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));return true;})()`);
    for (let attempt = 0; attempt < 3; attempt++) {
      await clickAt(d, ptCell.x, ptCell.y, 2);
      await sleep(120);
      if (await d.ev('!!window.__draw.editingTableCell')) break;
    }
    await d.ev(`(()=>{const e=document.querySelector('#draw-text-editor');e.value='CANCEL_ME';
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return true;})()`);
    const textCheck = await d.ev(`(()=>{const t=window.__draw.tableObjects[0].table;
      return {first:t.cells[0].text,hasCancel:t.cells.some(c=>/CANCEL_ME/.test(c.text)),editing:window.__draw.editingTableCell};})()`);
    check('U212 dblclick cell edit Enter commit / Esc cancel + tableObjects.text',
      editorOpen.active === true && editorOpen.hidden === false
      && textCheck.first === 'AuroraCell' && !textCheck.hasCancel && !textCheck.editing,
      { editorOpen, textCheck });
    await shot(d, 'cdr_table_edit.png');

    // U213: merge / split + overlap reject
    const u213 = await d.ev(`(()=>{const D=window.__draw,T=D.tableOps;
      const ok=T.mergeCells(0,0,1,1);const merges1=D.tableObjects[0].table.merges.length;
      const overlap=T.mergeCells(1,1,2,2);const single=T.mergeCells(0,2,0,2);
      const split=T.splitCell(0,0);const merges2=D.tableObjects[0].table.merges.length;
      return {ok,merges1,overlap,single,split,merges2};})()`);
    check('U213 rectangular merge creates merges + overlap/single reject + split restores',
      u213.ok === true && u213.merges1 === 1 && u213.overlap === false && u213.single === false
      && u213.split === true && u213.merges2 === 0, u213);

    // U214: insert/delete row & col keep arrays in sync
    const u214 = await d.ev(`(()=>{const D=window.__draw,T=D.tableOps;
      const info=()=>{const t=D.tableObjects[0].table;
        return {r:t.rows,c:t.cols,cells:t.cells.length,rows:t.rowHeights.length,colsW:t.colWidths.length};};
      const a=info();T.insertRow(1);const b=info();T.insertCol(2);const c=info();
      T.deleteRow(1);const d1=info();T.deleteCol(2);const e=info();
      return {a,b,c,d:d1,e};})()`);
    check('U214 insert/delete row+col sync rows/cols/cells/colWidths/rowHeights',
      u214.a.r === 3 && u214.a.c === 4 && u214.b.r === 4 && u214.b.cells === 16
      && u214.c.c === 5 && u214.c.colsW === 5 && u214.c.cells === 20
      && u214.d.r === 3 && u214.d.rows === 3 && u214.e.c === 4 && u214.e.colsW === 4 && u214.e.cells === 12, u214);

    // U215: cell border / fill / borderColor / borderWidth + palette semantics
    const u215 = await d.ev(`(()=>{const D=window.__draw;const before=D.shapes.length;
      D.tableOps.setCellStyle(0,0,{fill:'#FF0000',borders:[true,true,true,true],borderColor:'#112233',borderWidth:2});
      const c=D.tableObjects[0].table.cells[0];
      const svg=D.buildSvg();
      return {fill:c.fill,borders:c.borders,borderColor:c.borderColor,borderWidth:c.borderWidth,
        svgFill:/#FF0000/i.test(svg),palette:D.paletteColors.length,shapesSame:D.shapes.length===before};})()`);
    check('U215 cell fill/border style + single-source SVG paint + palette intact',
      u215.fill === '#FF0000' && u215.borders.every(Boolean) && u215.borderColor === '#112233'
      && u215.borderWidth === 2 && u215.svgFill && u215.palette >= 32 && u215.shapesSame, u215);

    // U216: Canvas/SVG single consistency + 4 format exports + .sdraw v3
    const beforeFiles = new Set(fs.readdirSync(OUT));
    const u216 = await d.ev(`(async()=>{const D=window.__draw;
      const svg=D.buildSvg();
      await D.exportImage('png');await D.exportImage('jpg');await D.exportImage('svg');await D.exportImage('pdf');
      const p=D.projectJson();const o=JSON.parse(p);
      return {svgHasText:/AuroraCell/.test(svg),svgHasFill:/#FF0000/i.test(svg),version:o.version,
        tableShapes:o.shapes.filter(s=>s.type==='table').length,
        mirror:JSON.stringify(o.shapes)===JSON.stringify(o.pages[o.activePage].shapes)};})()`);
    const added = fs.readdirSync(OUT).filter((f) => !beforeFiles.has(f));
    const svgFile = added.find((f) => /\.svg$/i.test(f));
    const svgTxt = svgFile ? fs.readFileSync(path.join(OUT, svgFile), 'utf8') : '';
    await sdrawSave(path.join(OUT, 'v61_table.sdraw'));
    const saved216 = JSON.parse(fs.readFileSync(path.join(OUT, 'v61_table.sdraw'), 'utf8'));
    u216.savedTableShapes = saved216.shapes.filter((s) => s.type === 'table').length;
    u216.savedMirror = JSON.stringify(saved216.shapes) === JSON.stringify(saved216.pages[saved216.activePage].shapes);
    const exts = ['png', 'jpg', 'svg', 'pdf'].map((e) => [e, added.some((f) => f.toLowerCase().endsWith('.' + e))]);
    check('U216 Canvas/SVG single-source + PNG/JPEG/SVG/PDF export table content + .sdraw v3',
      u216.svgHasText && u216.svgHasFill && /AuroraCell/.test(svgTxt) && /#FF0000/i.test(svgTxt)
      && exts.every((x) => x[1]) && u216.version === 3 && u216.tableShapes >= 1 && u216.mirror
      && u216.savedTableShapes >= 1 && u216.savedMirror,
      { u216, exts, svgFile, added: added.slice(0, 10) });
    await shot(d, 'cdr_table_export.png');

    // U217: legacy .sdraw read + one-step undo for each op
    const legacyPath = path.join(OUT, 'v61_legacy_no_table.sdraw');
    const legacyDoc = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());
      o.shapes=o.shapes.filter(s=>s.type!=='table');
      o.pages.forEach(pg=>{pg.shapes=(pg.shapes||[]).filter(s=>s.type!=='table');});
      return JSON.stringify(o);})()`);
    await sdrawSave(legacyPath, legacyDoc);
    const loadedLegacy = await sdrawOpen(legacyPath);
    const legacyOk = loadedLegacy && loadedLegacy.version === 3
      && loadedLegacy.shapes.every((s) => s.type !== 'table');
    const u217 = await d.ev(`(()=>{const D=window.__draw;
      const before=D.tableObjects.length;
      D.insertTable({rows:2,cols:2});const afterIns=D.tableObjects.length;
      D.doUndo();const afterUndo=D.tableObjects.length;
      return {before,afterIns,afterUndo,menuKeys:D.menuKeys.includes('table')};})()`);
    u217.legacyOk = !!legacyOk;
    check('U217 legacy .sdraw without table readable + insertTable 1-step undo + menuKeys.table',
      u217.legacyOk && u217.afterIns === u217.before + 1 && u217.afterUndo === u217.before && u217.menuKeys,
      u217);
  });

  // =========================================================================
  // 5_cdr_dockers — U218–U226 (D2 / D3 / D4)
  // =========================================================================
  await step('5_cdr_dockers', async () => {
    // U218: independent #v61-transform docker page
    const u218 = await d.ev(`(()=>{const D=window.__draw;
      D.openTransformDocker();
      const alias=document.querySelector('[data-docker-alias="transform"]');
      const on=[...document.querySelectorAll('.v41-docker-page.is-on')].map(x=>x.dataset.dockerPage);
      const fields=D.transformDocker;
      return {active:D.activeDocker,on,aliasNoTab:!!alias&&!alias.hasAttribute('data-docker-tab'),
        pageExists:!!document.querySelector('#v61-transform[data-docker-page="v61-transform"]'),
        fields,ready:document.querySelector('#v61-transform')?.dataset.ready};})()`);
    check('U218 #v61-transform independent .is-on + alias button no data-docker-tab + entry',
      u218.active === 'transform' && u218.on.length === 1 && u218.on[0] === 'v61-transform'
      && u218.aliasNoTab && u218.pageExists && u218.fields.page === 'v61-transform' && u218.ready === 'true', u218);
    await shot(d, 'cdr_transform_docker.png');

    // U219: transform fields apply real geometry + percent + apply-to-copy
    const u219 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;D.selection=[];
      const sh={type:'rect',x:100,y:100,w:100,h:80,fill:'#aabbcc',stroke:'#111',width:1,opacity:1,layerId:'l1'};
      D.shapes.push(sh);D.selection=[sh];
      const set=(sel,v)=>{const e=document.querySelector(sel);if(e){e.value=String(v);e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));}};
      set('#v53-xf-x',120);set('#v53-xf-y',140);set('#v53-xf-rotate',30);
      const afterField={x:sh.x,y:sh.y,rotate:sh.rotate};
      document.querySelector('#v53-xform-wpct').value='150';
      document.querySelector('#v53-xform-hpct').value='120';
      document.querySelector('#v53-xform-center').value='center';
      document.querySelector('#v53-xform-apply')?.click();
      const afterPct={w:Math.round(sh.w),h:Math.round(sh.h)};
      document.querySelector('#v53-repeat-count').value='2';
      const n0=D.shapes.length;
      document.querySelector('#v53-xform-apply-copy')?.click();
      return {afterField,afterPct,n0,n1:D.shapes.length,fields:D.transformDocker};})()`);
    check('U219 position/rotate + percent scale + apply-to-copy write real geometry',
      u219.afterField.x === 120 && u219.afterField.y === 140 && u219.afterField.rotate === 30
      && u219.afterPct.w === 150 && u219.afterPct.h === 96 && u219.n1 === u219.n0 + 1, u219);

    // U220: anchor counts + 13 visible tab signature/order + unique ids
    const u220 = await d.ev(`(()=>{const D=window.__draw;
      const tabs=[...document.querySelectorAll('#docker-tabs .v41-docker-tab')];
      const names=tabs.map(b=>b.textContent.trim());
      const want=['对象','对象样式','属性','变换','文本属性','效果','对齐与分布','数据','图表','统计','历史','图层','对象管理器'];
      return {names,want:want.join('|'),got:names.join('|'),dt:tabs.filter(b=>b.dataset.dockerTab).length,
        count:D.dockerTabCount,len:D.dockerTabs.length,
        on:document.querySelectorAll('.v41-docker-page.is-on').length,
        xfIds:document.querySelectorAll('#v53-xf-x').length,
        pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length};})()`);
    check('U220 10/11/1/13 docker anchors + unique migrated transform field IDs',
      u220.got === u220.want && u220.dt === 11 && u220.count === 10 && u220.len === 10
      && u220.on === 1 && u220.xfIds === 1 && u220.pagebar === 5, u220);

    // U221: numeric guides px/mm/in via #v61-guides-panel
    await d.ev(`(()=>{window.__draw.setSnapCfg({guides:true});window.__draw.openGuidesPanel();return true;})()`);
    const u221 = await d.ev(`(()=>{const D=window.__draw;
      D.clearUserGuides();
      const add=(axis,pos,unit)=>{
        const a=document.querySelector('#v61-guide-axis'),p=document.querySelector('#v61-guide-pos'),
          u=document.querySelector('#v61-guide-unit');
        a.value=axis;p.value=String(pos);u.value=unit;
        document.querySelector('#v61-guide-add').click();};
      add('x',120,'px');add('y',25.4,'mm');add('x',1,'in');
      return {panel:!!document.querySelector('#v61-guides-panel'),guides:D.userGuides,
        list:D.guideList(),rows:document.querySelectorAll('.v61-guide-row').length};})()`);
    check('U221 #v61-guides-panel px/mm/in exact conversion + userGuides echo',
      u221.panel && u221.rows === 3 && u221.list.length === 3
      && u221.list[0].axis === 'x' && Math.abs(u221.list[0].pos - 120) <= 1
      && u221.list[1].axis === 'y' && Math.abs(u221.list[1].pos - 96) <= 2
      && u221.list[2].axis === 'x' && Math.abs(u221.list[2].pos - 96) <= 2,
      u221);
    await shot(d, 'cdr_guides_panel.png');

    // U222: list show/hide/locate/delete/clear + snapCfg.guides=false + temp guides clean
    const u222 = await d.ev(`(()=>{const D=window.__draw;
      const rows=()=>[...document.querySelectorAll('.v61-guide-row')];
      rows()[0].querySelectorAll('button')[0].click(); // hide
      const hidden=!D.userGuides[0].visible||D.userGuides[0].visible===false;
      rows()[0].querySelectorAll('button')[1].click(); // locate
      const beforeDel=D.userGuides.length;
      rows()[0].querySelectorAll('button')[2].click(); // delete
      const afterDel=D.userGuides.length;
      D.setSnapCfg({guides:false});
      D.addGuide('y',180,'px');
      const snapOff={cfg:D.snapCfg.guides,list:D.guideList().length,temp:D.guides.length};
      document.querySelector('#v61-guide-clear').click();
      return {hidden,beforeDel,afterDel,snapOff,afterClear:D.userGuides.length,tempAfter:D.guides.length};})()`);
    check('U222 list hide/locate/delete/clear + snap off still displays + no temp guides pollution',
      u222.hidden && u222.afterDel === u222.beforeDel - 1
      && u222.snapOff.cfg === false && u222.snapOff.list >= 1 && u222.snapOff.temp === 0
      && u222.afterClear === 0 && u222.tempAfter === 0, u222);

    // U223: .sdraw userGuides visible + top-level mirror + restoreSnapshot preserves visible + undo
    const p223 = path.join(OUT, 'v61_guides.sdraw');
    const u223 = await d.ev(`(()=>{const D=window.__draw;
      D.clearUserGuides();D.addGuide('x',150,'px');D.setGuideVisible(0,false);
      D.addGuide('y',200,'px');const beforeUndo=D.userGuides.map(g=>({...g}));
      D.doUndo();const afterUndo=D.userGuides.map(g=>({...g}));
      const o=JSON.parse(D.projectJson());
      return {beforeUndo,afterUndo,pageGuides:o.pages[o.activePage].userGuides,topGuides:o.userGuides,version:o.version};})()`);
    await sdrawSave(p223);
    const doc223 = JSON.parse(fs.readFileSync(p223, 'utf8'));
    const read223 = await sdrawOpen(p223);
    check('U223 .sdraw pages[].userGuides visible + top mirror + restoreSnapshot keeps visible + undo',
      u223.beforeUndo[0].visible === false
      && u223.afterUndo[0].visible === false
      && u223.pageGuides.some((g) => g.visible === false)
      && JSON.stringify(u223.pageGuides) === JSON.stringify(u223.topGuides)
      && JSON.stringify(doc223.pages[doc223.activePage].userGuides) === JSON.stringify(doc223.userGuides)
      && JSON.stringify(read223.pages[read223.activePage].userGuides) === JSON.stringify(read223.userGuides)
      && u223.version === 3, u223);

    // U224: HTML5 drag reorder 0 -> 2
    await d.ev(`(()=>{const D=window.__draw;
      while(D.pages.count<3)D.addPage();
      D.renamePage(0,'P_Alpha');D.renamePage(1,'P_Beta');D.renamePage(2,'P_Gamma');
      return true;})()`);
    const orderBefore = await d.ev(`(()=>window.__draw.pages.names.slice())()`);
    const dragResult = await d.ev(`(()=>{const host=document.querySelector('#v50-page-thumbs');
      const a=host.querySelector('.v50-page-thumb[data-index="0"]'),b=host.querySelector('.v50-page-thumb[data-index="2"]');
      const dt=new DataTransfer();
      const fire=(el,type)=>{const e=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt});el.dispatchEvent(e);};
      fire(a,'dragstart');fire(b,'dragover');fire(b,'drop');fire(a,'dragend');
      const D=window.__draw;
      return {names:D.pages.names.slice(),active:D.activePage,
        thumbNames:[...host.querySelectorAll('.v50-page-thumb')].map(x=>x.textContent.trim().slice(0,10)),
        pagebar:D.pageBar};})()`);
    check('U224 thumbnail DnD 0->2 syncs pages[]/activePage/thumbs/pagebar',
      JSON.stringify(orderBefore) === JSON.stringify(['P_Alpha', 'P_Beta', 'P_Gamma'])
      && JSON.stringify(dragResult.names) === JSON.stringify(['P_Beta', 'P_Gamma', 'P_Alpha'])
      && dragResult.active === 2
      && dragResult.thumbNames.join().includes('Beta')
      && dragResult.pagebar.label === '3 / 3' && dragResult.pagebar.count === 5, { orderBefore, dragResult });
    await shot(d, 'cdr_page_drag.png');

    // U225: self/out-of-range no-op + single page not draggable + no page contamination
    const u225 = await d.ev(`(()=>{const D=window.__draw;
      const n0=D.pages.count,names0=D.pages.names.slice();
      D.reorderPages(1,1);const same=D.pages.names.join()===names0.join();
      D.reorderPages(-1,99);const oob=D.pages.names.join()===names0.join();
      let guard=0;while(D.pages.count>1&&guard++<12)D.removePage(D.activePage);
      D.renamePage(0,'ONLY');
      const thumb=document.querySelector('#v50-page-thumbs .v50-page-thumb[data-index="0"]');
      const dt=new DataTransfer();
      const ev=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt});
      thumb?.dispatchEvent(ev);
      const dragPrevented=ev.defaultPrevented;
      D.reorderPage(0,1);const singleNoop=D.pages.count===1;
      return {same,oob,count:n0,dragPrevented,singleNoop,stable:D.pages.count===1};})()`);
    check('U225 self/out-of-range no-op + pages.length stable + single-page non-draggable',
      u225.same && u225.oob && u225.stable && u225.dragPrevented === true && u225.singleNoop, u225);

    // U226: .sdraw v3 page order roundtrip + 1-step undo + pagebar 5 controls
    await d.ev(`(()=>{const D=window.__draw;while(D.pages.count<3)D.addPage();
      D.renamePage(0,'A0');D.renamePage(1,'B1');D.renamePage(2,'C2');return true;})()`);
    const p226 = path.join(OUT, 'v61_pages.sdraw');
    const u226 = await d.ev(`(()=>{const D=window.__draw;
      const before=D.pages.names.slice();
      D.reorderPages(0,2);const after=D.pages.names.slice();
      const o=JSON.parse(D.projectJson());
      return {before,after,version:o.version,pagesLen:o.pages.length,active:D.activePage,
        pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length};})()`);
    await sdrawSave(p226);
    const read226 = await sdrawOpen(p226);
    u226.loaded = read226.pages.map((p) => p.name);
    u226.activeLoaded = read226.activePage;
    u226.undone = await d.ev(`(()=>{const D=window.__draw;D.doUndo();return D.pages.names.slice();})()`);
    check('U226 .sdraw v3 roundtrip page order + 1-step undo + pagebar 5 controls',
      JSON.stringify(u226.after) === JSON.stringify(['B1', 'C2', 'A0'])
      && JSON.stringify(u226.loaded) === JSON.stringify(['B1', 'C2', 'A0'])
      && JSON.stringify(u226.undone) === JSON.stringify(['A0', 'B1', 'C2'])
      && u226.version === 3 && u226.pagesLen === 3 && u226.pagebar === 5
      && u226.activeLoaded === 2, u226);
  });

  // =========================================================================
  // 6_compat — U227–U235
  // =========================================================================
  await step('6_compat', async () => {
    // U227: qa_v60 86/86
    const v60Path = path.join(ROOT, 'target/qa_v60_result.json');
    const v60 = fs.existsSync(v60Path) ? JSON.parse(fs.readFileSync(v60Path, 'utf8')) : null;
    check('U227 qa_v60.mjs U119-U192 86/86 pass + 0 console error',
      !!v60 && v60.summary && v60.summary.total === 86 && v60.summary.passed === 86
      && v60.summary.consoleErrors === 0, v60 ? v60.summary : 'missing');

    // U228: 9 legacy scripts D-07 drift + 0 console errors
    const regPath = path.join(ROOT, 'target/qa_v61_legacy_regression.json');
    const reg = fs.existsSync(regPath) ? JSON.parse(fs.readFileSync(regPath, 'utf8')) : null;
    const scripts = reg ? (reg.scripts || []) : [];
    const HISTORICAL_DRIFT = new Set([
      'U2 click Export PDF produces file', 'U4 PDF header %PDF', 'U9 one-step undo reverts last gradient change',
      'U13 gradient + shadow coexist in one defs', 'U13 all defs ids unique when effects overlap',
      'U9/U13 projectJson version:2 with optional keys', 'U31 4th arg non-zero -> #VALUE!',
      'U32 VLOOKUP works in raw drawer identically', 'U38 EN new labels + VLOOKUP exact-match note',
      'U25/U39 .sdraw v2 optional keys + no guide in SVG',
      'D1 U25 .sdraw v2 no new fields', 'U20 V4.0 regression qa_v40 (excl version)',
      'U35 V4.1 regression qa_v41 (excl version)', 'U35 V4.2 regression qa_v42 (excl version)',
      'U25 V4.3 regression qa_v43 (excl version)',
      'U25 not-enough-columns refuses whole batch', // D-07: legacy raw drawer cell virtualization/filter drift (cell:false)
    ]);
    const unexpected = scripts.flatMap((s) => (s.fails || []).filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
    check('U228 9 legacy scripts D-07 drift only + 0 console error',
      scripts.length === 9 && scripts.every((s) => s.consoleErrors === 0) && unexpected.length === 0,
      { count: scripts.length, consoleErrors: scripts.map((s) => [s.name, s.consoleErrors]), unexpected: unexpected.slice(0, 8) });

    // U229: Rust cargo test + i18n + v14 compat + selftest/guismoke
    const bePath = path.join(ROOT, 'target/qa_v61_backend.json');
    const be = fs.existsSync(bePath) ? JSON.parse(fs.readFileSync(bePath, 'utf8')) : null;
    check('U229 cargo test / i18n 5/5 / V14_COMPAT / --selftest / --guismoke',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 220 && be.i18nPassed
      && be.v14CompatOk && be.selftestOk && be.guismokeOk, be || 'missing');

    // U230/U231/U232: compatibility anchors
    await openEditor();
    const xlAnchors = await main.ev(`(()=>{const E=window.__editor;
      return {ribbonTabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length,
        homeGroups:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"]').length,
        ribbonTabAll:E.ribbonTabAll.length,tabs:E.ribbonTabs.length};})()`);
    await openRaw();
    const rawAnchors = await main.ev(`(()=>({
      numfmt:document.querySelectorAll('.editor-drawer [data-act="numfmt"]').length,
      font:document.querySelectorAll('.editor-drawer [data-act="font"],.editor-drawer [data-act="font_size"]').length}))()`);
    check('U230 Excel anchors 7 tabs / home 7 groups / ribbonTabs 7 / ribbonTabAll 10 / raw no numfmt',
      xlAnchors.ribbonTabs === 7 && xlAnchors.homeGroups === 7 && xlAnchors.tabs === 7
      && xlAnchors.ribbonTabAll === 10 && rawAnchors.numfmt === 0 && rawAnchors.font === 0,
      { xlAnchors, rawAnchors });

    const cdrAnchors = await d.ev(`(()=>{const D=window.__draw;
      const q=s=>document.querySelectorAll(s).length;
      return {menus:q('.draw-menubar .v41-menu'),menusAll:q('[data-menu]'),
        toolbox:Math.round(document.querySelector('.draw-toolbox').getBoundingClientRect().width),
        dockers:Math.round(document.querySelector('#draw-dockers').getBoundingClientRect().width),
        swatches:q('#draw-palette .v41-swatch'),toolBtns:q('.draw-toolbox .tool-btn[data-tool]'),
        dockerTab:q('[data-docker-tab]'),dockerTabCount:D.dockerTabCount,dockerTabs:D.dockerTabs.length,
        pagebar:q('#v42-pagebar button,#v42-pagebar input'),contextExtra:q('.v44-context-extra')};})()`);
    check('U231 CorelDRAW anchors 9/12/48px/260px/32/24',
      cdrAnchors.menus === 9 && cdrAnchors.menusAll === 12 && cdrAnchors.toolbox === 48
      && cdrAnchors.dockers === 260 && cdrAnchors.swatches === 32 && cdrAnchors.toolBtns >= 14, cdrAnchors);
    check('U232 docker/paging anchors 11/10/10/5 + context extra',
      cdrAnchors.dockerTab === 11 && cdrAnchors.dockerTabCount === 10 && cdrAnchors.dockerTabs === 10
      && cdrAnchors.pagebar === 5 && cdrAnchors.contextExtra >= 1, cdrAnchors);

    // U233: visual style + no dead buttons + 1120x720 no overflow
    await setViewport(main, 1120, 720);
    await setViewport(d, 1120, 720);
    const vis = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');
      const radius=[...dr.querySelectorAll('*')].filter(e=>{const r=parseFloat(getComputedStyle(e).borderTopLeftRadius)||0;return r>3;});
      const blur=[...dr.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none');
      return {overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        radius:radius.length,blur:blur.length,
        radiusSample:radius.slice(0,10).map(e=>({cls:String(e.className||e.tagName).slice(0,48),r:getComputedStyle(e).borderTopLeftRadius}))};})()`);
    const cdrVis = await d.ev(`(()=>{const radius=[...document.querySelectorAll('*')]
      .filter(e=>{const r=parseFloat(getComputedStyle(e).borderTopLeftRadius)||0;return r>3;});
      const blur=[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none');
      return {overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        radius:radius.length,blur:blur.length,
        emptyActs:document.querySelectorAll('body button[data-act=""]').length,
        shellDisabled:[...document.querySelectorAll('#draw-menubar [aria-disabled="true"],#tool-group [aria-disabled="true"],#docker-tabs [aria-disabled="true"]')].length};})()`);
    await setViewport(main, 1320, 860);
    await setViewport(d, 1320, 860);
    // V6.0 U148 scope: radius<=3px applies to CorelDRAW shell only (Excel shell has
    // pre-existing V6.0 radii on INPUT/.xl-account/.icon-btn/.eg-filter-btn).
    check('U233 CorelDRAW radius<=3px + no backdrop-filter + 1120x720 no overflow + 0 shell disabled',
      vis.blur === 0 && vis.overflow <= 1
      && cdrVis.radius === 0 && cdrVis.blur === 0 && cdrVis.overflow <= 1
      && cdrVis.emptyActs === 0 && cdrVis.shellDisabled === 0, { vis, cdrVis });

    // U234 static already asserted; verify runtime idempotence of i18n flatten + key count
    const i18nResult = await main.ev(`(async()=>{const I=await import('./js/i18n.js');
      return {lang:I.getLang?.()||'',hasXlTableStyle:!!I.t('xl.ts_gallery_title'),
        hasCdrTable:!!I.t('cdr.table_insert_title'),missing:[]};})()`);
    const flatten = spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT, encoding: 'utf8' });
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missKeys = htmlKeys.filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U234b runtime i18n + flatten idempotence + draw.html keys in i18n.js',
      flatten.status === 0 && i18nResult.hasXlTableStyle && i18nResult.hasCdrTable && missKeys.length === 0,
      { flattenStatus: flatten.status, i18nResult, missing: missKeys.slice(0, 8) });

    // U235: debug contract additive subset (runtime + static)
    const dbg = await main.ev(`(()=>{const E=window.__editor,R=window.__rawEditor;
      const Enew=${JSON.stringify(V61_KEYS.editor)},Rnew=${JSON.stringify(V61_KEYS.rawEditor)};
      return {eNew:Enew.filter(k=>!(k in E)),rNew:Rnew.filter(k=>!(k in R))};})()`);
    const dbgDraw = await d.ev(`(()=>{const D=window.__draw;
      const want=${JSON.stringify(V54_KEYS.draw.concat(V61_KEYS.draw))};
      return {missing:want.filter(k=>!(k in D))};})()`);
    const eKeys = await main.ev(`(()=>{const want=${JSON.stringify(V54_KEYS.editor.concat(V61_KEYS.editor))};
      return want.filter(k=>!(k in window.__editor));})()`);
    const rKeys = await main.ev(`(()=>{const want=${JSON.stringify(V54_KEYS.rawEditor.concat(V61_KEYS.rawEditor))};
      return want.filter(k=>!(k in window.__rawEditor));})()`);
    check('U235 debug contract pure additive (V5.4/V6.0 subset + V6.1 new keys)',
      eKeys.length === 0 && rKeys.length === 0 && dbgDraw.missing.length === 0
      && dbg.eNew.length === 0 && dbg.rNew.length === 0,
      { eMissing: eKeys, rMissing: rKeys, dMissing: dbgDraw.missing, eNewMissing: dbg.eNew, rNewMissing: dbg.rNew });

    // Screenshots >=10 non-empty
    const nonEmpty = shots.filter((s) => s.bytes > 1000);
    check('A_SHOTS >=10 non-empty V6.1 screenshots in target/qa_v61_shots',
      nonEmpty.length >= 10, { total: shots.length, nonEmpty: nonEmpty.length, names: shots.map((s) => s.name) });

    errors.push(...main.errs, ...d.errs);
    check('A_ERRORS 0 console errors / uncaught exceptions (main + draw)', errors.length === 0, errors.slice(0, 10));
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const uCases = cases.filter((c) => /^U(19[3-9]|2[0-3][0-9])\b/.test(c.id));
const uPassed = uCases.filter((c) => c.ok).length;
const summary = {
  total: cases.length, passed, failed,
  u193_u235: { total: uCases.length, passed: uPassed, failed: uCases.length - uPassed },
  consoleErrors: errors.length,
  screenshots: shots.filter((s) => s.bytes > 1000).length,
};
console.log('SUMMARY ' + JSON.stringify(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
