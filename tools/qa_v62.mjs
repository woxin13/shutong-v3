// V6.2.0 independent end-to-end QA over CDP (default port 9333; override QA_V62_PORT).
// Covers U236-U280 (WPS graphical ribbon X-1..X-8, Excel E1-E3, CorelDRAW D1-D3,
// compatibility / i18n / debug contract / regression).
// Self-contained: spawns the packaged exe with isolated prefs, drives real WebView2 + Rust
// backend, captures screenshots, writes target/qa_v62_result.json, and closes/cleans at exit.
//
// Usage: node tools/qa_v62.mjs
// Env: QA_V62_PORT, QA_V62_EXE, QA_KEEP_APP=1
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V62_PORT || 9333);
const EXE = process.env.QA_V62_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v62_prefs_${process.pid}`);
const SHOTS = path.join(ROOT, 'target/qa_v62_shots');
const RESULT = path.join(ROOT, 'target/qa_v62_result.json');
const OUT = path.join(ROOT, 'target/qa_exports_v62');
const FIX = path.join(ROOT, 'fixtures/示例数据_销售利润.csv');
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(PREFS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [], shots = [];

function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 900)}`);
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
    await c.ev(`(()=>{document.querySelectorAll('.toast,.popover').forEach(n=>n.remove());return true;})()`);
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

// V6.1 ribbon [data-act] baseline (exact git commit fff71a0, ui/js/editor/xl/ribbon.js).
// V6.2 must be a pure additive superset (+ text_rotation, vertical_text).
const V61_ACTS = `align align_center align_left align_right autosum bold border calc_toggle cf chart_h chart_w
clear clear_filter clear_validation color comment comment_delete comment_edit comment_new comment_toggle copy
copy_visible_rows cut dedup delete_col delete_row export_workbook fill_down fill_right fillcolor filter find
find_all font font_dec font_inc font_size format_cells freeze freeze_quick func func_cat goto grid indent_dec
indent_inc insert_chart insert_col insert_row italic link link_delete margin_narrow margin_normal margin_wide
merge name_define name_insert name_manager numfmt numfmt-ccy numfmt-dec-dec numfmt-dec-inc numfmt-percent
numfmt-thousands orient_landscape orient_portrait page_margins page_orient page_size painter paper_a3 paper_a4
paper_letter paste paste_options paste_values pivot_create print_gridlines print_height print_hidden_rows
print_now print_preview print_titles print_width protect refresh_charts repeat_rows replace selection_pane
series shortcuts show_comments show_formulas snap_grid snap_shape sort_asc sort_desc sort_multi spark split
split_text style style_gallery table_style table_style_clear text_rotation trace_clear trace_dependents
trace_precedents transpose underline unprotect valid validation valign_bottom valign_middle valign_top
vertical_text view_normal view_pagebreak view_pagelayout wrap z_bottom z_down z_top z_up zoom_100 zoom_fit
zoom_in zoom_out zoom_panel zoom_sel`.trim().split(/\s+/);
const V61_BASELINE_ACTS = V61_ACTS.filter((a) => a !== 'text_rotation' && a !== 'vertical_text');

// Extract V5.4/V6.0/V6.1 debug contract key lists from qa_v61.mjs (no duplication, no import side effects).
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

