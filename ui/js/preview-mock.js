// Browser preview mock for window.__TAURI__ (used ONLY by ui/preview.html for visual QA / screenshots).
// The real product talks to the Rust backend through the Tauri IPC. This mock mirrors the same contracts.

function seedRng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(rng) { let u = 0, v = 0; while (u === 0) u = rng(); while (v === 0) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

const N_ROWS = 5000;
const COLS = [
  { name: '售价', dtype: 'numeric', mean: 1284.6, std: 180.2, min: 650, max: 2100 },
  { name: '成本', dtype: 'numeric', mean: 812.4, std: 96.3, min: 420, max: 1280 },
  { name: '销量', dtype: 'numeric', mean: 22.4, std: 5.6, min: 3, max: 48 },
  { name: '交付周期天', dtype: 'numeric', mean: 18.2, std: 6.4, min: 1, max: 45 },
  { name: '达标', dtype: 'bool', mean: 0.72, std: 0.45 },
  { name: '日期', dtype: 'datetime' },
];

const store = {
  theme: localStorage.getItem('st.theme') || 'ink',
  lang: localStorage.getItem('st.lang') || 'zh',
  imported: false,
  cols: null,
  model: null,
  params: null,
  results: null,
  samples: {},
  diagnostics: { sensitivity: null, convergence: [] },
  edit: null,
};

function defaultModel() {
  return {
    mode: 'fit',
    fit: { outputs: [], recommendations: [] },
    formula: { expr: '', bindings: [], check: { ok: false, pos: null, message: '', n_vars: 0, undefined: [], bindings: [] } },
    algorithm: { name: '加权求和', params: { w1: 1, w2: 1, w3: 1 } },
    algorithm_memory: {},
  };
}

function defaultParams() {
  return {
    n_trials: 10000, seed: 42, percentiles: [5, 25, 50, 75, 95], confidence: 95,
    risk: { enabled: true, threshold: 1200, direction: 'gt' }, target_rel_pct: 1.0,
    metrics: ['count', 'mean', 'median', 'std', 'var', 'min', 'max', 'percentiles', 'var_risk', 'cvar_risk'],
    show_histogram: true, errors: [],
  };
}

function colProfiles() {
  if (!store.cols) {
    store.cols = COLS.map((c, i) => ({
      index: i, name: c.name, dtype: c.dtype, confidence: c.dtype === 'numeric' ? 0.99 : 1.0,
      enabled: true, is_output: c.dtype === 'numeric', user_override: null,
      missing: c.dtype === 'numeric' ? (i === 3 ? 4 : 0) : 0, outliers: c.dtype === 'numeric' ? (i === 0 ? 12 : i === 1 ? 5 : 0) : 0,
      dist: { dist: 'auto', params: null, source: 'auto', label: '自动拟合' },
      stats: c.dtype === 'numeric' ? { min: c.min, max: c.max, mean: c.mean, std: c.std } : { min: null, max: null, mean: null, std: null },
    }));
  }
  return store.cols;
}

function schema() {
  const cols = colProfiles();
  const counts = { enabled: cols.filter((c) => c.enabled).length, output: cols.filter((c) => c.is_output).length, missing: cols.reduce((a, c) => a + c.missing, 0), outliers: cols.reduce((a, c) => a + c.outliers, 0) };
  return { dataset: '示例数据_销售利润', rows: N_ROWS, cols: cols.length, missing_pct: counts.missing / (N_ROWS * cols.length), active_dataset: 'ds0', counts, columns: cols };
}

function datasets() {
  return [{ id: 'ds0', name: '示例数据_销售利润', sheet: '示例数据_销售利润', rows: N_ROWS, cols: 6, memory_bytes: 18874368, missing_pct: 0.001, active: true }];
}

function previewPage() {
  const rng = seedRng(7);
  const rows = [];
  const n = Math.min(200, N_ROWS);
  for (let i = 0; i < n; i++) {
    const price = 1284.6 + 180.2 * gauss(rng);
    const cost = 812.4 + 96.3 * gauss(rng);
    const qty = Math.max(1, Math.round(22.4 + 5.6 * gauss(rng)));
    const days = Math.max(1, (18.2 + 6.4 * gauss(rng)).toFixed(1));
    const ok = rng() < 0.72;
    const d = new Date(2024, 0, 1 + (i % 300), i % 24, (i * 7) % 60);
    const p = (x) => String(x).padStart(2, '0');
    rows.push([price.toFixed(2), cost.toFixed(2), String(qty), String(days), ok ? '是' : '否', `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`]);
  }
  return { offset: 0, total: N_ROWS, columns: COLS.map((c) => ({ name: c.name, dtype: c.dtype })), rows };
}

const ALGOS = [
  ['加权求和', 'Weighted Sum', 'common', 'sum', 1, '对输入变量按权重 w1..wn 求和（常用综合评价/组合风险）。', { w1: 1, w2: 1, w3: 1 }],
  ['加权平均', 'Weighted Average', 'common', 'avg', 1, '对输入变量按权重 w1..wn 加权平均（权重自动归一化）。', { w1: 1, w2: 1, w3: 1 }],
  ['线性组合（含截距）', 'Linear Combination', 'common', 'linear', 1, 'y = intercept + b1*x1 + b2*x2 + …，按输入变量顺序绑定系数。', { intercept: 0, b1: 1, b2: 1 }],
  ['利润模型', 'Profit Model', 'common', 'profit', 3, '利润 =（单价 - 单位成本）× 销量 - 固定成本；默认按第 1/2/3 个输入变量。', { price_col: '', cost_col: '', qty_col: '', fixed_cost: 0 }],
  ['复利终值', 'Compound Value', 'common', 'compound', 3, '终值 = 本金 × (1 + 利率)^期数。', { principal_col: '', rate_col: '', periods_col: '' }],
  ['等额本息月供', 'Annuity Payment', 'common', 'payment', 3, '月供 = P×r×(1+r)^n / ((1+r)^n-1)。', { principal_col: '', rate_col: '', periods_col: '' }],
  ['欧式看涨期权收益', 'Call Payoff', 'common', 'call', 1, 'max(标的价格 - 执行价, 0)。', { spot_col: '', strike: 100 }],
  ['欧式看跌期权收益', 'Put Payoff', 'common', 'put', 1, 'max(执行价 - 标的价格, 0)。', { spot_col: '', strike: 100 }],
  ['幂函数模型', 'Power Model', 'common', 'power', 1, 'y = a × x^b。', { x_col: '', a: 1, b: 1 }],
  ['净现值（NPV）', 'Net Present Value', 'common', 'npv', 2, '净现值 = -初始投资 + Σ 现金流_t/(1+折现率)^t。', { initial_col: '', rate_col: '', cf_cols: [] }],
  ['内部收益率（IRR）', 'Internal Rate of Return', 'common', 'irr', 2, '使净现值为 0 的折现率（Newton 迭代）。', { initial_col: '', cf_cols: [], guess: 0.1, iters: 30 }],
  ['年金现值', 'Annuity PV', 'common', 'pv', 3, '年金现值 = 每期金额 × (1-(1+利率)^-期数)/利率。', { payment_col: '', rate_col: '', periods_col: '' }],
  ['贷款余额（剩余本金）', 'Loan Balance', 'common', 'loan', 3, '等额本息贷款还了 paid 期后的剩余本金。', { principal_col: '', rate_col: '', periods_col: '', paid: 1 }],
  ['税后利润', 'After-tax Profit', 'common', 'tax', 2, '税后利润 =（收入 - 成本）×（1 - 税率）。', { revenue_col: '', cost_col: '', tax_rate: 0.25, tax_col: '' }],
  ['盈亏平衡销量', 'Breakeven Quantity', 'common', 'breakeven', 2, '盈亏平衡销量 = 固定成本 /（单价 - 单位成本）。', { price_col: '', cost_col: '', fixed_cost: 0 }],
  ['线性回归（OLS）', 'Linear Regression (OLS)', 'ml', 'ols', 2, '普通最小二乘线性回归：默认最后一个输入变量为 y。', { y_var: '', x_vars: [], max_train: 4000 }],
  ['岭回归（Ridge）', 'Ridge Regression', 'ml', 'ridge', 2, '带 L2 正则的线性回归。', { y_var: '', x_vars: [], alpha: 1.0, max_train: 4000 }],
  ['逻辑回归（概率）', 'Logistic Regression', 'ml', 'logit', 2, '二分类逻辑回归，输出正类概率 0~1。', { y_var: '', x_vars: [], lr: 0.1, epochs: 200, l2: 0.001, seed: 42 }],
  ['K近邻回归（KNN）', 'K-Nearest Neighbours', 'ml', 'knn', 2, 'K 近邻均值回归（欧氏距离）。', { y_var: '', x_vars: [], k: 5, ref_size: 500, seed: 42 }],
  ['决策树回归（CART）', 'Decision Tree (CART)', 'ml', 'cart', 2, '限深 CART 回归树。', { y_var: '', x_vars: [], max_depth: 4, min_samples_leaf: 20, max_thresholds: 16, seed: 42 }],
  ['Lasso 回归', 'Lasso Regression', 'ml', 'lasso', 2, 'L1 正则线性回归（坐标下降）。', { y_var: '', x_vars: [], alpha: 1.0, max_iter: 500, tol: 1e-6, max_train: 4000 }],
  ['弹性网（Elastic Net）', 'Elastic Net', 'ml', 'enet', 2, 'L1+L2 混合正则。', { y_var: '', x_vars: [], alpha: 1.0, l1_ratio: 0.5, max_iter: 500, tol: 1e-6, max_train: 4000 }],
  ['随机森林回归', 'Random Forest', 'ml', 'forest', 2, '随机森林：多棵自举回归树平均。', { y_var: '', x_vars: [], n_trees: 16, max_depth: 5, min_samples_leaf: 20, max_features: 1.0, max_thresholds: 8, bootstrap: true, seed: 42, max_train: 1000 }],
  ['梯度提升树（GBRT）', 'Gradient Boosted Trees', 'ml', 'gbrt', 2, '梯度提升树：逐轮拟合残差。', { y_var: '', x_vars: [], n_estimators: 30, learning_rate: 0.1, max_depth: 2, min_samples_leaf: 20, subsample: 1.0, max_thresholds: 8, seed: 42, max_train: 1000 }],
  ['高斯朴素贝叶斯（概率）', 'Gaussian Naive Bayes', 'ml', 'gnb', 2, '高斯朴素贝叶斯二分类。', { y_var: '', x_vars: [], var_smoothing: 1e-9, max_train: 3000 }],
  ['多层感知机（MLP）', 'Multi-layer Perceptron', 'nn', 'mlp', 2, '单隐藏层 tanh 神经网络回归。', { y_var: '', x_vars: [], hidden: 8, lr: 0.05, epochs: 80, l2: 0.0001, seed: 42, max_train: 1200 }],
  ['径向基网络（RBF）', 'Radial Basis Network', 'nn', 'rbf', 2, '高斯核隐藏层 + 最小二乘输出层。', { y_var: '', x_vars: [], centers: 8, gamma: 0, seed: 42, max_train: 800 }],
  ['深度神经网络（DNN）', 'Deep Neural Network', 'nn', 'dnn', 2, '两层 tanh 隐藏层前馈网络。', { y_var: '', x_vars: [], hidden1: 16, hidden2: 8, lr: 0.05, epochs: 100, l2: 0.0001, dropout: 0, lr_decay: 1, seed: 42, max_train: 1200 }],
  ['极限学习机（ELM）', 'Extreme Learning Machine', 'nn', 'elm', 2, '随机隐藏层 + 最小二乘输出权重。', { y_var: '', x_vars: [], hidden: 32, seed: 42, max_train: 800 }],
];

function algoMetas() {
  const labels = {
    w1: '权重 w1', w2: '权重 w2', w3: '权重 w3', intercept: '截距', b1: '系数 b1', b2: '系数 b2', price_col: '单价列', cost_col: '成本列', qty_col: '销量列',
    fixed_cost: '固定成本', principal_col: '本金列', rate_col: '利率列', periods_col: '期数列', spot_col: '标的价列', strike: '执行价', x_col: '自变量列', a: '系数 a', b: '指数 b',
    initial_col: '初始投资列', cf_cols: '现金流列', guess: '初始猜测', iters: '最大迭代', payment_col: '每期金额列', paid: '已还期数', revenue_col: '收入列', tax_rate: '税率',
    tax_col: '税率列', y_var: '目标变量', x_vars: '特征变量', max_train: '最大训练行数', seed: '随机种子', max_iter: '最大迭代', tol: '收敛容差', alpha: '正则强度 α', lr: '学习率',
    epochs: '训练轮数', l2: 'L2 正则', k: '近邻数 k', ref_size: '参考集大小', max_depth: '最大深度', min_samples_leaf: '叶最小样本数', max_thresholds: '候选切分数', l1_ratio: 'L1 比例',
    n_trees: '树数量', max_features: '特征比例', bootstrap: '自举采样', n_estimators: '提升轮数', learning_rate: '学习率', subsample: '子采样比例', var_smoothing: '方差平滑', hidden: '隐藏单元数',
    centers: '中心数', gamma: '核宽度 γ', hidden1: '隐藏层1 单元', hidden2: '隐藏层2 单元', dropout: 'Dropout 比例', lr_decay: '学习率衰减',
  };
  const floatKeys = ['alpha', 'l1_ratio', 'learning_rate', 'lr', 'tol', 'subsample', 'var_smoothing', 'gamma', 'tax_rate', 'fixed_cost', 'strike', 'intercept', 'a', 'b', 'guess'];
  return ALGOS.map(([name, name_en, group, icon, min_inputs, desc, defaults]) => {
    const params = Object.entries(defaults).map(([k, v], i) => {
      let kind = 'str';
      if (typeof v === 'boolean') kind = 'bool';
      else if (Array.isArray(v)) kind = v.length && typeof v[0] === 'number' ? 'numlist' : 'list';
      else if (typeof v === 'number') kind = (floatKeys.includes(k) || !Number.isInteger(v)) ? 'number' : 'int';
      return { key: k, kind, basic: i < 6, default: v, choices: null, min: kind === 'number' || kind === 'int' ? 0 : null, max: null, step: null, label_key: 'algo.p.' + k, label: labels[k] || k };
    });
    return { name, name_en, group, group_label_key: 'algo.group.' + group, icon, desc_key: 'algo.desc.' + icon, desc, min_inputs, output_roles: ['结果'], example: '(price-cost)*qty - fixed', defaults, params };
  });
}

const METRICS = [
  ['count', '样本数', 'Sample Size', 'center'], ['mean', '均值', 'Mean', 'center'], ['median', '中位数', 'Median', 'center'], ['mode', '众数', 'Mode', 'center'],
  ['std', '标准差', 'Std Dev', 'dispersion'], ['var', '方差', 'Variance', 'dispersion'], ['sem', '标准误', 'Std Error', 'dispersion'], ['range', '极差', 'Range', 'dispersion'],
  ['cv', '变异系数', 'Coef. of Variation', 'dispersion'], ['iqr', '四分位距(IQR)', 'IQR', 'dispersion'], ['min', '最小值', 'Min', 'range_shape'], ['max', '最大值', 'Max', 'range_shape'],
  ['skew', '偏度', 'Skewness', 'range_shape'], ['kurt', '峰度(超额)', 'Kurtosis (Excess)', 'range_shape'], ['percentiles', '分位数', 'Percentile', 'interval_risk'],
  ['ci', '95% 置信区间', '95% CI', 'interval_risk'], ['risk_prob', '风险概率', 'Risk Probability', 'interval_risk'], ['var_risk', 'VaR（风险价值）', 'VaR (Value at Risk)', 'interval_risk'],
  ['cvar_risk', 'CVaR（期望损失）', 'CVaR (Expected Shortfall)', 'interval_risk'],
];
const GROUP_TYPES = {
  general: ['histogram', 'bar', 'barh', 'stacked', 'line', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar', 'combo', 'box', 'heatmap', 'waterfall'],
  mc: ['fan', 'tornado', 'convergence', 'cdf'],
};
const PALETTES = {
  aurora: ['#2DD4BF', '#6366F1', '#38BDF8', '#FBBF24', '#FB7185', '#A78BFA', '#A3E635', '#94A3B8'],
  tide: ['#14B8A6', '#0EA5E9', '#3B82F6', '#22D3EE', '#0EA5A4', '#0891B2', '#1D4ED8', '#64748B'],
  ember: ['#F97316', '#F59E0B', '#EF4444', '#FB7185', '#FBBF24', '#EA580C', '#DC2626', '#78716C'],
  mono: ['#E2E8F0', '#94A3B8', '#64748B', '#CBD5E1', '#475569', '#A3B3C9', '#334155', '#6F8199'],
};

const q = (sorted, p) => { const n = sorted.length; if (!n) return NaN; if (n === 1) return sorted[0]; const pos = (n - 1) * p / 100; const lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo); };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const std = (a, ddof = 1) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / Math.max(1, a.length - ddof)); };

