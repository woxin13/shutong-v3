//! 19 built-in statistics metrics + wide-table expansion shared by results / export.

use crate::mathx;
use crate::model::{CustomMetric, MetricMeta, ResultRowView};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use rand::Rng;

/// Metric keys in display order.
pub const METRIC_ORDER: [&str; 19] = [
    "count", "mean", "median", "mode", "std", "var", "sem", "range", "cv", "iqr", "min", "max",
    "skew", "kurt", "percentiles", "ci", "risk_prob", "var_risk", "cvar_risk",
];

/// (key, zh label, en label, group, default_on)
pub const METRIC_LABELS: [(&str, &str, &str, &str, bool); 19] = [
    ("count", "样本数", "Sample Size", "center", true),
    ("mean", "均值", "Mean", "center", true),
    ("median", "中位数", "Median", "center", true),
    ("mode", "众数", "Mode", "center", false),
    ("std", "标准差", "Std Dev", "dispersion", true),
    ("var", "方差", "Variance", "dispersion", true),
    ("sem", "标准误", "Std Error", "dispersion", false),
    ("range", "极差", "Range", "dispersion", false),
    ("cv", "变异系数", "Coef. of Variation", "dispersion", false),
    ("iqr", "四分位距(IQR)", "IQR", "dispersion", false),
    ("min", "最小值", "Min", "range_shape", true),
    ("max", "最大值", "Max", "range_shape", true),
    ("skew", "偏度", "Skewness", "range_shape", false),
    ("kurt", "峰度(超额)", "Kurtosis (Excess)", "range_shape", false),
    ("percentiles", "分位数", "Percentile", "interval_risk", true),
    ("ci", "95% 置信区间", "95% CI", "interval_risk", false),
    ("risk_prob", "风险概率", "Risk Probability", "interval_risk", false),
    ("var_risk", "VaR（风险价值）", "VaR (Value at Risk)", "interval_risk", true),
    ("cvar_risk", "CVaR（期望损失）", "CVaR (Expected Shortfall)", "interval_risk", true),
];

pub fn label_zh(key: &str) -> String {
    if let Some(rest) = key.strip_prefix("custom:") {
        return rest.to_string();
    }
    METRIC_LABELS
        .iter()
        .find(|m| m.0 == key)
        .map(|m| m.1.to_string())
        .unwrap_or_else(|| key.to_string())
}

pub fn label_en(key: &str) -> String {
    if let Some(rest) = key.strip_prefix("custom:") {
        return rest.to_string();
    }
    METRIC_LABELS
        .iter()
        .find(|m| m.0 == key)
        .map(|m| m.2.to_string())
        .unwrap_or_else(|| key.to_string())
}

pub fn group_of(key: &str) -> String {
    if key.starts_with("custom:") {
        return "custom".into();
    }
    METRIC_LABELS
        .iter()
        .find(|m| m.0 == key)
        .map(|m| m.3.to_string())
        .unwrap_or_else(|| "custom".into())
}

pub fn metric_meta() -> Vec<MetricMeta> {
    METRIC_ORDER
        .iter()
        .map(|k| {
            let m = METRIC_LABELS.iter().find(|m| m.0 == *k).unwrap();
            MetricMeta {
                key: m.0.to_string(),
                label: m.1.to_string(),
                label_en: m.2.to_string(),
                label_key: format!("metric.{}", m.0),
                group: m.3.to_string(),
                desc_key: format!("metric.{}.desc", m.0),
                default_on: m.4,
            }
        })
        .collect()
}

/// Format a number with 6 decimals (matches V1.4 `_num6`); NaN → "—".
pub fn fmt6(v: f64) -> String {
    if !v.is_finite() {
        "—".to_string()
    } else {
        format!("{:.6}", v)
    }
}

#[derive(Debug, Clone)]
pub struct StatOpts {
    pub percentiles: Vec<f64>,
    /// Risk confidence level in (0,1), default 0.95.
    pub confidence: f64,
    pub risk_threshold: Option<f64>,
    pub risk_direction: String,
    pub seed: Option<u64>,
    pub custom: Vec<CustomMetric>,
}

impl Default for StatOpts {
    fn default() -> Self {
        Self {
            percentiles: vec![5.0, 25.0, 50.0, 75.0, 95.0],
            confidence: 0.95,
            risk_threshold: None,
            risk_direction: "gt".into(),
            seed: None,
            custom: Vec::new(),
        }
    }
}

