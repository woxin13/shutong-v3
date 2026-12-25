//! Chart catalog and chart data builder (all chart numbers are computed in Rust).

use crate::error::{AppError, AppResult};
use crate::mathx;
use crate::model::*;
use crate::state::AppInner;
use std::collections::BTreeMap;

const GENERAL: [&str; 38] = [
    "histogram", "bar", "barh", "stacked", "line", "area", "step", "pie", "doughnut", "scatter", "bubble", "radar", "combo",
    "box", "heatmap", "waterfall", "lollipop", "pareto", "funnel", "treemap", "candlestick", "qq",
    "density", "pp", "violin", "ridgeline", "errorbar", "stackarea", "rose", "dumbbell", "bullet", "hexbin", "contour",
    "corr", "spectrum", "scalogram", "roc", "residual",
];
const MC: [&str; 5] = ["fan", "tornado", "convergence", "cdf", "gauge"];

/// V4.0: the 8 distribution chart types exposed in the standalone draw window.
pub const DISTRIBUTION: [&str; 8] = [
    "histogram", "density", "cdf", "box", "violin", "qq", "pp", "ridgeline",
];

/// V4.0: read-only enumeration of available data sources for the standalone draw window.
pub fn source_meta(inner: &AppInner) -> ChartSourceMeta {
    let result_variables = inner.result.as_ref().map(|r| r.variables.clone()).unwrap_or_default();
    let columns: Vec<String> = inner
        .active_dataset()
        .map(|d| d.columns.iter().filter(|c| matches!(c.dtype, Some(ColumnType::Numeric))).map(|c| c.name.clone()).collect())
        .unwrap_or_default();
    let default_variable = result_variables
        .first()
        .cloned()
        .or_else(|| columns.first().cloned())
        .unwrap_or_default();
    ChartSourceMeta {
        has_result: inner.result.is_some(),
        result_variables,
        columns,
        default_variable,
    }
}

/// V4.0: unified sample resolver; `req.values` (CSV import) always wins over AppState.
pub fn fetch_samples(inner: &AppInner, req: &ChartRequest, kind: &str) -> Option<(String, Vec<f64>)> {
    if let Some(v) = req.values.as_ref() {
        if !v.is_empty() {
            return Some(("CSV".into(), finite(v)));
        }
    }
    if req.source == "csv" {
        return None;
    }
    if req.source == "column"
        || (matches!(kind, "histogram" | "cdf") && req.column.as_ref().map(|c| !c.is_empty()).unwrap_or(false))
    {
        column_samples(inner, req.column.as_deref(), req.variable.as_deref())
    } else {
        sample_of(inner, req.variable.as_deref())
    }
}

/// V4.0: embed descriptive statistics into `ChartData.meta.stats` using `mathx`.
/// Sample standard deviation uses `ddof = 1`; empty samples produce `stats: null`.
pub fn inject_stats(meta: &mut serde_json::Value, arr: &[f64]) {
    let arr = finite(arr);
    if arr.is_empty() {
        if let Some(obj) = meta.as_object_mut() {
            obj.insert("stats".into(), serde_json::Value::Null);
        }
        return;
    }
    let mut sorted = arr.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let stats = serde_json::json!({
        "n": arr.len(),
        "mean": mathx::mean(&arr),
        "median": mathx::quantile_sorted(&sorted, 50.0),
        "sd": mathx::std_dev(&arr, 1),
        "q1": mathx::quantile_sorted(&sorted, 25.0),
        "q3": mathx::quantile_sorted(&sorted, 75.0),
        "min": sorted[0],
        "max": sorted[sorted.len() - 1],
    });
    if let Some(obj) = meta.as_object_mut() {
        obj.insert("stats".into(), stats);
    }
}

/// V4.0: whether a request carries explicit external samples.
pub fn has_external_values(req: &ChartRequest) -> bool {
    req.values.as_ref().map(|v| !v.is_empty()).unwrap_or(false)
}


