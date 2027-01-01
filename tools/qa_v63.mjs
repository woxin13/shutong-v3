// V6.3.0 independent end-to-end QA over CDP (default port 9333; override QA_V63_PORT).
// Covers U281-U320 (X-1 WPS popovers & mini toolbar, Excel E1 undo history / E2 slicer /
// E3 sparkline labels & themes, CorelDRAW D1 callouts / D2 fill dialog / D3 style inheritance,
// plus compatibility, anchors, i18n, debug contract and full regression).
// Self-contained: spawns the packaged exe with isolated prefs, drives real WebView2 + Rust
// backend, captures screenshots, writes target/qa_v63_result.json, and closes/cleans at exit.
//
// Usage: node tools/qa_v63.mjs
// Env: QA_V63_PORT, QA_V63_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V63_PORT || 9333);
const EXE = process.env.QA_V63_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v63_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v63_shots');
const RESULT = path.join(ROOT, 'target/qa_v63_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v63');
const FIX = path.join(ROOT, 'fixtures/示例数据_销售利润.csv');
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(PREFS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [], shots = [];
const J = (x) => JSON.stringify(x);

function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + J(detail).slice(0, 1200)}`);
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
  await sleep(120);
}
async function dragAt(c, from, to) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(70);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
  await sleep(70);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(200);
}
async function shot(c, name, keep = false) {
  try {
    await c.ev(`(()=>{document.querySelectorAll('.toast${keep ? '' : ',.popover'}').forEach(n=>n.remove());return true;})()`);
    await sleep(180);
    await c.send('Page.captureScreenshot', { format: 'png' });
    await sleep(80);
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(SHOTS, name), buf);
    shots.push({ name, bytes: buf.length });
    return buf.length;
  } catch (e) { shots.push({ name, bytes: 0, error: String(e) }); return 0; }
}
async function setViewport(c, w, h) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(220);
}
const clickSel = async (c, sel, wait = 160) => {
  const ok = await c.ev(`(()=>{const el=document.querySelector(${J(sel)});if(!el)return false;el.click();return true;})()`);
  await sleep(wait);
  return ok;
};
const clickNth = async (c, sel, idx, wait = 180) => {
  const ok = await c.ev(`(()=>{const el=document.querySelectorAll(${J(sel)})[${idx}];if(!el)return false;el.click();return true;})()`);
  await sleep(wait);
  return ok;
};
const setInput = async (c, sel, val, evType = 'input', wait = 120) => {
  const ok = await c.ev(`(()=>{const el=document.querySelector(${J(sel)});if(!el)return false;el.value=${J(String(val))};el.dispatchEvent(new Event(${J(evType)},{bubbles:true}));return true;})()`);
  await sleep(wait);
  return ok;
};
const cellMouse = async (c, r, col, type = 'mousedown', shift = false, wait = 120) => {
  const ok = await c.ev(`(()=>{const el=document.querySelector('.editor-drawer .eg-cell[data-r="${r}"][data-c="${col}"]');
    if(!el)return false;const rect=el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent(${J(type)},{bubbles:true,cancelable:true,button:${type === 'contextmenu' ? 2 : 0},buttons:${type === 'contextmenu' ? 2 : 1},shiftKey:${!!shift},clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));
    return true;})()`);
  await sleep(wait);
  return ok;
};
const page = (c) => invoke(c, 'editor_page', { offset: 0, limit: 40 });
const cellRaw = async (c, r, col) => {
  const p = await page(c);
  const row = (p?.rows || [])[r - 1];
  return { raw: row?.raws?.[col - 1] ?? '', display: row?.cells?.[col - 1] ?? '', style: row?.styles?.[col - 1] || {}, merges: p?.merges || [], slicers: p?.slicers || [], sparklines: p?.sparklines || [] };
};

// Extract V5.4 / V6.1 debug contract key lists from qa_v61.mjs (no duplication, no import side effects).
const qaV61Src = fs.readFileSync(path.join(ROOT, 'tools/qa_v61.mjs'), 'utf8');
const parseKeyObj = (startMark, endMark) => {
  const i = qaV61Src.indexOf(startMark);
  const j = qaV61Src.indexOf(endMark, i);
  if (i < 0 || j < 0) return {};
  const literal = qaV61Src.slice(i + startMark.length, j).trim().replace(/;\s*$/, '');
  return new Function('return (' + literal + ')')();
};
const V54_KEYS = parseKeyObj('const V54_KEYS = ', '\nconst V61_KEYS = ');
const V61_KEYS = parseKeyObj('const V61_KEYS = ', '\n\nlet proc = ');
const HISTORICAL_DRIFT = new Set([
  'U2 click Export PDF produces file', 'U4 PDF header %PDF', 'U9 one-step undo reverts last gradient change',
  'U13 gradient + shadow coexist in one defs', 'U13 all defs ids unique when effects overlap',
  'U9/U13 projectJson version:2 with optional keys', 'U31 4th arg non-zero -> #VALUE!',
  'U32 VLOOKUP works in raw drawer identically', 'U38 EN new labels + VLOOKUP exact-match note',
  'U25/U39 .sdraw v2 optional keys + no guide in SVG', 'D1 U25 .sdraw v2 no new fields',
  'U20 V4.0 regression qa_v40 (excl version)', 'U35 V4.1 regression qa_v41 (excl version)',
  'U35 V4.2 regression qa_v42 (excl version)', 'U25 V4.3 regression qa_v43 (excl version)',
  'U25 not-enough-columns refuses whole batch',
  // V6.3 X-1 intentionally turns [data-act="paste"] into a dropdown popover; qa_v43 (D-07 untouched) expects direct paste.
  'X2 U3/U4 editor paste options 4 modes',
]);

let proc = null, main = null, d = null;
const watchdog = setTimeout(() => { console.error('QA_V63 WATCHDOG TIMEOUT'); cleanup(9); }, 600000);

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

let cargoVer = '';
try {
  const mp = await waitTarget((t) => /tauri\.localhost|index\.html/.test(t.url) && !/draw\.html/.test(t.url), 45000);
  if (!mp) throw new Error('main page not found on CDP ' + PORT);
  main = connect(mp, 'main'); await main.ready;
  await main.send('Runtime.enable'); await main.send('Page.enable');
  await setViewport(main, 1320, 860);
  for (let i = 0; i < 100; i++) { if (await main.ev('!!window.__TAURI__')) break; await sleep(200); }

  const openEditor = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const openRaw = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const resetSheets = async () => main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
    for(let i=12;i>=1;i--)await I('sheet_remove',{idx:i}).catch(()=>{});
    await I('sheet_switch',{idx:0}).catch(()=>{});return true;})()`);
  // Clean deterministic sheet seed: load a minimal .stproj via open_project so undo history,
  // slicers, sparklines, protection and dimensions are all reset before each U group.
  const seedEditor = async (rows = 8, cols = 5, block = null) => {
    const data = block || Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => 'R' + (r + 1) + 'C' + (c + 1)));
    const nCols = Math.max(cols, ...data.map((r) => r.length));
    const st = fs.statSync(FIX);
    const p = path.join(OUT, 'v63_seed.stproj');
    const doc = {
      format: 'shutong-project', version: 2,
      data: { path: FIX, file_name: path.basename(FIX), size: st.size, mtime: st.mtimeMs / 1000, dataset: '示例数据_销售利润' },
      mode: 'formula',
      workbook: {
        activeSheet: 0, names: ['Sheet1'], colors: [''],
        sheets: [{ name: 'Sheet1', cols: Array.from({ length: nCols }, (_, i) => '列' + (i + 1)), rows: data.length, raws: data }],
      },
    };
    fs.writeFileSync(p, JSON.stringify(doc));
    const res = await invoke(main, 'open_project', { path: p });
    if (!res || !res.ok) throw new Error('seed project open failed: ' + JSON.stringify(res));
    await openEditor();
    return true;
  };
  const closePopovers = async () => main.ev(`(()=>{document.querySelectorAll('.popover,.modal,.xl-mini-toolbar').forEach(n=>n.remove());return true;})()`);

  // =========================================================================
  // 0_static — static version / deps / i18n / icons / additive debug contract
  // =========================================================================
  await step('0_static', async () => {
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const depBlock = cargo.split(/^\[dependencies\]/m)[1]?.split(/^\[/m)[0] || '';
    const deps = (depBlock.match(/^[\w-]+\s*=/gm) || []).length;
    const noNode = !fs.existsSync(path.join(ROOT, 'ui/node_modules')) && !fs.existsSync(path.join(ROOT, 'package.json'));
    cargoVer = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
    const verOut = spawnSync(EXE, ['--version'], { encoding: 'utf8' }).stdout || '';
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const xlFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_xl.js'), 'utf8');
    const cdrFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_cdr.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missingI18n = htmlKeys.filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    const symmetric = (src) => {
      const zh = [...src.matchAll(/zh\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const en = [...src.matchAll(/en\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const kzh = new Set([...zh.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      const ken = new Set([...en.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      return { zh: kzh.size, en: ken.size, diff: [...kzh].filter((k) => !ken.has(k)).concat([...ken].filter((k) => !kzh.has(k))) };
    };
    const xlSym = symmetric(xlFrag), cdrSym = symmetric(cdrFrag);
    const crypto = await import('node:crypto');
    const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
    const beforeHash = hash(i18nJs);
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h1 = hash(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h2 = hash(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    const icons = await main.ev(`(async()=>{const W=await import('./js/editor/xl/wps_icons.js');
      const keys=Object.keys(W.WPS_ICONS);
      return {count:keys.length,keys,bad:keys.filter(k=>{const s=W.WPS_ICONS[k];return !/^<svg /.test(s)
        || !s.includes('viewBox="0 0 24 24"') || !s.includes('aria-hidden="true"') || !s.includes('pointer-events:none')
        || /<script|<image|url\\(|https?:|@font-face/i.test(s);})};})()`);
    check('A_STATIC 82 icons + 16 deps + dynamic version lock + i18n symmetric/idempotent',
      icons.count === 82 && icons.bad.length === 0 && deps === 16 && noNode
      && cargoVer === tconf.version && verOut.includes(`V${cargoVer} (Aurora)`)
      && missingI18n.length === 0 && xlSym.diff.length === 0 && cdrSym.diff.length === 0
      && beforeHash === h1 && h1 === h2,
      { icons: icons.count, badIcons: icons.bad.slice(0, 5), deps, cargoVer, verOut: verOut.trim(),
        htmlKeys: htmlKeys.length, missingI18n: missingI18n.slice(0, 5), xlSym, cdrSym, flatten: beforeHash === h1 && h1 === h2 });

    const xlsrc = fs.readFileSync(path.join(ROOT, 'ui/js/editor/editor.js'), 'utf8')
      + fs.readFileSync(path.join(ROOT, 'ui/js/raw/raw_editor.js'), 'utf8')
      + fs.readFileSync(path.join(ROOT, 'ui/js/editor/xl/ribbon.js'), 'utf8');
    check('A_STATIC_I18N Excel drawer 0 data-i18n + V6.3 new t(xl.*) keys',
      (xlsrc.match(/data-i18n/g) || []).length === 0
      && /xl\.paste_values_only/.test(xlFrag) && /xl\.autosum_running/.test(xlFrag)
      && /xl\.mini_toolbar/.test(xlFrag) && /xl\.hist_generic/.test(xlFrag)
      && /xl\.slicer_title/.test(xlFrag) && /xl\.spark_axis_label/.test(xlFrag),
      { dataI18n: (xlsrc.match(/data-i18n/g) || []).length });
  });

  // =========================================================================
  // Setup: fixture, draw window
  // =========================================================================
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
  });

  // =========================================================================
  // 1_x1_popovers — U281–U286
  // =========================================================================
  await step('1_x1_popovers', async () => {
    await resetSheets();
    await seedEditor(8, 5, [
      ['T1', 'T2', 'N1', 'N2', 'N3'],
      ['T3', 'T4', 'N4', 'N5', 'N6'],
      ['A3', 'B3', '7', '8', '9'],
      ['A4', 'B4', '10', '11', '12'],
      ['A5', 'B5', '13', '14', '15'],
      ['A6', 'B6', '16', '17', '18'],
      ['A7', 'B7', '19', '20', '21'],
      ['A8', 'B8', '22', '23', '24'],
    ]);
    await openEditor();

    // --- U281: paste dropdown 5 items each effective ---
    const dd = await main.ev(`(()=>{const E=window.__editor;
      const w=E.wpsDropdown(), m=E.miniToolbar();
      const drops=[...document.querySelectorAll('.editor-drawer .xl-wps-btn__drop')];
      return {paste:w.paste,autosum:w.autosum,mini:m,dropCount:drops.length,
        dropActs:[...new Set(drops.map(x=>x.dataset.act||x.closest('[data-act]')?.dataset.act))]};})()`);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    const pasteMenu = await main.ev(`(()=>{const p=document.querySelector('.xl-popover .xl-drop-menu');
      return {open:!!p,count:p?p.querySelectorAll('.ed-mi').length:0,
        acts:p?[...p.querySelectorAll('.ed-mi')].map(b=>b.dataset.act):[],
        svgs:p?[...p.querySelectorAll('svg')].every(s=>s.getAttribute('aria-hidden')==='true'&&/pointer-events:none/.test(s.getAttribute('style')||'')):false};})()`);
    await shot(main, 'xl_paste_drop.png', true);

    // Copy A1:B2 as clipboard source via real UI copy button.
    await cellMouse(main, 1, 1);
    await cellMouse(main, 2, 2, 'mousedown', true);
    const copied = await clickSel(main, '.editor-drawer [data-act="copy"]');
    // 1) paste_values at D1
    await cellMouse(main, 1, 4);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    await clickSel(main, '.xl-popover .xl-drop-menu .ed-mi[data-act="paste_values"]');
    await sleep(180);
    const pv = await Promise.all([[1, 4], [1, 5], [2, 4], [2, 5]].map(([r, c]) => cellRaw(main, r, c)));
    // 2) paste (formula / keep) at A4
    await cellMouse(main, 4, 1);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    await clickSel(main, '.xl-popover .xl-drop-menu .ed-mi[data-act="paste"]');
    await sleep(180);
    const pk = await cellRaw(main, 4, 1);
    // 3) paste_options (formats) item at A5
    await cellMouse(main, 5, 1);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    await clickSel(main, '.xl-popover .xl-drop-menu .ed-mi[data-act="paste_options"]');
    await sleep(180);
    const pOpt = await main.ev(`(()=>({float:!!document.querySelector('.v43-paste-float'),popover:!!document.querySelector('.xl-popover'),
      lastMode:window.__editor.pasteOptions.lastMode}))()`);
    // 4) transpose item at C4 (expect C4='T1', D4='T3', C5='T2', D5='T4')
    await cellMouse(main, 4, 3);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    await clickSel(main, '.xl-popover .xl-drop-menu .ed-mi[data-act="transpose"]');
    await sleep(220);
    const tr = await Promise.all([[4, 3], [4, 4], [5, 3], [5, 4]].map(([r, c]) => cellRaw(main, r, c)));
    // 5) paste options panel item (5th)
    await closePopovers();
    await cellMouse(main, 5, 3);
    await clickSel(main, '.editor-drawer [data-act="paste"]');
    await clickNth(main, '.xl-popover .xl-drop-menu .ed-mi', 4);
    await sleep(180);
    const pOpt5 = await main.ev(`(()=>({popover:!!document.querySelector('.xl-popover'),float:!!document.querySelector('.v43-paste-float')}))()`);
    const xlErr1 = await main.ev('window.__editor.xlErrors');
    const pasteEffective = pv.map((x) => x.raw).join(',') === 'T1,T2,T3,T4'
      && pk.raw === 'T1' && (pOpt.popover || pOpt.float) && (pOpt5.popover || pOpt5.float)
      && tr.map((x) => x.raw).join(',') === 'T1,T3,T2,T4';
    check('U281 X-1 paste dropdown 5 items each effective + 0 xlErrors',
      dd.paste.length === 5 && pasteMenu.open && pasteMenu.count === 5 && pasteMenu.svgs
      && copied && pasteEffective && xlErr1.length === 0,
      { items: dd.paste.map((x) => x.act), pasteMenu, pv: pv.map((x) => x.raw), pk: pk.raw,
        pOpt, pOpt5, tr: tr.map((x) => x.raw), xlErrors: xlErr1 });

    // --- U282: autosum dropdown 6 items write '=' formulas ---
    await closePopovers();
    await clickSel(main, '.editor-drawer [data-act="autosum"]');
    const sumMenu = await main.ev(`(()=>{const p=document.querySelector('.xl-popover .xl-drop-menu');
      return {open:!!p,count:p?p.querySelectorAll('.ed-mi').length:0,
        acts:p?[...p.querySelectorAll('.ed-mi')].map(b=>b.dataset.act):[]};})()`);
    await shot(main, 'xl_autosum_drop.png', true);
    const funcs = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN', 'RUNNING'];
    const sumFormulas = [];
    for (let i = 0; i < funcs.length; i++) {
      await closePopovers();
      await cellMouse(main, 1 + i, 5);
      await clickSel(main, '.editor-drawer [data-act="autosum"]');
      await clickNth(main, '.xl-popover .xl-drop-menu .ed-mi', i);
      await sleep(180);
      sumFormulas.push((await cellRaw(main, 1 + i, 5)).raw);
    }
    check('U282 X-1 autosum dropdown 6 items write = formulas',
      dd.autosum.length === 6 && sumMenu.count === 6
      && sumFormulas.slice(0, 5).every((f, i) => typeof f === 'string' && f.startsWith('=' + funcs[i] + '('))
      && typeof sumFormulas[5] === 'string' && sumFormulas[5].startsWith('=SUM('),
      { items: dd.autosum.map((x) => x.func), sumMenu, sumFormulas });

    // --- U283: 7 named composite buttons + original popover semantics ---
    await closePopovers();
    const sevenActs = ['paste', 'autosum', 'table_style', 'filter', 'cf', 'border', 'paste_options'];
    const composite = await main.ev(`(async()=>{const E=window.__editor,found={};
      for(const tab of E.ribbonTabAll){E.switchRibbonTab(tab);
        for(const a of ${J(sevenActs)}){if(found[a])continue;
          const el=[...document.querySelectorAll('.editor-drawer .xl-wps-btn__drop')]
            .find(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0
              &&(x.dataset.act===a||x.querySelector('[data-act="'+a+'"]')||x.closest('[data-act="'+a+'"]'));});
          if(el)found[a]=tab;}}
      E.switchRibbonTab('home');return found;})()`);
    const popSem = [];
    for (const a of ['table_style', 'filter', 'cf', 'border', 'paste_options']) {
      await closePopovers();
      const tab = composite[a];
      const ok = await main.ev(`(async()=>{const E=window.__editor;E.switchRibbonTab(${J(tab || 'home')});
        const el=[...document.querySelectorAll('.editor-drawer .editor-ribbon [data-act="${a}"]')]
          .find(x=>x.getBoundingClientRect().width>0&&x.getBoundingClientRect().height>0);
        if(!el)return false;el.click();return true;})()`);
      await sleep(180);
      const info = await main.ev(`(()=>{const p=document.querySelector('.popover,.modal,.xl-popover,.v41-gallery');
        return {open:!!p,items:p?p.querySelectorAll('button,input').length:0};})()`);
      popSem.push({ act: a, ok, ...info });
    }
    await closePopovers();
    const xlErr2 = await main.ev('window.__editor.xlErrors');
    check('U283 X-1 7 composite drop buttons + 5 original popover semantics unchanged',
      sevenActs.every((a) => !!composite[a]) && dd.dropCount >= 6
      && popSem.every((x) => x.ok && x.open && x.items > 0) && xlErr2.length === 0,
      { composite, dropCount: dd.dropCount, popSem, xlErrors: xlErr2 });

    // --- U284: mini toolbar + original context menu coexist ---
    await cellMouse(main, 3, 2, 'contextmenu', false, 280);
    const mini = await main.ev(`(async()=>{const bar=document.querySelector('#layers .xl-mini-toolbar');
      const menu=document.querySelector('#layers .xl-popover .xl-cell-menu');
      const btns=bar?[...bar.querySelectorAll('.xl-mini-toolbar__btn')]:[];
      const W=await import('./js/editor/xl/wps_icons.js');
      const br=bar?.getBoundingClientRect(), mr=menu?.getBoundingClientRect();
      return {bar:!!bar,parent:bar?.parentElement?.id,menu:!!menu,menuItems:menu?menu.querySelectorAll('.ed-mi').length:0,
        count:btns.length,acts:btns.map(b=>b.dataset.act),
        iconsOk:btns.every(b=>{const s=b.querySelector('svg');return s&&s.getAttribute('aria-hidden')==='true'&&/pointer-events:none/.test(s.getAttribute('style')||'');}),
        iconsIn82:window.__editor.miniToolbar().items.every(it=>it.icon in W.WPS_ICONS),
        radius:bar?parseFloat(getComputedStyle(bar).borderTopLeftRadius)||0:-1,
        blur:bar?getComputedStyle(bar).backdropFilter:'',
        above:!!(br&&mr&&br.bottom<=mr.top+2),inView:!!(br&&br.left>=0&&br.right<=innerWidth&&br.top>=0&&br.bottom<=innerHeight),
        width:br?Math.round(br.width):0};})()`);
    await shot(main, 'xl_mini_toolbar.png', true);
    check('U284 X-1 mini toolbar 13 icons on #layers + original context menu intact',
      mini.bar && mini.parent === 'layers' && mini.menu && mini.menuItems >= 10
      && mini.count === 13 && mini.iconsOk && mini.iconsIn82
      && mini.acts.join(',') === 'font,font_size,bold,italic,underline,color,fillcolor,border,align_center,merge,numfmt,autosum,clear'
      && mini.radius <= 3 && mini.blur === 'none' && mini.above && mini.inView && mini.width <= 340,
      mini);

    // --- U285: mini toolbar actions really mutate cells, 1-step undo, protected greying ---
    const miniActs = {};
    const runMini = async (act, r, c) => {
      await cellMouse(main, r, c, 'contextmenu', false, 240);
      return clickSel(main, `#layers .xl-mini-toolbar__btn[data-act="${act}"]`, 320);
    };
    await cellMouse(main, 3, 1);
    await runMini('bold', 3, 1); miniActs.bold = (await cellRaw(main, 3, 1)).style.bold === true;
    await invoke(main, 'editor_undo'); miniActs.boldUndo = (await cellRaw(main, 3, 1)).style.bold !== true;
    await runMini('italic', 3, 1); miniActs.italic = (await cellRaw(main, 3, 1)).style.italic === true;
    await invoke(main, 'editor_undo'); miniActs.italicUndo = (await cellRaw(main, 3, 1)).style.italic !== true;
    await runMini('underline', 3, 1); miniActs.underline = (await cellRaw(main, 3, 1)).style.underline === true;
    await invoke(main, 'editor_undo'); miniActs.underlineUndo = (await cellRaw(main, 3, 1)).style.underline !== true;
    // fillcolor: mini toolbar exposes the act; use the fmtbar color input change (avoids OS picker)
    await cellMouse(main, 3, 1, 'contextmenu', false, 200);
    miniActs.fillcolorIcon = await main.ev(`!!document.querySelector('#layers .xl-mini-toolbar__btn[data-act="fillcolor"]')`);
    await closePopovers();
    await main.ev(`(()=>{const b=[...document.querySelectorAll('.editor-drawer input.ed-color[type="color"]')][1];
      if(!b)return false;b.value='#22aa66';b.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await sleep(260);
    miniActs.fillcolor = /22aa66/i.test((await cellRaw(main, 3, 1)).style.bg || '');
    await invoke(main, 'editor_undo'); miniActs.fillcolorUndo = !/22aa66/i.test((await cellRaw(main, 3, 1)).style.bg || '');
    // merge on A3:B3 (right-click resets selection to one cell, so extend via Shift+ArrowRight before clicking mini toolbar)
    const mergesBefore = (await page(main)).merges.length;
    await cellMouse(main, 3, 1, 'contextmenu', false, 220);
    await main.ev(`(()=>{const g=document.querySelector('.editor-drawer .editor-grid');
      g?.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',shiftKey:true,bubbles:true}));return true;})()`);
    await sleep(100);
    const selBeforeMerge = await main.ev('window.__editor.state.sel');
    await clickSel(main, '#layers .xl-mini-toolbar__btn[data-act="merge"]', 220);
    miniActs.merge = (await page(main)).merges.length === mergesBefore + 1;
    await invoke(main, 'editor_undo'); miniActs.mergeUndo = (await page(main)).merges.length === mergesBefore;
    // autosum from mini toolbar -> dropdown SUM (use clean cell E8, untouched by U281/U282)
    await cellMouse(main, 8, 5);
    const rawAutoBefore = (await cellRaw(main, 8, 5)).raw;
    const hBefore = (await main.ev('window.__editor.undoHistory()')).length;
    await runMini('autosum', 8, 5);
    await clickNth(main, '.xl-popover .xl-drop-menu .ed-mi', 0, 260);
    const hAfter = (await main.ev('window.__editor.undoHistory()')).length;
    const rawAutoAfter = (await cellRaw(main, 8, 5)).raw;
    miniActs.autosum = String(rawAutoAfter).startsWith('=SUM(');
    await invoke(main, 'editor_undo');
    const hUndo = (await main.ev('window.__editor.undoHistory()')).length;
    const rawAutoUndo = (await cellRaw(main, 8, 5)).raw;
    miniActs.autosumUndo = rawAutoUndo === rawAutoBefore && hAfter === hBefore + 1 && hUndo === hBefore;
    // clear contents from mini toolbar -> choice -> clear content
    await cellMouse(main, 7, 1);
    const beforeClear = (await cellRaw(main, 7, 1)).raw;
    await runMini('clear', 7, 1);
    await clickSel(main, '.xl-popover [data-act="clear-content"]', 220);
    miniActs.clear = (await cellRaw(main, 7, 1)).raw !== beforeClear;
    await invoke(main, 'editor_undo'); miniActs.clearUndo = (await cellRaw(main, 7, 1)).raw === beforeClear;
    // protected state greying
    await invoke(main, 'editor_sheet_protect', { on: true });
    await openEditor();
    await cellMouse(main, 4, 1, 'contextmenu', false, 220);
    const protMini = await main.ev(`(()=>{const b=[...document.querySelectorAll('#layers .xl-mini-toolbar__btn')];
      return {count:b.length,disabled:b.filter(x=>x.disabled).length};})()`);
    await invoke(main, 'editor_sheet_protect', { on: false });
    await closePopovers();
    const xlErr3 = await main.ev('window.__editor.xlErrors');
    check('U285 X-1 mini toolbar actions mutate + 1-step undo + protected greying',
      Object.entries(miniActs).every(([, v]) => v === true) && protMini.count === 13 && protMini.disabled >= 8
      && xlErr3.length === 0,
      { miniActs, protMini, selBeforeMerge, autosumHist: [hBefore, hAfter, hUndo], rawAutoBefore, rawAutoAfter, rawAutoUndo, xlErrors: xlErr3 });

    // --- U286: toggle + visual + 1120x720 no overflow ---
    await openEditor();
    const toggle = await main.ev(`(()=>{const E=window.__editor;return E.miniToolbar().visible;})()`);
    await main.ev('(()=>{window.__editor.setMiniToolbarVisible(false);return true;})()');
    await cellMouse(main, 4, 1, 'contextmenu', false, 220);
    const hidden = await main.ev(`(()=>({visible:window.__editor.miniToolbar().visible,
      bar:!!document.querySelector('#layers .xl-mini-toolbar'),menu:!!document.querySelector('#layers .xl-cell-menu')}))()`);
    await closePopovers();
    await main.ev('(()=>{window.__editor.setMiniToolbarVisible(true);return true;})()');
    await cellMouse(main, 4, 1, 'contextmenu', false, 220);
    const shown = await main.ev(`(()=>({visible:window.__editor.miniToolbar().visible,
      bar:!!document.querySelector('#layers .xl-mini-toolbar'),menu:!!document.querySelector('#layers .xl-cell-menu')}))()`);
    await setViewport(main, 1120, 720);
    await sleep(220);
    await cellMouse(main, 4, 1, 'contextmenu', false, 240);
    const vis = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer'),bar=document.querySelector('#layers .xl-mini-toolbar');
      return {docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        drawerOverflow:dr?dr.scrollWidth-dr.clientWidth:-1,
        barRadius:bar?parseFloat(getComputedStyle(bar).borderTopLeftRadius)||0:0,
        blurCount:[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length,
        barInView:bar?(bar.getBoundingClientRect().left>=0&&bar.getBoundingClientRect().top>=0
          &&bar.getBoundingClientRect().right<=innerWidth&&bar.getBoundingClientRect().bottom<=innerHeight):false,
        barRect:bar?(r=>({l:r.left,t:r.top,r:r.right,b:r.bottom}))(bar.getBoundingClientRect()):null,
        vp:{w:innerWidth,h:innerHeight}};})()`);
    await shot(main, 'xl_mini_1120.png', true);
    await closePopovers();
    await setViewport(main, 1320, 860);
    check('U286 X-1 toggle + radius<=3 + 0 blur + 1120x720 zero overflow',
      toggle === true && hidden.visible === false && !hidden.bar && hidden.menu
      && shown.visible === true && shown.bar && shown.menu
      && vis.docOverflow <= 0 && vis.drawerOverflow <= 0 && vis.barRadius <= 3
      && vis.blurCount === 0 && vis.barInView,
      { toggle, hidden, shown, vis });
  });

  // =========================================================================
  // 2_e1_history — U287–U291
  // =========================================================================
  await step('2_e1_history', async () => {
    await resetSheets();
    await seedEditor(6, 5, [
      ['H1', 'H2', '1', '2', '3'], ['H3', 'H4', '4', '5', '6'],
      ['H5', 'H6', '7', '8', '9'], ['H7', 'H8', '10', '11', '12'],
      ['H9', 'H10', '13', '14', '15'], ['H11', 'H12', '16', '17', '18'],
    ]);
    await openEditor();
    await clickSel(main, '.editor-drawer [data-act="undo_history"]');
    const emptyPanel = await main.ev(`(()=>{const p=document.querySelector('.xl-undo-history');
      return {open:!!p,text:p?p.textContent.trim().slice(0,120):'',items:p?p.querySelectorAll('button').length:0};})()`);
    await shot(main, 'xl_undo_history.png', true);
    await closePopovers();
    await clickSel(main, '.editor-drawer [data-act="bold"]', 250);
    const qat = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer'),q=dr.querySelector('.v41-qat');
      const bs=[...dr.querySelectorAll('.v41-qat [data-act]')];
      return {has:!!q,undoHistory:!!dr.querySelector('[data-act="undo_history"]'),
        acts:bs.map(b=>b.dataset.act),disabled:[...dr.querySelectorAll('.v41-qat button')].filter(b=>b.disabled).length,
        disabledActs:bs.filter(b=>b.disabled).map(b=>b.dataset.act),
        uhDisabled:dr.querySelector('[data-act="undo_history"]')?.disabled};})()`);
    await clickSel(main, '.editor-drawer [data-act="undo_history"]');
    const qatHistPanel = await main.ev(`(()=>{const p=document.querySelector('.xl-undo-history');
      return {open:!!p,items:p?p.querySelectorAll('button').length:0};})()`);

    // U131-equivalent: traverse all [data-act] buttons across 10 ribbon tabs.
    const trav = await main.ev(`(async()=>{const E=window.__editor;let n=0;
      for(const tab of E.ribbonTabAll){E.switchRibbonTab(tab);
        for(const b of [...document.querySelectorAll('.editor-drawer .editor-ribbon [data-act]')]){
          if(!b.disabled&&b.tagName==='BUTTON'){b.click();n++;}}}
      E.switchRibbonTab('home');return {clicked:n,xlErrors:E.xlErrors.slice()};})()`);
    check('U287 E1 QAT undo_history entry + panel + QAT disabled<=1 + U131 traverse 0 errors',
      qat.has && qat.undoHistory && qat.disabled <= 1 && qat.uhDisabled === false
      && emptyPanel.open && /暂无/.test(emptyPanel.text) && emptyPanel.items === 0
      && qatHistPanel.open && qatHistPanel.items >= 1 && trav.xlErrors.length === 0,
      { qat, emptyPanel, qatHistPanel, trav });

    // U288: 4 writes -> history labels/icons
    await resetSheets();
    await seedEditor(6, 5);
    await openEditor();
    const hist0 = await main.ev(`(async()=>await window.__editor.undoHistory())()`);
    await invoke(main, 'editor_set', { row: 1, col: 1, text: 'QA1' });
    await invoke(main, 'editor_set', { row: 2, col: 1, text: 'QA2' });
    await invoke(main, 'editor_set', { row: 3, col: 1, text: 'QA3' });
    await invoke(main, 'editor_set', { row: 4, col: 1, text: 'QA4' });
    const hist4 = await main.ev(`(async()=>await window.__editor.undoHistory())()`);
    const W = await main.ev(`(async()=>{const w=await import('./js/editor/xl/wps_icons.js');return Object.keys(w.WPS_ICONS);})()`);
    const labelsOk = hist4.length >= 4 && hist4.every((x) => x.label && typeof x.label === 'string' && x.label.length > 0 && W.includes(x.icon));
    const histPanel = await (async () => {
      await clickSel(main, '.editor-drawer [data-act="undo_history"]');
      return main.ev(`(()=>{const p=document.querySelector('.xl-undo-history');
        return {open:!!p,rows:p?p.querySelectorAll('button').length:0};})()`);
    })();
    await shot(main, 'xl_undo_history_4.png', true);
    check('U288 E1 4 writes -> non-empty labels + 82-key icons + panel rows',
      hist0.length === 0 && labelsOk && histPanel.open && histPanel.rows >= 4,
      { hist0: hist0.length, hist4, histPanel });

    // U289: jumpToHistory(1) restores initial state, redo walks forward, no push
    const beforeJump = (await cellRaw(main, 1, 1)).raw;
    const j1 = await main.ev(`(async()=>await window.__editor.jumpToHistory(1))()`);
    const afterJump = (await cellRaw(main, 1, 1)).raw;
    const histAfterJump = await main.ev(`(async()=>await window.__editor.undoHistory())()`);
    const redos = [];
    for (let i = 0; i < 10; i++) {
      const p = await invoke(main, 'editor_redo');
      if (!p || p.redo_depth === 0) break;
      redos.push(p.redo_depth);
    }
    const afterRedo = await Promise.all([[1, 1], [2, 1], [3, 1], [4, 1]].map(([r, c]) => cellRaw(main, r, c)));
    const u = await invoke(main, 'editor_undo');
    const r = await invoke(main, 'editor_redo');
    check('U289 E1 jumpToHistory(1) + redo walk to latest + undo/redo contract',
      !!j1 && beforeJump === 'QA1' && afterJump === 'R1C1'
      && histAfterJump.length === 0
      && afterRedo.map((x) => x.raw).join(',') === 'QA1,QA2,QA3,QA4'
      && !!u && !!r && (await cellRaw(main, 1, 1)).raw === 'QA1',
      { beforeJump, afterJump, hist4: hist4.length, histAfterJump: histAfterJump.length,
        redoSteps: redos.length, afterRedo: afterRedo.map((x) => x.raw) });

    // U290: protect guard + PROTECT_ALLOW_PROTECT_UNDO + session-only
    const pGuard = path.join(OUT, 'v63_e1_history.stproj');
    await invoke(main, 'save_project', { path: pGuard });
    const docGuard = JSON.parse(fs.readFileSync(pGuard, 'utf8'));
    const guard = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const on=await I('editor_sheet_protect',{on:true});
      const rejected=await I('editor_jump_history',{idx:1}).then(()=>'ALLOWED').catch(e=>String(e.message||e));
      const off=await I('editor_sheet_protect',{on:false});
      const on2=await I('editor_sheet_protect',{on:true,allow:0x80});
      const allowed=await I('editor_jump_history',{idx:1}).then(()=>'OK').catch(e=>String(e.message||e));
      await I('editor_sheet_protect',{on:false});
      return {on:on?.protected,rejected,off:off?.protected,on2:on2?.protected,allowed};})()`);
    check('U290 E1 protect guard (PROTECT_ALLOW_PROTECT_UNDO) + history session-only',
      guard.on === true && /工作表受保护/.test(guard.rejected)
      && guard.off === false && guard.on2 === true && guard.allowed === 'OK'
      && !/history/i.test(JSON.stringify(docGuard)),
      { guard, stprojKeys: Object.keys(docGuard).slice(0, 20), historyInFile: /"history"/.test(JSON.stringify(docGuard)) });

    // U291: out-of-range atomic reject + empty history placeholder + panel open/close no push
    const n = (await main.ev(`(async()=>await window.__editor.undoHistory())()`)).length;
    const badIdx = await main.ev(`(async()=>{const E=window.__editor;
      return [await E.jumpToHistory(0),await E.jumpToHistory(${n + 5})];})()`);
    const histAfterBad = await main.ev(`(async()=>await window.__editor.undoHistory())()`);
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;for(let i=0;i<40;i++)await I('editor_undo').catch(()=>{});})()`);
    await closePopovers();
    await clickSel(main, '.editor-drawer [data-act="undo_history"]');
    const ph = await main.ev(`(()=>{const p=document.querySelector('.xl-undo-history');
      return {open:!!p,text:p?p.textContent.trim().slice(0,100):'',rows:p?p.querySelectorAll('button').length:0};})()`);
    await closePopovers();
    const xlErr = await main.ev('window.__editor.xlErrors');
    check('U291 E1 out-of-range atomic reject + empty placeholder + panel no undo push',
      badIdx.every((x) => x === null) && histAfterBad.length === n
      && ph.open && ph.rows <= 1 && xlErr.length === 0,
      { n, badIdx: badIdx.map((x) => x === null ? 'REJECTED' : 'ALLOWED'), histAfterBad: histAfterBad.length, ph, xlErrors: xlErr });
  });

  // =========================================================================
  // 3_e2_slicer — U292–U296
  // =========================================================================
  await step('3_e2_slicer', async () => {
    await resetSheets();
    const seed = [
      ['1', 'East', 'A', '10', '100'],
      ['2', 'West', 'B', '20', '200'],
      ['3', 'East', 'B', '30', '300'],
      ['4', 'North', 'A', '40', '400'],
      ['5', 'West', 'A', '50', '500'],
      ['6', 'East', 'A', '60', '600'],
      ['7', 'North', 'B', '70', '700'],
      ['8', 'West', 'B', '80', '800'],
    ];
    await seedEditor(8, 5, seed);
    await openEditor();

    // --- U292: insert/data entry creates card with unique values & badges ---
    await cellMouse(main, 1, 2);
    const entries = await main.ev(`(()=>{const E=window.__editor,out={};
      for(const tab of E.ribbonTabAll){E.switchRibbonTab(tab);
        const b=document.querySelector('.editor-drawer [data-act="slicer"]');if(b&&!out[tab])out[tab]=true;}
      E.switchRibbonTab('insert');return out;})()`);
    await clickSel(main, '.editor-drawer [data-act="slicer"]', 300);
    const card1 = await main.ev(`(()=>{const c=document.querySelector('.editor-drawer .v63-slicer');
      return {exists:!!c,title:c?.querySelector('.v63-slicer__title')?.textContent,
        vals:c?[...c.querySelectorAll('.v63-slicer__val')].map(b=>({v:b.dataset.value,badge:b.querySelector('.v63-slicer__badge')?.textContent})):[],
        radius:c?parseFloat(getComputedStyle(c).borderTopLeftRadius)||0:-1,
        blur:c?getComputedStyle(c).backdropFilter:''};})()`);
    await shot(main, 'xl_slicers.png');
    const sumBadge = card1.vals.reduce((a, x) => a + Number(x.badge || 0), 0);
    check('U292 E2 insert/data slicer entry + unique values + count badges',
      entries.insert === true && entries.data === true && card1.exists
      && card1.vals.length === 3 && sumBadge === 8 && card1.radius <= 3 && card1.blur === 'none',
      { entries, card1, sumBadge });

    // --- U293: multi-select / all / clear -> filterState + visibleRows + AND + reverse sync ---
    const s1id = (await main.ev('window.__editor.slicers()'))[0].id;
    // Initial all 3 selected; clicking East toggles it OFF -> {West,North}
    await clickSel(main, `.v63-slicer[data-slicer-id="${s1id}"] .v63-slicer__val[data-value="East"]`, 250);
    const afterMulti = await main.ev(`(()=>{const E=window.__editor;
      return {filters:[...E.filters.entries()].map(([k,v])=>[k,[...v.values]]),visible:E.visibleRows.slice(),
        rows:document.querySelectorAll('.editor-drawer .eg-cell[data-c="2"]').length};})()`);
    // Toggle East back ON, then set selection to East only via debug contract
    await clickSel(main, `.v63-slicer[data-slicer-id="${s1id}"] .v63-slicer__val[data-value="East"]`, 250);
    await main.ev(`window.__editor.setSlicerSelection(${J(s1id)},['East'])`);
    await sleep(250);
    // Add slicer on col3 for AND intersection
    await main.ev('window.__editor.addSlicer(3)');
    await sleep(250);
    const s2id = (await main.ev('window.__editor.slicers()'))[1]?.id;
    await main.ev(`window.__editor.setSlicerSelection(${J(s2id)},['A'])`);
    await sleep(250);
    const andState = await main.ev(`(()=>{const E=window.__editor;
      return {filters:[...E.filters.entries()].map(([k,v])=>[k,[...v.values]]),visible:E.visibleRows.slice()};})()`);
    // clear filter on card2 (all selected) then all button on card1
    await clickSel(main, `.v63-slicer[data-slicer-id="${s2id}"] [data-act="slicer-clear"]`, 250);
    await clickSel(main, `.v63-slicer[data-slicer-id="${s1id}"] [data-act="slicer-all"]`, 250);
    const cleared = await main.ev(`(()=>{const E=window.__editor;return {filters:E.filters.size,visible:E.visibleRows.length};})()`);
    // auto-filter menu write-back to slicer col 2: uncheck all but West in header filter menu -> OK
    await clickSel(main, '.editor-drawer .eg-hcell[data-c="2"] .eg-filter-btn', 220);
    const reverse = await main.ev(`(()=>{const labels=[...document.querySelectorAll('.eg-filter .eg-filter-val')];
      for(const lab of labels){const cb=lab.querySelector('input[type="checkbox"]');const want=lab.querySelector('span')?.textContent==='West';if(cb&&cb.checked!==want){cb.checked=want;cb.dispatchEvent(new Event('change',{bubbles:true}));}}
      document.querySelector('.eg-filter .eg-filter-foot .btn--primary')?.click();
      const E=window.__editor;return {slicer:E.slicers()[0].selected,filters:E.filters.size};})()`);
    await sleep(300);
    const reverse2 = await main.ev(`(()=>{const E=window.__editor;return {slicer:E.slicers()[0].selected,filters:E.filters.size};})()`);
    check('U293 E2 multi-select/AND/all/clear + visibleRows sync + auto-filter reverse sync',
      afterMulti.filters.length === 1 && afterMulti.filters[0][0] === 2
      && afterMulti.visible.join(',') === '2,4,5,7,8'
      && andState.filters.length === 2 && andState.visible.join(',') === '1,6'
      && cleared.filters === 0 && cleared.visible === 8
      && reverse2.slicer.length === 1 && reverse2.slicer[0] === 'West',
      { afterMulti, andState, cleared, reverse, reverse2 });

    // --- U294: 2 cards coexist + count excludes own col + delete only target ---
    await main.ev(`(async()=>{const E=window.__editor;E.filters.clear();await E.setSlicerSelection(${J(s1id)},['East']);await E.setSlicerSelection(${J(s2id)},[]);return true;})()`);
    await sleep(250);
    const counts = await main.ev(`(()=>{const cards=[...document.querySelectorAll('.v63-slicer')];
      return cards.map(c=>({id:c.dataset.slicerId,col:c.dataset.col,
        vals:[...c.querySelectorAll('.v63-slicer__val')].map(v=>[v.dataset.value,Number(v.querySelector('.v63-slicer__badge')?.textContent||0)])}));})()`);
    await clickSel(main, `.v63-slicer[data-slicer-id="${s2id}"] .v63-slicer__x`, 250);
    const afterDel = await main.ev(`(()=>({cards:document.querySelectorAll('.v63-slicer').length,ids:window.__editor.slicers().map(s=>s.id)}))()`);
    check('U294 E2 2 slicers coexist + cross counts exclude own col + targeted delete',
      counts.length === 2
      && JSON.stringify(counts[0].vals) === JSON.stringify([['East', 3], ['West', 3], ['North', 2]])
      && JSON.stringify(counts[1].vals) === JSON.stringify([['A', 2], ['B', 1]])
      && afterDel.cards === 1 && afterDel.ids.join(',') === s1id,
      { counts, afterDel });

    // --- U295: add/remove/select each 1-step undo + .stproj roundtrip + V1.4 compat ---
    const pSlicer = path.join(OUT, 'v63_e2_slicer.stproj');
    const crud = await main.ev(`(async()=>{const E=window.__editor;
      const s0=E.slicers().slice(),n0=s0.length,sel0=s0[0].selected.slice();
      await E.setSlicerSelection(s0[0].id,['East','West']);
      const sel1=E.slicers()[0].selected.slice();
      document.querySelector('.editor-drawer .v41-qat [data-act="undo"]').click();
      await new Promise(r=>setTimeout(r,220));
      const selUndo=E.slicers()[0].selected.slice();
      const added=await E.addSlicer(4);
      const n1=E.slicers().length;
      document.querySelector('.editor-drawer .v41-qat [data-act="undo"]').click();
      await new Promise(r=>setTimeout(r,220));
      const nUndoAdd=E.slicers().length;
      const readded=await E.addSlicer(4);
      const id4=E.slicers().find(s=>s.col===4)?.id;
      const removed=await E.removeSlicer(id4);
      const n2=E.slicers().length;
      document.querySelector('.editor-drawer .v41-qat [data-act="undo"]').click();
      await new Promise(r=>setTimeout(r,220));
      const nUndoRemove=E.slicers().length;
      return {n0,sel0,sel1,selUndo,added,n1,nUndoAdd,readded,id4,removed,n2,nUndoRemove};})()`);
    await invoke(main, 'save_project', { path: pSlicer });
    const docS = JSON.parse(fs.readFileSync(pSlicer, 'utf8'));
    const docSlicers = docS.slicers || docS.workbook?.sheets?.[0]?.slicers || [];
    await invoke(main, 'open_project', { path: pSlicer });
    await main.ev('window.__editor.reloadView()');
    await sleep(250);
    const reloaded = await main.ev('window.__editor.slicers()');
    const v14File = path.join(ROOT, 'target/v3_for_v14_check.stproj');
    const v14Open = await invoke(main, 'open_project', { path: v14File });
    check('U295 E2 CRUD 1-step undo + .stproj slicers roundtrip + V1.4 compat read',
      crud.sel1.length === 2 && crud.selUndo.join(',') === crud.sel0.join(',')
      && crud.added && crud.n1 === crud.n0 + 1 && crud.nUndoAdd === crud.n0
      && crud.readded && !!crud.id4 && crud.removed && crud.n2 === crud.n0 && crud.nUndoRemove === crud.n0 + 1
      && docSlicers.length === reloaded.length && docSlicers.length >= 1
      && reloaded.some((s) => s.col === 2) && v14Open && v14Open.warnings?.length === 0,
      { crud, docSlicers: docSlicers.length, reloaded, v14Open });

    // --- U296: limits (8 cards / 200 unique) + AUTOFILTER protect bit + visual ---
    await invoke(main, 'open_project', { path: pSlicer });
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const wide = Array.from({ length: 10 }, (_, r) => Array.from({ length: 10 }, (_, c) => r === 0 ? 'C' + (c + 1) : 'V' + r + '_' + c));
    await seedEditor(10, 10, wide);
    await openEditor();
    const limit8 = await main.ev(`(async()=>{const E=window.__editor;
      for(let c=1;c<=10;c++)await E.addSlicer(c);
      return E.slicers().length;})()`);
    const visCard = await main.ev(`(()=>{const c=document.querySelector('.editor-drawer .v63-slicer');
      return c?{radius:parseFloat(getComputedStyle(c).borderTopLeftRadius)||0,blur:getComputedStyle(c).backdropFilter}:{radius:-1,blur:''};})()`);
    const manyRows = Array.from({ length: 201 }, (_, r) => ['U' + r, 'B']);
    await seedEditor(201, 2, manyRows);
    await openEditor();
    const over200 = await main.ev(`(async()=>{try{await window.__TAURI__.core.invoke('editor_slicer_add',{col:1,title:null});return 'ALLOWED';}
      catch(e){return typeof e==='string'?e:(e&&e.message)||JSON.stringify(e);}})()`);
    const prot = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_sheet_protect',{on:true,allow:0x03});
      const denied=await I('editor_slicer_add',{col:2,title:null}).then(()=>'ALLOWED').catch(e=>String((e&&e.message)||e));
      await I('editor_sheet_protect',{on:false});
      return denied;})()`);
    check('U296 E2 limits >8/>200 rejected + AUTOFILTER guard + radius/blur',
      limit8 === 8 && /200/.test(over200) && /工作表受保护/.test(prot)
      && visCard.radius <= 3 && visCard.blur === 'none',
      { limit8, over200, prot, visCard });
  });

  // =========================================================================
  // 4_e3_spark — U297–U300
  // =========================================================================
  await step('4_e3_spark', async () => {
    await resetSheets();
    await seedEditor(8, 5, [
      ['ID', 'A', 'B', 'C', 'D'],
      ['1', '5', '10', '3', '-4'], ['2', '8', '20', '7', '6'],
      ['3', '2', '30', '2', '-2'], ['4', '9', '40', '9', '8'],
      ['5', '4', '50', '1', '-1'], ['6', '7', '60', '5', '3'],
      ['7', '1', '70', '4', '-3'], ['8', '6', '80', '8', '2'],
    ]);
    await openEditor();
    const themes = await main.ev('window.__editor.sparkThemes()');
    const kinds = ['line', 'column', 'winloss', 'stacked'];
    const added = [];
    for (let i = 0; i < 4; i++) {
      added.push(await main.ev(`(async()=>await window.__editor.sparkAdd({r:${i + 1},c:5,range:'B2:B8',kind:${J(kinds[i])},color:'#107C41',axis_label:${J(i % 2 ? 'firstlast' : 'minmax')},theme:${J(['blue', 'green', 'orange', 'gradient'][i])}}).then(p=>!!p).catch(e=>String((e&&e.message)||e)))()`));
    }
    await main.ev('window.__editor.reloadView()');
    await sleep(250);
    const gridSvgs = await main.ev(`(()=>[...document.querySelectorAll('.editor-drawer .eg-cell .xl-spark')].map(s=>({
      kind:s.dataset.kind,theme:s.dataset.theme,axis:s.dataset.axis,
      texts:[...s.querySelectorAll('text.xl-spark-label')].map(t=>t.textContent),
      paint:s.querySelector('polyline,rect')?.getAttribute('stroke')||s.querySelector('rect')?.getAttribute('fill'),
      grad:!!s.querySelector('linearGradient'),urlExt:/url\\((?!#)/.test(s.outerHTML)})))()`);
    await shot(main, 'xl_spark_themes.png');
    check('U297 E3 6 themes + minmax/firstlast <text> ticks on all 4 kinds',
      themes.length === 6 && themes.join(',') === 'blue,green,orange,red,gray,gradient'
      && added.every((x) => x === true) && gridSvgs.length === 4
      && gridSvgs.every((s) => s.texts.length === 2 && !!s.axis),
      { themes, added, gridSvgs });

    // U298: grid vs #v52-print-output single source
    const printCmp = await main.ev(`(()=>{document.querySelector('.editor-drawer [data-act="print_preview"]')?.click();
      window.dispatchEvent(new Event('beforeprint'));
      const g=[...document.querySelectorAll('.editor-drawer .eg-cell .xl-spark')].map(s=>({
        kind:s.dataset.kind,theme:s.dataset.theme,axis:s.dataset.axis,
        texts:[...s.querySelectorAll('text.xl-spark-label')].map(t=>t.textContent),
        paint:s.querySelector('polyline,rect')?.getAttribute('stroke')||s.querySelector('rect')?.getAttribute('fill'),
        grad:!!s.querySelector('linearGradient')}));
      const p=[...document.querySelectorAll('#v52-print-output .xl-spark')].map(s=>({
        kind:s.dataset.kind,theme:s.dataset.theme,axis:s.dataset.axis,
        texts:[...s.querySelectorAll('text.xl-spark-label')].map(t=>t.textContent),
        paint:s.querySelector('polyline,rect')?.getAttribute('stroke')||s.querySelector('rect')?.getAttribute('fill'),
        grad:!!s.querySelector('linearGradient')}));
      window.dispatchEvent(new Event('afterprint'));
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      return {g,p};})()`);
    await shot(main, 'xl_spark_print.png');
    check('U298 E3 grid sparkSvg() == #v52-print-output labels + theme colors',
      printCmp.g.length === 4 && printCmp.p.length === 4
      && printCmp.g.every((x, i) => JSON.stringify(x) === JSON.stringify(printCmp.p[i])),
      printCmp);

    // U299: .stproj roundtrip + invalid atomic reject + 1-step undo
    const pSpark = path.join(OUT, 'v63_e3_spark.stproj');
    const bad = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke,out=[];
      for(const o of [{axis_label:'bogus',theme:'blue'},{axis_label:'minmax',theme:'rainbow'}]){
        out.push(await I('editor_spark_add',{r:8,c:1,range:'B2:B8',kind:'line',color:'#107C41',opts:o}).then(()=>'ALLOWED').catch(e=>String(e.message||e)));}
      return out;})()`);
    const beforeBad = (await page(main)).sparklines.length;
    await invoke(main, 'save_project', { path: pSpark });
    const docSp = JSON.parse(fs.readFileSync(pSpark, 'utf8'));
    const sparksDoc = docSp.sparklines || docSp.workbook?.sheets?.[0]?.sparklines || [];
    await invoke(main, 'open_project', { path: pSpark });
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const restored = (await page(main)).sparklines;
    const undoSpark = await invoke(main, 'editor_undo');
    check('U299 E3 .stproj axis_label/theme roundtrip + invalid atomic reject + 1-step undo',
      bad.every((x) => x !== 'ALLOWED') && (await page(main)).sparklines.length === 4
      && sparksDoc.length === 4 && sparksDoc.some((s) => s.axis_label === 'minmax' && s.theme === 'blue')
      && sparksDoc.some((s) => s.axis_label === 'firstlast' && s.theme === 'gradient')
      && restored.length === 4 && restored.every((s) => s.axis_label && s.theme)
      && !!undoSpark,
      { bad, beforeBad, docSparks: sparksDoc.map((s) => [s.axis_label, s.theme]), restored: restored.length, undo: !!undoSpark });

    // U300: old 6/7-arg signature compatibility + no external url()
    await invoke(main, 'open_project', { path: pSpark });
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const legacyAdd = await main.ev(`(async()=>{try{return await window.__TAURI__.core.invoke('editor_spark_add',{r:8,c:1,range:'B2:B8',kind:'line',color:'#107C41'});}catch(e){return {__err:typeof e==='string'?e:(e&&e.message)||JSON.stringify(e)};}})()`);
    const legacyOpts = await main.ev(`(async()=>{try{return await window.__TAURI__.core.invoke('editor_spark_add',{r:8,c:4,range:'B2:B8',kind:'column',color:'#107C41',opts:{show_axes:true,high_low:true}});}catch(e){return {__err:typeof e==='string'?e:(e&&e.message)||JSON.stringify(e)};}})()`);
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const allSparks = (await page(main)).sparklines;
    const legA = allSparks.find((s) => s.r === 8 && s.c === 1);
    const legB = allSparks.find((s) => s.r === 8 && s.c === 4);
    const svgHtml = await main.ev(`(()=>[...document.querySelectorAll('.editor-drawer .xl-spark')].map(s=>s.outerHTML).join(''))()`);
    check('U300 E3 old 6/7-arg calls + show_axes/high_low preserved + no external url',
      !!legacyAdd && !legacyAdd.__err && !!legacyOpts && !legacyOpts.__err && !!legA && !!legB
      && legA.axis_label === 'none' && legA.theme === ''
      && legB.show_axes === true && legB.high_low === true
      && !/url\((?!#)/.test(svgHtml) && !/https?:/.test(svgHtml),
      { legacyAdd, legacyOpts, legA, legB, total: allSparks.length, svgLen: svgHtml.length });
  });

  // =========================================================================
  // 5_d1_callouts — U301–U305
  // =========================================================================
  await step('5_d1_callouts', async () => {
    const anchors = await d.ev(`(()=>{const D=window.__draw;
      return {kinds:D.calloutKinds,menus:document.querySelectorAll('.draw-menubar .v41-menu').length,
        menusAll:document.querySelectorAll('[data-menu]').length,
        toolBtns:document.querySelectorAll('.draw-toolbox .tool-btn[data-tool]').length,
        flyToggle:!!document.querySelector('.cdr-callout-fly-toggle')};})()`);
    await clickSel(d, '.cdr-callout-fly-toggle');
    const fly = await d.ev(`(()=>{const f=document.querySelector('.cdr-callout-flyout');
      return {open:f?!f.hidden:false,kinds:f?[...f.querySelectorAll('[data-callout]')].map(b=>b.dataset.callout):[]};})()`);
    await clickSel(d, '.draw-menubar [data-menu="object"] .v41-menu-btn');
    const objMenu = await d.ev(`(()=>{const p=document.querySelector('.popover,.v41-popover,.cdr-popup');
      return {sub:!!document.querySelector('.v63-menu-sub'),
        kinds:[...document.querySelectorAll('.v63-menu-sub [data-callout]')].map(b=>b.dataset.callout)};})()`);
    await d.ev(`(()=>{document.querySelectorAll('.popover,.v41-popover,.v41-menu-popover,.cdr-popup,.cdr-callout-flyout').forEach(n=>n.hidden=true);return true;})()`);
    check('U301 D1 toolbox flyout + object menu 5 callout kinds + anchors unchanged',
      anchors.kinds.length === 5 && anchors.flyToggle && anchors.menus === 9 && anchors.menusAll === 12
      && anchors.toolBtns === 24 && fly.open && fly.kinds.length === 5
      && objMenu.sub && objMenu.kinds.length === 5,
      { anchors, fly, objMenu });

    // U302: insert 5 kinds + single source + 4 formats
    const ins = await d.ev(`(()=>{const D=window.__draw,out=[];
      for(const k of D.calloutKinds)out.push(!!D.insertCallout(k,{text:'QA标注_'+k}));
      const sh=D.calloutShapes;
      const svg=D.buildSvg();
      return {out,count:sh.length,kinds:sh.map(s=>s.callout?.kind),types:sh.map(s=>s.type),
        svgs:['line','arrow','roundrect','cloud','boxlead'].every(k=>sh.some(s=>s.callout?.kind===k)),
        svgHas:['QA标注_line','QA标注_arrow','QA标注_roundrect','QA标注_cloud','QA标注_boxlead'].every(x=>svg.includes(x)),
        geometryOk:sh.every(s=>{const g=D.calloutGeometry(s);return g&&g.ops&&g.ops.length>0&&g.leadHandle;}),
        svgEscape:/&lt;/.test(D.buildSvg())};})()`);
    await shot(d, 'cdr_callouts.png');
    const exp = await (async () => {
      const stamp = () => new Map(fs.readdirSync(OUT).map((f) => {
        const st = fs.statSync(path.join(OUT, f), { bigint: true });
        return [f, st.size.toString() + ':' + st.mtimeNs.toString()];
      }));
      const before = stamp();
      await d.ev(`(async()=>{const D=window.__draw;await D.exportImage('png');await D.exportImage('jpg');await D.exportImage('svg');await D.exportImage('pdf');return true;})()`);
      const added = fs.readdirSync(OUT).filter((f) => !before.has(f) || before.get(f) !== stamp().get(f));
      const svgFile = added.find((f) => /\.svg$/i.test(f));
      const svgTxt = svgFile ? fs.readFileSync(path.join(OUT, svgFile), 'utf8') : '';
      return { exts: ['png', 'jpg', 'svg', 'pdf'].map((e) => added.some((f) => f.toLowerCase().endsWith('.' + e))), svgHasCallout: /QA标注_/.test(svgTxt) };
    })();
    check('U302 D1 5 callout types + single-source geometry + 4-format export',
      ins.out.every(Boolean) && ins.count === 5 && ins.svgs
      && ins.types.every((t) => t === 'callout') && ins.geometryOk
      && ins.svgHas && exp.exts.every(Boolean) && exp.svgHasCallout,
      { ins, exp });

    // U303: dblclick inline edit Enter/blur commit, Esc cancel, < & > escaped
    const firstId = await d.ev(`(()=>{const D=window.__draw,sh=D.shapes.find(s=>s.type==='callout'&&s.callout?.kind==='boxlead');
      D.selection=[sh];const dim=D.dimensions,c=document.querySelector('#draw-canvas'),r=c.getBoundingClientRect(),p=sh.callout.box;
      const cx=r.left+(p.x+p.w/2)/dim.W*r.width,cy=r.top+(p.y+p.h/2)/dim.H*r.height;
      c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:cx,clientY:cy}));
      return sh.id;})()`);
    const dbl = await d.ev(`(()=>({editing:window.__draw.editingCallout,editorHidden:document.querySelector('#draw-text-editor').hidden}))()`);
    await d.ev(`(()=>{const el=document.querySelector('#draw-text-editor');el.value='QA <标签> & 引线';el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await shot(d, 'cdr_callout_edit.png');
    await d.ev(`(()=>{const el=document.querySelector('#draw-text-editor');el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));return true;})()`);
    const committed = await d.ev(`(()=>{const D=window.__draw,sh=D.shapes.find(s=>s.id===${J(firstId)}),svg=D.buildSvg();
      return {editing:D.editingCallout,text:sh?.callout.text,escaped:svg.includes('QA &lt;标签&gt; &amp; 引线'),rawLeak:svg.includes('QA <标签>')};})()`);
    // Esc cancels on another box-bearing callout
    const secondId = await d.ev(`(()=>{const D=window.__draw,sh=D.shapes.find(s=>s.type==='callout'&&s.callout?.kind==='roundrect');
      D.selection=[sh];const dim=D.dimensions,c=document.querySelector('#draw-canvas'),r=c.getBoundingClientRect(),p=sh.callout.box;
      c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:r.left+(p.x+p.w/2)/dim.W*r.width,clientY:r.top+(p.y+p.h/2)/dim.H*r.height}));
      return sh.id;})()`);
    await d.ev(`(()=>{const el=document.querySelector('#draw-text-editor');el.value='CANCEL_ME';el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;})()`);
    const cancelled = await d.ev(`(()=>{const D=window.__draw,sh=D.shapes.find(s=>s.id===${J(secondId)});
      return {text:sh?.callout.text,editing:D.editingCallout};})()`);
    check('U303 D1 dblclick inline edit Enter commit + Esc cancel + SVG escape',
      dbl.editing && dbl.editorHidden === false
      && committed.editing === null && committed.text === 'QA <标签> & 引线'
      && committed.escaped && !committed.rawLeak
      && cancelled.text !== 'CANCEL_ME' && cancelled.editing === null,
      { dbl, committed, cancelled });

    // U304: lead drag + 3 one-step undos (insert / edit / drag)
    const leadDrag = await (async () => {
      const start = await d.ev(`(()=>{const D=window.__draw,sh0=D.shapes.find(s=>s.type==='callout'&&s.callout?.kind==='boxlead');
        const sh=D.shapes.find(s=>s.id===sh0.id);
        D.setTool('select');D.selection=[sh];const dim=D.dimensions,c=document.querySelector('#draw-canvas'),r=c.getBoundingClientRect();
        const p=sh.callout.lead;
        return {id:sh.id,x2:p.x2,y2:p.y2,cx:r.left+p.x2/dim.W*r.width,cy:r.top+p.y2/dim.H*r.height};})()`);
      await dragAt(d, { x: start.cx, y: start.cy }, { x: start.cx + 55, y: start.cy + 30 });
      const after = await d.ev(`(()=>{const D=window.__draw,sh=D.calloutShapes.find(s=>s.id===${J(start.id)});
        return {x2:sh?.callout.lead.x2,y2:sh?.callout.lead.y2};})()`);
      await d.ev('window.__draw.doUndo()');
      const undone = await d.ev(`(()=>{const D=window.__draw,sh=D.calloutShapes.find(s=>s.id===${J(start.id)});
        return {x2:sh?.callout.lead.x2,y2:sh?.callout.lead.y2};})()`);
      return { start, after, undone };
    })();
    const undoChain = await d.ev(`(()=>{const D=window.__draw;
      const before=D.calloutShapes.length;
      D.insertCallout('arrow',{text:'UNDO_ME'});
      const inserted=D.calloutShapes.length;
      D.doUndo();
      const afterUndo=D.calloutShapes.length;
      const sh=D.shapes.find(s=>s.type==='callout');
      D.selection=[sh];
      window.__cdrStylesCtx.startTextEdit(sh,false);
      const ta=document.querySelector('#draw-text-editor');
      const beforeText=ta.value;
      ta.value='EDIT_UNDO_ME';
      window.__cdrStylesCtx.commitTextEdit(false);
      const edited=D.calloutShapes[0].callout.text;
      D.doUndo();
      const afterEditUndo=D.calloutShapes[0].callout.text;
      return {before,inserted,afterUndo,beforeText,edited,afterEditUndo};})()`);
    check('U304 D1 lead drag changes callout.lead + insert/edit/drag 1-step undo',
      Math.abs(leadDrag.after.x2 - leadDrag.start.x2) > 20
      && Math.abs(leadDrag.undone.x2 - leadDrag.start.x2) < 1
      && undoChain.inserted === undoChain.before + 1 && undoChain.afterUndo === undoChain.before
      && undoChain.edited === 'EDIT_UNDO_ME' && undoChain.afterEditUndo === undoChain.beforeText,
      { leadDrag, undoChain });

    // U305: .sdraw v3 roundtrip callout + old file readable + 0 disabled
    const pSdraw = path.join(OUT, 'v63_d1.sdraw');
    const saveD1 = await invoke(d, 'save_draw_project', { path: pSdraw, content: await d.ev('window.__draw.projectJson()') });
    const txtD1 = fs.readFileSync(pSdraw, 'utf8');
    const objD1 = JSON.parse(txtD1);
    const openD1 = await invoke(d, 'open_draw_project', { path: pSdraw });
    const oldSdraw = path.join(OUT, 'v63_d1_old.sdraw');
    const oldObj = JSON.parse(JSON.stringify(objD1));
    oldObj.version = 3;
    delete oldObj.callouts;
    oldObj.shapes = oldObj.shapes.map((s) => { if (s.type === 'callout') { const c = JSON.parse(JSON.stringify(s)); delete c.callout; return c; } return s; });
    fs.writeFileSync(oldSdraw, JSON.stringify(oldObj));
    const openOld = await invoke(d, 'open_draw_project', { path: oldSdraw });
    const disabled = await d.ev(`(()=>[...document.querySelectorAll('.draw-menubar button,.draw-toolbox button')]
      .filter(b=>b.disabled&&b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0)
      .map(b=>({cls:b.className,id:b.id,title:b.title,text:b.textContent.trim().slice(0,20)})))()`);
    check('U305 D1 .sdraw v3 callout roundtrip + legacy file readable + 0 disabled',
      !!saveD1 && objD1.version === 3 && objD1.shapes.some((s) => s.type === 'callout' && s.callout?.kind)
      && !!openD1 && !!openOld && disabled.length === 0,
      { version: objD1.version, callouts: objD1.shapes.filter((s) => s.type === 'callout').length, openD1: !!openD1, openOld: !!openOld, disabled });
  });

  // =========================================================================
  // 6_d2_fill — U306–U310
  // =========================================================================
  await step('6_d2_fill', async () => {
    const dlgInfo = () => d.ev(`(()=>{const el=document.querySelector('#v63-fill-dialog');
      return {open:el?!el.hidden:false,tabs:[...document.querySelectorAll('[data-fill-tab]')].map(b=>b.dataset.fillTab),
        radius:el?parseFloat(getComputedStyle(el).borderTopLeftRadius)||0:-1,
        blur:el?getComputedStyle(el).backdropFilter:''};})()`);
    await clickSel(d, '#cdr-prop-fill');
    const e1 = await dlgInfo();
    await d.ev(`(()=>{document.querySelector('#v63-fill-cancel')?.click();return true;})()`);
    await d.ev(`(()=>{const p=document.querySelector('#draw-palette');
      p?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:10,clientY:10}));return true;})()`);
    await sleep(120);
    const e2 = await dlgInfo();
    await d.ev(`(()=>{document.querySelector('#v63-fill-cancel')?.click();return true;})()`);
    await clickSel(d, '.draw-menubar [data-menu="object"] .v41-menu-btn');
    await d.ev(`(()=>{const b=[...document.querySelectorAll('.v41-mi')].find(x=>/填充/.test(x.textContent)||/Fill/.test(x.textContent));if(b)b.click();return true;})()`);
    await sleep(120);
    const e3 = await dlgInfo();
    check('U306 D2 property bar / palette right-click / object menu open 2-tab dialog',
      e1.open && e2.open && e3.open
      && [e1, e2, e3].every((x) => x.tabs.join(',') === 'uniform,pattern,gradient' && x.radius <= 3 && x.blur === 'none'),
      { e1, e2, e3 });

    // U307: uniform color swatch + HEX/RGB/HSL live preview + CMYK + invalid HEX
    await d.ev(`(()=>{window.__draw.openFillDialog('uniform');return true;})()`);
    const swatches = await d.ev(`document.querySelectorAll('#v63-fill-swatches .v63-fill-swatch').length`);
    await clickSel(d, '#v63-fill-swatches .v63-fill-swatch:nth-child(5)');
    const swPrev = await d.ev(`(()=>({hex:document.querySelector('#v63-fill-hex').value,bg:document.querySelector('#v63-fill-preview').style.background,
      cmyk:document.querySelector('#v63-fill-cmyk').textContent}))()`);
    await setInput(d, '#v63-fill-hex', '#22AA88');
    const hexPrev = await d.ev(`(()=>({state:window.__draw.fillDialog,bg:document.querySelector('#v63-fill-preview').style.background,
      cmyk:document.querySelector('#v63-fill-cmyk').textContent,r:document.querySelector('#v63-fill-r').value}))()`);
    await setInput(d, '#v63-fill-r', '200');
    const rgbPrev = await d.ev(`(()=>({hex:document.querySelector('#v63-fill-hex').value,state:window.__draw.fillDialog}))()`);
    await setInput(d, '#v63-fill-h', '120');
    const hslPrev = await d.ev(`(()=>({hex:document.querySelector('#v63-fill-hex').value,state:window.__draw.fillDialog}))()`);
    await setInput(d, '#v63-fill-hex', '#ZZZZZZ');
    const badHex = await d.ev(`(()=>({err:!document.querySelector('#v63-fill-error').hidden,
      applyDisabled:document.querySelector('#v63-fill-apply').disabled,
      state:window.__draw.fillDialog}))()`);
    await shot(d, 'cdr_fill_uniform.png');
    check('U307 D2 uniform swatch + HEX/RGB/HSL live preview + CMYK + invalid HEX rejected',
      swatches >= 20 && /rgb|#/.test(swPrev.bg) && /C .*M .*Y .*K/.test(swPrev.cmyk)
      && /^#22aa88$/i.test(hexPrev.state.preview.color) && /rgb\(34, 170, 136\)/.test(hexPrev.bg)
      && /C .*M .*Y .*K/.test(hexPrev.cmyk) && /^#c8/i.test(rgbPrev.hex)
      && hslPrev.hex !== rgbPrev.hex && badHex.err && badHex.applyDisabled
      && badHex.state.preview.valid === false,
      { swatches, swPrev, hexPrev, rgbPrev: rgbPrev.hex, hslPrev: hslPrev.hex, badHex });

    // U308: pattern 5 kinds + params live preview
    await clickSel(d, '[data-fill-tab="pattern"]');
    const kinds = await d.ev(`[...document.querySelectorAll('#v63-fill-pat-kind option')].map(o=>o.value)`);
    const patStates = [];
    for (const k of kinds) {
      await setInput(d, '#v63-fill-pat-kind', k, 'change');
      patStates.push(await d.ev(`window.__draw.fillDialog.preview.pattern`));
    }
    await setInput(d, '#v63-fill-pat-color', '#aa3377', 'change');
    await setInput(d, '#v63-fill-pat-angle', '45');
    await setInput(d, '#v63-fill-pat-spacing', '24');
    await setInput(d, '#v63-fill-pat-scale', '2');
    const patFinal = await d.ev(`(()=>({state:window.__draw.fillDialog,
      html:document.querySelector('#v63-fill-pat-preview')?.innerHTML.slice(0,120)}))()`);
    await shot(d, 'cdr_fill_pattern.png');
    check('U308 D2 5 pattern kinds + color/bg/angle/spacing/scale live preview',
      kinds.join(',') === 'hatch,crosshatch,dots,checker,brick'
      && patStates.every((p) => p && p.kind)
      && patFinal.state.preview.pattern.kind === 'brick'
      && patFinal.state.preview.pattern.color === '#aa3377'
      && patFinal.state.preview.pattern.angle === 45
      && patFinal.state.preview.pattern.spacing === 24
      && patFinal.state.preview.pattern.scale === 2,
      { kinds, patStates: patStates.map((p) => p.kind), patFinal });

    // U309: apply + named color released + 1-step undo + preview not persisted
    const beforePreview = await d.ev('window.__draw.projectJson()');
    await setInput(d, '#v63-fill-hex', '#33BB77');
    const previewOnly = await d.ev('window.__draw.projectJson()') === beforePreview;
    const applied = await d.ev(`(()=>{const D=window.__draw,C=window.__cdrStylesCtx;
      const sh=D.shapes.find(s=>s.type==='callout'&&['roundrect','cloud','boxlead'].includes(s.callout?.kind))||D.shapes[0];D.selection=[sh];
      if(sh){sh.fill='colorStyle:QA联动色';sh.colorStyleRef='QA联动色';}
      const ok=D.applyFill({mode:'uniform',color:'#33BB77'});
      const after=C.primary();
      const svg=D.buildSvg();
      return {ok,fill:after?.fill,ref:after?.colorStyleRef,svgHas:/#33bb77/i.test(svg),svgLen:svg.length,
        svgFills:[...svg.matchAll(/fill="([^"]+)"/g)].map(m=>m[1]).slice(0,8)};})()`);
    await d.ev('window.__draw.doUndo()');
    const afterUndo = await d.ev(`(()=>{const D=window.__draw,C=window.__cdrStylesCtx;
      const sh=D.shapes.find(x=>x.fill==='colorStyle:QA联动色');
      D.selection=sh?[sh]:[];
      return {fill:C.primary()?.fill,ref:C.primary()?.colorStyleRef};})()`);
    check('U309 D2 apply -> Canvas/SVG consistent + named color released + 1-step undo + preview not saved',
      previewOnly && applied.ok && /^#33bb77$/i.test(applied.fill || '') && applied.ref === undefined
      && applied.svgHas && afterUndo.fill === 'colorStyle:QA联动色' && afterUndo.ref === 'QA联动色',
      { previewOnly, applied, afterUndo });

    // U310: normalizePattern clamping + swatch 32 + radius/blur
    const norm = await d.ev(`(()=>{const D=window.__draw,C=window.__cdrStylesCtx;
      D.selection=[D.shapes.find(s=>s.type==='callout'&&['roundrect','cloud','boxlead'].includes(s.callout?.kind))||D.shapes[0]];
      const ok=D.applyFill({mode:'pattern',pattern:{kind:'hatch',angle:999,spacing:1,scale:9,color:'#112233',bg:'#ffffff'}});
      const p=C.primary()?.pattern;
      const r=parseFloat(getComputedStyle(document.querySelector('#v63-fill-dialog')).borderTopLeftRadius)||0;
      const blur=[...document.querySelectorAll('#v63-fill-dialog *')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length;
      return {ok,p,r,blur,swatches:document.querySelectorAll('#draw-palette .v41-swatch').length};})()`);
    check('U310 D2 normalizePattern clamps + radius<=3 + 0 blur + 32 swatches',
      norm.ok && norm.p && norm.p.angle <= 360 && norm.p.spacing >= 3 && norm.p.spacing <= 80
      && norm.p.scale >= 0.25 && norm.p.scale <= 4
      && norm.r <= 3 && norm.blur === 0 && norm.swatches === 32,
      norm);
  });

  // =========================================================================
  // 7_d3_style_inherit — U311–U315
  // =========================================================================
  await step('7_d3_style_inherit', async () => {
    const base = await d.ev(`(()=>{const C=window.__cdrStylesCtx,D=window.__draw;
      const parent=D.createObjectStyle({name:'QA父样式',fill:'#112233',stroke:'#445566'});
      const d1=D.createObjectStyle({parent:parent.id,name:'QA子1',fill:'#aa0000'});
      const d2=D.createObjectStyle({parent:parent.id,name:'QA子2',stroke:'#00aa00'});
      const list=C.objectStylesRef;
      const child=list.find(s=>s.id===d1.id);
      const r1=D.resolveObjectStyle(d1.id),r2=D.resolveObjectStyle(d2.id);
      return {parent,d1,d2,child,r1,r2};})()`);
    const overridesOnly = Object.keys(base.child).filter((k) => !['id', 'name', 'parent', 'folder'].includes(k));
    check('U311 D3 derived styles store only overrides + resolveObjectStyle merges parent chain',
      base.parent && base.d1.parent === base.parent.id && base.d2.parent === base.parent.id
      && overridesOnly.join(',') === 'fill'
      && base.r1.fill === '#aa0000' && base.r1.stroke === '#445566'
      && base.r2.fill === '#112233' && base.r2.stroke === '#00aa00',
      { overridesOnly, r1: base.r1, r2: base.r2 });

    // U312: parent change propagates to 2 derived + Canvas/SVG
    const prop = await d.ev(`(()=>{const C=window.__cdrStylesCtx,D=window.__draw,P=${J(base.parent.id)},D1=${J(base.d1.id)},D2=${J(base.d2.id)};
      const boxes=D.shapes.filter(s=>s.type==='callout'&&['roundrect','cloud','boxlead'].includes(s.callout?.kind));
      const sh1=boxes[0]||D.shapes[0],sh2=boxes[1]||sh1;
      if(sh1)sh1.objectStyleId=D1;if(sh2)sh2.objectStyleId=D2;
      const ok=D.setObjectStyleField(P,{fill:'#223344',stroke:'#556677'});
      const svg=D.buildSvg();
      return {ok,r1:D.resolveObjectStyle(D1),r2:D.resolveObjectStyle(D2),
        sh1Fill:sh1?.fill,sh2Stroke:sh2?.stroke,svgHas:/#223344/i.test(svg)&&/#556677/i.test(svg)};})()`);
    await shot(d, 'cdr_style_inherit.png');
    check('U312 D3 parent edit propagates inherited fields to 2 derived styles + Canvas/SVG',
      prop.ok && prop.r1.fill === '#aa0000' && prop.r1.stroke === '#556677'
      && prop.r2.fill === '#223344' && prop.r2.stroke === '#00aa00'
      && prop.sh1Fill === '#aa0000' && prop.sh2Stroke === '#00aa00' && prop.svgHas,
      prop);

    // U313: cycle rejection + depth>8 rejection
    const cycle = await d.ev(`(()=>{const C=window.__cdrStylesCtx,D=window.__draw,P=${J(base.parent.id)},D1=${J(base.d1.id)};
      const before=JSON.stringify(C.objectStylesRef);
      const cyc=D.reparentObjectStyle(P,D1);
      const cycleUnchanged=JSON.stringify(C.objectStylesRef)===before;
      let chain=P,deepOk=true;
      for(let i=0;i<10;i++){const s=D.createObjectStyle({parent:chain,name:'QA深度'+i});if(!s){deepOk=false;break;}chain=s.id;}
      return {cyc,cycleUnchanged,deepOk,chainLen:C.objectStylesRef.length,
        resolveCycle:D.resolveObjectStyle(P)};})()`);
    check('U313 D3 A->B->A cycle rejected + depth>8 rejected + state unchanged',
      cycle.cyc === false && cycle.cycleUnchanged && cycle.deepOk === false
      && !!cycle.resolveCycle,
      cycle);

    // U314: delete parent demotes children + reparent works
    const reparent = await d.ev(`(()=>{const C=window.__cdrStylesCtx,D=window.__draw,P=${J(base.parent.id)},D1=${J(base.d1.id)},D2=${J(base.d2.id)};
      const del=D.deleteObjectStyle(P);
      const list=C.objectStylesRef;
      const c1=list.find(s=>s.id===D1),c2=list.find(s=>s.id===D2);
      const rep=D.reparentObjectStyle(D1,D2);
      const merged=D.resolveObjectStyle(D1);
      return {del,c1Parent:c1?.parent,c2Parent:c2?.parent,c1Fill:c1?.fill,c2Stroke:c2?.stroke,rep,
        reparented:C.objectStylesRef.find(s=>s.id===D1)?.parent,merged};})()`);
    check('U314 D3 delete parent demotes children + reparentObjectStyle',
      reparent.del && reparent.c1Parent === null && reparent.c2Parent === null
      && reparent.rep === true && reparent.reparented === base.d2.id
      && reparent.merged && reparent.merged.fill === reparent.c1Fill
      && reparent.merged.stroke === '#556677',
      reparent);

    // U315: tree DOM / folders / undo chain / .sdraw v3 roundtrip + legacy file
    await d.ev(`(()=>{document.querySelector('[data-docker-sub="objstyle"]')?.click();return true;})()`);
    const tree = await d.ev(`(()=>{const rows=[...document.querySelectorAll('#v62-os-list .v63-os-node')];
      return {treeClass:document.querySelector('#v62-os-list')?.classList.contains('v63-os-tree'),
        count:rows.length,depths:rows.map(r=>Number(r.dataset.depth)),
        derived:rows.filter(r=>r.dataset.parent).length,folderBtn:!!document.querySelector('#v63-os-folder')};})()`);
    await shot(d, 'cdr_style_tree.png');
    const crudUndo = await d.ev(`(()=>{const D=window.__draw,C=window.__cdrStylesCtx;
      const n0=C.objectStylesRef.length;
      document.querySelector('#v62-os-create')?.click();
      const n1=C.objectStylesRef.length;
      D.doUndo();
      const n2=C.objectStylesRef.length;
      document.querySelector('#v63-os-folder')?.click();
      const n3=C.objectStylesRef.length,folders=C.objectStylesRef.filter(s=>s.folder).length;
      D.doUndo();
      return {n0,n1,n2,n3,folders,n4:C.objectStylesRef.length};})()`);
    const pStyle = path.join(OUT, 'v63_d3_styles.sdraw');
    await invoke(d, 'save_draw_project', { path: pStyle, content: await d.ev('window.__draw.projectJson()') });
    const jsonStyle = JSON.parse(fs.readFileSync(pStyle, 'utf8'));
    const openedStyle = await invoke(d, 'open_draw_project', { path: pStyle });
    const legacyStyle = JSON.parse(JSON.stringify(jsonStyle));
    legacyStyle.objectStyles = (legacyStyle.objectStyles || []).map((s) => { const x = { ...s }; delete x.parent; delete x.folder; return x; });
    const pStyleOld = path.join(OUT, 'v63_d3_styles_old.sdraw');
    fs.writeFileSync(pStyleOld, JSON.stringify(legacyStyle));
    const openedOld = await invoke(d, 'open_draw_project', { path: pStyleOld });
    check('U315 D3 tree/folder UI + CRUD 1-step undo + .sdraw v3 & legacy roundtrip',
      tree.treeClass && tree.count >= 5 && tree.derived >= 1 && tree.folderBtn
      && crudUndo.n1 === crudUndo.n0 + 1 && crudUndo.n2 === crudUndo.n0
      && crudUndo.n3 === crudUndo.n0 + 1 && crudUndo.folders >= 1 && crudUndo.n4 === crudUndo.n0
      && jsonStyle.version === 3 && jsonStyle.objectStyles.some((s) => s.parent)
      && !!openedStyle && !!openedOld,
      { tree, crudUndo, version: jsonStyle.version, withParent: jsonStyle.objectStyles.filter((s) => s.parent).length, openedStyle: !!openedStyle, openedOld: !!openedOld });
  });

  // =========================================================================
  // 8_compat — U316–U320
  // =========================================================================
  await step('8_compat', async () => {
    const load = (f) => fs.existsSync(path.join(ROOT, f)) ? JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) : null;
    const v60 = load('target/qa_v60_result.json'), v61 = load('target/qa_v61_result.json'), v62 = load('target/qa_v62_result.json');
    check('U316 full regression qa_v60 86/86 + qa_v61 49/49 + qa_v62 49/49',
      !!v60 && v60.summary?.total === 86 && v60.summary?.passed === 86 && v60.summary?.consoleErrors === 0
      && !!v61 && v61.summary?.total === 49 && v61.summary?.passed === 49 && v61.summary?.consoleErrors === 0
      && !!v62 && v62.summary?.total === 49 && v62.summary?.passed === 49 && v62.summary?.consoleErrors === 0,
      { v60: v60?.summary, v61: v61?.summary, v62: v62?.summary });

    const reg = load('target/qa_v63_legacy_regression.json');
    const scripts = reg ? (reg.scripts || []) : [];
    const unexpected = scripts.flatMap((s) => (s.fails || []).filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
    check('U317 9 legacy scripts D-07 drift only + 0 console error',
      scripts.length === 9 && scripts.every((s) => s.consoleErrors === 0) && unexpected.length === 0,
      { count: scripts.length, consoleErrors: scripts.map((s) => [s.name, s.consoleErrors]), unexpected: unexpected.slice(0, 10) });

    const be = load('target/qa_v63_backend.json');
    check('U318 cargo test 232+ / i18n 5/5 / V14_COMPAT / --selftest / --guismoke',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 232 && be.i18nPassed
      && be.v14CompatOk && be.selftestOk && be.guismokeOk && be.verOk,
      be || 'missing');

    await resetSheets();
    await openEditor();
    const xl = await main.ev(`(()=>{const E=window.__editor,dr=document.querySelector('.editor-drawer');
      return {ribbonTabs:dr.querySelectorAll('.editor-ribbon-tab').length,
        xlTabs:dr.querySelectorAll('.xl-tab[data-xl-tab]').length,ribbonTabAll:E.ribbonTabAll.length,
        homeGroups:dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"]').length,
        qat:!!dr.querySelector('.v41-qat'),name:!!dr.querySelector('.editor-name'),fx:!!dr.querySelector('.editor-fx'),
        find:!!dr.querySelector('.editor-find .editor-formula'),
        range:dr.querySelector('input[type="range"]')?.min+'-'+dr.querySelector('input[type="range"]')?.max,
        sheetTabs:dr.querySelectorAll('.v41-sheettab').length,
        v63Radius:[...dr.querySelectorAll('.xl-popover,.xl-mini-toolbar,.xl-undo-history,.v63-slicer,.xl-spark')]
          .filter(e=>(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3).length,
        blur:[...dr.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length};})()`);
    await openRaw();
    const raw = await main.ev(`(()=>{const R=window.__rawEditor,dr=document.querySelector('.editor-drawer');
      return {numfmt:dr.querySelectorAll('[data-act="numfmt"]').length,
        font:dr.querySelectorAll('[data-act="font"],[data-act="font_size"]').length,
        wpsDropdown:R.wpsDropdown(),miniToolbar:R.miniToolbar(),
        hasUndoHistory:'undoHistory' in R,hasSlicers:'slicers' in R};})()`);
    await openEditor();
    const dbg = await main.ev(`(()=>{const E=window.__editor,R=window.__rawEditor;
      return {eMissing:${J(V54_KEYS.editor.concat(V61_KEYS.editor))}.filter(k=>!(k in E)),
        rMissing:${J(V54_KEYS.rawEditor.concat(V61_KEYS.rawEditor))}.filter(k=>!(k in R)),
        newE:['wpsDropdown','miniToolbar','undoHistory','jumpToHistory','slicers','addSlicer','removeSlicer','setSlicerSelection','sparkThemes'].filter(k=>!(k in E))};})()`);
    await openRaw();
    const dbgDraw = await d.ev(`(()=>{const D=window.__draw;
      return {missing:${J(V54_KEYS.draw.concat(V61_KEYS.draw))}.filter(k=>!(k in D)),
        newKeys:['calloutKinds','insertCallout','calloutShapes','editingCallout','openFillDialog','applyFill','fillDialog','resolveObjectStyle','createObjectStyle','reparentObjectStyle','styleFolders'].filter(k=>!(k in D))};})()`);
    check('U319 Excel/CorelDRAW anchors + raw isomorphic X-1 + debug contract pure additive',
      xl.ribbonTabs === 7 && xl.xlTabs === 3 && xl.ribbonTabAll === 10 && xl.homeGroups === 7
      && xl.qat && xl.name && xl.fx && xl.find && xl.range === '10-400' && xl.sheetTabs === 1
      && xl.v63Radius === 0 && xl.blur === 0
      && raw.numfmt === 0 && raw.font === 0
      && raw.wpsDropdown.paste.length === 5 && raw.wpsDropdown.autosum.length === 6
      && raw.miniToolbar.items.length === 13 && !raw.hasUndoHistory && !raw.hasSlicers
      && dbg.eMissing.length === 0 && dbg.rMissing.length === 0 && dbg.newE.length === 0
      && dbgDraw.missing.length === 0 && dbgDraw.newKeys.length === 0,
      { xl, raw: { numfmt: raw.numfmt, font: raw.font, paste: raw.wpsDropdown.paste.length, autosum: raw.wpsDropdown.autosum.length, mini: raw.miniToolbar.items.length }, dbg, dbgDraw });

    await openEditor();
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const depBlock = cargo.split(/^\[dependencies\]/m)[1]?.split(/^\[/m)[0] || '';
    const deps = (depBlock.match(/^[\w-]+\s*=/gm) || []).length;
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missingI18n = htmlKeys.filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    const cdr = await d.ev(`(()=>{const D=window.__draw;const q=s=>document.querySelectorAll(s).length;
      return {menus:q('.draw-menubar .v41-menu'),menusAll:q('[data-menu]'),
        toolbox:Math.round(document.querySelector('.draw-toolbox').getBoundingClientRect().width),
        dockers:Math.round(document.querySelector('#draw-dockers').getBoundingClientRect().width),
        swatches:q('#draw-palette .v41-swatch'),toolBtns:q('.draw-toolbox .tool-btn[data-tool]'),
        dockerTab:q('[data-docker-tab]'),dockerTabCount:D.dockerTabCount,dockerTabs:D.dockerTabs.length,
        visibleTabs:q('[data-docker-tab],.v41-docker-alias,[data-docker-alias]'),
        pagebar:q('#v42-pagebar button,#v42-pagebar input'),
        radius:[...document.querySelectorAll('*')].filter(e=>(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3).length,
        blur:[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length};})()`);
    check('U320 CorelDRAW anchors + version/deps/i18n lock + zh/en symmetric',
      cdr.menus === 9 && cdr.menusAll === 12 && cdr.toolbox === 48 && cdr.dockers === 260
      && cdr.swatches === 32 && cdr.toolBtns === 24 && cdr.dockerTab === 11
      && cdr.dockerTabCount === 10 && cdr.dockerTabs === 10 && cdr.visibleTabs === 13
      && cdr.pagebar === 5 && cdr.radius === 0 && cdr.blur === 0
      && deps === 16 && !fs.existsSync(path.join(ROOT, 'package.json'))
      && !fs.existsSync(path.join(ROOT, 'ui/node_modules'))
      && cargoVer === tconf.version && !!be?.verOk && missingI18n.length === 0,
      { cdr, deps, cargoVer, tauriVer: tconf.version, verOk: be?.verOk, missingI18n: missingI18n.slice(0, 5) });

    const nonEmpty = shots.filter((s) => s.bytes > 1000);
    check('A_SHOTS >=10 non-empty V6.3 screenshots in target/qa_v63_shots',
      nonEmpty.length >= 10, { total: shots.length, nonEmpty: nonEmpty.length, names: shots.map((s) => s.name) });

    errors.push(...main.errs, ...d.errs);
    check('A_ERRORS 0 console errors / uncaught exceptions (main + draw)', errors.length === 0, errors.slice(0, 10));
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const uCases = cases.filter((c) => /^U(2[89][0-9]|3[01][0-9]|320)\b/.test(c.id));
const uPassed = uCases.filter((c) => c.ok).length;
const uFailed = uCases.filter((c) => !c.ok).map((c) => c.id);
const summary = {
  total: cases.length, passed, failed,
  u281_u320: { total: uCases.length, passed: uPassed, failed: uFailed.length, failedIds: uFailed },
  consoleErrors: errors.length,
  screenshots: shots.filter((s) => s.bytes > 1000).length,
};
console.log('SUMMARY ' + JSON.stringify(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), version: cargoVer, cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