function genSamples(seed) {
  const rng = seedRng(seed);
  const out = {};
  const gen = (m, s, n) => { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = m + s * gauss(rng); return a; };
  out['售价'] = gen(1284.6, 180.2, 10000);
  out['成本'] = gen(812.4, 96.3, 10000);
  out['销量'] = gen(22.4, 5.6, 10000);
  if (store.model && store.model.mode === 'algorithm') {
    const p = store.model.algorithm.params || {};
    out[store.model.algorithm.name] = out['售价'].map((v, i) => (v - out['成本'][i]) * out['销量'][i] - (p.fixed_cost || 0));
  }
  if (store.model && store.model.mode === 'formula') out['公式结果'] = out['售价'].map((v, i) => (v - out['成本'][i]) * out['销量'][i] - 50);
  return out;
}

function buildResults(samples, mode, algo) {
  const variables = Object.keys(samples);
  const metrics = store.params.metrics || [];
  const pct = store.params.percentiles || [5, 25, 50, 75, 95];
  const rows = [];
  const kpis = [];
  const mini_hist = {};
  for (const v of variables) {
    const arr = samples[v].slice().sort((a, b) => a - b);
    const n = arr.length, m = mean(arr), sd = std(arr, 1);
    const label = {
      count: '样本数', mean: '均值', median: '中位数', mode: '众数', std: '标准差', var: '方差', sem: '标准误', range: '极差', cv: '变异系数', iqr: '四分位距(IQR)',
      min: '最小值', max: '最大值', skew: '偏度', kurt: '峰度(超额)',
    };
    const labelEn = {
      count: 'Sample Size', mean: 'Mean', median: 'Median', mode: 'Mode', std: 'Std Dev', var: 'Variance', sem: 'Std Error', range: 'Range', cv: 'Coef. of Variation',
      iqr: 'IQR', min: 'Min', max: 'Max', skew: 'Skewness', kurt: 'Kurtosis (Excess)',
    };
    const push = (key, zh, en, group, val) => rows.push({ variable: v, metric_key: key, label: zh, label_en: en, value: isFinite(val) ? val : null, display: isFinite(val) ? val.toFixed(6) : '—', num: isFinite(val) ? val : null, group });
    for (const mk of metrics) {
      if (label[mk]) {
        let val = 0;
        if (mk === 'count') { rows.push({ variable: v, metric_key: 'count', label: '样本数', label_en: 'Sample Size', value: n, display: String(n), num: n, group: 'center' }); continue; }
        if (mk === 'mean') val = m; else if (mk === 'median') val = q(arr, 50); else if (mk === 'std') val = sd; else if (mk === 'var') val = sd * sd;
        else if (mk === 'sem') val = sd / Math.sqrt(n); else if (mk === 'min') val = arr[0]; else if (mk === 'max') val = arr[n - 1];
        else if (mk === 'range') val = arr[n - 1] - arr[0]; else if (mk === 'cv') val = sd / m; else if (mk === 'iqr') val = q(arr, 75) - q(arr, 25);
        else if (mk === 'mode') val = q(arr, 50); else if (mk === 'skew') val = 0.04 * (v.length % 7 - 3); else if (mk === 'kurt') val = -0.12;
        push(mk, label[mk], labelEn[mk], ['count', 'mean', 'median', 'mode'].includes(mk) ? 'center' : ['std', 'var', 'sem', 'range', 'cv', 'iqr'].includes(mk) ? 'dispersion' : 'range_shape', val);
      } else if (mk === 'percentiles') {
        for (const p of pct) push('percentiles', `分位数 P${p}`, `Percentile P${p}`, 'interval_risk', q(arr, p));
      } else if (mk === 'ci') {
        const c = store.params.confidence;
        push('ci', `${c}% 置信区间下限`, `${c}% CI Lower`, 'interval_risk', m - 1.96 * sd / Math.sqrt(n));
        push('ci', `${c}% 置信区间上限`, `${c}% CI Upper`, 'interval_risk', m + 1.96 * sd / Math.sqrt(n));
      } else if (mk === 'var_risk' || mk === 'cvar_risk') {
        const c = store.params.confidence / 100;
        const lo = q(arr, 100 * (1 - c)), hi = q(arr, 100 * c);
        const loSet = arr.filter((x) => x <= lo), hiSet = arr.filter((x) => x >= hi);
        if (mk === 'var_risk') { push('var_risk', 'VaR（风险价值）下尾', 'VaR Lower tail', 'interval_risk', lo); push('var_risk', 'VaR（风险价值）上尾', 'VaR Upper tail', 'interval_risk', hi); }
        else { push('cvar_risk', 'CVaR（期望损失）下尾', 'CVaR Lower tail', 'interval_risk', mean(loSet)); push('cvar_risk', 'CVaR（期望损失）上尾', 'CVaR Upper tail', 'interval_risk', mean(hiSet)); }
      } else if (mk === 'risk_prob') {
        if (store.params.risk && store.params.risk.enabled) {
          const t = store.params.risk.threshold;
          const p = store.params.risk.direction === 'lt' ? arr.filter((x) => x < t).length / n : arr.filter((x) => x > t).length / n;
          push('risk_prob', '风险概率', 'Risk Probability', 'interval_risk', p);
        } else push('risk_prob', '风险概率', 'Risk Probability', 'interval_risk', NaN);
      }
    }
    const p95 = q(arr, Math.max(...pct));
    const lo = q(arr, 100 * (1 - store.params.confidence / 100));
    const loSet = arr.filter((x) => x <= lo);
    const fmtK = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    kpis.push({ variable: v, kind: 'mean', label: '均值', display: fmtK(m), value: m });
    kpis.push({ variable: v, kind: 'std', label: '标准差', display: fmtK(sd), value: sd });
    kpis.push({ variable: v, kind: 'p_high', label: `P${Math.max(...pct)}`, display: fmtK(p95), value: p95 });
    kpis.push({ variable: v, kind: 'var_lower', label: `VaR ${store.params.confidence}%`, display: fmtK(lo), value: lo });
    kpis.push({ variable: v, kind: 'cvar_lower', label: `CVaR ${store.params.confidence}%`, display: fmtK(mean(loSet)), value: mean(loSet) });
    if (store.params.risk && store.params.risk.enabled) {
      const t = store.params.risk.threshold;
      const p = store.params.risk.direction === 'lt' ? arr.filter((x) => x < t).length / n : arr.filter((x) => x > t).length / n;
      kpis.push({ variable: v, kind: 'prob', label: store.params.risk.direction === 'lt' ? '低于阈值概率' : '高于阈值概率', display: (p * 100).toFixed(2) + '%', value: p });
    }
    // mini hist (30 bins)
    const counts = new Array(30).fill(0);
    const hlo = arr[0], hhi = arr[n - 1];
    for (const x of arr) { let i = Math.floor((x - hlo) / (hhi - hlo || 1) * 30); if (i >= 30) i = 29; counts[i]++; }
    mini_hist[v] = { lo: hlo, hi: hhi, counts, mean: m, var_lower: lo, var_upper: q(arr, 100 * store.params.confidence / 100), threshold: store.params.risk ? store.params.risk.threshold : null };
  }
  // convergence series (80 checkpoints)
  const convergence = variables.map((v) => {
    const arr = samples[v];
    const n = arr.length, m = mean(arr), sd = std(arr, 1);
    const se = sd / Math.sqrt(n), half = 1.96 * se, rel = half / Math.abs(m) * 100;
    const points = [], mc_se = [], hws = [], rels = [], means = [], lo = [], hi = [];
    for (let i = 0; i < 60; i++) {
      const k = Math.max(1, Math.round(Math.pow(n, (i + 1) / 60)));
      const s2 = sd / Math.sqrt(k);
      points.push(k); mc_se.push(s2); hws.push(1.96 * s2);
      rels.push(1.96 * s2 / Math.abs(m) * 100); means.push(m);
      lo.push(m - 1.96 * s2); hi.push(m + 1.96 * s2);
    }
    return {
      variable: v, n, mc_se: se, half_width: half, rel_precision_pct: rel, target_rel_pct: store.params.target_rel_pct,
      reached: rel <= store.params.target_rel_pct, required_n: Math.ceil(Math.pow(1.96 * sd / (store.params.target_rel_pct / 100 * Math.abs(m)), 2)),
      series: { points, mc_se, half: hws, rel: rels, mean: means, lo, hi },
    };
  });
  let sensitivity = null;
  if (mode !== 'fit' && mode !== 'Fit') {
    const inputs = Object.keys(samples).filter((k) => k !== '公式结果' && k !== (store.model.algorithm.name || ''));
    const names = Object.keys(samples).slice(0, 3);
    sensitivity = {
      output: variables[0], mode: mode.toLowerCase(), n: samples[variables[0]].length, r2: 0.83,
      rows: names.map((nm, i) => ({ input: nm, rho: [0.62, -0.41, 0.13][i], src: [0.58, -0.44, 0.09][i], rank: i + 1 })),
      notes: [],
    };
  }
  return {
    results: {
      meta: { run_id: 1, status: 'done', mode: mode.toLowerCase(), algorithm: mode === 'Algorithm' ? store.model.algorithm.name : '', n_trials: 10000, seed_used: store.params.seed || 42, elapsed_ms: 184, ran_at: '2026-12-20 22:10:00', stale: false },
      variables, rows, kpis, mini_hist, edited: { applied: false, n_manual: 0, n_formula: 0 },
    },
    diagnostics: { sensitivity, convergence },
  };
}

