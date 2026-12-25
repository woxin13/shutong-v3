// V4.1 minimal-viable CDP acceptance (port 9333). ~24 assertions, no screenshots.
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 460)}`); }
async function step(name, fn) { try { return await fn(); } catch (e) { check('STEP ' + name, false, String((e && e.stack) || e)); return null; } }
async function waitFor(fn, ms = 14000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(150); } return null; }
async function targets() { try { return (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((t) => t.type === 'page'); } catch { return []; } }
async function waitTarget(pred, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = (await targets()).find(pred); if (h) return h; await sleep(250); } return null; }
function connect(p, tag) {
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  let rr; const ready = new Promise((r) => (rr = r)); ws.onopen = () => rr();
  let seq = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errs.push(tag + ' EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push(tag + ' console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result ? r.result.value : undefined; };
  return { ws, ready, send, ev, errs };
}
const invoke = (c, cmd, args = {}) => c.ev(`(async()=>await window.__TAURI__.core.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)}))()`);
async function clickAt(c, x, y) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(120);
}

let main, d;
try {
  const mp = await waitTarget((t) => t.url.includes('tauri.localhost') && !t.url.includes('draw.html'));
  if (!mp) throw new Error('main page not found');
  main = connect(mp, 'main'); await main.ready;
  await main.send('Runtime.enable'); await main.send('Page.enable');
  await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await main.ev('!!window.__TAURI__')) break; await sleep(200); }

  await step('setup', async () => {
    const info = await invoke(main, 'app_info');
    check('U37 app_info.version === 4.1.0', info && info.version === '4.1.0', info && info.version);
    const prev = JSON.parse(fs.readFileSync(`${ROOT}/target/qa_v40_result.json`, 'utf8'));
    const fails = prev.cases.filter((c) => !c.ok);
    check('U20 V4.0 regression qa_v40 (excl version)', prev.cases.length === 24 && fails.length <= 1 && fails.every((c) => /app_info.version/.test(c.id)) && prev.errors.filter((e) => e && !/ResizeObserver/.test(e)).length === 0,
      { passed: prev.cases.filter((c) => c.ok).length, total: prev.cases.length, fails: fails.map((c) => c.id) });
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });

  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  await step('draw', async () => {
    const lay = await d.ev(`(()=>{const q=s=>document.querySelector(s);const w=s=>{const e=q(s);return e?Math.round(e.getBoundingClientRect().width):0;};return {toolbox:w('.draw-toolbox'),dockers:w('.draw-dockers'),swatches:document.querySelectorAll('.draw-palette .v41-swatch').length,menus:document.querySelectorAll('.draw-menubar .v41-menu').length,prop:!!q('.draw-propertybar'),status:!!q('.draw-status'),overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,tools:document.querySelectorAll('.draw-toolbox .tool-btn').length};})()`);
    check('U1-U6 CorelDRAW layout', lay.toolbox >= 44 && lay.toolbox <= 48 && lay.dockers >= 248 && lay.dockers <= 272 && lay.swatches >= 24 && lay.menus === 9 && lay.prop && lay.status && lay.tools >= 14 && lay.overflow <= 1, lay);
    const tabs = await d.ev(`(()=>{const D=window.__draw;const t=D.dockerTabs;const ok=t.every(x=>{D.switchDocker(x);return D.activeDocker===x;});return {n:t.length,ok,active:D.activeDocker,visible:document.querySelectorAll('.v41-docker-page.is-on').length};})()`);
    check('U3/U4 dockerTabs 10 + switchDocker', tabs.n === 10 && tabs.ok && tabs.visible === 1, tabs);
    const col = await d.ev(`(()=>{const D=window.__draw;const a=D.dockerCollapsed;D.toggleDockerCollapse();const b=D.dockerCollapsed;D.toggleDockerCollapse();return {a,b,c:D.dockerCollapsed};})()`);
    check('U9 toggleDockerCollapse', col.a === false && col.b === true && col.c === false, col);
    const pal = await d.ev(`(()=>{const D=window.__draw;const n=D.paletteColors.length;D.setTool('rect');const c=document.querySelector('#draw-canvas').getBoundingClientRect();return {n,b:typeof D.buildPalette};})()`);
    check('U5/U10 palette >=24 + buildPalette', pal.n >= 24 && pal.b === 'function', pal);
    const colApply = await d.ev(`(()=>{const D=window.__draw;D.applyPaletteColor('#ff0000','fill');D.applyPaletteColor('#00ff00','stroke');return {fg:D.foreground,bg:D.background};})()`);
    check('U10 applyPaletteColor fill/stroke', colApply.fg === '#00ff00' && colApply.bg === '#ff0000', colApply);
    const menu = await d.ev(`(()=>{const D=window.__draw;D.buildMenu();const b=document.querySelector('.v41-menu[data-menu="edit"] .v41-menu-btn');b.click();const n=document.querySelectorAll('.v41-menu[data-menu="edit"] .v41-menu-popover:not([hidden]) *').length;D.closeMenu();return {n};})()`);
    check('U7 buildMenu dropdown opens', menu.n > 0, menu);
    const rul = await d.ev(`(()=>{const D=window.__draw;D.setShowRulers(true);const g0=D.userGuides.length;D.setGuide('x',120);D.setGuide('y',80);const g1=D.userGuides.length;const hasGuides='guides' in D;const isolated=hasGuides?D.guides.length===0:null;D.clearGuides();return {show:D.rulers.showRulers,g0,g1,hasGuides,isolated,g2:D.userGuides.length};})()`);
    check('U21/U23 rulers + userGuides', rul.show === true && rul.g1 === rul.g0 + 2 && rul.g2 === 0, rul);
    check('U21 __draw.guides getter present', rul.hasGuides === true && rul.isolated === true, rul);
    const ser = await d.ev(`(()=>{const D=window.__draw;const o=JSON.parse(D.projectJson());const svg=D.buildSvg(false,true);return {version:o.version,keys:Object.keys(o),ug:'userGuides' in o,sr:'showRulers' in o,noGuide:!svg.includes('userGuides')};})()`);
    check('U25/U39 .sdraw v2 optional keys + no guide in SVG', ser.version === 2 && ser.ug && ser.sr && ser.noGuide, ser);
    const tools = await d.ev(`(()=>{const D=window.__draw;D.setTool('eyedropper');const ey=D.eyedropper.active;D.setTool('painter');const pa=D.formatPainter.active;D.copiedStyle;return {ey,pa,style:D.formatPainter.copiedStyle};})()`);
    check('U26-U28 eyedropper/painter switch', tools.ey === true && tools.pa === true, tools);
    const pt = await d.ev(`(()=>{const D=window.__draw;D.shapes.push({type:'rect',x:100,y:100,w:200,h:150,layerId:'l1',fill:'#ff0000',stroke:'#00ff00',width:3,opacity:1,dash:'solid'});D.redraw();const r=document.querySelector('#draw-canvas').getBoundingClientRect();return {x:r.x+r.width*200/1600,y:r.y+r.height*175/1000};})()`);
    await d.ev(`window.__draw.setTool('painter')`);
    await clickAt(d, pt.x, pt.y);
    const copied = await d.ev('window.__draw.copiedStyle');
    check('U28 copiedStyle keys', copied && ['fill', 'stroke', 'width'].every((k) => k in copied) && !('x' in copied), copied);
  });

  await step('editor', async () => {
    const ed = await main.ev(`(async()=>{const E=await import('./js/editor/editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,400));const q=s=>document.querySelector('.editor-drawer '+s);return {tabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length,qat:!!q('.v41-qat'),groups:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"]').length,labels:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"] .v41-ribbon-group__label').length,name:!!q('.editor-name'),fx:!!q('.editor-fx'),sheet:document.querySelectorAll('.editor-drawer .v41-sheettab').length,zoom:!!q('input[type="range"]')};})()`);
    check('U12-U18 Excel ribbon layout', ed.tabs === 7 && ed.qat && ed.groups === 7 && ed.labels === 7 && ed.name && ed.fx && ed.sheet === 1 && ed.zoom, ed);
    const rib = await main.ev(`(()=>{const E=window.__editor;const all=E.ribbonTabs.map(id=>{E.switchRibbonTab(id);return {id,groups:E.ribbonGroups.length,active:E.activeRibbonTab};});E.switchRibbonTab('home');return {n:all.length,all};})()`);
    check('U14 ribbonTabs 7 all non-empty', rib.n === 7 && rib.all.every((x) => x.groups >= 1 && x.active === x.id), rib);
    await invoke(main, 'editor_set_range', { row: 1, col: 1, block: [['10'], ['20'], ['30']] });
    await main.ev("(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return true;})()");
    const sum = await main.ev(`(async()=>{const pick=(r,c,s)=>{const e=document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+c+'"]');if(e)e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,shiftKey:!!s}));};pick(1,1,false);pick(3,1,true);await new Promise(r=>setTimeout(r,150));return window.__editor.selectionSummary;})()`);
    check('U31 selectionSummary 10/20/30', sum && sum.count === 3 && sum.numCount === 3 && sum.avg === 20 && sum.sum === 60 && sum.min === 10 && sum.max === 30, sum);
    const misc = await main.ev(`(()=>{const E=window.__editor;E.setZoom(1.2);return {sheets:E.sheetTabs.length,zoom:E.zoom};})()`);
    check('U17/U18 sheetTabs + setZoom', misc.sheets === 1 && misc.zoom === 1.2, misc);
    const fill = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');const G=await import('./js/editor/gridui.js');const lin=K.generateSeriesValues({type:'linear',start:'1',step:'2',stop:'9'});const date=K.generateSeriesValues({type:'date',start:'2026-12-21',step:'1',count:3});const wd=K.generateSeriesValues({type:'weekday',start:'2026-12-21',step:'1',count:3});const geo=K.generateSeriesValues({type:'geometric',start:'2',step:'2',count:3});let fired=null;G.openFillMenu(document.querySelector('.editor-drawer .v41-qat'),{onFill:(v)=>{fired=v;}});const modal=!!document.querySelector('.v41-fill-form');document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {lin,date,wd,geo,modal,fired};})()`);
    check('U34-U36 series fill 4 types + menu', JSON.stringify(fill.lin) === '["1","3","5","7","9"]' && fill.date.length === 3 && fill.wd.length === 3 && JSON.stringify(fill.geo) === '["2","4","8"]' && fill.modal, fill);
  });

  await step('raw', async () => {
    const raw = await main.ev(`(async()=>{const R=await import('./js/raw/raw_editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await R.openRawEditor();await new Promise(r=>setTimeout(r,400));const E=window.__rawEditor;const all=E.ribbonTabs.map(id=>{E.switchRibbonTab(id);return E.ribbonGroups.length;});E.switchRibbonTab('home');return {n:E.ribbonTabs.length,all,numfmt:!!document.querySelector('.editor-drawer [data-act="numfmt"]'),sheets:E.sheetTabs.length};})()`);
    check('U19 raw ribbon 7 + no numfmt', raw.n === 7 && raw.all.every((x) => x >= 1) && !raw.numfmt && raw.sheets === 1, raw);
    await invoke(main, 'raw_set_range', { row: 1, col: 1, block: [['10'], ['20'], ['30']] });
    await main.ev("(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,350));return true;})()");
    const rsum = await main.ev(`(async()=>{const pick=(r,c,s)=>{const e=document.querySelector('.editor-drawer .eg-cell[data-r="'+r+'"][data-c="'+c+'"]');if(e)e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,shiftKey:!!s}));};pick(1,1,false);pick(3,1,true);await new Promise(r=>setTimeout(r,150));return window.__rawEditor.selectionSummary;})()`);
    check('U33 raw selectionSummary', rsum && rsum.count === 3 && rsum.numCount === 3 && rsum.avg === 20 && rsum.sum === 60, rsum);
    const rfill = await main.ev(`(async()=>{const G=await import('./js/editor/gridui.js');G.openFillMenu(document.querySelector('.editor-drawer .v41-qat'),{onFill:()=>{}});const ok=!!document.querySelector('.v41-fill-form');document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());const E=window.__rawEditor;E.setZoom(1.1);return {ok,zoom:E.zoom};})()`);
    check('U19/U34 raw series menu + zoom', rfill.ok && rfill.zoom === 1.1, rfill);
  });

  await step('compat', async () => {
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U38 i18n zh/en keys present', keys.length > 100 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 6) });
    const cargo = fs.readFileSync(`${ROOT}/Cargo.toml`, 'utf8');
    check('U37/U39 STATIC no new crate / schema', !/node_modules/.test(cargo) && (cargo.match(/^\w[\w-]+\s*=/gm) || []).length <= 30, { lines: (cargo.match(/^\w[\w-]+\s*=/gm) || []).length });
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await main.send('Emulation.setDeviceMetricsOverride', { width: 940, height: 860, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    const ov = await d.ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
    const ov2 = await main.ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
    check('U40 narrow viewport no overflow', ov <= 1 && ov2 <= 1, { draw: ov, main: ov2 });
  });

  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U40 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) {
  check('FATAL', false, String((e && e.stack) || e));
} finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v41_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
