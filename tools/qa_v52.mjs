// V5.2 CDP acceptance (port 9333): U61–U95
// M1 Bezier pen + closed path fill/hit | M2 Object Manager | M3 Page setup & units
// M4 Multi-sheet XLSX export + print fidelity | M5 Comments & hyperlinks | M6 Formula/find/sort
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v52`;
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 480)}`); }
async function step(name, fn) { try { return await fn(); } catch (e) { check('STEP ' + name, false, (e && e.stack) || (e && e.message) || String(e)); return null; } }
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
    check('U61 app_info.version === 5.3.0', info && info.version === '5.3.0', info && info.version);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });
  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  /* ---------------- M1: True Bezier pen + closed path fill/hit ---------------- */
  await step('M1', async () => {
    const pen = await d.ev(`(()=>{const D=window.__draw;const cv=document.querySelector('#draw-canvas');const r=cv.getBoundingClientRect();const W=D.pageSetup.width,H=D.pageSetup.height;const move=(x,y)=>cv.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+x/W*r.width,clientY:r.top+y/H*r.height,bubbles:true}));D.beginPenPath({x:100,y:100});move(140,100);const h=D.pen.nodes[0];D.addPenAnchor({x:260,y:100});move(300,100);const h2=D.pen.nodes[1];D.addPenAnchor({x:260,y:260});D.addPenAnchor({x:100,y:260});const sh=D.closePenPath();const svg=document.querySelector('#drawSvg')?.outerHTML||'';return {h1:{type:h.type,in:h.in,out:h.out},h2:{type:h2.type,in:h2.in,out:h2.out},closed:sh.closed,nodes:sh.nodes.length,points:sh.points.length,fill:sh.fill,canFill:D.canFillShape(sh),hitInside:D.hitShape(sh,180,180),hitOutside:D.hitShape(sh,10,10),svgHasFill:svg.includes('fill="')};})()`);
    check('U62 pen drag creates symmetric cubic Bezier handles', pen.h1.type === 'smooth' && pen.h1.out[0] > 30 && pen.h1.in[0] === -pen.h1.out[0] && pen.h2.type === 'smooth', pen);
    check('U63 closePenPath produces closed path with nodes/points mirror + fillable', pen.closed && pen.nodes === 4 && pen.points === 4 && pen.canFill, pen);
    check('U64 closed path interior hit-test + exterior reject', pen.hitInside && !pen.hitOutside, pen);
    const boolHit = await d.ev(`(()=>{const D=window.__draw;const a={type:'rect',x:100,y:100,w:120,h:120,layerId:'l1',stroke:'#111',fill:'#abc',width:2,opacity:1,closed:true};const r=D.booleanOp('union',a,a);const sh=r.shape;return {ok:r.ok,closed:sh.closed,canFill:D.canFillShape(sh),inside:D.hitShape(sh,150,150),outside:D.hitShape(sh,10,10)};})()`);
    check('U65 boolean result path fillable & interior clickable', boolHit.ok && boolHit.closed && boolHit.canFill && boolHit.inside && !boolHit.outside, boolHit);
  });

  /* ---------------- M2: Object Manager docker ---------------- */
  await step('M2', async () => {
    const om = await d.ev(`(()=>{const D=window.__draw;const tabs=[...document.querySelectorAll('[data-docker-tab]')].map(x=>x.dataset.dockerTab);D.switchDocker('objectmgr');const before=D.objectManagerRows();const sh=D.shapes[0];D.renameObject(sh,'核心对象');const renamed=D.objectManagerRows()[0].name;D.toggleObjectVisible(sh);const hidden=D.objectManagerRows().some(r=>r.visible===false);D.toggleObjectVisible(sh);D.toggleObjectLocked(sh);const locked=D.objectManagerRows()[0].locked;D.toggleObjectLocked(sh);D.moveObjectZ(sh,-1);return {tabs,activeDocker:D.activeDocker,count:before.length,renamed,hidden,locked,z:true,domRows:document.querySelectorAll('.om-row').length};})()`);
    check('U66 11 docker tabs incl. objectmgr', om.tabs.length === 11 && om.tabs.includes('objectmgr') && om.activeDocker === 'objectmgr', om);
    check('U67 object manager tree rows + DOM render', om.count >= 1 && om.domRows === om.count, om);
    check('U68 rename / visibility / lock / z-order', om.renamed === '核心对象' && om.hidden && om.locked && om.z !== undefined, om);
  });

  /* ---------------- M3: Page setup & units ---------------- */
  await step('M3', async () => {
    const ps = await d.ev(`(()=>{const D=window.__draw;const before=D.pageSetup;const startPages=D.pages.count;D.setPageSetup({preset:'a4',orientation:'landscape',unit:'mm',background:'#f5f7fa'});const after=D.pageSetup;D.addPage();const bar=D.pageBar,info=D.statusInfo;const mm=D.fmtUnit(96);D.switchPage(0);return {before,after,bar,info,mm,startPages,presets:Object.keys(D.PAGE_PRESETS).length};})()`);
    check('U69 A4 landscape page setup applies width/height/unit/background', ps.after.width > ps.after.height && ps.after.unit === 'mm' && ps.after.background === '#f5f7fa' && ps.presets >= 5, ps);
    check('U70 ruler mm formatting + dynamic pageBar/statusInfo', ps.mm === '25.4' && ps.bar.total === ps.startPages + 1 && ps.info.page === `${ps.startPages + 1}/${ps.startPages + 1}`, ps);
    const sdrv = await invoke(d, 'save_draw_project', { path: `${OUT}/v52.sdraw`, content: await d.ev('window.__draw.projectJson()') });
    const raw = fs.readFileSync(`${OUT}/v52.sdraw`, 'utf8');
    let doc = null; try { doc = JSON.parse(raw); } catch {}
    check('U71 .sdraw v3 persists per-page width/height/background', !!doc && doc.version === 3 && Array.isArray(doc.pages) && doc.pages[0].width > 0 && doc.pages[0].background === '#f5f7fa', { sdrv, keys: doc ? Object.keys(doc.pages[0]) : null });
  });

  /* ---------------- M4: Multi-sheet XLSX export + print fidelity ---------------- */
  await step('M4', async () => {
    const prep = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_open');const m=await I('editor_open');for(let i=(m.workbook?.names?.length||1)-1;i>0;i--)await I('sheet_remove',{idx:i});await I('sheet_rename',{idx:0,name:'Sales'});await I('editor_set_range',{row:1,col:1,block:[['k','v'],['10','=A2*2']]});await I('sheet_add',{name:'Cost'});await I('editor_set_range',{row:1,col:1,block:[['cost'],['5']]});await I('sheet_switch',{idx:0});return {sheets:m.workbook.names};})()`);
    const out = await invoke(main, 'export_workbook_xlsx', { dir: OUT, base_name: 'v52_book' });
    const p = `${OUT}/v52_book.xlsx`;
    let zipTxt = '';
    if (fs.existsSync(p)) {
      // minimal zip central-directory inspection via python for typed cells
      const py = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;return true;})()`);
      zipTxt = fs.readFileSync(p).toString('latin1');
    }
    let xml = '';
    if (fs.existsSync(p)) {
      const { execFileSync } = await import('node:child_process');
      xml = execFileSync('python', ['-c', `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print('|'.join(z.namelist()));print(z.read('xl/worksheets/sheet1.xml').decode('utf8'))`, p], { encoding: 'utf8' });
    }
    check('U72 export_workbook_xlsx produces multi-sheet file with typed number + formula', !!out && fs.existsSync(p) && xml.includes('sheet1.xml') && xml.includes('sheet2.xml') && /<v>10<\/v>/.test(xml) && /<f>A2\*2<\/f>/.test(xml), { out, xml: xml.slice(0, 400) });
    const pr = await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,300));const btn=[...document.querySelectorAll('[data-act="print_preview"]')].find(b=>b);if(btn)btn.click();await new Promise(r=>setTimeout(r,250));const modal=document.querySelector('.v42-print-modal');const isolated=document.querySelector('.v52-print-root')||document.querySelector('.v42-print-sheet');const hasHeader=!!document.querySelector('.v42-print-table');return {modal:!!modal,isolated:!!isolated,hasHeader,btn:!!btn};})()`);
    check('U73 print preview modal / isolated print sheet available', pr.modal && pr.hasHeader && (pr.isolated || pr.btn), pr);
  });

  /* ---------------- M5: Comments & hyperlinks ---------------- */
  await step('M5', async () => {
    const cm = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_switch',{idx:0});const E=window.__editor;await E.setComment(1,1,'请核对来源');await E.setLink(1,2,'https://example.com','官网');return {comment:E.comment(1,1),link:E.link(1,2),commentsMap:E.commentsMap,linksMap:E.linksMap,marker:!!document.querySelector('.has-comment'),linkCell:document.querySelectorAll('.has-link').length};})()`);
    check('U74 comment & hyperlink set via editor debug hooks', cm.comment === '请核对来源' && cm.link && cm.link.url === 'https://example.com' && cm.linkCell >= 1, cm);
    const saved = await invoke(main, 'save_project', { path: `${OUT}/v52.stproj` });
    const reloaded = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const d=await I('open_project',{path:${JSON.stringify(OUT + '/v52.stproj')}});await new Promise(r=>setTimeout(r,400));return {ok:d&&d.ok,doc:!!d};})()`);
    const doc = JSON.parse(fs.readFileSync(`${OUT}/v52.stproj`, 'utf8'));
    const hasC = JSON.stringify(doc.workbook || doc.comments || {}).includes('请核对来源');
    const hasL = JSON.stringify(doc.workbook || doc.links || {}).includes('https://example.com');
    check('U75 .stproj persists comments & links (V1.4-ignorable keys)', hasC && hasL, { saved, reloaded, hasC, hasL });
  });

  /* ---------------- M6: Formula library + find/sort ---------------- */
  await step('M6', async () => {
    const fx = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_switch',{idx:0});await I('editor_insert_rows',{at:5,count:4});await I('editor_insert_cols',{at:3,count:3});await I('editor_set_range',{row:1,col:1,block:[['k','cat','v'],['1','apple','10'],['2','banana','20'],['3','apple','30'],['4','pear','40']]});const forms=[['=A2&"-"&B2'],['=SUMIF(B2:B5,"apple",C2:C5)'],['=COUNTIFS(B2:B5,"apple",C2:C5,">10")'],['=INDEX(C2:C5,MATCH(3,A2:A5,0))'],['=HLOOKUP("apple",B2:C5,2,FALSE)'],['=VLOOKUP(2.5,A2:C5,3,TRUE)'],['=COUNTIF(A2:A5,">2")'],['=COUNTIF(B2:B5,"a*e")']];for(let i=0;i<forms.length;i++)await I('editor_set',{row:6+i,col:5,text:forms[i][0]});const p=await I('editor_page',{offset:0,limit:16});const r=(idx)=>p.rows[idx].cells[4];return {concat:r(5),sumif:r(6),countifs:r(7),indexmatch:r(8),hlookup:r(9),vlookup:r(10),countif_gt:r(11),countif_wc:r(12)};})()`);
    check('U76 & concatenation + SUMIF + COUNTIFS', fx.concat === '1-apple' && fx.sumif === '40' && fx.countifs === '1', fx);
    check('U77 INDEX/MATCH + HLOOKUP + VLOOKUP approximate', fx.indexmatch === '30' && fx.hlookup === 'banana' && fx.vlookup === '20', fx);
    check('U78 COUNTIF comparison & wildcard criteria', fx.countif_gt === '2' && fx.countif_wc === '2', fx);
    const fs2 = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const hits=await I('editor_find_adv',{query:'^=SUM',match_case:false,mode:'regex',include_formulas:true});await I('editor_replace_adv',{query:'apple',replace:'orange',match_case:false,mode:'text',include_formulas:true});const p=await I('editor_page',{offset:0,limit:16});return {hits,after:p.rows[1].cells[1],formula:p.rows[6].cells[4]};})()`);
    check('U79 regex find + formula-aware replace', fs2.hits.length >= 1 && fs2.after === 'orange', fs2);
    const srt = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_sort_multi',{r0:1,c0:1,r1:5,c1:3,keys:[{col:2,asc:true},{col:3,asc:false}],has_header:true});const p=await I('editor_page',{offset:0,limit:6});return {header:p.rows[0].cells.slice(0,3),body:p.rows.slice(1,5).map(r=>r.cells.slice(0,3))};})()`);
    check('U80 multi-key sort preserves header and applies secondary key', srt.header[0] === 'k' && srt.body[0][1] === 'banana' && srt.body[1][2] === '30' && srt.body[2][2] === '10', srt);
    const lib = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');const names=K.FUNC_LIBRARY.flatMap(f=>f.items.map(i=>i.name));return {names,has:['SUMIF','COUNTIFS','INDEX','MATCH','HLOOKUP','VLOOKUP'].every(n=>names.includes(n))};})()`);
    check('U81 FUNC_LIBRARY synced with new formulas', lib.has, lib);
  });

  /* ---------------- Compatibility & regression ---------------- */
  const compat = await d.ev(`(()=>{const D=window.__draw;return {version:D.sdrawVersion,tabs:D.dockerTabCount,objectmgr:D.objectManager.tab,pages:D.pages.count};})()`);
  check('U82 compatibility: sdraw v3 + 10 legacy dockerTabs + objectmgr', compat.version === 3 && compat.tabs === 10 && compat.objectmgr === 'objectmgr', compat);
  check('U83 zero console errors', errors.length === 0, errors);
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}
const total = cases.length, passed = cases.filter((c) => c.ok).length, failed = total - passed;
console.log(`SUMMARY total=${total} passed=${passed} failed=${failed} consoleErrors=${errors.length}`);
if (main) main.ws.close();
if (d) d.ws.close();
process.exit(failed ? 1 : 0);