fn push_row(
    out: &mut Vec<ResultRowView>,
    variable: &str,
    metric_key: &str,
    zh: String,
    en: String,
    group: String,
    num: Option<f64>,
    display: String,
) {
    out.push(ResultRowView {
        variable: variable.to_string(),
        metric_key: metric_key.to_string(),
        label: zh,
        label_en: en,
        value: num.filter(|v| v.is_finite()),
        display,
        num: num.filter(|v| v.is_finite()),
        group: group.to_string(),
    });
}

pub(crate) fn mode_of(arr: &[f64]) -> f64 {
    let n = arr.len();
    if n == 0 {
        return f64::NAN;
    }
    let hist_peak = |a: &[f64]| -> f64 {
        let (lo, hi) = a.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), v| (l.min(*v), h.max(*v)));
        if !(hi > lo) {
            return lo;
        }
        let bins = 50usize;
        let mut counts = vec![0u32; bins];
        let w = (hi - lo) / bins as f64;
        for v in a {
            let mut i = ((v - lo) / w).floor() as usize;
            if i >= bins {
                i = bins - 1;
            }
            counts[i] += 1;
        }
        let mut best = 0usize;
        for (i, c) in counts.iter().enumerate() {
            if *c > counts[best] {
                best = i;
            }
        }
        lo + (best as f64 + 0.5) * w
    };
    if n > 5000 {
        let span = hi_lo(arr);
        let all_int = arr.iter().all(|v| (v - v.round()).abs() < 1e-9);
        if span <= 1000.0 && all_int {
            let mut v: Vec<f64> = arr.to_vec();
            v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mut best_val = v[0];
            let mut best_cnt = 0usize;
            let mut cur_val = v[0];
            let mut cur_cnt = 0usize;
            for x in &v {
                if (*x - cur_val).abs() < 1e-12 {
                    cur_cnt += 1;
                } else {
                    if cur_cnt > best_cnt {
                        best_cnt = cur_cnt;
                        best_val = cur_val;
                    }
                    cur_val = *x;
                    cur_cnt = 1;
                }
            }
            if cur_cnt > best_cnt {
                best_cnt = cur_cnt;
                best_val = cur_val;
            }
            if best_cnt > 1 {
                return best_val;
            }
        }
        return hist_peak(arr);
    }
    let mut v: Vec<f64> = arr.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut best_val = v[0];
    let mut best_cnt = 0usize;
    let mut cur_val = v[0];
    let mut cur_cnt = 0usize;
    for x in &v {
        if (*x - cur_val).abs() < 1e-12 {
            cur_cnt += 1;
        } else {
            if cur_cnt > best_cnt {
                best_cnt = cur_cnt;
                best_val = cur_val;
            }
            cur_val = *x;
            cur_cnt = 1;
        }
    }
    if cur_cnt > best_cnt {
        best_cnt = cur_cnt;
        best_val = cur_val;
    }
    if best_cnt > 1 {
        return best_val;
    }
    hist_peak(arr)
}

fn hi_lo(arr: &[f64]) -> f64 {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for v in arr {
        lo = lo.min(*v);
        hi = hi.max(*v);
    }
    hi - lo
}

/// Percentile bootstrap CI of the mean (deterministic under `seed`).
pub fn bootstrap_ci(arr: &[f64], seed: Option<u64>) -> (f64, f64) {
    let n = arr.len();
    if n == 0 {
        return (f64::NAN, f64::NAN);
    }
    if n == 1 {
        return (arr[0], arr[0]);
    }
    let budget: usize = 20_000_000;
    let eff_boot = 2000usize.min((budget / n).max(50)).max(1);
    let mut rng = ChaCha8Rng::seed_from_u64(seed.unwrap_or(0) ^ 0xC1);
    let mut means: Vec<f64> = Vec::with_capacity(eff_boot);
    for _ in 0..eff_boot {
        let mut s = 0.0f64;
        for _ in 0..n {
            let idx = rng.gen_range(0..n);
            s += arr[idx];
        }
        means.push(s / n as f64);
    }
    means.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    (mathx::quantile_sorted(&means, 2.5), mathx::quantile_sorted(&means, 97.5))
}