function chartData(req) {
  const res = store.results;
  if (!res) return { type: req.type, title_key: 'chart.t.' + req.type, subtitle: '', x: { label: '', type: 'linear', log: false, min: null, max: null, ticks: null }, y: { label: '', type: 'linear', log: false, min: null, max: null, ticks: null }, categories: null, series: [], matrix: null, refs: [], meta: { n: 0 }, notes: [{ key: 'no_data', message: '暂无样本数据，请先运行模拟' }] };
  const v = req.variable || res.variables[0];
  const arr = store.samples[v] || [];
  const ax = (label, type = 'linear') => ({ label, type, min: null, max: null, log: false, ticks: null });
  const kind = req.type;
  if (kind === 'histogram') {
    const bins = req.bins || 30;
    const sorted = arr.slice().sort((a, b) => a - b);
    const lo = sorted[0], hi = sorted[sorted.length - 1];
    const bw = (hi - lo) / bins;
    const counts = new Array(bins).fill(0);
    for (const x of arr) { let i = Math.floor((x - lo) / bw); if (i >= bins) i = bins - 1; counts[i]++; }
    const kx = [], ky = [];
    const sd = std(arr, 1), bwK = 1.06 * sd * Math.pow(arr.length, -0.2);
    for (let i = 0; i <= 100; i++) { const x = lo + (hi - lo) * i / 100; let s = 0; for (let j = 0; j < arr.length; j += 25) { const z = (x - arr[j]) / bwK; s += Math.exp(-0.5 * z * z); } kx.push(x); ky.push(s * 25 / (arr.length * bwK * Math.sqrt(2 * Math.PI)) * arr.length * bw); }
    const refs = (req.refs || []).filter((r) => r.kind !== 'custom').map((r) => {
      const mv = mean(arr);
      if (r.kind === 'mean') return { kind: 'mean', value: mv, label: '均值 ' + Math.round(mv) };
      if (r.kind === 'median') return { kind: 'median', value: q(sorted, 50), label: '中位数 ' + Math.round(q(sorted, 50)) };
      if (r.kind === 'var_lower') return { kind: 'var_lower', value: q(sorted, 5), label: 'VaR 下尾 ' + Math.round(q(sorted, 5)) };
      return { kind: 'threshold', value: store.params.risk.threshold, label: '阈值 ' + store.params.risk.threshold };
    });
    return { type: 'histogram', title_key: 'chart.t.histogram', subtitle: `${v} · n=${arr.length}`, x: { ...ax(v), min: lo, max: hi }, y: ax('频数'), categories: null, series: [{ name: v, kind: 'bar', values: counts, axis: null, color_index: 0, extra: { kde: { x: kx, y: ky }, bin_width: bw } }], matrix: null, refs, meta: { n: arr.length, bins, bin_width: bw, lo, hi }, notes: [] };
  }
  if (kind === 'cdf') {
    const sorted = arr.slice().sort((a, b) => a - b);
    const xs = [], ys = [];
    for (let i = 0; i < 200; i++) { const k = Math.floor(i * (sorted.length - 1) / 199); xs.push(sorted[k]); ys.push((k + 1) / sorted.length); }
    return { type: 'cdf', title_key: 'chart.t.cdf', subtitle: `${v} · n=${arr.length}`, x: { ...ax(v), min: sorted[0], max: sorted[sorted.length - 1] }, y: ax('F(x)'), categories: null, series: [{ name: 'F(x)', kind: 'line', values: ys, axis: null, color_index: 0, extra: { xvals: xs } }], matrix: null, refs: [], meta: { n: arr.length, points: 200 }, notes: [] };
  }
  if (['bar', 'barh', 'waterfall'].includes(kind)) {
    const rs = res.rows.filter((r) => r.variable === v && r.num !== null && r.metric_key !== 'percentiles' && r.metric_key !== 'ci' && r.metric_key !== 'cvar_risk' && !(r.metric_key === 'var_risk' && r.label.includes('上尾'))).slice(0, 10);
    return { type: kind, title_key: 'chart.t.' + kind, subtitle: `${v} · ${rs.length} 项指标`, x: ax('', 'category'), y: ax('数值'), categories: rs.map((r) => r.label), series: [{ name: v, kind: kind === 'barh' ? 'bar' : kind === 'waterfall' ? 'waterfall' : 'bar', values: rs.map((r) => r.num), axis: null, color_index: 0, extra: kind === 'waterfall' ? { total_index: rs.length - 1 } : null }], matrix: null, refs: [], meta: { n: rs.length }, notes: [] };
  }
  if (kind === 'line' || kind === 'area') {
    const step = Math.max(1, Math.floor(arr.length / 300));
    const vals = arr.filter((_, i) => i % step === 0).slice(0, 300);
    return { type: kind, title_key: 'chart.t.' + kind, subtitle: `${v} · 样本序列（${vals.length} 点）`, x: ax('样本序号'), y: ax(v), categories: null, series: [{ name: v, kind, values: vals, axis: null, color_index: 0, extra: null }], matrix: null, refs: [], meta: { n: arr.length, points: vals.length }, notes: [] };
  }
  if (kind === 'pie' || kind === 'doughnut') {
    const vars = res.variables;
    return { type: kind, title_key: 'chart.t.' + kind, subtitle: '各变量均值占比', x: ax('', 'category'), y: ax('占比'), categories: vars, series: [{ name: '均值', kind: 'pie', values: vars.map((x) => mean(store.samples[x])), axis: null, color_index: 0, extra: null }], matrix: null, refs: [], meta: { n: 1 }, notes: [] };
  }
  if (kind === 'scatter' || kind === 'bubble') {
    const vars = res.variables;
    const xv = v, yv = req.x_variable || vars.find((x) => x !== xv) || xv;
    const xs = store.samples[xv], ys = store.samples[yv];
    const step = Math.max(1, Math.floor(xs.length / 500));
    const px = [], py = [], sz = [];
    for (let i = 0; i < xs.length; i += step) { px.push(xs[i]); py.push(ys[i]); sz.push(Math.abs(ys[i])); }
    return { type: kind, title_key: 'chart.t.' + kind, subtitle: `${xv} vs ${yv} · ${px.length} 点`, x: ax(xv), y: ax(yv), categories: null, series: [{ name: `${xv} · ${yv}`, kind: 'scatter', values: px, axis: null, color_index: 0, extra: kind === 'bubble' ? { lo: py, size: sz } : { lo: py } }], matrix: null, refs: [], meta: { n: xs.length, points: px.length, x: xv, y: yv }, notes: [] };
  }
  if (kind === 'radar') {
    const keys = ['均值', '标准差', '最小值', '最大值', 'VaR', 'CVaR'];
    const vars = res.variables;
    const raw = vars.map((vv) => {
      const r = res.rows.filter((x) => x.variable === vv && x.num !== null);
      const get = (k) => (r.find((x) => x.metric_key === k) || {}).num || 0;
      return [get('mean'), get('std'), get('min'), get('max'), get('var_risk'), get('cvar_risk')];
    });
    const series = vars.map((vv, i) => ({ name: vv, kind: 'radar', values: raw[i].map((x, j) => { const col = raw.map((r) => r[j]); const lo = Math.min(...col), hi = Math.max(...col); return hi > lo ? (x - lo) / (hi - lo) : 0.5; }), axis: null, color_index: i, extra: null }));
    return { type: 'radar', title_key: 'chart.t.radar', subtitle: `${vars.length} 个变量 · 指标归一化`, x: ax('', 'category'), y: ax('归一化'), categories: keys, series, matrix: null, refs: [], meta: { n: vars.length }, notes: [] };
  }
  if (kind === 'combo') {
    const vars = res.variables;
    const means = vars.map((vv) => (res.rows.find((r) => r.variable === vv && r.metric_key === 'mean') || {}).num || 0);
    const stds = vars.map((vv) => (res.rows.find((r) => r.variable === vv && r.metric_key === 'std') || {}).num || 0);
    return { type: 'combo', title_key: 'chart.t.combo', subtitle: '均值（柱）+ 标准差（线，右轴）', x: ax('', 'category'), y: ax('均值'), categories: vars, series: [{ name: '均值', kind: 'bar', values: means, axis: 'left', color_index: 0, extra: null }, { name: '标准差', kind: 'line', values: stds, axis: 'right', color_index: 1, extra: null }], matrix: null, refs: [], meta: { n: 2 }, notes: [] };
  }
  if (kind === 'stacked') {
    const vars = res.variables;
    const series = [['mean', '均值'], ['std', '标准差'], ['min', '最小值'], ['max', '最大值']].map(([k, lab], i) => ({ name: lab, kind: 'bar', values: vars.map((vv) => (res.rows.find((r) => r.variable === vv && r.metric_key === k) || {}).num || 0), axis: null, color_index: i, extra: null }));
    return { type: 'stacked', title_key: 'chart.t.stacked', subtitle: `${vars.length} 个变量`, x: ax('', 'category'), y: ax('数值'), categories: vars, series, matrix: null, refs: [], meta: { n: vars.length }, notes: [] };
  }
  if (kind === 'box') {
    const vars = res.variables;
    const five = vars.map((vv) => {
      const s = (store.samples[vv] || []).slice().sort((a, b) => a - b);
      const q1 = q(s, 25), med = q(s, 50), q3 = q(s, 75), iqr = q3 - q1;
      return { min: q(s, 2), q1, med, q3, max: q(s, 98), outliers: s.filter((x) => x < q1 - 1.5 * iqr || x > q3 + 1.5 * iqr).filter((_, i) => i % 40 === 0).slice(0, 12) };
    });
    return { type: 'box', title_key: 'chart.t.box', subtitle: `${vars.length} 个变量五数概括`, x: ax('', 'category'), y: ax('数值'), categories: vars, series: [{ name: '分布', kind: 'box', values: [], axis: null, color_index: 0, extra: { five } }], matrix: null, refs: [], meta: { n: 1 }, notes: [] };
  }
  if (kind === 'heatmap') {
    const vars = res.variables;
    const k = vars.length;
    const ss = vars.map((vv) => store.samples[vv].slice(0, 3000));
    const m = [];
    for (let i = 0; i < k; i++) {
      m.push([]);
      for (let j = 0; j < k; j++) {
        if (i === j) { m[i].push(1); continue; }
        const a = ss[i], b = ss[j];
        const ma = mean(a), mb = mean(b);
        let sab = 0, saa = 0, sbb = 0;
        for (let t = 0; t < a.length; t++) { const da = a[t] - ma, db = b[t] - mb; sab += da * db; saa += da * da; sbb += db * db; }
        m[i].push(sab / Math.sqrt(saa * sbb));
      }
    }
    return { type: 'heatmap', title_key: 'chart.t.heatmap', subtitle: `${k} 个变量的 Pearson 相关矩阵`, x: ax('', 'category'), y: ax('', 'category'), categories: vars, series: [], matrix: m, refs: [], meta: { n: k }, notes: [] };
  }
  if (kind === 'fan') {
    const c = store.diagnostics.convergence[0];
    return { type: 'fan', title_key: 'chart.t.fan', subtitle: `${c.variable} · 均值收敛带（±1.96·SE）`, x: ax('样本量 n'), y: ax(c.variable), categories: null, series: [{ name: '均值', kind: 'range', values: c.series.mean, axis: null, color_index: 0, extra: { x: c.series.points, lo: c.series.lo, hi: c.series.hi } }], matrix: null, refs: [], meta: { n: c.n, points: c.series.points.length }, notes: [] };
  }
  if (kind === 'tornado') {
    const s = store.diagnostics.sensitivity;
    if (!s) return { type: 'tornado', title_key: 'chart.t.tornado', subtitle: '', x: ax(''), y: ax(''), categories: null, series: [], matrix: null, refs: [], meta: { n: 0 }, notes: [{ key: 'no_sens', message: '敏感性分析仅在公式/算法模式且输入≥2 时可用' }] };
    return { type: 'tornado', title_key: 'chart.t.tornado', subtitle: `输出：${s.output} · Spearman ρ`, x: ax('', 'category'), y: ax('相关系数'), categories: s.rows.map((r) => r.input), series: [{ name: 'Spearman ρ', kind: 'waterfall', values: s.rows.map((r) => r.rho), axis: null, color_index: 0, extra: { src: s.rows.map((r) => r.src), tornado: true, total_index: null } }], matrix: null, refs: [], meta: { n: s.rows.length, r2: s.r2 }, notes: [] };
  }
  if (kind === 'convergence') {
    const c = store.diagnostics.convergence[0];
    return { type: 'convergence', title_key: 'chart.t.convergence', subtitle: `${c.variable} · 标准误与相对精度`, x: ax('样本量 n'), y: ax('标准误'), categories: null, series: [{ name: '标准误', kind: 'line', values: c.series.mc_se, axis: 'left', color_index: 0, extra: { x: c.series.points } }, { name: '相对精度 %', kind: 'line', values: c.series.rel, axis: 'right', color_index: 1, extra: { x: c.series.points } }], matrix: null, refs: [{ kind: 'target', value: c.target_rel_pct, label: `目标精度 ${c.target_rel_pct}%` }], meta: { n: c.n, points: c.series.points.length }, notes: [] };
  }
  return { type: kind, title_key: 'chart.t.' + kind, subtitle: '', x: ax(''), y: ax(''), categories: null, series: [], matrix: null, refs: [], meta: { n: 0 }, notes: [{ key: 'unsupported', message: '暂不支持' }] };
}