pub fn catalog() -> ChartCatalog {
    let mut types: BTreeMap<String, ChartTypeInfo> = BTreeMap::new();
    let all: Vec<&str> = GENERAL.iter().chain(MC.iter()).cloned().collect();
    for t in &all {
        let (sources, options): (Vec<&str>, Vec<&str>) = match *t {
            "histogram" => (vec!["result", "column"], vec!["bins", "kde", "cumulative", "refs", "palette"]),
            "cdf" => (vec!["result", "column"], vec!["refs", "palette"]),
            "line" | "area" | "step" | "pie" | "doughnut" | "waterfall" | "radar" => (vec!["result"], vec!["palette", "sort", "top_n"]),
            "candlestick" => (vec!["result", "column"], vec!["palette"]),
            "bar" | "barh" | "lollipop" | "pareto" | "funnel" => (vec!["result"], vec!["palette", "sort", "top_n"]),
            "stacked" => (vec!["result"], vec!["palette"]),
            "combo" => (vec!["result"], vec!["palette"]),
            "scatter" | "bubble" => (vec!["result"], vec!["palette"]),
            "box" | "treemap" => (vec!["result"], vec!["palette"]),
            "heatmap" => (vec!["result"], vec!["palette"]),
            "gauge" => (vec!["convergence"], vec!["palette"]),
            "density" | "pp" | "spectrum" | "scalogram" => (vec!["result", "column"], vec!["palette"]),
            "violin" | "ridgeline" | "errorbar" | "dumbbell" | "bullet" | "corr" | "roc" | "residual" => (vec!["result"], vec!["palette"]),
            "stackarea" | "rose" => (vec!["result"], vec!["palette", "sort", "top_n"]),
            "hexbin" | "contour" => (vec!["result"], vec!["palette"]),
            "qq" => (vec!["result", "column"], vec!["palette"]),
            "fan" | "convergence" => (vec!["convergence"], vec!["palette", "refs"]),
            "tornado" => (vec!["sensitivity"], vec!["palette"]),
            _ => (vec!["result"], vec!["palette"]),
        };
        types.insert(
            t.to_string(),
            ChartTypeInfo { label_key: format!("chart.t.{}", t), sources: sources.into_iter().map(|s| s.to_string()).collect(), options: options.into_iter().map(|s| s.to_string()).collect() },
        );
    }
    let mut palettes: BTreeMap<String, Vec<String>> = BTreeMap::new();
    palettes.insert("aurora".into(), ["#2DD4BF", "#6366F1", "#38BDF8", "#FBBF24", "#FB7185", "#A78BFA", "#A3E635", "#94A3B8"].iter().map(|s| s.to_string()).collect());
    palettes.insert("tide".into(), ["#14B8A6", "#0EA5E9", "#3B82F6", "#22D3EE", "#0EA5A4", "#0891B2", "#1D4ED8", "#64748B"].iter().map(|s| s.to_string()).collect());
    palettes.insert("ember".into(), ["#F97316", "#F59E0B", "#EF4444", "#FB7185", "#FBBF24", "#EA580C", "#DC2626", "#78716C"].iter().map(|s| s.to_string()).collect());
    palettes.insert("mono".into(), ["#E2E8F0", "#94A3B8", "#64748B", "#CBD5E1", "#475569", "#A3B3C9", "#334155", "#6F8199"].iter().map(|s| s.to_string()).collect());
    palettes.insert("forest".into(), ["#34D399", "#22C55E", "#84CC16", "#10B981", "#A3E635", "#14B8A6", "#4ADE80", "#86EFAC"].iter().map(|s| s.to_string()).collect());
    palettes.insert("candy".into(), ["#F472B6", "#C084FC", "#818CF8", "#38BDF8", "#FB7185", "#F0ABFC", "#A5B4FC", "#FDA4AF"].iter().map(|s| s.to_string()).collect());
    ChartCatalog {
        sources: vec![
            ChartSource { id: "result".into(), label_key: "chart.src.result".into() },
            ChartSource { id: "samples".into(), label_key: "chart.src.samples".into() },
            ChartSource { id: "sensitivity".into(), label_key: "chart.src.sensitivity".into() },
            ChartSource { id: "convergence".into(), label_key: "chart.src.convergence".into() },
            ChartSource { id: "column".into(), label_key: "chart.src.column".into() },
        ],
        families: vec![
            ChartFamily { id: "general".into(), label_key: "chart.fam.general".into(), types: GENERAL.iter().map(|s| s.to_string()).collect() },
            ChartFamily { id: "mc".into(), label_key: "chart.fam.mc".into(), types: MC.iter().map(|s| s.to_string()).collect() },
        ],
        types,
        palettes,
    }
}

fn axis(label: &str, kind: &str) -> ChartAxis {
    ChartAxis { label: label.to_string(), kind: kind.to_string(), min: None, max: None, log: false, ticks: None }
}

fn downsample(v: &[f64], max_points: usize) -> Vec<f64> {
    if v.len() <= max_points || max_points == 0 {
        return v.to_vec();
    }
    let idx = mathx::linspace(0.0, (v.len() - 1) as f64, max_points);
    idx.iter().map(|f| v[(*f as usize).min(v.len() - 1)]).collect()
}

fn finite(v: &[f64]) -> Vec<f64> {
    v.iter().copied().filter(|x| x.is_finite()).collect()
}

fn note(code: &str, msg: &str) -> KeyMsg {
    KeyMsg::new(code, msg)
}

fn result_vars(inner: &AppInner) -> Vec<String> {
    inner.result.as_ref().map(|r| r.variables.clone()).unwrap_or_default()
}

fn sample_of(inner: &AppInner, variable: Option<&str>) -> Option<(String, Vec<f64>)> {
    let r = inner.result.as_ref()?;
    let name = match variable {
        Some(v) if !v.is_empty() => v.to_string(),
        _ => r.variables.first().cloned().unwrap_or_default(),
    };
    // output samples first (fit outputs / formula result / algorithm output), then input samples
    if let Some((n, s)) = r.outputs.iter().find(|(n, _)| *n == name) {
        return Some((n.clone(), s.clone()));
    }
    if let Some((n, s)) = r.samples.iter().find(|(n, _)| *n == name) {
        return Some((n.clone(), s.clone()));
    }
    r.outputs
        .first()
        .or_else(|| r.samples.first())
        .map(|(n, s)| (n.clone(), s.clone()))
}

fn column_samples(inner: &AppInner, column: Option<&str>, variable: Option<&str>) -> Option<(String, Vec<f64>)> {
    let ds = inner.active_dataset()?;
    let want = column.filter(|c| !c.is_empty()).or(variable.filter(|v| !v.is_empty()))?;
    let col = ds.columns.iter().find(|c| c.name == want)?;
    Some((col.name.clone(), finite(&col.num)))
}

fn metrics_for_variable(inner: &AppInner, variable: &str) -> Vec<(String, String, f64)> {
    let mut out = Vec::new();
    if let Some(r) = &inner.result {
        for row in r.rows.iter().filter(|row| row.variable == variable) {
            if let Some(v) = row.num {
                if row.metric_key == "percentiles" || row.metric_key == "ci" || row.metric_key == "var_risk" || row.metric_key == "cvar_risk" {
                    // keep only primary rows to avoid clutter: include var_risk lower only
                    if row.metric_key == "var_risk" && !row.label.contains("下尾") {
                        continue;
                    }
                    if row.metric_key != "var_risk" {
                        continue;
                    }
                }
                out.push((row.metric_key.clone(), row.label.clone(), v));
            }
        }
    }
    out
}

fn sort_metric_rows(mut rows: Vec<(String, String, f64)>, sort: &str) -> Vec<(String, String, f64)> {
    match sort {
        "desc" => rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal)),
        "asc" => rows.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal)),
        _ => {}
    }
    rows
}

fn metric_across(inner: &AppInner, metric_key: &str) -> (Vec<String>, Vec<f64>) {
    let mut cats = Vec::new();
    let mut vals = Vec::new();
    if let Some(r) = &inner.result {
        for v in &r.variables {
            if let Some(row) = r.rows.iter().find(|row| &row.variable == v && row.metric_key == metric_key) {
                if let Some(x) = row.num {
                    cats.push(v.clone());
                    vals.push(x);
                }
            }
        }
    }
    (cats, vals)
}

