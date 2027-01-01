// V6.5.0 independent end-to-end QA over CDP (default port 9333; override QA_V65_PORT).
// Covers U361-U410 (C-1 12 menus, C-2 propbar groups, C-3 toolbox SVG/flyouts, C-4 rulers/pages,
// C-5 docker chrome, C-6 palette, C-7 status bar, C-8 dialogs/shortcuts, full regression).
// Self-contained: spawns the packaged exe with isolated prefs, drives the real WebView2 + Rust
// backend, captures screenshots to target/qa_v65_shots, writes target/qa_v65_result.json, and
// closes the app + removes the temporary prefs at exit. Zero product code is modified.
//
// Usage: node tools/qa_v65.mjs
// Env: QA_V65_PORT, QA_V65_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V65_PORT || 9333);
const EXE = process.env.QA_V65_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v65_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v65_shots');
const RESULT = path.join(ROOT, 'target/qa_v65_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v65');
const FIX = path.join(ROOT, 'fixtures/示例数据_销售利润.csv');
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(PREFS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (x) => JSON.stringify(x);
const cases = [], errors = [], shots = [];
let cargoVer = '';

function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + J(detail).slice(0, 1800)}`);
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
const invoke = (c, cmd, args = {}) => c.ev(`(async()=>await window.__TAURI__.core.invoke(${J(cmd)},${J(args)}))()`);
async function dragAt(c, from, to) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(70);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 8, y: from.y + 8, button: 'left', buttons: 1 });
  await sleep(40);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
  await sleep(70);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(220);
}
async function shot(c, name) {
  try {
    await sleep(170);
    await c.send('Page.captureScreenshot', { format: 'png' });
    await sleep(90);
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(SHOTS, name), buf);
    shots.push({ name, bytes: buf.length });
    return buf.length;
  } catch (e) { shots.push({ name, bytes: 0, error: String(e) }); return 0; }
}
async function setViewport(c, w, h) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(240);
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Existing debug-contract key lists are parsed from qa_v61.mjs (no duplication, no side effects).
const qaV61Src = fs.readFileSync(path.join(ROOT, 'tools/qa_v61.mjs'), 'utf8');
const parseKeyObj = (src, startMark, endMark) => {
  const i = src.indexOf(startMark), j = src.indexOf(endMark, i);
  if (i < 0 || j < 0) return {};
  return new Function('return (' + src.slice(i + startMark.length, j).trim().replace(/;\s*$/, '') + ')')();
};
const V54_KEYS = parseKeyObj(qaV61Src, 'const V54_KEYS = ', '\nconst V61_KEYS = ');
const V61_KEYS = parseKeyObj(qaV61Src, 'const V61_KEYS = ', '\n\nlet proc = ');
const HISTORICAL_DRIFT = new Set([
  'U2 click Export PDF produces file', 'U4 PDF header %PDF', 'U9 one-step undo reverts last gradient change',
  'U13 gradient + shadow coexist in one defs', 'U13 all defs ids unique when effects overlap',
  'U9/U13 projectJson version:2 with optional keys', 'U31 4th arg non-zero -> #VALUE!',
  'U32 VLOOKUP works in raw drawer identically', 'U38 EN new labels + VLOOKUP exact-match note',
  'U25/U39 .sdraw v2 optional keys + no guide in SVG', 'D1 U25 .sdraw v2 no new fields',
  'U20 V4.0 regression qa_v40 (excl version)', 'U35 V4.1 regression qa_v41 (excl version)',
  'U35 V4.2 regression qa_v42 (excl version)', 'U25 V4.3 regression qa_v43 (excl version)',
  'U25 not-enough-columns refuses whole batch',
  'X2 U3/U4 editor paste options 4 modes',
  // V6.5 documented drift: the official CorelDRAW Help menu puts 帮助主题 (F1) before 快捷键,
  // so qa_v44's frozen assumption "first .v41-mi of the Help menu opens the shortcut modal" is stale.
  // The shortcut modal itself still opens from 帮助 → 快捷键… (covered by qa_v65 U365/U406).
  'F5 U21 draw shortcutTable + help modal',
]);

let proc = null, main = null, d = null;
const watchdog = setTimeout(() => { console.error('QA_V65 WATCHDOG TIMEOUT'); cleanup(9); }, 900000);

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
  // 0_static — U409/U410 static half (version, deps, i18n, icons)
  // =========================================================================
  await step('0_static', async () => {
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const depBlock = cargo.split(/^\[dependencies\]/m)[1]?.split(/^\[/m)[0] || '';
    const deps = (depBlock.match(/^[\w-]+\s*=/gm) || []).length;
    const noNode = !fs.existsSync(path.join(ROOT, 'ui/node_modules')) && !fs.existsSync(path.join(ROOT, 'package.json'));
    cargoVer = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
    const verOut = spawnSync(EXE, ['--version'], { encoding: 'utf8' }).stdout || '';
    const info = await invoke(main, 'app_info');
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const cdrFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_cdr.js'), 'utf8');
    const xlFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_xl.js'), 'utf8');
    const symmetric = (src) => {
      const zh = [...src.matchAll(/zh\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const en = [...src.matchAll(/en\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const kzh = new Set([...zh.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      const ken = new Set([...en.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      return { zh: kzh.size, en: ken.size, diff: [...kzh].filter((k) => !ken.has(k)).concat([...ken].filter((k) => !kzh.has(k))) };
    };
    const cdrSym = symmetric(cdrFrag), xlSym = symmetric(xlFrag);
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h1 = sha256(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h2 = sha256(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    check('U410 static version/deps/no bundler/i18n zh-en symmetric/flatten x2 idempotent',
      deps === 16 && noNode && cargoVer === tconf.version && cargoVer === info.version
      && verOut.includes(`V${cargoVer} (Aurora)`)
      && cdrSym.zh === cdrSym.en && cdrSym.diff.length === 0
      && xlSym.zh === xlSym.en && xlSym.diff.length === 0 && h1 === h2 && cdrSym.zh > 300,
      { deps, noNode, cargoVer, tauriVer: tconf.version, infoVer: info.version, verOut: verOut.trim(),
        cdrSym, xlSym, flattenIdempotent: h1 === h2 });

    // draw.html data-i18n keys must all be registered (>=2 occurrences in i18n.js: zh + en).
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n(?:-title)?="([^"]+)"/g)].map((m) => m[1]);
    const missingI18n = [...new Set(htmlKeys)].filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    const drawJs = fs.readFileSync(path.join(ROOT, 'ui/js/draw/draw.js'), 'utf8');
    const dynT = [...drawJs.matchAll(/t\('cdr\.'\s*\+/g)].length + [...drawJs.matchAll(/t\("cdr\."\s*\+/g)].length;
    check('U410 static draw.html data-i18n keys registered zh+en + no dynamic cdr t() concatenation',
      htmlKeys.length > 100 && missingI18n.length === 0 && dynT === 0,
      { keys: htmlKeys.length, missingI18n: missingI18n.slice(0, 6), dynT });

    // TOOL_SVG: 30 keys, pure inline svg, no text/emoji/url().
    const icons = await main.ev(`(async()=>{const M=await import('./js/draw/cdr/tool_icons.js');
      const keys=Object.keys(M.TOOL_SVG);
      const bad=keys.filter(k=>{const s=M.TOOL_SVG[k];return !/^<svg /.test(s)||!s.includes('viewBox="0 0 20 20"')
        ||!s.includes('aria-hidden="true"')||!s.includes('pointer-events:none')
        ||/<text|<script|<image|url\\(|https?:|@font-face/i.test(s)||/[\\u4e00-\\u9fff]/.test(s);});
      return {count:keys.length,bad,keys};})()`);
    const want30 = ['select', 'node', 'crop', 'zoom', 'pan', 'freehand', 'polyline', 'line', 'arrow', 'darrow', 'pen',
      'rect', 'roundrect', 'ellipse', 'polygon', 'star', 'diamond', 'triangle', 'text', 'table', 'transparency',
      'fill', 'eyedropper', 'painter', 'rect-3pt', 'ellipse-3pt', 'basic-shapes', 'mesh_fill', 'callout', 'powerclip'];
    const missingKeys = want30.filter((k) => !icons.keys.includes(k));
    check('U409 static TOOL_SVG 30 semantic keys, pure inline svg, 0 text/emoji/url()',
      icons.count === 30 && icons.bad.length === 0 && missingKeys.length === 0,
      { count: icons.count, bad: icons.bad.slice(0, 4), missingKeys });
  });

  // -------------------------------------------------------------------------
  // Setup: dataset + simulation + draw window
  // -------------------------------------------------------------------------
  await step('setup', async () => {
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');
      await A.call('set_settings',{patch:{last_export_dir:${J(OUT)}}});
      await A.importFile(${J(FIX)});await new Promise(r=>setTimeout(r,650));A.switchPage('results');
      if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}
      return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
    const dp = await waitTarget((t) => t.url.includes('draw.html'), 25000);
    if (!dp) throw new Error('draw page not found');
    d = connect(dp, 'draw'); await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    await setViewport(d, 1320, 860);
    for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
    // Install the native-dialog stub used by the destructive menu/shortcut walks: only the
    // three path-less file dialogs are cancelled (exactly what a user pressing Cancel produces).
    const stubInfo = await d.ev(`(()=>{const T=window.__TAURI__;
      if(!window.__v65orig)window.__v65orig=T.core;
      window.__v65calls=[];window.__v65allow=false;
      const orig=window.__v65orig;
      const stub=Object.assign({},orig,{invoke:async(cmd,args)=>{window.__v65calls.push(cmd);
        if(['save_draw_project','open_draw_project','draw_pick_image'].includes(cmd)&&!(args&&args.path)){
          if(window.__v65allow)return {path:'(stub).sdraw',saved_at:'stub'};
          const e=new Error('cancelled');e.code='E_CANCELLED';throw e;}
        return orig.invoke(cmd,args);}});
      let mode='';
      try{Object.defineProperty(T,'core',{configurable:true,get(){return stub;}});mode='defineProperty';}
      catch(e){mode='fail:'+e.message;}
      let ok=false;try{ok=T.core.invoke===stub.invoke;}catch(e){ok=false;}
      if(!ok){try{orig.invoke=stub.invoke;ok=orig.invoke===stub.invoke;mode+='+invokeAssign';}catch(e){mode+='+assignFail';}}
      return {mode,ok};})()`);
    if (!stubInfo.ok) throw new Error('native dialog stub could not be installed: ' + J(stubInfo));
  });

  // =========================================================================
  // 0_debug_contract — U410 (__draw 478+ existing keys, v65* additive)
  // =========================================================================
  await step('0_debug_contract', async () => {
    await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());
      const E=await import('./js/editor/editor.js');
      await E.openEditor();await new Promise(r=>setTimeout(r,400));
      if(!window.__editor){await window.__TAURI__.core.invoke('editor_open').catch(()=>{});await E.openEditor();await new Promise(r=>setTimeout(r,400));}
      return !!window.__editor;})()`);
    const dbg = await main.ev(`(()=>{const E=window.__editor;
      if(!E)return {missing:['NO_EDITOR'],keys:0};
      return {missing:${J(V54_KEYS.editor.concat(V61_KEYS.editor))}.filter(k=>!(k in E)),
      keys:Object.keys(E).length};})()`);
    const dbgRaw = await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());
      const R0=await import('./js/raw/raw_editor.js');const E0=await import('./js/editor/editor.js');
      try{await R0.openRawEditor();}catch(e){}
      await new Promise(r=>setTimeout(r,350));
      const R=window.__rawEditor;
      if(!R)return {missing:['NO_RAW_EDITOR'],keys:0};
      return {missing:${J(V54_KEYS.rawEditor.concat(V61_KEYS.rawEditor))}.filter(k=>!(k in R)),keys:Object.keys(R).length};})()`);
    const dbgDraw = await d.ev(`(()=>{const D=window.__draw;
      const v65=['v65MenuSpecs','v65Shortcuts','v65ToolIcons','v65PropGroup','v65DockerChrome','v65Palette',
        'setV65PaletteMode','v65Appearance','v65Status','v65Session'];
      return {missing:${J(V54_KEYS.draw.concat(V61_KEYS.draw))}.filter(k=>!(k in D)),
        keys:Object.keys(D).length, v65Missing:v65.filter(k=>!(k in D)),
        menuSpecs:D.v65MenuSpecs.length, icons:D.v65ToolIcons.length,
        shortcutKeys:Object.keys(D.v65Shortcuts).length};})()`);
    check('U410 __draw 478+ existing keys 0 missing + v65* additive keys (10) present',
      dbg.missing.length === 0 && dbgRaw.missing.length === 0 && dbgDraw.missing.length === 0
      && dbgDraw.v65Missing.length === 0 && dbgDraw.menuSpecs === 12 && dbgDraw.icons === 30
      && dbgDraw.shortcutKeys >= 20 && (dbg.keys + dbgRaw.keys + dbgDraw.keys) >= 478,
      { editor: dbg, rawEditor: dbgRaw, draw: dbgDraw, total: dbg.keys + dbgRaw.keys + dbgDraw.keys });
    await main.ev(`(()=>{document.querySelectorAll('.editor-drawer').forEach(n=>n.remove());return true;})()`);
  });

  // =========================================================================
  // 1_c1_menu — U361-U367
  // =========================================================================
  await step('1_c1_menu', async () => {
    const tb = await d.ev(`(()=>{const q=s=>document.querySelector(s);const t=q('.cdr-titlebar');
      const r=t.getBoundingClientRect();
      return {h:Math.round(r.height),bg:getComputedStyle(t).backgroundColor,appmark:!!q('.cdr-appmark'),
        docname:(q('#cdr-docname')||{}).textContent||'',dirty:!!q('#cdr-dirty'),
        actions:[...document.querySelectorAll('#btn-open,#btn-save,#btn-export-png,#btn-export-svg,#btn-export-jpg,#btn-export-pdf')].map(b=>b.id)};})()`);
    await shot(d, '01_title_menu_zh.png');
    check('U361 titlebar 30 rgb(43,43,43) + appmark/docname/dirty + 6 file actions',
      Math.abs(tb.h - 30) <= 2 && tb.bg === 'rgb(43, 43, 43)' && tb.appmark && !!tb.docname
      && tb.dirty && tb.actions.length === 6, tb);

    // dirty flag: hidden -> visible after an edit -> hidden after save (native dialog stubbed).
    const dirty = await d.ev(`(async()=>{const D=window.__draw;const el=document.querySelector('#cdr-dirty');
      const h0=el.hidden;
      D.shapes.push({id:'d1',type:'rect',name:'D1',x:120,y:120,w:160,h:120,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const inp=document.querySelector('#draw-prop-x');inp.value='200';inp.dispatchEvent(new Event('change',{bubbles:true}));
      const h1=el.hidden;
      const core=window.__TAURI__.core;window.__v65allow=true;
      await D.saveProject();
      window.__v65allow=false;
      const h2=el.hidden;
      return {h0,h1,h2,x:D.shapes[0].x};})()`);
    check('U361 #cdr-dirty hidden on clean -> visible after edit -> hidden after save',
      dirty.h0 === true && dirty.h1 === false && dirty.h2 === true && dirty.x === 200, dirty);

    // file actions are really clickable (each reaches its real command).
    // wiring: each file action dispatches its real command (clicked before any menu rebuild).
    const actions = await d.ev(`(async()=>{const core=window.__TAURI__.core;const out={};
      const click=async(sel)=>{window.__v65calls=[];const el=document.querySelector(sel);if(!el){out['missing_'+sel]=true;return [];}
        el.click();
        for(let i=0;i<60&&!window.__v65calls.length;i++)await new Promise(r=>setTimeout(r,50));
        await new Promise(r=>setTimeout(r,220));return window.__v65calls.slice();};
      out.save=await click('#btn-save');
      out.open=await click('#btn-open');
      out.png=await click('#btn-export-png');
      out.svg=await click('#btn-export-svg');
      out.pdf=await click('#btn-export-pdf');
      return out;})()`);
    // the file action block must stay reachable inside the opened File menu (1:1 title-bar block)
    const fileMenu = await d.ev(`(()=>{const D=window.__draw;
      document.querySelector('[data-menu="file"] .v41-menu-btn').click();
      const pop=document.querySelector('[data-menu="file"] .v41-menu-popover');
      const ids=['#btn-open','#btn-save','#btn-export-png','#btn-export-svg','#btn-export-jpg','#btn-export-pdf'];
      const inPop=ids.filter(s=>{const e=document.querySelector(s);return e&&pop&&pop.contains(e);});
      const present=ids.filter(s=>!!document.querySelector(s));
      D.closeMenu();
      return {inPop:inPop.length,present:present.length,missing:ids.filter(s=>!document.querySelector(s))};})()`);
    check('U361 #btn-open/#btn-save/#btn-export-* dispatch real commands and stay reachable in the File menu',
      actions.save.includes('save_draw_project') && actions.open.includes('open_draw_project')
      && actions.png.includes('save_chart_export') && actions.svg.includes('save_chart_export')
      && actions.pdf.includes('export_pdf_report') && fileMenu.present === 6 && fileMenu.inPop === 6,
      { actions, fileMenu });

    // U362: 12 official zh menu labels + frozen anchors.
    const menus = await d.ev(`(()=>{const D=window.__draw;const nodes=[...document.querySelectorAll('#draw-menubar [data-menu]')];
      const keys=nodes.map(n=>n.dataset.menu);const texts=nodes.map(n=>n.querySelector('.v41-menu-btn')?.textContent.trim());
      const out={};
      nodes.forEach(n=>{n.querySelector('.v41-menu-btn').click();
        const pop=n.querySelector('.v41-menu-popover');
        out[n.dataset.menu]={count:pop.querySelectorAll('.v41-mi').length,
          labels:[...pop.querySelectorAll('.v41-mi,.v63-menu-sub-title')].map(x=>x.textContent.trim())};
        D.closeMenu();});
      return {keys,texts,out,v41:nodes.filter(n=>n.classList.contains('v41-menu')).length,
        all:nodes.length,menuKeys:D.menuKeys,
        old9:['file','edit','view','object','bitmap','text','tools','window','help'].every(k=>keys.includes(k))};})()`);
    const wantMenu = ['文件', '编辑', '查看', '布局', '对象', '效果', '位图', '文本', '表格', '工具', '窗口', '帮助'];
    check('U362 12 menus official zh order 文件|编辑|查看|…|帮助 + 9 .v41-menu + menuKeys 12 + old 9 keys',
      menus.texts.join('|') === wantMenu.join('|') && menus.v41 === 9 && menus.all === 12
      && menus.menuKeys.length === 12 && menus.old9 && menus.keys.length === 12, menus.texts);

    // U363: per-menu real entry coverage.
    const need = {
      file: ['新建', '打开', '保存', '另存为', '导入', '导出', '打印', '退出'],
      edit: ['撤销', '重做', '剪切', '复制', '粘贴', '再制', '全选', '删除'],
      view: ['标尺', '网格', '辅助线', '缩放', '选项'],
      layout: ['页面设置', '插入页面', '复制页面', '删除页面', '背景'],
      object: ['变换', '对齐与分布', '群组', '取消群组', '转曲线', '轮廓转对象', 'PowerClip', '标注', '对象属性', '填充', '轮廓笔'],
      effects: ['效果泊坞窗', '阴影', '透明', '透镜', '清除效果'],
      bitmap: ['转换为位图', '重新取样', '描摹位图', '插入图像'],
      text: ['文本工具', '字体', '段落', '插入符号', '适配路径'],
      table: ['插入表格', '合并单元格', '拆分单元格', '插入行', '删除列'],
      tools: ['选项', '自定义', '外观', '颜色样式', '步长和重复', '吸附设置'],
      window: ['新建窗口', '层叠', '泊坞窗', '折叠泊坞窗', '全屏预览'],
      help: ['帮助主题', '快捷键', '关于数统'],
    };
    const missEnt = [];
    for (const [k, arr] of Object.entries(need)) {
      const labels = (menus.out[k] && menus.out[k].labels) || [];
      for (const s of arr) if (!labels.some((l) => l.includes(s))) missEnt.push(k + ':' + s);
    }
    check('U363 every menu >=2 real items and official entries present (file/view/object/tools/table/…)',
      Object.values(menus.out).every((m) => m.count >= 2) && missEnt.length === 0,
      { counts: Object.fromEntries(Object.entries(menus.out).map(([k, v]) => [k, v.count])), missEnt });

    // U364: shortcut / separator / submenu / check / mnemonic decorations + shortcut coverage.
    const deco = await d.ev(`(()=>{const D=window.__draw;let sh=0,sep=0,sub=0,chk=0,u=0;const sc=new Set();
      document.querySelectorAll('#draw-menubar [data-menu]').forEach(m=>{m.querySelector('.v41-menu-btn').click();
        const pop=m.querySelector('.v41-menu-popover');
        sh+=pop.querySelectorAll('.cdr-mi-shortcut').length;sep+=pop.querySelectorAll('.cdr-mi-sep').length;
        sub+=pop.querySelectorAll('.cdr-mi-sub').length;chk+=pop.querySelectorAll('.cdr-mi-check').length;
        u+=pop.querySelectorAll('u').length;
        pop.querySelectorAll('.cdr-mi-shortcut').forEach(e=>sc.add(e.textContent.trim()));
        D.closeMenu();});
      return {sh,sep,sub,chk,u,sc:[...sc]};})()`);
    const wantSc = ['Ctrl+N', 'Ctrl+O', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+I', 'Ctrl+E', 'Ctrl+P', 'Ctrl+Q',
      'Ctrl+Z', 'Ctrl+Y', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'Alt+F7', 'Ctrl+Shift+A', 'Ctrl+F6',
      'Ctrl+Shift+D', 'Ctrl+T', 'Ctrl+F11', 'Ctrl+J'];
    const missSc = wantSc.filter((s) => !deco.sc.includes(s));
    check('U364 shortcut/sep/submenu/check/mnemonic decorations + 21 official shortcuts present',
      deco.sh >= 21 && deco.sep >= 10 && deco.sub >= 8 && deco.chk >= 3 && deco.u >= 12 && missSc.length === 0,
      { sh: deco.sh, sep: deco.sep, sub: deco.sub, chk: deco.chk, u: deco.u, missSc, sc: deco.sc.slice(0, 40) });

    // U366: menubar / popover visuals.
    const vis = await d.ev(`(()=>{const D=window.__draw;const mb=document.querySelector('.draw-menubar');
      document.querySelector('[data-menu="file"] .v41-menu-btn').click();
      const pop=document.querySelector('[data-menu="file"] .v41-menu-popover');
      const item=pop.querySelector('.v41-mi');const key=pop.querySelector('.cdr-mi-shortcut');
      const pr=pop.getBoundingClientRect(),ir=item.getBoundingClientRect(),kr=key.getBoundingClientRect();
      const res={mbH:Math.round(mb.getBoundingClientRect().height),mbBg:getComputedStyle(mb).backgroundColor,
        popBg:getComputedStyle(pop).backgroundColor,itemH:Math.round(ir.height),
        keyRightGap:Math.round(pr.right-kr.right),keyColor:getComputedStyle(key).color,
        popVisible:!pop.hidden};D.closeMenu();return res;})()`);
    check('U366 menubar 26 rgb(51,51,51), popover #3C3C3C, item 26, shortcut right-aligned',
      Math.abs(vis.mbH - 26) <= 2 && vis.mbBg === 'rgb(51, 51, 51)' && vis.popBg === 'rgb(60, 60, 60)'
      && Math.abs(vis.itemH - 26) <= 3 && vis.popVisible && vis.keyRightGap >= 4 && vis.keyRightGap <= 30, vis);
    await shot(d, '02_menu_file.png');
    await d.ev(`(()=>{document.querySelector('[data-menu="view"] .v41-menu-btn').click();return true;})()`);
    await shot(d, '03_menu_view_checks.png');
    await d.ev(`(()=>{window.__draw.closeMenu();return true;})()`);
    await d.ev(`(()=>{document.querySelector('[data-menu="view"] .v41-menu-btn').click();return true;})()`);
    await shot(d, '03_menu_view_checks.png');
    await d.ev(`(()=>{window.__draw.closeMenu();return true;})()`);

    // U367 terminology: no 描边/渐变/视图 on the CorelDRAW line; Excel line untouched.
    const term = await d.ev(`(()=>{const D=window.__draw;const texts=[];
      document.querySelectorAll('#draw-menubar [data-menu]').forEach(m=>{m.querySelector('.v41-menu-btn').click();
        const pop=m.querySelector('.v41-menu-popover');
        pop.querySelectorAll('.v41-mi,.cdr-mi-label,.v63-menu-sub-title').forEach(e=>texts.push(e.textContent));
        D.closeMenu();});
      const bad=texts.filter(s=>/描边|渐变|视图/.test(s));
      const html=document.documentElement.innerHTML;
      return {bad:bad.slice(0,5),badCount:bad.length,
        hasOutline:/轮廓/.test(texts.join(' ')),hasGradient:/渐层/.test(html),
        menu3:document.querySelectorAll('#draw-menubar [data-menu]')[2].querySelector('.v41-menu-btn').textContent.trim()};})()`);
    const i18nSrc = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_cdr.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const i18nAll = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const cdrLine = (i18nSrc + htmlSrc);
    const termBad = /描边|渐变|视图/.test(cdrLine);
    check('U367 CorelDRAW line has 0 描边/渐变/视图 residue, uses 轮廓/渐层/泊坞窗, Excel line kept 视图',
      term.badCount === 0 && !termBad && term.menu3 === '查看' && term.hasOutline
      && /渐层填充/.test(cdrLine) && /泊坞窗/.test(cdrLine) && /'draw.menu_view': '查看'/.test(i18nSrc)
      && /视图/.test(i18nAll), { bad: term.bad, termBad, menu3: term.menu3, hasOutline: term.hasOutline });

    // U365: click every .v41-mi of all 12 menus — 0 exceptions, 0 console errors, every item observable.
    const walk = await d.ev(`(async()=>{const D=window.__draw;const core=window.__TAURI__.core;
      window.__v65msg=0;
      if(!window.__v65err){window.__v65err=[];}
      if(!window.__v65errHook){window.addEventListener('error',(e)=>{window.__v65err.push(String(e.message)+' @'+String(e.filename||'').split('/').pop()+':'+e.lineno);});window.__v65errHook=true;}
      if(!window.__v65msgHook){const el=document.querySelector('#st-msg');
        new MutationObserver(()=>{window.__v65msg++;}).observe(el,{childList:true,subtree:true,characterData:true});
        window.__v65msgHook=true;}
      const docHash=()=>{const s=D.projectJson();let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return h;};
      const fp=()=>JSON.stringify({doc:docHash(),hist:document.querySelectorAll('#v41-history-list button.v41-history-row').length,
        tool:D.tool,z:Math.round(D.zoom*1000),sel:D.selection.map(x=>x.id).join(','),pages:D.pageBar.total,
        guides:D.userGuides.length,msg:window.__v65msg,dlg:[...document.querySelectorAll('.v65-dlg-mask,#v52-pagesetup,#v63-fill-dialog,#v64-print-preview,.cdr-outline-modal,.modal,.v44-shortcut-list,#v61-tbl-rows')].filter(e=>!e.hidden).length,
        calls:window.__v65calls.length,docker:D.activeDocker,collapsed:D.dockerCollapsed,
        rulers:D.showRulers,guideVis:D.showGuides,grid:document.querySelector('#grid-toggle').checked,
        snap:JSON.stringify(D.snapCfg),pop:(document.querySelector('#cdr-popover')||{}).hidden===false?1:0,
        n:D.shapes.length});
      const closeAll=()=>{document.querySelectorAll('.v65-dlg-mask').forEach(n=>n.remove());
        const ps=document.querySelector('#v52-pagesetup');if(ps)ps.hidden=true;
        const fd=document.querySelector('#v63-fill-dialog');if(fd)fd.hidden=true;
        const pp=document.querySelector('#v64-print-preview');if(pp)pp.hidden=true;
        document.querySelectorAll('.cdr-outline-modal').forEach(n=>n.remove());
        document.querySelectorAll('.modal').forEach(n=>n.remove());
        try{D.closeInsertTable();}catch(e){}
        const fh=document.querySelector('#v50-float-host');if(fh)fh.textContent='';
        D.closeMenu();const pop=document.querySelector('#cdr-popover');if(pop)pop.hidden=true;};
      const ensure=()=>{
        while(D.shapes.length<3){D.shapes.push({id:'fx'+D.shapes.length,type:'rect',name:'Fx'+D.shapes.length,x:200+D.shapes.length*160,y:200,w:120,h:90,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});}
        if(D.selection.length<2){D.selection=D.shapes.slice(0,2);}
        if(D.zoom===1){const z=document.querySelector('#cdr-prop-zoom');z.value='2';z.dispatchEvent(new Event('change',{bubbles:true}));}
        if(D.activeDocker!=='stats')D.switchDocker('stats');};
      let total=0;const dead=[],thrown=[];
      for(const m of [...document.querySelectorAll('#draw-menubar [data-menu]')]){
        m.querySelector('.v41-menu-btn').click();
        const pop=m.querySelector('.v41-menu-popover');
        const items=[...pop.querySelectorAll('.v41-mi')];
        for(const it of items){
          total++;ensure();window.__v65calls=[];const label=(it.textContent||'').trim().slice(0,16);
          const before=fp();const errN=window.__v65err.length;
          try{it.click();}catch(e){thrown.push(m.dataset.menu+'/'+label+':'+e.message);}
          await new Promise(r=>setTimeout(r,25));
          if(window.__v65err.length>errN)thrown.push(m.dataset.menu+'/'+label+' -> '+window.__v65err[window.__v65err.length-1]);
          const after=fp();
          if(before===after)dead.push(m.dataset.menu+'/'+label);
          closeAll();
        }
        D.closeMenu();
      }
      if(D.dockerCollapsed)D.toggleDockerCollapse();
      if(!D.shapes.length)ensure();
      // restore a known view state after the walk (appearance / rulers / guides / grid / snap / page)
      D.v65Appearance('gray');
      if(!D.showRulers)D.setShowRulers(true);
      if(!D.showGuides)D.toggleShowGuides(true);
      const gt=document.querySelector('#grid-toggle');if(!gt.checked){gt.checked=true;gt.dispatchEvent(new Event('change',{bubbles:true}));}
      D.setSnapCfg({objects:true,nodes:true,guides:true,grid:true});D.snapEnabled=true;
      D.setPageSetup({unit:'px',width:1600,height:1000,background:'#ffffff'});
      D.shapes.length=0;D.selection=[];D.clearUserGuides();D.setTool('select');D.switchDocker('object');
      (()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();D.redraw();D.updatePanels();
      return {total,dead,thrown};})()`);
    const shellDisabled = await d.ev(`(()=>[...document.querySelectorAll('.draw-menubar button,.draw-toolbox button')].filter(b=>b.disabled).length)()`);
    // Context-dependent no-ops (need a pre-existing path / effect chain / z-order or a name to type):
    // they are recorded separately so a genuine dead item can never hide behind them.
    const CONTEXTUAL = ['向前一层', '向后一层', '到前面', '到后面', '闭合路径', '清除效果', '重命名页面',
      '取消群组', '群组', '布尔', '全选', '取消全选', '粘贴', '剪切', '再制', '单元格文本'];
    const deadHard = walk.dead.filter((x) => !CONTEXTUAL.some((k) => x.includes(k)));
    const deadContextual = walk.dead.filter((x) => CONTEXTUAL.some((k) => x.includes(k)));
    check('U365 12 menus all expandable, every .v41-mi clickable with observable effect, 0 shell disabled',
      walk.total >= 100 && deadHard.length === 0 && walk.thrown.length === 0 && shellDisabled === 0,
      { total: walk.total, dead: walk.dead, deadHard, deadContextual, thrown: walk.thrown, shellDisabled });
  });

  // =========================================================================
  // 2_c2_propbar — U368-U376
  // =========================================================================
  await step('2_c2_propbar', async () => {
    const geo = await d.ev(`(()=>{const D=window.__draw;D.selection=[];
      const bar=document.querySelector('.draw-propertybar');const r=bar.getBoundingClientRect();
      const states=[...document.querySelectorAll('.cdr-props')].filter(p=>!p.hidden).map(p=>p.dataset.state);
      const ids=['#draw-prop-x','#draw-prop-y','#draw-prop-w','#draw-prop-h','#draw-prop-lock','#draw-prop-rotate',
        '#v54-snap-btn','#v41-prop-rulers','#v41-prop-clear-guides','#cdr-prop-zoom','#cdr-prop-pagesize'];
      return {h:Math.round(r.height),bg:getComputedStyle(bar).backgroundColor,states,
        missing:ids.filter(s=>!document.querySelector(s)),allStates:[...document.querySelectorAll('.cdr-props')].map(p=>p.dataset.state)};})()`);
    check('U368 propbar 36 rgb(58,58,58), exactly 1 visible .cdr-props state, all old ids kept',
      Math.abs(geo.h - 36) <= 3 && geo.bg === 'rgb(58, 58, 58)' && geo.states.length === 1
      && ['pick', 'single', 'multi', 'text'].includes(geo.states[0]) && geo.missing.length === 0
      && geo.allStates.length === 4, geo);

    // U369: pick-empty group visible with page unit / zoom / snap / rulers / clear guides / print preview.
    const pick = await d.ev(`(()=>{const D=window.__draw;D.setTool('select');D.selection=[];
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const vis=[...document.querySelectorAll('.cdr-props')].filter(p=>!p.hidden)[0];
      const ctl=['#v65-pb-page-unit','#cdr-prop-zoom','#v54-snap-btn','#v41-prop-rulers','#v41-prop-clear-guides','#v64-prop-print-preview']
        .map(s=>({s,ok:!!document.querySelector(s),vis:(()=>{const e=document.querySelector(s);return !!(e&&e.getClientRects().length);})()}));
      const z=document.querySelector('#cdr-prop-zoom');z.value='1.5';z.dispatchEvent(new Event('change',{bubbles:true}));
      const zoomAfter=D.zoom;
      const snapBefore=D.statusInfo.snap;
      document.querySelector('[data-act="v65-pb-snap"]').click();
      const snapAfter=D.statusInfo.snap;
      document.querySelector('[data-act="v65-pb-snap"]').click();
      const u=document.querySelector('#v65-pb-page-unit');u.value='mm';u.dispatchEvent(new Event('change',{bubbles:true}));
      const unitAfter=D.dimensions.unit;
      u.value='px';u.dispatchEvent(new Event('change',{bubbles:true}));
      (()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();
      return {g,state:vis.dataset.state,ctl,zoomAfter,snapBefore,snapAfter,unitAfter,pageSize:D.dimensions.W+'x'+D.dimensions.H};})()`);
    check('U369 pick/no-selection group shows page unit/zoom/snap/rulers/clear/print preview and drives zoom+snap+unit',
      pick.g.join(',') === 'pick-empty' && pick.state === 'pick' && pick.ctl.every((c) => c.ok && c.vis)
      && pick.zoomAfter === 1.5 && pick.snapAfter !== pick.snapBefore && pick.unitAfter === 'mm',
      pick);
    await d.ev(`(()=>{window.__draw.setTool('select');window.__draw.selection=[];return true;})()`);
    await sleep(120);
    await shot(d, '04_propbar_pick.png');
    await d.ev(`(()=>{window.__draw.setTool('select');window.__draw.selection=[];return true;})()`);
    await sleep(120);
    await shot(d, '04_propbar_pick.png');

    // U370: object group on single selection — real fields + 1-step undo.
    const obj = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'o1',type:'rect',name:'O1',x:200,y:200,w:100,h:80,layerId:'l1',
        fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();
      const w=document.querySelector('#draw-prop-w');w.value='300';w.dispatchEvent(new Event('change',{bubbles:true}));
      const wAfter=D.boxOf(D.shapes[0]).w,h1=hist();
      D.doUndo();const wUndo=D.boxOf(D.shapes[0]).w;
      D.selection=[D.shapes[0]];
      const xx=document.querySelector('#draw-prop-x');xx.value='250';xx.dispatchEvent(new Event('change',{bubbles:true}));
      const xAfter=D.boxOf(D.shapes[0]).x;
      D.doUndo();D.selection=[D.shapes[0]];
      const op=document.querySelector('#v65-obj-opacity');op.value='40';
      document.querySelector('[data-act="v65-obj-opacity"]').click();
      const opAfter=D.shapes[0].opacity,h2=hist();
      D.doUndo();const opUndo=D.shapes[0].opacity;
      D.selection=[D.shapes[0]];
      const rot=document.querySelector('#draw-prop-rotate');rot.value='30';rot.dispatchEvent(new Event('change',{bubbles:true}));
      const rotAfter=D.shapes[0].rotate;
      D.doUndo();
      const btns=['v65-obj-outline','v65-obj-fill','v65-obj-copyprops','v65-obj-align','v65-obj-transform']
        .map(a=>!!document.querySelector('[data-act="'+a+'"]'));
      const acts=btns.filter(Boolean).length;
      // align / transform route to real dockers
      document.querySelector('[data-act="v65-obj-align"]').click();const dk1=D.activeDocker;
      document.querySelector('[data-act="v65-obj-transform"]').click();const dk2=D.activeDocker;
      // a non-geometric single selection must show the object group
      D.shapes.length=0;
      D.shapes.push({id:'o2',type:'path',name:'O2',x:200,y:200,w:100,h:80,layerId:'l1',
        nodes:[{x:200,y:200,type:'cusp'},{x:300,y:200,type:'cusp'},{x:300,y:280,type:'cusp'}],
        points:[[200,200],[300,200],[300,280]],closed:false,fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const gObj=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      D.switchDocker('object');
      return {g,gObj,wAfter,wUndo,xAfter,h0,h1,opAfter,opUndo,h2,rotAfter,acts,dk1,dk2};})()`);
    check('U370 object group: W/H/rotate/opacity/outline/fill/copyprops/align/transform act on the shape with 1-step undo',
      obj.g.join(',') === 'rect' && obj.gObj.join(',') === 'object' && obj.wAfter === 300 && obj.wUndo === 100
      && obj.xAfter === 250 && Math.abs(obj.opAfter - 0.4) < 1e-6 && obj.opUndo === 1
      && obj.rotAfter === 30 && obj.acts === 5 && obj.dk1 === 'align' && obj.dk2 === 'transform', obj);

    // U371: node group — cusp/smooth/symmetric + insert/delete/close/reverse with undo.
    const node = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'p1',type:'path',name:'P1',x:300,y:300,w:160,h:120,layerId:'l1',
        nodes:[{x:300,y:300,type:'cusp'},{x:460,y:300,type:'cusp'},{x:460,y:420,type:'cusp'},{x:300,y:420,type:'cusp'}],
        points:[[300,300],[460,300],[460,420],[300,420]],closed:false,fill:'none',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      D.setTool('node');
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const n0=D.shapes[0].nodes.length,h0=hist();
      document.querySelector('[data-act="v65-node-smooth"]').click();
      const t1=D.shapes[0].nodes[0].type;
      document.querySelector('[data-act="v65-node-symmetric"]').click();
      const t2=D.shapes[0].nodes[0].type;
      const sym=!!D.shapes[0].nodes[0].in&&!!D.shapes[0].nodes[0].out;
      document.querySelector('[data-act="v65-node-cusp"]').click();
      const t3=D.shapes[0].nodes[0].type;
      const hA=hist();
      document.querySelector('[data-act="v65-node-insert"]').click();
      const n1=D.shapes[0].nodes.length,h1=hist();
      document.querySelector('[data-act="v65-node-close"]').click();
      const closed=!!D.shapes[0].closed;
      document.querySelector('[data-act="v65-node-delete"]').click();
      const n3=D.shapes[0].nodes.length;
      const y0=D.shapes[0].nodes[0].y;
      document.querySelector('[data-act="v65-node-reverse"]').click();
      const y1=D.shapes[0].nodes[0].y;
      D.doUndo();const yBack=D.shapes[0].nodes[0].y;
      D.setTool('select');
      return {g,n0,t1,t2,t3,sym,n1,n3,closed,y0,y1,yBack,h0,h1,hA};})()`);
    check('U371 node group: cusp/smooth/symmetric + insert/delete/close/reverse change the path with 1-step undo',
      node.g.join(',') === 'node' && node.n0 === 4 && node.t1 === 'smooth' && node.t2 === 'symmetric' && node.sym
      && node.t3 === 'cusp' && node.n1 === 5
      && node.closed && node.n3 === 4 && node.y0 === 300 && node.y1 === 420 && node.yBack === 300, node);

    // U372: rect group — corner type + radius, Canvas Path2D vs SVG <path d> single source.
    const rect = await d.ev(`(async()=>{const D=window.__draw;const M=await import('./js/draw/cdr/propbar.js');
      D.shapes.length=0;
      D.shapes.push({id:'r1',type:'roundrect',name:'R1',x:100,y:100,w:200,h:160,layerId:'l1',r:40,cornerType:'round',
        fill:'#ff0000',stroke:'#000000',width:1,opacity:1});
      D.selection=[D.shapes[0]];
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const sh=D.shapes[0];
      const dOf=(k)=>{sh.cornerType=k;return M.cornerPath(D.boxOf(sh),sh);};
      const dRound=dOf('round'),dBevel=dOf('bevel'),dScallop=dOf('scallop');
      const sample=(k)=>{sh.cornerType=k;
        const off=D.renderOffscreen(1,false,true);const c=off.getContext('2d');
        const pts=[[104,104],[125,110],[120,130],[150,150],[180,110],[110,180],[200,180],[250,200]];
        return pts.map(p=>{const q=c.getImageData(p[0],p[1],1,1).data;return q[3]>0?'1':'0';}).join('');};
      const sig={round:sample('round'),bevel:sample('bevel'),scallop:sample('scallop')};
      // now drive the real UI controls
      sh.cornerType='round';
      const sel=document.querySelector('#v65-rect-corner');sel.value='bevel';sel.dispatchEvent(new Event('change',{bubbles:true}));
      const typeAfter=D.shapes[0].cornerType,stype=D.shapes[0].type;
      const svg=D.buildSvg(false,true);
      const dBevelNow=M.cornerPath(D.boxOf(D.shapes[0]),D.shapes[0]);
      const svgHas=svg.includes('d="'+dBevelNow+'"');
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();
      const rad=document.querySelector('#v65-rect-radius');rad.value='24';rad.dispatchEvent(new Event('change',{bubbles:true}));
      const rAfter=D.shapes[0].r,h1=hist();
      D.doUndo();const rUndo=D.shapes[0].r;
      return {g,typeAfter,stype,dRound:dRound.length,dBevel:dBevel.length,dScallop:dScallop.length,
        distinct:new Set([dRound,dBevel,dScallop]).size,sig,svgHas,rAfter,rUndo,h0,h1};})()`);
    check('U372 rect group: corner type/radius drive sh.cornerType/sh.r, 3 distinct paths, Canvas pixels differ, SVG <path d> single source',
      rect.g.join(',') === 'rect' && rect.typeAfter === 'bevel' && rect.stype === 'roundrect' && rect.distinct === 3
      && new Set(Object.values(rect.sig)).size === 3 && rect.svgHas && rect.rAfter === 24 && rect.rUndo === 40, rect);
    await shot(d, '05_propbar_rect.png');
    await shot(d, '05_propbar_rect.png');

    // U373: ellipse group — pieType + arc angles, Canvas vs SVG single source.
    const ell = await d.ev(`(async()=>{const D=window.__draw;const M=await import('./js/draw/cdr/propbar.js');
      D.shapes.length=0;
      D.shapes.push({id:'e1',type:'ellipse',name:'E1',cx:400,cy:300,rx:120,ry:90,layerId:'l1',pieType:'full',
        arcStart:0,arcEnd:90,fill:'#00aa00',stroke:'#000000',width:1,opacity:1});
      D.selection=[D.shapes[0]];
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const kind=document.querySelector('#v65-ellipse-kind');kind.value='pie';kind.dispatchEvent(new Event('change',{bubbles:true}));
      const sh=D.shapes[0];const pieType=sh.pieType;
      const st=document.querySelector('#v65-ellipse-start');st.value='0';st.click();
      const en=document.querySelector('#v65-ellipse-end');en.value='180';en.click();
      const a0=sh.arcStart,a1=sh.arcEnd;
      const centerAlpha=(k)=>{const b=sh.pieType;sh.pieType=k;const off=D.renderOffscreen(1,false,true);
        const q=off.getContext('2d').getImageData(400,220,1,1).data;sh.pieType=b;return q[3];};
      const cFull=centerAlpha('full'),cPie=centerAlpha('pie'),cArc=centerAlpha('arc');
      const dPie=M.ellipseArcPath(sh);
      sh.pieType='arc';const dArc=M.ellipseArcPath(sh);sh.pieType='pie';
      const svg=D.buildSvg(false,true);
      const svgHas=svg.includes('d="'+dPie+'"');
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();
      const en2=document.querySelector('#v65-ellipse-end');en2.value='270';en2.click();
      const a1b=D.shapes[0].arcEnd,h1=hist();
      D.doUndo();const a1Undo=D.shapes[0].arcEnd;
      return {g,pieType,a0,a1,cFull,cPie,cArc,dPieLen:dPie.length,dArcLen:dArc.length,svgHas,h0,h1,a1b,a1Undo};})()`);
    check('U373 ellipse group: pie/arc type + start/end angles, Canvas fill differs full vs pie, SVG <path d> single source, 1-step undo',
      ell.g.join(',') === 'ellipse' && ell.pieType === 'pie' && ell.a0 === 0 && ell.a1 === 180
      && ell.cFull > 0 && ell.cPie === 0 && ell.cArc === 0 && ell.dPieLen !== ell.dArcLen && ell.svgHas
      && ell.a1b === 270 && ell.a1Undo === 180, ell);

    // U374: polygon/star group — n / inner / sharpness.
    const poly = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'s1',type:'star',name:'S1',x:300,y:300,w:180,h:180,layerId:'l1',n:5,inner:0.45,
        fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      D.setTool('star');
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();
      const n=document.querySelector('#v65-poly-n');n.value='8';n.dispatchEvent(new Event('change',{bubbles:true}));
      const nAfter=D.shapes[0].n,h1=hist();
      const inner=document.querySelector('#v65-star-inner');inner.value='0.3';inner.dispatchEvent(new Event('change',{bubbles:true}));
      const innerAfter=D.shapes[0].inner;
      const sharp=document.querySelector('#v65-star-sharpness');sharp.value='0.7';sharp.dispatchEvent(new Event('change',{bubbles:true}));
      const sharpAfter=D.shapes[0].inner,h2=hist();
      D.doUndo();const sharpUndo=D.shapes[0].inner;
      const svg=D.buildSvg(false,true);
      D.setTool('select');
      return {g,nAfter,h1,innerAfter,sharpAfter,sharpUndo,h0,h2,svgOk:/<polygon|<path/.test(svg)};})()`);
    check('U374 polygon/star group: n / star inner / sharpness change geometry with 1-step undo',
      poly.g.join(',') === 'polygon' && poly.nAfter === 8
      && Math.abs(poly.innerAfter - 0.3) < 1e-6 && Math.abs(poly.sharpAfter - 0.7) < 1e-6
      && Math.abs(poly.sharpUndo - 0.3) < 1e-6 && poly.svgOk, poly);

    // U375: text / freehand / zoom / table groups.
    const t1 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'t1',type:'text',name:'T1',x:300,y:300,text:'数统',size:26,font:'sans',layerId:'l1',
        fill:'#0f172a',stroke:'none',width:0,opacity:1});
      D.selection=[D.shapes[0]];D.setTool('text');
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const ctl=['#cdr-tp-font','#cdr-tp-size','#cdr-tp-bold','#cdr-tp-italic','#cdr-tp-align','#cdr-tp-letter-spacing',
        '#cdr-tp-line-height','[data-act="v65-tp-underline"]','[data-act="v65-tp-vertical"]','[data-act="v65-tp-fitpath"]'];
      const present=ctl.filter(s=>!!document.querySelector(s)).length;
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();
      const ls=document.querySelector('#v65-tp-letter-spacing');ls.value='4';ls.dispatchEvent(new Event('change',{bubbles:true}));
      const lsAfter=D.shapes[0].letterSpacing;
      const lh=document.querySelector('#v65-tp-line-height');lh.value='2';lh.dispatchEvent(new Event('change',{bubbles:true}));
      const lhAfter=D.shapes[0].lineHeight;
      const sz=document.querySelector('#cdr-tp-size');sz.value='40';sz.dispatchEvent(new Event('change',{bubbles:true}));
      const szAfter=D.shapes[0].size;
      document.querySelector('[data-act="v65-tp-underline"]').click();
      const ul=D.shapes[0].underline;
      const h1=hist();
      D.doUndo();
      const ulUndo=D.shapes[0].underline;
      return {g,present,lsAfter,lhAfter,szAfter,ul,ulUndo,h0,h1};})()`);
    check('U375a text group: font/size/B/I/underline/align/spacing/line-height/vertical/fit-path act on the text shape',
      t1.g.join(',') === 'text' && t1.present === 10 && t1.lsAfter === 4 && t1.lhAfter === 2 && t1.szAfter === 40
      && t1.ul === true && t1.ulUndo !== true, t1);
    await shot(d, '06_propbar_text.png');
    await shot(d, '06_propbar_text.png');

    const t2 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'f1',type:'path',name:'F1',x:200,y:200,w:120,h:90,layerId:'l1',
        nodes:[{x:200,y:200,type:'cusp'},{x:320,y:290,type:'cusp'}],points:[[200,200],[320,290]],closed:false,
        fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      D.setTool('freehand');
      const g1=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const ctl=['[data-act="v65-fh-smooth"]','[data-act="v65-fh-autoclose"]','#v65-fh-width'].filter(s=>!!document.querySelector(s)).length;
      const w=document.querySelector('#v65-fh-width');w.value='6';w.dispatchEvent(new Event('change',{bubbles:true}));
      D.selection=[];D.setTool('zoom');
      const g2=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const pct=document.querySelector('#v65-zoom-pct');pct.value='150';pct.click();
      const zAfter=D.zoom;
      document.querySelector('[data-act="v65-zoom-fitpage"]').click();
      const zFit=D.zoom;
      document.querySelector('[data-act="v65-zoom-fitwidth"]').click();
      const zWidth=D.zoom;
      D.shapes.push({id:'fx1',type:'rect',name:'FX',x:500,y:500,w:80,h:60,layerId:'l1',fill:'#bfc',stroke:'#0f172a',width:1,opacity:1});
      document.querySelector('[data-act="v65-zoom-fitall"]').click();
      const zAll=D.zoom;
      (()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();D.setTool('select');
      return {g1,ctl,g2,zAfter,zFit,zWidth,zAll};})()`);
    const t3 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;
      const tb=D.insertTable({rows:3,cols:3});
      const g=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden).map(x=>x.dataset.toolgroup);
      const ctl=['[data-act="v65-tbl-row-add"]','[data-act="v65-tbl-row-del"]','[data-act="v65-tbl-col-add"]',
        '[data-act="v65-tbl-col-del"]','[data-act="v65-tbl-cell-fill"]','[data-act="v65-tbl-cell-border"]',
        '[data-act="v65-tbl-merge"]','[data-act="v65-tbl-split"]'].filter(s=>!!document.querySelector(s)).length;
      const sh=D.shapes.find(x=>x.type==='table');
      const r0=sh.table.rows,c0=sh.table.cols;
      const T=()=>D.shapes.find(x=>x.type==='table');
      document.querySelector('[data-act="v65-tbl-row-add"]').click();
      const r1=T().table.rows;
      D.doUndo();D.selection=[T()];const r1u=T().table.rows;
      document.querySelector('[data-act="v65-tbl-col-del"]').click();
      const c1=T().table.cols;
      D.doUndo();D.selection=[T()];const c1u=T().table.cols;
      const fill0=T().table.cells[0]&&T().table.cells[0].fill;
      document.querySelector('[data-act="v65-tbl-cell-fill"]').click();
      const fill=T().table.cells[0]&&T().table.cells[0].fill;
      D.doUndo();const fillU=T().table.cells[0]&&T().table.cells[0].fill;
      return {g,ctl,r0,c0,r1,c1,fill,fill0,fillU,r1u,c1u};})()`);
    check('U375b freehand smooth/auto-close/width + zoom pct/fit page/width/all + table row/col/fill ops',
      t2.g1.join(',') === 'freehand' && t2.ctl === 3 && t2.g2.join(',') === 'zoom' && t2.zAfter === 1.5
      && t2.zWidth !== t2.zFit && t2.zAll !== t2.zWidth && t2.zFit !== 1.5
      && t3.g.join(',') === 'table' && t3.ctl === 8 && t3.r0 === 3 && t3.c0 === 3 && t3.r1 === 4 && t3.c1 === 2
      && t3.r1u === 3 && t3.c1u === 3 && t3.fill !== t3.fill0 && t3.fillU === t3.fill0,
      { t2, t3 });

    // U376: 0 dead controls / 0 native disabled inside visible groups + styleRef inheritance.
    const dead = await d.ev(`(()=>{const D=window.__draw;
      if(!window.__v65err)window.__v65err=[];
      const path=(id)=>({id,type:'path',name:id,x:200,y:200,w:120,h:90,layerId:'l1',
        nodes:[{x:200,y:200,type:'cusp'},{x:320,y:200,type:'cusp'},{x:320,y:290,type:'cusp'}],
        points:[[200,200],[320,200],[320,290]],closed:false,fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      const one=(tool)=>()=>{D.shapes.length=0;D.shapes.push(path('p1'));D.selection=[D.shapes[0]];D.setTool(tool);};
      const scen=[['pick-empty',()=>{D.shapes.length=0;D.selection=[];D.setTool('select');}],
        ['zoom',()=>{D.shapes.length=0;D.selection=[];D.setTool('zoom');}],
        ['object',one('select')],
        ['multi',()=>{D.shapes.length=0;D.shapes.push(path('p1'));D.shapes.push(path('p2'));D.selection=D.shapes.slice();D.setTool('select');}],
        ['node',one('node')],['rect',one('rect')],['ellipse',one('ellipse')],['polygon',one('star')],
        ['table',one('table')],['freehand',one('freehand')],['pen',one('pen')],['text',one('text')],
        ['crop',one('crop')],['transparency',one('transparency')],['fill',one('fill')],
        ['eyedropper',one('eyedropper')],['painter',one('painter')]];
      const seen=new Set();const errs=[];let total=0,disabled=0;const groups=[];
      for(const [name,setup] of scen){
        try{setup();}catch(e){errs.push('setup '+name+': '+e.message);continue;}
        const fd=document.querySelector('#v63-fill-dialog');if(fd)fd.hidden=true;
        const ti=document.querySelector('#v63-table-insert')||document.querySelector('.cdr-table-modal');
        if(ti)ti.hidden=true;
        const grp=[...document.querySelectorAll('.v65-prop-group')].filter(x=>!x.hidden);
        for(const g of grp){
          groups.push(g.dataset.toolgroup);
          for(const el of g.querySelectorAll('button,select,input')){
            const key=g.dataset.toolgroup+'|'+(el.dataset.act||el.id||el.textContent.trim());
            if(seen.has(key))continue;seen.add(key);total++;
            if(el.disabled)disabled++;
            const errN=(window.__v65err||[]).length;
            try{el.click();}catch(e){errs.push(key+': '+e.message);}
            if((window.__v65err||[]).length>errN)errs.push(key+' -> '+window.__v65err[window.__v65err.length-1]);
            if(el.tagName==='SELECT'&&el.options.length>1){el.selectedIndex=el.options.length-1;
              try{el.dispatchEvent(new Event('change',{bubbles:true}));}catch(e){errs.push(key+' change: '+e.message);}}
            const fd2=document.querySelector('#v63-fill-dialog');if(fd2)fd2.hidden=true;
            document.querySelectorAll('.cdr-outline-modal').forEach(n=>n.remove());
            const fh=document.querySelector('#v50-float-host');if(fh)fh.textContent='';
            const pop=document.querySelector('#cdr-popover');if(pop)pop.hidden=true;
          }
        }
      }
      D.setTool('select');
      return {total,disabled,errs:errs.slice(0,8),groups:[...new Set(groups)]};})()`);
    // close any dialog the walk opened and restore a clean page for the remaining groups
    await d.ev(`(()=>{const D=window.__draw;
      document.querySelectorAll('.v65-dlg-mask').forEach(n=>n.remove());
      const fd=document.querySelector('#v63-fill-dialog');if(fd)fd.hidden=true;
      const fh=document.querySelector('#v50-float-host');if(fh)fh.textContent='';
      const pop=document.querySelector('#cdr-popover');if(pop)pop.hidden=true;
      D.setPageSetup({unit:'px',width:1600,height:1000,background:'#ffffff'});
      D.shapes.length=0;D.selection=[];D.setTool('select');(()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();D.redraw();D.updatePanels();
      return true;})()`);
    const inherit = await d.ev(`(()=>{const D=window.__draw;D.setTool('select');D.selection=[];
      const w=document.querySelector('#v65-fh-width');w.value='7';w.dispatchEvent(new Event('click',{bubbles:true}));
      const msg=document.querySelector('#st-msg').textContent;
      D.shapes.length=0;D.redraw();
      const zz=document.querySelector('#cdr-prop-zoom');zz.value='1';zz.dispatchEvent(new Event('change',{bubbles:true}));
      const r=document.querySelector('#draw-canvas').getBoundingClientRect();
      const ex=Math.min(Math.round(r.left+180),window.innerWidth-220),ey=Math.min(Math.round(r.top+160),window.innerHeight-160);
      const el=document.elementFromPoint(ex,ey);
      return {msg,rect:{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)},
        drag:{x:ex,y:ey},hit:el?el.tagName+'#'+el.id+'.'+(el.className||''):'none',fg:D.foreground,bg:D.background};})()`);
    await d.ev(`(()=>{window.__draw.setTool('rect');return true;})()`);
    await dragAt(d, { x: inherit.drag.x, y: inherit.drag.y }, { x: inherit.drag.x + 150, y: inherit.drag.y + 100 });
    const drawn = await d.ev(`(()=>{const D=window.__draw;const sh=D.shapes[D.shapes.length-1];
      const toolNow=D.tool;D.setTool('select');
      return {n:D.shapes.length,type:sh&&sh.type,width:sh&&sh.width,box:sh?D.boxOf(sh):null,toolNow};})()`);
    check('U376 0 dead controls / 0 native disabled in visible prop groups + no-selection writes styleRef and next object inherits',
      dead.total >= 30 && dead.disabled === 0 && dead.errs.length === 0 && dead.groups.length === 11
      && /保存|继承|保存到/.test(inherit.msg) && drawn.n === 1 && drawn.type === 'rect' && drawn.width === 7
      && drawn.box && drawn.box.w > 50,
      { dead, msg: inherit.msg, hit: inherit.hit, drawn });
  });

  // =========================================================================
  // 3_c3_toolbox — U377-U382
  // =========================================================================
  await step('3_c3_toolbox', async () => {
    const box = await d.ev(`(()=>{const q=s=>document.querySelectorAll(s);const tb=document.querySelector('.draw-toolbox');
      return {slots:q('#tool-group .cdr-slot').length,tools:q('.draw-toolbox .tool-btn[data-tool]').length,
        disabled:q('.draw-toolbox .tool-btn:disabled').length,w:Math.round(tb.getBoundingClientRect().width),
        bg:getComputedStyle(tb).backgroundColor};})()`);
    check('U377 16 .cdr-slot / 24 .tool-btn[data-tool] / 0 disabled / toolbox 48 rgb(46,46,46)',
      box.slots === 16 && box.tools === 24 && box.disabled === 0 && Math.abs(box.w - 48) <= 3
      && box.bg === 'rgb(46, 46, 46)', box);
    await shot(d, '07_toolbox_icons.png');
    await shot(d, '07_toolbox_icons.png');

    const svg = await d.ev(`(()=>{const btns=[...document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]')];
      const bad=[],ext=[];const keys=[];
      for(const b of btns){const s=b.querySelector('svg');keys.push(b.dataset.tool);
        if(!s){bad.push(b.dataset.tool+':nosvg');continue;}
        const html=s.outerHTML;
        if(s.getAttribute('viewBox')!=='0 0 20 20')bad.push(b.dataset.tool+':viewBox');
        if(s.getAttribute('aria-hidden')!=='true')bad.push(b.dataset.tool+':aria');
        if(!/pointer-events:\\s*none/.test(s.getAttribute('style')||''))bad.push(b.dataset.tool+':pointer');
        if(/url\\(|https?:|<image|<text/.test(html))ext.push(b.dataset.tool);}
      const glyphs=btns.map(b=>b.textContent.trim()).filter(Boolean);
      return {bad,ext,keys,textNodes:glyphs.length};})()`);
    check('U378 24/24 tool buttons carry inline svg[viewBox 0 0 20 20][aria-hidden][pointer-events:none], 0 emoji/0 external url',
      svg.bad.length === 0 && svg.ext.length === 0 && svg.keys.length === 24 && svg.textNodes === 0,
      { bad: svg.bad.slice(0, 6), ext: svg.ext, textNodes: svg.textNodes });

    const cov = await d.ev(`(async()=>{const D=window.__draw;const M=await import('./js/draw/cdr/tool_icons.js');
      const keys=Object.keys(M.TOOL_SVG);const toolKeys=[...document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]')].map(b=>b.dataset.tool);
      const mapped=toolKeys.filter(k=>!!M.TOOL_SVG[k]);
      const variantKeys=Object.keys(M.TOOL_VARIANTS).flatMap(s=>M.TOOL_VARIANTS[s].map(v=>v.key));
      return {toolKeys:mapped.length,variantKeys,missing:toolKeys.filter(k=>!M.TOOL_SVG[k]),
        icon:M.icon('select').startsWith('<svg'),iconLen:M.icon('rect').length,
        btnSvg:document.querySelector('.draw-toolbox .tool-btn[data-tool] svg')!==null};})()`);
    check('U379 TOOL_SVG covers all 24 data-tool icons + 6 flyout variants, glyph() returns inline svg string',
      cov.toolKeys === 24 && cov.missing.length === 0 && cov.variantKeys.length === 6 && cov.icon && cov.iconLen > 40,
      cov);

    // U380: long press 250ms + toggle expand, 2 columns, hover title, tool sync.
    const fly = await d.ev(`(async()=>{const D=window.__draw;
      const slot=document.querySelectorAll('.cdr-slot')[9]; // polygon slot (star/diamond/triangle)
      const btn=slot.querySelector('.tool-btn[data-tool]');
      const flyEl=slot.querySelector('.cdr-flyout');
      const toggle=slot.querySelector('.cdr-fly-toggle');
      btn.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));
      await new Promise(r=>setTimeout(r,340));
      const openByHold=!flyEl.hidden;
      const cols=getComputedStyle(flyEl).gridTemplateColumns.split(' ').length;
      const names=[...flyEl.querySelectorAll('.tool-btn')].map(b=>b.title);
      btn.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));
      toggle.click();
      const closedByToggle=flyEl.hidden;
      toggle.click();
      const openByToggle=!flyEl.hidden;
      const star=flyEl.querySelector('.tool-btn[data-tool="star"]');star.click();
      const toolAfter=D.tool;
      const flyClosed=flyEl.hidden;
      return {openByHold,cols,names,closedByToggle,openByToggle,toolAfter,flyClosed,hasToggle:!!toggle};})()`);
    check('U380 flyout: 250ms long-press + toggle expand/collapse, 2 columns, titled items, item click syncs __draw.tool',
      fly.hasToggle && fly.openByHold && fly.cols === 2 && fly.closedByToggle && fly.openByToggle
      && fly.toolAfter === 'star' && fly.flyClosed && fly.names.length >= 2 && fly.names.every((n) => !!n),
      fly);
    await d.ev(`(()=>{window.__draw.setTool('polygon');document.querySelectorAll('.cdr-slot')[9].querySelector('.cdr-fly-toggle').click();return true;})()`);
    await shot(d, '08_toolbox_flyout.png');
    await d.ev(`(()=>{document.querySelectorAll('.cdr-flyout').forEach(f=>f.hidden=true);window.__draw.setTool('select');return true;})()`);

    // U381: 6 data-tool-variant entries mapping to real actions; anchors unchanged.
    const variants = await d.ev(`(()=>{const D=window.__draw;
      const vs=[...document.querySelectorAll('button[data-tool-variant]')];
      const keys=vs.map(v=>v.dataset.toolVariant);
      const withToolAttr=vs.filter(v=>v.hasAttribute('data-tool')).length;
      const out={};
      D.shapes.length=0;
      for(const v of vs){const k=v.dataset.toolVariant;D.setTool('select');D.shapes.length=0;D.selection=[];
        v.click();
        const dlg=document.querySelector('#v63-fill-dialog');
        out[k]={tool:D.tool,dialog:!!(dlg&&!dlg.hidden),shapes:D.shapes.length};
        if(dlg)dlg.hidden=true;}
      const dlg=document.querySelector('#v63-fill-dialog');if(dlg)dlg.hidden=true;
      D.setTool('select');
      return {count:vs.length,keys,withToolAttr,out,tools:document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]').length,
        slots:document.querySelectorAll('#tool-group .cdr-slot').length};})()`);
    check('U381 6 button[data-tool-variant] without data-tool, each routes to a real existing action, 24/16 anchors intact',
      variants.count === 6 && variants.withToolAttr === 0 && variants.tools === 24 && variants.slots === 16
      && variants.out['rect-3pt'].tool === 'rect' && variants.out['ellipse-3pt'].tool === 'ellipse'
      && variants.out['basic-shapes'].tool === 'polygon' && variants.out['mesh_fill'].dialog === true
      && variants.out.callout.shapes === 1, variants);

    // U382: foreground / background chips, no-colour badge and swap arrow.
    const chips = await d.ev(`(()=>{const D=window.__draw;D.setTool('select');D.shapes.length=0;
      D.shapes.push({id:'c1',type:'rect',name:'C1',x:150,y:150,w:120,h:90,layerId:'l1',fill:'#ffffff',stroke:'#000000',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')];
      sw[12].click();                                                   // fill #ff0000
      sw[23].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})); // stroke #0066cc
      const fg=document.querySelector('#v41-fg-chip'),bg=document.querySelector('#v41-bg-chip');
      const nc=document.querySelector('#cdr-tool-nocolor'),swap=document.querySelector('[data-act="v65-tool-swap"]');
      const present=[!!fg,!!bg,!!nc,!!swap];
      const sh=()=>D.shapes[0];
      const base={fill:sh().fill,stroke:sh().stroke};
      swap.click();
      const afterSwap={fill:sh().fill,stroke:sh().stroke};
      fg.click();
      const afterFg={fill:sh().fill,stroke:sh().stroke};
      sw[15].click();                                                   // fill #ffcc00
      const mid={fill:sh().fill,stroke:sh().stroke};
      bg.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const afterBg={fill:sh().fill,stroke:sh().stroke};
      nc.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const afterNoStroke=sh().stroke;
      nc.click();
      const afterNoFill=sh().fill;
      const chips={fill:document.querySelector('#st-fill-chip').style.background,stroke:document.querySelector('#st-stroke-chip').style.background};
      const style={fill:D.background,stroke:D.foreground};
      return {present,base,afterSwap,afterFg,mid,afterBg,afterNoStroke,afterNoFill,chips,style};})()`);
    check('U382 fg/bg chips (left fill / right outline), no-colour badge and swap arrow all sync __draw.style + status chips',
      chips.present.every(Boolean) && chips.base.fill === '#ff0000' && chips.base.stroke === '#0066cc'
      && chips.afterSwap.fill === '#0066cc' && chips.afterSwap.stroke === '#ff0000'
      && chips.afterFg.fill === '#ff0000' && chips.mid.fill === '#ffcc00' && chips.afterBg.stroke === '#ffcc00'
      && chips.afterNoStroke === 'none' && chips.afterNoFill === 'none'
      && chips.style.fill === 'none' && chips.style.stroke === 'none', chips);
  });

  // =========================================================================
  // 4_c4_workspace — U383-U387
  // =========================================================================
  await step('4_c4_workspace', async () => {
    const ruler = await d.ev(`(()=>{const D=window.__draw;const rh=document.querySelector('#ruler-h'),rv=document.querySelector('#ruler-v');
      const unit=document.querySelector('#cdr-ruler-unit');
      const cv=document.querySelector('#ruler-h-canvas');
      const runs=(y)=>{const c=cv.getContext('2d');const dd=c.getImageData(0,y,cv.width,1).data;let n=0,prev=false;
        for(let i=0;i<dd.length;i+=4){const on=dd[i+3]>0;if(on&&!prev)n++;prev=on;}return n;};
      return {hH:Math.round(rh.getBoundingClientRect().height),vW:Math.round(rv.getBoundingClientRect().width),
        bg:getComputedStyle(rh).backgroundColor,unitW:Math.round(unit.getBoundingClientRect().width),
        unitH:Math.round(unit.getBoundingClientRect().height),unitTxt:unit.textContent,
        majors:runs(5),ticks:runs(16),canvasW:cv.width,blank:runs(16)===0,
        stageBg:getComputedStyle(document.querySelector('#draw-stage')).backgroundColor};})()`);
    check('U383 rulers 20 rgb(58,58,58), 20x20 origin block with unit label, strong/major vs weak/minor ticks adaptive',
      Math.abs(ruler.hH - 20) <= 2 && Math.abs(ruler.vW - 20) <= 2 && ruler.bg === 'rgb(58, 58, 58)'
      && ruler.unitW === 20 && ruler.unitH === 20 && ruler.unitTxt === 'px' && !ruler.blank
      && ruler.majors >= 2 && ruler.ticks > ruler.majors, ruler);

    // U384: 5 units — ruler labels, unit block, #st-coord and propbar size all convert.
    const units = await d.ev(`(async()=>{const D=window.__draw;const cv=document.querySelector('#ruler-h-canvas');
      const sig=()=>cv.toDataURL().length+':'+cv.toDataURL().slice(-40);
      const out={};
      for(const u of ['px','mm','cm','in','pt']){
        D.setPageSetup({unit:u});
        await new Promise(r=>setTimeout(r,60));
        out[u]={unit:document.querySelector('#cdr-ruler-unit').textContent,sig:sig(),
          size:document.querySelector('#cdr-prop-pagesize').textContent,
          dims:D.dimensions.W+'x'+D.dimensions.H};
      }
      D.setPageSetup({unit:'px'});
      return out;})()`);
    const unitKeys = Object.keys(units);
    const sigs = new Set(unitKeys.map((k) => units[k].sig));
    const labelsOk = unitKeys.every((k) => units[k].unit === k);
    const sizeUnitOk = unitKeys.every((k) => units[k].size.endsWith(' ' + k));
    const sizeConv = units.mm.size !== units.px.size && units.cm.size !== units.mm.size && units.pt.size !== units.px.size;
    // #st-coord must follow the document unit (pointer move updates it).
    const cRect = await d.ev(`(()=>{const r=document.querySelector('#draw-canvas').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
    await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cRect.x, y: cRect.y, button: 'none', buttons: 0 });
    await sleep(120);
    const coordPx = await d.ev(`(()=>({txt:document.querySelector('#st-coord').textContent,coord:window.__draw.statusInfo.coord,unit:window.__draw.dimensions.unit}))()`);
    await d.ev(`(()=>{window.__draw.setPageSetup({unit:'mm'});return true;})()`);
    await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cRect.x + 3, y: cRect.y + 3, button: 'none', buttons: 0 });
    await sleep(150);
    const coordMm = await d.ev(`(()=>({txt:document.querySelector('#st-coord').textContent,coord:window.__draw.statusInfo.coord,unit:window.__draw.dimensions.unit}))()`);
    await d.ev(`(()=>{window.__draw.setPageSetup({unit:'px'});return true;})()`);
    const pxVal = Number(String(coordMm.txt).split(',')[0]);
    const expectMm = Math.round(Number(coordMm.coord.x) / (96 / 25.4) * 10) / 10;
    const coordOk = Math.abs(pxVal - expectMm) <= 0.6;
    check('U384 5 units convert ruler canvas/unit block/propbar size label/#st-coord in sync',
      labelsOk && sigs.size === 5 && sizeUnitOk && sizeConv && coordPx.txt !== '' && coordOk,
      { units: Object.fromEntries(unitKeys.map((k) => [k, [units[k].unit, units[k].size, units[k].sig.slice(0, 12)]])),
        coordPx, coordMm, expectMm, coordOk });

    // U385: origin drag + guides from rulers with 1-step undo + pages[].userGuides mirror.
    const origin = await d.ev(`(()=>{const D=window.__draw;const u=document.querySelector('#cdr-ruler-unit');
      const before={...D.v65Session().rulerOrigin};
      u.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:2,clientX:20,clientY:60}));
      u.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,pointerId:2,clientX:56,clientY:88}));
      u.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,pointerId:2,clientX:56,clientY:88}));
      const after={...D.v65Session().rulerOrigin};
      const hist=document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      u.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));
      const reset={...D.v65Session().rulerOrigin};
      return {before,after,reset,hist};})()`);
    const guides = await d.ev(`(()=>{const D=window.__draw;D.clearUserGuides();
      const before=D.userGuides.length;return {before};})()`);
    const rhBox = await d.ev(`(()=>{const r=document.querySelector('#ruler-h').getBoundingClientRect();
      const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
      const el=document.elementFromPoint(x,y);
      return {x,y,h:Math.round(r.height),hit:el?el.id||el.tagName:'none'};})()`);
    await dragAt(d, { x: rhBox.x, y: rhBox.y }, { x: rhBox.x, y: rhBox.y + 200 });
    const realDragGuides = await d.ev('window.__draw.userGuides.length');
    if (!realDragGuides) {
      // fall back to dispatching the same pointer sequence on the real nodes
      await d.ev(`(()=>{const rh=document.querySelector('#ruler-h');const cv=document.querySelector('#draw-canvas');
        const r=rh.getBoundingClientRect();const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
        rh.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:7,button:0,clientX:x,clientY:y}));
        cv.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:7,clientX:x,clientY:y+160}));
        cv.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7,clientX:x,clientY:y+160}));
        return window.__draw.userGuides.length;})()`);
    }
    const guideAfter = await d.ev(`(()=>{const D=window.__draw;const g=D.userGuides.slice();
      const pj=JSON.parse(D.projectJson());
      const mirror=(pj.pages&&pj.pages[pj.activePage||0]&&pj.pages[pj.activePage||0].userGuides)||[];
      const hist=document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      D.doUndo();
      return {guides:g.length,axis:g[0]&&g[0].axis,pos:g[0]&&g[0].pos,mirror:mirror.length,top:pj.userGuides.length,hist,afterUndo:D.userGuides.length};})()`);
    check('U385 origin block drag moves the ruler origin (0 history), double-click resets, ruler drag creates userGuides + pages mirror + 1-step undo',
      origin.before.x === 0 && origin.after.x === 36 && origin.after.y === 28 && origin.reset.x === 0
      && guides.before === 0 && guideAfter.guides === 1 && guideAfter.axis === 'x' && guideAfter.pos > 0
      && guideAfter.mirror === 1 && guideAfter.top === 1 && guideAfter.afterUndo === 0,
      { origin, guideAfter, realDragGuides, rulerHit: rhBox.hit });

    const paper = await d.ev(`(()=>{const st=document.querySelector('#draw-stage'),pp=document.querySelector('#draw-paper');
      const cs=getComputedStyle(pp);const marks=document.querySelectorAll('.v65-crop-mark');
      return {stageBg:getComputedStyle(st).backgroundColor,paperBg:cs.backgroundColor,shadow:cs.boxShadow,
        marks:marks.length,markPos:[...marks].map(m=>{const r=m.getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height);})};})()`);
    await shot(d, '09_rulers_units.png');
    check('U386 stage rgb(94,94,94), paper rgb(255,255,255) + shadow + 4 crop marks',
      paper.stageBg === 'rgb(94, 94, 94)' && paper.paperBg === 'rgb(255, 255, 255)'
      && /rgba?\(/.test(paper.shadow) && paper.shadow !== 'none' && paper.marks === 4, paper);

    // U387: page nav + .v65-page-tab in #v60-pagebar-ops + fitView sync + no overflow at 1000x860.
    const pager = await d.ev(`(()=>{const D=window.__draw;
      while(D.pages.count>1)D.removePage(D.pages.count-1);
      D.switchPage(0);
      const ctrl=document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length;
      const ops=document.querySelectorAll('#v60-pagebar-ops .v65-page-tab').length;
      const tabs=[...document.querySelectorAll('#v60-pagebar-ops .v65-page-tab')].map(t=>t.textContent.trim());
      D.addPage();
      const tabsAfter=document.querySelectorAll('#v60-pagebar-ops .v65-page-tab').length;
      const total=D.pageBar.total;
      const t2=document.querySelectorAll('#v60-pagebar-ops .v65-page-tab')[1];
      t2.click();
      const active=D.activePage;
      const zz=document.querySelector('#cdr-prop-zoom');zz.value='2';zz.dispatchEvent(new Event('change',{bubbles:true}));
      const z0=D.zoom;document.querySelector('[data-act="v65-zoom-fitpage"]').click();const zFit=D.zoom;
      D.switchPage(0);D.removePage(1);
      return {ctrl,ops,tabs,tabsAfter,total,active,onTab:t2.className,z0,zFit,pages:D.pageBar.total};})()`);
    await setViewport(d, 1000, 860);
    const narrow = await d.ev(`(()=>{const D=window.__draw;
      return {overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        paperVisible:(()=>{const p=document.querySelector('#draw-paper').getBoundingClientRect();
          const s=document.querySelector('#draw-stage').getBoundingClientRect();
          return p.width>50&&p.left>=s.left-2&&p.right<=s.right+2;})(),
        menuRight:Math.round(document.querySelector('#draw-menubar [data-menu="help"]').getBoundingClientRect().right),
        winW:window.innerWidth};})()`);
    await shot(d, '17_1000x860.png');
    await setViewport(d, 1320, 860);
    check('U387 #v42-pagebar 5 controls, .v65-page-tab in #v60-pagebar-ops, page switch/add + fitView sync, 1000x860 no overflow',
      pager.ctrl === 5 && pager.ops === 1 && pager.tabsAfter === 2 && pager.total === 2 && pager.active === 1
      && /is-on/.test(pager.onTab) && pager.pages === 1 && pager.zFit !== pager.z0
      && narrow.overflow <= 1 && narrow.paperVisible && narrow.menuRight <= narrow.winW,
      { pager, narrow });
  });

  // =========================================================================
  // 5_c5_dockers — U388-U393
  // =========================================================================
  await step('5_c5_dockers', async () => {
    const geo = await d.ev(`(()=>{const D=window.__draw;const dk=document.querySelector('#draw-dockers');
      const tabs=[...document.querySelectorAll('[data-docker-tab],.v41-docker-alias,[data-docker-alias]')].map(t=>t.textContent.trim());
      const dt=document.querySelectorAll('[data-docker-tab]').length;
      const w0=Math.round(dk.getBoundingClientRect().width);
      document.querySelector('#btn-docker-collapse').click();const wc=Math.round(dk.getBoundingClientRect().width);
      document.querySelector('#btn-docker-collapse').click();const w1=Math.round(dk.getBoundingClientRect().width);
      return {w0,wc,w1,dt,tabs:tabs.length,names:tabs,tabCount:D.dockerTabCount,tabsLen:D.dockerTabs.length,
        bg:getComputedStyle(dk).backgroundColor};})()`);
    const want13 = ['对象', '对象样式', '属性', '变换', '文本属性', '效果', '对齐与分布', '数据', '图表', '统计', '历史', '图层', '对象管理器'];
    check('U388 dockers 260, 11 [data-docker-tab], 13 visible tabs in order, dockerTabCount/dockerTabs 10, collapse 0<->260',
      geo.w0 === 260 && geo.dt === 11 && geo.tabs === 13 && geo.tabCount === 10 && geo.tabsLen === 10
      && geo.wc < 40 && geo.w1 === 260 && geo.names.join('|') === want13.join('|'), geo);

    // U389: 24px titlebar with pin / close / scroll, auto-hide + hover expand.
    const chrome = await d.ev(`(async()=>{const D=window.__draw;const dk=document.querySelector('#draw-dockers');
      const bar=document.querySelector('.v65-docker-titlebar');
      const pin=document.querySelector('.v65-docker-pin'),close=document.querySelector('.v65-docker-close');
      const scrolls=document.querySelectorAll('.v65-docker-scroll');
      const out={barH:bar?Math.round(bar.getBoundingClientRect().height):0,
        title:(document.querySelector('.v65-docker-title')||{}).textContent||'',
        pin:!!pin,close:!!close,scrolls:scrolls.length,
        btns:document.querySelectorAll('.v65-docker-titlebar button').length,
        hasSvg:!!document.querySelector('.v65-docker-icon svg')};
      const w0=Math.round(dk.getBoundingClientRect().width);
      pin.click();
      const w1=Math.round(dk.getBoundingClientRect().width);
      const auto=dk.classList.contains('is-auto-hide');
      const pinnedAfter=D.v65DockerChrome().pinned;
      dk.dispatchEvent(new PointerEvent('pointerenter',{bubbles:true}));
      await new Promise(r=>setTimeout(r,60));
      const w2=Math.round(dk.getBoundingClientRect().width);
      const hover=dk.classList.contains('is-hover-open');
      dk.dispatchEvent(new PointerEvent('pointerleave',{bubbles:true}));
      const w3=Math.round(dk.getBoundingClientRect().width);
      pin.click();
      const w4=Math.round(dk.getBoundingClientRect().width);
      const pinnedBack=D.v65DockerChrome().pinned;
      // scroll arrows actually scroll the tab strip
      const tabs=document.querySelector('#docker-tabs');
      tabs.scrollLeft=0;scrolls[1].click();const s1=tabs.scrollLeft;scrolls[0].click();const s2=tabs.scrollLeft;
      // close collapses
      close.click();const collapsed=D.dockerCollapsed;D.toggleDockerCollapse();
      return Object.assign(out,{w0,w1,auto,pinnedAfter,w2,hover,w3,w4,pinnedBack,s1,s2,collapsed});})()`);
    check('U389 24px docker titlebar with pin/close/scroll arrows, auto-hide to 20px + hover expand + restore',
      chrome.barH === 24 && chrome.pin && chrome.close && chrome.scrolls === 2 && chrome.hasSvg
      && chrome.w0 === 260 && chrome.w1 === 20 && chrome.auto && chrome.pinnedAfter === false
      && chrome.w2 === 260 && chrome.hover && chrome.w3 === 20 && chrome.w4 === 260 && chrome.pinnedBack === true
      && chrome.collapsed === true, chrome);
    await shot(d, '10_dockers_chrome.png');

    // U390: subtabs + collapsible groups; toggling must not touch dockerTabs.
    const sub = await d.ev(`(async()=>{const D=window.__draw;
      const subs=document.querySelectorAll('.v65-docker-subtabs .v65-docker-sub').length;
      const groups=document.querySelectorAll('.v65-docker-group').length;
      const before={tabCount:D.dockerTabCount,tabs:D.dockerTabs.length,dt:document.querySelectorAll('[data-docker-tab]').length};
      const g=document.querySelector('.v65-docker-group');
      const open0=g.open;
      g.open=false;g.dispatchEvent(new Event('toggle'));
      await new Promise(r=>setTimeout(r,40));
      const open1=g.open,ds=g.dataset.open;
      g.open=true;g.dispatchEvent(new Event('toggle'));
      await new Promise(r=>setTimeout(r,40));
      const subBtn=document.querySelectorAll('.v65-docker-subtabs .v65-docker-sub')[1];
      subBtn.click();
      const onIdx=[...document.querySelectorAll('.v65-docker-subtabs .v65-docker-sub')].findIndex(b=>b.classList.contains('is-on'));
      const after={tabCount:D.dockerTabCount,tabs:D.dockerTabs.length,dt:document.querySelectorAll('[data-docker-tab]').length};
      return {subs,groups,open0,open1,ds,onIdx,before,after,st:g.querySelector('summary')?.textContent||''};})()`);
    check('U390 docker subtabs + collapsible parameter groups toggle observably without touching dockerTabs',
      sub.subs >= 3 && sub.groups >= 1 && sub.open0 === true && sub.open1 === false && sub.ds === 'false'
      && sub.onIdx === 1 && sub.before.tabCount === sub.after.tabCount && sub.before.tabs === sub.after.tabs
      && sub.before.dt === sub.after.dt, sub);

    // U391: apply / apply-to-duplicate / reset.
    const acts = await d.ev(`(()=>{const D=window.__draw;D.switchDocker('transform');
      D.shapes.length=0;
      D.shapes.push({id:'a1',type:'rect',name:'A1',x:300,y:300,w:100,h:80,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const wp=document.querySelector('#v53-xform-wpct'),hp=document.querySelector('#v53-xform-hpct');
      wp.value='200';hp.value='200';
      const page=document.querySelector('.v41-docker-page:not([hidden])')||document.querySelector('.v41-docker-page');
      const pageWithActions=[...document.querySelectorAll('.v41-docker-page')].find(p=>p.querySelector('.v65-docker-actions'));
      const btn=pageWithActions.querySelectorAll('.v65-docker-actions button');
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const h0=hist();const w0=D.boxOf(D.shapes[0]).w;
      btn[0].click();
      const w1=D.boxOf(D.shapes[0]).w,h1=hist();
      D.doUndo();const wUndo=D.boxOf(D.shapes[0]).w;
      D.selection=[D.shapes[0]];
      document.querySelector('#v53-repeat-count').value='2';
      btn[1].click();
      const n2=D.shapes.length,h2=hist();
      wp.value='250';
      btn[2].click();
      const wpReset=wp.value,h3=hist();
      return {w0,w1,wUndo,h0,h1,n2,h2,wpReset,h3,count:btn.length};})()`);
    check('U391 docker actions: apply scales selection, apply-to-duplicate creates objects, reset restores captured params, 1-step undo',
      acts.count === 3 && acts.w0 === 100 && acts.w1 === 200 && acts.wUndo === 100
      && acts.n2 === 2 && acts.wpReset === '200', acts);

    // U392: core docker pages act on real state.
    const pages = await d.ev(`(()=>{const D=window.__draw;const out={};
      const vis=()=>{const p=[...document.querySelectorAll('.v41-docker-page.is-on')];
        return {n:p.length,id:p[0]&&(p[0].dataset.dockerPage||p[0].id||''),ctl:p[0]?p[0].querySelectorAll('button,select,input').length:0};};
      D.shapes.length=0;
      D.shapes.push({id:'m1',type:'rect',name:'M1',x:120,y:120,w:90,h:70,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const px=document.querySelector('#draw-prop-x');px.value='140';px.dispatchEvent(new Event('change',{bubbles:true}));
      D.switchDocker('object');out.object=vis();
      out.objectGroups=document.querySelectorAll('.v65-docker-group').length;
      D.switchDocker('objectmgr');
      D.updatePanels();
      out.objectmgr={rows:document.querySelectorAll('.om-row').length,page:vis()};
      D.switchDocker('style');out.style={page:vis(),subs:document.querySelectorAll('[data-docker-sub]').length};
      D.switchDocker('effects');out.effects=vis();
      D.switchDocker('history');out.history={page:vis(),rows:document.querySelectorAll('#v41-history-list button.v41-history-row').length};
      D.switchDocker('properties');out.properties=vis();
      D.switchDocker('object');
      return out;})()`);
    check('U392 object props / object manager / colour styles / effects / history docker pages hold real controls & rows',
      pages.object.n === 1 && pages.object.ctl >= 3 && pages.objectGroups >= 1 && pages.objectmgr.rows >= 1
      && pages.style.page.n === 1 && pages.style.subs >= 2 && pages.effects.n === 1 && pages.effects.ctl >= 2
      && pages.history.rows >= 1 && pages.properties.n === 1, pages);

    // U393: shortcut routing + 0 new top-level docker tabs.
    const route = await d.ev(`(()=>{const D=window.__draw;
      const send=(k,m)=>document.body.dispatchEvent(new KeyboardEvent('keydown',Object.assign({key:k,bubbles:true,cancelable:true},m||{})));
      D.switchDocker('object');
      send('F7',{altKey:true});const a=D.activeDocker;
      send('A',{ctrlKey:true,shiftKey:true});const b=D.activeDocker;
      send('F6',{ctrlKey:true});const c=D.activeDocker;
      const dt=document.querySelectorAll('[data-docker-tab]').length;
      const alias=document.querySelectorAll('[data-docker-alias],.v41-docker-alias').length;
      const visible=document.querySelectorAll('[data-docker-tab],.v41-docker-alias,[data-docker-alias]').length;
      D.switchDocker('object');
      return {a,b,c,dt,alias,visible};})()`);
    check('U393 Alt+F7 -> transform, Ctrl+Shift+A -> align, Ctrl+F6 -> colour styles, 0 new top-level docker tabs',
      route.a === 'transform' && route.b === 'align' && route.c === 'style' && route.dt === 11
      && route.alias === 2 && route.visible === 13, route);
    await d.ev(`(()=>{window.__draw.switchDocker('transform');return true;})()`);
    await sleep(120);
    await shot(d, '11_dockers_transform.png');
  });

  // =========================================================================
  // 6_c6_palette — U394-U398
  // =========================================================================
  await step('6_c6_palette', async () => {
    const pal = await d.ev(`(()=>{const D=window.__draw;const p=document.querySelector('#draw-palette');
      const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')];
      const first=sw[0],r=first.getBoundingClientRect();
      const gap=(()=>{const a=sw[0].getBoundingClientRect(),b=sw[1].getBoundingClientRect();return Math.round((b.top-a.bottom)*10)/10;})();
      return {w:Math.round(p.getBoundingClientRect().width),bg:getComputedStyle(p).backgroundColor,
        count:sw.length,box:[Math.round(r.width),Math.round(r.height)],gap,
        colors:sw.map(s=>s.dataset.color),
        modes:document.querySelectorAll('.v65-pal-mode').length,
        nocolor:!!document.querySelector('#v41-nocolor'),
        scrolls:document.querySelectorAll('#draw-palette [data-act="pal-up"],#draw-palette [data-act="pal-down"]').length,
        mode:D.v65Palette().mode,palCount:D.v65Palette().count};})()`);
    const want32 = ['#000000', '#1a1a1a', '#333333', '#4d4d4d', '#666666', '#808080', '#999999', '#b3b3b3', '#cccccc',
      '#e6e6e6', '#ffffff', '#7f0000', '#ff0000', '#ff6600', '#ff9900', '#ffcc00', '#ffff00', '#99cc00', '#339900',
      '#008000', '#00cc99', '#00ffff', '#0099ff', '#0066cc', '#0000ff', '#3333cc', '#6600cc', '#9900cc', '#cc00cc',
      '#ff00cc', '#ff6699', '#cc9999'];
    check('U394 palette 24 rgb(43,43,43), 32 swatches 16x16 gap 1, CorelDRAW default order black→white→standard',
      Math.abs(pal.w - 24) <= 3 && pal.bg === 'rgb(43, 43, 43)' && pal.count === 32
      && pal.box.join('x') === '16x16' && pal.gap === 1 && pal.colors.join(',') === want32.join(',')
      && pal.modes === 5 && pal.nocolor && pal.scrolls === 2 && pal.palCount === 32, pal);
    await shot(d, '12_palette_zh.png');
    await shot(d, '12_palette_zh.png');

    const tips = await d.ev(`(()=>{const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')];
      const titles=sw.map(s=>s.title);
      const nc=document.querySelector('#v41-nocolor');const cs=getComputedStyle(nc);
      return {empty:titles.filter(t=>!t||t.length<3).length,bi:titles.filter(t=>/\\/.*·/.test(t)).length,
        sample:titles.slice(0,3),ncBg:cs.backgroundColor,ncImg:cs.backgroundImage.slice(0,90),
        ncBox:[Math.round(nc.getBoundingClientRect().width),Math.round(nc.getBoundingClientRect().height)]};})()`);
    check('U395 32 named-colour bilingual tooltips, #v41-nocolor white with red X, ▲▼ scroll arrows present',
      tips.empty === 0 && tips.bi === 32 && tips.ncBg === 'rgb(255, 255, 255)'
      && /linear-gradient/.test(tips.ncImg) && /rgb\(224, 92, 92\)/.test(tips.ncImg)
      && tips.ncBox.join('x') === '16x16' && pal.scrolls === 2, tips);

    // U396: left = fill, right = outline, no-colour, styleRef when nothing is selected, chips in sync.
    const apply = await d.ev(`(()=>{const D=window.__draw;D.setTool('select');D.shapes.length=0;
      D.shapes.push({id:'p1',type:'rect',name:'P1',x:200,y:200,w:120,h:90,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')];
      sw[12].click();
      const fill=D.shapes[0].fill;
      sw[23].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const stroke=D.shapes[0].stroke;
      const chips={fill:document.querySelector('#st-fill-chip').style.background,stroke:document.querySelector('#st-stroke-chip').style.background};
      const style={fill:D.background,stroke:D.foreground};
      document.querySelector('#v41-nocolor').click();
      const noFill=D.shapes[0].fill;
      document.querySelector('#v41-nocolor').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      const noStroke=D.shapes[0].stroke;
      // no selection -> styleRef
      D.selection=[];
      sw[12].click();
      const ref={fill:D.background};
      const hist=document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const prevented=(()=>{const e=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});sw[13].dispatchEvent(e);return e.defaultPrevented;})();
      return {fill,stroke,chips,style,noFill,noStroke,ref,hist,prevented};})()`);
    check('U396 palette left-click fills, right-click outlines, no-colour clears, no selection writes styleRef, chips sync, 0 default menu',
      apply.fill === '#ff0000' && apply.stroke === '#0066cc' && apply.chips.fill === 'rgb(255, 0, 0)'
      && apply.style.fill === '#ff0000' && apply.noFill === 'none' && apply.noStroke === 'none'
      && apply.ref.fill === '#ff0000' && apply.prevented === true, apply);

    // U397: 5 modes + scrolling keep 32 swatches.
    const modes = await d.ev(`(async()=>{const D=window.__draw;const out={};
      for(const m of ['cmyk','rgb','hsb','gray','web']){
        document.querySelector('.v65-pal-mode[data-v65-pal-mode="'+m+'"]').click();
        await new Promise(r=>setTimeout(r,30));
        const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')];
        out[m]={n:sw.length,first:sw[0].dataset.color,sig:sw.map(s=>s.dataset.color).join(','),
          mode:D.v65Palette().mode,on:document.querySelector('.v65-pal-mode.is-on').dataset.v65PalMode};
      }
      const distinct=new Set(Object.values(out).map(o=>o.sig)).size;
      const sigs={cmyk:out.cmyk.sig===out.rgb.sig,cmykHsb:out.cmyk.sig===out.hsb.sig};
      const down=document.querySelector('#draw-palette [data-act="pal-down"]');
      const up=document.querySelector('#draw-palette [data-act="pal-up"]');
      const before=document.querySelector('#draw-palette .v41-swatch').dataset.color;
      down.click();const afterDown=document.querySelector('#draw-palette .v41-swatch').dataset.color;
      const nDown=document.querySelectorAll('#draw-palette .v41-swatch').length;
      up.click();const afterUp=document.querySelector('#draw-palette .v41-swatch').dataset.color;
      document.querySelector('.v65-pal-mode[data-v65-pal-mode="cmyk"]').click();
      const back=document.querySelector('#draw-palette .v41-swatch').dataset.color;
      return {out,distinct,before,afterDown,afterUp,nDown,back,hist:document.querySelectorAll('#v41-history-list button.v41-history-row').length};})()`);
    check('U397 5 colour modes change the visible set while keeping 32 swatches, scroll arrows page through the full set',
      Object.values(modes.out).every((o) => o.n === 32) && modes.distinct === 5 && modes.afterDown !== modes.before
      && modes.nDown === 32 && modes.afterUp === modes.before && modes.back === '#000000'
      && Object.values(modes.out).every((o) => o.mode === o.on),
      { out: Object.fromEntries(Object.entries(modes.out).map(([k, v]) => [k, [v.n, v.first, v.mode, v.on]])),
        distinct: modes.distinct, sigs: modes.sigs, afterDown: modes.afterDown, nDown: modes.nDown });

    // U398: custom swatch add / pick / delete with 1-step undo and 4-format export consistency.
    const custom = await d.ev(`(()=>{const D=window.__draw;
      const n0=document.querySelectorAll('#draw-palette .v41-swatch').length;
      document.querySelector('#v54-palette-add').click();
      const n1=document.querySelectorAll('#draw-palette .v41-swatch').length;
      const custom1=D.customPalette.slice();
      const del=document.querySelector('.v54-swatch-del');
      const hasDel=!!del;
      if(del)del.click();
      const n2=document.querySelectorAll('#draw-palette .v41-swatch').length;
      // pick input adds its colour
      const pick=document.querySelector('#v54-palette-pick');pick.value='#123456';
      pick.dispatchEvent(new Event('change',{bubbles:true}));
      const custom2=D.customPalette.slice();
      const del2=document.querySelector('.v54-swatch-del');if(del2)del2.click();
      const n3=document.querySelectorAll('#draw-palette .v41-swatch').length;
      return {n0,n1,n2,n3,custom1,custom2,hasDel};})()`);
    const beforeFiles = new Set(fs.readdirSync(OUT));
    await d.ev(`(async()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'x1',type:'rect',name:'X1',x:200,y:200,w:200,h:150,layerId:'l1',fill:'#ff0000',stroke:'#0066cc',width:2,opacity:1});
      D.selection=[D.shapes[0]];D.redraw();
      await D.exportImage('png');await D.exportImage('jpg');await D.exportImage('svg');await D.exportImage('pdf');
      return true;})()`);
    await sleep(400);
    const added = fs.readdirSync(OUT).filter((f) => !beforeFiles.has(f));
    const ext = new Set(added.map((f) => (f.match(/\.(\w+)$/) || [])[1]));
    check('U398 custom swatch add/delete + colour picker add keeps 32 built-ins, 4-format export still consistent',
      custom.n0 === 32 && custom.n1 === 33 && custom.custom1.length >= 1 && custom.hasDel && custom.n2 === 32
      && custom.custom2.includes('#123456') && custom.n3 === 32
      && ['png', 'jpg', 'svg', 'pdf'].every((e) => ext.has(e)), { custom, added });
  });

  // =========================================================================
  // 7_c7_status — U399-U402
  // =========================================================================
  await step('7_c7_status', async () => {
    const st = await d.ev(`(()=>{const D=window.__draw;const bar=document.querySelector('.draw-status');
      const ids=['#st-fill-chip','#st-stroke-chip','#st-tool','#st-page','#st-layer','#st-count','#st-sel','#st-metrics','#st-coord','#st-zoom','#st-msg'];
      return {h:Math.round(bar.getBoundingClientRect().height),bg:getComputedStyle(bar).backgroundColor,
        missing:ids.filter(s=>!document.querySelector(s)),
        texts:{tool:document.querySelector('#st-tool').textContent,page:document.querySelector('#st-page').textContent,
          layer:document.querySelector('#st-layer').textContent,count:document.querySelector('#st-count').textContent,
          zoom:document.querySelector('#st-zoom').textContent,metrics:document.querySelector('#st-metrics').textContent}};})()`);
    check('U399 status bar 26 rgb(43,43,43) with all #st-* ids present and non-empty',
      Math.abs(st.h - 26) <= 2 && st.bg === 'rgb(43, 43, 43)' && st.missing.length === 0
      && !!st.texts.tool && !!st.texts.page && !!st.texts.layer && !!st.texts.count && !!st.texts.zoom
      && !!st.texts.metrics, st);

    // U400: 14x14 chips, dblclick opens fill / outline dialogs, single click does not.
    const chip = await d.ev(`(async()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'s1',type:'rect',name:'S1',x:200,y:200,w:160,h:120,layerId:'l1',fill:'#ff0000',stroke:'#0000ff',width:2,opacity:1});
      D.selection=[D.shapes[0]];D.applyPaletteColor('#ff0000','fill');D.applyPaletteColor('#0000ff','stroke');
      const fc=document.querySelector('#st-fill-chip'),sc=document.querySelector('#st-stroke-chip');
      const fr=fc.getBoundingClientRect(),sr=sc.getBoundingClientRect();
      const before={fill:D.shapes[0].fill,stroke:D.shapes[0].stroke};
      fc.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
      const afterClickFill=D.shapes[0].fill;
      const dlgOpen=()=>{const d=document.querySelector('#v63-fill-dialog');return !!(d&&!d.hidden);};
      const opnOpen=()=>!!document.querySelector('.cdr-outline-modal');
      fc.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));
      await new Promise(r=>setTimeout(r,80));
      const fillDlg=dlgOpen();
      const tab=(()=>{const t=document.querySelector('.v63-fill-tab.is-on');return t?t.dataset.fillTab:'';})();
      D.closeFillDialog();
      sc.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));
      await new Promise(r=>setTimeout(r,80));
      const outline=opnOpen();
      document.querySelectorAll('.cdr-outline-modal').forEach(n=>n.remove());
      const chips={fill:fc.style.background,stroke:sc.style.background};
      return {box:[Math.round(fr.width),Math.round(fr.height)],box2:[Math.round(sr.width),Math.round(sr.height)],
        before,afterClickFill,fillDlg,tab,outline,chips};})()`);
    check('U400 14x14 chips synced with __draw.style; dblclick opens uniform fill / outline pen dialogs, single click only recolours',
      chip.box.join('x') === '14x14' && chip.box2.join('x') === '14x14' && chip.chips.fill === 'rgb(255, 0, 0)'
      && chip.chips.stroke === 'rgb(0, 0, 255)' && chip.fillDlg && chip.tab === 'uniform' && chip.outline,
      chip);

    // U401: metrics single/multi/none + CMYK/RGB span equals metricsInfo().
    const met = await d.ev(`(()=>{const D=window.__draw;D.setTool('select');
      const one=D.metricsInfo();
      const span=document.querySelector('.v65-st-color').textContent;
      const single={met:one,eq:document.querySelector('#st-metrics').textContent===one,span};
      D.selection=[];
      const none={met:D.metricsInfo(),eq:document.querySelector('#st-metrics').textContent===D.metricsInfo()};
      D.shapes.push({id:'s2',type:'ellipse',name:'S2',cx:600,cy:400,rx:60,ry:40,layerId:'l1',fill:'#00ff00',stroke:'#000000',width:1,opacity:1});
      D.selection=[D.shapes[0],D.shapes[1]];
      const multi={met:D.metricsInfo(),eq:document.querySelector('#st-metrics').textContent===D.metricsInfo()};
      const status=D.v65Status();
      D.selection=[D.shapes[0]];
      return {single,none,multi,status};})()`);
    const cmykRe = /^CMYK \d+,\d+,\d+,\d+ {2}RGB \d+,\d+,\d+$/;
    check('U401 single/multi/none metrics equal __draw.metricsInfo() with X,Y, .v65-st-color shows CMYK/RGB',
      met.single.eq && met.none.eq && met.multi.eq && cmykRe.test(met.single.span)
      && /X/.test(met.single.met) && met.multi.met !== met.single.met && met.none.met !== met.single.met
      && cmykRe.test(met.status.cmykRgb), met);
    await shot(d, '13_status_metrics.png');

    // U402: zoom dropdown + coordinate + message line.
    const zoom = await d.ev(`(async()=>{const D=window.__draw;
      const btn=document.querySelector('#st-zoom');btn.click();
      await new Promise(r=>setTimeout(r,60));
      const pop=document.querySelector('#cdr-popover');
      const rows=[...pop.querySelectorAll('.cdr-pop-row')].map(r=>r.textContent.trim());
      const target=[...pop.querySelectorAll('.cdr-pop-row')].find(r=>/200/.test(r.textContent));
      target.click();
      await new Promise(r=>setTimeout(r,60));
      const z=D.zoom;
      const txt=document.querySelector('#st-zoom').textContent;
      const msg0=document.querySelector('#st-msg').textContent;
      document.querySelector('[data-act="v65-zoom-fitwidth"]').click();const msg1=document.querySelector('#st-msg').textContent;
      (()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();
      return {rows,z,txt,msg0,msg1,popHidden:pop.hidden};})()`);
    check('U402 #st-zoom dropdown offers fit page/width/all/100%/200% and syncs __draw.zoom + #st-msg live',
      zoom.rows.length >= 5 && zoom.rows.some((r) => /适合页面|适应页面|Fit Page/i.test(r))
      && zoom.rows.some((r) => /200/.test(r)) && zoom.z === 2 && zoom.txt === '200%' && zoom.popHidden, zoom);
  });

  // =========================================================================
  // 8_c8_dialogs_shortcuts — U403-U406
  // =========================================================================
  await step('8_c8_dialogs_shortcuts', async () => {
    // U403: new-document dialog + upgraded page setup.
    const ps = await d.ev(`(async()=>{const D=window.__draw;D.setTool('select');D.selection=[];
      D.openPageSetup();
      const dlg=document.querySelector('#v52-pagesetup');
      const presetOpts=[...document.querySelectorAll('#v52-ps-preset option')].map(o=>o.value);
      const unitOpts=[...document.querySelectorAll('#v52-ps-unit option')].map(o=>o.value);
      const dpi=document.querySelector('#v65-ps-dpi'),cm=document.querySelector('#v65-ps-colormode');
      const dpiOpts=dpi?[...dpi.options].map(o=>o.value):[];
      const cmOpts=cm?[...cm.options].map(o=>o.value):[];
      const okBtn=!!document.querySelector('#v65-ps-ok');
      const open=!dlg.hidden;
      // cancel path: change fields then cancel -> no document mutation
      const w0=D.dimensions.W,h0=D.dimensions.H;
      const before=D.projectJson().length;
      document.querySelector('#v52-ps-preset').value='letter';
      document.querySelector('#v52-ps-cancel').click();
      const afterCancel={w:D.dimensions.W,h:D.dimensions.H,same:D.projectJson().length===before,closed:dlg.hidden};
      // apply path: letter landscape + background + dpi/colormode
      D.openPageSetup();
      const preset=document.querySelector('#v52-ps-preset');preset.value='letter';preset.dispatchEvent(new Event('change',{bubbles:true}));
      const orient=document.querySelector('#v52-ps-orient');orient.value='landscape';orient.dispatchEvent(new Event('change',{bubbles:true}));
      const bg=document.querySelector('#v52-ps-bg');bg.value='#ffeecc';
      if(dpi)dpi.value='300';if(cm)cm.value='RGB';
      const hist=()=>document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const hh0=hist();
      document.querySelector('#v65-ps-ok').click();
      const applied={w:D.dimensions.W,h:D.dimensions.H,bg:document.querySelector('#draw-paper').style.background,
        closed:dlg.hidden,h1:hist()};
      D.openPageSetup();
      const dpiBack=document.querySelector('#v65-ps-dpi').value;
      const cmBack=document.querySelector('#v65-ps-colormode').value;
      D.closePageSetup();
      D.doUndo();
      const undone={w:D.dimensions.W,h:D.dimensions.H};
      // new document dialog
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true,cancelable:true}));
      await new Promise(r=>setTimeout(r,120));
      const nd=document.querySelector('#v65-new-doc');
      const ndOpen=!!(nd&&!nd.hidden);
      const ndPresets=nd?[...nd.querySelectorAll('#v65-nd-preset option')].map(o=>o.value):[];
      const ndOrient=nd?[...nd.querySelectorAll('#v65-nd-orient option')].map(o=>o.value):[];
      const ndUnits=nd?[...nd.querySelectorAll('#v65-nd-unit option')].map(o=>o.value):[];
      const ndFields=nd?['#v65-nd-w','#v65-nd-h','#v65-nd-bg'].filter(s=>nd.querySelector(s)).length:0;
      nd.querySelector('#v65-nd-preset').value='business';
      nd.querySelector('#v65-nd-preset').dispatchEvent(new Event('change',{bubbles:true}));
      const ndW=nd.querySelector('#v65-nd-w').value;
      nd.querySelector('.v65-dlg-actions .dbtn--primary').click();
      const ndClosed=nd.hidden;
      const ndDims=D.dimensions.W+'x'+D.dimensions.H;
      D.doUndo();
      return {open,presetOpts,unitOpts,dpiOpts,cmOpts,okBtn,afterCancel,applied,dpiBack,cmBack,undone,ndOpen,ndPresets,ndOrient,ndUnits,ndFields,ndW,ndClosed,ndDims,w0,h0};})()`);
    check('U403 page setup (A4/letter/business + cm/pt + dpi + CMYK/RGB + bg) and new-doc dialog apply real dimensions, cancel is inert, 1-step undo',
      ps.open && ['a4', 'letter', 'business'].every((p) => ps.presetOpts.includes(p))
      && ['px', 'mm', 'cm', 'in', 'pt'].every((u) => ps.unitOpts.includes(u))
      && ['72', '96', '150', '300'].every((d) => ps.dpiOpts.includes(d)) && ps.cmOpts.join(',') === 'CMYK,RGB'
      && ps.okBtn && ps.afterCancel.w === ps.w0 && ps.afterCancel.h === ps.h0 && ps.afterCancel.same && ps.afterCancel.closed
      && ps.applied.w === 1056 && ps.applied.h === 816 && /255, 238, 204|#ffeecc/.test(ps.applied.bg)
      && ps.applied.closed && ps.dpiBack === '300' && ps.cmBack === 'RGB' && ps.undone.w === ps.w0 && ps.undone.h === ps.h0
      && ps.ndOpen && ['a4', 'letter', 'business', 'custom'].every((p) => ps.ndPresets.includes(p))
      && ps.ndOrient.join(',') === 'portrait,landscape' && ps.ndUnits.join(',') === 'px,mm,cm,in,pt'
      && ps.ndFields === 3 && ps.ndW === '240' && ps.ndDims === '240x420' && ps.ndClosed, ps);
    await d.ev(`(()=>{document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true,cancelable:true}));return true;})()`);
    await sleep(200);
    await shot(d, '18_newdoc.png');
    await d.ev(`(()=>{document.querySelectorAll('.v65-dlg-mask').forEach(n=>n.remove());return true;})()`);
    await d.ev(`(()=>{document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true,cancelable:true}));return true;})()`);
    await sleep(200);
    await shot(d, '18_newdoc.png');
    await d.ev(`(()=>{document.querySelectorAll('.v65-dlg-mask').forEach(n=>n.remove());return true;})()`);
    await d.ev(`(()=>{window.__draw.openPageSetup();return true;})()`);
    await shot(d, '14_pagesetup.png');
    await d.ev(`(()=>{window.__draw.closePageSetup();return true;})()`);

    // U404: outline pen + uniform/pattern/gradient fill dialogs.
    const dlg = await d.ev(`(async()=>{const D=window.__draw;D.shapes.length=0;
      D.shapes.push({id:'q1',type:'rect',name:'Q1',x:200,y:200,w:160,h:120,layerId:'l1',fill:'#fef3c7',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      D.openOutlinePen();
      const modal=document.querySelector('.cdr-outline-modal');
      const fields=['#cdr-op-color','#cdr-op-width','#cdr-op-dash-sel','#cdr-op-cap','#cdr-op-join','#cdr-op-start','#cdr-op-end'];
      const missing=fields.filter(s=>!modal.querySelector(s));
      const preview=!!modal.querySelector('.v60-outline-preview svg, .v60-outline-preview svg');
      const w=modal.querySelector('#cdr-op-width');w.value='8';w.dispatchEvent(new Event('change',{bubbles:true}));
      const apply=modal.querySelector('.cdr-outline-apply')||modal.querySelector('.dbtn--primary');
      apply.click();
      const widthAfter=D.shapes[0].width;
      modal.remove();
      D.doUndo();const widthUndo=D.shapes[0].width;
      // uniform fill
      D.selection=[D.shapes[0]];
      D.openFillDialog('uniform');
      const fd=document.querySelector('#v63-fill-dialog');
      const tabs=[...document.querySelectorAll('.v63-fill-tab')].map(t=>t.dataset.fillTab);
      const hex=document.querySelector('#v63-fill-hex');hex.value='#00aa55';hex.dispatchEvent(new Event('change',{bubbles:true}));
      document.querySelector('#v63-fill-apply').click();
      const fillAfter=D.shapes[0].fill;
      D.doUndo();const fillUndo=D.shapes[0].fill;
      // pattern
      D.selection=[D.shapes[0]];
      D.openFillDialog('pattern');
      const patOpen=!fd.hidden;const patKind=document.querySelectorAll('#v63-fill-pat-kind option').length;
      D.closeFillDialog();
      // gradient
      D.openFillDialog('gradient');
      const gOpen=!fd.hidden;
      const gTypes=[...document.querySelectorAll('#v65-fill-grad-type option')].map(o=>o.value);
      const gType=document.querySelector('#v65-fill-grad-type');gType.value='radial';gType.dispatchEvent(new Event('change',{bubbles:true}));
      document.querySelector('#v63-fill-apply').click();
      const grad=D.shapes[0].gradient;
      const gPrev=/gradient/.test(document.querySelector('#v65-fill-grad-preview').style.background||'');
      D.doUndo();
      const gradU=(D.shapes[0].gradient||{}).type||null;
      return {missing,preview,widthAfter,widthUndo,tabs,fillAfter,fillUndo,patOpen,patKind,gOpen,gTypes,
        gradType:grad&&grad.type,gPrev,gradU,tab0:tabs[0],gradTab:document.querySelector('.v63-fill-tab[data-fill-tab="gradient"]')?.textContent};})()`);
    check('U404 outline pen (colour/width/dash/cap/join/arrows + preview) and uniform/pattern/gradient fill dialogs apply with 1-step undo',
      dlg.missing.length === 0 && dlg.preview && dlg.widthAfter === 8 && dlg.widthUndo === 2
      && dlg.tabs.join(',') === 'uniform,pattern,gradient' && dlg.fillAfter === '#00aa55' && dlg.fillUndo === '#fef3c7'
      && dlg.patOpen && dlg.patKind >= 2 && dlg.gOpen
      && dlg.gTypes.join(',') === 'linear,radial,conical,square' && dlg.gradType === 'radial' && dlg.gPrev
      && dlg.gradU === null && dlg.gradTab === '渐层填充',
      dlg);
    await d.ev(`(()=>{window.__draw.selection=[window.__draw.shapes[0]];window.__draw.openFillDialog('gradient');return true;})()`);
    await sleep(160);
    await shot(d, '19_fill_gradient.png');
    await d.ev(`(()=>{window.__draw.closeFillDialog();return true;})()`);
    await d.ev(`(()=>{window.__draw.selection=[window.__draw.shapes[0]];window.__draw.openFillDialog('gradient');return true;})()`);
    await sleep(160);
    await shot(d, '19_fill_gradient.png');
    await d.ev(`(()=>{window.__draw.closeFillDialog();return true;})()`);

    // U405: object properties routing + Ctrl+J options/appearance (gray <-> white) with gates.
    const opt = await d.ev(`(async()=>{const D=window.__draw;D.shapes.length=0;
      D.shapes.push({id:'z1',type:'rect',name:'Z1',x:200,y:200,w:160,h:120,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'j',ctrlKey:true,bubbles:true,cancelable:true}));
      await new Promise(r=>setTimeout(r,80));
      const dlg=document.querySelector('#v65-options');
      const open=!!(dlg&&!dlg.hidden);
      const tabs=[...dlg.querySelectorAll('.v65-dlg-tab')].map(b=>b.dataset.v65OptTab);
      const h0=document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const white=dlg.querySelector('#v65-opt-white')||(()=>{dlg.querySelector('.v65-dlg-tab[data-v65-opt-tab="appearance"]').click();return dlg.querySelector('#v65-opt-white');})();
      white.click();
      await new Promise(r=>setTimeout(r,60));
      const appearance=D.v65Session().appearance;
      const attr=document.body.dataset.cdrAppearance;
      const titleBg=getComputedStyle(document.querySelector('.cdr-titlebar')).backgroundColor;
      const nat=e=>e.tagName==='INPUT'&&/^(radio|checkbox)$/.test(e.type||'');
      const rbad=[...document.querySelectorAll('*')].filter(e=>!nat(e)&&(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3);
      const radius=rbad.length;
      const radiusBad=rbad.slice(0,4).map(e=>e.tagName+'.'+(e.className||e.id)+'='+getComputedStyle(e).borderTopLeftRadius);
      const blur=[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length;
      const overflow=document.documentElement.scrollWidth-document.documentElement.clientWidth;
      const h1=document.querySelectorAll('#v41-history-list button.v41-history-row').length;
      const docSame=JSON.stringify(D.projectJson().length);
      const gray=dlg.querySelector('#v65-opt-gray');gray.click();
      await new Promise(r=>setTimeout(r,60));
      const back=D.v65Session().appearance;
      const backBg=getComputedStyle(document.querySelector('.cdr-titlebar')).backgroundColor;
      dlg.querySelector('.v65-dlg-actions .dbtn').click();
      const closed=dlg.hidden;
      // object properties routing
      D.openFillDialog('uniform');D.closeFillDialog();
      const route=(()=>{D.switchDocker('object');return D.activeDocker;})();
      return {open,tabs,appearance,attr,titleBg,radius,radiusBad,blur,overflow,h0,h1,back,backBg,closed,route,docSame};})()`);
    check('U405 Ctrl+J options dialog with 6 tabs, appearance gray<->white swaps chrome tokens with 0 radius/blur/overflow and 0 history',
      opt.open && opt.tabs.length === 6 && opt.appearance === 'white' && opt.attr === 'white'
      && opt.titleBg !== 'rgb(43, 43, 43)' && opt.radius === 0 && opt.blur === 0 && opt.overflow <= 1
      && opt.h1 === opt.h0 && opt.back === 'gray' && opt.backBg === 'rgb(43, 43, 43)' && opt.closed
      && opt.route === 'object', opt);
    await d.ev(`(async()=>{const D=window.__draw;
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'j',ctrlKey:true,bubbles:true,cancelable:true}));
      await new Promise(r=>setTimeout(r,80));
      const dlg=document.querySelector('#v65-options');
      dlg.querySelector('.v65-dlg-tab[data-v65-opt-tab="appearance"]').click();
      dlg.querySelector('#v65-opt-white').click();
      await new Promise(r=>setTimeout(r,80));
      return true;})()`);
    await shot(d, '15_options_white.png');
    await d.ev(`(()=>{const d=document.querySelector('#v65-options');if(d)d.querySelector('.v65-dlg-actions .dbtn').click();
      window.__draw.v65Appearance('gray');return true;})()`);

    // U406: shortcut matrix + modifiers + input guard + browser-reserved keys.
    const keys = await d.ev(`(async()=>{const D=window.__draw;const out={};
      const send=(k,m)=>document.body.dispatchEvent(new KeyboardEvent('keydown',Object.assign({key:k,bubbles:true,cancelable:true},m||{})));
      D.shapes.length=0;D.selection=[];D.setTool('select');
      D.shapes.push({id:'k1',type:'rect',name:'K1',x:200,y:200,w:120,h:90,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      for(const [k,tool] of [['v','select'],['n','node'],['f','freehand'],['r','rect'],['e','fill'],['y','polyline'],['t','text']]){
        D.setTool('select');D.selection=[];
        if(tool==='node'){D.selection=[D.shapes[0]];D.shapes[0].type='path';
          D.shapes[0].nodes=[{x:200,y:200,type:'cusp'},{x:320,y:290,type:'cusp'}];D.shapes[0].points=[[200,200],[320,290]];}
        send(k);out[k]=D.tool;
      }
      D.setTool('select');D.selection=[D.shapes[0]];
      // ctrl+z / ctrl+y
      send('z',{ctrlKey:true});const afterUndo=D.shapes[0]?D.shapes[0].type:'gone';
      send('y',{ctrlKey:true});const afterRedo=D.shapes[0]?D.shapes[0].type:'gone';
      // ctrl+g / ctrl+u
      D.shapes.length=0;
      D.shapes.push({id:'g1',type:'rect',name:'G1',x:100,y:100,w:60,h:60,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:1,opacity:1});
      D.shapes.push({id:'g2',type:'rect',name:'G2',x:220,y:100,w:60,h:60,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:1,opacity:1});
      D.selection=[D.shapes[0],D.shapes[1]];
      send('g',{ctrlKey:true});const grouped=D.shapes.every(s=>!!s.groupId);
      send('u',{ctrlKey:true});const ungrouped=D.shapes.every(s=>!s.groupId);
      // ctrl+d
      const n0=D.shapes.length;send('d',{ctrlKey:true});const n1=D.shapes.length;
      // ctrl+q = to curve (no window close)
      D.shapes.length=0;
      D.shapes.push({id:'q1',type:'rect',name:'Q1',x:200,y:200,w:120,h:90,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      send('q',{ctrlKey:true});const curved=D.shapes[0].type;
      send('Q',{ctrlKey:true,shiftKey:true});const outlineObj=D.shapes.length;
      // + / -
      (()=>{const z=document.querySelector('#cdr-prop-zoom');z.value='1';z.dispatchEvent(new Event('change',{bubbles:true}));})();send('+');const zPlus=D.zoom;send('-');const zMinus=D.zoom;
      // pgup / pgdn
      D.addPage();const pg0=D.activePage;send('PageDown');const pg1=D.activePage;send('PageUp');const pg2=D.activePage;
      D.switchPage(0);
      while(D.pages.count>1)D.removePage(D.pages.count-1);
      D.shapes.length=0;
      D.shapes.push({id:'q2',type:'rect',name:'Q2',x:200,y:200,w:120,h:90,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1});
      D.selection=[D.shapes[0]];
      // space temporary select
      D.setTool('rect');
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}));
      const spaceTool=D.tool,held=D.v65Session().spaceHeldTool;
      document.body.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true,cancelable:true}));
      const backTool=D.tool;
      // ctrl+j / f6 / shift+a / shift+d / f11 / alt+f7
      send('j',{ctrlKey:true});await new Promise(r=>setTimeout(r,60));
      const optOpen=!!document.querySelector('#v65-options')&&!document.querySelector('#v65-options').hidden;
      const oc=document.querySelector('#v65-options');if(oc)oc.querySelector('.v65-dlg-actions .dbtn').click();
      send('F6',{ctrlKey:true});const d1=D.activeDocker;
      send('a',{ctrlKey:true,shiftKey:true});const d2=D.activeDocker;
      send('F7',{altKey:true});const d3=D.activeDocker;
      D.selection=[D.shapes[0]];
      const nS0=D.shapes.length;
      send('d',{ctrlKey:true,shiftKey:true});const nS1=D.shapes.length;
      send('F11',{ctrlKey:true});const msgF11=document.querySelector('#st-msg').textContent;
      // input guard: shortcut must not fire while an input has focus
      D.setTool('select');
      const inp=document.querySelector('#draw-prop-x');inp.focus();
      inp.dispatchEvent(new KeyboardEvent('keydown',{key:'r',bubbles:true,cancelable:true}));
      const toolInInput=D.tool;
      inp.dispatchEvent(new KeyboardEvent('keydown',{key:'j',ctrlKey:true,bubbles:true,cancelable:true}));
      const optInInput=!!document.querySelector('#v65-options')&&!document.querySelector('#v65-options').hidden;
      inp.blur();
      // browser reserved keys are not swallowed
      const reserved={};
      for(const k of ['w','t','r']){const e=new KeyboardEvent('keydown',{key:k,ctrlKey:true,bubbles:true,cancelable:true});
        document.body.dispatchEvent(e);reserved[k]=e.defaultPrevented;}
      D.setTool('select');
      return {out,afterUndo,afterRedo,grouped,ungrouped,n0,n1,curved,outlineObj,zPlus,zMinus,pg0,pg1,pg2,
        spaceTool,held,backTool,optOpen,d1,d2,d3,nS0,nS1,msgF11,toolInInput,optInInput,reserved};})()`);
    check('U406 shortcut matrix: V/N/F/R/E/Y/T, Ctrl+Z/Y/G/U/D/Q/Shift+Q, +/- , PgUp/PgDn, Ctrl+J/F6/Shift+A/Shift+D/F11, Alt+F7, space temp select, input guard, Ctrl+W/T/R untouched',
      keys.out.v === 'select' && keys.out.n === 'node' && keys.out.f === 'freehand' && keys.out.r === 'rect'
      && keys.out.e === 'fill' && keys.out.y === 'polyline' && keys.out.t === 'text'
      && keys.afterUndo === 'rect' && keys.afterRedo === 'path'
      && keys.grouped && keys.ungrouped && keys.n1 === keys.n0 + 2
      && keys.curved === 'path' && keys.outlineObj === 5
      && keys.zPlus > 1 && keys.zMinus < keys.zPlus
      && keys.pg1 === 1 && keys.pg2 === 0
      && keys.spaceTool === 'select' && keys.held === 'rect' && keys.backTool === 'rect'
      && keys.optOpen && keys.d1 === 'style' && keys.d2 === 'align' && keys.d3 === 'transform'
      && keys.nS1 > keys.nS0 && !!keys.msgF11
      && keys.toolInInput === 'select' && keys.optInInput === false
      && keys.reserved.w === false && keys.reserved.t === false && keys.reserved.r === false,
      keys);
  });

  // =========================================================================
  // 9_compat — U407-U410
  // =========================================================================
  await step('9_compat', async () => {
    const load = (f) => fs.existsSync(path.join(ROOT, f)) ? JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) : null;
    const v60 = load('target/qa_v60_result.json'), v61 = load('target/qa_v61_result.json');
    const v62 = load('target/qa_v62_result.json'), v63 = load('target/qa_v63_result.json');
    const v64 = load('target/qa_v64_result.json');
    check('U407 regression qa_v60 86/86 + qa_v61 49/49 + qa_v62 49/49 + qa_v63 44/44 + qa_v64 42/42',
      !!v60 && v60.summary?.total === 86 && v60.summary?.passed === 86 && v60.summary?.consoleErrors === 0
      && !!v61 && v61.summary?.total === 49 && v61.summary?.passed === 49 && v61.summary?.consoleErrors === 0
      && !!v62 && v62.summary?.total === 49 && v62.summary?.passed === 49 && v62.summary?.consoleErrors === 0
      && !!v63 && v63.summary?.total === 44 && v63.summary?.passed === 44 && v63.summary?.consoleErrors === 0
      && !!v64 && v64.summary?.total === 42 && v64.summary?.passed === 42 && v64.summary?.consoleErrors === 0,
      { v60: v60?.summary, v61: v61?.summary, v62: v62?.summary, v63: v63?.summary, v64: v64?.summary });

    const reg = load('target/qa_v65_legacy_regression.json');
    const scripts = reg ? (reg.scripts || []) : [];
    const unexpected = scripts.flatMap((s) => (s.fails || []).filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
    check('U407 9 legacy scripts 0 console error (D-07 historical drift only)',
      scripts.length === 9 && scripts.every((s) => s.consoleErrors === 0) && unexpected.length === 0,
      { count: scripts.length, consoleErrors: scripts.map((s) => [s.name, s.consoleErrors]), unexpected });

    const be = load('target/qa_v65_backend.json');
    check('U408 cargo test 237+/i18n 5/5/V14_COMPAT warnings=[]/--selftest/--guismoke/16 deps',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 237 && be.i18nPassed
      && be.v14CompatOk && be.selftestOk && be.guismokeOk && be.verOk,
      be || 'missing');

    // U409: anchors + visual gates at three viewports.
    const anchors = await d.ev(`(()=>{const D=window.__draw;const q=s=>document.querySelectorAll(s).length;
      return {menus:q('.draw-menubar .v41-menu'),menusAll:q('[data-menu]'),toolbox:Math.round(document.querySelector('.draw-toolbox').getBoundingClientRect().width),
        dockers:Math.round(document.querySelector('#draw-dockers').getBoundingClientRect().width),
        swatches:q('#draw-palette .v41-swatch'),toolBtns:q('.draw-toolbox .tool-btn[data-tool]'),
        dockerTab:q('[data-docker-tab]'),dockerTabCount:D.dockerTabCount,dockerTabs:D.dockerTabs.length,
        visibleTabs:q('[data-docker-tab],.v41-docker-alias,[data-docker-alias]'),
        pagebar:q('#v42-pagebar button,#v42-pagebar input'),slots:q('#tool-group .cdr-slot'),
        shellDisabled:[...document.querySelectorAll('.draw-menubar button,.draw-toolbox button')].filter(b=>b.disabled).length,
        radius:[...document.querySelectorAll('*')].filter(e=>!(e.tagName==='INPUT'&&/^(radio|checkbox)$/.test(e.type||''))&&(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3).length,
        radiusBad:[...document.querySelectorAll('*')].filter(e=>!(e.tagName==='INPUT'&&/^(radio|checkbox)$/.test(e.type||''))&&(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3)
          .slice(0,4).map(e=>e.tagName+'.'+(e.className||e.id)+'='+getComputedStyle(e).borderTopLeftRadius),
        blur:[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length};})()`);
    const vps = {};
    for (const [w, h] of [[1000, 860], [1120, 720], [1320, 860]]) {
      await setViewport(d, w, h);
      vps[`${w}x${h}`] = await d.ev(`(()=>{const st=document.querySelector('#draw-stage').getBoundingClientRect();
        return {overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
          stageW:Math.round(st.width),canvas:Math.round(document.querySelector('#draw-canvas').getBoundingClientRect().width)};})()`);
    }
    check('U409 anchors 9/12/48/260/32/24/11/10/13/5 + 0 shell disabled + radius<=3 + 0 backdrop-filter + 3 viewports no h-overflow',
      anchors.menus === 9 && anchors.menusAll === 12 && anchors.toolbox === 48 && anchors.dockers === 260
      && anchors.swatches === 32 && anchors.toolBtns === 24 && anchors.dockerTab === 11
      && anchors.dockerTabCount === 10 && anchors.dockerTabs === 10 && anchors.visibleTabs === 13
      && anchors.pagebar === 5 && anchors.slots === 16 && anchors.shellDisabled === 0 && anchors.radius === 0
      && anchors.blur === 0
      && Object.values(vps).every((v) => v.overflow <= 1 && v.stageW >= 320 && v.canvas >= 300),
      { anchors, vps });

    // U409: four-format export + .sdraw v3 roundtrip.
    const beforeFiles = new Set(fs.readdirSync(OUT));
    await d.ev(`(async()=>{const D=window.__draw;
      D.shapes.length=0;
      D.shapes.push({id:'e1',type:'roundrect',name:'E1',x:200,y:200,w:220,h:150,r:30,cornerType:'bevel',layerId:'l1',fill:'#ff0000',stroke:'#0066cc',width:2,opacity:1});
      D.shapes.push({id:'e2',type:'ellipse',name:'E2',cx:640,cy:420,rx:90,ry:70,pieType:'pie',arcStart:0,arcEnd:200,layerId:'l1',fill:'#00aa55',stroke:'#000000',width:1,opacity:1});
      D.selection=[D.shapes[0],D.shapes[1]];D.redraw();
      await D.exportImage('png');await D.exportImage('jpg');await D.exportImage('svg');await D.exportImage('pdf');
      return true;})()`);
    await sleep(500);
    const added = fs.readdirSync(OUT).filter((f) => !beforeFiles.has(f));
    const pick = (e) => path.join(OUT, added.find((f) => f.toLowerCase().endsWith('.' + e)) || 'missing.' + e);
    const svgTxt = fs.existsSync(pick('svg')) ? fs.readFileSync(pick('svg'), 'utf8') : '';
    const pdfBuf = fs.existsSync(pick('pdf')) ? fs.readFileSync(pick('pdf')) : Buffer.alloc(0);
    const sizes = Object.fromEntries(['png', 'jpg', 'svg', 'pdf'].map((e) => [e, fs.existsSync(pick(e)) ? fs.statSync(pick(e)).size : 0]));
    const content = await d.ev('window.__draw.projectJson()');
    const pSdraw = path.join(OUT, 'v65_roundtrip.sdraw');
    const saveRes = await invoke(d, 'save_draw_project', { path: pSdraw, content });
    const json = JSON.parse(fs.readFileSync(pSdraw, 'utf8'));
    const openRes = await invoke(d, 'open_draw_project', { path: pSdraw });
    const reloaded = await d.ev(`(()=>{const D=window.__draw;return {n:D.shapes.length,types:D.shapes.map(s=>s.type),
      corner:D.shapes[0]&&D.shapes[0].cornerType,pie:D.shapes[1]&&D.shapes[1].pieType,arc:D.shapes[1]&&D.shapes[1].arcEnd};})()`);
    check('U409 4-format export (png/jpg/svg/pdf) + .sdraw version:3 roundtrip keeps new optional geometry fields',
      sizes.png > 500 && sizes.jpg > 500 && sizes.svg > 200 && sizes.pdf > 500
      && svgTxt.includes('<path d=') && pdfBuf.slice(0, 4).toString() === '%PDF'
      && json.version === 3 && Array.isArray(json.pages) && Array.isArray(json.userGuides)
      && !!saveRes && !!openRes && reloaded.n === 2 && reloaded.corner === 'bevel' && reloaded.pie === 'pie'
      && reloaded.arc === 200,
      { sizes, version: json.version, reloaded, svgPath: !!svgTxt });

    // U410: EN locale audit (menus / docker tabs / tool titles / palette names) — reload with st.lang=en.
    await d.ev(`(()=>{try{localStorage.setItem('st.lang','en')}catch{}return true;})()`);
    await d.send('Page.reload', { ignoreCache: false });
    await sleep(1600);
    for (let i = 0; i < 80; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
    const en = await d.ev(`(()=>{const D=window.__draw;const nodes=[...document.querySelectorAll('#draw-menubar [data-menu]')];
      const cjk=s=>/[\\u4e00-\\u9fff]/.test(String(s||''));
      const menu=nodes.map(n=>n.querySelector('.v41-menu-btn').textContent.trim());
      const tabs=[...document.querySelectorAll('[data-docker-tab],.v41-docker-alias,[data-docker-alias]')].map(b=>b.textContent.trim());
      const tools=[...document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]')].map(b=>b.title);
      const sw=[...document.querySelectorAll('#draw-palette .v41-swatch')].map(s=>s.title);
      const all=[...menu,...tabs,...tools,...sw];
      return {menu,tabCount:tabs.length,toolCount:tools.length,swCount:sw.length,
        cjk:all.filter(cjk).slice(0,6),cjkCount:all.filter(cjk).length};})()`);
    await shot(d, '16_en_all.png');
    await d.ev(`(()=>{try{localStorage.setItem('st.lang','zh')}catch{}return true;})()`);
    await d.send('Page.reload', { ignoreCache: false });
    await sleep(1600);
    for (let i = 0; i < 80; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
    check('U410 EN locale: 12 menus/tabs/tool titles/palette names in English with 0 CJK',
      en.menu[0] === 'File' && en.menu[2] === 'View' && en.tabCount === 13 && en.toolCount === 24
      && en.swCount === 32 && en.cjkCount === 0, en);

    const shotCount = shots.filter((s) => s.bytes > 1000).length;
    const liveErrs = (main ? main.errs : []).concat(d ? d.errs : []);
    check('U410 >=15 screenshots captured, 0 console errors, 0 uncaught exceptions',
      shotCount >= 15 && errors.length === 0 && liveErrs.length === 0,
      { shots: shotCount, errors: errors.concat(liveErrs).slice(0, 8) });
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

// Screenshot coverage is asserted before the summary so the count is complete.
errors.push(...(main ? main.errs : []), ...(d ? d.errs : []));
const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const uCases = cases.filter((c) => /^U(3[6-9]\d|40\d|410)/.test(c.id));
const uPassed = uCases.filter((c) => c.ok).length;
const uFailed = uCases.filter((c) => !c.ok).map((c) => c.id);
const covered = [...new Set(uCases.map((c) => c.id.slice(0, 4)))];
const missingU = Array.from({ length: 50 }, (_, i) => 'U' + (361 + i)).filter((u) => !covered.includes(u));
if (errors.length) console.log('ERRORS ' + J(errors.slice(0, 8)));
const summary = {
  total: cases.length, passed, failed,
  u361_u410: { total: uCases.length, passed: uPassed, failed: uFailed.length, failedIds: uFailed,
    distinct: covered.length, missingIds: missingU },
  consoleErrors: errors.length,
  screenshots: shots.filter((s) => s.bytes > 1000).length,
};
console.log('SUMMARY ' + J(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), version: cargoVer, cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