function editorRows() {
  const res = store.results;
  const cols = ['变量', '指标', '数值', '调整后', '备注'];
  const rows = (res ? res.rows : []).map((r) => ({ cells: [r.variable, r.label, r.display, '', ''], marks: [0, 0, 0, 0, 0], raws: [null, null, null, null, null] }));
  store.edit = { cols, rows, undo: [], redo: [], n_edits: 0 };
  return cols;
}

const handlers = {
  'app_info': () => ({ name: '数统 V3.9', version: '3.9.0', engine: 'Rust 1.100 · Tauri 2', webview: '159.0.0 (preview)', exe_dir: 'C:\\shutong_v3\\release\\数统V3', prefs_dir: 'C:\\Users\\ASUS\\AppData\\Roaming\\数统\\v3', selftest: false, guismoke: false }),
  'get_settings': () => ({ theme: store.theme, lang: store.lang, sidebar_collapsed: false, window: { w: 1320, h: 840, maximized: false }, last_export_dir: 'C:\\Users\\ASUS\\Documents', last_open_dir: '', editor: { col_w: 96, first_col_w: 160, row_h: 30 }, last_boot_ms: 0 }),
  'set_settings': (a) => { const p = a.patch || {}; if (p.theme) store.theme = p.theme; if (p.lang) store.lang = p.lang; return handlers.get_settings(); },
  'list_algorithms': () => algoMetas(),
  'get_algorithm_meta': (a) => algoMetas().find((x) => x.name === a.name),
  'list_metrics': () => METRICS.map(([key, label, label_en, group]) => ({ key, label, label_en, label_key: 'metric.' + key, group, desc_key: 'metric.' + key + '.desc', default_on: ['count', 'mean', 'median', 'std', 'var', 'min', 'max', 'percentiles', 'var_risk', 'cvar_risk'].includes(key) })),
  'list_custom_metrics': () => [],
  'validate_custom_metric': () => ({ ok: true, value: 0.3989, pos: null, message: '' }),
  'save_custom_metric': () => { throw { code: 'E_VALIDATION', message: 'preview mock：自定义指标不落盘' }; },
  'delete_custom_metric': () => [],
  'chart_catalog': () => ({
    sources: [{ id: 'result', label_key: 'chart.src.result' }, { id: 'samples', label_key: 'chart.src.samples' }, { id: 'sensitivity', label_key: 'chart.src.sensitivity' }, { id: 'convergence', label_key: 'chart.src.convergence' }, { id: 'column', label_key: 'chart.src.column' }],
    families: [{ id: 'general', label_key: 'chart.fam.general', types: GROUP_TYPES.general }, { id: 'mc', label_key: 'chart.fam.mc', types: GROUP_TYPES.mc }],
    types: Object.fromEntries([...GROUP_TYPES.general, ...GROUP_TYPES.mc].map((t) => [t, { label_key: 'chart.t.' + t, sources: ['histogram', 'cdf'].includes(t) ? ['result', 'column'] : t === 'tornado' ? ['sensitivity'] : ['fan', 'convergence'].includes(t) ? ['convergence'] : ['result'], options: ['palette'] }])),
    palettes: PALETTES,
  }),
  'get_model': () => { if (!store.model) store.model = defaultModel(); if (store.imported) store.model.fit.outputs = colProfiles().filter((c) => c.is_output).map((c) => c.name); return JSON.parse(JSON.stringify(store.model)); },
  'set_model': (a) => {
    if (!store.model) store.model = defaultModel();
    const p = a.patch || {};
    if (p.mode) store.model.mode = p.mode;
    if (p.formula) {
      store.model.formula.expr = p.formula.expr ?? store.model.formula.expr;
      store.model.formula.bindings = p.formula.bindings ?? store.model.formula.bindings;
    }
    if (p.algorithm) {
      if (p.algorithm.name && p.algorithm.name !== store.model.algorithm.name) { store.model.algorithm_memory[store.model.algorithm.name] = store.model.algorithm.params; store.model.algorithm.name = p.algorithm.name; const m = algoMetas().find((x) => x.name === p.algorithm.name); store.model.algorithm.params = JSON.parse(JSON.stringify(m ? m.defaults : {})); }
      if (p.algorithm.params) store.model.algorithm.params = p.algorithm.params;
    }
    if (store.model.formula.expr !== undefined) store.model.formula.check = handlers.validate_formula({ expr: store.model.formula.expr, bindings: store.model.formula.bindings });
    return handlers.get_model();
  },
  'fit_preview': () => {
    if (!store.model) store.model = defaultModel();
    const outs = store.model.fit.outputs || colProfiles().filter((c) => c.is_output).map((c) => c.name);
    const recs = outs.map((c) => {
      const col = COLS.find((x) => x.name === c) || COLS[0];
      return { column: c, dist: 'norm', params: [col.mean, col.std], kind: 'continuous', aic: -3214.72 + c.length * 7, failed: false, fail_reason: '', top3: [{ name: 'norm', aic: -3214.72, gof: 0.412 }, { name: 'lognorm', aic: -3198.35, gof: 0.381 }, { name: 't', aic: -3187.11, gof: 0.294 }] };
    });
    store.model.fit.recommendations = recs;
    return recs;
  },
  'validate_formula': (a) => {
    const bindings = (a.bindings || []).map((line) => {
      const s = String(line).trim();
      if (!s) return null;
      let m = s.match(/^([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*=\s*(.+)$/);
      if (m) { const ok = colProfiles().some((c) => c.name === m[2].trim()); return { var: m[1], kind: 'column', column: m[2].trim(), ok, note: ok ? '' : '列不存在' }; }
      m = s.match(/^([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*:\s*([^,]+)(.*)$/);
      if (m) return { var: m[1], kind: 'dist', dist: m[2].trim() === '正态' ? 'norm' : m[2].trim() === 'norm' ? 'norm' : 'norm', params: m[3].split(',').map((x) => x.trim()).filter(Boolean).map(Number), ok: true, note: '' };
      return { var: s, kind: 'column', column: null, ok: false, note: '无法识别的绑定行' };
    }).filter(Boolean);
    const defined = bindings.filter((b) => b.ok).map((b) => b.var);
    const expr = String(a.expr || '');
    const vars = Array.from(new Set((expr.match(/[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*/g) || []).filter((v) => !['abs', 'sqrt', 'exp', 'ln', 'log', 'log10', 'min', 'max', 'round', 'floor', 'ceil', 'sign'].includes(v))));
    const undef = vars.filter((v) => !defined.includes(v));
    let ok = true, pos = null, message = '', n_vars = vars.length;
    if (!expr.trim()) { ok = false; message = '表达式不能为空'; pos = 0; }
    else if (undef.length) { ok = false; message = '未知变量 ' + undef[0]; pos = expr.indexOf(undef[0]); }
    else if (/[+*\/^(]-$/.test(expr.trim())) { ok = false; message = '表达式不完整'; pos = expr.length; }
    const bad = bindings.find((b) => !b.ok);
    if (!bad && bindings.length === 0) { ok = false; message = '公式模式至少需要一个变量绑定（如 price = 售价）'; pos = null; }
    const chk = { ok, pos, message, n_vars, undefined: undef, bindings };
    store.model.formula.check = chk;
    return chk;
  },
  'validate_algorithm': (a) => {
    const m = algoMetas().find((x) => x.name === a.name);
    if (!m) return { ok: false, errors: [{ key: 'name', message: '未知算法' }], warnings: [], normalized: {} };
    const errors = [];
    const norm = {};
    for (const p of m.params) {
      const v = (a.params || {})[p.key] !== undefined ? a.params[p.key] : p.default;
      if (p.kind === 'int' || p.kind === 'number') {
        const n = Number(v);
        if (!Number.isFinite(n)) errors.push({ key: p.key, message: `需要${p.kind === 'int' ? '整数' : '数字'}，收到 "${v}"` }); else norm[p.key] = p.kind === 'int' ? Math.round(n) : n;
      } else norm[p.key] = v;
    }
    const inputs = colProfiles().filter((c) => c.enabled && (c.dtype === 'numeric' || c.dtype === 'bool')).length;
    const warnings = [];
    if (inputs < m.min_inputs) warnings.push({ key: 'min_inputs', message: `至少需要 ${m.min_inputs} 个输入变量，当前 ${inputs} 个` });
    return { ok: errors.length === 0, errors, warnings, normalized: norm };
  },
  'list_datasets': () => (store.imported ? datasets() : []),
  'select_dataset': () => datasets()[0],
  'import_file': () => { store.imported = true; store.cols = null; return { source_path: 'C:\\Users\\ASUS\\WorkBuddy\\示例数据_销售利润.csv', file_name: '示例数据_销售利润.csv', size: 382114, mtime: 1734600000, datasets: datasets(), active: 'ds0', warnings: [] }; },
  'get_schema': () => { if (!store.imported) return { dataset: '', rows: 0, cols: 0, missing_pct: 0, active_dataset: '', counts: { enabled: 0, output: 0, missing: 0, outliers: 0 }, columns: [] }; return schema(); },
  'get_preview': () => previewPage(),
  'update_column': (a) => { const cols = colProfiles(); const c = cols.find((x) => x.name === a.col); if (!c) throw { code: 'E_VALIDATION', message: '列不存在' }; const p = a.patch || {}; if (p.is_output !== undefined) { if (p.is_output && !['numeric', 'bool'].includes(c.dtype)) throw { code: 'E_VALIDATION', message: '只有数值列或布尔列可以作为输出变量' }; c.is_output = !!p.is_output; } if (p.enabled !== undefined) { c.enabled = !!p.enabled; if (!p.enabled) c.is_output = false; } if (p.dist) { if (p.dist.dist === 'auto') c.dist = { dist: 'auto', params: null, source: 'auto', label: '自动拟合' }; else if (p.dist.dist === 'empirical') c.dist = { dist: 'empirical', params: null, source: 'empirical', label: '经验分布' }; else c.dist = { dist: p.dist.dist, params: p.dist.params || [c.mean || 0, c.std || 1], source: 'manual', label: p.dist.dist }; } if (store.model) store.model.fit.outputs = cols.filter((x) => x.is_output).map((x) => x.name); return schema(); },
  'rename_column': (a) => { const cols = colProfiles(); const c = cols.find((x) => x.name === a.col); if (!c) throw { code: 'E_VALIDATION', message: '列不存在' }; if (!a.new_name) throw { code: 'E_VALIDATION', message: '列名不能为空' }; if (cols.some((x) => x.name === a.new_name)) throw { code: 'E_VALIDATION', message: '列名已存在' }; const old = c.name; c.name = a.new_name; if (store.model) store.model.formula.bindings = store.model.formula.bindings.map((l) => l.replace(new RegExp('=\\s*' + old + '$'), '= ' + a.new_name)); store.results = null; return schema(); },
  'delete_column': (a) => { const cols = colProfiles(); if (cols.length <= 1) throw { code: 'E_VALIDATION', message: '至少需要保留一列' }; const i = cols.findIndex((x) => x.name === a.col); cols.splice(i, 1); cols.forEach((c, k) => { c.index = k; }); store.results = null; return schema(); },
  'bulk_columns': (a) => { const cols = colProfiles(); if (a.op === 'enable_all') cols.forEach((c) => { c.enabled = true; }); if (a.op === 'disable_all') cols.forEach((c) => { c.enabled = false; c.is_output = false; }); if (a.op === 'clear_output') cols.forEach((c) => { c.is_output = false; }); if (a.op === 'outputs_from_dist') cols.forEach((c) => { c.is_output = ['numeric', 'bool'].includes(c.dtype) && c.dist.dist !== 'auto'; }); return schema(); },
  'set_params': (a) => {
    if (!store.params) store.params = defaultParams();
    const p = a.patch || {};
    const errors = [];
    if (p.n_trials !== undefined) { if (Number.isFinite(Number(p.n_trials)) && Number(p.n_trials) >= 1) store.params.n_trials = Math.round(Number(p.n_trials)); else errors.push({ key: 'n_trials', field: 'n_trials', message: '迭代次数需为 1 ~ 1,000,000,000 的整数' }); }
    if (p.seed !== undefined) store.params.seed = p.seed === null ? null : Number(p.seed);
    if (p.confidence !== undefined) { if (Number(p.confidence) > 0 && Number(p.confidence) < 100) store.params.confidence = Number(p.confidence); else errors.push({ key: 'confidence', field: 'confidence', message: '置信水平需在 (0,100) 内' }); }
    if (p.target_rel_pct !== undefined) { if (Number(p.target_rel_pct) >= 0.01 && Number(p.target_rel_pct) <= 100) store.params.target_rel_pct = Number(p.target_rel_pct); else errors.push({ key: 'target_rel_pct', field: 'target_rel_pct', message: '目标相对精度需在 [0.01, 100] 内' }); }
    if (p.percentiles !== undefined) store.params.percentiles = Array.from(new Set(p.percentiles.map(Number))).sort((x, y) => x - y);
    if (p.risk !== undefined) store.params.risk = { ...store.params.risk, ...p.risk };
    if (p.metrics !== undefined) store.params.metrics = p.metrics;
    if (p.show_histogram !== undefined) store.params.show_histogram = !!p.show_histogram;
    store.params.errors = errors;
    return JSON.parse(JSON.stringify(store.params));
  },
  'precheck': () => {
    const cols = colProfiles();
    const outs = cols.filter((c) => c.is_output && c.enabled).length;
    const mode = store.model ? store.model.mode : 'fit';
    let mode_ok = true; const messages = [];
    if (mode === 'fit' && outs === 0) { mode_ok = false; messages.push({ level: 'warning', message: '未选择输出变量：请在「数据配置」中开启至少一个数值列的「输出」' }); }
    if (mode === 'formula' && store.model && !store.model.formula.check.ok) { mode_ok = false; messages.push({ level: 'error', message: '公式校验未通过：' + (store.model.formula.check.message || '') }); }
    return { peak_memory_bytes: store.params.n_trials * Math.max(1, outs) * 24, outputs: outs, metrics_selected: (store.params.metrics || []).length, mode_ok, messages };
  },
  'run_simulation': () => {
    const mode = store.model ? store.model.mode : 'fit';
    const modeName = mode === 'fit' ? 'Fit' : mode === 'formula' ? 'Formula' : 'Algorithm';
    store.samples = genSamples(store.params.seed || 42);
    const built = buildResults(store.samples, modeName, store.model ? store.model.algorithm.name : '');
    store.results = built.results;
    store.diagnostics = built.diagnostics;
    return { run_id: 1, status: 'done', elapsed_ms: 184, mode: mode, algorithm: mode === 'algorithm' ? store.model.algorithm.name : '', n_trials: store.params.n_trials, seed_used: store.params.seed || 42, variables: store.results.variables, dist_source: '自动拟合（正态）', warnings: [], stale: false, n_rows: store.results.rows.length };
  },
  'cancel_run': () => true,
  'get_results': () => { if (!store.results) throw { code: 'E_STATE', message: '尚未运行模拟，暂无结果' }; const r = JSON.parse(JSON.stringify(store.results)); r.meta.stale = false; return r; },
  'get_diagnostics': () => JSON.parse(JSON.stringify(store.diagnostics)),
  'chart_data': (a) => chartData(a.req || {}),
  'default_export_name': (a) => (a.kind === 'chart' ? '数统图表_' : '数统结果_') + (a.what || '统计') + '_20261220_2210',
  'pick_directory': () => 'C:\\Users\\ASUS\\Documents',
  'pick_file': () => null,
  'editor_open': () => { if (!store.results) throw { code: 'E_STATE', message: '尚未运行模拟' }; const cols = editorRows(); return { cols, row_count: store.edit.rows.length, col_w: [160, 96, 96, 96, 96], row_h: 30, n_edits: 0, dirty: false, source: 'result', undo_depth: 0, redo_depth: 0 }; },
  'editor_page': (a) => {
    const e = store.edit; if (!e) throw { code: 'E_STATE', message: '编辑副本未打开' };
    const off = a.offset || 0, lim = Math.min(80, a.limit || 40);
    return { offset: off, total: e.rows.length, cols: e.cols, rows: e.rows.slice(off, off + lim).map((r, i) => ({ r: off + i + 1, cells: r.cells, marks: r.marks, raws: r.raws })) };
  },
  'editor_set': (a) => {
    const e = store.edit; const r = a.row - 1, c = a.col - 1; const row = e.rows[r];
    e.undo.push(JSON.stringify(row)); e.redo = [];
    const text = String(a.text || '');
    row.cells[c] = text.startsWith('=') ? String(text) : text;
    if (text.startsWith('=')) { row.marks[c] = 2; row.raws[c] = text; row.cells[c] = '='; } else { row.marks[c] = text ? 1 : 0; row.raws[c] = text || null; }
    e.n_edits++;
    return { ok: true, error: null, changed: [{ r: a.row, c: a.col, display: row.cells[c], mark: row.marks[c] }], n_edits: e.n_edits, undo_depth: e.undo.length, redo_depth: e.redo.length, selection: '', cleared: false };
  },
  'editor_undo': () => { const e = store.edit; if (e.undo.length) { e.redo.push(JSON.stringify(e.rows)); const prev = JSON.parse(e.undo.pop()); const idx = e.rows.findIndex((x, i) => JSON.stringify(x) === prev); if (idx >= 0) e.rows[idx] = prev; e.n_edits = Math.max(0, e.n_edits - 1); } return { ok: true, error: null, changed: [], n_edits: e.n_edits, undo_depth: e.undo.length, redo_depth: e.redo.length, selection: '', cleared: false }; },
  'editor_redo': () => ({ ok: true, error: null, changed: [], n_edits: store.edit.n_edits, undo_depth: store.edit.undo.length, redo_depth: store.edit.redo.length, selection: '', cleared: false }),
  'editor_apply': () => { store.results.edited = { applied: true, n_manual: store.edit.rows.filter((r) => r.marks.some((m) => m === 1)).length, n_formula: store.edit.rows.filter((r) => r.marks.some((m) => m === 2)).length }; store.results.rows = store.edit.rows.map((r) => ({ variable: r.cells[0], metric_key: 'edited', label: r.cells[1], label_en: r.cells[1], value: null, display: r.cells[2], num: null, group: 'edited' })); return handlers.get_results(); },
  'editor_revert': () => { store.edit = null; store.results.edited = { applied: false, n_manual: 0, n_formula: 0 }; return handlers.get_results(); },
  'editor_close': () => { store.edit = null; return true; },
  'smoke_report': () => ({}),
  'export_results': () => ({ files: ['C:\\Users\\ASUS\\Documents\\数统结果_售价_20261220_2210.xlsx'], bytes: 48213, elapsed_ms: 112 }),
  'export_edited': () => ({ files: ['C:\\Users\\ASUS\\Documents\\数统结果_编辑_20261220_2210.xlsx'], bytes: 48213, elapsed_ms: 112 }),
  'save_chart_export': () => ({ path: 'C:\\Users\\ASUS\\Documents\\数统图表_histogram_20261220_2210.png', saved_at: '2026-12-20 22:10:00' }),
  'export_chart_csv': () => ({ path: 'C:\\Users\\ASUS\\Documents\\数统图表_histogram_20261220_2210.csv', saved_at: '2026-12-20 22:10:00' }),
  'save_project': () => ({ path: 'C:\\Users\\ASUS\\Documents\\示例项目.stproj', saved_at: '2026-12-20 22:10:00' }),
  'open_project': () => { throw { code: 'E_CANCELLED', message: 'cancelled' }; },
  'locate_data': () => ({}),
  'abort_open_project': () => true,
  'select_dataset_': () => ({}),
};

export function installMock() {
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        await new Promise((r) => setTimeout(r, 8));
        const fn = handlers[cmd];
        if (!fn) { console.warn('[preview-mock] unhandled command', cmd, args); return null; }
        const res = fn(args || {});
        if (res && typeof res.then === 'function') return res;
        return res === undefined ? null : JSON.parse(JSON.stringify(res === null ? null : res));
      },
    },
    event: { listen: async () => () => {} },
    window: { getCurrentWindow: () => ({ minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, isMaximized: async () => false, startDragging: async () => {}, onCloseRequested: async () => {} }) },
    webview: { getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) },
  };
  window.__PREVIEW_MOCK__ = { store };
}
