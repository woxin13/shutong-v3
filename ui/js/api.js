// Tauri IPC layer: invoke wrapper + events.

const T = window.__TAURI__;

export class AppErr extends Error {
  constructor(e) {
    super((e && e.message) || '请求失败');
    this.code = (e && e.code) || 'E_IPC';
    this.detail = (e && e.detail) || '';
  }
}

export function isTauri() { return !!(T && T.core && T.core.invoke); }

export async function call(cmd, args = {}) {
  if (!isTauri()) throw new AppErr({ code: 'E_IPC', message: '当前环境不支持 Tauri 调用' });
  try {
    const r = await T.core.invoke(cmd, args);
    return r;
  } catch (e) {
    if (e && typeof e === 'object' && e.code) throw new AppErr(e);
    throw new AppErr({ code: 'E_IPC', message: String((e && e.message) || e), detail: '' });
  }
}

export function on(event, cb) {
  if (!T || !T.event || !T.event.listen) return Promise.resolve(() => {});
  return T.event.listen(event, (e) => cb(e.payload));
}

export function currentWindow() {
  try { return T && T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow() : null; } catch { return null; }
}

export function currentWebview() {
  try { return T && T.webview && T.webview.getCurrentWebview ? T.webview.getCurrentWebview() : null; } catch { return null; }
}