fn refs_for(samples: &[f64], reqs: &Option<Vec<ChartRefReq>>, inner: &AppInner) -> Vec<ChartRef> {
    let arr = finite(samples);
    if arr.is_empty() {
        return Vec::new();
    }
    let mut sorted = arr.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mean_v = mathx::mean(&arr);
    let med = mathx::quantile_sorted(&sorted, 50.0);
    let min_v = sorted[0];
    let max_v = sorted[sorted.len() - 1];
    let var_lo = mathx::quantile_sorted(&sorted, 5.0);
    let var_hi = mathx::quantile_sorted(&sorted, 95.0);
    let cvar_set: Vec<f64> = arr.iter().copied().filter(|x| *x <= var_lo).collect();
    let cvar_hi_set: Vec<f64> = arr.iter().copied().filter(|x| *x >= var_hi).collect();
    let mut out = Vec::new();
    let req_list = reqs.clone().unwrap_or_else(|| vec![ChartRefReq { kind: "mean".into(), value: None, label: None }]);
    for rq in req_list {
        let (value, label): (f64, String) = match rq.kind.as_str() {
            "mean" => (mean_v, format!("均值 {}", crate::engine::fmt_kpi(mean_v))),
            "median" => (med, format!("中位数 {}", crate::engine::fmt_kpi(med))),
            "var_lower" => (var_lo, format!("VaR 下尾 {}", crate::engine::fmt_kpi(var_lo))),
            "var_upper" => (var_hi, format!("VaR 上尾 {}", crate::engine::fmt_kpi(var_hi))),
            "cvar_lower" => {
                let v = if cvar_set.is_empty() { f64::NAN } else { mathx::mean(&cvar_set) };
                (v, format!("CVaR 下尾 {}", crate::engine::fmt_kpi(v)))
            }
            "cvar_upper" => {
                let v = if cvar_hi_set.is_empty() { f64::NAN } else { mathx::mean(&cvar_hi_set) };
                (v, format!("CVaR 上尾 {}", crate::engine::fmt_kpi(v)))
            }
            "threshold" => (inner.params.risk.threshold, format!("阈值 {}", crate::engine::fmt_kpi(inner.params.risk.threshold))),
            "min" => (min_v, format!("最小值 {}", crate::engine::fmt_kpi(min_v))),
            "max" => (max_v, format!("最大值 {}", crate::engine::fmt_kpi(max_v))),
            "custom" => {
                let v = rq.value.unwrap_or(f64::NAN);
                (v, rq.label.clone().unwrap_or_else(|| format!("参考线 {}", crate::engine::fmt_kpi(v))))
            }
            _ => continue,
        };
        if value.is_finite() {
            out.push(ChartRef { kind: rq.kind, value, label });
        }
    }
    out
}

fn kde_curve(arr: &[f64], lo: f64, hi: f64, n_out: usize, scale: f64) -> Option<(Vec<f64>, Vec<f64>, f64)> {
    if arr.len() < 3 || !(hi > lo) {
        return None;
    }
    let s = mathx::std_dev(arr, 1);
    if s <= 1e-12 {
        return None;
    }
    let bw = 1.06 * s * (arr.len() as f64).powf(-0.2);
    let xs = mathx::linspace(lo, hi, n_out);
    let mut ys = Vec::with_capacity(n_out);
    let inv = 1.0 / (arr.len() as f64 * bw * (2.0 * std::f64::consts::PI).sqrt());
    for x in &xs {
        let mut acc = 0.0;
        for v in arr {
            let z = (x - v) / bw;
            acc += (-0.5 * z * z).exp();
        }
        ys.push(acc * inv * scale);
    }
    Some((xs, ys, bw))
}

fn empty_chart(kind: &str, title_key: String, msg: &str) -> ChartData {
    ChartData {
        kind: kind.to_string(),
        title_key,
        subtitle: String::new(),
        x: axis("", "linear"),
        y: axis("", "linear"),
        categories: None,
        series: Vec::new(),
        matrix: None,
        refs: Vec::new(),
        meta: serde_json::json!({"n": 0}),
        notes: vec![note("no_data", msg)],
    }
}

