//! Per-algorithm statistical indicators computed on each run.
//!
//! Every algorithm family reports its own domain metrics:
//!   * supervised regression → R², adjusted R², RMSE, MAE, MAPE, bias, correlation, n
//!   * binary classification → accuracy, precision, recall, specificity, F1, AUC, Brier, log-loss, n
//!   * Black-Scholes pricing → mean price / intrinsic / time value, ITM probability, Delta / Gamma / Vega
//!   * option payoff & P&L → ITM probability, mean / best / worst payoff, breakeven, win rate
//!   * returns, ratios, drawdown, SGR → yield / risk descriptors
//!   * decision quantities (EOQ, newsvendor, target / breakeven quantity, IRR) → feasibility & recommendation stats
//!   * generic models & custom algorithms → output distribution profile
//!
//! Computation is capped to an evenly spaced subset of at most 50 000 samples so huge runs stay fast.

use crate::error::AppResult;
use crate::mathx;
use crate::model::{AlgoMetric, AlgoMetricMeta, CustomAlgo};
use serde_json::Value;

const CAP: usize = 50_000;

const REGRESSION: [&str; 46] = [
    "线性回归（OLS）", "岭回归（Ridge）", "Lasso 回归", "弹性网（Elastic Net）", "随机森林回归", "梯度提升树（GBRT）",
    "决策树回归（CART）", "Huber 稳健回归", "多项式回归", "线性支持向量回归（SVR）", "随机梯度下降回归（SGD）",
    "正交匹配追踪（OMP）", "核岭回归（RBF 核）",
    "K近邻回归（KNN）",
    "多层感知机（MLP）", "径向基网络（RBF）", "深度神经网络（DNN）", "极限学习机（ELM）", "自适应线性神经元（Adaline）",
    "广义回归神经网络（GRNN）", "小波神经网络（WNN）", "切比雪夫多项式网络（ChebNet）", "随机向量函数链接网络（RVFL）",
    // V3.2 classic pack
    "分位数回归", "贝叶斯岭回归", "主成分回归（PCR）", "偏最小二乘回归（PLS1）", "高斯过程回归（GPR）",
    "袋装决策树回归（Bagging）", "距离加权 K 近邻回归", "单变量优选回归", "Theil-Sen 稳健回归", "RANSAC 线性回归",
    "决策树桩回归（Stump）", "交互项岭回归（二次响应面）", "极端随机树回归（Extra Trees）", "动量法多层感知机",
    "Adam 多层感知机", "ReLU 多层感知机", "回声状态网络（ESN）", "模糊神经网络（ANFIS 简化）", "随机傅里叶特征网络（RFF）",
    "CMAC 小脑模型网络", "投影寻踪回归（PPR）", "Sigmoid 极限学习机", "K-Means 初始化 RBF 网络",
];

const CLASSIFIERS: [&str; 22] = [
    "逻辑回归（概率）", "K近邻分类（概率）", "线性判别分析（LDA）", "二次判别分析（QDA）", "决策树分类（CART）",
    "高斯朴素贝叶斯（概率）", "概率神经网络（PNN）",
    // V3.2 classic pack
    "线性支持向量分类（概率）", "感知机分类（概率）", "最近质心分类（概率）", "梯度提升分类（概率）", "随机森林分类（概率）",
    "岭分类（概率）", "弹性网分类（概率）", "距离加权 K 近邻分类（概率）", "偏最小二乘判别（概率）", "二次多项式逻辑回归（概率）",
    "L1 逻辑回归（概率）", "核密度分类（KDE Bayes）", "学习向量量化（LVQ 概率）", "径向基函数分类（概率）", "极限学习机分类（概率）",
];

const SPECTRAL: [&str; 3] = ["快速傅里叶变换（FFT 幅度谱）", "快速傅里叶变换（相位谱）", "功率谱密度（周期图）"];
const WAVELET: [&str; 2] = ["Haar 离散小波变换", "Morlet 连续小波变换"];

const BS_PRICES: [&str; 2] = ["布莱克-斯科尔斯看涨期权", "布莱克-斯科尔斯看跌期权"];

const OPTION_PAYOFFS: [&str; 4] = ["欧式看涨期权收益", "欧式看跌期权收益", "看涨期权净损益", "看跌期权净损益"];

const RATIOS: [&str; 3] = ["夏普比率", "索提诺比率", "卡玛比率"];

fn g(v: f64) -> Option<f64> {
    if v.is_finite() {
        Some(v)
    } else {
        None
    }
}

fn fmt_num(v: f64) -> String {
    if !v.is_finite() {
        return "—".into();
    }
    if v == 0.0 {
        return "0".into();
    }
    let a = v.abs();
    if a >= 1e6 {
        format!("{:.4e}", v)
    } else if a >= 100.0 {
        format!("{:.2}", v)
    } else if a >= 1.0 {
        format!("{:.4}", v)
    } else if a >= 1e-4 {
        format!("{:.6}", v)
    } else {
        format!("{:.4e}", v)
    }
}

fn fmt_pct(v: f64) -> String {
    if !v.is_finite() {
        "—".into()
    } else {
        format!("{:.2}%", v * 100.0)
    }
}

fn fmt_pct_pts(v: f64) -> String {
    if !v.is_finite() {
        "—".into()
    } else {
        format!("{:.2}%", v)
    }
}

#[allow(clippy::too_many_arguments)]
fn push(
    out: &mut Vec<AlgoMetric>,
    group: &str,
    key: &str,
    zh: &str,
    en: &str,
    value: Option<f64>,
    display: String,
    note: &str,
    note_en: &str,
) {
    out.push(AlgoMetric {
        key: key.to_string(),
        label: zh.to_string(),
        label_en: en.to_string(),
        value: value.filter(|v| v.is_finite()),
        display,
        note: note.to_string(),
        note_en: note_en.to_string(),
        group: group.to_string(),
    });
}

fn push_num(out: &mut Vec<AlgoMetric>, group: &str, key: &str, zh: &str, en: &str, v: f64, note: &str, note_en: &str) {
    push(out, group, key, zh, en, g(v), fmt_num(v), note, note_en);
}

fn push_rate(out: &mut Vec<AlgoMetric>, group: &str, key: &str, zh: &str, en: &str, v: f64, note: &str, note_en: &str) {
    push(out, group, key, zh, en, g(v), fmt_pct(v), note, note_en);
}

fn push_count(out: &mut Vec<AlgoMetric>, group: &str, key: &str, zh: &str, en: &str, n: usize, note: &str, note_en: &str) {
    push(out, group, key, zh, en, Some(n as f64), n.to_string(), note, note_en);
}

fn sub_indices(n: usize) -> Vec<usize> {
    if n <= CAP {
        (0..n).collect()
    } else {
        let step = (n as f64 / CAP as f64).ceil() as usize;
        (0..n).step_by(step.max(1)).collect()
    }
}

fn finite_sorted(vals: &[f64]) -> Vec<f64> {
    let mut v: Vec<f64> = vals.iter().copied().filter(|x| x.is_finite()).collect();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v
}

fn q(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        f64::NAN
    } else {
        mathx::quantile_sorted(sorted, p)
    }
}

fn col_by_param<'a>(inputs: &'a [(String, Vec<f64>)], params: &Value, key: &str, idx: usize) -> Option<&'a Vec<f64>> {
    if let Some(name) = params.get(key).and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if let Some((_, c)) = inputs.iter().find(|(n, _)| n == name) {
            return Some(c);
        }
        return None;
    }
    inputs.get(idx).map(|(_, c)| c)
}

fn target_col<'a>(inputs: &'a [(String, Vec<f64>)], params: &Value) -> Option<&'a Vec<f64>> {
    if let Some(name) = params.get("y_var").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
        return inputs.iter().find(|(n, _)| n == name).map(|(_, c)| c);
    }
    inputs.last().map(|(_, c)| c)
}

fn finite_param(params: &Value, key: &str, def: f64) -> f64 {
    params.get(key).and_then(|v| v.as_f64()).filter(|v| v.is_finite()).unwrap_or(def)
}

// ---------------------------------------------------------------------------
// Distribution profile (generic / custom / decision quantities)
// ---------------------------------------------------------------------------

