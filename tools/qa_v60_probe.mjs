// Dev-only diagnostic probe (QA): launches app with isolated prefs + CDP and evaluates a JS probe file.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V60_PORT || 9349);
const EXE = process.env.QA_V60_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const PREFS = path.join(ROOT, `target/qa_v60_probe_${process.pid}`);
const ARGS = process.argv.slice(2);
const MODE = ARGS[0] || 'guismoke';
const EXPR_FILE = ARGS[1];
fs.mkdirSync(PREFS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env, SHUTONG_PREFS_DIR: PREFS, WEBVIEW2_USER_DATA_FOLDER: PREFS,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--no-sandbox --remote-debugging-port=${PORT} --remote-allow-origins=* --user-data-dir=${PREFS.replace(/\\/g, '/')}` };
const proc = spawn(EXE, MODE === 'guismoke' ? ['--guismoke'] : [], { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
proc.stdout.on('data', (b) => { out += b.toString(); });
proc.stderr.on('data', (b) => { out += b.toString(); });
async function targets() { try { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === 'page'); } catch { return []; } }
let wsMain = null, wsDraw = null;
function connect(p, tag) {
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  let rr; const ready = new Promise((r) => (rr = r)); ws.onopen = () => rr();
  let seq = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errs.push(tag + ' EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push(tag + ' ERR: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pend.has(id)) { pend.delete(id); r({ exceptionDetails: { text: 'CDP timeout' } }); } }, 6000); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result ? r.result.value : undefined; };
  return { ws, ready, send, ev, errs };
}
try {
  let mp = null;
  for (let i = 0; i < 120; i++) { mp = (await targets()).find((t) => !t.url.includes('draw.html')); if (mp) break; await sleep(200); }
  if (!mp) throw new Error('no main target; proc out=' + out);
  wsMain = connect(mp, 'main'); await wsMain.ready;
  await wsMain.send('Runtime.enable'); await wsMain.send('Page.enable');
  await wsMain.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 50; i++) { if (await wsMain.ev('!!window.__TAURI__')) break; await sleep(150); }
  if (process.env.QA_PROBE_RELOAD === '1') {
    await wsMain.send('Page.reload', { ignoreCache: true });
    await sleep(2500);
  }
  if (EXPR_FILE) {
    const expr = fs.readFileSync(EXPR_FILE, 'utf8');
    const result = await wsMain.ev(expr);
    console.log('PROBE_MAIN ' + JSON.stringify(result, null, 2));
  }
  const drawFile = ARGS[2];
  if (drawFile) {
    await wsMain.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
    let dp = null;
    for (let i = 0; i < 100; i++) { dp = (await targets()).find((t) => t.url.includes('draw.html')); if (dp) break; await sleep(200); }
    if (!dp) throw new Error('no draw target');
    wsDraw = connect(dp, 'draw'); await wsDraw.ready;
    await wsDraw.send('Runtime.enable');
    for (let i = 0; i < 60; i++) { if (await wsDraw.ev('!!window.__draw')) break; await sleep(150); }
    const expr = fs.readFileSync(drawFile, 'utf8');
    console.log('PROBE_DRAW ' + JSON.stringify(await wsDraw.ev(expr), null, 2));
    console.log('DRAW_ERRORS ' + JSON.stringify(wsDraw.errs, null, 2));
  }
  if (MODE === 'guismoke') {
    await sleep(3000);
    try {
      const emoji = await wsMain.ev(`(()=>{const emojiRe=/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u;const s=document.body.innerText||'';const found=[...new Set(s.match(/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/gu)||[])];return {emoji:found,hasEmoji:emojiRe.test(s),checks:['#app','#topbar','.sidebar','#statusbar','.page[data-page="data"]'].map(k=>[k,!!document.querySelector(k)]),bodyLen:s.length};})()`);
      console.log('GUISMOKEDOM ' + JSON.stringify(emoji, null, 2));
    } catch (e) { console.log('GUISMOKEDOM ERR ' + e.message); }
  }
  console.log('ERRORS ' + JSON.stringify(wsMain.errs, null, 2));
  console.log('PROC_OUT ' + out);
} catch (e) { console.log('PROBE_ERROR ' + (e.stack || e)); }
try { wsMain?.ws.close(); } catch {}
try { wsDraw?.ws.close(); } catch {}
try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
try { fs.rmSync(PREFS, { recursive: true, force: true }); } catch {}
process.exit(0);