/// Compute the selected metrics on `samples` and return expanded rows.
pub fn compute(variable: &str, samples: &[f64], metrics: &[String], opts: &StatOpts) -> Vec<ResultRowView> {
    let arr: Vec<f64> = samples.iter().copied().filter(|v| v.is_finite()).collect();
    let mut out: Vec<ResultRowView> = Vec::new();
    let pct = if opts.percentiles.is_empty() { vec![5.0, 25.0, 50.0, 75.0, 95.0] } else { opts.percentiles.clone() };

    if arr.is_empty() {
        for m in metrics {
            emit_empty(&mut out, variable, m, &pct, opts);
        }
        return out;
    }

    let n = arr.len();
    let need_sorted = metrics.iter().any(|m| matches!(m.as_str(), "median" | "iqr" | "percentiles" | "var_risk" | "cvar_risk"));
    let mut srt: Vec<f64> = if need_sorted { arr.clone() } else { Vec::new() };
    if need_sorted {
        srt.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    }
    let mean_v = mathx::mean(&arr);
    let var_v = mathx::variance(&arr, 1);
    let std_v = var_v.sqrt();

    for m in metrics {
        let key = m.as_str();
        match key {
            "count" => push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(n as f64), format!("{}", n)),
            "mean" => push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(mean_v), fmt6(mean_v)),
            "median" => {
                let v = mathx::quantile_sorted(&srt, 50.0);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "mode" => {
                let v = mode_of(&arr);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "std" => {
                let v = if n > 1 { std_v } else { 0.0 };
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "var" => {
                let v = if n > 1 { var_v } else { 0.0 };
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "sem" => {
                let v = if n > 1 { std_v / (n as f64).sqrt() } else { 0.0 };
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "min" => {
                let v = *arr.iter().min_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(&f64::NAN);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "max" => {
                let v = *arr.iter().max_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(&f64::NAN);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "range" => {
                let mx = arr.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let mn = arr.iter().cloned().fold(f64::INFINITY, f64::min);
                let v = mx - mn;
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "skew" => {
                let v = skewness(&arr, mean_v, n);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "kurt" => {
                let v = kurtosis(&arr, mean_v, n);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "cv" => {
                let v = if n > 1 && mean_v != 0.0 { std_v / mean_v } else { f64::NAN };
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "iqr" => {
                let v = mathx::quantile_sorted(&srt, 75.0) - mathx::quantile_sorted(&srt, 25.0);
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "percentiles" => {
                for p in &pct {
                    let v = mathx::quantile_sorted(&srt, *p);
                    let ps = fmt_g(*p);
                    push_row(
                        &mut out,
                        variable,
                        key,
                        format!("分位数 P{}", ps),
                        format!("Percentile P{}", ps),
                        group_of(key),
                        Some(v),
                        fmt6(v),
                    );
                }
            }
            "ci" => {
                let (lo, hi) = bootstrap_ci(&arr, opts.seed);
                let c = fmt_g(opts.confidence * 100.0);
                push_row(
                    &mut out,
                    variable,
                    key,
                    format!("{}% 置信区间下限", c),
                    format!("{}% CI Lower", c),
                    group_of(key),
                    Some(lo),
                    fmt6(lo),
                );
                push_row(
                    &mut out,
                    variable,
                    key,
                    format!("{}% 置信区间上限", c),
                    format!("{}% CI Upper", c),
                    group_of(key),
                    Some(hi),
                    fmt6(hi),
                );
            }
            "risk_prob" => {
                let v = match opts.risk_threshold {
                    None => f64::NAN,
                    Some(t) => {
                        if opts.risk_direction == "lt" {
                            arr.iter().filter(|x| **x < t).count() as f64 / n as f64
                        } else {
                            arr.iter().filter(|x| **x > t).count() as f64 / n as f64
                        }
                    }
                };
                push_row(&mut out, variable, key, label_zh(key), label_en(key), group_of(key), Some(v), fmt6(v));
            }
            "var_risk" | "cvar_risk" => {
                let c = if opts.confidence.is_finite() && opts.confidence > 0.0 && opts.confidence < 1.0 {
                    opts.confidence
                } else {
                    0.95
                };
                let lo_thr = mathx::quantile_sorted(&srt, 100.0 * (1.0 - c));
                let hi_thr = mathx::quantile_sorted(&srt, 100.0 * c);
                if key == "var_risk" {
                    push_row(&mut out, variable, key, "VaR（风险价值）下尾".into(), "VaR Lower tail".into(), group_of(key), Some(lo_thr), fmt6(lo_thr));
                    push_row(&mut out, variable, key, "VaR（风险价值）上尾".into(), "VaR Upper tail".into(), group_of(key), Some(hi_thr), fmt6(hi_thr));
                } else {
                    let lo_set: Vec<f64> = arr.iter().copied().filter(|x| *x <= lo_thr).collect();
                    let hi_set: Vec<f64> = arr.iter().copied().filter(|x| *x >= hi_thr).collect();
                    let lo_m = if lo_set.is_empty() { f64::NAN } else { mathx::mean(&lo_set) };
                    let hi_m = if hi_set.is_empty() { f64::NAN } else { mathx::mean(&hi_set) };
                    push_row(&mut out, variable, key, "CVaR（期望损失）下尾".into(), "CVaR Lower tail".into(), group_of(key), Some(lo_m), fmt6(lo_m));
                    push_row(&mut out, variable, key, "CVaR（期望损失）上尾".into(), "CVaR Upper tail".into(), group_of(key), Some(hi_m), fmt6(hi_m));
                }
            }
            other => {
                if let Some(name) = other.strip_prefix("custom:") {
                    let expr = opts.custom.iter().find(|c| c.name == name).map(|c| c.expr.clone());
                    let v = match expr {
                        Some(e) => crate::formula::eval_custom_over(&e, &arr).unwrap_or(f64::NAN),
                        None => f64::NAN,
                    };
                    push_row(&mut out, variable, other, name.to_string(), name.to_string(), "custom".to_string(), Some(v), fmt6(v));
                }
            }
        }
    }
    out
}

fn emit_empty(out: &mut Vec<ResultRowView>, variable: &str, m: &str, pct: &[f64], opts: &StatOpts) {
    let key = m;
    match key {
        "percentiles" => {
            for p in pct {
                let ps = fmt_g(*p);
                push_row(out, variable, key, format!("分位数 P{}", ps), format!("Percentile P{}", ps), group_of(key), Some(f64::NAN), "—".into());
            }
        }
        "ci" => {
            let c = fmt_g(opts.confidence * 100.0);
            push_row(out, variable, key, format!("{}% 置信区间下限", c), format!("{}% CI Lower", c), group_of(key), Some(f64::NAN), "—".into());
            push_row(out, variable, key, format!("{}% 置信区间上限", c), format!("{}% CI Upper", c), group_of(key), Some(f64::NAN), "—".into());
        }
        "var_risk" => {
            push_row(out, variable, key, "VaR（风险价值）下尾".into(), "VaR Lower tail".into(), group_of(key), Some(f64::NAN), "—".into());
            push_row(out, variable, key, "VaR（风险价值）上尾".into(), "VaR Upper tail".into(), group_of(key), Some(f64::NAN), "—".into());
        }
        "cvar_risk" => {
            push_row(out, variable, key, "CVaR（期望损失）下尾".into(), "CVaR Lower tail".into(), group_of(key), Some(f64::NAN), "—".into());
            push_row(out, variable, key, "CVaR（期望损失）上尾".into(), "CVaR Upper tail".into(), group_of(key), Some(f64::NAN), "—".into());
        }
        other => {
            push_row(out, variable, other, label_zh(other), label_en(other), group_of(other), Some(f64::NAN), "—".into());
        }
    }
}

/// `{:g}`-like formatting for percent labels: 5 → "5", 97.5 → "97.5".
pub fn fmt_g(v: f64) -> String {
    if !v.is_finite() {
        return "0".into();
    }
    let s = format!("{:.6}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-0" {
        "0".into()
    } else {
        s.to_string()
    }
}

/// Bias-corrected Fisher-Pearson skewness (same as scipy.stats.skew(bias=False)).
pub fn skewness(arr: &[f64], mean_v: f64, n: usize) -> f64 {
    if n <= 2 {
        return f64::NAN;
    }
    let nf = n as f64;
    let m2: f64 = arr.iter().map(|x| (x - mean_v).powi(2)).sum::<f64>() / nf;
    if m2 <= 0.0 {
        return f64::NAN;
    }
    let m3: f64 = arr.iter().map(|x| (x - mean_v).powi(3)).sum::<f64>() / nf;
    ((nf * (nf - 1.0)).sqrt() / (nf - 2.0)) * (m3 / m2.powf(1.5))
}

/// Unbiased excess kurtosis (same as scipy.stats.kurtosis(fisher=True, bias=False)).
pub fn kurtosis(arr: &[f64], mean_v: f64, n: usize) -> f64 {
    if n <= 3 {
        return f64::NAN;
    }
    let nf = n as f64;
    let m2: f64 = arr.iter().map(|x| (x - mean_v).powi(2)).sum::<f64>() / nf;
    if m2 <= 0.0 {
        return f64::NAN;
    }
    let m4: f64 = arr.iter().map(|x| (x - mean_v).powi(4)).sum::<f64>() / nf;
    let term1 = ((nf - 1.0) * (nf + 1.0)) / ((nf - 2.0) * (nf - 3.0)) * (m4 / (m2 * m2));
    let term2 = 3.0 * (nf - 1.0).powi(2) / ((nf - 2.0) * (nf - 3.0));
    term1 - term2
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts() -> StatOpts {
        StatOpts::default()
    }

    #[test]
    fn basic_metrics() {
        let x = [1.0, 2.0, 3.0, 4.0, 5.0];
        let metrics: Vec<String> = ["count", "mean", "median", "std", "var", "skew", "kurt", "cv", "iqr", "min", "max", "range"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let rows = compute("x", &x, &metrics, &opts());
        let get = |k: &str| rows.iter().find(|r| r.metric_key == k).and_then(|r| r.num).unwrap_or(f64::NAN);
        assert!((get("mean") - 3.0).abs() < 1e-12);
        assert!((get("median") - 3.0).abs() < 1e-12);
        assert!((get("var") - 2.5).abs() < 1e-12);
        assert!((get("std") - 2.5f64.sqrt()).abs() < 1e-12);
        assert!(get("skew").abs() < 1e-12);
        assert!((get("kurt") - (-1.2)).abs() < 1e-9);
        assert!((get("iqr") - 2.0).abs() < 1e-12);
        assert!((get("range") - 4.0).abs() < 1e-12);
    }

    #[test]
    fn edge_cases_produce_dash() {
        let metrics: Vec<String> = ["mean", "std", "skew", "kurt", "cv", "median"].iter().map(|s| s.to_string()).collect();
        let rows = compute("x", &[f64::NAN], &metrics, &opts());
        assert!(rows.iter().all(|r| r.display == "—"));
        let rows = compute("x", &[1.0, 1.0], &metrics, &opts());
        let get = |k: &str| rows.iter().find(|r| r.metric_key == k).cloned().unwrap();
        assert_eq!(get("std").num, Some(0.0));
        assert_eq!(get("skew").display, "—");
        assert_eq!(get("kurt").display, "—");
        assert_eq!(get("cv").display, "0.000000");
    }

    #[test]
    fn var_cvar_wide_table() {
        let mut o = opts();
        o.percentiles = vec![5.0, 95.0];
        let x: Vec<f64> = (1..=100).map(|i| i as f64).collect();
        let rows = compute("x", &x, &["percentiles".into(), "var_risk".into(), "cvar_risk".into(), "risk_prob".into()], &o);
        let p5 = rows.iter().find(|r| r.label == "分位数 P5").unwrap();
        assert!((p5.num.unwrap() - 5.95).abs() < 1e-9);
        let vl = rows.iter().find(|r| r.label == "VaR（风险价值）下尾").unwrap();
        assert!((vl.num.unwrap() - 5.95).abs() < 1e-9);
        let cl = rows.iter().find(|r| r.label == "CVaR（期望损失）下尾").unwrap();
        assert!((cl.num.unwrap() - 3.0).abs() < 1e-9);
        assert_eq!(rows.iter().find(|r| r.metric_key == "risk_prob").unwrap().display, "—");
    }

    #[test]
    fn risk_prob_counts_strict_inequality() {
        let mut o = opts();
        o.risk_threshold = Some(3.0);
        o.risk_direction = "gt".into();
        let rows = compute("x", &[1.0, 2.0, 3.0, 4.0], &["risk_prob".into()], &o);
        assert!((rows[0].num.unwrap() - 0.25).abs() < 1e-12);
        o.risk_direction = "lt".into();
        let rows = compute("x", &[1.0, 2.0, 3.0, 4.0], &["risk_prob".into()], &o);
        assert!((rows[0].num.unwrap() - 0.5).abs() < 1e-12);
    }
}