fn push_profile(out: &mut Vec<AlgoMetric>, group: &str, prefix: &str, noun_zh: &str, noun_en: &str, vals: &[f64], n_total: usize) -> bool {
    let fin: Vec<f64> = vals.iter().copied().filter(|x| x.is_finite()).collect();
    let n = fin.len();
    push_count(out, group, &format!("{}_valid_n", prefix), "有效样本数", "Valid samples", n, &format!("有限输出 {} / 总样本 {}", n, n_total), &format!("finite outputs {} of {}", n, n_total));
    if n == 0 {
        return false;
    }
    let sorted = finite_sorted(&fin);
    let mean_v = mathx::mean(&fin);
    let std_v = mathx::std_dev(&fin, 1);
    let cv = if mean_v.abs() > 1e-12 { std_v / mean_v.abs() } else { f64::NAN };
    let pos = fin.iter().filter(|x| **x > 0.0).count() as f64 / n as f64;
    let neg = fin.iter().filter(|x| **x < 0.0).count() as f64 / n as f64;
    push_num(out, group, &format!("{}_mean", prefix), &format!("{}均值", noun_zh), &format!("{} mean", noun_en), mean_v, "输出样本的算术平均", "Arithmetic mean of outputs");
    push_num(out, group, &format!("{}_median", prefix), &format!("{}中位数", noun_zh), &format!("{} median", noun_en), q(&sorted, 50.0), "输出样本的 50% 分位数", "50% quantile of outputs");
    push_num(out, group, &format!("{}_std", prefix), &format!("{}标准差", noun_zh), &format!("{} std dev", noun_en), std_v, "样本标准差（ddof=1）", "Sample standard deviation (ddof=1)");
    push_num(out, group, &format!("{}_cv", prefix), &format!("{}变异系数", noun_zh), &format!("{} CV", noun_en), cv, "标准差 / |均值|，衡量相对波动", "Std dev / |mean| — relative dispersion");
    push_num(out, group, &format!("{}_p5", prefix), &format!("{} P5", noun_zh), &format!("{} P5", noun_en), q(&sorted, 5.0), "5% 分位数（下尾）", "5% quantile (lower tail)");
    push_num(out, group, &format!("{}_p95", prefix), &format!("{} P95", noun_zh), &format!("{} P95", noun_en), q(&sorted, 95.0), "95% 分位数（上尾）", "95% quantile (upper tail)");
    push_num(out, group, &format!("{}_min", prefix), &format!("{}最小值", noun_zh), &format!("{} min", noun_en), sorted[0], "最小输出值", "Minimum output");
    push_num(out, group, &format!("{}_max", prefix), &format!("{}最大值", noun_zh), &format!("{} max", noun_en), sorted[n - 1], "最大输出值", "Maximum output");
    push_rate(out, group, &format!("{}_pos_rate", prefix), &format!("{}为正概率", noun_zh), &format!("{} > 0 prob", noun_en), pos, "输出大于 0 的样本占比", "Share of outputs > 0");
    push_rate(out, group, &format!("{}_neg_rate", prefix), &format!("{}为负概率", noun_zh), &format!("{} < 0 prob", noun_en), neg, "输出小于 0 的样本占比（亏损/反向风险）", "Share of outputs < 0 (loss / downside)");
    true
}

// ---------------------------------------------------------------------------
// Regression evaluation
// ---------------------------------------------------------------------------

fn reg_metrics(name: &str, inputs: &[(String, Vec<f64>)], params: &Value, output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "拟合与误差";
    let ycol = match target_col(inputs, params) {
        Some(c) => c,
        None => {
            push_profile(&mut out, group, "out", "输出", "Output", output, output.len());
            return out;
        }
    };
    let idx = sub_indices(output.len());
    let mut ys: Vec<f64> = Vec::with_capacity(idx.len());
    let mut ps: Vec<f64> = Vec::with_capacity(idx.len());
    for i in idx {
        let (yv, pv) = (ycol.get(i).copied().unwrap_or(f64::NAN), output[i]);
        if yv.is_finite() && pv.is_finite() {
            ys.push(yv);
            ps.push(pv);
        }
    }
    let n = ys.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "目标值与预测值均有限的样本数", "Samples with finite target and prediction");
    if n < 2 {
        return out;
    }
    let ybar = mathx::mean(&ys);
    let pbar = mathx::mean(&ps);
    let mut sse = 0.0f64;
    let mut sst = 0.0f64;
    let mut sae = 0.0f64;
    let mut sre = 0.0f64;
    let mut mape_sum = 0.0f64;
    let mut mape_n = 0usize;
    let mut sxy = 0.0f64;
    let mut sxx = 0.0f64;
    let mut syy = 0.0f64;
    for i in 0..n {
        let (y, p) = (ys[i], ps[i]);
        let e = p - y;
        sse += e * e;
        sst += (y - ybar) * (y - ybar);
        sae += e.abs();
        sre += e;
        if y.abs() > 1e-9 {
            mape_sum += (e / y).abs();
            mape_n += 1;
        }
        sxy += (p - pbar) * (y - ybar);
        sxx += (p - pbar) * (p - pbar);
        syy += (y - ybar) * (y - ybar);
    }
    let r2 = if sst > 1e-12 { 1.0 - sse / sst } else { f64::NAN };
    let p_count = {
        let given = params.get("x_vars").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
        if given > 0 {
            given
        } else {
            inputs.len().saturating_sub(1)
        }
    };
    let adj = if n as f64 > p_count as f64 + 1.0 && r2.is_finite() {
        1.0 - (1.0 - r2) * (n as f64 - 1.0) / (n as f64 - p_count as f64 - 1.0)
    } else {
        f64::NAN
    };
    let rmse = (sse / n as f64).sqrt();
    let mae = sae / n as f64;
    let mape = if mape_n > 0 { mape_sum / mape_n as f64 * 100.0 } else { f64::NAN };
    let bias = sre / n as f64;
    let pearson = if sxx > 1e-18 && syy > 1e-18 { sxy / (sxx * syy).sqrt() } else { f64::NAN };
    push_num(&mut out, group, "r2", "R²", "R²", r2, "决定系数：1 为完美拟合，≤ 0 表示不优于均值预测", "Coefficient of determination: 1 = perfect, ≤ 0 = no better than mean");
    push_num(&mut out, group, "adj_r2", "调整 R²", "Adjusted R²", adj, "按特征数惩罚后的 R²", "R² penalised by the number of features");
    push_num(&mut out, group, "rmse", "RMSE", "RMSE", rmse, "均方根误差，量纲同目标变量", "Root mean squared error in target units");
    push_num(&mut out, group, "mae", "MAE", "MAE", mae, "平均绝对误差", "Mean absolute error");
    push(&mut out, group, "mape", "MAPE", "MAPE", g(mape), fmt_pct_pts(mape), "平均绝对百分比误差（忽略目标接近 0 的样本）", "Mean absolute percentage error (targets near 0 excluded)");
    push_num(&mut out, group, "bias", "平均偏差", "Mean bias", bias, "预测值 − 实际值的均值，正为高估", "Mean(pred − actual); positive = over-prediction");
    push_num(&mut out, group, "pearson", "相关系数 r", "Correlation r", pearson, "预测值与实际值的 Pearson 相关系数", "Pearson correlation between prediction and actual");
    let _ = name;
    out
}

// ---------------------------------------------------------------------------
// Classification evaluation
// ---------------------------------------------------------------------------

fn auc_score(y: &[f64], p: &[f64]) -> f64 {
    let mut pairs: Vec<(f64, bool)> = y.iter().zip(p.iter()).map(|(a, b)| (*b, *a > 0.5)).collect();
    let n1 = pairs.iter().filter(|(_, t)| *t).count();
    let n0 = pairs.len() - n1;
    if n1 == 0 || n0 == 0 {
        return f64::NAN;
    }
    pairs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut sum_rank_pos = 0.0f64;
    let mut i = 0usize;
    while i < pairs.len() {
        let mut j = i;
        while j + 1 < pairs.len() && pairs[j + 1].0 == pairs[i].0 {
            j += 1;
        }
        // 1-based average rank for the tie group [i..=j]
        let avg_rank = ((i + 1) + (j + 1)) as f64 / 2.0;
        let pos = (i..=j).filter(|k| pairs[*k].1).count() as f64;
        sum_rank_pos += pos * avg_rank;
        i = j + 1;
    }
    (sum_rank_pos - n1 as f64 * (n1 as f64 + 1.0) / 2.0) / (n1 as f64 * n0 as f64)
}

fn cls_metrics(inputs: &[(String, Vec<f64>)], params: &Value, output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "分类评估";
    let ycol = match target_col(inputs, params) {
        Some(c) => c,
        None => {
            push_profile(&mut out, group, "out", "输出", "Output", output, output.len());
            return out;
        }
    };
    let idx = sub_indices(output.len());
    let mut ys: Vec<f64> = Vec::new();
    let mut ps: Vec<f64> = Vec::new();
    for i in idx {
        let yv = ycol.get(i).copied().unwrap_or(f64::NAN);
        let pv = output[i];
        if yv.is_finite() && pv.is_finite() {
            ys.push(yv);
            ps.push(pv);
        }
    }
    let n = ys.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "目标值与概率均有限的样本数", "Samples with finite label and probability");
    if n == 0 {
        return out;
    }
    let (mut tp, mut fp, mut tn, mut fn_) = (0usize, 0usize, 0usize, 0usize);
    let mut logloss = 0.0f64;
    let mut brier = 0.0f64;
    for i in 0..n {
        let pos = ys[i] > 0.5;
        let pred_pos = ps[i] > 0.5;
        match (pos, pred_pos) {
            (true, true) => tp += 1,
            (false, true) => fp += 1,
            (true, false) => fn_ += 1,
            (false, false) => tn += 1,
        }
        let pc = ps[i].clamp(1e-15, 1.0 - 1e-15);
        let y01 = if pos { 1.0 } else { 0.0 };
        logloss += -(y01 * pc.ln() + (1.0 - y01) * (1.0 - pc).ln());
        brier += (ps[i] - y01) * (ps[i] - y01);
    }
    let nf = n as f64;
    let acc = (tp + tn) as f64 / nf;
    let prec = if tp + fp > 0 { tp as f64 / (tp + fp) as f64 } else { f64::NAN };
    let rec = if tp + fn_ > 0 { tp as f64 / (tp + fn_) as f64 } else { f64::NAN };
    let spec = if tn + fp > 0 { tn as f64 / (tn + fp) as f64 } else { f64::NAN };
    let f1 = if prec.is_finite() && rec.is_finite() && prec + rec > 0.0 { 2.0 * prec * rec / (prec + rec) } else { f64::NAN };
    let auc = auc_score(&ys, &ps);
    let ll = logloss / nf;
    let bs = brier / nf;
    push_rate(&mut out, group, "accuracy", "准确率", "Accuracy", acc, "阈值 0.5 下预测正确的比例", "Share of correct predictions at threshold 0.5");
    push_rate(&mut out, group, "precision", "精确率", "Precision", prec, "TP / (TP + FP)：预测为正的样本中真正为正的比例", "TP / (TP + FP)");
    push_rate(&mut out, group, "recall", "召回率", "Recall", rec, "TP / (TP + FN)：实际为正的样本中被正确识别的比例", "TP / (TP + FN)");
    push_rate(&mut out, group, "specificity", "特异度", "Specificity", spec, "TN / (TN + FP)：实际为负的样本中被正确识别的比例", "TN / (TN + FP)");
    push_num(&mut out, group, "f1", "F1", "F1", f1, "精确率与召回率的调和平均", "Harmonic mean of precision and recall");
    push_num(&mut out, group, "auc", "AUC", "AUC", auc, "ROC 曲线下面积：0.5 随机，1 完美", "Area under ROC curve: 0.5 random, 1 perfect");
    push_num(&mut out, group, "brier", "Brier 分数", "Brier score", bs, "概率预测均方误差，越小越好", "Mean squared error of predicted probabilities (lower is better)");
    push_num(&mut out, group, "logloss", "对数损失", "Log loss", ll, "概率预测的对数损失，越小越好", "Logarithmic loss of predicted probabilities (lower is better)");
    out.push(AlgoMetric {
        key: "confusion".into(),
        label: "混淆矩阵 TP / FP / TN / FN".into(),
        label_en: "Confusion matrix TP / FP / TN / FN".into(),
        value: None,
        display: format!("{} / {} / {} / {}", tp, fp, tn, fn_),
        note: "按阈值 0.5 统计的混淆矩阵".into(),
        note_en: "Confusion matrix at threshold 0.5".into(),
        group: group.into(),
    });
    out
}

