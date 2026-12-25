// V4.0 minimal-viable CDP acceptance (port 9333). ~23 assertions, no screenshots.
// Run with a fresh SHUTONG_PREFS_DIR; closes the main window at the end.
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v40`;
const PROJ = `${OUT}/qa_v40.sdraw`;
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) {
  cases.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 500)}`);
}
async function step(name, fn) { try { return await fn(); } catch (e) { check('STEP ' + name, false, String((e && e.stack) || e)); return null; } }
async function waitFor(fn, ms = 12000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(150); } return null; }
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
const files = (ext) => fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith(ext));
function newFile(ext, t0, before) { return files(ext).find((f) => !before.has(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= t0 - 800); }
function header(f) { try { return fs.readFileSync(`${OUT}/${f}`).subarray(0, 8).toString('latin1'); } catch { return ''; } }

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
    check('U38 app_info.version === 4.0.0', info && info.version === '4.0.0', info && info.version);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');const S=await import('./js/store.js');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    const meta = await invoke(main, 'chart_source_meta');
    const keys = Object.keys(meta || {});
    check('U2 chart_source_meta four fields', keys.length >= 4 && ['has_result', 'hasResult'].some((k) => k in meta) && ['result_variables', 'resultVariables'].some((k) => k in meta) && 'columns' in meta && ['default_variable', 'defaultVariable'].some((k) => k in meta), keys);
    check('U2 contract camelCase keys (spec)', 'hasResult' in meta && 'resultVariables' in meta && 'defaultVariable' in meta, keys);
    globalThis.__meta = meta;
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });

  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  await step('data', async () => {
    const types = await d.ev('window.__draw.chartTypes');
    const want = ['histogram', 'density', 'cdf', 'box', 'violin', 'qq', 'pp', 'ridgeline'];
    check('U8 chartTypes >=8 incl distribution core', want.every((k) => types.includes(k)) && types.length >= 8, types);
    const dm = await d.ev('window.__draw.chartSourceMeta');
    check('U4 __draw.chartSourceMeta === command', JSON.stringify(dm) === JSON.stringify(globalThis.__meta), { draw: dm, cmd: globalThis.__meta });
    // colIndex convention: 0 = auto-detect, 1 = first column, 2 = second column.
    const csv = await d.ev(`window.__draw.parseCsvValues('a,b\\n1,2\\n3,4\\n',2)`);
    check('U5 parseCsvValues header+column', JSON.stringify(csv.values) === '[2,4]' && csv.skipped === 0, csv);
    const cd = await d.ev(`(async()=>{try{const x=await window.__TAURI__.core.invoke('chart_data',{req:{type:'histogram',source:'csv',values:[1,2,3,4,5],bins:5}});return {type:x.type,n:x.series.length};}catch(e){return {err:String(e&&e.message||e)};}})()`);
    check('U6 chart_data callable in draw window', cd.type === 'histogram' && cd.n > 0, cd);
  });

  await step('chart', async () => {
    const ins = await d.ev(`(async()=>{const s=await window.__draw.insertChart({chartType:'histogram',values:[1,2,3,4,5,6,7,8,9,10],x:50,y:50,w:400,h:260});return s?{n:window.__draw.chartObjects.length,stats:s.data.meta.stats,rev:s.rev}:null;})()`);
    check('U9 insertChart + chartObjects +1', ins && ins.n === 1, ins);
    const st = ins && ins.stats;
    check('U16 stats n/mean/median/sd/q1/q3/min/max', st && st.n === 10 && st.mean === 5.5 && st.median === 5.5 && ['sd', 'q1', 'q3', 'min', 'max'].every((k) => k in st), st);
    const svg = await d.ev(`window.__draw.buildSvg(false,true)`);
    check('U35 SVG embeds chart PNG', svg.includes('<image') && svg.includes('data:image/png;base64'), { image: svg.includes('<image'), png: svg.includes('data:image/png;base64') });
    const v = globalThis.__meta.result_variables || globalThis.__meta.resultVariables || [];
    // Address the chart by index: passing the shape object re-resolves by name,
    // and two charts of the same type share the same name.
    const r = await d.ev(`(async()=>{const s=await window.__draw.insertChart({chartType:'histogram',source:'result',variable:${JSON.stringify(v[0] || '')},x:600,y:80,w:360,h:240});if(!s)return null;const idx=window.__draw.shapes.indexOf(s);const out=[];for(const k of ['density','cdf','box','violin','qq','pp','ridgeline']){const x=await window.__draw.refreshChart(idx,{kind:k});out.push({k,ok:!!x,kind:x&&x.chart.kind,rev:x&&x.rev});}return out;})()`);
    check('U14/U29 refreshChart 7 kinds + rev++', Array.isArray(r) && r.length === 7 && r.every((x, i) => x.ok && x.kind === x.k && x.rev === i + 2), r);
    check('U11 boxOf(chart) rect', JSON.stringify(await d.ev(`(()=>{const s=window.__draw.shapes.find(x=>x.type==='chart');return window.__draw.boxOf(s);})()`)) === JSON.stringify({ x: 50, y: 50, w: 400, h: 260 }), await d.ev(`(()=>{const s=window.__draw.shapes.find(x=>x.type==='chart');return window.__draw.boxOf(s);})()`));
  });

  await step('object', async () => {
    const o = await d.ev(`(()=>{const D=window.__draw;const pick=()=>D.shapes.find(x=>x.type==='chart');const n0=D.shapes.length;D.selection.length=0;D.selection.push(pick());const sel=D.selection.length===1&&D.selected.type==='chart';D.applyTransform(x=>{x.x+=20;x.y+=10;});const moved=D.boxOf(pick());D.doUndo();const undone=D.boxOf(pick());D.doRedo();D.selection.length=0;D.selection.push(pick());D.duplicateSelection();const nDup=D.shapes.length;D.deleteSelection();const nDel=D.shapes.length;D.doUndo();const nRestore=D.shapes.length;return {sel,moved,undone,n0,nDup,nDel,nRestore};})()`);
    check('U22-U27 select/move/undo/redo/copy/delete', o && o.sel && o.moved.x === 70 && o.moved.y === 60 && o.undone.x === 50 && o.nDup === o.n0 + 1 && o.nDel === o.n0 && o.nRestore === o.n0 + 1, o);
  });

  await step('serial', async () => {
    const s = await invoke(d, 'save_draw_project', { path: PROJ, content: await d.ev('window.__draw.projectJson()') });
    const r = await invoke(d, 'open_draw_project', { path: PROJ });
    const p = JSON.parse(r.content);
    const c = p.shapes.find((x) => x.type === 'chart');
    check('U31/U32 .sdraw v2 self-contained', !!s && p.version === 2 && !!c && !!c.data && !!c.thumb && !!c.rev, { saved: !!s, version: p.version, keys: c && Object.keys(c) });
  });

  await step('exports', async () => {
    for (const [ext, fn] of [['png', 'png'], ['jpg', 'jpg'], ['svg', 'svg'], ['pdf', 'pdf']]) {
      const before = new Set(files(ext)); const t0 = Date.now();
      await d.ev(`window.__draw.exportImage(${JSON.stringify(fn)})`);
      const hit = await waitFor(() => newFile(ext, t0, before));
      check(`U34-U36 export ${ext}`, !!hit && fs.statSync(`${OUT}/${hit}`).size > 0, hit || { before: [...before], now: files(ext) });
      if (ext === 'svg' && hit) check('U35 SVG file contains <image', fs.readFileSync(`${OUT}/${hit}`, 'utf8').includes('<image'), hit);
      if (ext === 'pdf' && hit) check('U36 PDF header', header(hit).startsWith('%PDF-'), header(hit));
    }
    const direct = await d.ev(`(async()=>{const c=window.__draw.renderOffscreen(2,false,false);const u=c.toDataURL('image/jpeg',0.95);const o=await window.__TAURI__.core.invoke('export_pdf_report',{dir:${JSON.stringify(OUT)},base_name:'qa_v40_direct',title:'QA',pages:[u]});return {files:o&&o.files,bytes:o&&o.bytes,ms:o&&o.elapsed_ms};})()`);
    check('U36 ExportOut.files[] + fs.existsSync', Array.isArray(direct.files) && direct.files.some((f) => fs.existsSync(f)) && direct.bytes > 0 && direct.ms >= 0, direct);
  });

  await step('static', async () => {
    const src = fs.readFileSync(`${ROOT}/ui/js/draw/draw.js`, 'utf8');
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const vs = src.slice(src.indexOf('function validShape'), src.indexOf('function validShape') + 900);
    check('U33 STATIC unknown type safe', vs.includes('return true;') && src.includes("sh.type === 'chart'") && !/throw new Error\('Unknown shape'/.test(src), vs.slice(-140));
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U39 i18n zh/en keys present', keys.length > 40 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 8) });
  });

  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U40 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) {
  check('FATAL', false, String((e && e.stack) || e));
} finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v40_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
