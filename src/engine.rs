//! Simulation pipeline: sampling → outputs (fit / formula / algorithm) → 19 metrics →
//! mini histograms → sensitivity → convergence.

use crate::algo::{self, Samples};
use crate::conv;
use crate::error::{AppError, AppResult};
use crate::formula;
use crate::mathx;
use crate::model::*;
use crate::sens;
use crate::stats::{self, StatOpts};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone)]
pub enum VarSource {
    Dist { dist: String, params: Vec<f64> },
    Empirical { obs: Vec<f64> },
}

#[derive(Clone)]
pub struct PlanVar {
    pub name: String,
    pub source: VarSource,
}

#[derive(Clone)]
pub struct RunPlan {
    pub mode: Mode,
    pub n_trials: usize,
    pub seed: u64,
    pub vars: Vec<PlanVar>,
    pub algo_name: String,
    pub algo_params: serde_json::Value,
    /// Present when `algo_name` refers to a user-built custom algorithm.
    pub custom_algo: Option<crate::model::CustomAlgo>,
    /// Sampling engine: mc | lhs | halton | mcmc | is
    #[allow(dead_code)]
    pub sampling_engine: String,
    pub formula_expr: String,
    pub metrics: Vec<String>,
    /// Selected algorithm-specific metric keys (`None` = all metrics of this algorithm).
    pub algo_metrics: Option<Vec<String>>,
    pub stat_opts: StatOpts,
    pub target_rel_pct: f64,
    pub show_histogram: bool,
    pub dist_source: String,
    pub warnings: Vec<String>,
}

pub struct RunOutput {
    pub variables: Vec<String>,
    /// input sample arrays (aligned with the sampled inputs; used by charts)
    pub samples: Vec<(String, Vec<f64>)>,
    /// output sample arrays (aligned with `variables`; exported as 抽样明细 / `_samples.csv`)
    pub outputs: Vec<(String, Vec<f64>)>,
    pub rows: Vec<ResultRowView>,
    pub kpis: Vec<Kpi>,
    pub mini_hist: BTreeMap<String, MiniHist>,
    pub sens: Option<Sensitivity>,
    pub conv: Vec<Convergence>,
    pub dist_source: String,
    pub warnings: Vec<String>,
    pub algo_metrics: Vec<AlgoMetric>,
}

fn check_cancel(cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(AppError::cancelled())
    } else {
        Ok(())
    }
}

/// Derive an independent RNG stream per variable index.
pub fn child_seed(seed: u64, index: usize) -> u64 {
    seed ^ (0x9E37_79B9_7F4A_7C15u64.wrapping_mul(index as u64 + 1))
}