// ---------------------------------------------------------------------------
// Black-Scholes price metrics
// ---------------------------------------------------------------------------

fn bs_metrics(name: &str, inputs: &[(String, Vec<f64>)], params: &Value, is_call: bool) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "期权特征";
    let (spot, vol) = match (col_by_param(inputs, params, "spot_col", 0), col_by_param(inputs, params, "vol_col", 1)) {
        (Some(a), Some(b)) => (a, b),
        _ => return out,
    };
    let k = finite_param(params, "strike", 100.0);
    let r = finite_param(params, "rate", 0.03);
    let t = finite_param(params, "maturity", 1.0).max(0.0);
    let df = (-r * t).exp();
    let n = spot.len().min(vol.len());
    let (mut sp, mut si, mut stv, mut itm, mut sd, mut sg, mut sv) = (0.0f64, 0.0f64, 0.0f64, 0usize, 0.0f64, 0.0f64, 0.0f64);
    let mut cnt = 0usize;
    for i in sub_indices(n) {
        let (s, v) = (spot[i], vol[i]);
        if !s.is_finite() || !v.is_finite() || s <= 0.0 || v < 0.0 || k <= 0.0 {
            continue;
        }
        cnt += 1;
        let intrinsic = if is_call { (s - k).max(0.0) } else { (k - s).max(0.0) };
        let itm_now = if is_call { s > k } else { s < k };
        if itm_now {
            itm += 1;
        }
        if v <= 1e-12 || t <= 1e-12 {
            let price = if is_call { (s - k * df).max(0.0) } else { (k * df - s).max(0.0) };
            sp += price;
            si += intrinsic;
            stv += (price - intrinsic).max(0.0);
            sd += if itm_now { if is_call { 1.0 } else { -1.0 } } else { 0.0 };
            continue;
        }
        let sq = v * t.sqrt();
        let d1 = ((s / k).ln() + (r + 0.5 * v * v) * t) / sq;
        let d2 = d1 - sq;
        let nd1 = mathx::norm_cdf(d1);
        let price = if is_call {
            s * nd1 - k * df * mathx::norm_cdf(d2)
        } else {
            k * df * mathx::norm_cdf(-d2) - s * mathx::norm_cdf(-d1)
        }
        .max(0.0);
        let delta = if is_call { nd1 } else { nd1 - 1.0 };
        let gamma = mathx::norm_pdf(d1) / (s * sq);
        let vega = s * mathx::norm_pdf(d1) * t.sqrt();
        sp += price;
        si += intrinsic;
        stv += (price - intrinsic).max(0.0);
        sd += delta;
        sg += gamma;
        sv += vega;
    }
    let cf = cnt.max(1) as f64;
    let label = if is_call { "看涨" } else { "看跌" };
    let en = if is_call { "Call" } else { "Put" };
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", cnt, "标的价格与波动率均有效的样本", "Samples with valid spot and volatility");
    push_num(&mut out, group, "bs_price", "平均理论价", &format!("Mean {} price", en), sp / cf, "Black-Scholes 理论价的样本均值", "Mean Black-Scholes theoretical price");
    push_num(&mut out, group, "bs_intrinsic", "平均内在价值", "Mean intrinsic value", si / cf, "立即行权的内在价值均值", "Mean immediate-exercise intrinsic value");
    push_num(&mut out, group, "bs_time", "平均时间价值", "Mean time value", stv / cf, "理论价 − 内在价值（时间价值）的均值", "Mean of price minus intrinsic value (time value)");
    push_rate(&mut out, group, "bs_itm", &format!("{}价内概率", label), "P(in the money)", if cnt > 0 { itm as f64 / cf } else { f64::NAN }, "到期标的价格处于价内的概率", "Probability the option finishes in the money");
    push_num(&mut out, group, "bs_delta", "平均 Delta", "Mean Delta", sd / cf, "期权价格对标的价格的敏感度", "Sensitivity of option price to the underlying");
    push_num(&mut out, group, "bs_gamma", "平均 Gamma", "Mean Gamma", sg / cf, "Delta 对标的价格的变化率", "Rate of change of Delta with respect to the underlying");
    push(&mut out, group, "bs_vega", "平均 Vega (每 1%)", "Mean Vega (per 1%)", g(sv / cf / 100.0), fmt_num(sv / cf / 100.0), "波动率每上升 1 个百分点带来的价格变化", "Price change per +1 percentage point of volatility");
    let _ = name;
    out
}

// ---------------------------------------------------------------------------
// Option payoff & P&L metrics
// ---------------------------------------------------------------------------

fn payoff_metrics(name: &str, inputs: &[(String, Vec<f64>)], params: &Value, output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "收益特征";
    let is_call = name.contains("看涨");
    let is_pl = name.contains("净损益");
    let spot = match col_by_param(inputs, params, "spot_col", 0) {
        Some(c) => c,
        None => return out,
    };
    let k = finite_param(params, "strike", 100.0);
    let premium = if is_pl { finite_param(params, "premium", 5.0) } else { 0.0 };
    let n = spot.len().min(output.len());
    let mut fin = 0usize;
    let mut itm = 0usize;
    let mut wins = 0usize;
    for i in sub_indices(n) {
        if !spot[i].is_finite() || !output[i].is_finite() {
            continue;
        }
        fin += 1;
        let in_money = if is_call { spot[i] > k } else { spot[i] < k };
        if in_money {
            itm += 1;
        }
        if output[i] > 0.0 {
            wins += 1;
        }
    }
    let vals: Vec<f64> = sub_indices(n).into_iter().map(|i| output[i]).collect();
    let sorted = finite_sorted(&vals);
    let cf = fin.max(1) as f64;
    let noun_zh = if is_pl { "净损益均值" } else { "收益均值" };
    let noun_en = if is_pl { "Mean P&L" } else { "Mean payoff" };
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", fin, "标的价与输出均有效的样本", "Samples with valid spot and output");
    push_rate(&mut out, group, "itm_prob", &format!("{}价内概率", if is_call { "看涨" } else { "看跌" }), "P(in the money)", if fin > 0 { itm as f64 / cf } else { f64::NAN }, "到期标的价格处于价内的概率", "Probability of finishing in the money");
    push_num(&mut out, group, "payoff_mean", noun_zh, noun_en, mathx::mean(&sorted), "每条样本收益/损益的均值", "Mean payoff / P&L across samples");
    push_num(&mut out, group, "payoff_max", "最大收益", "Best payoff", sorted.last().copied().unwrap_or(f64::NAN), "样本中的最大收益/损益", "Best payoff / P&L in the sample");
    push_num(&mut out, group, "payoff_min", "最大损失", "Worst payoff", sorted.first().copied().unwrap_or(f64::NAN), "样本中的最小收益/损益", "Worst payoff / P&L in the sample");
    push_rate(&mut out, group, "win_rate", "盈利概率", "Win rate", if fin > 0 { wins as f64 / cf } else { f64::NAN }, "收益/损益大于 0 的样本占比", "Share of samples with payoff / P&L > 0");
    let breakeven = if is_call { k + premium } else { k - premium };
    push_num(&mut out, group, "breakeven", "盈亏平衡标的价", "Breakeven spot", breakeven, "到期不盈不亏的标的价格", "Underlying price at expiry with zero P&L");
    push_num(&mut out, group, "payoff_std", "收益标准差", "Payoff std dev", mathx::std_dev(&sorted, 1), "收益/损益的样本标准差", "Sample standard deviation of payoff / P&L");
    out
}

// ---------------------------------------------------------------------------
// Returns, ratios, drawdown, SGR
// ---------------------------------------------------------------------------

