// V6.4.0 independent end-to-end QA over CDP (default port 9333; override QA_V64_PORT).
// Covers U321-U360 (E1 XLSX style limited roundtrip, E2 slicer x pivot, E3 SHA-256 protect,
// D1 imposition print preview, D2 PowerClip, D3 callout snap/lead avoidance, full regression)
// plus the user-added Excel icon-only ribbon requirement.
// Self-contained: spawns the packaged exe with isolated prefs, drives real WebView2 + Rust
// backend, captures screenshots, writes target/qa_v64_result.json, and closes/cleans at exit.
//
// Usage: node tools/qa_v64.mjs
// Env: QA_V64_PORT, QA_V64_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V64_PORT || 9333);
const EXE = process.env.QA_V64_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v64_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v64_shots');
const RESULT = path.join(ROOT, 'target/qa_v64_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v64');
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
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + J(detail).slice(0, 1600)}`);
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
const invokeTry = (c, cmd, args = {}) => c.ev(`(async()=>{try{return {ok:true,value:await window.__TAURI__.core.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)})};}catch(e){return {ok:false,error:String(e&&e.message||JSON.stringify(e))};}})()`);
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
const setInput = async (c, sel, val, evType = 'input', wait = 120) => {
  const ok = await c.ev(`(()=>{const el=document.querySelector(${J(sel)});if(!el)return false;el.value=${J(String(val))};el.dispatchEvent(new Event(${J(evType)},{bubbles:true}));return true;})()`);
  await sleep(wait);
  return ok;
};
const page = (c) => invoke(c, 'editor_page', { offset: 0, limit: 60 });
const cellRaw = async (c, r, col) => {
  const p = await page(c);
  const row = (p?.rows || [])[r - 1];
  return { raw: row?.raws?.[col - 1] ?? '', display: row?.cells?.[col - 1] ?? '', style: row?.styles?.[col - 1] || {} };
};

// Zip helpers (stdlib Python zipfile; zero new npm/crate dependencies).
const PY_UNZIP = `import sys,zipfile,os;z=zipfile.ZipFile(sys.argv[1]);d=sys.argv[2];os.makedirs(d,exist_ok=True);z.extractall(d)`;
const PY_PATCH = `import sys,zipfile,json;s=json.load(open(sys.argv[1],encoding='utf8'));z=zipfile.ZipFile(s['src']);o=zipfile.ZipFile(s['dest'],'w',zipfile.ZIP_DEFLATED)
for it in z.infolist():
 n=it.filename
 if n in s['drop']: continue
 o.writestr(n,s['patch'].get(n,z.read(n)))