/// Format a KPI value: thousands separators + 2 decimals.
pub fn fmt_kpi(v: f64) -> String {
    if !v.is_finite() {
        return "—".into();
    }
    let neg = v < 0.0;
    let a = v.abs();
    let s = format!("{:.2}", a);
    let (int_part, frac) = s.split_once('.').unwrap_or((s.as_str(), "00"));
    let mut grouped = String::new();
    let chars: Vec<char> = int_part.chars().collect();
    for (i, c) in chars.iter().enumerate() {
        if i > 0 && (chars.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(*c);
    }
    format!("{}{}.{}", if neg { "-" } else { "" }, grouped, frac)
}

fn mini_hist(values: &[f64], threshold: Option<f64>) -> MiniHist {
    let arr: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if arr.is_empty() {
        return MiniHist::default();
    }
    let mut sorted = arr.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let lo = sorted[0];
    let hi = sorted[sorted.len() - 1];
    let bins = 30usize;
    let mut counts = vec![0u32; bins];
    let span = hi - lo;
    if span > 0.0 {
        for v in &arr {
            let mut i = ((*v - lo) / span * bins as f64).floor() as usize;
            if i >= bins {
                i = bins - 1;
            }
            counts[i] += 1;
        }
    } else {
        counts[0] = arr.len() as u32;
    }
    let var_lower = mathx::quantile_sorted(&sorted, 5.0);
    let var_upper = mathx::quantile_sorted(&sorted, 95.0);
    MiniHist {
        lo,
        hi,
        counts,
        mean: Some(mathx::mean(&arr)),
        var_lower: Some(var_lower),
        var_upper: Some(var_upper),
        threshold,
    }
}

fn kpis_for(variable: &str, values: &[f64], opts: &StatOpts) -> Vec<Kpi> {
    let arr: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    let mut out: Vec<Kpi> = Vec::new();
    if arr.is_empty() {
        for (kind, label) in [("mean", "均值"), ("std", "标准差"), ("p_high", "P95"), ("var_lower", "VaR 95%"), ("cvar_lower", "CVaR 95%")] {
            out.push(Kpi { variable: variable.to_string(), kind: kind.into(), label: label.into(), display: "—".into(), value: None });
        }
        return out;
    }
    let mean_v = mathx::mean(&arr);
    let std_v = if arr.len() > 1 { mathx::std_dev(&arr, 1) } else { 0.0 };
    let mut sorted = arr.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p_hi = opts.percentiles.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let p_hi = if p_hi.is_finite() && p_hi > 0.0 && p_hi < 100.0 { p_hi } else { 95.0 };
    let p_hi_v = mathx::quantile_sorted(&sorted, p_hi);
    let c = if opts.confidence > 0.0 && opts.confidence < 1.0 { opts.confidence } else { 0.95 };
    let var_lo = mathx::quantile_sorted(&sorted, 100.0 * (1.0 - c));
    let cvar_set: Vec<f64> = arr.iter().copied().filter(|x| *x <= var_lo).collect();
    let cvar_lo = if cvar_set.is_empty() { f64::NAN } else { mathx::mean(&cvar_set) };
    let mut push = |kind: &str, label: String, v: f64| {
        out.push(Kpi { variable: variable.to_string(), kind: kind.into(), label, display: fmt_kpi(v), value: if v.is_finite() { Some(v) } else { None } });
    };
    push("mean", "均值".into(), mean_v);
    push("std", "标准差".into(), std_v);
    push("p_high", format!("P{}", stats::fmt_g(p_hi)), p_hi_val(&p_hi_v));
    push("var_lower", format!("VaR {}%", stats::fmt_g(c * 100.0)), var_lo);
    push("cvar_lower", format!("CVaR {}%", stats::fmt_g(c * 100.0)), cvar_lo);
    if let Some(t) = opts.risk_threshold {
        let p = if opts.risk_direction == "lt" {
            arr.iter().filter(|x| **x < t).count() as f64 / arr.len() as f64
        } else {
            arr.iter().filter(|x| **x > t).count() as f64 / arr.len() as f64
        };
        out.push(Kpi {
            variable: variable.to_string(),
            kind: "prob".into(),
            label: if opts.risk_direction == "lt" { "低于阈值概率".into() } else { "高于阈值概率".into() },
            display: format!("{:.2}%", p * 100.0),
            value: Some(p),
        });
    }
    out
}

fn p_hi_val(v: &f64) -> f64 {
    *v
}

/// Execute one simulation plan. Progress callback receives (phase, pct 0..100).
pub fn run(plan: &RunPlan, cancel: &AtomicBool, progress: &(dyn Fn(&str, f64) + Send + Sync)) -> AppResult<RunOutput> {
    let n = plan.n_trials;
    if n == 0 {
        return Err(AppError::validation("迭代次数必须大于 0"));
    }
    if plan.vars.is_empty() {
        return Err(AppError::validation("没有可用于抽样的输入变量"));
    }
    progress("sample", 0.0);
    check_cancel(cancel)?;

    // ---- 1. sample inputs ----
    let mut sampled: Vec<(String, Vec<f64>)> = Vec::with_capacity(plan.vars.len());
    let nv = plan.vars.len() as f64;
    let engine = crate::sampler::normalize_engine(&plan.sampling_engine);
    for (i, v) in plan.vars.iter().enumerate() {
        let seed_i = child_seed(plan.seed, i);
        let src = match &v.source {
            VarSource::Dist { dist: d, params } => crate::sampler::Source::Dist { dist: d.as_str(), params: params.as_slice() },
            VarSource::Empirical { obs } => crate::sampler::Source::Empirical { obs: obs.as_slice() },
        };
        let vals = crate::sampler::sample_variable(engine, src, n, i, seed_i)
            .map_err(|e| AppError::validation(format!("变量「{}」抽样失败：{}", v.name, e.message)))?;
        sampled.push((v.name.clone(), vals));
        check_cancel(cancel)?;
        progress("sample", 35.0 * (i as f64 + 1.0) / nv);
    }

    // ---- 2. outputs ----
    progress("algo", 35.0);
    let mut outputs: Vec<(String, Vec<f64>)> = Vec::new();
    let mut warnings = plan.warnings.clone();
    let mut sens_inputs: Vec<(String, Vec<f64>)> = Vec::new();
    match plan.mode {
        Mode::Fit => {
            for (name, vals) in &sampled {
                outputs.push((name.clone(), vals.clone()));
            }
        }
        Mode::Formula => {
            let ast = formula::parse(&plan.formula_expr).map_err(|e| AppError::formula(e.message, e.pos))?;
            let mut varmap: HashMap<String, Vec<f64>> = HashMap::new();
            for (name, vals) in &sampled {
                varmap.insert(name.clone(), vals.clone());
            }
            let out = formula::eval_vec(&ast, &varmap).map_err(|e| AppError::formula(e.message, e.pos))?;
            outputs.push(("公式结果".to_string(), out));
            let used = formula::expr_vars(&plan.formula_expr);
            for (name, vals) in &sampled {
                if used.contains(name) {
                    sens_inputs.push((name.clone(), vals.clone()));
                }
            }
        }
        Mode::Algorithm => {
            let s = Samples {
                names: sampled.iter().map(|(nm, _)| nm.clone()).collect(),
                cols: sampled.iter().map(|(_, v)| v.clone()).collect(),
            };
            let (out_name, out) = if let Some(c) = &plan.custom_algo {
                let o = crate::custom_algo::run(c, &plan.algo_params, &s)?;
                let nm = if c.output_name.trim().is_empty() { plan.algo_name.clone() } else { c.output_name.clone() };
                (nm, o)
            } else {
                (plan.algo_name.clone(), algo::run(&plan.algo_name, &plan.algo_params, &s, plan.seed)?)
            };
            warnings.extend(out.notes.clone());
            outputs.push((out_name, out.values));
            sens_inputs = sampled.clone();
        }
    }
    check_cancel(cancel)?;
    progress("algo", 60.0);

    // ---- 2b. algorithm-specific statistical indicators ----
    let algo_metrics: Vec<AlgoMetric> = if plan.mode == Mode::Algorithm && !outputs.is_empty() {
        let all = crate::algo_metrics::compute(&plan.algo_name, &plan.algo_params, plan.custom_algo.as_ref(), &sampled, &outputs[0].1);
        crate::algo_metrics::filter_selected(all, plan.algo_metrics.as_deref())
    } else {
        Vec::new()
    };

    // ---- 3. stats ----
    let n_out = outputs.len() as f64;
    let mut rows: Vec<ResultRowView> = Vec::new();
    let mut variables: Vec<String> = Vec::new();
    let mut kpis: Vec<Kpi> = Vec::new();
    let mut minis: BTreeMap<String, MiniHist> = BTreeMap::new();
    let mut convs: Vec<Convergence> = Vec::new();
    for (i, (name, vals)) in outputs.iter().enumerate() {
        variables.push(name.clone());
        let mut opts = plan.stat_opts.clone();
        opts.seed = Some(plan.seed);
        let mut r = stats::compute(name, vals, &plan.metrics, &opts);
        rows.append(&mut r);
        kpis.extend(kpis_for(name, vals, &opts));
        if plan.show_histogram {
            minis.insert(name.clone(), mini_hist(vals, opts.risk_threshold));
        }
        convs.push(conv::compute(name, vals, plan.target_rel_pct));
        check_cancel(cancel)?;
        progress("stats", 60.0 + 25.0 * (i as f64 + 1.0) / n_out);
    }
    // Algorithm-specific indicators also live in the main 统计指标 table / exports (group = 算法指标).
    if !algo_metrics.is_empty() && !outputs.is_empty() {
        rows.extend(crate::algo_metrics::to_rows(&algo_metrics, &outputs[0].0));
    }

    // ---- 4. sensitivity ----
    progress("sens", 85.0);
    let sensitivity = if plan.mode != Mode::Fit && sens_inputs.len() >= 2 {
        let (oname, ovals) = &outputs[0];
        Some(sens::compute(oname, if plan.mode == Mode::Formula { "formula" } else { "algorithm" }, &sens_inputs, ovals))
    } else {
        None
    };
    check_cancel(cancel)?;
    progress("conv", 100.0);

    Ok(RunOutput {
        variables,
        samples: sampled,
        outputs,
        rows,
        kpis,
        mini_hist: minis,
        sens: sensitivity,
        conv: convs,
        dist_source: plan.dist_source.clone(),
        warnings,
        algo_metrics,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan_fit(seed: u64) -> RunPlan {
        RunPlan {
            mode: Mode::Fit,
            n_trials: 2000,
            seed,
            vars: vec![PlanVar { name: "x".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![100.0, 10.0] } }],
            algo_name: String::new(),
            algo_params: serde_json::json!({}),
            custom_algo: None,
            sampling_engine: "mc".into(),
            formula_expr: String::new(),
            metrics: vec!["count".into(), "mean".into(), "std".into(), "percentiles".into(), "var_risk".into(), "cvar_risk".into()],
            algo_metrics: None,
            stat_opts: StatOpts::default(),
            target_rel_pct: 1.0,
            show_histogram: true,
            dist_source: "测试".into(),
            warnings: Vec::new(),
        }
    }

    #[test]
    fn fit_plan_is_reproducible() {
        let cancel = AtomicBool::new(false);
        let cb = |_: &str, _: f64| {};
        let a = run(&plan_fit(42), &cancel, &cb).unwrap();
        let b = run(&plan_fit(42), &cancel, &cb).unwrap();
        assert_eq!(a.rows.len(), b.rows.len());
        for (x, y) in a.rows.iter().zip(b.rows.iter()) {
            assert_eq!(x.display, y.display);
        }
        let c = run(&plan_fit(43), &cancel, &cb).unwrap();
        assert_ne!(a.rows[1].display, c.rows[1].display);
    }

    #[test]
    fn cancellation_aborts() {
        let cancel = AtomicBool::new(true);
        let cb = |_: &str, _: f64| {};
        let r = run(&plan_fit(1), &cancel, &cb);
        assert!(r.is_err());
        assert_eq!(r.err().unwrap().code, "E_CANCELLED");
    }

    #[test]
    fn formula_plan_outputs_and_sensitivity() {
        let cancel = AtomicBool::new(false);
        let cb = |_: &str, _: f64| {};
        let mut plan = plan_fit(7);
        plan.mode = Mode::Formula;
        plan.formula_expr = "(a - b) * 2".into();
        plan.vars = vec![
            PlanVar { name: "a".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![10.0, 1.0] } },
            PlanVar { name: "b".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![3.0, 1.0] } },
        ];
        let out = run(&plan, &cancel, &cb).unwrap();
        assert_eq!(out.variables, vec!["公式结果".to_string()]);
        let mean_row = out.rows.iter().find(|r| r.metric_key == "mean").unwrap();
        assert!((mean_row.num.unwrap() - 14.0).abs() < 0.3);
        let s = out.sens.unwrap();
        assert_eq!(s.rows.len(), 2);
        assert_eq!(s.rows[0].input, "a");
    }

    #[test]
    fn custom_algo_plan_runs_and_emits_algo_metrics() {
        let cancel = AtomicBool::new(false);
        let cb = |_: &str, _: f64| {};
        let mut plan = plan_fit(11);
        plan.mode = Mode::Algorithm;
        plan.n_trials = 400;
        plan.algo_name = "示例利润".into();
        plan.algo_params = serde_json::json!({"fixed": 10.0});
        plan.custom_algo = Some(crate::model::CustomAlgo {
            name: "示例利润".into(),
            description: String::new(),
            output_name: "利润".into(),
            expr: "(x1 - x2) * x3 - fixed".into(),
            params: vec![crate::model::CustomParam { key: "fixed".into(), label: "固定".into(), kind: "number".into(), default: serde_json::json!(10.0) }],
        });
        plan.vars = vec![
            PlanVar { name: "p".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![100.0, 5.0] } },
            PlanVar { name: "c".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![40.0, 3.0] } },
            PlanVar { name: "q".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![10.0, 1.0] } },
        ];
        let out = run(&plan, &cancel, &cb).unwrap();
        assert_eq!(out.variables, vec!["利润".to_string()]);
        assert_eq!(out.outputs[0].1.len(), 400);
        // mean profit ≈ (100-40)*10 - 10 = 590
        let mean_v = mathx::mean(&out.outputs[0].1);
        assert!((mean_v - 590.0).abs() < 25.0, "mean={}", mean_v);
        assert!(out.algo_metrics.iter().any(|m| m.key == "out_mean"), "missing custom profile metric");
        assert!(out.algo_metrics[0].group == "自定义输出");
    }

    #[test]
    fn builtin_algo_plan_emits_family_metrics() {
        let cancel = AtomicBool::new(false);
        let cb = |_: &str, _: f64| {};
        let mut plan = plan_fit(5);
        plan.mode = Mode::Algorithm;
        plan.n_trials = 300;
        plan.algo_name = "布莱克-斯科尔斯看涨期权".into();
        plan.algo_params = serde_json::json!({"strike": 100.0, "rate": 0.03, "maturity": 1.0});
        plan.vars = vec![
            PlanVar { name: "s".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![100.0, 10.0] } },
            PlanVar { name: "v".into(), source: VarSource::Dist { dist: "norm".into(), params: vec![0.2, 0.03] } },
        ];
        let out = run(&plan, &cancel, &cb).unwrap();
        assert!(out.algo_metrics.iter().any(|m| m.key == "bs_delta"));
        assert!(out.algo_metrics.iter().any(|m| m.key == "bs_itm"));

        // with an explicit selection only the chosen algorithm metrics are computed / listed
        plan.algo_metrics = Some(vec!["bs_delta".to_string(), "bs_vega".to_string()]);
        let out = run(&plan, &cancel, &cb).unwrap();
        let keys: Vec<&str> = out.algo_metrics.iter().map(|m| m.key.as_str()).collect();
        assert_eq!(keys, vec!["bs_delta", "bs_vega"]);
        let row_keys: Vec<&str> = out.rows.iter().filter(|r| r.group == "算法指标").map(|r| r.metric_key.as_str()).collect();
        assert_eq!(row_keys, vec!["algo:bs_delta", "algo:bs_vega"]);
        // empty selection → no algorithm metrics at all
        plan.algo_metrics = Some(Vec::new());
        let out = run(&plan, &cancel, &cb).unwrap();
        assert!(out.algo_metrics.is_empty());
        assert!(out.rows.iter().all(|r| r.group != "算法指标"));
    }

    #[test]
    fn kpi_formatting() {
        assert_eq!(fmt_kpi(1234567.891), "1,234,567.89");
        assert_eq!(fmt_kpi(-1234.5), "-1,234.50");
        assert_eq!(fmt_kpi(f64::NAN), "—");
    }
}