fn simple_return_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "收益特征";
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let sorted = finite_sorted(&vals);
    let n = vals.len();
    if n == 0 {
        push_profile(&mut out, group, "ret", "收益率", "Return", output, output.len());
        return out;
    }
    let mean_v = mathx::mean(&vals);
    let std_v = mathx::std_dev(&vals, 1);
    let downside: f64 = vals.iter().filter(|v| **v < 0.0).map(|v| v * v).sum::<f64>();
    let down_dev = (downside / n as f64).sqrt();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限收益率样本数", "Finite return samples");
    push_rate(&mut out, group, "mean_ret", "平均收益率", "Mean return", mean_v, "样本收益率的算术平均", "Arithmetic mean return");
    push_rate(&mut out, group, "std_ret", "收益率标准差", "Return std dev", std_v, "收益率波动（ddof=1）", "Return volatility (ddof=1)");
    push_rate(&mut out, group, "downside_dev", "下行偏差", "Downside deviation", down_dev, "仅负收益部分的均方根", "Root mean square of negative returns only");
    push_rate(&mut out, group, "pos_prob", "正收益概率", "P(return > 0)", vals.iter().filter(|v| **v > 0.0).count() as f64 / n as f64, "收益率大于 0 的样本占比", "Share of samples with return > 0");
    push_rate(&mut out, group, "p5", "收益率 P5", "Return P5", q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_rate(&mut out, group, "p95", "收益率 P95", "Return P95", q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    push_rate(&mut out, group, "best", "最大收益率", "Best return", sorted[n - 1], "样本最大收益率", "Maximum return");
    push_rate(&mut out, group, "worst", "最大亏损", "Worst return", sorted[0], "样本最小收益率（最大亏损）", "Minimum return (worst loss)");
    // annualised Sharpe proxy: mean / std
    let ir = if std_v > 1e-12 { mean_v / std_v } else { f64::NAN };
    push_num(&mut out, group, "ret_ir", "收益波动比", "Return / volatility", ir, "均值 / 标准差（未年化）", "Mean / std dev (not annualised)");
    out
}

fn log_return_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "收益特征";
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let sorted = finite_sorted(&vals);
    let n = vals.len();
    if n == 0 {
        push_profile(&mut out, group, "lret", "对数收益率", "Log return", output, output.len());
        return out;
    }
    let mean_v = mathx::mean(&vals);
    let std_v = mathx::std_dev(&vals, 1);
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限对数收益率样本数", "Finite log-return samples");
    push_num(&mut out, group, "mean_log", "平均对数收益", "Mean log return", mean_v, "对数收益率的均值", "Mean log return");
    push_rate(&mut out, group, "pos_prob", "正收益概率", "P(log return > 0)", vals.iter().filter(|v| **v > 0.0).count() as f64 / n as f64, "对数收益率大于 0 的样本占比", "Share of samples with log return > 0");
    push_num(&mut out, group, "std_log", "对数收益波动率", "Log-return volatility", std_v, "对数收益率标准差（ddof=1）", "Std dev of log returns (ddof=1)");
    push_num(&mut out, group, "p5", "对数收益 P5", "Log return P5", q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_num(&mut out, group, "p95", "对数收益 P95", "Log return P95", q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    push_num(&mut out, group, "best", "最大对数收益", "Best log return", sorted[n - 1], "样本最大值", "Maximum in sample");
    push_num(&mut out, group, "worst", "最大对数亏损", "Worst log return", sorted[0], "样本最小值", "Minimum in sample");
    out
}

fn ratio_metrics(noun_zh: &str, noun_en: &str, output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "风险调整";
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = vals.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限比率样本数", "Finite ratio samples");
    if n == 0 {
        return out;
    }
    let sorted = finite_sorted(&vals);
    let mean_v = mathx::mean(&vals);
    let std_v = mathx::std_dev(&vals, 1);
    push_num(&mut out, group, "mean", &format!("{}均值", noun_zh), &format!("Mean {}", noun_en), mean_v, "比率的算术平均", "Arithmetic mean of the ratio");
    push_num(&mut out, group, "median", &format!("{}中位数", noun_zh), &format!("Median {}", noun_en), q(&sorted, 50.0), "比率的中位数（抗极端值）", "Median ratio (robust to outliers)");
    push_num(&mut out, group, "std", &format!("{}标准差", noun_zh), &format!("Std dev of {}", noun_en), std_v, "比率的标准差（ddof=1）", "Standard deviation of the ratio (ddof=1)");
    push_rate(&mut out, group, "pos_prob", &format!("{}为正概率", noun_zh), &format!("P({} > 0)", noun_en), vals.iter().filter(|v| **v > 0.0).count() as f64 / n as f64, "比率大于 0 的样本占比", "Share of samples with ratio > 0");
    push_num(&mut out, group, "p5", &format!("{} P5", noun_zh), &format!("{} P5", noun_en), q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_num(&mut out, group, "p95", &format!("{} P95", noun_zh), &format!("{} P95", noun_en), q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    out
}

fn drawdown_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "回撤风险";
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = vals.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限回撤样本数", "Finite drawdown samples");
    if n == 0 {
        return out;
    }
    let sorted = finite_sorted(&vals);
    let mean_v = mathx::mean(&vals);
    push_rate(&mut out, group, "mean_dd", "平均回撤幅度", "Mean drawdown", mean_v, "回撤幅度的平均值", "Mean drawdown magnitude");
    push_rate(&mut out, group, "median_dd", "回撤中位数", "Median drawdown", q(&sorted, 50.0), "回撤幅度的中位数", "Median drawdown");
    push_rate(&mut out, group, "worst_dd", "最大回撤", "Worst drawdown", sorted[n - 1], "样本中的最大回撤幅度", "Largest drawdown in the sample");
    push_rate(&mut out, group, "dd_std", "回撤标准差", "Drawdown std dev", mathx::std_dev(&vals, 1), "回撤幅度的标准差", "Std dev of drawdowns");
    push_rate(&mut out, group, "no_dd_prob", "无回撤概率", "P(no drawdown)", vals.iter().filter(|v| **v <= 0.0).count() as f64 / n as f64, "回撤幅度 ≤ 0 的样本占比", "Share of samples with drawdown ≤ 0");
    push_rate(&mut out, group, "dd_gt10", "回撤 > 10% 概率", "P(drawdown > 10%)", vals.iter().filter(|v| **v > 0.10).count() as f64 / n as f64, "回撤幅度超过 10% 的样本占比", "Share of samples with drawdown > 10%");
    push_rate(&mut out, group, "dd_gt20", "回撤 > 20% 概率", "P(drawdown > 20%)", vals.iter().filter(|v| **v > 0.20).count() as f64 / n as f64, "回撤幅度超过 20% 的样本占比", "Share of samples with drawdown > 20%");
    out
}

fn sgr_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "增长特征";
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = vals.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限增长率样本数", "Finite growth-rate samples");
    if n == 0 {
        return out;
    }
    let sorted = finite_sorted(&vals);
    push_rate(&mut out, group, "mean_sgr", "平均可持续增长率", "Mean SGR", mathx::mean(&vals), "可持续增长率的均值", "Mean sustainable growth rate");
    push_rate(&mut out, group, "median_sgr", "增长率中位数", "Median SGR", q(&sorted, 50.0), "可持续增长率的中位数", "Median sustainable growth rate");
    push_rate(&mut out, group, "std_sgr", "增长率标准差", "SGR std dev", mathx::std_dev(&vals, 1), "增长率的波动", "Std dev of growth rates");
    push_rate(&mut out, group, "pos_prob", "正增长概率", "P(SGR > 0)", vals.iter().filter(|v| **v > 0.0).count() as f64 / n as f64, "增长率大于 0 的样本占比", "Share of samples with SGR > 0");
    push_rate(&mut out, group, "p5", "增长率 P5", "SGR P5", q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_rate(&mut out, group, "p95", "增长率 P95", "SGR P95", q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    out
}

// ---------------------------------------------------------------------------
// Decision quantities & IRR
// ---------------------------------------------------------------------------

fn decision_metrics(noun_zh: &str, noun_en: &str, prefix: &str, output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "决策与可行性";
    let n_total = output.len();
    let non_finite = output.iter().filter(|v| !v.is_finite()).count();
    let fin: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = fin.len();
    push_count(&mut out, group, &format!("{}_valid_n", prefix), "有效样本数", "Valid samples", n, &format!("有限输出 {} / 总样本 {}", n, n_total), &format!("finite outputs {} of {}", n, n_total));
    push_rate(&mut out, group, &format!("{}_infeasible", prefix), "不可行样本占比", "Infeasible share", if n_total > 0 { non_finite as f64 / n_total as f64 } else { f64::NAN }, "无解/不适用（如边际贡献 ≤ 0、持有成本 ≤ 0）的样本占比", "Share of samples with no feasible answer (e.g. margin ≤ 0)");
    if n == 0 {
        return out;
    }
    let sorted = finite_sorted(&fin);
    push_num(&mut out, group, &format!("{}_mean", prefix), &format!("平均{}", noun_zh), &format!("Mean {}", noun_en), mathx::mean(&fin), "仅对可行样本计算的均值", "Mean over feasible samples only");
    push_num(&mut out, group, &format!("{}_median", prefix), &format!("{}中位数", noun_zh), &format!("Median {}", noun_en), q(&sorted, 50.0), "可行样本的中位数", "Median over feasible samples");
    push_num(&mut out, group, &format!("{}_std", prefix), &format!("{}标准差", noun_zh), &format!("{} std dev", noun_en), mathx::std_dev(&fin, 1), "可行样本的标准差", "Std dev over feasible samples");
    push_num(&mut out, group, &format!("{}_p5", prefix), &format!("{} P5", noun_zh), &format!("{} P5", noun_en), q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_num(&mut out, group, &format!("{}_p95", prefix), &format!("{} P95", noun_zh), &format!("{} P95", noun_en), q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    push_num(&mut out, group, &format!("{}_max", prefix), &format!("{}最大值", noun_zh), &format!("{} max", noun_en), sorted[n - 1], "可行样本的最大值", "Maximum over feasible samples");
    out
}

fn irr_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let mut out = Vec::new();
    let group = "决策与可行性";
    let n_total = output.len();
    let fin: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = fin.len();
    push_count(&mut out, group, "irr_valid_n", "有效解样本数", "Valid solutions", n, &format!("收敛解 {} / 总样本 {}", n, n_total), &format!("converged {} of {}", n, n_total));
    push_rate(&mut out, group, "irr_solve_rate", "求解成功率", "Solve rate", if n_total > 0 { n as f64 / n_total as f64 } else { f64::NAN }, "Newton 迭代收敛并满足 NPV≈0 的样本占比", "Share of samples where Newton iteration converged to NPV ≈ 0");
    if n == 0 {
        return out;
    }
    let sorted = finite_sorted(&fin);
    push_rate(&mut out, group, "irr_mean", "平均 IRR", "Mean IRR", mathx::mean(&fin), "收敛解的算术平均", "Mean of converged IRRs");
    push_rate(&mut out, group, "irr_median", "IRR 中位数", "Median IRR", q(&sorted, 50.0), "收敛解的中位数", "Median of converged IRRs");
    push_rate(&mut out, group, "irr_std", "IRR 标准差", "IRR std dev", mathx::std_dev(&fin, 1), "IRR 的波动", "Std dev of IRRs");
    push_rate(&mut out, group, "irr_pos_prob", "IRR > 0 概率", "P(IRR > 0)", fin.iter().filter(|v| **v > 0.0).count() as f64 / n as f64, "内部收益率大于 0 的样本占比", "Share of samples with IRR > 0");
    push_rate(&mut out, group, "irr_p5", "IRR P5", "IRR P5", q(&sorted, 5.0), "下尾 5% 分位数", "Lower-tail 5% quantile");
    push_rate(&mut out, group, "irr_p95", "IRR P95", "IRR P95", q(&sorted, 95.0), "上尾 95% 分位数", "Upper-tail 95% quantile");
    out
}

// ---------------------------------------------------------------------------
// Spectral & wavelet descriptors
// ---------------------------------------------------------------------------

fn spectral_metrics(name: &str, output: &[f64]) -> Vec<AlgoMetric> {
    let group = "频谱特征";
    let mut out = Vec::new();
    let n = output.len();
    if n == 0 {
        return out;
    }
    let vals: Vec<f64> = output.iter().map(|v| if v.is_finite() { v.abs() } else { 0.0 }).collect();
    let is_phase = name.contains("相位");
    if is_phase {
        push_profile(&mut out, group, "spec", "相位值", "Phase", output, n);
        return out;
    }
    let sum: f64 = vals.iter().sum::<f64>().max(1e-300);
    let peak_k = (1..n).max_by(|a, b| vals[*a].partial_cmp(&vals[*b]).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0);
    let centroid: f64 = (0..n).map(|k| k as f64 * vals[k]).sum::<f64>() / sum;
    let entropy = {
        let h: f64 = vals.iter().filter(|v| **v > 0.0).map(|v| { let p = v / sum; -p * p.ln() }).sum();
        if n > 1 { h / (n as f64).ln() } else { 0.0 }
    };
    let dc = output[0];
    let peak = vals.iter().cloned().fold(0.0f64, f64::max);
    let active = vals.iter().filter(|v| **v > peak * 0.05).count() as f64 / n.max(1) as f64;
    push_num(&mut out, group, "spec_dominant", "主频索引", "Dominant bin", peak_k as f64, "能量最大（除直流外）的频点序号", "Frequency bin with the largest magnitude (excluding DC)");
    push_num(&mut out, group, "spec_centroid", "谱质心", "Spectral centroid", centroid, "幅度加权平均频率位置，反映频谱重心", "Magnitude-weighted mean frequency");
    push_rate(&mut out, group, "spec_entropy", "归一化谱熵", "Normalized spectral entropy", entropy, "频谱能量分布的香农熵（0 集中，1 均匀）", "Shannon entropy of spectral energy (0 = concentrated, 1 = flat)");
    push_num(&mut out, group, "spec_dc", "直流分量", "DC component", dc, "零频分量（序列均值）", "Zero-frequency component (sequence mean)");
    push_num(&mut out, group, "spec_peak", "峰值幅度", "Peak magnitude", peak, "最大频谱幅度", "Largest spectral magnitude");
    push_rate(&mut out, group, "spec_active", "有效频点占比", "Active bins share", active, "幅度大于峰值 5% 的频点比例", "Share of bins above 5% of the peak");
    out
}

fn wavelet_metrics(output: &[f64]) -> Vec<AlgoMetric> {
    let group = "小波特征";
    let mut out = Vec::new();
    let vals: Vec<f64> = output.iter().copied().filter(|v| v.is_finite()).collect();
    let n = vals.len();
    push_count(&mut out, group, "n", "有效样本数", "Valid samples", n, "有限系数个数", "Finite coefficients");
    if n == 0 {
        return out;
    }
    let energy = vals.iter().map(|v| v * v).sum::<f64>() / n as f64;
    let rms = energy.sqrt();
    let peak = vals.iter().map(|v| v.abs()).fold(0.0f64, f64::max);
    let crest = if rms > 1e-12 { peak / rms } else { f64::NAN };
    push_num(&mut out, group, "wav_energy", "平均系数能量", "Mean coefficient energy", energy, "系数平方的均值", "Mean of squared coefficients");
    push_num(&mut out, group, "wav_rms", "系数均方根", "Coefficient RMS", rms, "系数的均方根（能量平方根）", "Root mean square of coefficients");
    push_num(&mut out, group, "wav_peak", "最大系数幅值", "Peak coefficient", peak, "绝对值最大的小波系数", "Largest absolute coefficient");
    push_num(&mut out, group, "wav_crest", "波峰因数", "Crest factor", crest, "峰值 / 均方根，刻画稀疏性", "Peak / RMS — sparsity of coefficients");
    push_num(&mut out, group, "wav_std", "系数标准差", "Coefficient std", mathx::std_dev(&vals, 1), "小波系数的标准差", "Standard deviation of coefficients");
    out
}

// ---------------------------------------------------------------------------
// Public entry
// ---------------------------------------------------------------------------

/// Compute algorithm-specific statistical indicators for the finished run.
/// `inputs` are the sampled input columns (name, values) and `output` is the algorithm output array.
pub fn compute(
    algo_name: &str,
    params: &Value,
    custom: Option<&CustomAlgo>,
    inputs: &[(String, Vec<f64>)],
    output: &[f64],
) -> Vec<AlgoMetric> {
    if let Some(c) = custom {
        let mut out = Vec::new();
        push_profile(&mut out, "自定义输出", "out", "输出", "Output", output, output.len());
        let _ = c;
        return out;
    }
    if CLASSIFIERS.contains(&algo_name) {
        return cls_metrics(inputs, params, output);
    }
    if REGRESSION.contains(&algo_name) {
        return reg_metrics(algo_name, inputs, params, output);
    }
    if SPECTRAL.contains(&algo_name) {
        return spectral_metrics(algo_name, output);
    }
    if WAVELET.contains(&algo_name) {
        return wavelet_metrics(output);
    }
    if BS_PRICES.contains(&algo_name) {
        return bs_metrics(algo_name, inputs, params, algo_name.contains("看涨"));
    }
    if OPTION_PAYOFFS.contains(&algo_name) {
        return payoff_metrics(algo_name, inputs, params, output);
    }
    if RATIOS.contains(&algo_name) {
        let (zh, en) = match algo_name {
            "夏普比率" => ("夏普比率", "Sharpe"),
            "索提诺比率" => ("索提诺比率", "Sortino"),
            _ => ("卡玛比率", "Calmar"),
        };
        return ratio_metrics(zh, en, output);
    }
    match algo_name {
        "简单收益率" => return simple_return_metrics(output),
        "对数收益率" => return log_return_metrics(output),
        "回撤幅度" => return drawdown_metrics(output),
        "可持续增长率（SGR）" => return sgr_metrics(output),
        "内部收益率（IRR）" => return irr_metrics(output),
        "经济订货批量（EOQ）" => return decision_metrics("订货批量", "Order quantity", "eoq", output),
        "报童模型最优订货量" => return decision_metrics("最优订货量", "Optimal order quantity", "nv", output),
        "目标利润销量" => return decision_metrics("目标销量", "Target quantity", "tp", output),
        "盈亏平衡销量" => return decision_metrics("盈亏平衡销量", "Breakeven quantity", "be", output),
        _ => {}
    }
    // Generic deterministic models (common / profit / NPV / loan / tax …): output distribution profile.
    let mut out = Vec::new();
    push_profile(&mut out, "分布画像", "out", "输出", "Output", output, output.len());
    out
}

/// Keep only the selected algorithm metrics (`None` = keep all).
pub fn filter_selected(metrics: Vec<AlgoMetric>, selected: Option<&[String]>) -> Vec<AlgoMetric> {
    match selected {
        None => metrics,
        Some(keys) => metrics.into_iter().filter(|m| keys.iter().any(|k| k == &m.key)).collect(),
    }
}

// ---------------------------------------------------------------------------
// Selectable metric catalog (metadata only, used by the 统计指标 panel)
// ---------------------------------------------------------------------------

fn meta(key: &str, zh: &str, en: &str, group: &str) -> AlgoMetricMeta {
    AlgoMetricMeta {
        key: key.to_string(),
        label: zh.to_string(),
        label_en: en.to_string(),
        group: group.to_string(),
    }
}

fn profile_meta(group: &str, prefix: &str, noun_zh: &str, noun_en: &str) -> Vec<AlgoMetricMeta> {
    let k = |s: &str| format!("{}_{}", prefix, s);
    vec![
        meta(&k("valid_n"), "有效样本数", "Valid samples", group),
        meta(&k("mean"), &format!("{}均值", noun_zh), &format!("{} mean", noun_en), group),
        meta(&k("median"), &format!("{}中位数", noun_zh), &format!("{} median", noun_en), group),
        meta(&k("std"), &format!("{}标准差", noun_zh), &format!("{} std dev", noun_en), group),
        meta(&k("cv"), &format!("{}变异系数", noun_zh), &format!("{} CV", noun_en), group),
        meta(&k("p5"), &format!("{} P5", noun_zh), &format!("{} P5", noun_en), group),
        meta(&k("p95"), &format!("{} P95", noun_zh), &format!("{} P95", noun_en), group),
        meta(&k("min"), &format!("{}最小值", noun_zh), &format!("{} min", noun_en), group),
        meta(&k("max"), &format!("{}最大值", noun_zh), &format!("{} max", noun_en), group),
        meta(&k("pos_rate"), &format!("{}为正概率", noun_zh), &format!("{} > 0 prob", noun_en), group),
        meta(&k("neg_rate"), &format!("{}为负概率", noun_zh), &format!("{} < 0 prob", noun_en), group),
    ]
}

fn decision_meta(noun_zh: &str, noun_en: &str, prefix: &str) -> Vec<AlgoMetricMeta> {
    let g = "决策与可行性";
    let k = |s: &str| format!("{}_{}", prefix, s);
    vec![
        meta(&k("valid_n"), "有效样本数", "Valid samples", g),
        meta(&k("infeasible"), "不可行样本占比", "Infeasible share", g),
        meta(&k("mean"), &format!("平均{}", noun_zh), &format!("Mean {}", noun_en), g),
        meta(&k("median"), &format!("{}中位数", noun_zh), &format!("Median {}", noun_en), g),
        meta(&k("std"), &format!("{}标准差", noun_zh), &format!("{} std dev", noun_en), g),
        meta(&k("p5"), &format!("{} P5", noun_zh), &format!("{} P5", noun_en), g),
        meta(&k("p95"), &format!("{} P95", noun_zh), &format!("{} P95", noun_en), g),
        meta(&k("max"), &format!("{}最大值", noun_zh), &format!("{} max", noun_en), g),
    ]
}

/// Selectable algorithm-metric descriptors for `algo_name`, matching the keys emitted by [`compute`].
pub fn catalog(algo_name: &str, is_custom: bool) -> Vec<AlgoMetricMeta> {
    if is_custom {
        return profile_meta("自定义输出", "out", "输出", "Output");
    }
    if REGRESSION.contains(&algo_name) {
        let g = "拟合与误差";
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("r2", "R²", "R²", g),
            meta("adj_r2", "调整 R²", "Adjusted R²", g),
            meta("rmse", "RMSE", "RMSE", g),
            meta("mae", "MAE", "MAE", g),
            meta("mape", "MAPE", "MAPE", g),
            meta("bias", "平均偏差", "Mean bias", g),
            meta("pearson", "相关系数 r", "Correlation r", g),
        ];
    }
    if CLASSIFIERS.contains(&algo_name) {
        let g = "分类评估";
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("accuracy", "准确率", "Accuracy", g),
            meta("precision", "精确率", "Precision", g),
            meta("recall", "召回率", "Recall", g),
            meta("specificity", "特异度", "Specificity", g),
            meta("f1", "F1", "F1", g),
            meta("auc", "AUC", "AUC", g),
            meta("brier", "Brier 分数", "Brier score", g),
            meta("logloss", "对数损失", "Log loss", g),
            meta("confusion", "混淆矩阵 TP / FP / TN / FN", "Confusion matrix TP / FP / TN / FN", g),
        ];
    }
    if SPECTRAL.contains(&algo_name) {
        let g = "频谱特征";
        if algo_name.contains("相位") {
            return profile_meta(g, "spec", "相位值", "Phase");
        }
        return vec![
            meta("spec_dominant", "主频索引", "Dominant bin", g),
            meta("spec_centroid", "谱质心", "Spectral centroid", g),
            meta("spec_entropy", "归一化谱熵", "Normalized spectral entropy", g),
            meta("spec_dc", "直流分量", "DC component", g),
            meta("spec_peak", "峰值幅度", "Peak magnitude", g),
            meta("spec_active", "有效频点占比", "Active bins share", g),
        ];
    }
    if WAVELET.contains(&algo_name) {
        let g = "小波特征";
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("wav_energy", "平均系数能量", "Mean coefficient energy", g),
            meta("wav_rms", "系数均方根", "Coefficient RMS", g),
            meta("wav_peak", "最大系数幅值", "Peak coefficient", g),
            meta("wav_crest", "波峰因数", "Crest factor", g),
            meta("wav_std", "系数标准差", "Coefficient std", g),
        ];
    }
    if BS_PRICES.contains(&algo_name) {
        let g = "期权特征";
        let call = algo_name.contains("看涨");
        let label = if call { "看涨" } else { "看跌" };
        let en = if call { "Call" } else { "Put" };
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("bs_price", "平均理论价", &format!("Mean {} price", en), g),
            meta("bs_intrinsic", "平均内在价值", "Mean intrinsic value", g),
            meta("bs_time", "平均时间价值", "Mean time value", g),
            meta("bs_itm", &format!("{}价内概率", label), "P(in the money)", g),
            meta("bs_delta", "平均 Delta", "Mean Delta", g),
            meta("bs_gamma", "平均 Gamma", "Mean Gamma", g),
            meta("bs_vega", "平均 Vega (每 1%)", "Mean Vega (per 1%)", g),
        ];
    }
    if OPTION_PAYOFFS.contains(&algo_name) {
        let g = "收益特征";
        let call = algo_name.contains("看涨");
        let is_pl = algo_name.contains("净损益");
        let itm_zh = format!("{}价内概率", if call { "看涨" } else { "看跌" });
        let mean_zh = if is_pl { "净损益均值" } else { "收益均值" };
        let mean_en = if is_pl { "Mean P&L" } else { "Mean payoff" };
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("itm_prob", &itm_zh, "P(in the money)", g),
            meta("payoff_mean", mean_zh, mean_en, g),
            meta("payoff_max", "最大收益", "Best payoff", g),
            meta("payoff_min", "最大损失", "Worst payoff", g),
            meta("win_rate", "盈利概率", "Win rate", g),
            meta("breakeven", "盈亏平衡标的价", "Breakeven spot", g),
            meta("payoff_std", "收益标准差", "Payoff std dev", g),
        ];
    }
    if RATIOS.contains(&algo_name) {
        let g = "风险调整";
        let (zh, en) = match algo_name {
            "夏普比率" => ("夏普比率", "Sharpe"),
            "索提诺比率" => ("索提诺比率", "Sortino"),
            _ => ("卡玛比率", "Calmar"),
        };
        return vec![
            meta("n", "有效样本数", "Valid samples", g),
            meta("mean", &format!("{}均值", zh), &format!("Mean {}", en), g),
            meta("median", &format!("{}中位数", zh), &format!("Median {}", en), g),
            meta("std", &format!("{}标准差", zh), &format!("Std dev of {}", en), g),
            meta("pos_prob", &format!("{}为正概率", zh), &format!("P({} > 0)", en), g),
            meta("p5", &format!("{} P5", zh), &format!("{} P5", en), g),
            meta("p95", &format!("{} P95", zh), &format!("{} P95", en), g),
        ];
    }
    match algo_name {
        "简单收益率" => {
            let g = "收益特征";
            vec![
                meta("n", "有效样本数", "Valid samples", g),
                meta("mean_ret", "平均收益率", "Mean return", g),
                meta("std_ret", "收益率标准差", "Return std dev", g),
                meta("downside_dev", "下行偏差", "Downside deviation", g),
                meta("pos_prob", "正收益概率", "P(return > 0)", g),
                meta("p5", "收益率 P5", "Return P5", g),
                meta("p95", "收益率 P95", "Return P95", g),
                meta("best", "最大收益率", "Best return", g),
                meta("worst", "最大亏损", "Worst return", g),
                meta("ret_ir", "收益波动比", "Return / volatility", g),
            ]
        }
        "对数收益率" => {
            let g = "收益特征";
            vec![
                meta("n", "有效样本数", "Valid samples", g),
                meta("mean_log", "平均对数收益", "Mean log return", g),
                meta("pos_prob", "正收益概率", "P(log return > 0)", g),
                meta("std_log", "对数收益波动率", "Log-return volatility", g),
                meta("p5", "对数收益 P5", "Log return P5", g),
                meta("p95", "对数收益 P95", "Log return P95", g),
                meta("best", "最大对数收益", "Best log return", g),
                meta("worst", "最大对数亏损", "Worst log return", g),
            ]
        }
        "回撤幅度" => {
            let g = "回撤风险";
            vec![
                meta("n", "有效样本数", "Valid samples", g),
                meta("mean_dd", "平均回撤幅度", "Mean drawdown", g),
                meta("median_dd", "回撤中位数", "Median drawdown", g),
                meta("worst_dd", "最大回撤", "Worst drawdown", g),
                meta("dd_std", "回撤标准差", "Drawdown std dev", g),
                meta("no_dd_prob", "无回撤概率", "P(no drawdown)", g),
                meta("dd_gt10", "回撤 > 10% 概率", "P(drawdown > 10%)", g),
                meta("dd_gt20", "回撤 > 20% 概率", "P(drawdown > 20%)", g),
            ]
        }
        "可持续增长率（SGR）" => {
            let g = "增长特征";
            vec![
                meta("n", "有效样本数", "Valid samples", g),
                meta("mean_sgr", "平均可持续增长率", "Mean SGR", g),
                meta("median_sgr", "增长率中位数", "Median SGR", g),
                meta("std_sgr", "增长率标准差", "SGR std dev", g),
                meta("pos_prob", "正增长概率", "P(SGR > 0)", g),
                meta("p5", "增长率 P5", "SGR P5", g),
                meta("p95", "增长率 P95", "SGR P95", g),
            ]
        }
        "内部收益率（IRR）" => {
            let g = "决策与可行性";
            vec![
                meta("irr_valid_n", "有效解样本数", "Valid solutions", g),
                meta("irr_solve_rate", "求解成功率", "Solve rate", g),
                meta("irr_mean", "平均 IRR", "Mean IRR", g),
                meta("irr_median", "IRR 中位数", "Median IRR", g),
                meta("irr_std", "IRR 标准差", "IRR std dev", g),
                meta("irr_pos_prob", "IRR > 0 概率", "P(IRR > 0)", g),
                meta("irr_p5", "IRR P5", "IRR P5", g),
                meta("irr_p95", "IRR P95", "IRR P95", g),
            ]
        }
        "经济订货批量（EOQ）" => decision_meta("订货批量", "Order quantity", "eoq"),
        "报童模型最优订货量" => decision_meta("最优订货量", "Optimal order quantity", "nv"),
        "目标利润销量" => decision_meta("目标销量", "Target quantity", "tp"),
        "盈亏平衡销量" => decision_meta("盈亏平衡销量", "Breakeven quantity", "be"),
        _ => profile_meta("分布画像", "out", "输出", "Output"),
    }
}