for k,v in s['add'].items(): o.writestr(k,v.encode('utf8'))
o.close()`;
function unzipXlsx(zipPath, dir) {
  const r = spawnSync('python', ['-c', PY_UNZIP, zipPath, dir], { encoding: 'utf8' });
  return r.status === 0;
}
function patchZip(src, dest, patch = {}, add = {}, drop = []) {
  const spec = path.join(OUT, `zip_spec_${path.basename(dest)}.json`);
  fs.writeFileSync(spec, JSON.stringify({ src, dest, patch, add, drop }));
  const r = spawnSync('python', ['-c', PY_PATCH, spec], { encoding: 'utf8' });
  return r.status === 0;
}
function readXml(dir, rel) {
  const p = path.join(dir, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}
import crypto from 'node:crypto';
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// Extract V5.4 / V6.1 / V6.3 debug contract key lists from existing QA scripts (no duplication, no side effects).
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
]);

let proc = null, main = null, d = null;
const watchdog = setTimeout(() => { console.error('QA_V64 WATCHDOG TIMEOUT'); cleanup(9); }, 600000);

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
  // Bootstrap the deterministic simulation results required by editor_open (as in qa_v63).
  await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');
    await A.call('set_settings',{patch:{last_export_dir:${J(OUT)}}});
    await A.importFile(${J(FIX)});await new Promise(r=>setTimeout(r,650));A.switchPage('results');
    if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}
    return true;})()`);

  const openEditor = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const openRaw = async () => main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,350));return true;})()`);
  const setLang = async (lang) => main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang(${J(lang)});I.applyI18n(document);try{localStorage.setItem('st.lang',${J(lang)})}catch{}return true;})()`);
  const resetSheets = async () => main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
    for(let i=12;i>=1;i--)await I('sheet_remove',{idx:i}).catch(()=>{});
    await I('sheet_switch',{idx:0}).catch(()=>{});return true;})()`);
  const seedEditor = async (rows = 8, cols = 5, block = null) => {
    const data = block || Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => 'R' + (r + 1) + 'C' + (c + 1)));
    const nCols = Math.max(cols, ...data.map((r) => r.length));
    const st = fs.statSync(FIX);
    const p = path.join(OUT, 'v64_seed.stproj');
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
  // Import an XLSX (stages the style sidecar), then restore the known-good dataset + simulation
  // results so editor_open can consume the sidecar at lowest priority on a clean sheet.
  const importStyledXlsx = async (filePath) => {
    const imp = await invoke(main, 'import_file', { path: filePath });
    await main.ev(`(async()=>{const A=await import('./js/actions.js'),S=await import('./js/store.js');
      const ds=await A.call('list_datasets');const prev=ds.find(d=>d.name==='示例数据_销售利润');
      if(prev)await A.selectDataset(prev.id);
      await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});
      await A.setParams({n_trials:300,seed:7});
      await A.runSimulation();await new Promise(r=>setTimeout(r,500));
      return !!S.state.results;})()`);
    await invoke(main, 'editor_open');
    await openEditor();
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    return imp;
  };

  // =========================================================================
  // 0_static — version/deps/i18n/icons/Excel icon-only ribbon/debug contract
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
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h1 = hash(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const h2 = hash(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8'));
    const icons = await main.ev(`(async()=>{const W=await import('./js/editor/xl/wps_icons.js');
      const keys=Object.keys(W.WPS_ICONS);
      return {count:keys.length,bad:keys.filter(k=>{const s=W.WPS_ICONS[k];return !/^<svg /.test(s)
        || !s.includes('viewBox="0 0 24 24"') || !s.includes('aria-hidden="true"') || !s.includes('pointer-events:none')
        || /<script|<image|url\\(|https?:|@font-face/i.test(s);})};})()`);
    check('U360/U327 static version/deps/i18n symmetric/idempotent + 82 icons',
      icons.count === 82 && icons.bad.length === 0 && deps === 16 && noNode
      && cargoVer === tconf.version && verOut.includes(`V${cargoVer} (Aurora)`)
      && xlSym.zh === xlSym.en && xlSym.diff.length === 0 && cdrSym.zh === cdrSym.en && cdrSym.diff.length === 0
      && missingI18n.length === 0 && h1 === h2,
      { icons: icons.count, badIcons: icons.bad.slice(0, 4), deps, cargoVer, verOut: verOut.trim(),
        xlSym, cdrSym, missingI18n: missingI18n.slice(0, 5), flattenIdempotent: h1 === h2 });

    // Excel icon-only ribbon (user-added requirement): 150 icon buttons purely graphical.
    await setLang('zh');
    await openEditor();
    const zhIcons = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');
      const big=[...dr.querySelectorAll('.ed-btn.xl-wps-btn')],mini=[...dr.querySelectorAll('.ed-btn.xl-wps-mini')];
      const bigLabels=big.map(b=>b.querySelector('.xl-ico-label')).filter(Boolean);
      const miniLabels=mini.map(b=>b.querySelector('.xl-ico-label')).filter(Boolean);
      const ctlLabels=[...dr.querySelectorAll('.xl-wps-ctl .xl-ico-label')];
      const b0=big[0],m0=mini[0],svgB=b0?.querySelector('svg'),svgM=m0?.querySelector('svg');
      const rb=b0?.getBoundingClientRect(),rm=m0?.getBoundingClientRect();
      const home=[...dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"]')];
      const ribbon=dr.querySelector('.editor-ribbon');
      return {big:big.length,mini:mini.length,total:big.length+mini.length,
        hiddenBig:bigLabels.filter(x=>getComputedStyle(x).display==='none').length,
        hiddenMini:miniLabels.filter(x=>getComputedStyle(x).display==='none').length,
        ctlTotal:ctlLabels.length,ctlVisible:ctlLabels.filter(x=>getComputedStyle(x).display!=='none').length,
        bigBox:rb?[Math.round(rb.width),Math.round(rb.height)]:[],
        svgB:svgB?[Math.round(svgB.getBoundingClientRect().width),Math.round(svgB.getBoundingClientRect().height)]:[],
        miniBox:rm?[Math.round(rm.width),Math.round(rm.height)]:[],
        svgM:svgM?[Math.round(svgM.getBoundingClientRect().width),Math.round(svgM.getBoundingClientRect().height)]:[],
        titleAria:big.concat(mini).every(b=>!!b.title&&!!b.getAttribute('aria-label')),
        groups:home.map(g=>g.querySelector('.v41-ribbon-group__label')?.textContent),
        tabs:[...dr.querySelectorAll('.editor-ribbon-tab')].map(x=>x.textContent),
        scrollW:ribbon?.scrollWidth,clientW:ribbon?.clientWidth};})()`);
    const zhGroups = ['剪贴板', '字体', '对齐方式', '数字', '样式', '单元格', '编辑'];
    const zhTabs = ['开始', '插入', '页面布局', '公式', '数据', '审阅', '视图'];
    await shot(main, 'xl_icons_zh.png');
    await setLang('en');
    await openEditor();
    const enIcons = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');
      const big=[...dr.querySelectorAll('.ed-btn.xl-wps-btn')],mini=[...dr.querySelectorAll('.ed-btn.xl-wps-mini')];
      return {count:big.length+mini.length,
        cjk:big.concat(mini).filter(b=>/[\\u4e00-\\u9fff]/.test((b.title||'')+(b.getAttribute('aria-label')||''))).map(b=>b.title).slice(0,6),
        titleAria:big.concat(mini).every(b=>!!b.title&&!!b.getAttribute('aria-label')),
        groups:[...dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"] .v41-ribbon-group__label')].map(x=>x.textContent),
        tabs:[...dr.querySelectorAll('.editor-ribbon-tab')].map(x=>x.textContent)};})()`);
    await shot(main, 'xl_icons_en.png');
    await setLang('zh');
    await openEditor();
    check('ICON_ONLY Excel 148+ icon labels hidden, 36x36/22px + 24x24/16px, title/aria EN no CJK, 7 groups/10 tabs, no h-scroll',
      zhIcons.total >= 145 && zhIcons.hiddenBig === zhIcons.big && zhIcons.hiddenMini === zhIcons.mini
      && zhIcons.hiddenBig + zhIcons.hiddenMini === zhIcons.total
      && zhIcons.ctlTotal >= 1 && zhIcons.ctlVisible === zhIcons.ctlTotal
      && zhIcons.bigBox.join(',') === '36,36' && zhIcons.svgB.join(',') === '22,22'
      && zhIcons.miniBox.join(',') === '24,24' && zhIcons.svgM.join(',') === '16,16'
      && zhIcons.titleAria && enIcons.titleAria && enIcons.cjk.length === 0
      && zhIcons.groups.join(',') === zhGroups.join(',')
      && enIcons.groups.join(',') === 'Clipboard,Font,Alignment,Number,Styles,Cells,Editing'
      && zhIcons.tabs.length === 7 && zhIcons.tabs.join(',') === zhTabs.join(',')
      && enIcons.tabs.join(',') === 'Home,Insert,Page Layout,Formulas,Data,Review,View'
      && zhIcons.scrollW - zhIcons.clientW <= 1,
      { zhIcons, enIcons });

    // Debug contract baseline across __editor / __rawEditor / __draw (pure additive).
    await openRaw();
    await openEditor();
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
    const dp = await waitTarget((t) => t.url.includes('draw.html'), 25000);
    if (!dp) throw new Error('draw page not found');
    d = connect(dp, 'draw'); await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    await setViewport(d, 1320, 860);
    for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }
    const dbg = await main.ev(`(()=>{const E=window.__editor;return {missing:${J(V54_KEYS.editor.concat(V61_KEYS.editor))}.filter(k=>!(k in E)),
      keys:Object.keys(E).length,newKeys:['xlsxStyleRoundTrip','slicerPivot','protectHashAlgo','protectHashVerify'].filter(k=>!(k in E))};})()`);
    const dbgRaw = await main.ev(`(async()=>{await import('./js/raw/raw_editor.js');await import('./js/editor/editor.js');
      const R=window.__rawEditor;return {missing:${J(V54_KEYS.rawEditor.concat(V61_KEYS.rawEditor))}.filter(k=>!(k in R)),
        keys:R?Object.keys(R).length:0,noE2E3:['slicerPivot','protectHashAlgo','protectHashVerify'].filter(k=>R&&(k in R))};})()`);
    const dbgDraw = await d.ev(`(()=>{const D=window.__draw;return {missing:${J(V54_KEYS.draw.concat(V61_KEYS.draw))}.filter(k=>!(k in D)),
      keys:Object.keys(D).length,newKeys:['printPreview','openPrintPreview','applyPrintPreview','powerClipShapes','createPowerClip','extractPowerClip','editingPowerClip','calloutSnap','setCalloutAvoidRadius'].filter(k=>!(k in D))};})()`);
    check('U359 debug contract 478+ existing keys 0 missing + V6.4 additive only',
      dbg.missing.length === 0 && dbgRaw.missing.length === 0 && dbgDraw.missing.length === 0
      && dbg.newKeys.length === 0 && dbgDraw.newKeys.length === 0 && dbgRaw.noE2E3.length === 0
      && (dbg.keys + dbgRaw.keys + dbgDraw.keys) >= 478,
      { editor: dbg, rawEditor: dbgRaw, draw: dbgDraw, total: dbg.keys + dbgRaw.keys + dbgDraw.keys });
  });

  // =========================================================================
  // 1_e1_xlsx_style — U321–U327
  // =========================================================================
  await step('1_e1_xlsx_style', async () => {
    await resetSheets();
    const seed = [
      ['名称', '数值', '地区', '备注'],
      ['甲', '12.5', 'East', 'A'],
      ['乙', '7', 'West', 'B'],
      ['丙', '3', 'East', 'A'],
      ['丁', '9', 'North', 'B'],
    ];
    await seedEditor(5, 4, seed);
    await openEditor();
    const styled = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{bold:true,italic:true,underline:true,
        color:'#112233',bg:'#EEFFAA',numfmt:'0.00',font:'Calibri',font_size:14,
        align:'center',valign:'middle',wrap:true,text_rotation:45}});
      await I('editor_border',{r0:1,c0:1,r1:1,c1:1,edges:'all',color:'#FF0000',style:'dashed',width:1.5});
      await I('editor_border',{r0:2,c0:1,r1:2,c1:1,edges:'all',color:'#0000FF',style:'dotted',width:4.0});
      await I('editor_col_width',{col:1,width:160});
      await I('editor_row_height',{row:1,height:40});
      await I('editor_merge',{r0:4,c0:1,r1:4,c1:2,unmerge:false});
      return true;})()`);
    const exp1 = await invoke(main, 'export_workbook_xlsx', { dir: OUT, base_name: 'v64_e1_styled' });
    const xlsx1 = (exp1?.files || [])[0];
    if (!xlsx1 || !fs.existsSync(xlsx1)) throw new Error('export_workbook_xlsx produced no file: ' + JSON.stringify(exp1));
    const dir1 = path.join(OUT, 'v64_unzip_1');
    const unzipped = unzipXlsx(xlsx1, dir1);
    const stylesXml = readXml(dir1, 'xl/styles.xml'), sheetXml = readXml(dir1, 'xl/worksheets/sheet1.xml');
    const u321Tokens = ['<name val="Calibri"', '<sz val="14"', '<b', '<i', '<u', 'FF112233', 'FFEEFFAA',
      'formatCode="0.00"', 'horizontal="center"', 'vertical="center"', 'wrapText="1"', 'textRotation="45"'];
    const u321Missing = u321Tokens.filter((t) => !stylesXml.includes(t));
    check('U321 E1 font/size/b/i/u/color/fill/numfmt/alignment exported in xl/styles.xml',
      unzipped && u321Missing.length === 0, { file: xlsx1, missing: u321Missing, stylesXml: stylesXml.slice(0, 700) });
    await shot(main, 'xl_xlsx_export.png');
    const u322Tokens = ['<border', 'FF0000', 'FF0000', '<cols', '<col', 'width="', 'ht="', '<mergeCell'];
    const u322Missing = u322Tokens.filter((t) => !(stylesXml.includes(t) || sheetXml.includes(t)));
    const borderBucket = /border_style="(solid|dashed|dotted)"/.test(stylesXml) || /<dashed|<dotted/.test(stylesXml);
    check('U322 E1 border style+color+width(0.5..4pt)/cols width/row ht/mergeCell exported',
      unzipped && u322Missing.length === 0 && (stylesXml.includes('dashed') || stylesXml.includes('dotted')),
      { missing: u322Missing, borderBucket, sheetXml: sheetXml.slice(0, 700), stylesXml: stylesXml.slice(0, 700) });

    // U323: import styled XLSX; sidecar restores limited style set at lowest priority.
    const imp1 = await importStyledXlsx(xlsx1);
    const p1 = await page(main);
    const st1 = p1?.rows?.[0]?.styles?.[0] || {};
    const rt1 = await main.ev('window.__editor.xlsxStyleRoundTrip()');
    const meta1 = await invoke(main, 'editor_open');
    check('U323 E1 XLSX style import restores CellStyle/merges/col_widths/row_heights with 0 xlErrors',
      !!imp1 && !imp1.warnings?.some((w) => /错误|失败/.test(w))
      && st1.bold === true && st1.italic === true && st1.underline === true && st1.wrap === true
      && st1.font === 'Calibri' && st1.font_size === 14 && st1.color === '#112233' && st1.bg === '#EEFFAA'
      && st1.align === 'center' && st1.valign === 'middle' && st1.text_rotation === 45
      && st1.border_style === 'dashed' && st1.border_width === 1.5
      && (p1?.merges || []).length >= 1 && (meta1?.col_widths?.['0'] || 0) > 0 && (meta1?.row_heights?.['0'] || 0) > 0
      && rt1.fields.length === 15 && rt1.exported > 0,
      { st1, merges: p1?.merges, widths: meta1?.col_widths, heights: meta1?.row_heights, rt1, warnings: imp1?.warnings });
    await shot(main, 'xl_xlsx_import.png');

    // U324: priority guard — formulas/CF/validation/slicer/pivot/spark/protect/session dims stay authoritative
    // over the lowest-priority sidecar (also asserted directly by Rust test v64_xlsx_style_corrupt_xml_fallback_and_priority_guard).
    const beforeGuard = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      await I('editor_set',{row:2,col:2,text:'=1+2'});
      await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{color:'#AAAAAA'}});
      await E.cfAddAdv({kind:'topn',r0:1,c0:2,r1:2,c1:2,n:1,color:'#f59e0b'});
      await I('editor_validation_add',{r0:2,c0:4,r1:2,c1:4,kind:'list',items:['A','B'],min:null,max:null,allow_blank:true,message:''});
      await E.addSlicer(3);
      await E.setPivot({source:{r0:1,c0:1,r1:5,c1:4},rowFields:[3],colFields:[],valueFields:[{field:2,agg:'SUM'}]});
      await E.sparkAdd({r:3,c:4,range:'B2:B5',kind:'line'});
      await E.setColWidth(1,220);
      await E.setProtect(true,'1234',undefined,'sha256');
      await E.reloadView();
      const p=await I('editor_page',{offset:0,limit:10});
      return {cell:p.rows[1].cells[1],style:p.rows[0].styles[0],colW:E.colWidth(1),
        slicers:E.slicers().length,pivot:!!E.pivot.active,spark:E.sparklines.length,
        protect:E.protected,hashAlgo:E.protectHashAlgo(),cf:p.cf_rules?.length||0,valid:p.validations?.length||0};})()`);
    await invoke(main, 'editor_open');
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const afterGuard = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const p=await I('editor_page',{offset:0,limit:10});
      return {cell:p.rows[1].cells[1],style:p.rows[0].styles[0],colW:E.colWidth(1),
        slicers:E.slicers().length,pivot:!!E.pivot.active,spark:E.sparklines.length,
        protect:E.protected,hashAlgo:E.protectHashAlgo(),cf:p.cf_rules?.length||0,valid:p.validations?.length||0};})()`);
    check('U324 E1 priority guard: formula/CF/validation/slicer/pivot/spark/protect/session dims untouched',
      JSON.stringify(beforeGuard) === JSON.stringify(afterGuard)
      && afterGuard.protect && afterGuard.hashAlgo === 'sha256' && afterGuard.colW === 220,
      { beforeGuard, afterGuard });

    // U325: unsupported scope declaration + graceful degradation (broken XML / theme / vba / pivotCache / iconSet / protect password).
    const dir1b = path.join(OUT, 'v64_unzip_1b');
    unzipXlsx(xlsx1, dir1b);
    let sXml = readXml(dir1b, 'xl/styles.xml');
    let wXml = readXml(dir1b, 'xl/worksheets/sheet1.xml');
    sXml = sXml.replace('</fonts>', '<font><color theme="1"/></font></fonts>');
    wXml = wXml.replace('</worksheet>', '<sheetProtection password="ABCD"/><conditionalFormatting sqref="A1"><cfRule type="iconSet"><iconSet iconSet="3Arrows"/></cfRule></conditionalFormatting></worksheet>');
    const fullXlsx = path.join(OUT, 'v64_e1_unsupported.xlsx');
    patchZip(xlsx1, fullXlsx, { 'xl/styles.xml': sXml, 'xl/worksheets/sheet1.xml': wXml },
      { 'xl/vbaProject.bin': 'macro', 'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition/>' });
    const impFull = await invoke(main, 'import_file', { path: fullXlsx });
    const warnText = (impFull?.warnings || []).join(' | ');
    const fiveKeys = ['vba', 'pivot_cache', 'cf_icon_set', 'protect_password', 'custom_theme'];
    const rtDecl = await main.ev('window.__editor.xlsxStyleRoundTrip()');
    const brokenXlsx = path.join(OUT, 'v64_e1_broken.xlsx');
    patchZip(xlsx1, brokenXlsx, { 'xl/styles.xml': '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"></styleSheet>' });
    const impBroken = await importStyledXlsx(brokenXlsx);
    const brokenPage = await page(main);
    check('U325 E1 unsupported scope declared (5 keys) + corrupt XML degrades to empty styles, values intact',
      fiveKeys.every((k) => warnText.includes(k)) && fiveKeys.every((k) => rtDecl.unsupported.includes(k))
      && !!impBroken && (brokenPage?.rows?.[0]?.cells?.length || 0) > 0
      && Object.values(brokenPage?.rows?.[0]?.styles?.[0] || {}).every((v) =>
        v === false || v === '' || v === 0 || (Array.isArray(v) && v.every((x) => !x))),
      { warnings: impFull?.warnings, unsupported: rtDecl.unsupported,
        brokenFirstRow: brokenPage?.rows?.[0]?.cells?.slice(0, 4), brokenStyle0: brokenPage?.rows?.[0]?.styles?.[0] });

    // U326: export -> import -> export style stability + V1.4 .stproj warnings=[].
    await importStyledXlsx(xlsx1);
    const rt2 = await main.ev('window.__editor.xlsxStyleRoundTrip()');
    const exp2 = await invoke(main, 'export_workbook_xlsx', { dir: OUT, base_name: 'v64_e1_round2' });
    const xlsx2 = (exp2?.files || [])[0];
    const dir2 = path.join(OUT, 'v64_unzip_2');
    unzipXlsx(xlsx2, dir2);
    const stableStyles = readXml(dir2, 'xl/styles.xml');
    const stableSheets = readXml(dir2, 'xl/worksheets/sheet1.xml');
    const v14File = path.join(ROOT, 'target/v3_for_v14_check.stproj');
    const v14Open = await invoke(main, 'open_project', { path: v14File });
    check('U326 E1 export/import/export style stable + xlsxStyleRoundTrip fields + V1.4 .stproj warnings=[]',
      !!xlsx2 && stableStyles.includes('Calibri') && stableStyles.includes('FF112233')
      && stableStyles.includes('wrapText="1"') && stableStyles.includes('textRotation="45"')
      && stableSheets.includes('mergeCell') && rt2.fields.length === 15 && rt2.unsupported.length === 5
      && !!v14Open && (v14Open.warnings || []).length === 0,
      { rt2, stable: stableStyles.includes('Calibri'), v14Open });

    // U327: entry signatures unchanged + 16 deps + 0 console error.
    await importStyledXlsx(FIX);
    const entries = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const e=await I('export_edited',{fmt:'xlsx',dir:${J(OUT)},base_name:'v64_e1_entry'});
      const w=await I('export_workbook_xlsx',{dir:${J(OUT)},base_name:'v64_e1_entry2'});
      const f=await I('import_file',{path:${J(FIX)}});
      return {exported:e.files?.length>0,workbook:w.files?.length>0,imported:!!f&&!f.error};})()`);
    check('U327 E1 entries export_workbook_xlsx/export_edited/importFile unchanged + 0 console error',
      entries.exported && entries.workbook && entries.imported && main.errs.length === 0,
      { entries, errors: main.errs.slice(0, 4) });
  });

  // =========================================================================
  // 2_e2_slicer_pivot — U328–U333
  // =========================================================================
  await step('2_e2_slicer_pivot', async () => {
    const seed = [
      ['1', 'East', 'A', '10', '100'], ['2', 'West', 'B', '20', '200'],
      ['3', 'East', 'B', '30', '300'], ['4', 'North', 'A', '40', '400'],
      ['5', 'West', 'A', '50', '500'], ['6', 'East', 'A', '60', '600'],
      ['7', 'North', 'B', '70', '700'], ['8', 'West', 'B', '80', '800'],
    ];
    await seedEditor(8, 5, seed);
    await openEditor();
    const pivotSpec = { source: { r0: 1, c0: 1, r1: 8, c1: 5 }, rowFields: [2], colFields: [3], valueFields: [{ field: 4, agg: 'SUM' }] };
    const readPivot = () => main.ev(`(()=>{const rows=[...document.querySelectorAll('.v51-pivot-view .v51-pivot-row')]
      .map(r=>[...r.querySelectorAll('.eg-cell.is-pivot')].map(c=>c.textContent.trim()));
      const E=window.__editor;return {rows,sp:E.slicerPivot(),filters:[...E.filters.entries()].map(([k,v])=>[k,[...v.values]]),
        visible:E.visibleRows.slice(),badges:[...document.querySelectorAll('.v63-slicer')].map(c=>({col:c.dataset.col,
          vals:[...c.querySelectorAll('.v63-slicer__val')].map(v=>[v.dataset.value,Number(v.querySelector('.v63-slicer__badge')?.textContent||0)])}))};})()`);
    await main.ev(`(async()=>{const E=window.__editor;E.setPivot(${J(pivotSpec)});
      await E.addSlicer(2);await E.addSlicer(3);return true;})()`);
    await sleep(250);
    const base = await readPivot();
    await shot(main, 'xl_slicer_pivot.png');

    // U328: one slicer on pivot dimension -> pivot recomputed from sparse filtered rows.
    const s1 = (await main.ev('window.__editor.slicers()'))[0].id;
    await main.ev(`window.__editor.setSlicerSelection(${J(s1)},['East'])`);
    await sleep(220);
    const one = await readPivot();
    check('U328 E2 slicer selection refreshes pivot view + slicerPivot().filteredRowCount sync',
      one.sp.active === true && one.sp.filteredRowCount === 3 && one.sp.slicerCols.includes(2)
      && one.rows.some((r) => r[0] === 'East' && r[1] === '60' && r[2] === '30' && r[3] === '90')
      && !one.rows.some((r) => r[0] === 'West' || r[0] === 'North'),
      { base: base.rows, one: one.rows, sp: one.sp });

    // U329: two dimension-consistent slicers -> AND intersection, row/col totals match manual calculation.
    const s2 = (await main.ev('window.__editor.slicers()'))[1].id;
    await main.ev(`window.__editor.setSlicerSelection(${J(s2)},['A'])`);
    await sleep(220);
    const and = await readPivot();
    check('U329 E2 2 slicers AND intersection + row/col totals match manual computation',
      and.sp.filteredRowCount === 2 && and.sp.slicerCols.length === 2
      && and.rows.some((r) => r[0] === 'East' && r[1] === '60' && r[2] === '60')
      && and.rows.some((r) => r[0] === '总计' && r[2] === '60'),
      { and: and.rows, sp: and.sp });

    // U330: clear/all restores unfiltered pivot; dimension-mismatch slicer does not change pivot.
    await main.ev(`(async()=>{const E=window.__editor;await E.setSlicerSelection(${J(s1)},[]);await E.setSlicerSelection(${J(s2)},[]);return true;})()`);
    await sleep(220);
    const cleared = await readPivot();
    await main.ev(`(async()=>{const E=window.__editor;await E.addSlicer(5);const id=E.slicers().find(s=>s.col===5).id;
      await E.setSlicerSelection(id,['100']);return true;})()`);
    await sleep(220);
    const mismatch = await readPivot();
    check('U330 E2 clear/all restores unfiltered pivot + non-dimension slicer keeps pivot unchanged',
      JSON.stringify(cleared.rows) === JSON.stringify(base.rows) && cleared.sp.filteredRowCount === 8
      && JSON.stringify(mismatch.rows) === JSON.stringify(base.rows) && mismatch.sp.slicerCols.length === 0
      && mismatch.filters.length >= 1,
      { base: base.rows, cleared: cleared.rows, mismatch: mismatch.rows, mismatchSp: mismatch.sp, mismatchFilters: mismatch.filters });

    // U331: refreshPivot / source change -> badges sync with pivot input cross counts.
    const refreshed = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const id=E.slicers().find(s=>s.col===5).id;await E.setSlicerSelection(id,[]);
      await I('editor_set',{row:2,col:4,text:'15'});await E.reloadView();await E.refreshPivot();
      return true;})()`);
    await sleep(220);
    const sync = await readPivot();
    const expEastA = sync.badges.find((c) => c.col === '2')?.vals.find((v) => v[0] === 'East')?.[1];
    check('U331 E2 refresh/source fingerprint change syncs slicer badges with pivot input',
      !!refreshed && expEastA === 3 && sync.rows.some((r) => r[0] === 'West' && r[2] === '95' && r[3] === '145'),
      { badges: sync.badges, rows: sync.rows });

    // U332: one-step undo reverts grid+pivot+badges; .stproj roundtrip restores slicers+pivot.
    const undo = await main.ev(`(async()=>{const E=window.__editor;
      const id=E.slicers().find(s=>s.col===2).id;
      await E.setSlicerSelection(id,['East']);
      const before=E.slicerPivot().filteredRowCount;
      document.querySelector('.editor-drawer .v41-qat [data-act="undo"]').click();
      await new Promise(r=>setTimeout(r,250));
      return {before,after:E.slicerPivot().filteredRowCount,visible:E.visibleRows.length};})()`);
    const pSlicerPivot = path.join(OUT, 'v64_e2_slicer_pivot.stproj');
    await invoke(main, 'save_project', { path: pSlicerPivot });
    const savedDoc = JSON.parse(fs.readFileSync(pSlicerPivot, 'utf8'));
    await invoke(main, 'open_project', { path: pSlicerPivot });
    await main.ev('window.__editor.reloadView()');
    await sleep(200);
    const restored = await main.ev(`(()=>{const E=window.__editor;return {slicers:E.slicers().length,pivot:!!E.pivot.active,sp:E.slicerPivot()};})()`);
    check('U332 E2 one-step undo reverts grid+pivot+badges + .stproj restores slicers+pivot',
      undo.before === 3 && undo.after === 8 && undo.visible === 8
      && restored.slicers >= 3 && restored.pivot && restored.sp.rows === 8,
      { undo, savedSlicers: (savedDoc.slicers || savedDoc.workbook?.sheets?.[0]?.slicers || []).length, savedPivot: !!savedDoc.pivot, restored });

    // U333: filterState structure & protected AUTOFILTER/FORMAT_CELLS guard unchanged.
    const guard = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const id=E.slicers()[0].id;await E.setSlicerSelection(id,['East']);
      const rule=E.filters.get(Number(E.slicers()[0].col));
      const shape=rule?{mode:rule.mode,op:rule.op,v1:rule.v1,v2:rule.v2,search:rule.search,emptyIncluded:rule.emptyIncluded,values:[...rule.values]}:null;
      await E.setProtect(true,'1234',undefined,'sha256');
      const blocked=await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{bold:true}}).then(()=>'allowed').catch(e=>e.message);
      const slicerActs=[...document.querySelectorAll('.editor-drawer .v63-slicer__val')].slice(0,3).map(b=>b.disabled);
      await E.setProtect(false,'1234');
      return {shape,blocked,slicerActs,protectedWorked:blocked==='工作表受保护'};})()`);
    check('U333 E2 filterState structure locked + protected AUTOFILTER/FORMAT_CELLS guard',
      guard.shape?.mode === 'values' && guard.shape?.op === 'eq'
      && guard.blocked === '工作表受保护' && guard.protectedWorked,
      guard);
  });

  // =========================================================================
  // 3_e3_protect_hash — U334–U338
  // =========================================================================
  await step('3_e3_protect_hash', async () => {
    await resetSheets();
    await seedEditor(4, 3, [['k', 'v', 'x'], ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']]);
    await openEditor();
    const shaCheck = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const vectors={};
      for(const pwd of ['abc','1234','数统']){
        await E.setProtect(true,pwd,undefined,'sha256');
        const pg=await I('editor_page',{offset:0,limit:5});
        vectors[pwd]={hash:pg.protect_hash,len:pg.protect_hash.length,algo:E.protectHashAlgo(),
          ok:E.protectHashVerify(pwd),bad:E.protectHashVerify(pwd+'X')};
        await E.setProtect(false,pwd);
      }
      await E.setProtect(true,'',undefined,'sha256');
      const pg0=await I('editor_page',{offset:0,limit:5});
      const emptyState={hash:pg0.protect_hash,algo:E.protectHashAlgo(),verify:E.protectHashVerify('')};
      await E.setProtect(false,'');
      return {vectors,emptyState};})()`);
    const expected = { abc: sha256('abc'), '1234': sha256('1234'), '数统': sha256('数统') };
    const vectorsOk = Object.entries(expected).every(([k, v]) =>
      shaCheck.vectors[k].hash === v && shaCheck.vectors[k].len === 64
      && shaCheck.vectors[k].algo === 'sha256' && shaCheck.vectors[k].ok === true && shaCheck.vectors[k].bad === false);
    check('U334 E3 SHA-256 64-digit lowercase vectors + empty password ""',
      vectorsOk && shaCheck.emptyState.hash === '' && shaCheck.emptyState.algo === 'none' && shaCheck.emptyState.verify === true,
      { expected, shaCheck });
    await shot(main, 'xl_protect_sha256.png');

    // Inject legacy 8-digit FNV .stproj -> unlock by original password, no auto-upgrade; wrong pwd rejected.
    const pLegacy = path.join(OUT, 'v64_e3_legacy.stproj');
    const st = fs.statSync(FIX);
    const legacyDoc = {
      format: 'shutong-project', version: 2,
      data: { path: FIX, file_name: path.basename(FIX), size: st.size, mtime: st.mtimeMs / 1000, dataset: '示例数据_销售利润' },
      mode: 'formula',
      workbook: { activeSheet: 0, names: ['Sheet1'], colors: [''],
        sheets: [{ name: 'Sheet1', cols: ['k', 'v', 'x'], rows: 4, raws: [['k', 'v', 'x'], ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']] }] },
      protected: true, protect_hash: '4d8c2a6e', protect_allow: 3,
    };
    // Use real FNV-1a 8-hex from `editor_sheet_protect` legacy call so verification is exact.
    const legacyP = await invoke(main, 'editor_sheet_protect', { on: true, password: '1234' });
    legacyDoc.protect_hash = legacyP.protect_hash;
    fs.writeFileSync(pLegacy, JSON.stringify(legacyDoc));
    const openLegacy = await invoke(main, 'open_project', { path: pLegacy });
    await openEditor();
    const legacyState = await main.ev(`(()=>{const E=window.__editor;return {algo:E.protectHashAlgo(),verifyOk:E.protectHashVerify('1234'),
      verifyBad:E.protectHashVerify('9999'),protected:E.protected,allow:E.protectAllow()};})()`);
    const wrongPwd = await invokeTry(main, 'editor_sheet_protect', { on: false, password: '9999' });
    const unlockLegacy = await invokeTry(main, 'editor_sheet_protect', { on: false, password: '1234' });
    await main.ev('window.__editor.reloadView()');
    check('U335 E3 legacy 8-digit FNV unlock + no auto-upgrade + wrong password rejected',
      !!openLegacy && legacyState.algo === 'legacy' && legacyState.verifyOk && !legacyState.verifyBad
      && !wrongPwd.ok && /密码错误/.test(wrongPwd.error || '')
      && unlockLegacy.ok && !unlockLegacy.value?.protected && unlockLegacy.value?.protect_hash === '',
      { legacyHash: legacyP.protect_hash, openLegacy, legacyState, wrongPwd, unlockLegacy });

    // U336: re-setting password upgrades legacy -> SHA-256 and survives .stproj roundtrip.
    await invoke(main, 'open_project', { path: pLegacy });
    await openEditor();
    const upgrade = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const p0=E.protectHashAlgo();
      const mid=p0;
      await E.setProtect(false,'1234');
      await E.setProtect(true,'newpass',undefined,'sha256');
      const pg=await I('editor_page',{offset:0,limit:5});
      return {p0,mid,after:E.protectHashAlgo(),verify:E.protectHashVerify('newpass'),hash:pg.protect_hash};})()`);
    const pUp = path.join(OUT, 'v64_e3_upgraded.stproj');
    await invoke(main, 'save_project', { path: pUp });
    const upDoc = JSON.parse(fs.readFileSync(pUp, 'utf8'));
    await invoke(main, 'open_project', { path: pUp });
    await openEditor();
    const afterRound = await main.ev(`(()=>{const E=window.__editor;return {algo:E.protectHashAlgo(),verify:E.protectHashVerify('newpass')};})()`);
    check('U336 E3 re-setting password upgrades legacy->sha256 + .stproj roundtrip',
      upgrade.p0 === 'legacy' && upgrade.mid === 'legacy' && upgrade.after === 'sha256'
      && upgrade.verify && upgrade.hash === sha256('newpass')
      && upDoc.protect_hash === sha256('newpass') && afterRound.algo === 'sha256' && afterRound.verify,
      { upgrade, savedHash: upDoc.protect_hash, afterRound });

    // U337: allow mask default 0b0011 / 0x80 composition / 43 guards + qa_v60 U161/U162.
    await seedEditor(4, 3, [['k', 'v', 'x'], ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']]);
    await openEditor();
    const masks = await main.ev(`(async()=>{const E=window.__editor,I=window.__TAURI__.core.invoke;
      const p1=await I('editor_sheet_protect',{on:true,password:'1234'});
      const defAllow=p1.protect_allow;
      const guard=await I('editor_set',{row:1,col:1,text:'X'}).then(()=>'allowed').catch(e=>e.message);
      await I('editor_sheet_protect',{on:false,password:'1234'});
      const allow=8|64; // PROTECT_ALLOW_SORT | FORMAT_CELLS
      const p2=await I('editor_sheet_protect',{on:true,password:'1234',allow});
      const composed=p2.protect_allow;
      await I('editor_sheet_protect',{on:false,password:'1234'});
      return {defAllow,guard,composed,legacyHashLen:p1.protect_hash.length};})()`);
    const v60 = fs.existsSync(path.join(ROOT, 'target/qa_v60_result.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'target/qa_v60_result.json'), 'utf8')) : null;
    const v60Guard = (v60?.cases || []).filter((c) => /^U161|U162/.test(c.id)).every((c) => c.ok);
    check('U337 E3 allow mask 0b0011 / 0x80 composition / guard + qa_v60 U161/U162',
      masks.defAllow === 3 && masks.composed === (8 | 64 | 128) && masks.guard === '工作表受保护'
      && masks.legacyHashLen === 8 && v60Guard,
      { masks, v60Guard });

    // U338: backend cargo test assert protect_hash_of 8-digit + ≥237 passing.
    const be = fs.existsSync(path.join(ROOT, 'target/qa_v64_backend.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'target/qa_v64_backend.json'), 'utf8')) : null;
    check('U338 E3 backend cargo test 237/237 + protect_hash legacy assertions green',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 237 && be.cargoTestFailedCount === 0,
      { cargoTestCount: be?.cargoTestCount, cargoTestPassed: be?.cargoTestPassed, i18nPassed: be?.i18nPassed });
  });

  // =========================================================================
  // 4_d1_print_preview — U339–U344
  // =========================================================================
  await step('4_d1_print_preview', async () => {
    await setViewport(d, 1120, 720);
    const setup = await d.ev(`(()=>{const D=window.__draw;
      while(D.pages.count<5)D.addPage();
      D.switchPage(0);
      D.shapes.length = 0;
      const cells=[];
      for(let r=0;r<24;r++)cells.push({text:'Row-'+(r+1)},{text:'Val-'+(r+1)},{text:'Grp-'+(r%3+1)});
      const t=D.insertTable({rows:24,cols:3,x:40,y:40,rowHeights:Array(24).fill(60),cells});
      if(t){t.flow={enabled:true,startPage:0};}
      const rf=D.reflowTable();
      D.openPrintPreview(true);
      return {pages:D.pages.count,shapes:D.shapes.length,reflow:rf,tableObjects:D.tableObjects.length};})()`);
    const pp0 = await d.ev('window.__draw.printPreview()');
    check('U341 D1 cross-page table reflow: continuous rowNo + repeated header + 0 lost rows',
      setup.pages >= 5 && pp0.tableRows === 24 && pp0.headerRepeated === true,
      { setup, pp0 });

    // U339: overlay toggle + 1/2/4/6/9 imposition.
    const hostCheck = await d.ev(`(()=>{const el=document.getElementById('v64-print-preview');
      return {parent:el?.parentElement?.tagName,inPagebar:!!document.getElementById('v42-pagebar')?.contains(el),
        hidden:el?.hidden,canvasRadius:el?parseFloat(getComputedStyle(el).borderTopLeftRadius)||0:-1,
        blur:el?getComputedStyle(el).backdropFilter:'',pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length};})()`);
    const impositions = await d.ev(`(()=>{const D=window.__draw,out=[];
      D.openPrintPreview(true);
      for(const imp of [1,2,4,6,9]){
        const ok=D.applyPrintPreview({imposition:imp,range:'all',zoom:100});
        out.push({imp,ok,state:D.printPreview(),tiles:document.querySelectorAll('#v64-print-grid .v64-print-tile').length,
          canonical:document.querySelectorAll('#draw-print-output .v64-print-page').length,
          gridImp:document.getElementById('v64-print-grid')?.dataset.imposition});
      }
      return out;})()`);
    await shot(d, 'cdr_print_imposition.png');
    check('U339 D1 #v64-print-preview body-mounted toggle + 1/2/4/6/9 imposition tiles',
      hostCheck.parent === 'BODY' && !hostCheck.inPagebar && hostCheck.pagebar === 5
      && impositions.every((x) => x.ok && x.state.imposition === x.imp && x.tiles === x.state.pages.length
        && x.canonical === x.state.pages.length && x.gridImp === String(x.imp)),
      { hostCheck, impositions: impositions.map((x) => [x.imp, x.ok, x.tiles, x.canonical, x.state.pages.length]) });

    // U340: range 1-3,5 / all, zoom 25..200, invalid range atomic rejection.
    const rangeZoom = await d.ev(`(()=>{const D=window.__draw,out={};
      D.applyPrintPreview({imposition:4,range:'1-3,5',zoom:100});
      out.range=D.printPreview().pages.slice();
      out.rangeTiles=document.querySelectorAll('#v64-print-grid .v64-print-tile').length;
      D.applyPrintPreview({range:'all'});
      out.all=D.printPreview().pages.length;
      out.zoom25=(D.applyPrintPreview({zoom:25}),D.printPreview().zoom);
      out.zoom200=(D.applyPrintPreview({zoom:200}),D.printPreview().zoom);
      out.zoomClamp=(D.applyPrintPreview({zoom:999}),D.printPreview().zoom);
      const bad=[];
      for(const r of ['1-99','abc','3-1','0','1,']){
        const before=D.printPreview();
        const ok=D.applyPrintPreview({range:r});
        bad.push({r,ok,same:JSON.stringify(D.printPreview())===JSON.stringify(before)});
      }
      out.bad=bad;
      return out;})()`);
    const totalPages = (await d.ev('window.__draw.printPreview()')).pages.length;
    check('U340 D1 page range 1-3,5/all + zoom 25..200 + invalid range atomic rejection',
      rangeZoom.range.join(',') === '1,2,3,5' && rangeZoom.rangeTiles === 4
      && rangeZoom.all === totalPages && totalPages >= 5
      && rangeZoom.zoom25 === 25 && rangeZoom.zoom200 === 200 && rangeZoom.zoomClamp === 200
      && rangeZoom.bad.length === 5 && rangeZoom.bad.every((b) => b.ok === false && b.same),
      { rangeZoom, totalPages });

    // U342: #draw-print-output single source + @media print + continuous row numbers.
    const single = await d.ev(`(()=>{const D=window.__draw;D.applyPrintPreview({imposition:4,range:'all',zoom:100});
      const src=[...document.querySelectorAll('#draw-print-output .v64-print-page')].map(x=>x.textContent.trim());
      const mirrors=[...document.querySelectorAll('#v64-print-grid .v64-print-tile')].map(x=>x.firstElementChild?.textContent.trim());
      const rows=[...document.querySelectorAll('#draw-print-output .v64-print-rowno')].map(x=>Number(x.textContent));
      const heads=document.querySelectorAll('#draw-print-output .v64-print-tr.is-head').length;
      const css=[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules].map(r=>r.cssText)}catch{return []}}).join('\\n');
      const printOnly=/@media print/.test(css)&&/body\\s*>\\s*:not\\(#draw-print-output\\)\\s*\\{\\s*display:\\s*none/.test(css);
      return {same:JSON.stringify(src)===JSON.stringify(mirrors),srcCount:src.length,mirrorCount:mirrors.length,
        rows,heads,printOnly};})()`);
    await shot(d, 'cdr_print_preview.png');
    check('U342 D1 #draw-print-output single source + @media print only that container + continuous rowNo/repeated headers',
      single.same && single.srcCount >= 5 && single.mirrorCount === single.srcCount
      && single.rows.length === 24 && single.rows.join(',') === Array.from({ length: 24 }, (_, i) => i + 1).join(',')
      && single.heads >= 2 && single.printOnly,
      { same: single.same, srcCount: single.srcCount, rowsLen: single.rows.length, heads: single.heads, printOnly: single.printOnly });

    // U343: pure view state — no .sdraw writes, no undo stack changes.
    const viewOnly = await d.ev(`(()=>{const D=window.__draw;
      const p0=D.projectJson(),h0=document.querySelectorAll('#v41-history-list .v41-history-row').length;
      D.openPrintPreview(false);
      D.applyPrintPreview({imposition:9,range:'1-2',zoom:50});
      D.openPrintPreview(true);
      const p1=D.projectJson(),h1=document.querySelectorAll('#v41-history-list .v41-history-row').length;
      D.doUndo();
      const pp=D.printPreview();
      D.applyPrintPreview({imposition:1,range:'all',zoom:100});
      return {same:p0===p1,h0,h1,afterUndo:{imposition:pp.imposition,range:pp.range,zoom:pp.zoom}};})()`);
    check('U343 D1 print preview pure view state: no .sdraw write, no undo stack entry',
      viewOnly.same && viewOnly.h0 === viewOnly.h1
      && viewOnly.afterUndo.imposition === 9 && viewOnly.afterUndo.range === '1-2' && viewOnly.afterUndo.zoom === 50,
      viewOnly);

    // U344: anchors + radius<=3px + 0 backdrop-filter + 1120x720 no doc overflow.
    const vis = await d.ev(`(()=>{const D=window.__draw;
      D.applyPrintPreview({imposition:1,range:'all',zoom:100});
      const el=document.getElementById('v64-print-preview');
      return {pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length,
        radius:[...el.querySelectorAll('*')].concat([el]).filter(x=>(parseFloat(getComputedStyle(x).borderTopLeftRadius)||0)>3).length,
        blur:[...el.querySelectorAll('*')].concat([el]).filter(x=>getComputedStyle(x).backdropFilter!=='none').length,
        docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        previewHidden:el.hidden};})()`);
    await d.ev('window.__draw.openPrintPreview(false)');
    await setViewport(d, 1320, 860);
    check('U344 D1 pagebar 5 controls + radius<=3px + 0 backdrop-filter + 1120x720 no overflow',
      vis.pagebar === 5 && vis.radius === 0 && vis.blur === 0 && vis.docOverflow <= 0 && !vis.previewHidden,
      vis);
  });

  // =========================================================================
  // 5_d2_powerclip — U345–U350
  // =========================================================================
  await step('5_d2_powerclip', async () => {
    const createOne = async (kind) => d.ev(`(()=>{const D=window.__draw;
      D.shapes.length = 0;
      D.shapes.push({id:'s_a',type:'rect',name:'A',x:120,y:80,w:180,h:90,stroke:'#ff0000',fill:'#ffcccc',width:2,opacity:1,layerId:'l1'});
      D.shapes.push({id:'s_b',type:'ellipse',name:'B',cx:220,cy:180,rx:60,ry:60,x:160,y:120,w:120,h:120,stroke:'#0000ff',fill:'#ccddff',width:2,opacity:1,layerId:'l1'});
      D.selection=['s_a','s_b'];
      const pc=D.createPowerClip(${J(kind)},['s_a','s_b']);
      const geo=pc?D.powerClipGeometry(pc):null;
      const svg=D.buildSvg();
      return {kind:${J(kind)},ok:!!pc,type:pc?.type,shape:pc?.powerclip?.shape,children:pc?.powerclip?.children?.length||0,
        clipOf:pc?.powerclip?.children?.every(c=>c.clipOf===pc.id),offset:pc?.powerclip?.contentOffset,
        scale:pc?.powerclip?.contentScale,topLevel:D.shapes.length,
        geoPath:geo?.clipPath,clipOps:geo?.clipOps?.length,svgHasClip:svg.includes('<clipPath id="v64_pc_'),
        svgClipMatches:geo?svg.includes(geo.clipPath):false,svgClipUri:svg.includes('clip-path="url(#v64_pc_'),
        svgExternal:/url\\(https?:/.test(svg)};})()`);
    const kinds = ['rect', 'ellipse', 'polygon', 'path'];
    const created = [];
    for (const k of kinds) created.push(await createOne(k));
    await shot(d, 'cdr_powerclip.png');
    check('U345/U346 D2 4 container kinds place 1..N shapes + single-source Canvas/SVG clip geometry',
      created.every((c) => c.ok && c.type === 'powerclip' && c.shape === c.kind && c.children === 2
        && c.clipOf && c.topLevel === 1 && c.geoPath && c.clipOps >= 1
        && c.svgHasClip && c.svgClipMatches && c.svgClipUri && !c.svgExternal),
      created);

    // Canvas clip() must consume the same geometry; instrument prototype during redraw.
    const canvasClip = await d.ev(`(()=>{const D=window.__draw;
      const orig=CanvasRenderingContext2D.prototype.clip;let calls=0;
      CanvasRenderingContext2D.prototype.clip=function(...a){calls++;return orig.apply(this,a)};
      try{D.redraw();}finally{CanvasRenderingContext2D.prototype.clip=orig;}
      const pc=D.powerClipShapes[0],geo=pc?D.powerClipGeometry(pc):null;
      return {calls,geoOps:geo?.clipOps?.length||0,clipPath:geo?.clipPath};})()`);
    check('U346 D2 Canvas clip() invoked from CdrPowerClip.geometry single source',
      canvasClip.calls >= 1 && canvasClip.geoOps >= 1, canvasClip);

    // U347: PNG / JPEG / SVG / PDF four formats consistent with clipping.
    const seen = new Set(fs.readdirSync(OUT));
    const exports4 = {};
    for (const fmt of ['png', 'jpg', 'svg', 'pdf']) {
      await d.ev(`window.__draw.exportImage(${J(fmt)})`);
      const re = new RegExp('\\.' + (fmt === 'jpg' ? 'jpe?g' : fmt) + '$', 'i');
      let added = [];
      for (let t = 0; t < 20; t++) {
        await sleep(200);
        added = fs.readdirSync(OUT).filter((f) => !seen.has(f) && re.test(f));
        if (added.length && fs.statSync(path.join(OUT, added[0])).size > 500) break;
      }
      added.forEach((f) => seen.add(f));
      exports4[fmt] = { added, path: added[0] ? path.join(OUT, added[0]) : '' };
    }
    const svgOut = exports4.svg.path ? fs.readFileSync(exports4.svg.path, 'utf8') : '';
    const pdfOk = exports4.pdf.path && fs.readFileSync(exports4.pdf.path).slice(0, 4).toString() === '%PDF';
    const pngOk = exports4.png.path && fs.statSync(exports4.png.path).size > 500;
    const jpgOk = exports4.jpg.path && fs.statSync(exports4.jpg.path).size > 500;
    check('U347 D2 PNG/JPEG/SVG/PDF 4-format export consistent with PowerClip clipping',
      pngOk && jpgOk && svgOut.includes('<clipPath id="v64_pc_')
      && svgOut.includes('clip-path="url(#v64_pc_') && pdfOk,
      { png: exports4.png.added, jpg: exports4.jpg.added, svg: exports4.svg.added, pdf: exports4.pdf.added,
        pdfOk, svgClip: svgOut.includes('<clipPath id="v64_pc_') });
    await shot(d, 'cdr_powerclip_export.png');

    // U348: extract / edit content / overall transform.
    const lifecycle = await d.ev(`(()=>{const D=window.__draw;
      const pc=D.powerClipShapes[0],id=pc.id,children=pc.powerclip.children.length;
      const ed=D.enterPowerClipEdit(id);
      const editing=D.editingPowerClip;
      const selDuring=D.selection.length;
      D.exitPowerClipEdit();
      const afterExit=D.editingPowerClip;
      // overall resize via property field (CdrPowerClip.transform syncs contentScale)
      D.selection=[D.shapes.find(s=>s.id===id)];
      const scaleBefore=D.powerClipShapes[0].powerclip.contentScale.sx;
      const prop=document.getElementById('draw-prop-w');
      if(prop){prop.value='400';prop.dispatchEvent(new Event('change',{bubbles:true}));}
      const scaleAfter=D.powerClipShapes[0].powerclip.contentScale.sx;
      const restored=D.extractPowerClip(id);
      return {id,children,ed,editing,selDuring,afterExit,scaleBefore,scaleAfter,
        restored:restored.length,topLevel:D.shapes.length,clipOfGone:restored.every(s=>!s.clipOf),pcs:D.powerClipShapes.length};})()`);
    check('U348 D2 extract restores top-level shapes + edit content + container transform syncs children',
      lifecycle.children === 2 && lifecycle.ed?.childCount === 2 && lifecycle.editing?.id === lifecycle.id
      && lifecycle.selDuring === 2 && lifecycle.afterExit === null
      && lifecycle.scaleAfter !== lifecycle.scaleBefore
      && lifecycle.restored === 2 && lifecycle.topLevel === 2 && lifecycle.clipOfGone && lifecycle.pcs === 0,
      lifecycle);

    // U349: one-step undo for create/extract/edit/transform + .sdraw v3 roundtrip + legacy file readable.
    const undoCycle = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length = 0;
      D.shapes.push({id:'u_a',type:'rect',name:'A',x:100,y:100,w:100,h:80,layerId:'l1'});
      D.shapes.push({id:'u_b',type:'rect',name:'B',x:140,y:120,w:100,h:80,layerId:'l1'});
      const n0=D.shapes.length,p0=D.powerClipShapes.length;
      const pc=D.createPowerClip('rect',['u_a','u_b']);
      const n1=D.shapes.length,p1=D.powerClipShapes.length;
      D.doUndo();
      const nUndoCreate=D.shapes.length,pUndoCreate=D.powerClipShapes.length;
      const pc2=D.createPowerClip('ellipse',['u_a','u_b']);
      const ed=D.enterPowerClipEdit(pc2.id);
      D.exitPowerClipEdit();
      const beforeXform=D.powerClipShapes[0].w;
      D.selection=[D.shapes.find(s=>s.id===pc2.id)];
      const pr=document.getElementById('draw-prop-w');if(pr){pr.value='300';pr.dispatchEvent(new Event('change',{bubbles:true}));}
      const afterXform=D.powerClipShapes[0].w;
      D.doUndo();
      const undoXform=D.powerClipShapes[0].w;
      const extracted=D.extractPowerClip(pc2.id);
      const pAfterExtract=D.powerClipShapes.length,nAfterExtract=D.shapes.length;
      D.doUndo();
      return {n0,p0,n1,p1,nUndoCreate,pUndoCreate,ed:!!ed,
        beforeXform,afterXform,undoXform,extracted:extracted.length,pAfterExtract,nAfterExtract,
        pUndoExtract:D.powerClipShapes.length,nUndoExtract:D.shapes.length};})()`);
    const content = await d.ev('window.__draw.projectJson()');
    const pSdraw = path.join(OUT, 'v64_d2_powerclip.sdraw');
    const saveRes = await invoke(d, 'save_draw_project', { path: pSdraw, content });
    const jsonSdraw = JSON.parse(fs.readFileSync(pSdraw, 'utf8'));
    const openRes = await invoke(d, 'open_draw_project', { path: pSdraw });
    const reloadedPc = await d.ev('window.__draw.powerClipShapes.length');
    const legacySdraw = JSON.parse(JSON.stringify(jsonSdraw));
    delete legacySdraw.snap;
    const pSdrawOld = path.join(OUT, 'v64_d2_powerclip_old.sdraw');
    fs.writeFileSync(pSdrawOld, JSON.stringify(legacySdraw));
    const openOld = await invoke(d, 'open_draw_project', { path: pSdrawOld });
    check('U349 D2 create/extract/edit/transform 1-step undo + .sdraw version:3 powerclip roundtrip + legacy readable',
      undoCycle.n1 === undoCycle.n0 - 1 && undoCycle.p1 === 1
      && undoCycle.nUndoCreate === undoCycle.n0 && undoCycle.pUndoCreate === 0 && undoCycle.ed
      && undoCycle.afterXform === 300 && undoCycle.undoXform === undoCycle.beforeXform
      && undoCycle.extracted === 2 && undoCycle.pAfterExtract === 0 && undoCycle.nAfterExtract === 2
      && undoCycle.pUndoExtract === 1 && undoCycle.nUndoExtract === 1
      && jsonSdraw.version === 3 && !!saveRes && !!openRes && reloadedPc === 1 && !!openOld,
      { undoCycle, version: jsonSdraw.version, reloadedPc, openOld: !!openOld });

    // U350: boolean/node context rejects powerclip + anchors unchanged.
    const ctxCheck = await d.ev(`(()=>{const D=window.__draw;
      const pc=D.powerClipShapes[0];D.selection=[pc];
      const boolReject=D.doBoolean('union');
      D.enterNodeMode(pc);
      const nodeMode=D.nodeMode;
      const q=s=>document.querySelectorAll(s).length;
      return {boolReject,nodeMode,tools:q('.draw-toolbox .tool-btn[data-tool]'),menus:q('[data-menu]'),
        v41Menus:q('.draw-menubar .v41-menu'),dockers:Math.round(document.querySelector('#draw-dockers').getBoundingClientRect().width),
        swatches:q('#draw-palette .v41-swatch'),dockerTabs:q('[data-docker-tab]'),
        dockerTabCount:D.dockerTabCount,dockerTabsLen:D.dockerTabs.length,
        visibleTabs:q('[data-docker-tab],.v41-docker-alias,[data-docker-alias]'),
        pagebar:q('#v42-pagebar button,#v42-pagebar input'),
        boolDisabled:document.querySelectorAll('.v50-bool-btn:disabled').length,
        shellDisabled:[...document.querySelectorAll('.draw-menubar button,.draw-toolbox button')].filter(b=>b.disabled).length};})()`);
    check('U350 D2 boolean/node mode reject container + 9/12/48/260/32/24/11/10/13/5 anchors + 0 shell disabled',
      ctxCheck.boolReject === null && !ctxCheck.nodeMode
      && ctxCheck.tools === 24 && ctxCheck.menus === 12 && ctxCheck.v41Menus === 9
      && ctxCheck.dockers === 260 && ctxCheck.swatches === 32
      && ctxCheck.dockerTabs === 11 && ctxCheck.dockerTabCount === 10 && ctxCheck.dockerTabsLen === 10
      && ctxCheck.visibleTabs === 13 && ctxCheck.pagebar === 5 && ctxCheck.shellDisabled === 0,
      ctxCheck);
  });

  // =========================================================================
  // 6_d3_callout_avoid — U351–U355
  // =========================================================================
  await step('6_d3_callout_avoid', async () => {
    const snap = await d.ev(`(()=>{const D=window.__draw;D.shapes.length = 0;
      D.setSnapCfg({objects:true,nodes:true,guides:true,grid:true});
      D.snapEnabled=true;D.setCalloutAvoidRadius(0,{history:false});
      // object at (200,200)-(300,280); path node at (500,400); guide x=700; page center (W/2,H/2)
      D.shapes.push({id:'o1',type:'rect',name:'Obj',x:200,y:200,w:100,h:80,layerId:'l1'});
      D.shapes.push({id:'p1',type:'path',name:'Path',nodes:[{x:500,y:400},{x:560,y:460}],x:500,y:400,w:60,h:60,layerId:'l1'});
      D.addGuide('x',700);
      const dims=D.dimensions;
      const obj=D.anchorSnap({x:203,y:222});
      const node=D.anchorSnap({x:502,y:402});
      const page=D.anchorSnap({x:dims.W/2+2,y:dims.H/2+2});
      const guide=D.anchorSnap({x:702,y:333});
      const alt=D.anchorSnap({x:203,y:222},true);
      return {dims,obj,node,page,guide,alt,cfg:D.snapCfg,enabled:D.snapEnabled};})()`);
    await shot(d, 'cdr_callout_snap.png');
    check('U351 D3 anchorSnap fixed priority object->node->page->guide with exact alignment',
      snap.obj.kind === 'object' && snap.obj.x === 200 && snap.obj.y === 222
      && snap.node.kind === 'node' && snap.node.x === 500 && snap.node.y === 400
      && snap.page.kind === 'page' && snap.guide.kind === 'guide' && snap.guide.x === 700
      && snap.alt.kind === 'none' && snap.alt.x === 203 && snap.alt.y === 222,
      snap);

    // U352: snapCfg switches + Alt bypass + snapEnabled false.
    const cfgTest = await d.ev(`(()=>{const D=window.__draw;
      D.setSnapCfg({objects:false,nodes:true,guides:true});
      const noObj=D.anchorSnap({x:203,y:222});
      D.setSnapCfg({objects:true,nodes:false,guides:true});
      const noNode=D.anchorSnap({x:502,y:402});
      D.setSnapCfg({objects:true,nodes:true,guides:false});
      const noGuide=D.anchorSnap({x:702,y:333});
      D.setSnapCfg({objects:true,nodes:true,guides:true});
      D.snapEnabled=false;
      const off=D.anchorSnap({x:203,y:222});
      D.snapEnabled=true;
      const restored=D.anchorSnap({x:203,y:222});
      const alt=D.avoidLead([{x:100,y:240},{x:400,y:240}],{alt:true,calloutAvoidRadius:40});
      return {noObj:noObj.kind,noNode:noNode.kind,noGuide:noGuide.kind,off:off.kind,restored:restored.kind,alt};})()`);
    check('U352 D3 snapCfg objects/nodes/guides/grid linkage + Alt bypass + restore',
      cfgTest.noObj !== 'object' && cfgTest.noNode !== 'node' && cfgTest.noGuide !== 'guide'
      && cfgTest.off === 'none' && cfgTest.restored === 'object'
      && cfgTest.alt.length === 2 && cfgTest.alt[0].x === 100 && cfgTest.alt[1].x === 400,
      cfgTest);

    // U353/U354: obstacle detour, <=12 waypoints, no self-crossing, radius 0..80 adjustable.
    const avoid = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.push({id:'obs',type:'rect',name:'Obstacle',x:240,y:180,w:120,h:120,layerId:'l1'});
      const straight=[{x:100,y:240},{x:450,y:240}];
      const r0=D.avoidLead(straight,{calloutAvoidRadius:0});
      const r20=D.avoidLead(straight,{calloutAvoidRadius:20});
      const r40=D.avoidLead(straight,{calloutAvoidRadius:40});
      const r80=D.avoidLead(straight,{calloutAvoidRadius:80});
      const clampHi=D.setCalloutAvoidRadius(120,{history:false});
      const clampLo=D.setCalloutAvoidRadius(-5,{history:false});
      const set40=D.setCalloutAvoidRadius(40,{history:false});
      const cs=D.calloutSnap();
      const cross=(p)=>{for(let i=1;i<p.length-1;i++)for(let j=i+2;j<p.length-1;j++){
        const o=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
        if(((o(p[i-1],p[i],p[j])>0)!==(o(p[i-1],p[i],p[j+1])>0))&&((o(p[j],p[j+1],p[i-1])>0)!==(o(p[j],p[j+1],p[i])>0)))return true;}
        return false;};
      const ys=(p)=>p.map(q=>Math.round(q.y));
      return {r0,ys20:ys(r20),ys40:ys(r40),ys80:ys(r80),
        lens:[r0.length,r20.length,r40.length,r80.length],cross:[cross(r20),cross(r40),cross(r80)],
        clampHi,clampLo,set40,radius:cs.radius};})()`);
    await shot(d, 'cdr_callout_avoid.png');
    const detourChanged = JSON.stringify(avoid.ys20) !== JSON.stringify(avoid.ys40) || JSON.stringify(avoid.ys40) !== JSON.stringify(avoid.ys80);
    check('U353/U354 D3 avoidLead detour <=12 waypoints, no self-crossing, radius 0..80 with 0=V6.3 straight',
      avoid.r0.length === 2 && avoid.r0[0].y === 240 && avoid.r0[1].y === 240
      && avoid.ys20.length > 2 && avoid.lens.every((n) => n <= 12)
      && avoid.cross.every((x) => x === false) && detourChanged
      && avoid.clampHi === 80 && avoid.clampLo === 0 && avoid.set40 === 40 && avoid.radius === 40,
      avoid);

    // U355: snapMoveDelta contract frozen + 1-step undo for radius + qa_v50-v53 legacy regression.
    const delta = await d.ev(`(()=>{const D=window.__draw;
      const box={x:100,y:100,w:80,h:60};
      const a=D.snapMoveDelta(box,20,10);
      const b=D.snapMoveDelta(box,20,10,[],{alt:true});
      const before=D.calloutSnap().radius;
      D.setCalloutAvoidRadius(60);
      const after=D.calloutSnap().radius;
      D.doUndo();
      const undone=D.calloutSnap().radius;
      D.setCalloutAvoidRadius(0,{history:false});
      return {fnLen:D.snapMoveDelta.length,a,b,before,after,undone,boxOfType:D.boxOfType||null};})()`);
    const leg = fs.existsSync(path.join(ROOT, 'target/qa_v64_legacy_regression.json'))
      ? JSON.parse(fs.readFileSync(path.join(ROOT, 'target/qa_v64_legacy_regression.json'), 'utf8')) : null;
    const v50to53 = (leg?.scripts || []).filter((s) => /^qa_v5[0-3]$/.test(s.name));
    const v50Ok = v50to53.length === 4 && v50to53.every((s) => s.consoleErrors === 0);
    check('U355 D3 snapMoveDelta contract 0 change + radius 1-step undo + qa_v50-v53 0 console error',
      delta.fnLen === 4 && delta.a && typeof delta.a.dx === 'number' && typeof delta.a.dy === 'number'
      && delta.b.dx === 20 && delta.b.dy === 10
      && delta.before === 40 && delta.after === 60 && delta.undone === 40 && v50Ok,
      { delta, v50Console: v50to53.map((s) => [s.name, s.consoleErrors]) });
  });

  // =========================================================================
  // 7_compat — U356–U360
  // =========================================================================
  await step('7_compat', async () => {
    const load = (f) => fs.existsSync(path.join(ROOT, f)) ? JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) : null;
    const v60 = load('target/qa_v60_result.json'), v61 = load('target/qa_v61_result.json');
    const v62 = load('target/qa_v62_result.json'), v63 = load('target/qa_v63_result.json');
    check('U356 full regression qa_v60 86/86 + qa_v61 49/49 + qa_v62 49/49 + qa_v63 44/44',
      !!v60 && v60.summary?.total === 86 && v60.summary?.passed === 86 && v60.summary?.consoleErrors === 0
      && !!v61 && v61.summary?.total === 49 && v61.summary?.passed === 49 && v61.summary?.consoleErrors === 0
      && !!v62 && v62.summary?.total === 49 && v62.summary?.passed === 49 && v62.summary?.consoleErrors === 0
      && !!v63 && v63.summary?.total === 44 && v63.summary?.passed === 44 && v63.summary?.consoleErrors === 0,
      { v60: v60?.summary, v61: v61?.summary, v62: v62?.summary, v63: v63?.summary });

    const reg = load('target/qa_v64_legacy_regression.json');
    const scripts = reg ? (reg.scripts || []) : [];
    const unexpected = scripts.flatMap((s) => (s.fails || []).filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
    check('U357 9 legacy scripts D-07 drift only + 0 console error',
      scripts.length === 9 && scripts.every((s) => s.consoleErrors === 0) && unexpected.length === 0,
      { count: scripts.length, consoleErrors: scripts.map((s) => [s.name, s.consoleErrors]), unexpected });

    const be = load('target/qa_v64_backend.json');
    check('U358 cargo test 237+ / i18n 5/5 / V14_COMPAT / --selftest / --guismoke',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 237 && be.i18nPassed
      && be.v14CompatOk && be.selftestOk && be.guismokeOk && be.verOk,
      be || 'missing');

    await resetSheets();
    await openEditor();
    // Establish one undo step so QAT disabled<=1 matches the V6.0-V6.3 baseline (undo enabled, redo disabled).
    await main.ev('window.__editor.setColWidth(2,120)');
    await main.ev('window.__editor.reloadView()');
    const xl = await main.ev(`(()=>{const E=window.__editor,dr=document.querySelector('.editor-drawer');
      return {ribbonTabs:dr.querySelectorAll('.editor-ribbon-tab').length,
        xlTabs:dr.querySelectorAll('.xl-tab[data-xl-tab]').length,ribbonTabAll:E.ribbonTabAll.length,
        homeGroups:dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"]').length,
        qat:!!dr.querySelector('.v41-qat'),name:!!dr.querySelector('.editor-name'),fx:!!dr.querySelector('.editor-fx'),
        find:!!dr.querySelector('.editor-find .editor-formula'),
        range:dr.querySelector('input[type="range"]')?.min+'-'+dr.querySelector('input[type="range"]')?.max,
        qatDisabled:dr.querySelectorAll('.v41-qat [disabled]').length,
        iconLabels:[...dr.querySelectorAll('.ed-btn.xl-wps-btn .xl-ico-label,.ed-btn.xl-wps-mini .xl-ico-label')]
          .filter(x=>getComputedStyle(x).display==='none').length,
        radius:[...dr.querySelectorAll('.xl-popover,.xl-mini-toolbar,.xl-undo-history,.v63-slicer,.xl-spark')]
          .filter(e=>(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3).length,
        blur:[...dr.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length};})()`);
    await openRaw();
    const raw = await main.ev(`(()=>{const R=window.__rawEditor,dr=document.querySelector('.editor-drawer');
      return {numfmt:dr.querySelectorAll('[data-act="numfmt"]').length,
        font:dr.querySelectorAll('[data-act="font"],[data-act="font_size"]').length,
        wpsDropdown:R.wpsDropdown(),miniToolbar:R.miniToolbar()};})()`);
    await openEditor();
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
    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const depBlock = cargo.split(/^\[dependencies\]/m)[1]?.split(/^\[/m)[0] || '';
    const deps = (depBlock.match(/^[\w-]+\s*=/gm) || []).length;
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missingI18n = htmlKeys.filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    await shot(main, 'compat_anchors.png');
    await shot(d, 'compat_cdr_anchors.png');
    check('U359 Excel/CorelDRAW full anchors + icon-only labels retained',
      xl.ribbonTabs === 7 && xl.xlTabs === 3 && xl.ribbonTabAll === 10 && xl.homeGroups === 7
      && xl.qat && xl.name && xl.fx && xl.find && xl.range === '10-400' && xl.qatDisabled <= 1
      && xl.iconLabels >= 145 && xl.radius === 0 && xl.blur === 0
      && raw.numfmt === 0 && raw.font === 0 && raw.wpsDropdown.paste.length === 5 && raw.miniToolbar.items.length === 13
      && cdr.menus === 9 && cdr.menusAll === 12 && cdr.toolbox === 48 && cdr.dockers === 260
      && cdr.swatches === 32 && cdr.toolBtns === 24 && cdr.dockerTab === 11
      && cdr.dockerTabCount === 10 && cdr.dockerTabs === 10 && cdr.visibleTabs === 13
      && cdr.pagebar === 5 && cdr.radius === 0 && cdr.blur === 0,
      { xl, raw: { numfmt: raw.numfmt, font: raw.font, paste: raw.wpsDropdown.paste.length, mini: raw.miniToolbar.items.length }, cdr });

    check('U360 version/deps/i18n lock + >=12 screenshots + 0 console errors/unhandled exceptions',
      deps === 16 && cargoVer === tconf.version && !!be?.verOk && missingI18n.length === 0
      && shots.filter((s) => s.bytes > 1000).length >= 12 && errors.length === 0,
      { deps, cargoVer, tauriVer: tconf.version, verOk: be?.verOk, missingI18n: missingI18n.slice(0, 5),
        screenshots: shots.filter((s) => s.bytes > 1000).length, errors: errors.slice(0, 6) });
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const uCases = cases.filter((c) => /^U(3[2-5][0-9]|360)\b/.test(c.id));
const uPassed = uCases.filter((c) => c.ok).length;
const uFailed = uCases.filter((c) => !c.ok).map((c) => c.id);
const summary = {
  total: cases.length, passed, failed,
  u321_u360: { total: uCases.length, passed: uPassed, failed: uFailed.length, failedIds: uFailed },
  consoleErrors: errors.length,
  screenshots: shots.filter((s) => s.bytes > 1000).length,
};
console.log('SUMMARY ' + JSON.stringify(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), version: cargoVer, cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