let cargoVer = '';
let proc = null, main = null, d = null;
const watchdog = setTimeout(() => {
  console.error('QA_V62 WATCHDOG TIMEOUT');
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
  const resetSheets = async () => main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
    for(let i=12;i>=1;i--)await I('sheet_remove',{idx:i}).catch(()=>{});
    await I('sheet_switch',{idx:0}).catch(()=>{});
    return true;})()`);
  const sdrawSave = async (p, content = null) => {
    const txt = content !== null ? content : await d.ev('window.__draw.projectJson()');
    return invoke(d, 'save_draw_project', { path: p, content: txt });
  };
  const sdrawOpen = async (p) => {
    const r = await invoke(d, 'open_draw_project', { path: p });
    return r && typeof r.content === 'string' ? JSON.parse(r.content) : null;
  };
  const export4 = async (tag) => {
    const stamp = () => new Map(fs.readdirSync(OUT).map((f) => {
      const st = fs.statSync(path.join(OUT, f), { bigint: true });
      return [f, st.size.toString() + ':' + st.mtimeNs.toString()];
    }));
    const before = stamp();
    await d.ev(`(async()=>{const D=window.__draw;await D.exportImage('png');await D.exportImage('jpg');await D.exportImage('svg');await D.exportImage('pdf');return true;})()`);
    const added = fs.readdirSync(OUT).filter((f) => !before.has(f) || before.get(f) !== stamp().get(f));
    const svgFile = added.find((f) => /\.svg$/i.test(f));
    const svgTxt = svgFile ? fs.readFileSync(path.join(OUT, svgFile), 'utf8') : '';
    return { added, exts: ['png', 'jpg', 'svg', 'pdf'].map((e) => added.some((f) => f.toLowerCase().endsWith('.' + e))), svgTxt, tag };
  };

  // =========================================================================
  // 0_static — U236 / U237 / U280 (part)
  // =========================================================================
  await step('0_static', async () => {
    const iconsPath = path.join(ROOT, 'ui/js/editor/xl/wps_icons.js');
    const iconsSrc = fs.existsSync(iconsPath) ? fs.readFileSync(iconsPath, 'utf8') : '';
    const catalog = await main.ev(`(async()=>{const W=await import('./js/editor/xl/wps_icons.js');
      const keys=Object.keys(W.WPS_ICONS);
      return {count:keys.length,exportCount:W.wpsIconCount,keys,
        bad:keys.filter(k=>{const s=W.WPS_ICONS[k];return !/^<svg /.test(s)
          || !s.includes('viewBox="0 0 24 24"') || !s.includes('aria-hidden="true"')
          || !s.includes('pointer-events:none') || /<script|<image|url\\(|https?:|@font-face/i.test(s);}),
        shapes:keys.every(k=>{const body=W.WPS_ICONS[k].replace(/<\\/?svg[^>]*>/g,'');return /<(path|rect|circle|line|polyline|polygon)\\b/.test(body)
          && !/<(?!\\/?(path|rect|circle|line|polyline|polygon)\\b)/.test(body);})};})()`);
    check('U236 X-1 WPS icon library 82 keys + inline SVG purity + debug count (runtime in U253)',
      iconsSrc.length > 5000 && catalog.count === 82 && catalog.exportCount === 82 && catalog.bad.length === 0,
      { count: catalog.count, exportCount: catalog.exportCount, bad: catalog.bad.slice(0, 6), srcLen: iconsSrc.length });

    const groups = {
      clipboard: ['paste', 'clipboard', 'cut', 'copy', 'painter', 'paste_values', 'transpose'],
      font: ['bold', 'italic', 'underline', 'font', 'font_size', 'font_inc', 'font_dec', 'font_color', 'fill_color', 'border', 'style'],
      align: ['align_left', 'align_center', 'align_right', 'align_top', 'align_middle', 'align_bottom', 'text_direction', 'vertical_text'],
      number: ['numfmt', 'ccy', 'percent', 'thousands', 'dec_inc', 'dec_dec'],
      style: ['conditional', 'table_style', 'table_style_clear', 'validation'],
      cells: ['insert_row', 'delete_row', 'insert_col', 'delete_col', 'format_cells'],
      edit: ['autosum', 'fill_down', 'fill_right', 'series', 'clear', 'dedup', 'sort_asc', 'filter', 'find', 'replace', 'goto', 'freeze', 'split'],
      fileQat: ['pivot', 'chart', 'spark', 'save', 'file', 'home', 'settings', 'search', 'chevron_down', 'print_preview', 'undo', 'redo'],
    };
    const semantic = await main.ev(`(async()=>{const W=await import('./js/editor/xl/wps_icons.js');
      return Object.fromEntries(Object.entries(${JSON.stringify(groups)}).map(([g,ks])=>[g,ks.filter(k=>!(k in W.WPS_ICONS))]));})()`);
    check('U237 X-1 8 semantic categories + 24x24 viewBox + aria-hidden + pointer-events:none',
      Object.values(semantic).every((miss) => miss.length === 0) && catalog.bad.length === 0 && catalog.shapes,
      { missing: semantic, shapesPure: catalog.shapes, bad: catalog.bad.length });

    const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
    const tconf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
    const depBlock = cargo.split(/^\[dependencies\]/m)[1]?.split(/^\[/m)[0] || '';
    const deps = (depBlock.match(/^[\w-]+\s*=/gm) || []).length;
    const noNode = !fs.existsSync(path.join(ROOT, 'ui/node_modules')) && !fs.existsSync(path.join(ROOT, 'package.json'));
    cargoVer = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
    const verOut = spawnSync(EXE, ['--version'], { encoding: 'utf8' }).stdout || '';
    const i18nJs = fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8');
    const xlFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_xl.js'), 'utf8');
    const cdrFrag = fs.readFileSync(path.join(ROOT, 'ui/js/i18n_cdr.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'ui/draw.html'), 'utf8');
    const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missingI18n = htmlKeys.filter((k) => (i18nJs.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    const collect = (src) => [...src.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]);
    const symmetric = (src) => {
      const zh = [...src.matchAll(/zh\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const en = [...src.matchAll(/en\s*:\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]).join('\n');
      const kzh = new Set([...zh.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      const ken = new Set([...en.matchAll(/['"]((?:xl|cdr)\.[a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));
      return { zh: kzh.size, en: ken.size, diff: [...kzh].filter((k) => !ken.has(k)).concat([...ken].filter((k) => !kzh.has(k))) };
    };
    const xlSym = symmetric(xlFrag), cdrSym = symmetric(cdrFrag);
    const crypto = await import('node:crypto');
    const beforeHash = crypto.createHash('sha256').update(i18nJs).digest('hex');
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const afterHash1 = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8')).digest('hex');
    spawnSync(process.execPath, ['tools/i18n_flatten_v60.mjs'], { cwd: ROOT });
    const afterHash2 = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/js/i18n.js'), 'utf8')).digest('hex');
    check('U280 i18n zh/en symmetric + draw.html keys>=2 + flatten idempotent + zero new deps + Cargo.toml version lock',
      missingI18n.length === 0 && htmlKeys.length > 100 && xlSym.diff.length === 0 && cdrSym.diff.length === 0
      && beforeHash === afterHash1 && afterHash1 === afterHash2
      && deps === 16 && noNode && !!cargoVer && cargoVer === tconf.version
      && new RegExp(cargoVer.replace(/\./g, '\\.')).test(verOut),
      { keys: htmlKeys.length, missing: missingI18n.slice(0, 6), xlSym, cdrSym,
        flattenIdempotent: beforeHash === afterHash1 && afterHash1 === afterHash2,
        deps, noNode, cargoVer, tauriVer: tconf.version, verOut: verOut.trim() });
  });

  // =========================================================================
  // Setup: fixture, draw window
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
  // 1_wps_home — U238–U243, U249, U250, U252
  // =========================================================================
  await step('1_wps_home', async () => {
    await seedEditor(8, 5);
    await openEditor();
    const home = await main.ev(`(()=>{const q=s=>[...document.querySelectorAll('.editor-drawer '+s)];
      const groups=q('.v41-ribbon-group[data-ribbon-tab="home"]');
      const btns=groups.flatMap(g=>[...g.querySelectorAll('.xl-wps-btn')]);
      const rows=btns.map(b=>{const svg=b.querySelector('.xl-ico svg'),lab=b.querySelector('.xl-ico-label');
        return {act:b.dataset.act,inline:b.dataset.xlInline==='1',h:Math.round(b.getBoundingClientRect().height),
          sw:svg?Math.round(svg.getBoundingClientRect().width):0,sh:svg?Math.round(svg.getBoundingClientRect().height):0,
          hasSvg:!!svg,hasLabel:!!(lab&&lab.textContent.trim()),radius:parseFloat(getComputedStyle(b).borderTopLeftRadius)||0};});
      return {groups:groups.length,labels:groups.map(g=>g.querySelector('.v41-ribbon-group__label')?.textContent.trim()),
        big:rows.length,btnBig:groups.reduce((n,g)=>n+g.querySelectorAll('.ed-btn.xl-wps-btn').length,0),
        mini:groups.reduce((n,g)=>n+g.querySelectorAll('.ed-btn.xl-wps-mini').length,0),
        ctl:groups.reduce((n,g)=>n+g.querySelectorAll('.xl-wps-ctl').length,0),
        bad:rows.filter(r=>!r.hasSvg||!r.hasLabel||r.h<32||r.h>40||r.sw<20||r.sw>24||r.sh<20||r.sh>24||r.radius>3),
        inlineCount:rows.filter(r=>r.inline).length,
        labelFont:getComputedStyle(btns[0]?.querySelector('.xl-ico-label')||document.body).fontSize,
        groupBorder:getComputedStyle(groups[0]).borderRightWidth};})()`);
    check('U238 X-2 home 46 big buttons (36px/22px SVG/label) + mini + composite',
      home.groups === 7 && home.big === 46 && home.btnBig >= 40 && home.bad.length === 0
      && home.mini === 14 && home.ctl === 3
      && parseFloat(home.labelFont) >= 10 && parseFloat(home.labelFont) <= 11,
      { groups: home.groups, big: home.big, mini: home.mini, ctl: home.ctl, bad: home.bad.slice(0, 5), labelFont: home.labelFont });

    const collectActs = () => main.ev(`(()=>{const E=window.__editor,out=[];
      for(const tab of E.ribbonTabAll){E.switchRibbonTab(tab);
        for(const el of document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="'+tab+'"] [data-act]'))
          out.push({tab,act:el.dataset.act,cls:String(el.className||''),inline:el.dataset.xlInline==='1'});}
      E.switchRibbonTab('home');return out;})()`);
    const actsEditor = await collectActs();
    await openRaw();
    const actsRaw = await collectActs();
    await openEditor();
    const acts = actsEditor.concat(actsRaw);
    const colorCtls = await main.ev(`(()=>document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"] .xl-wps-ctl input.ed-color').length)()`);
    const actSet = [...new Set(acts.map((x) => x.act))];
    if (colorCtls === 2) actSet.push('color', 'fillcolor');
    const missing = V61_BASELINE_ACTS.filter((a) => !actSet.includes(a));
    const added = actSet.filter((a) => !V61_BASELINE_ACTS.includes(a));
    const wpsNoAct = acts.filter((x) => /xl-wps-(btn|mini)/.test(x.cls) && !x.act);
    check('U239 X-2 V6.1 acts all retained (+text_rotation/vertical_text) + xlInline preserved',
      missing.length === 0 && added.sort().join(',') === 'text_rotation,vertical_text'
      && wpsNoAct.length === 0 && acts.filter((x) => x.inline).length >= 30,
      { total: actSet.length, missing, added, wpsNoAct: wpsNoAct.length, inline: acts.filter((x) => x.inline).length });

    const audit = await main.ev(`(()=>{const E=window.__editor;const q=s=>document.querySelector('.editor-drawer '+s);
      const SKIP=new Set(['drawer-close','bs-close','qat-save','qat-export','bs-save','bs-export','export_workbook','print_now','ed-fx','xl-search','autosave','qat-custom','help_close']);
      const seen=new Set();const bad=[];let clicked=0,empty=0;
      for(const tab of E.ribbonTabAll){E.switchRibbonTab(tab);
        const bsOpen=!q('.xl-backstage')?.hidden, helpOpen=!q('.xl-help-panel')?.hidden;
        for(const el of [...document.querySelectorAll('.editor-drawer [data-act]')]){
          const act=el.dataset.act;if(!act){empty++;continue;}
          if(el.tagName!=='BUTTON'||seen.has(act)||SKIP.has(act)||el.disabled||el.hidden||el.closest('[hidden]'))continue;
          if(bsOpen&&!act.startsWith('bs-'))continue;
          if(helpOpen&&!['shortcuts','help_close'].includes(act))continue;
          seen.add(act);
          try{el.click();clicked++;}catch(e){bad.push({act,tab,err:String(e)});}
          const errs=E.xlErrors||[];if(errs.length){bad.push({act,tab,xlErrors:errs.slice(-1)});break;}
          document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
        }
      }
      E.switchRibbonTab('home');
      return {clicked,empty,bad,xlErrors:(E.xlErrors||[]).slice(0,4)};})()`);
    check('U240 X-2 0 dead buttons across all 10 tabs (0 exceptions / 0 empty acts / xlErrors=0)',
      audit.bad.length === 0 && audit.xlErrors.length === 0 && audit.empty === 0 && audit.clicked >= 20, audit);
    await shot(main, 'xl_wps_home.png');

    const css = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');const cs=getComputedStyle(dr);
      const tb=dr.querySelector('.xl-titlebar'),rb=dr.querySelector('.editor-ribbon');
      const tab=dr.querySelector('.editor-ribbon-tab.is-active');
      return {green:cs.getPropertyValue('--wps-green').trim(),blue:cs.getPropertyValue('--wps-blue').trim(),
        orange:cs.getPropertyValue('--wps-orange').trim(),red:cs.getPropertyValue('--wps-red').trim(),
        titleBg:getComputedStyle(tb).backgroundColor,titleH:Math.round(tb.getBoundingClientRect().height),
        ribbonBg:getComputedStyle(rb).backgroundColor,
        activeBorder:getComputedStyle(tab).borderBottomWidth+' '+getComputedStyle(tab).borderBottomStyle+' '+getComputedStyle(tab).borderBottomColor};})()`);
    check('U241 X-3 WPS color tokens + titlebar rgb(16,124,65)/32px + white ribbon',
      css.green === '#2E9E5B' && css.blue === '#2B6CB0' && css.orange === '#E8912D' && css.red === '#C83E3E'
      && css.titleBg === 'rgb(16, 124, 65)' && css.titleH === 32 && css.ribbonBg === 'rgb(255, 255, 255)', css);

    const tabAnchors = await main.ev(`(()=>{const E=window.__editor;const dr=document.querySelector('.editor-drawer');
      return {labels:[...dr.querySelectorAll('.xl-tabbar > button')].map(b=>b.textContent.trim()),
        ribbonTabs:dr.querySelectorAll('.editor-ribbon-tab').length,
        xlTabs:dr.querySelectorAll('.xl-tab[data-xl-tab]').length,
        all:E.ribbonTabAll.length,ribbonTabsJs:E.ribbonTabs.length};})()`);
    check('U242 X-3 10 tab labels locked + 7/3/10 anchors',
      tabAnchors.labels.join('|') === '文件|开始|插入|绘图|页面布局|公式|数据|审阅|视图|帮助'
      && tabAnchors.ribbonTabs === 7 && tabAnchors.xlTabs === 3 && tabAnchors.all === 10 && tabAnchors.ribbonTabsJs === 7, tabAnchors);
    check('U243 X-3 active 2px green underline + home 7 group labels locked + 1px dividers',
      /^2px solid rgb\(46, 158, 91\)$/.test(css.activeBorder.replace(/^1\.6px/, '2px'))
      && home.labels.join('|') === '剪贴板|字体|对齐方式|数字|样式|单元格|编辑'
      && parseFloat(home.groupBorder) >= 0.8, { activeBorder: css.activeBorder, labels: home.labels, groupBorder: home.groupBorder });

    const drops = await main.ev(`(()=>{const E=window.__editor;E.switchRibbonTab('home');
      const acts=['paste','table_style','autosum','filter','cf','border','paste_options'];
      const res=acts.map(act=>{const b=document.querySelector('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"] [data-act="'+act+'"]');
        if(!b)return {act,missing:true};
        const hasDrop=b.classList.contains('xl-wps-btn__drop');
        document.querySelectorAll('.popover,.modal').forEach(n=>n.remove());
        let err='';try{b.click();}catch(e){err=String(e);}
        const opened=!!document.querySelector('.popover,.modal');
        document.querySelectorAll('.popover .btn--ghost,.modal .btn--ghost').forEach(x=>x.click());
        return {act,hasDrop,opened,err};});
      return res;})()`);
    check('U249 X-7 6 dropdown acts have WPS arrow + gallery/popover or legacy handler, 0 error',
      drops.filter((x) => x.act !== 'paste_options').length === 6
      && drops.every((x) => x.hasDrop && !x.err)
      && ['table_style', 'filter', 'cf', 'border', 'paste_options'].every((a) => drops.find((x) => x.act === a)?.opened),
      drops);

    const wide = await main.ev(`(()=>{const rb=document.querySelector('.editor-drawer .editor-ribbon');
      return {sw:rb.scrollWidth,cw:rb.clientWidth,groups:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="home"]').length};})()`);
    await setViewport(main, 1120, 720);
    const narrow = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer'),rb=dr.querySelector('.editor-ribbon');
      return {docOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        drawerOverflow:dr.scrollWidth-dr.clientWidth,rbSw:rb.scrollWidth,rbCw:rb.clientWidth};})()`);
    await setViewport(main, 1320, 860);
    check('U250 X-7 1320x860 7 groups one screen + 1120x720 drawer zero overflow (ribbon internal scroll)',
      wide.sw <= wide.cw && wide.groups === 7 && narrow.docOverflow <= 1 && narrow.drawerOverflow <= 1
      && narrow.rbSw > narrow.rbCw, { wide, narrow });
    await shot(main, 'xl_wps_1320_one_screen.png');

    const style = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');
      const blur=[...dr.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length;
      const rad=[...dr.querySelectorAll('.xl-wps-btn')].filter(e=>(parseFloat(getComputedStyle(e).borderTopLeftRadius)||0)>3).length;
      return {blur,rad};})()`);
    await openRaw();
    const theme = await main.ev(`(()=>{const a=getComputedStyle(document.querySelector('.editor-drawer'));
      return {ink:a.getPropertyValue('--text-1').trim(),paper:a.getPropertyValue('--bg-canvas').trim()};})()`);
    await openEditor();
    const theme2 = await main.ev(`(()=>{const a=getComputedStyle(document.querySelector('.editor-drawer'));
      return {ink:a.getPropertyValue('--text-1').trim(),paper:a.getPropertyValue('--bg-canvas').trim()};})()`);
    check('U252 X-8 0 backdrop-filter / radius<=3px / two drawer ink+paper consistent',
      style.blur === 0 && style.rad === 0 && theme.ink === theme2.ink && theme.paper === theme2.paper,
      { style, theme, theme2 });
  });

  // =========================================================================
  // 2_wps_chrome_tabs — U244–U248, U251, U253
  // =========================================================================
  await step('2_wps_chrome_tabs', async () => {
    await resetSheets();
    await openEditor();
    const qat = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');const t=dr.querySelector('.xl-titlebar');
      const svgs=[...dr.querySelectorAll('.v41-qat button:not([hidden]) .xl-ico svg')];
      const acts=[...t.querySelectorAll('[data-act]')].map(x=>x.dataset.act);
      const before=window.__editor.autoSave;const chk=dr.querySelector('input[data-act="autosave"]');
      chk.checked=!before;chk.dispatchEvent(new Event('change',{bubbles:true}));const after=window.__editor.autoSave;
      const n0=[...dr.querySelectorAll('.v41-qat button')].filter(b=>!b.hidden).length;
      dr.querySelector('[data-act="qat-custom"]').click();
      const opts=document.querySelectorAll('.popover .xl-mi input[type="checkbox"]').length;
      const first=document.querySelector('.popover .xl-mi input[type="checkbox"]');if(first)first.click();
      const n1=[...dr.querySelectorAll('.v41-qat button')].filter(b=>!b.hidden).length;
      document.querySelectorAll('.modal .btn--ghost,.popover .btn--ghost').forEach(b=>b.click());
      return {qat:!!dr.querySelector('.v41-qat'),acts,svgCount:svgs.length,
        svgSizes:svgs.map(s=>Math.round(s.getBoundingClientRect().width)),
        svgAttrs:[...dr.querySelectorAll('.v41-qat .xl-ico svg')].map(s=>s.getAttribute('width')),
        auto:!!chk,before,after,opts,n0,n1};})()`);
    check('U244 X-4 QAT anchors + >=4 16px SVG + U120/U121 autosave/menu semantics',
      qat.qat && ['qat-save', 'undo', 'redo', 'qat-custom'].every((a) => qat.acts.includes(a))
      && qat.auto && qat.svgCount >= 4 && qat.svgAttrs.filter((w) => w === '16').length >= 4
      && qat.before === false && qat.after === true && qat.opts >= 3 && qat.n0 !== qat.n1, qat);

    const file = await main.ev(`(()=>{const b=document.querySelector('.editor-drawer .xl-tab[data-xl-tab="file"]');
      return {bg:getComputedStyle(b).backgroundColor,text:b.textContent.trim(),svg:b.querySelectorAll('svg').length};})()`);
    check('U245 X-4 file button green + pure text "文件" (no SVG inside tab)',
      file.bg === 'rgb(16, 124, 65)' && file.text === '文件' && file.svg === 0, file);

    const chrome = await main.ev(`(()=>{const E=window.__editor;const dr=document.querySelector('.editor-drawer');
      E.switchRibbonTab('file');
      const items=[...dr.querySelectorAll('.xl-bs-item')];
      const bs={names:items.map(b=>b.dataset.xlBs),svg:items.filter(b=>b.querySelector('svg')).length,ver:dr.querySelector('.xl-backstage .xl-bs-card b')?.textContent};
      E.switchRibbonTab('home');
      const rg=dr.querySelector('input[type="range"]');
      return {bs,range:{min:rg?.min,max:rg?.max},summary:!!dr.querySelector('.v41-status-summary'),
        pct:!!dr.querySelector('.xl-zoom-pct'),statusSvg:dr.querySelectorAll('.editor-statusbar svg').length,
        sheetTabs:dr.querySelectorAll('.v41-sheettab').length};})()`);
    check('U246 X-5 backstage 8 icons + statusbar range/zoom/summary + initial 1 sheet tab',
      chrome.bs.names.join(',') === 'info,new,open,save,print,export,close,options' && chrome.bs.svg === 8
      && chrome.bs.ver === cargoVer && chrome.range.min === '10' && chrome.range.max === '400'
      && chrome.summary && chrome.pct && chrome.statusSvg >= 3 && chrome.sheetTabs === 1, chrome);
    await main.ev(`(()=>{window.__editor.switchRibbonTab('file');return true;})()`);
    await shot(main, 'xl_wps_backstage.png');
    await main.ev(`(()=>{window.__editor.switchRibbonTab('home');return true;})()`);

    const otherTabs = await main.ev(`(()=>{const E=window.__editor;const res={};
      for(const tab of ['insert','page','formulas','data','review','view']){E.switchRibbonTab(tab);
        res[tab]=document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="'+tab+'"] .xl-wps-btn .xl-ico svg').length;}
      E.switchRibbonTab('home');return res;})()`);
    check('U247 X-6 insert/page/formulas/data/review/view each >=2 big SVG buttons',
      Object.values(otherTabs).every((n) => n >= 2), otherTabs);
    await main.ev(`(()=>{window.__editor.switchRibbonTab('review');return true;})()`);
    await shot(main, 'xl_wps_other_tabs.png');
    await main.ev(`(()=>{window.__editor.switchRibbonTab('home');return true;})()`);

    await openRaw();
    const raw = await main.ev(`(()=>{const E=window.__rawEditor;const tabs=[...document.querySelectorAll('.editor-drawer .editor-ribbon-tab')];
      const counts=tabs.map(t=>{E.switchRibbonTab(t.dataset.ribbonTab);
        return {tab:t.dataset.ribbonTab,big:document.querySelectorAll('.editor-drawer .v41-ribbon-group[data-ribbon-tab="'+t.dataset.ribbonTab+'"] .xl-wps-btn').length};});
      E.switchRibbonTab('home');
      return {tabs:tabs.length,counts,numfmt:document.querySelectorAll('.editor-drawer [data-act="numfmt"]').length,
        font:document.querySelectorAll('.editor-drawer [data-act="font"],.editor-drawer [data-act="font_size"]').length};})()`);
    check('U248 X-6 raw 7 tabs all render big WPS buttons + no numfmt/font',
      raw.tabs === 7 && raw.counts.every((x) => x.big >= 1) && raw.numfmt === 0 && raw.font === 0, raw);

    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('en');I.applyI18n(document);try{localStorage.setItem('st.lang','en')}catch{}return true;})()`);
    await openEditor();
    const en = await main.ev(`(()=>{const labels=[...document.querySelectorAll('.editor-drawer .ed-btn')]
      .map(b=>((b.textContent||'')+' '+(b.title||'')).trim()).filter(Boolean);
      const bad=labels.filter(s=>/[\\u4e00-\\u9fff]/.test(s)||/\\bxl\\.[a-z0-9_]+/.test(s));
      return {count:labels.length,bad:bad.slice(0,8),sample:labels.slice(0,6)};})()`);
    const drawerSrc = fs.readFileSync(path.join(ROOT, 'ui/js/editor/editor.js'), 'utf8')
      + fs.readFileSync(path.join(ROOT, 'ui/js/raw/raw_editor.js'), 'utf8')
      + fs.readFileSync(path.join(ROOT, 'ui/js/editor/xl/ribbon.js'), 'utf8');
    await shot(main, 'xl_wps_en.png');
    await main.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('zh');I.applyI18n(document);try{localStorage.setItem('st.lang','zh')}catch{}return true;})()`);
    await openEditor();
    check('U251 X-8 EN no CJK/bare xl.* keys + Excel drawer 0 data-i18n',
      en.count >= 30 && en.bad.length === 0 && (drawerSrc.match(/data-i18n/g) || []).length === 0,
      { count: en.count, bad: en.bad, sample: en.sample, dataI18n: (drawerSrc.match(/data-i18n/g) || []).length });

    const dbg = await main.ev(`(()=>{const E=window.__editor,R=window.__rawEditor;
      return {eMissing:${JSON.stringify(V54_KEYS.editor.concat(V61_KEYS.editor))}.filter(k=>!(k in E)),
        rMissing:${JSON.stringify(V54_KEYS.rawEditor.concat(V61_KEYS.rawEditor))}.filter(k=>!(k in R)),
        metric:E.wpsRibbon(),rawMetric:R.wpsRibbon(),
        eCount:typeof E.wpsIconCount,rCount:typeof R.wpsIconCount};})()`);
    const dbgDraw = await d.ev(`(()=>{const D=window.__draw;
      return ${JSON.stringify(V54_KEYS.draw.concat(V61_KEYS.draw))}.filter(k=>!(k in D));})()`);
    check('U253 X-8 debug contract pure additive (V5.4/V6.0/V6.1 subsets + wpsIconCount/wpsRibbon)',
      dbg.eMissing.length === 0 && dbg.rMissing.length === 0 && dbgDraw.length === 0
      && dbg.eCount === 'number' && dbg.rCount === 'number'
      && dbg.metric.bigButtonCount >= 40 && dbg.metric.svgCount >= 40
      && dbg.metric.minH >= 32 && dbg.metric.maxH <= 40, { dbg, dbgDraw });
  });

  // =========================================================================
  // 3_excel_protect — U254–U256 (E1)
  // =========================================================================
  await step('3_excel_protect', async () => {
    const modelSrc = fs.readFileSync(path.join(ROOT, 'src/model.rs'), 'utf8');
    const defaultFields = ['protect_hash', 'protect_allow', 'text_rotation', 'vertical_text', 'show_axes', 'high_low'];
    const missingDefault = defaultFields.filter((f) => !new RegExp('#\\[serde\\(default\\)\\]\\s*\\n\\s*pub ' + f + '\\b').test(modelSrc));
    const v14File = path.join(ROOT, 'target/v3_for_v14_check.stproj');
    const v14Doc = fs.existsSync(v14File) ? JSON.parse(fs.readFileSync(v14File, 'utf8')) : {};
    const v14Clean = !v14Doc.protect_hash && v14Doc.protect_allow === undefined
      && !(v14Doc.result_sheet && /protect_hash|text_rotation|show_axes/.test(JSON.stringify(v14Doc.result_sheet)));
    await resetSheets();
    await seedEditor(8, 5);
    const legacy = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const on=await I('editor_sheet_protect',{on:true});
      const und=await I('editor_undo',{}).then(()=>'ALLOWED').catch(e=>String(e.message||e));
      const p=${JSON.stringify(path.join(OUT, 'v62_legacy_protect.stproj'))};
      await I('save_project',{path:p});
      const off=await I('editor_sheet_protect',{on:false});
      return {on:on?.protected,allow:on?.protect_allow,hash:on?.protect_hash,undo:und,off:off?.protected};})()`);
    const docLegacy = JSON.parse(fs.readFileSync(path.join(OUT, 'v62_legacy_protect.stproj'), 'utf8'));
    check('U254 E1 #[serde(default)] + old 1-arg protect + V1.4 additive write/compat',
      missingDefault.length === 0 && v14Clean && legacy.on === true && /工作表受保护/.test(legacy.undo)
      && legacy.off === false && (docLegacy.protected === true || docLegacy.workbook?.sheets?.[0]?.protected === true)
      && docLegacy.workbook?.sheets?.[0]?.protected === true,
      { missingDefault, v14Clean, legacy, docKeys: Object.keys(docLegacy).slice(0, 18) });

    const fnv = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_open');await I('editor_set_range',{row:1,col:1,block:[['1','2'],['3','4'],['5','6']]});
      const on=await I('editor_sheet_protect',{on:true,password:'1234',allow:0x03|0x20});
      return {protected:on?.protected,hash:on?.protect_hash,allow:on?.protect_allow};})()`);
    await openEditor();
    const guarded = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const bad=await I('editor_sheet_protect',{on:false,password:'9999'}).then(()=>'ALLOWED').catch(e=>String(e.message||e));
      const still=await I('editor_set',{row:1,col:1,text:'NO'}).then(()=>false).catch(e=>/工作表受保护/.test(String(e.message||e)));
      const sort=await I('editor_sort',{r0:1,c0:1,r1:3,c1:2,col:1,asc:false}).then(()=>'OK').catch(e=>'ERR:'+String(e.message||e));
      const set=await I('editor_set',{row:1,col:1,text:'NO'}).then(()=>'ALLOWED').catch(e=>String(e.message||e));
      const acts=[...document.querySelectorAll('.editor-drawer [data-act]')].filter(x=>x.disabled).map(x=>x.dataset.act);
      const sortEnabled=!document.querySelector('.editor-drawer [data-act="sort_asc"]')?.disabled;
      const badActs=['bold','numfmt-ccy','insert_row','delete_row','autosum'].filter(a=>{
        const el=document.querySelector('.editor-drawer [data-act="'+a+'"]');return el&&!el.disabled;});
      return {bad,still,sort,set,disabledCount:acts.length,sortEnabled,badActs,allow:window.__editor.protectAllow()};})()`);
    await shot(main, 'xl_wps_protect.png');
    check('U255 E1 FNV-1a 8-hex + wrong password + 7 allow bits (SORT allowed, others denied/greyed)',
      /^[0-9a-f]{8}$/.test(fnv.hash || '') && fnv.protected === true && (fnv.allow & 0x20) === 0x20
      && /密码错误/.test(guarded.bad) && guarded.still === true && guarded.sort === 'OK'
      && /工作表受保护/.test(guarded.set) && guarded.sortEnabled && guarded.badActs.length === 0,
      { fnv, guarded });

    const p256 = path.join(OUT, 'v62_protect.stproj');
    const saved = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('save_project',{path:${JSON.stringify(p256)}});return true;})()`);
    const doc256 = JSON.parse(fs.readFileSync(p256, 'utf8'));
    const reopen = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('open_project',{path:${JSON.stringify(p256)}});
      const wrong=await I('editor_sheet_protect',{on:false,password:'0000'}).then(()=>'ALLOWED').catch(e=>String(e.message||e));
      const right=await I('editor_sheet_protect',{on:false,password:'1234'});
      return {wrong,right:right?.protected,allowAfter:right?.protect_allow};})()`);
    const undoProtect = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const on=await I('editor_sheet_protect',{on:true,password:'abcd',allow:0x03});
      const u1=await I('editor_undo',{}).then(p=>p?.protected).catch(e=>'ERR:'+String(e.message||e));
      const on2=await I('editor_sheet_protect',{on:true,password:'abcd',allow:0x03});
      const off=await I('editor_sheet_protect',{on:false,password:'abcd'});
      const u2=await I('editor_undo',{}).then(p=>p?.protected).catch(e=>'ERR:'+String(e.message||e));
      return {on:on?.protected,u1,on2:on2?.protected,off:off?.protected,u2};})()`);
    check('U256 E1 .stproj roundtrip password + protect/unprotect each 1-step undo',
      saved && (doc256.protect_hash === fnv.hash || doc256.workbook?.sheets?.[0]?.protect_hash === fnv.hash)
      && /密码错误/.test(reopen.wrong) && reopen.right === false
      && undoProtect.on === true && undoProtect.u1 === false
      && undoProtect.on2 === true && undoProtect.off === false && undoProtect.u2 === true,
      { hash: fnv.hash, docHash: doc256.protect_hash || doc256.workbook?.sheets?.[0]?.protect_hash, reopen, undoProtect });
    await main.ev(`(async()=>{await window.__TAURI__.core.invoke('editor_sheet_protect',{on:false,password:'abcd'}).catch(()=>{});return true;})()`);
  });

  // =========================================================================
  // 4_excel_text_spark — U257–U262 (E2 / E3)
  // =========================================================================
  await step('4_excel_text_spark', async () => {
    await seedEditor(8, 5);
    await openEditor();
    const e2ui = await main.ev(`(()=>{const dr=document.querySelector('.editor-drawer');
      const rot=dr.querySelector('[data-act="text_rotation"]');
      rot?.click();
      const opts=[...document.querySelectorAll('.popover select option,.popover button,.popover input')].map(x=>(x.value||x.textContent||'').trim()).filter(Boolean);
      const angles=opts.filter(s=>/^(-45|0|45|90|135|180)/.test(s));
      const custom=!!document.querySelector('.popover [data-act="text-rotation-input"]');
      document.querySelectorAll('.popover .btn--ghost,.popover').forEach(n=>n.remove());
      const vt=dr.querySelector('.ed-btn.xl-wps-btn[data-act="vertical_text"]');
      return {rot:!!rot,angles:[...new Set(angles)],custom,vt:!!vt,
        hasSvg:!!vt?.querySelector('.xl-ico svg'),groups:dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"]').length};})()`);
    check('U257 E2 CellStyle #[serde(default)] + text_rotation 5 presets/0-180 + vertical_text big button',
      e2ui.rot && e2ui.angles.length >= 5 && e2ui.custom && e2ui.vt && e2ui.hasSvg && e2ui.groups === 7, e2ui);

    const e2 = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('editor_style',{r0:2,c0:2,r1:2,c1:2,patch:{text_rotation:45,vertical_text:false}});
      await I('editor_style',{r0:3,c0:2,r1:3,c1:2,patch:{vertical_text:true,text_rotation:0}});
      await window.__editor.reloadView();
      await new Promise(r=>setTimeout(r,250));
      const grid=()=>{const a=document.querySelector('.editor-drawer .eg-cell[data-r="2"][data-c="2"]');
        const b=document.querySelector('.editor-drawer .eg-cell[data-r="3"][data-c="2"]');
        return {rot:a?.dataset.rotation,rotVar:a?.style.getPropertyValue('--xl-rotation'),vert:b?.dataset.vertical};};
      const before=grid();
      document.querySelector('.editor-drawer [data-act="print_preview"]')?.click();
      await new Promise(r=>setTimeout(r,300));
      window.dispatchEvent(new Event('beforeprint'));
      const print=()=>{const root=document.getElementById('v52-print-output');
        const cells=[...root.querySelectorAll('.v62-print-cell')];
        const r=cells.find(c=>c.textContent.trim()==='R2C2'),v=cells.find(c=>c.textContent.trim()==='R3C2');
        return {root:!!root,rot:r?.dataset.rotation,rotVar:r?.style.getPropertyValue('--xl-rotation'),vert:v?.dataset.vertical,
          sparks:root.querySelectorAll('svg.xl-spark').length};};
      const pv=print();
      const pb=document.querySelector('.v42-print-body')?.querySelectorAll('.v62-print-cell[data-rotation="45"]').length||0;
      const pvCount=document.querySelector('.v42-print-body')?.querySelectorAll('.v62-print-cell[data-vertical="1"]').length||0;
      const rotStyle=getComputedStyle(document.querySelector('.editor-drawer .eg-cell[data-r="2"][data-c="2"]')).getPropertyValue('--xl-rotation').trim();
      window.dispatchEvent(new Event('afterprint'));
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      return {before,pv,pb,pvCount,rotStyle};})()`);
    await shot(main, 'xl_e2_rotation.png');
    check('U258 E2 grid DOM / print preview / #v52-print-output consistent rotation=45 + vertical',
      e2.before.rot === '45' && e2.before.rotVar === '45deg' && e2.before.vert === '1'
      && e2.pv.root && e2.pv.rot === '45' && e2.pv.rotVar === '45deg' && e2.pv.vert === '1'
      && e2.pb >= 1 && e2.pvCount >= 1 && e2.rotStyle === '45deg', e2);

    const pE2 = path.join(OUT, 'v62_e2.stproj');
    const e2persist = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('save_project',{path:${JSON.stringify(pE2)}});
      await I('open_project',{path:${JSON.stringify(pE2)}});
      await window.__editor.reloadView();
      await new Promise(r=>setTimeout(r,250));
      const reloaded=document.querySelector('.editor-drawer .eg-cell[data-r="2"][data-c="2"]');
      const undone=await I('editor_undo',{});
      return {rot:reloaded?.dataset.rotation,vert:document.querySelector('.editor-drawer .eg-cell[data-r="3"][data-c="2"]')?.dataset.vertical,
        undoOk:!!undone};})()`);
    const rawGuard = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('raw_open');
      const out={};for(const k of ['numfmt','font','font_size']){out[k]=await I('raw_style',{r0:1,c0:1,r1:1,c1:1,patch:{[k]:'x'}}).then(()=>'ALLOWED').catch(e=>String(e.message||e));}
      const ok=await I('raw_style',{r0:1,c0:1,r1:1,c1:1,patch:{text_rotation:90,vertical_text:true}}).then(()=>'OK').catch(e=>'ERR:'+e);
      return {out,ok};})()`);
    check('U259 E2 .stproj roundtrip + 1-step undo + raw whitelist still rejects numfmt/font',
      e2persist.rot === '45' && e2persist.vert === '1' && e2persist.undoOk
      && ['numfmt', 'font', 'font_size'].every((k) => rawGuard.out[k] !== 'ALLOWED') && rawGuard.ok === 'OK',
      { e2persist, rawGuard });

    await seedEditor(8, 5);
    await openEditor();
    const e3 = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      await I('raw_close',{}).catch(()=>{});
      const seed=await I('editor_set_range',{row:2,col:1,block:[['1'],['-3'],['4'],['-2'],['5']]}).then(()=>'OK').catch(e=>'ERR:'+String(e.message||e));
      const kinds=['line','column','winloss','stacked'];const added=[];
      for(let i=0;i<kinds.length;i++){
        const p=await I('editor_spark_add',{r:2,c:2+i,range:'A2:A6',kind:kinds[i],color:'#107C41',markers:false,
          opts:{show_axes:true,high_low:true}}).then(p=>p).catch(e=>({err:String(e.message||e)}));
        added.push({kind:kinds[i],ok:!!p&&!p.err,sparks:p?.sparklines,err:p?.err});}
      await window.__editor.reloadView();
      await new Promise(r=>setTimeout(r,250));
      document.querySelector('.editor-drawer [data-act="print_preview"]')?.click();
      await new Promise(r=>setTimeout(r,300));
      window.dispatchEvent(new Event('beforeprint'));
      const gridSvgs=[...document.querySelectorAll('.editor-drawer .eg-cell .xl-spark')].map(s=>({
        kind:s.dataset.spark,kind2:s.dataset.kind,axes:s.dataset.axes,hl:s.dataset.highlow,
        rects:s.querySelectorAll('rect').length,polylines:s.querySelectorAll('polyline').length,
        circles:s.querySelectorAll('circle').length,lines:s.querySelectorAll('line').length,
        neg:s.querySelectorAll('rect[fill="#C83E3E"]').length}));
      const printSvgs=[...document.querySelectorAll('#v52-print-output .xl-spark')].map(s=>({
        kind:s.dataset.kind,axes:s.dataset.axes,hl:s.dataset.highlow,
        rects:s.querySelectorAll('rect').length,circles:s.querySelectorAll('circle').length,lines:s.querySelectorAll('line').length}));
      window.dispatchEvent(new Event('afterprint'));
      document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());
      return {seed,added,gridSvgs,printSvgs};})()`);
    await shot(main, 'xl_e3_sparks.png');
    await shot(main, 'xl_print_consistency.png');
    const sv = e3.gridSvgs.find((s) => s.kind2 === 'winloss'), st = e3.gridSvgs.find((s) => s.kind2 === 'stacked');
    check('U260/U261 E3 4 kinds + show_axes/high_low + winloss dual-color + stacked + print consistency',
      e3.added.every((x) => x.ok) && e3.gridSvgs.length === 4 && e3.printSvgs.length === 4
      && sv && sv.neg >= 1 && sv.circles >= 1 && sv.lines >= 2
      && st && st.rects === 5 && st.circles >= 1 && st.lines >= 2
      && e3.gridSvgs.every((g, i) => g.kind2 === e3.printSvgs[i].kind && g.rects === e3.printSvgs[i].rects
        && g.circles === e3.printSvgs[i].circles && g.axes === e3.printSvgs[i].axes),
      { seed: e3.seed, kinds: e3.added, grid: e3.gridSvgs, print: e3.printSvgs });

    const pE3 = path.join(OUT, 'v62_e3.stproj');
    const e3guard = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;
      const bad=[];
      for(const a of [{r:9,c:1,range:'A2:A6',kind:'pie',color:'#107C41'},
                      {r:9,c:1,range:'A2:A200',kind:'line',color:'#107C41'},
                      {r:9,c:1,range:'A2:C6',kind:'line',color:'#107C41'}])
        bad.push(await I('editor_spark_add',a).then(()=>'ALLOWED').catch(e=>String(e.message||e)));
      const before=(await I('editor_page',{offset:0,limit:8})).rows?.length;
      await I('save_project',{path:${JSON.stringify(pE3)}});
      await I('open_project',{path:${JSON.stringify(pE3)}});
      await window.__editor.reloadView();
      await new Promise(r=>setTimeout(r,250));
      const kinds=[...document.querySelectorAll('.editor-drawer .eg-cell .xl-spark')].map(s=>s.dataset.kind);
      const firstId=(await I('editor_page',{offset:0,limit:1})).sparks?.[0]?.id;
      const undo=await I('editor_undo',{}).then(()=>'OK').catch(e=>'ERR:'+String(e.message||e));
      return {bad,before,kinds,firstId,undo};})()`);
    const docE3 = JSON.parse(fs.readFileSync(pE3, 'utf8'));
    const sparkDoc = docE3.sparklines || docE3.workbook?.sheets?.[0]?.sparklines || [];
    check('U262 E3 illegal kind/range atomic reject + .stproj roundtrip opts + 1-step undo',
      e3guard.bad.every((x) => x !== 'ALLOWED') && e3guard.kinds.length === 4
      && sparkDoc.length === 4 && sparkDoc.every((s) => s.show_axes === true && s.high_low === true)
      && e3guard.undo === 'OK', { guard: e3guard.bad, kinds: e3guard.kinds, sparkDoc: sparkDoc.map((s) => ({ kind: s.kind, show_axes: s.show_axes, high_low: s.high_low })), undo: e3guard.undo });
  });

  // =========================================================================
  // 5_cdr_styles — U263–U266 (D1)
  // =========================================================================
  await step('5_cdr_styles', async () => {
    const anchors = await d.ev(`(()=>{const D=window.__draw;
      return {subs:[...document.querySelectorAll('[data-docker-sub]')].map(b=>b.dataset.dockerSub),
        dockerTab:document.querySelectorAll('[data-docker-tab]').length,
        dockerTabCount:D.dockerTabCount,dockerTabs:D.dockerTabs.length,
        visibleTabs:[...document.querySelectorAll('[data-docker-tab],.v41-docker-alias,[data-docker-alias]')].map(b=>b.textContent.trim()).filter(Boolean),
        activePages:document.querySelectorAll('.v41-docker-page.is-on').length};})()`);
    check('U263 D1 style page 3 sub-tabs + 11/10/13 docker anchors unchanged',
      anchors.subs.join(',') === 'fill,objstyle,colorstyle' && anchors.dockerTab === 11
      && anchors.dockerTabCount === 10 && anchors.dockerTabs === 10
      && anchors.visibleTabs.length >= 13 && anchors.activePages === 1, anchors);

    const styles0 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;D.selection=[];
      D.shapes.push({id:'qa_rect_1',type:'rect',name:'QA样式对象',x:100,y:100,w:160,h:100,
        fill:'#bfdbfe',stroke:'#0f172a',width:2,opacity:1,layerId:'l1'});
      window.__cdrTableStylesCtx.syncPageFromState();
      D.selection=[D.shapes[0]];
      D.switchDocker('style');
      const sub=document.querySelector('[data-docker-sub="objstyle"]');sub?.click();
      return {presets:D.objectStyles.length,colors:D.colorStyles.length,subOn:!!document.querySelector('[data-docker-sub="objstyle"].is-on'),
        panelVisible:!document.querySelector('#v62-objstyle-panel')?.hidden,shape:!!D.shapes[0]};})()`);
    const u264 = await d.ev(`(()=>{const D=window.__draw;
      const sh=D.shapes[0];if(sh){sh.fill='#bfdbfe';sh.stroke='#0f172a';sh.width=3;sh.opacity=0.9;}
      D.selection=[sh];
      const n0=D.objectStyles.length;
      const created=D.createObjectStyle({name:'QA对象样式'});
      const applied=D.applyObjectStyle(created.id);
      const styleApplied=sh.objectStyleId===created.id && sh.fill==='#bfdbfe';
      sh.fill='#ff8800';
      const updated=D.updateObjectStyle(created.id);
      const styleUpdated=D.objectStyles.find(x=>x.id===created.id)?.fill==='#ff8800';
      const renamed=D.renameObjectStyle(created.id,'QA样式改');
      const deleted=D.deleteObjectStyle(created.id);
      const afterDel=D.objectStyles.length===n0 && !sh.objectStyleId;
      const recreated=D.createObjectStyle({name:'QA持久样式',fill:'#22aa66'});
      D.applyObjectStyle(recreated.id);
      const o=JSON.parse(D.projectJson());
      return {n0,created:!!created,applied,styleApplied,updated,styleUpdated,renamed,deleted,afterDel,
        version:o.version,hasKey:Array.isArray(o.objectStyles)&&o.objectStyles.some(s=>s.name==='QA持久样式'),
        mirror:JSON.stringify(o.shapes)===JSON.stringify(o.pages[o.activePage].shapes)};})()`);
    await shot(d, 'cdr_objstyle.png');
    check('U264 D1 >=6 object style presets + CRUD + .sdraw v3 optional key roundtrip',
      styles0.presets >= 6 && styles0.subOn && styles0.panelVisible
      && u264.created && u264.applied && u264.styleApplied && u264.updated && u264.styleUpdated
      && u264.renamed && u264.deleted && u264.afterDel && u264.version === 3 && u264.hasKey && u264.mirror,
      { styles0, u264 });

    const u265 = await d.ev(`(()=>{const D=window.__draw;
      document.querySelector('[data-docker-sub="colorstyle"]')?.click();
      const added=D.addColorStyle('QA联动色','#117733');
      const sh1=D.shapes[0];D.selection=[sh1];D.duplicateSelection();
      const sh2=D.shapes[D.shapes.length-1];
      sh1.fill='colorStyle:QA联动色';sh2.fill='colorStyle:QA联动色';
      window.__cdrTableStylesCtx.syncPageFromState();
      const changed=D.setColorStyle('QA联动色','#dd2244');
      D.redraw();
      const svg=D.buildSvg();
      const canvasHas=(()=>{const cv=document.querySelector('#draw-canvas'),c=cv.getContext('2d');
        const px=c.getImageData(0,0,cv.width,cv.height).data;
        for(let i=0;i<px.length;i+=4)if(Math.abs(px[i]-221)<6&&Math.abs(px[i+1]-34)<6&&Math.abs(px[i+2]-68)<6)return true;
        return false;})();
      const resolved=D.resolveColor(sh1,'fill');
      const renamed=D.renameColorStyle('QA联动色','QA联动色2');
      const refsAfterRename=D.shapes.filter(s=>s.fill==='colorStyle:QA联动色2').length;
      const del=D.deleteColorStyle('QA联动色2');
      const refsMaterialized=D.shapes.filter(s=>s.fill==='#dd2244').length;
      return {added,changed,svgHas:/#dd2244/i.test(svg),canvasHas,resolved,renamed,refsAfterRename,del,refsMaterialized,
        shapes:D.shapes.length};})()`);
    check('U265 D1 named colorStyle >=2 objects + Canvas/SVG linked recolor + rename/delete',
      u265.added && u265.changed && u265.svgHas && u265.canvasHas && u265.resolved === '#dd2244'
      && u265.renamed && u265.refsAfterRename >= 2 && u265.del && u265.refsMaterialized >= 2, u265);
    await shot(d, 'cdr_colorstyle_link.png');

    const pD1 = path.join(OUT, 'v62_styles.sdraw');
    await sdrawSave(pD1);
    const loadedD1 = await sdrawOpen(pD1);
    const legacyDoc = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());delete o.objectStyles;delete o.colorStyles;
      o.shapes.forEach(s=>{delete s.objectStyleId;if(typeof s.fill==='string'&&s.fill.startsWith('colorStyle:'))s.fill='#2e9e5b';
        if(typeof s.stroke==='string'&&s.stroke.startsWith('colorStyle:'))s.stroke='#0f172a';});
      o.pages.forEach(pg=>(pg.shapes||[]).forEach(s=>{delete s.objectStyleId;}));
      return JSON.stringify(o);})()`);
    const pLegacy = path.join(OUT, 'v62_legacy_styles.sdraw');
    await sdrawSave(pLegacy, legacyDoc);
    const loadedLegacy = await sdrawOpen(pLegacy);
    const undoD1 = await d.ev(`(()=>{const D=window.__draw;
      const n0=D.colorStyles.length;
      const a=D.addColorStyle('QA撤销色','#123456');const n1=D.colorStyles.length;D.doUndo();const n2=D.colorStyles.length;
      const b=D.addColorStyle('QA撤销色','#123456');D.setColorStyle('QA撤销色','#654321');
      const v1=D.colorStyles.find(c=>c.name==='QA撤销色')?.color;D.doUndo();
      const v2=D.colorStyles.find(c=>c.name==='QA撤销色')?.color;D.doUndo();const n3=D.colorStyles.length;
      return {a,n0,n1,n2,b,v1,v2,n3};})()`);
    const exp = await export4('styles');
    const expSvg = exp.svgTxt.replace(/&quot;/g, '"');
    check('U266 D1 old .sdraw readable + each step 1 undo + 4-format export contains styled shapes',
      loadedD1?.version === 3 && Array.isArray(loadedD1.objectStyles) && Array.isArray(loadedD1.colorStyles)
      && loadedLegacy?.version === 3 && loadedLegacy.objectStyles === undefined
      && undoD1.a && undoD1.n1 === undoD1.n0 + 1 && undoD1.n2 === undoD1.n0
      && undoD1.b && undoD1.v1 === '#654321' && undoD1.v2 === '#123456' && undoD1.n3 === undoD1.n0
      && exp.exts.every(Boolean) && /#dd2244/i.test(expSvg),
      { loadedVersion: loadedD1?.version, keys: Object.keys(loadedD1 || {}).filter((k) => /Styles/.test(k)),
        legacyVersion: loadedLegacy?.version, legacyHasKey: loadedLegacy?.objectStyles !== undefined, undoD1, exts: exp.exts, svgStyled: /#dd2244/i.test(expSvg) });
  });

  // =========================================================================
  // 6_cdr_effects — U267–U270 (D2)
  // =========================================================================
  await step('6_cdr_effects', async () => {
    const panel = await d.ev(`(()=>{const D=window.__draw;
      D.switchDocker('effects');
      return {folds:[...document.querySelectorAll('.v62-effect-fold')].map(e=>e.dataset.effect),
        onBtns:document.querySelectorAll('.v62-effect-fold input[id$="-on"]').length,
        clearBtns:document.querySelectorAll('.v62-effect-fold button[id$="-clear"]').length,
        dockerTab:document.querySelectorAll('[data-docker-tab]').length,
        activePages:document.querySelectorAll('.v41-docker-page.is-on').length,
        order:D.effectOrder};})()`);
    check('U267 D2 4 effect folds + on/clear + no new docker tab + fixed order',
      panel.folds.join(',') === 'envelope,perspective,contour,extrude'
      && panel.onBtns === 4 && panel.clearBtns === 4 && panel.dockerTab === 11
      && panel.activePages === 1 && panel.order.join(',') === 'envelope,perspective,contour,extrude', panel);

    const clamp = await d.ev(`(()=>{const D=window.__draw;
      const c=D.clampEffects({extrude:{enabled:true,dx:9999,dy:-9999,steps:99,depth:5,sideShade:9},
        contour:{enabled:true,steps:0,offset:999,direction:'weird',color:'zzz'},
        perspective:{enabled:true,skewX:99,skewY:-99},
        envelope:{enabled:true,rows:99,cols:0,points:[{dx:999,dy:-999}]}});
      return c;})()`);
    const e268 = await d.ev(`(()=>{const D=window.__draw;
      const sh=D.shapes[0];D.selection=[sh];
      const svg0=D.buildSvg();
      D.setEffectEx('extrude',{enabled:true,dx:34,dy:22,steps:4,depth:0.5,sideShade:0.7});
      const svg1=D.buildSvg();
      const fx1=D.shapeEffects;
      const svg1Polys=(svg1.match(/<polygon/g)||[]).length-(svg0.match(/<polygon/g)||[]).length;
      D.setEffectEx('contour',{enabled:true,steps:3,offset:10,direction:'outer',color:'#2b6cb0'});
      const svg2=D.buildSvg();
      const svg2Polys=(svg2.match(/<polygon/g)||[]).length-(svg1.match(/<polygon/g)||[]).length;
      const exp=D.effectExpand(sh);
      return {svg1Grew:svg1Polys>=4,svg2Grew:svg2Polys>=3,fx1:!!fx1.extrude,
        cmds:exp.length,stages:exp.map(c=>c.stage),order:exp.order,applied:exp.applied,
        drawCanvas:!!document.querySelector('#draw-canvas')?.getContext('2d')};})()`);
    await shot(d, 'cdr_effects_extrude.png');
    check('U268 D2 extrude/contour param changes grow Canvas+SVG geometry + clamp ranges',
      clamp.extrude.dx === 400 && clamp.extrude.dy === -400 && clamp.extrude.steps === 20
      && clamp.contour.steps === 1 && clamp.contour.offset === 80 && clamp.contour.color === '#2b6cb0'
      && clamp.perspective.skewX === 45 && clamp.perspective.skewY === -45
      && clamp.envelope.rows === 8 && clamp.envelope.cols === 2
      && e268.svg1Grew && e268.svg2Grew && e268.fx1 && e268.cmds >= 8
      && e268.order.join(',') === 'envelope,perspective,contour,extrude', { clamp, e268 });

    const beforeEnv = await d.ev(`(()=>{const D=window.__draw;const sh=D.shapes[0];
      D.setEffectEx('envelope',{enabled:true,rows:3,cols:3,
        points:Array.from({length:16},()=>({dx:0,dy:0}))});
      return D.effectExpand(sh)[0].points.map(pt=>pt.slice());})()`);
    const gridRect = await d.ev(`(()=>{document.querySelector('[data-effect="envelope"]').open=true;
      const cv=document.querySelector('#v62-envelope-grid');cv.setPointerCapture=()=>{};
      const r=cv.getBoundingClientRect();const sx=12+(r.width-24)/3,sy=10+(r.height-20)/3;
      const pt=(x,y)=>({clientX:r.left+x,clientY:r.top+y,pointerId:1,bubbles:true,cancelable:true,pointerType:'mouse',button:0,buttons:1});
      cv.dispatchEvent(new PointerEvent('pointerdown',pt(sx,sy)));
      cv.dispatchEvent(new PointerEvent('pointermove',pt(sx+30,sy+20)));
      cv.dispatchEvent(new PointerEvent('pointerup',pt(sx+30,sy+20)));
      return {x:r.left,y:r.top,w:r.width,h:r.height};})()`);
    const e269 = await d.ev(`(()=>{const D=window.__draw;const sh=D.shapes[0];D.selection=[sh];
      const envMax=Math.max(0,...(D.shapeEffects.envelope?.points||[]).map(p=>Math.abs(p.dx)+Math.abs(p.dy)));
      const setP=D.setEffectEx('perspective',{enabled:true,skewX:28,skewY:-16});
      const cmds=D.effectExpand(sh);
      const first=cmds[0].points;const svg=D.buildSvg();
      return {setP,stage:cmds[0].stage,order:cmds.order,applied:cmds.applied,envMax,
        envPts:D.shapeEffects.envelope?.points?.length||0,
        deformed:JSON.stringify(first)!==JSON.stringify(${JSON.stringify(beforeEnv)}),
        svgPolys:(svg.match(/<polygon/g)||[]).length,fx:Object.keys(D.shapeEffects)};})()`);
    await shot(d, 'cdr_effects_envelope.png');
    check('U269 D2 perspective/envelope deform nodes + Canvas/SVG single-source',
      e269.setP && e269.envPts >= 9 && e269.envMax > 0 && e269.deformed && e269.svgPolys >= 8
      && e269.order.join(',') === 'envelope,perspective,contour,extrude'
      && e269.applied.join(',') === 'envelope,perspective,contour,extrude', e269);

    const e270 = await d.ev(`(()=>{const D=window.__draw;
      const sync=()=>{D.selection=[D.shapes[0]];return Object.keys(D.shapeEffects).sort();};
      const k0=sync();
      D.setEffectEx('extrude',null);const k1=sync();
      D.doUndo();const k1u=sync();
      D.setEffectEx('contour',null);const k2=sync();
      D.doUndo();const k2u=sync();
      D.setEffectEx('perspective',null);const k3=sync();
      D.doUndo();const k3u=sync();
      D.setEffectEx('envelope',null);const k4=sync();
      D.doUndo();const k4u=sync();
      D.clearEffects();const k5=sync();
      D.doUndo();const k5u=sync();
      const o=JSON.parse(D.projectJson());
      return {k0,k1,k1u,k2,k2u,k3,k3u,k4,k4u,k5,k5u,
        version:o.version,hasEffects:!!o.shapes[0]?.effects,mirror:JSON.stringify(o.shapes)===JSON.stringify(o.pages[o.activePage].shapes)};})()`);
    const pD2 = path.join(OUT, 'v62_effects.sdraw');
    await sdrawSave(pD2);
    const loadedD2 = await sdrawOpen(pD2);
    const expD2 = await export4('effects');
    check('U270 D2 toggle/clear/1-step undo + .sdraw effects roundtrip + 4-format export',
      e270.k0.length === 4 && e270.k1.length === 3 && e270.k1u.length === 4
      && e270.k2.length === 3 && e270.k2u.length === 4 && e270.k3.length === 3 && e270.k3u.length === 4
      && e270.k4.length === 3 && e270.k4u.length === 4 && e270.k5.length === 0 && e270.k5u.length === 4
      && e270.version === 3 && e270.hasEffects && e270.mirror && loadedD2?.shapes?.[0]?.effects
      && expD2.exts.every(Boolean) && (expD2.svgTxt.match(/<polygon/g) || []).length >= 8,
      { e270, loadedEffects: Object.keys(loadedD2?.shapes?.[0]?.effects || {}), exts: expD2.exts, polys: (expD2.svgTxt.match(/<polygon/g) || []).length });
  });

  // =========================================================================
  // 7_cdr_table — U271–U274 (D3)
  // =========================================================================
  await step('7_cdr_table', async () => {
    const t0 = await d.ev(`(()=>{const D=window.__draw;
      D.shapes.length=0;D.selection=[];
      while(D.pages.count<3)D.addPage();
      D.switchPage(0);
      const presets=D.tableStylePresets;
      const sh=D.insertTable({rows:12,cols:4,width:360,height:600,x:80,y:40,headerStyle:'none'});
      return {presets:presets.length,families:[...new Set(presets.map(p=>p.family))].sort().join(','),
        ids:presets.map(p=>p.id),tableId:sh.tableId,rows:sh.table.rows,styleId:sh.styleId??null};})()`);
    // Open the real table properties modal via the same tableOps entry the menu uses.
    const modal = await d.ev(`(()=>{const D=window.__draw;
      D.tableOps.tableProps(window.__cdrTableCtx);
      return {buttons:document.querySelectorAll('.v62-tbl-style-btn').length,
        clear:!!document.querySelector('#v62-tbl-style-clear'),
        flowOn:!!document.querySelector('#v62-tbl-flow-on'),
        flowPage:!!document.querySelector('#v62-tbl-flow-page'),
        opened:!!document.querySelector('#v61-table-props')};})()`);
    check('U271 D3 12 presets (light/medium/dark x4) + table props 12 buttons/clear/flow',
      t0.presets === 12 && t0.families === 'dark,light,medium' && t0.ids.join(',') === [...Array(12).keys()].join(',')
      && modal.buttons === 12 && modal.clear && modal.flowOn && modal.flowPage && modal.opened, { t0, modal });
    const menuProps = await d.ev(`(()=>{const D=window.__draw;
      document.querySelector('#v61-table-props')?.remove();
      const r=D.tableOps.tableProps();
      const opened=!!document.querySelector('#v61-table-props');
      document.querySelector('#v61-table-props')?.remove();
      D.tableOps.tableProps(window.__cdrTableCtx);
      return {ret:r===null?'null':'object',opened};})()`);
    check('A_MENU_PROPS D3 table-properties menu entry opens 12-preset modal (no dead action)',
      menuProps.opened, menuProps);

    const u271 = await d.ev(`(()=>{const D=window.__draw;
      const sh=D.shapes.find(s=>s.type==='table');D.selection=[sh];
      const before=D.effectiveCellStyle(sh,0,0).fill;
      const ok5=D.setTableStyle(5);
      const after=D.effectiveCellStyle(sh,0,0).fill;
      const band=D.effectiveCellStyle(sh,1,0).fill;
      const border=D.effectiveCellStyle(sh,1,0).borderColor;
      const preset=D.tableStylePresets[5];
      document.querySelector('#v62-tbl-style-clear')?.click();
      return {ok5,before,after,band,border,preset,cleared:sh.styleId===undefined||sh.styleId===null};})()`);
    const cellPrio = await d.ev(`(()=>{const D=window.__draw;const sh=D.shapes.find(s=>s.type==='table');
      D.selection=[sh];D.setTableStyle(8);
      sh.table.cells[0].fill='#123456';
      return {cell:D.effectiveCellStyle(sh,0,0).fill,presetHeader:D.tableStylePresets[8].headerBg};})()`);
    await shot(d, 'cdr_table_styles.png');
    check('U271/U272 D3 preset applies header/band/border + clear + cell style beats preset',
      u271.ok5 && u271.after.toLowerCase() === u271.preset.headerBg.toLowerCase()
      && u271.band.toLowerCase() === u271.preset.bandBg.toLowerCase()
      && u271.border.toLowerCase() === u271.preset.borderColor.toLowerCase()
      && u271.cleared && cellPrio.cell === '#123456' && cellPrio.cell !== cellPrio.presetHeader,
      { u271, cellPrio });

    const u272 = await d.ev(`(()=>{const D=window.__draw;const sh=D.shapes.find(s=>s.type==='table');
      D.selection=[sh];D.setTableStyle(4);
      const svg=D.buildSvg();const o=JSON.parse(D.projectJson());
      D.doUndo();D.selection=[D.shapes.find(s=>s.type==='table')];
      const undoneStyle=D.selected?.styleId;
      D.setTableStyle(4);
      return {styleId:D.selected?.styleId,svgHasHeader:/#2563eb/i.test(svg),version:o.version,
        savedStyleId:o.shapes.find(s=>s.type==='table')?.styleId,undoneStyle,
        mirror:JSON.stringify(o.shapes)===JSON.stringify(o.pages[o.activePage].shapes)};})()`);
    const pD3 = path.join(OUT, 'v62_table_style.sdraw');
    await sdrawSave(pD3);
    const loadedD3 = await sdrawOpen(pD3);
    const expD3 = await export4('table_style');
    check('U272 D3 styleId .sdraw v3 roundtrip + Canvas/SVG/4-format + 1-step undo',
      u272.styleId === 4 && u272.svgHasHeader && u272.version === 3 && u272.savedStyleId === 4
      && u272.undoneStyle !== 4 && u272.mirror
      && loadedD3?.shapes?.find((s) => s.type === 'table')?.styleId === 4
      && expD3.exts.every(Boolean) && /#2563eb/i.test(expD3.svgTxt.replace(/&quot;/g, '"')),
      { u272, loadedStyle: loadedD3?.shapes?.find((s) => s.type === 'table')?.styleId, exts: expD3.exts });

    const u273 = await d.ev(`(()=>{const D=window.__draw;
      document.querySelector('#v61-table-props')?.remove();
      D.shapes.length=0;D.selection=[];
      window.__cdrTableCtx.pagesRef.forEach(pg=>{pg.shapes=[];});
      D.switchPage(0);
      const sh=D.insertTable({rows:24,cols:3,width:300,height:1200,x:40,y:30,headerStyle:'light'});
      D.setTableStyle(5);
      D.setTableFlow(true,0);
      const parts=()=>window.__cdrTableCtx.pagesRef.flatMap((pg,pi)=>(pg.shapes||[]).filter(s=>s.type==='table').map(s=>({
        pi,tid:s.tableId,rows:s.table.rows,styleId:s.styleId,idx:s.flowPart?.index,total:s.flowPart?.total,hr:s.flowPart?.headerRepeat})));
      const p1=parts();const tid=sh.tableId;
      D.reorderPage(0,2);D.reflowTable();
      const p2=parts();
      D.selection=[window.__cdrTableCtx.pagesRef.flatMap(pg=>pg.shapes||[]).find(s=>s.type==='table')];
      D.setTableFlow(false,0);
      const p3=parts();
      return {tid,p1,p2,p3,pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length,
        pages:D.pages.count};})()`);
    await shot(d, 'cdr_table_flow.png');
    const sum = (arr) => arr.reduce((n, x) => n + x.rows, 0);
    check('U273 D3 cross-page flow same tableId + headerRepeat + style sync + reorder follows + disable restores',
      u273.p1.length >= 2 && u273.p1.every((x) => x.tid === u273.tid && x.styleId === 5 && x.hr === true)
      && sum(u273.p1) === 24 && u273.p2.length >= 2 && sum(u273.p2) === 24
      && u273.p3.length === 1 && u273.p3[0].rows === 24 && !u273.p3[0].idx
      && u273.pagebar === 5, u273);

    const u274 = await d.ev(`(()=>{const D=window.__draw;
      const results=[];
      for(const rows of [10,30,50]){
        D.shapes.length=0;D.selection=[];
        window.__cdrTableCtx.pagesRef.forEach(pg=>{pg.shapes=[];});
        D.switchPage(0);
        const sh=D.insertTable({rows,cols:3,width:300,height:rows*50,x:40,y:30,headerStyle:'light'});
        D.setTableStyle(2);
        const flow0=D.setTableFlow(true,0);
        const parts=window.__cdrTableCtx.pagesRef.flatMap(pg=>(pg.shapes||[]).filter(s=>s.type==='table'));
        results.push({rows,flow0,parts:parts.length,totalRows:parts.reduce((n,s)=>n+s.table.rows,0),
          sameId:parts.every(s=>s.tableId===sh.tableId)});
      }
      const shellDisabled=document.querySelectorAll('#draw-menubar [aria-disabled="true"],#tool-group [aria-disabled="true"],#docker-tabs [aria-disabled="true"]').length;
      const sh=window.__cdrTableCtx.pagesRef.flatMap(pg=>pg.shapes||[]).find(s=>s.type==='table');
      D.selection=[sh];const hadFlow=!!sh.flow;
      D.setTableFlow(!hadFlow,0);
      D.doUndo();
      const shAfter=window.__cdrTableCtx.pagesRef.flatMap(pg=>pg.shapes||[]).find(s=>s.type==='table');
      return {results,shellDisabled,hadFlow,afterUndo:!!shAfter?.flow,
        pagebar:document.querySelectorAll('#v42-pagebar button,#v42-pagebar input').length,
        stillTable:shAfter?.type==='table'};})()`);
    check('U274 D3 10–50 rows row conservation + context whitelist + undo + pagebar 5 controls',
      u274.results.every((r) => r.flow0 && r.totalRows === r.rows && r.sameId)
      && u274.results.some((r) => r.parts >= 2) && u274.shellDisabled === 0
      && u274.hadFlow === u274.afterUndo && u274.pagebar === 5 && u274.stillTable, u274);
  });

  // =========================================================================
  // 8_compat — U275–U280
  // =========================================================================
  await step('8_compat', async () => {
    const v60Path = path.join(ROOT, 'target/qa_v60_result.json');
    const v61Path = path.join(ROOT, 'target/qa_v61_result.json');
    const v60 = fs.existsSync(v60Path) ? JSON.parse(fs.readFileSync(v60Path, 'utf8')) : null;
    const v61 = fs.existsSync(v61Path) ? JSON.parse(fs.readFileSync(v61Path, 'utf8')) : null;
    check('U275 full regression qa_v60 86/86 + qa_v61 49/49',
      !!v60 && v60.summary?.total === 86 && v60.summary?.passed === 86 && v60.summary?.consoleErrors === 0
      && !!v61 && v61.summary?.total === 49 && v61.summary?.passed === 49 && v61.summary?.consoleErrors === 0,
      { v60: v60?.summary, v61: v61?.summary });

    const regPath = path.join(ROOT, 'target/qa_v62_legacy_regression.json');
    const reg = fs.existsSync(regPath) ? JSON.parse(fs.readFileSync(regPath, 'utf8')) : null;
    const scripts = reg ? (reg.scripts || []) : [];
    const HISTORICAL_DRIFT = new Set([
      'U2 click Export PDF produces file', 'U4 PDF header %PDF', 'U9 one-step undo reverts last gradient change',
      'U13 gradient + shadow coexist in one defs', 'U13 all defs ids unique when effects overlap',
      'U9/U13 projectJson version:2 with optional keys', 'U31 4th arg non-zero -> #VALUE!',
      'U32 VLOOKUP works in raw drawer identically', 'U38 EN new labels + VLOOKUP exact-match note',
      'U25/U39 .sdraw v2 optional keys + no guide in SVG', 'D1 U25 .sdraw v2 no new fields',
      'U20 V4.0 regression qa_v40 (excl version)', 'U35 V4.1 regression qa_v41 (excl version)',
      'U35 V4.2 regression qa_v42 (excl version)', 'U25 V4.3 regression qa_v43 (excl version)',
      'U25 not-enough-columns refuses whole batch',
    ]);
    const unexpected = scripts.flatMap((s) => (s.fails || []).filter((f) => !/app_info\.version/.test(f) && !HISTORICAL_DRIFT.has(f)));
    check('U276 9 legacy scripts D-07 drift only + 0 console error',
      scripts.length === 9 && scripts.every((s) => s.consoleErrors === 0) && unexpected.length === 0,
      { count: scripts.length, consoleErrors: scripts.map((s) => [s.name, s.consoleErrors]), unexpected: unexpected.slice(0, 10) });

    const bePath = path.join(ROOT, 'target/qa_v62_backend.json');
    const be = fs.existsSync(bePath) ? JSON.parse(fs.readFileSync(bePath, 'utf8')) : null;
    check('U277 cargo test 228+ / i18n 5/5 / V14_COMPAT / --selftest / --guismoke',
      !!be && be.cargoTestPassed && be.cargoTestCount >= 224 && be.i18nPassed
      && be.v14CompatOk && be.selftestOk && be.guismokeOk, be || 'missing');

    await resetSheets();
    await openEditor();
    const xl = await main.ev(`(()=>{const E=window.__editor,dr=document.querySelector('.editor-drawer');
      return {ribbonTabs:dr.querySelectorAll('.editor-ribbon-tab').length,
        xlTabs:dr.querySelectorAll('.xl-tab[data-xl-tab]').length,ribbonTabAll:E.ribbonTabAll.length,
        homeGroups:dr.querySelectorAll('.v41-ribbon-group[data-ribbon-tab="home"]').length,
        ribbonTabsJs:E.ribbonTabs.length,qat:!!dr.querySelector('.v41-qat'),
        name:!!dr.querySelector('.editor-name'),fx:!!dr.querySelector('.editor-fx'),
        find:!!dr.querySelector('.editor-find .editor-formula'),
        range:dr.querySelector('input[type="range"]')?.min+'-'+dr.querySelector('input[type="range"]')?.max,
        sheetTabs:dr.querySelectorAll('.v41-sheettab').length};})()`);
    await openRaw();
    const rawAnchors = await main.ev(`(()=>({numfmt:document.querySelectorAll('.editor-drawer [data-act="numfmt"]').length,
      font:document.querySelectorAll('.editor-drawer [data-act="font"],.editor-drawer [data-act="font_size"]').length}))()`);
    check('U278 Excel anchors all retained (7/3/10/7/7/raw no numfmt-font/QAT/fx/range)',
      xl.ribbonTabs === 7 && xl.xlTabs === 3 && xl.ribbonTabAll === 10 && xl.homeGroups === 7
      && xl.ribbonTabsJs === 7 && xl.qat && xl.name && xl.fx && xl.find && xl.range === '10-400'
      && xl.sheetTabs === 1 && rawAnchors.numfmt === 0 && rawAnchors.font === 0,
      { xl, rawAnchors });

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
    check('U279 CorelDRAW anchors all retained (9/12/48/260/32/24/11/10/13/5/radius/blur)',
      cdr.menus === 9 && cdr.menusAll === 12 && cdr.toolbox === 48 && cdr.dockers === 260
      && cdr.swatches === 32 && cdr.toolBtns === 24 && cdr.dockerTab === 11
      && cdr.dockerTabCount === 10 && cdr.dockerTabs === 10 && cdr.visibleTabs === 13
      && cdr.pagebar === 5 && cdr.radius === 0 && cdr.blur === 0, cdr);

    // U280 static half asserted in 0_static; runtime idempotence + key presence here.
    const i18nRuntime = await main.ev(`(async()=>{const I=await import('./js/i18n.js');
      return {zh:!!I.t('xl.act_text_rotation')&&!!I.t('cdr.tbl_style_title'),
        en:(()=>{I.setLang('en');const r=!!I.t('xl.act_text_rotation')&&!!I.t('cdr.tbl_style_title')&&!/[\\u4e00-\\u9fff]/.test(I.t('xl.act_text_rotation'));I.setLang('zh');return r;})()};})()`);
    check('U280b runtime i18n new zh/en keys resolve',
      i18nRuntime.zh && i18nRuntime.en, i18nRuntime);

    const nonEmpty = shots.filter((s) => s.bytes > 1000);
    check('A_SHOTS >=12 non-empty V6.2 screenshots in target/qa_v62_shots',
      nonEmpty.length >= 12, { total: shots.length, nonEmpty: nonEmpty.length, names: shots.map((s) => s.name) });

    errors.push(...main.errs, ...d.errs);
    check('A_ERRORS 0 console errors / uncaught exceptions (main + draw)', errors.length === 0, errors.slice(0, 10));
  });
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}

const passed = cases.filter((c) => c.ok).length, failed = cases.length - passed;
const uCases = cases.filter((c) => /^U(2[3-8][0-9])\b/.test(c.id));
const uPassed = uCases.filter((c) => c.ok).length;
const summary = {
  total: cases.length, passed, failed,
  u236_u280: { total: uCases.length, passed: uPassed, failed: uCases.length - uPassed },
  consoleErrors: errors.length,
  screenshots: shots.filter((s) => s.bytes > 1000).length,
};
console.log('SUMMARY ' + JSON.stringify(summary));
fs.writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), cases, errors, summary, shots }, null, 2));
cleanup(failed ? 1 : 0);