/// Convert algorithm metrics into result-table rows (`group = "算法指标"`, `metric_key = "algo:<key>"`).
pub fn to_rows(metrics: &[AlgoMetric], variable: &str) -> Vec<crate::model::ResultRowView> {
    metrics
        .iter()
        .map(|m| crate::model::ResultRowView {
            variable: variable.to_string(),
            metric_key: format!("algo:{}", m.key),
            label: m.label.clone(),
            label_en: m.label_en.clone(),
            value: m.value,
            display: m.display.clone(),
            num: m.value,
            group: "算法指标".into(),
        })
        .collect()
}

/// Human-readable algorithm metrics group used by tests / docs.
pub fn family_of(algo_name: &str, custom: bool) -> &'static str {
    if custom {
        "custom"
    } else if CLASSIFIERS.contains(&algo_name) {
        "classification"
    } else if REGRESSION.contains(&algo_name) {
        "regression"
    } else if BS_PRICES.contains(&algo_name) {
        "black_scholes"
    } else if OPTION_PAYOFFS.contains(&algo_name) {
        "option_payoff"
    } else if RATIOS.contains(&algo_name) {
        "ratio"
    } else if SPECTRAL.contains(&algo_name) {
        "spectral"
    } else if WAVELET.contains(&algo_name) {
        "wavelet"
    } else {
        match algo_name {
            "简单收益率" => "simple_return",
            "对数收益率" => "log_return",
            "回撤幅度" => "drawdown",
            "可持续增长率（SGR）" => "sgr",
            "内部收益率（IRR）" => "irr",
            "经济订货批量（EOQ）" | "报童模型最优订货量" | "目标利润销量" | "盈亏平衡销量" => "decision",
            _ => "profile",
        }
    }
}

