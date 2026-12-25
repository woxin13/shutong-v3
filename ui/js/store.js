// Minimal app store: Rust snapshot + pure UI state, with a tiny event bus.

export const state = {
  info: null,
  settings: null,
  schema: null,
  datasets: [],
  preview: null,
  model: null,
  algorithms: [],
  metrics: [],
  algoMetricCatalog: null,
  params: null,
  customMetrics: [],
  precheck: null,
  results: null,
  diagnostics: null,
  catalog: null,
  page: 'data',
  running: false,
  stale: false,
  dirty: false,
  formErrors: {},      // transient inline form errors keyed by field
  fitPreview: null,
  formulaCheck: null,
  recent: [],          // RecentProject[] — newest first (see recent.js)
  projectPath: '',     // currently bound .stproj path (empty when unsaved)
};

const handlers = new Map();

export function on(evt, fn) {
  if (!handlers.has(evt)) handlers.set(evt, new Set());
  handlers.get(evt).add(fn);
  return () => handlers.get(evt).delete(fn);
}

export function emit(evt, payload) {
  const set = handlers.get(evt);
  if (set) for (const fn of Array.from(set)) { try { fn(payload); } catch (e) { console.error(e); } }
}

export function patch(p) {
  Object.assign(state, p);
  emit('state', p);
  for (const k of Object.keys(p)) emit('state:' + k, p[k]);
}