/// Build `ChartData` for one request.
pub fn chart_data(inner: &AppInner, req: &ChartRequest) -> AppResult<ChartData> {
    let external = has_external_values(req);
    if let Some(res) = crate::chart_ext::build(inner, req, &req.kind, &format!("chart.t.{}", req.kind), inner.result.is_some() || external) {
        return res;
    }
    let kind = req.kind.as_str();
    let title_key = format!("chart.t.{}", kind);
    let has_result = inner.result.is_some() || external;
    let needs_result = !matches!(kind, "histogram" | "cdf") || req.source == "result";

    // resolve samples for distribution-based charts (V4.0: req.values takes priority)
    let fetch_samples = |inner: &AppInner, req: &ChartRequest| -> Option<(String, Vec<f64>)> {
        fetch_samples(inner, req, kind)
    };

    match kind {
        "histogram" => {
            let (name, vals) = match fetch_samples(inner, req) {
                Some(v) => v,
                None => return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟")),
            };
            let arr = finite(&vals);
            if arr.is_empty() {
                return Ok(empty_chart(kind, title_key, "所选变量没有有效数值"));
            }
            let bins = req.bins.unwrap_or(30).clamp(4, 120);
            let lo = arr.iter().cloned().fold(f64::INFINITY, f64::min);
            let hi = arr.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            let mut counts = vec![0.0f64; bins];
            let bw = if hi > lo { (hi - lo) / bins as f64 } else { 1.0 };
            for v in &arr {
                let mut i = ((*v - lo) / bw).floor() as usize;
                if i >= bins {
                    i = bins - 1;
                }
                counts[i] += 1.0;
            }
            let cumulative = req.cumulative.unwrap_or(false);
            if cumulative {
                let mut acc = 0.0;
                for c in counts.iter_mut() {
                    acc += *c;
                    *c = acc;
                }
            }
            let mut extra = serde_json::Map::new();
            extra.insert("bin_width".into(), serde_json::json!(bw));
            if req.kde.unwrap_or(true) && !cumulative {
                if let Some((kx, ky, bwv)) = kde_curve(&arr, lo, hi, 100, arr.len() as f64 * bw) {
                    extra.insert("kde".into(), serde_json::json!({"x": kx, "y": ky}));
                    extra.insert("kde_bw".into(), serde_json::json!(bwv));
                }
            }
            let mut series = vec![ChartSeries {
                name: name.clone(),
                kind: "bar".into(),
                values: counts,
                axis: None,
                color_index: 0,
                extra: Some(serde_json::Value::Object(extra)),
            }];
            if cumulative {
                series[0].kind = "line".into();
            }
            let mut x = axis(&name, "linear");
            x.min = Some(lo);
            x.max = Some(hi);
            let y = axis(if cumulative { "累计频数" } else { "频数" }, "linear");
            let refs = if cumulative { Vec::new() } else { refs_for(&arr, &req.refs, inner) };
            let mut meta = serde_json::json!({"n": arr.len(), "bins": bins, "bin_width": bw, "lo": lo, "hi": hi});
            inject_stats(&mut meta, &arr);
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · n={}", name, arr.len()),
                x,
                y,
                categories: None,
                series,
                matrix: None,
                refs,
                meta,
                notes: Vec::new(),
            })
        }
        "cdf" => {
            let (name, vals) = match fetch_samples(inner, req) {
                Some(v) => v,
                None => return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟")),
            };
            let mut arr = finite(&vals);
            if arr.is_empty() {
                return Ok(empty_chart(kind, title_key, "所选变量没有有效数值"));
            }
            arr.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let n = arr.len();
            let pts = n.min(400);
            let mut xs = Vec::with_capacity(pts);
            let mut ys = Vec::with_capacity(pts);
            for i in 0..pts {
                let idx = if pts == 1 { 0 } else { (i * (n - 1)) / (pts - 1) };
                xs.push(arr[idx]);
                ys.push((idx as f64 + 1.0) / n as f64);
            }
            let mut x = axis(&name, "linear");
            x.min = Some(arr[0]);
            x.max = Some(arr[n - 1]);
            let mut meta = serde_json::json!({"n": n, "points": pts});
            inject_stats(&mut meta, &arr);
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · n={}", name, n),
                x,
                y: axis("F(x)", "linear"),
                categories: None,
                series: vec![ChartSeries {
                    name: "F(x)".into(),
                    kind: "line".into(),
                    values: ys,
                    axis: None,
                    color_index: 0,
                    extra: Some(serde_json::json!({"xvals": xs})),
                }],
                matrix: None,
                refs: Vec::new(),
                meta,
                notes: Vec::new(),
            })
        }
        "bar" | "barh" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
            let rows = sort_metric_rows(metrics_for_variable(inner, &var), req.sort.as_deref().unwrap_or("none"));
            if rows.is_empty() {
                return Ok(empty_chart(kind, title_key, "该变量没有可用的指标"));
            }
            let cats: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.2).collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · {} 项指标", var, rows.len()),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(cats),
                series: vec![ChartSeries { name: var, kind: "bar".into(), values: vals, axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": rows.len()}),
                notes: Vec::new(),
            })
        }
        "stacked" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let vars = result_vars(inner);
            let metrics: [(&str, &str); 4] = [("mean", "均值"), ("std", "标准差"), ("min", "最小值"), ("max", "最大值")];
            let mut series = Vec::new();
            let mut cats: Vec<String> = Vec::new();
            for (i, (mk, label)) in metrics.iter().enumerate() {
                let (c, v) = metric_across(inner, mk);
                if c.is_empty() {
                    continue;
                }
                if cats.is_empty() {
                    cats = c;
                }
                series.push(ChartSeries { name: label.to_string(), kind: "bar".into(), values: v, axis: None, color_index: i, extra: None });
            }
            if series.is_empty() {
                return Ok(empty_chart(kind, title_key, "没有可堆叠的指标"));
            }
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} 个变量", vars.len()),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(cats),
                series,
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": vars.len(), "stacked": true}),
                notes: Vec::new(),
            })
        }
        "line" | "area" | "step" => {
            let (name, vals) = match fetch_samples(inner, req) {
                Some(v) => v,
                None => return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟")),
            };
            let arr = finite(&vals);
            if arr.is_empty() {
                return Ok(empty_chart(kind, title_key, "所选变量没有有效数值"));
            }
            let ds = downsample(&arr, 400);
            let sk = if kind == "area" { "area" } else if kind == "step" { "step" } else { "line" };
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 样本序列（{} 点）", name, ds.len()),
                x: axis("样本序号", "linear"),
                y: axis(&name, "linear"),
                categories: None,
                series: vec![ChartSeries { name: name.clone(), kind: sk.into(), values: ds.clone(), axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": arr.len(), "points": ds.len()}),
                notes: Vec::new(),
            })
        }
        "pie" | "doughnut" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let (cats, vals) = metric_across(inner, "mean");
            let pairs: Vec<(String, f64)> = cats.into_iter().zip(vals.into_iter()).filter(|(_, v)| *v > 0.0).collect();
            if pairs.is_empty() {
                return Ok(empty_chart(kind, title_key, "没有正值可用于占比"));
            }
            let (c, v): (Vec<String>, Vec<f64>) = pairs.into_iter().unzip();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: "各变量均值占比".into(),
                x: axis("", "category"),
                y: axis("占比", "linear"),
                categories: Some(c),
                series: vec![ChartSeries { name: "均值".into(), kind: "pie".into(), values: v, axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": 1}),
                notes: Vec::new(),
            })
        }
        "scatter" | "bubble" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟"));
            }
            let vars: Vec<String> = inner.result.as_ref().map(|r| r.samples.iter().map(|(n, _)| n.clone()).collect()).unwrap_or_default();
            let xname = req.variable.clone().filter(|v| !v.is_empty() && vars.contains(v)).or_else(|| vars.first().cloned()).unwrap_or_default();
            let yname = req.x_variable.clone().filter(|v| !v.is_empty()).or_else(|| vars.iter().find(|v| **v != xname).cloned()).unwrap_or_default();
            if yname.is_empty() || yname == xname {
                return Ok(empty_chart(kind, title_key, "散点图至少需要两个变量"));
            }
            let r = inner.result.as_ref().unwrap();
            let xs = r.samples.iter().find(|(n, _)| *n == xname).map(|(_, v)| finite(v)).unwrap_or_default();
            let ys = r.samples.iter().find(|(n, _)| *n == yname).map(|(_, v)| finite(v)).unwrap_or_default();
            let n = xs.len().min(ys.len());
            if n == 0 {
                return Ok(empty_chart(kind, title_key, "样本为空"));
            }
            let step = ((n as f64 / 1500.0).ceil() as usize).max(1);
            let mut px = Vec::new();
            let mut py = Vec::new();
            let mut sz = Vec::new();
            let zname = vars.iter().find(|v| **v != xname && **v != yname).cloned();
            let zs = zname.as_ref().and_then(|zn| r.samples.iter().find(|(n, _)| n == zn).map(|(_, v)| finite(v)));
            let mut i = 0usize;
            while i < n {
                px.push(xs[i]);
                py.push(ys[i]);
                let s = zs.as_ref().and_then(|z| z.get(i)).copied().unwrap_or_else(|| ys[i].abs());
                sz.push(s);
                i += step;
            }
            let mut extra = serde_json::Map::new();
            extra.insert("lo".into(), serde_json::json!(py));
            if kind == "bubble" {
                extra.insert("size".into(), serde_json::json!(sz));
            }
            let m = px.len();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} vs {} · {} 点", xname, yname, m),
                x: axis(&xname, "linear"),
                y: axis(&yname, "linear"),
                categories: None,
                series: vec![ChartSeries { name: format!("{} · {}", xname, yname), kind: "scatter".into(), values: px, axis: None, color_index: 0, extra: Some(serde_json::Value::Object(extra)) }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": n, "points": m, "x": xname, "y": yname}),
                notes: Vec::new(),
            })
        }
        "radar" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let vars = result_vars(inner);
            let keys: [(&str, &str); 6] = [("mean", "均值"), ("std", "标准差"), ("min", "最小值"), ("max", "最大值"), ("var_risk", "VaR"), ("cvar_risk", "CVaR")];
            let mut raw: Vec<Vec<f64>> = Vec::new();
            for v in &vars {
                let mut row = Vec::new();
                for (mk, _) in keys.iter() {
                    let val = inner
                        .result
                        .as_ref()
                        .and_then(|r| r.rows.iter().find(|row| &row.variable == v && row.metric_key == *mk).and_then(|row| row.num))
                        .unwrap_or(0.0);
                    row.push(val);
                }
                raw.push(row);
            }
            let mut series = Vec::new();
            for (i, v) in vars.iter().enumerate() {
                let vals: Vec<f64> = raw[i]
                    .iter()
                    .enumerate()
                    .map(|(j, x)| {
                        let col: Vec<f64> = raw.iter().map(|r| r[j]).collect();
                        let lo = col.iter().cloned().fold(f64::INFINITY, f64::min);
                        let hi = col.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                        if hi > lo {
                            (x - lo) / (hi - lo)
                        } else {
                            0.5
                        }
                    })
                    .collect();
                series.push(ChartSeries { name: v.clone(), kind: "radar".into(), values: vals, axis: None, color_index: i, extra: None });
            }
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} 个变量 · 指标归一化", vars.len()),
                x: axis("", "category"),
                y: axis("归一化", "linear"),
                categories: Some(keys.iter().map(|k| k.1.to_string()).collect()),
                series,
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": vars.len()}),
                notes: Vec::new(),
            })
        }
        "combo" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let (cats, means) = metric_across(inner, "mean");
            let (_, stds) = metric_across(inner, "std");
            if cats.is_empty() {
                return Ok(empty_chart(kind, title_key, "没有可用指标"));
            }
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: "均值（柱）+ 标准差（线，右轴）".into(),
                x: axis("", "category"),
                y: axis("均值", "linear"),
                categories: Some(cats),
                series: vec![
                    ChartSeries { name: "均值".into(), kind: "bar".into(), values: means, axis: Some("left".into()), color_index: 0, extra: None },
                    ChartSeries { name: "标准差".into(), kind: "line".into(), values: stds, axis: Some("right".into()), color_index: 1, extra: None },
                ],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": 2}),
                notes: Vec::new(),
            })
        }
        "box" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            if external {
                let (name, vals) = fetch_samples(inner, req).unwrap_or_default();
                let arr = finite(&vals);
                if arr.is_empty() {
                    return Ok(empty_chart(kind, title_key, "所选变量没有有效数值"));
                }
                let mut s = arr.clone();
                s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let q1 = mathx::quantile_sorted(&s, 25.0);
                let med = mathx::quantile_sorted(&s, 50.0);
                let q3 = mathx::quantile_sorted(&s, 75.0);
                let iqr = q3 - q1;
                let lo_f = q1 - 1.5 * iqr;
                let hi_f = q3 + 1.5 * iqr;
                let outliers: Vec<f64> = s.iter().copied().filter(|v| *v < lo_f || *v > hi_f).take(50).collect();
                let wmin = s.iter().copied().filter(|v| *v >= lo_f).fold(f64::INFINITY, f64::min);
                let wmax = s.iter().copied().filter(|v| *v <= hi_f).fold(f64::NEG_INFINITY, f64::max);
                let five = serde_json::json!([{
                    "min": if wmin.is_finite() { wmin } else { s[0] }, "q1": q1, "med": med, "q3": q3,
                    "max": if wmax.is_finite() { wmax } else { s[s.len() - 1] }, "outliers": outliers
                }]);
                let mut meta = serde_json::json!({"n": 1});
                inject_stats(&mut meta, &arr);
                return Ok(ChartData {
                    kind: kind.to_string(),
                    title_key,
                    subtitle: format!("{} · 五数概括", name),
                    x: axis("", "category"),
                    y: axis("数值", "linear"),
                    categories: Some(vec![name]),
                    series: vec![ChartSeries { name: "分布".into(), kind: "box".into(), values: Vec::new(), axis: None, color_index: 0, extra: Some(serde_json::json!({"five": five})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta,
                    notes: Vec::new(),
                });
            }
            let r = inner.result.as_ref().unwrap();
            let mut cats = Vec::new();
            let mut five = Vec::new();
            for (name, vals) in &r.samples {
                let arr = finite(vals);
                if arr.is_empty() {
                    continue;
                }
                let mut s = arr.clone();
                s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let q1 = mathx::quantile_sorted(&s, 25.0);
                let med = mathx::quantile_sorted(&s, 50.0);
                let q3 = mathx::quantile_sorted(&s, 75.0);
                let iqr = q3 - q1;
                let lo_f = q1 - 1.5 * iqr;
                let hi_f = q3 + 1.5 * iqr;
                let outliers: Vec<f64> = s.iter().copied().filter(|v| *v < lo_f || *v > hi_f).take(50).collect();
                let wmin = s.iter().copied().filter(|v| *v >= lo_f).fold(f64::INFINITY, f64::min);
                let wmax = s.iter().copied().filter(|v| *v <= hi_f).fold(f64::NEG_INFINITY, f64::max);
                cats.push(name.clone());
                five.push(serde_json::json!({"min": if wmin.is_finite() { wmin } else { s[0] }, "q1": q1, "med": med, "q3": q3, "max": if wmax.is_finite() { wmax } else { s[s.len() - 1] }, "outliers": outliers}));
            }
            if cats.is_empty() {
                return Ok(empty_chart(kind, title_key, "没有可用样本"));
            }
            let stats_arr = fetch_samples(inner, req)
                .map(|(_, v)| finite(&v))
                .unwrap_or_else(|| r.samples.iter().flat_map(|(_, v)| finite(v)).collect());
            let mut meta = serde_json::json!({"n": 1});
            inject_stats(&mut meta, &stats_arr);
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} 个变量五数概括", cats.len()),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(cats),
                series: vec![ChartSeries { name: "分布".into(), kind: "box".into(), values: Vec::new(), axis: None, color_index: 0, extra: Some(serde_json::json!({"five": five})) }],
                matrix: None,
                refs: Vec::new(),
                meta,
                notes: Vec::new(),
            })
        }
        "heatmap" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let r = inner.result.as_ref().unwrap();
            let vars: Vec<String> = r.samples.iter().map(|(n, _)| n.clone()).collect();
            let k = vars.len();
            let mut arrs: Vec<Vec<f64>> = Vec::new();
            for v in &vars {
                arrs.push(r.samples.iter().find(|(n, _)| n == v).map(|(_, s)| finite(s)).unwrap_or_default());
            }
            let nmin = arrs.iter().map(|a| a.len()).min().unwrap_or(0);
            let mut matrix = vec![vec![0.0f64; k]; k];
            for i in 0..k {
                for j in 0..k {
                    if i == j {
                        matrix[i][j] = 1.0;
                        continue;
                    }
                    let a = &arrs[i];
                    let b = &arrs[j];
                    let m = nmin.min(a.len()).min(b.len());
                    let mut r_v = 0.0f64;
                    if m > 2 {
                        let xs: Vec<f64> = a[..m].to_vec();
                        let ys: Vec<f64> = b[..m].to_vec();
                        let mx = mathx::mean(&xs);
                        let my = mathx::mean(&ys);
                        let mut sxy = 0.0;
                        let mut sxx = 0.0;
                        let mut syy = 0.0;
                        for t in 0..m {
                            let dx = xs[t] - mx;
                            let dy = ys[t] - my;
                            sxy += dx * dy;
                            sxx += dx * dx;
                            syy += dy * dy;
                        }
                        if sxx > 0.0 && syy > 0.0 {
                            r_v = sxy / (sxx * syy).sqrt();
                        }
                    }
                    matrix[i][j] = r_v;
                }
            }
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} 个变量的 Pearson 相关矩阵", k),
                x: axis("", "category"),
                y: axis("", "category"),
                categories: Some(vars),
                series: Vec::new(),
                matrix: Some(matrix),
                refs: Vec::new(),
                meta: serde_json::json!({"n": k}),
                notes: Vec::new(),
            })
        }
        "waterfall" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
            let rows = metrics_for_variable(inner, &var);
            if rows.is_empty() {
                return Ok(empty_chart(kind, title_key, "该变量没有可用的指标"));
            }
            let cats: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.2).collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 指标瀑布", var),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(cats.clone()),
                series: vec![ChartSeries { name: var, kind: "waterfall".into(), values: vals, axis: None, color_index: 0, extra: Some(serde_json::json!({"total_index": cats.len().saturating_sub(1)})) }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": cats.len()}),
                notes: Vec::new(),
            })
        }
        "lollipop" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
            let rows = sort_metric_rows(metrics_for_variable(inner, &var), req.sort.as_deref().unwrap_or("none"));
            if rows.is_empty() {
                return Ok(empty_chart(kind, title_key, "该变量没有可用的指标"));
            }
            let cats: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.2).collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · {} 项指标 · 棒棒糖图", var, rows.len()),
                x: axis("数值", "linear"),
                y: axis("", "category"),
                categories: Some(cats),
                series: vec![ChartSeries { name: var, kind: "lollipop".into(), values: vals, axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": rows.len()}),
                notes: Vec::new(),
            })
        }
        "pareto" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
            let mut rows = metrics_for_variable(inner, &var);
            rows.retain(|r| r.2.is_finite());
            rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
            rows.truncate(12);
            if rows.is_empty() {
                return Ok(empty_chart(kind, title_key, "该变量没有可用的指标"));
            }
            let cats: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.2).collect();
            let total: f64 = vals.iter().map(|v| v.abs()).sum();
            let mut acc = 0.0;
            let cum: Vec<f64> = vals
                .iter()
                .map(|v| {
                    acc += v.abs();
                    if total > 0.0 { acc / total * 100.0 } else { 0.0 }
                })
                .collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 帕累托分析（Top {} 指标）", var, cats.len()),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(cats),
                series: vec![
                    ChartSeries { name: "数值".into(), kind: "bar".into(), values: vals, axis: Some("left".into()), color_index: 0, extra: None },
                    ChartSeries { name: "累计占比 %".into(), kind: "line".into(), values: cum, axis: Some("right".into()), color_index: 1, extra: None },
                ],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": rows.len(), "pareto": true}),
                notes: Vec::new(),
            })
        }
        "funnel" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
            let mut rows = metrics_for_variable(inner, &var);
            rows.retain(|r| r.2.is_finite() && r.2 > 0.0);
            rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
            rows.truncate(10);
            if rows.is_empty() {
                return Ok(empty_chart(kind, title_key, "该变量没有正值指标可用于漏斗图"));
            }
            let cats: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.2).collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 漏斗转化（{} 层）", var, cats.len()),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                meta: serde_json::json!({"n": cats.len()}),
                categories: Some(cats),
                series: vec![ChartSeries { name: var, kind: "funnel".into(), values: vals, axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                notes: Vec::new(),
            })
        }
        "treemap" => {
            if !has_result {
                return Ok(empty_chart(kind, title_key, "暂无结果，请先运行模拟"));
            }
            let (cats, vals) = metric_across(inner, "mean");
            let mut pairs: Vec<(String, f64)> = cats
                .into_iter()
                .zip(vals.into_iter())
                .filter(|(_, v)| v.is_finite() && v.abs() > 1e-12)
                .map(|(c, v)| (c, v.abs()))
                .collect();
            // Single-output runs: break the variable down by its metrics so the treemap stays informative.
            if pairs.len() < 2 {
                let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
                let mut from_metrics: Vec<(String, f64)> = metrics_for_variable(inner, &var)
                    .into_iter()
                    .filter(|(_, _, v)| v.is_finite() && v.abs() > 1e-12)
                    .map(|(_, l, v)| (l, v.abs()))
                    .collect();
                if !from_metrics.is_empty() {
                    from_metrics.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
                    from_metrics.truncate(14);
                    pairs = from_metrics;
                }
            }
            if pairs.is_empty() {
                return Ok(empty_chart(kind, title_key, "没有可用于矩形树图的数值"));
            }
            let (c, v): (Vec<String>, Vec<f64>) = pairs.into_iter().unzip();
            let k = c.len();
            let total: f64 = v.iter().sum();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: "各变量均值绝对值占比（矩形树图）".into(),
                x: axis("", "category"),
                y: axis("数值", "linear"),
                categories: Some(c),
                series: vec![ChartSeries { name: "均值".into(), kind: "treemap".into(), values: v, axis: None, color_index: 0, extra: None }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": k, "total": total}),
                notes: Vec::new(),
            })
        }
        "candlestick" => {
            let (name, vals) = match fetch_samples(inner, req) {
                Some(v) => v,
                None => return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟")),
            };
            let arr = finite(&vals);
            if arr.len() < 4 {
                return Ok(empty_chart(kind, title_key, "样本不足，无法绘制 K 线图"));
            }
            let bars = (arr.len() / 4).clamp(4, 24).min(arr.len());
            let chunk = arr.len() / bars;
            let mut cats = Vec::with_capacity(bars);
            let mut o = Vec::with_capacity(bars);
            let mut h = Vec::with_capacity(bars);
            let mut l = Vec::with_capacity(bars);
            let mut c = Vec::with_capacity(bars);
            for b in 0..bars {
                let start = b * chunk;
                let end = if b == bars - 1 { arr.len() } else { (b + 1) * chunk };
                let seg = &arr[start..end.max(start + 1)];
                let first = seg[0];
                let last = seg[seg.len() - 1];
                let hi = seg.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let lo = seg.iter().cloned().fold(f64::INFINITY, f64::min);
                cats.push(format!("T{}", b + 1));
                o.push(first);
                h.push(hi);
                l.push(lo);
                c.push(last);
            }
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · {} 根 K 线（按样本序列分段 OHLC）", name, bars),
                x: axis("", "category"),
                y: axis(&name, "linear"),
                categories: Some(cats),
                series: vec![ChartSeries {
                    name: name.clone(),
                    kind: "candlestick".into(),
                    values: c.clone(),
                    axis: None,
                    color_index: 0,
                    extra: Some(serde_json::json!({"o": o, "h": h, "l": l, "c": c})),
                }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": arr.len(), "bars": bars}),
                notes: Vec::new(),
            })
        }
        "qq" => {
            let (name, vals) = match fetch_samples(inner, req) {
                Some(v) => v,
                None => return Ok(empty_chart(kind, title_key, "暂无样本数据，请先运行模拟")),
            };
            let arr = finite(&vals);
            if arr.len() < 3 {
                return Ok(empty_chart(kind, title_key, "样本不足，无法绘制 Q-Q 图"));
            }
            let mut sorted = arr.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let pts = sorted.len().min(160);
            let mut zs = Vec::with_capacity(pts);
            let mut ys = Vec::with_capacity(pts);
            for i in 0..pts {
                let p = (i as f64 + 0.5) / pts as f64;
                zs.push(mathx::norm_ppf(p));
                ys.push(mathx::quantile_sorted(&sorted, p * 100.0));
            }
            // quartile reference line
            let z1 = mathx::norm_ppf(0.25);
            let z3 = mathx::norm_ppf(0.75);
            let q1 = mathx::quantile_sorted(&sorted, 25.0);
            let q3 = mathx::quantile_sorted(&sorted, 75.0);
            let slope = if (z3 - z1).abs() > 1e-12 { (q3 - q1) / (z3 - z1) } else { 0.0 };
            let intercept = q1 - slope * z1;
            let mut meta = serde_json::json!({"n": sorted.len(), "points": pts});
            inject_stats(&mut meta, &arr);
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 正态 Q-Q 图（n={}，显示 {} 个分位点）", name, sorted.len(), pts),
                x: axis("标准正态理论分位", "linear"),
                y: axis("样本分位", "linear"),
                categories: None,
                series: vec![ChartSeries {
                    name: name.clone(),
                    kind: "scatter".into(),
                    values: zs,
                    axis: None,
                    color_index: 0,
                    extra: Some(serde_json::json!({"lo": ys, "line": {"slope": slope, "intercept": intercept}})),
                }],
                matrix: None,
                refs: Vec::new(),
                meta,
                notes: Vec::new(),
            })
        }
        "fan" => {
            let conv = match &inner.result {
                Some(r) if !r.conv.is_empty() => {
                    let want = req.variable.clone().filter(|v| !v.is_empty());
                    r.conv.iter().find(|c| Some(&c.variable) == want.as_ref()).cloned().unwrap_or_else(|| r.conv[0].clone())
                }
                _ => return Ok(empty_chart(kind, title_key, "暂无收敛数据，请先运行模拟")),
            };
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 均值收敛带（±1.96·SE）", conv.variable),
                x: ChartAxis { label: "样本量 n".into(), kind: "linear".into(), min: None, max: None, log: false, ticks: None },
                y: axis(&conv.variable, "linear"),
                categories: None,
                series: vec![ChartSeries {
                    name: "均值".into(),
                    kind: "range".into(),
                    values: conv.series.mean.clone(),
                    axis: None,
                    color_index: 0,
                    extra: Some(serde_json::json!({"x": conv.series.points, "lo": conv.series.lo, "hi": conv.series.hi})),
                }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": conv.n, "points": conv.series.points.len()}),
                notes: Vec::new(),
            })
        }
        "tornado" => {
            let s = match inner.result.as_ref().and_then(|r| r.sens.clone()) {
                Some(s) => s,
                None => return Ok(empty_chart(kind, title_key, "敏感性分析仅在公式/算法模式且输入≥2 时可用")),
            };
            let mut rows = s.rows.clone();
            rows.sort_by(|a, b| b.rho.map(|v| v.abs()).unwrap_or(-1.0).partial_cmp(&a.rho.map(|v| v.abs()).unwrap_or(-1.0)).unwrap_or(std::cmp::Ordering::Equal));
            let cats: Vec<String> = rows.iter().map(|r| r.input.clone()).collect();
            let vals: Vec<f64> = rows.iter().map(|r| r.rho.unwrap_or(0.0)).collect();
            let srcs: Vec<f64> = rows.iter().map(|r| r.src.unwrap_or(0.0)).collect();
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("输出：{} · Spearman ρ", s.output),
                x: axis("", "category"),
                y: axis("相关系数", "linear"),
                categories: Some(cats.clone()),
                series: vec![ChartSeries { name: "Spearman ρ".into(), kind: "waterfall".into(), values: vals, axis: None, color_index: 0, extra: Some(serde_json::json!({"src": srcs, "total_index": null, "tornado": true})) }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": cats.len(), "r2": s.r2}),
                notes: Vec::new(),
            })
        }
        "convergence" => {
            let conv = match &inner.result {
                Some(r) if !r.conv.is_empty() => {
                    let want = req.variable.clone().filter(|v| !v.is_empty());
                    r.conv.iter().find(|c| Some(&c.variable) == want.as_ref()).cloned().unwrap_or_else(|| r.conv[0].clone())
                }
                _ => return Ok(empty_chart(kind, title_key, "暂无收敛数据，请先运行模拟")),
            };
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 标准误与相对精度", conv.variable),
                x: axis("样本量 n", "linear"),
                y: axis("标准误", "linear"),
                categories: None,
                series: vec![
                    ChartSeries { name: "标准误".into(), kind: "line".into(), values: conv.series.mc_se.clone(), axis: Some("left".into()), color_index: 0, extra: Some(serde_json::json!({"x": conv.series.points})) },
                    ChartSeries { name: "相对精度 %".into(), kind: "line".into(), values: conv.series.rel.clone(), axis: Some("right".into()), color_index: 1, extra: Some(serde_json::json!({"x": conv.series.points})) },
                ],
                matrix: None,
                refs: vec![ChartRef { kind: "target".into(), value: conv.target_rel_pct, label: format!("目标精度 {}%", conv.target_rel_pct) }],
                meta: serde_json::json!({"n": conv.n, "points": conv.series.points.len()}),
                notes: Vec::new(),
            })
        }
        "gauge" => {
            let conv = match &inner.result {
                Some(r) if !r.conv.is_empty() => {
                    let want = req.variable.clone().filter(|v| !v.is_empty());
                    r.conv.iter().find(|c| Some(&c.variable) == want.as_ref()).cloned().unwrap_or_else(|| r.conv[0].clone())
                }
                _ => return Ok(empty_chart(kind, title_key, "暂无收敛数据，请先运行模拟")),
            };
            let target = conv.target_rel_pct.max(1e-9);
            let rel = if conv.rel_precision_pct.is_finite() { conv.rel_precision_pct } else { f64::INFINITY };
            let pct = if conv.reached { 100.0 } else if rel.is_finite() && rel > 0.0 { (target / rel * 100.0).clamp(0.0, 100.0) } else { 0.0 };
            Ok(ChartData {
                kind: kind.to_string(),
                title_key,
                subtitle: format!("{} · 目标精度 {}% · 当前相对精度 {}%", conv.variable, target, if rel.is_finite() { format!("{:.3}", rel) } else { "∞".into() }),
                x: axis("", "linear"),
                y: axis("达成度 %", "linear"),
                categories: None,
                series: vec![ChartSeries {
                    name: "精度达成度".into(),
                    kind: "gauge".into(),
                    values: vec![pct],
                    axis: None,
                    color_index: 0,
                    extra: Some(serde_json::json!({"value": if rel.is_finite() { rel } else { 0.0 }, "target": target, "reached": conv.reached, "progress": pct})),
                }],
                matrix: None,
                refs: Vec::new(),
                meta: serde_json::json!({"n": conv.n, "points": conv.series.points.len()}),
                notes: Vec::new(),
            })
        }
        other => {
            if needs_result && !has_result {
                return Ok(empty_chart(other, title_key, "暂无结果，请先运行模拟"));
            }
            Err(AppError::validation(format!("不支持的图表类型：{}", other)))
        }
    }
}