/// Make sure every built-in algorithm is covered by a metric family (used by tests / selftest).
pub fn coverage_ok() -> bool {
    crate::algo_meta::algo_names().iter().all(|n| {
        let fam = family_of(n, false);
        match fam {
            "regression" | "classification" | "black_scholes" | "option_payoff" | "ratio" | "spectral" | "wavelet" | "simple_return" | "log_return" | "drawdown" | "sgr" | "irr" | "decision" | "profile" => true,
            _ => false,
        }
    })
}

/// Exposed for the selftest: run a tiny metric computation without panicking.
pub fn selftest() -> AppResult<()> {
    let y: Vec<f64> = (0..40).map(|i| i as f64 * 0.5 + 1.0).collect();
    let x: Vec<f64> = (0..40).map(|i| (i * 7 % 13) as f64 * 0.2 + 0.5).collect();
    let lbl: Vec<f64> = (0..40).map(|i| if i % 2 == 0 { 1.0 } else { 0.0 }).collect();
    let inputs = vec![("x".to_string(), x), ("y".to_string(), y.clone()), ("cls".to_string(), lbl)];
    let reg = compute("线性回归（OLS）", &serde_json::json!({}), None, &inputs, &y);
    if reg.iter().all(|m| m.key != "r2") {
        return Err(crate::error::AppError::internal("算法指标缺少 R²"));
    }
    let cls = compute("逻辑回归（概率）", &serde_json::json!({}), None, &inputs, &y.iter().map(|v| (v / 20.0).clamp(0.0, 1.0)).collect::<Vec<_>>());
    if cls.iter().all(|m| m.key != "auc") {
        return Err(crate::error::AppError::internal("算法指标缺少 AUC"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn approx(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol, "{} vs {}", a, b);
    }

    fn find<'a>(ms: &'a [AlgoMetric], key: &str) -> &'a AlgoMetric {
        ms.iter().find(|m| m.key == key).unwrap_or_else(|| panic!("missing metric {}", key))
    }

    #[test]
    fn every_builtin_has_a_family() {
        assert!(coverage_ok());
        assert_eq!(family_of("线性判别分析（LDA）", false), "classification");
        assert_eq!(family_of("K近邻回归（KNN）", false), "regression");
        assert_eq!(family_of("布莱克-斯科尔斯看涨期权", false), "black_scholes");
        assert_eq!(family_of("加权求和", false), "profile");
        assert_eq!(family_of("快速傅里叶变换（FFT 幅度谱）", false), "spectral");
        assert_eq!(family_of("Haar 离散小波变换", false), "wavelet");
        assert_eq!(family_of("贝叶斯岭回归", false), "regression");
        assert_eq!(family_of("梯度提升分类（概率）", false), "classification");
        assert_eq!(family_of("示例", true), "custom");
    }

    #[test]
    fn regression_metrics_are_exact() {
        // y = 2 + 3x exactly → R² = 1, RMSE = 0, r = 1
        let x: Vec<f64> = (0..50).map(|i| i as f64 * 0.2).collect();
        let y: Vec<f64> = x.iter().map(|v| 2.0 + 3.0 * v).collect();
        let inputs = vec![("x".to_string(), x), ("y".to_string(), y.clone())];
        let ms = compute("线性回归（OLS）", &json!({}), None, &inputs, &y);
        approx(find(&ms, "r2").value.unwrap(), 1.0, 1e-9);
        approx(find(&ms, "rmse").value.unwrap(), 0.0, 1e-9);
        approx(find(&ms, "mae").value.unwrap(), 0.0, 1e-9);
        approx(find(&ms, "pearson").value.unwrap(), 1.0, 1e-9);
        assert_eq!(find(&ms, "n").value.unwrap(), 50.0);
        // imperfect predictions: predicting the mean → R² = 0
        let ms2 = compute("线性回归（OLS）", &json!({}), None, &inputs, &vec![mathx::mean(&inputs[1].1); 50]);
        approx(find(&ms2, "r2").value.unwrap(), 0.0, 1e-9);
    }

    #[test]
    fn classification_metrics_match_confusion_matrix() {
        // y: 1,1,1,0,0,0   p: .9,.8,.2,.3,.1,.4 → threshold .5: TP=2, FN=1, TN=3, FP=0
        let y = vec![1.0, 1.0, 1.0, 0.0, 0.0, 0.0];
        let p = vec![0.9, 0.8, 0.2, 0.3, 0.1, 0.6];
        // p=.6 for last (y=0) → FP=1; TP=2, FN=1, TN=2
        let inputs = vec![("x".to_string(), vec![0.0; 6]), ("y".to_string(), y)];
        let ms = compute("逻辑回归（概率）", &json!({}), None, &inputs, &p);
        approx(find(&ms, "accuracy").value.unwrap(), 4.0 / 6.0, 1e-12);
        approx(find(&ms, "precision").value.unwrap(), 2.0 / 3.0, 1e-12);
        approx(find(&ms, "recall").value.unwrap(), 2.0 / 3.0, 1e-12);
        approx(find(&ms, "specificity").value.unwrap(), 2.0 / 3.0, 1e-12);
        approx(find(&ms, "f1").value.unwrap(), 2.0 / 3.0, 1e-12);
        assert_eq!(find(&ms, "confusion").display, "2 / 1 / 2 / 1");
        // AUC: pairs pos>neg: positives .9,.8,.2; negatives .3,.1,.6 → win counts: .9 beats 3, .8 beats 3, .2 beats 1 (.1) → 7/9
        approx(find(&ms, "auc").value.unwrap(), 7.0 / 9.0, 1e-12);
    }

    #[test]
    fn auc_handles_ties() {
        let y = vec![1.0, 1.0, 0.0, 0.0];
        let p = vec![0.5, 0.5, 0.5, 0.5];
        approx(auc_score(&y, &p), 0.5, 1e-12);
    }

    #[test]
    fn black_scholes_metrics_include_greeks_and_moneyness() {
        let spot = vec![100.0, 120.0, 80.0, 110.0];
        let vol = vec![0.2, 0.2, 0.2, 0.2];
        let inputs = vec![("s".to_string(), spot), ("v".to_string(), vol)];
        let params = json!({"strike": 100.0, "rate": 0.05, "maturity": 1.0});
        let out = crate::algo::run("布莱克-斯科尔斯看涨期权", &params, &crate::algo::Samples { names: vec!["s".into(), "v".into()], cols: vec![inputs[0].1.clone(), inputs[1].1.clone()] }, 0).unwrap();
        let ms = compute("布莱克-斯科尔斯看涨期权", &params, None, &inputs, &out.values);
        approx(find(&ms, "bs_itm").value.unwrap(), 0.5, 1e-12);
        let delta = find(&ms, "bs_delta").value.unwrap();
        assert!(delta > 0.3 && delta < 0.95, "delta={}", delta);
        assert!(find(&ms, "bs_gamma").value.unwrap() > 0.0);
        assert!(find(&ms, "bs_vega").value.unwrap() > 0.0);
        assert!(find(&ms, "bs_price").value.unwrap() > 0.0);
    }

    #[test]
    fn option_payoff_and_decision_metrics() {
        let spot = vec![90.0, 110.0, 130.0];
        let inputs = vec![("s".to_string(), spot)];
        let s = crate::algo::Samples { names: vec!["s".into()], cols: vec![vec![90.0, 110.0, 130.0]] };
        let params = json!({"strike": 100.0, "premium": 5.0});
        let out = crate::algo::run("看涨期权净损益", &params, &s, 0).unwrap();
        let ms = compute("看涨期权净损益", &params, None, &inputs, &out.values);
        approx(find(&ms, "itm_prob").value.unwrap(), 2.0 / 3.0, 1e-12);
        approx(find(&ms, "win_rate").value.unwrap(), 2.0 / 3.0, 1e-12);
        approx(find(&ms, "breakeven").value.unwrap(), 105.0, 1e-12);
        approx(find(&ms, "payoff_min").value.unwrap(), -5.0, 1e-12);
        approx(find(&ms, "payoff_max").value.unwrap(), 25.0, 1e-12);

        let q = vec![100.0, 120.0, f64::NAN, 80.0];
        let ms = decision_metrics("订货批量", "Order quantity", "eoq", &q);
        approx(find(&ms, "eoq_infeasible").value.unwrap(), 0.25, 1e-12);
        approx(find(&ms, "eoq_mean").value.unwrap(), 100.0, 1e-12);
        assert_eq!(find(&ms, "eoq_valid_n").display, "3");
    }

    #[test]
    fn custom_and_generic_have_distribution_profile() {
        let out: Vec<f64> = (0..10).map(|i| i as f64 - 3.0).collect();
        let ms = compute("示例算法", &json!({}), None, &[], &out);
        assert_eq!(find(&ms, "out_valid_n").value.unwrap(), 10.0);
        approx(find(&ms, "out_mean").value.unwrap(), 1.5, 1e-12);
        approx(find(&ms, "out_pos_rate").value.unwrap(), 0.6, 1e-12);
        approx(find(&ms, "out_neg_rate").value.unwrap(), 0.3, 1e-12);
        approx(find(&ms, "out_min").value.unwrap(), -3.0, 1e-12);
        approx(find(&ms, "out_max").value.unwrap(), 6.0, 1e-12);
        // custom algorithms use the same profile under the 自定义输出 group
        let c = CustomAlgo { name: "示例".into(), expr: "x1 * 2".into(), ..Default::default() };
        let ms2 = compute("示例", &json!({}), Some(&c), &[], &out);
        assert_eq!(ms2[0].group, "自定义输出");
    }

    fn keys_of(ms: &[AlgoMetric]) -> Vec<String> {
        ms.iter().map(|m| m.key.clone()).collect()
    }

    fn cat_keys(name: &str, custom: bool) -> Vec<String> {
        catalog(name, custom).iter().map(|m| m.key.clone()).collect()
    }

    #[test]
    fn catalog_matches_computed_keys_across_families() {
        // regression
        let x: Vec<f64> = (0..20).map(|i| i as f64 * 0.3).collect();
        let y: Vec<f64> = x.iter().map(|v| 1.0 + 2.0 * v).collect();
        let inputs = vec![("x".to_string(), x), ("y".to_string(), y.clone())];
        let ms = compute("线性回归（OLS）", &json!({}), None, &inputs, &y);
        assert_eq!(cat_keys("线性回归（OLS）", false), keys_of(&ms));

        // classification
        let yc = vec![1.0, 1.0, 0.0, 0.0, 1.0, 0.0];
        let pc = vec![0.9, 0.3, 0.4, 0.2, 0.7, 0.1];
        let inp = vec![("x".to_string(), vec![0.0; 6]), ("y".to_string(), yc)];
        let ms = compute("逻辑回归（概率）", &json!({}), None, &inp, &pc);
        assert_eq!(cat_keys("逻辑回归（概率）", false), keys_of(&ms));

        // generic + custom profiles
        let out: Vec<f64> = (0..12).map(|i| i as f64 - 4.0).collect();
        let ms = compute("利润模型", &json!({}), None, &[], &out);
        assert_eq!(cat_keys("利润模型", false), keys_of(&ms));
        let custom = CustomAlgo { name: "自建".into(), expr: "x1".into(), ..Default::default() };
        let ms = compute("自建", &json!({}), Some(&custom), &[], &out);
        assert_eq!(cat_keys("自建", true), keys_of(&ms));

        // spectral magnitude & phase
        let sig: Vec<f64> = (0..32).map(|i| (i as f64 * 0.4).sin()).collect();
        let ms = compute("快速傅里叶变换（FFT 幅度谱）", &json!({}), None, &[], &sig);
        assert_eq!(cat_keys("快速傅里叶变换（FFT 幅度谱）", false), keys_of(&ms));
        let ms = compute("快速傅里叶变换（相位谱）", &json!({}), None, &[], &sig);
        assert_eq!(cat_keys("快速傅里叶变换（相位谱）", false), keys_of(&ms));

        // wavelet
        let ms = compute("Haar 离散小波变换", &json!({}), None, &[], &sig);
        assert_eq!(cat_keys("Haar 离散小波变换", false), keys_of(&ms));

        // returns, drawdown, SGR, ratios
        let rets: Vec<f64> = (0..24).map(|i| (i as f64).sin() * 0.05).collect();
        for name in ["简单收益率", "对数收益率", "回撤幅度", "可持续增长率（SGR）", "夏普比率"] {
            let ms = compute(name, &json!({}), None, &[], &rets);
            assert_eq!(cat_keys(name, false), keys_of(&ms), "mismatch for {}", name);
        }

        // IRR & decision quantities
        let irr_out = vec![0.12, 0.08, -0.02, 0.15, 0.05];
        let ms = compute("内部收益率（IRR）", &json!({}), None, &[], &irr_out);
        assert_eq!(cat_keys("内部收益率（IRR）", false), keys_of(&ms));
        let ms = compute("经济订货批量（EOQ）", &json!({}), None, &[], &[10.0, 20.0, 30.0]);
        assert_eq!(cat_keys("经济订货批量（EOQ）", false), keys_of(&ms));

        // Black-Scholes & option payoff
        let spot = vec![100.0, 120.0, 80.0];
        let vol = vec![0.2, 0.2, 0.2];
        let bs_in = vec![("s".to_string(), spot.clone()), ("v".to_string(), vol.clone())];
        let bp = json!({"strike": 100.0, "rate": 0.05, "maturity": 1.0});
        let samples = crate::algo::Samples { names: vec!["s".into(), "v".into()], cols: vec![spot.clone(), vol] };
        let out = crate::algo::run("布莱克-斯科尔斯看涨期权", &bp, &samples, 0).unwrap();
        let ms = compute("布莱克-斯科尔斯看涨期权", &bp, None, &bs_in, &out.values);
        assert_eq!(cat_keys("布莱克-斯科尔斯看涨期权", false), keys_of(&ms));

        let payoff_in = vec![("s".to_string(), spot.clone())];
        let pp = json!({"strike": 100.0, "premium": 5.0});
        let s2 = crate::algo::Samples { names: vec!["s".into()], cols: vec![spot] };
        let out = crate::algo::run("看涨期权净损益", &pp, &s2, 0).unwrap();
        let ms = compute("看涨期权净损益", &pp, None, &payoff_in, &out.values);
        assert_eq!(cat_keys("看涨期权净损益", false), keys_of(&ms));
    }

    #[test]
    fn every_builtin_has_selectable_metric_catalog() {
        for name in crate::algo_meta::algo_names() {
            let cat = catalog(&name, false);
            assert!(!cat.is_empty(), "empty catalog for {}", name);
            let mut keys: Vec<String> = cat.iter().map(|m| m.key.clone()).collect();
            let total = keys.len();
            keys.sort();
            keys.dedup();
            assert_eq!(keys.len(), total, "duplicate keys in catalog for {}", name);
            assert!(cat.iter().all(|m| !m.label.is_empty() && !m.label_en.is_empty() && !m.group.is_empty()));
        }
        assert!(catalog("任意自建", true).iter().any(|m| m.key == "out_mean"));
    }

    #[test]
    fn filter_selected_keeps_only_chosen_keys() {
        let out: Vec<f64> = (0..8).map(|i| i as f64).collect();
        let all = compute("利润模型", &json!({}), None, &[], &out);
        assert_eq!(filter_selected(all.clone(), None).len(), all.len());
        let sel = vec!["out_mean".to_string(), "out_p95".to_string()];
        let got = filter_selected(all.clone(), Some(&sel));
        assert_eq!(got.iter().map(|m| m.key.as_str()).collect::<Vec<_>>(), vec!["out_mean", "out_p95"]);
        assert!(filter_selected(all, Some(&[])).is_empty());
    }
}
