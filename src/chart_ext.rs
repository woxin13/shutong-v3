//! V3.3 chart builders: algorithm-aware analytics charts (density, violin, ridgeline,
//! error bars, stacked area, rose, dumbbell, bullet, hexbin, contour, correlation matrix,
//! spectrum, scalogram, ROC, residual, P-P) — all numbers computed in Rust.

use crate::error::AppResult;
use crate::mathx;
use crate::model::*;
use crate::state::{AppInner, RunResult};
use std::collections::BTreeMap;
use std::f64::consts::PI;

pub const NEW_TYPES: [&str; 16] = [
    "density", "pp", "violin", "ridgeline", "errorbar", "stackarea", "rose", "dumbbell", "bullet", "hexbin", "contour",
    "corr", "spectrum", "scalogram", "roc", "residual",
];

fn ax(label: &str, kind: &str) -> ChartAxis {
    ChartAxis { label: label.to_string(), kind: kind.to_string(), min: None, max: None, log: false, ticks: None }
}

fn finite(v: &[f64]) -> Vec<f64> {
    v.iter().copied().filter(|x| x.is_finite()).collect()
}

fn sorted_finite(v: &[f64]) -> Vec<f64> {
    let mut a = finite(v);
    a.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    a
}

fn note(chart: &str, msg: &str) -> ChartData {
    ChartData {
        kind: chart.to_string(),
        title_key: format!("chart.t.{}", chart),
        subtitle: String::new(),
        x: ax("", "linear"),
        y: ax("", "linear"),
        categories: None,
        series: Vec::new(),
        matrix: None,
        refs: Vec::new(),
        meta: serde_json::json!({}),
        notes: vec![KeyMsg::new("chart_empty", msg)],
    }
}

fn result_vars(inner: &AppInner) -> Vec<String> {
    inner.result.as_ref().map(|r| r.variables.clone()).unwrap_or_default()
}

fn pick_data(inner: &AppInner, req: &ChartRequest) -> Option<(String, Vec<f64>)> {
    // V4.0: explicit values (CSV import) take priority over AppState.
    if let Some(v) = req.values.as_ref() {
        if !v.is_empty() {
            return Some(("CSV".into(), finite(v)));
        }
    }
    let r = inner.result.as_ref()?;
    if req.source == "column" {
        let name = req.column.clone().or_else(|| req.variable.clone()).filter(|v| !v.is_empty())?;
        let ds = inner.active_dataset()?;
        let col = ds.columns.iter().find(|c| c.name == name)?;
        return Some((col.name.clone(), finite(&col.num)));
    }
    let name = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| r.variables.first().cloned()).unwrap_or_default();
    if let Some((n, s)) = r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == &name) {
        return Some((n.clone(), finite(s)));
    }
    r.outputs.first().or_else(|| r.samples.first()).map(|(n, s)| (n.clone(), finite(s)))
}

fn pick_two(inner: &AppInner, req: &ChartRequest) -> Option<(String, Vec<f64>, String, Vec<f64>)> {
    let r = inner.result.as_ref()?;
    let (n1, v1) = pick_data(inner, req)?;
    let n2 = req.x_variable.clone().filter(|v| !v.is_empty()).or_else(|| {
        if let Some((n, _s)) = r.samples.iter().find(|(n, s)| *n != n1 && finite(s).len() > 2) {
            Some(n.clone())
        } else if let Some((n, _s)) = r.outputs.iter().find(|(n, s)| *n != n1 && finite(s).len() > 2) {
            Some(n.clone())
        } else {
            None
        }
    });
    if let Some(name2) = n2 {
        if let Some((n, s)) = r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == &name2) {
            return Some((n1, v1, n.clone(), finite(s)));
        }
    }
    // fallback: lag-1 scatter of the same series
    if v1.len() > 8 {
        let x = v1[..v1.len() - 1].to_vec();
        let y = v1[1..].to_vec();
        return Some((format!("{} (t)", n1), x, format!("{} (t+1)", n1), y));
    }
    None
}

fn kde1(arr: &[f64], grid_n: usize) -> (Vec<f64>, Vec<f64>, f64) {
    let n = arr.len() as f64;
    let sd = mathx::std_dev(arr, 1).max(1e-9);
    let h = (1.06 * sd * n.powf(-0.2)).max(1e-9);
    let lo = arr.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = arr.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let xs = mathx::linspace(lo - 3.0 * h, hi + 3.0 * h, grid_n.max(8));
    let ys = xs.iter().map(|&x| arr.iter().map(|&v| mathx::norm_pdf((x - v) / h)).sum::<f64>() / (n * h)).collect();
    (xs, ys, h)
}

fn emp_cdf(sorted: &[f64], q: f64) -> f64 {
    let n = sorted.len();
    if n == 0 {
        return 0.0;
    }
    let mut lo = 0usize;
    let mut hi = n;
    while lo < hi {
        let mid = (lo + hi) / 2;
        if sorted[mid] <= q {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo as f64 / n as f64
}

fn spectrum_mag(x: &[f64]) -> (Vec<f64>, usize) {
    let n = x.len().max(2).next_power_of_two();
    let mut re = vec![0.0; n];
    let mut im = vec![0.0; n];
    for (i, v) in x.iter().enumerate().take(n) {
        re[i] = *v;
    }
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        let (wr, wi) = (ang.cos(), ang.sin());
        let mut i = 0usize;
        while i < n {
            let (mut cr, mut ci) = (1.0f64, 0.0f64);
            for k in 0..len / 2 {
                let ar = re[i + k];
                let ai = im[i + k];
                let br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                let bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                re[i + k] = ar + br;
                im[i + k] = ai + bi;
                re[i + k + len / 2] = ar - br;
                im[i + k + len / 2] = ai - bi;
                let ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
            i += len;
        }
        len <<= 1;
    }
    let half = n / 2 + 1;
    let mags = (0..half).map(|k| (re[k] * re[k] + im[k] * im[k]).sqrt() / n as f64).collect();
    (mags, n)
}

fn cwt_morlet(arr: &[f64], rows: usize, cols: usize) -> (Vec<Vec<f64>>, f64) {
    let t = arr.len().min(cols);
    let mean = mathx::mean(&arr[..t]);
    let smax = (t as f64 / 4.0).max(4.0);
    let mut scales = Vec::with_capacity(rows);
    for r in 0..rows {
        let f = r as f64 / (rows.max(2) - 1) as f64;
        scales.push(smax.powf(f));
    }
    let mut matrix = vec![vec![0.0; t]; rows];
    let mut vmax = 0.0f64;
    for (r, &s) in scales.iter().enumerate() {
        let half = (3.0 * s).ceil() as isize;
        let norm = 1.0 / s.sqrt();
        for i in 0..t {
            let lo = (i as isize - half).max(0) as usize;
            let hi = (i as isize + half).min((t - 1) as isize) as usize;
            let mut acc = 0.0;
            for k in lo..=hi {
                let u = (k as f64 - i as f64) / s;
                acc += (arr[k] - mean) * (5.0 * u).cos() * (-0.5 * u * u).exp();
            }
            let v = acc * norm;
            matrix[r][i] = v;
            vmax = vmax.max(v.abs());
        }
    }
    (matrix, vmax.max(1e-12))
}

fn pearson(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len());
    if n < 3 {
        return 0.0;
    }
    let (ma, mb) = (mathx::mean(&a[..n]), mathx::mean(&b[..n]));
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let dx = a[i] - ma;
        let dy = b[i] - mb;
        sxy += dx * dy;
        sxx += dx * dx;
        syy += dy * dy;
    }
    if sxx > 1e-12 && syy > 1e-12 {
        sxy / (sxx * syy).sqrt()
    } else {
        0.0
    }
}

fn hex_round(q: f64, r: f64) -> (i32, i32) {
    let x = q;
    let z = r;
    let y = -x - z;
    let (mut rx, mut ry, mut rz) = (x.round(), y.round(), z.round());
    let (dx, dy, dz) = ((rx - x).abs(), (ry - y).abs(), (rz - z).abs());
    if dx > dy && dx > dz {
        rx = -ry - rz;
    } else if dy > dz {
        ry = -rx - rz;
    } else {
        rz = -rx - ry;
    }
    let _ = ry;
    (rx as i32, rz as i32)
}

pub fn build(inner: &AppInner, req: &ChartRequest, kind: &str, title_key: &str, has_result: bool) -> Option<AppResult<ChartData>> {
    if !NEW_TYPES.contains(&kind) {
        return None;
    }
    let out = (|| -> AppResult<ChartData> {
        if !has_result {
            return Ok(note(kind, "暂无结果，请先运行模拟"));
        }
        let external = crate::chart::has_external_values(req);
        // V4.0: CSV-imported values can feed distribution charts even without a main-window run.
        let empty_result = RunResult {
            meta: RunMeta::default(), variables: Vec::new(), samples: Vec::new(), outputs: Vec::new(),
            rows: Vec::new(), kpis: Vec::new(), mini_hist: BTreeMap::new(), sens: None, conv: Vec::new(),
            dist_source: String::new(), warnings: Vec::new(), algo_metrics: Vec::new(),
        };
        let r = match inner.result.as_ref() {
            Some(r) => r,
            None if external => &empty_result,
            None => return Ok(note(kind, "暂无结果，请先运行模拟")),
        };
        let ext_samples: Vec<(String, Vec<f64>)> = if external {
            vec![("CSV".into(), crate::chart::fetch_samples(inner, req, kind).map(|(_, v)| v).unwrap_or_default())]
        } else {
            Vec::new()
        };
        let tk = title_key.to_string();
        let res = match kind {
            "density" => {
                let (name, arr) = match pick_data(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "暂无样本数据，请先运行模拟")),
                };
                if arr.len() < 4 {
                    return Ok(note(kind, "样本不足，无法估计核密度"));
                }
                let sample: Vec<f64> = if arr.len() > 1200 {
                    let step = arr.len() as f64 / 1200.0;
                    (0..1200).map(|i| arr[(i as f64 * step) as usize]).collect()
                } else {
                    arr.clone()
                };
                let (xs, ys, h) = kde1(&sample, 140);
                let mode_x = {
                    let mut bi = 0usize;
                    for i in 1..ys.len() {
                        if ys[i] > ys[bi] {
                            bi = i;
                        }
                    }
                    xs[bi]
                };
                let mut meta = serde_json::json!({"n": arr.len(), "bw": h});
                crate::chart::inject_stats(&mut meta, &arr);
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} · 高斯核密度（n={}，带宽 h={:.4}）", name, arr.len(), h),
                    x: ax(&name, "linear"),
                    y: ax("概率密度", "linear"),
                    categories: None,
                    series: vec![ChartSeries {
                        name: format!("{} 密度", name),
                        kind: "line".into(),
                        values: ys,
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"xvals": xs, "fill": true, "mode": mode_x})),
                    }],
                    matrix: None,
                    refs: vec![ChartRef { kind: "mode".into(), value: mode_x, label: format!("众数 {:.3}", mode_x) }],
                    meta,
                    notes: Vec::new(),
                }
            }
            "pp" => {
                let (name, arr) = match pick_data(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "暂无样本数据，请先运行模拟")),
                };
                if arr.len() < 4 {
                    return Ok(note(kind, "样本不足，无法绘制 P-P 图"));
                }
                let mut sorted = arr.clone();
                sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let mean = mathx::mean(&arr);
                let sd = mathx::std_dev(&arr, 1).max(1e-12);
                let pts = sorted.len().min(160);
                let (mut theo, mut emp) = (Vec::with_capacity(pts), Vec::with_capacity(pts));
                for i in 0..pts {
                    let pos = if pts == 1 { 0 } else { (i as f64 * (sorted.len() - 1) as f64 / (pts - 1) as f64).round() as usize };
                    let q = sorted[pos.min(sorted.len() - 1)];
                    theo.push(mathx::norm_cdf((q - mean) / sd).clamp(1e-6, 1.0 - 1e-6));
                    emp.push(emp_cdf(&sorted, q).clamp(1e-6, 1.0 - 1e-6));
                }
                let mut meta = serde_json::json!({"n": sorted.len(), "points": pts});
                crate::chart::inject_stats(&mut meta, &sorted);
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} · 正态 P-P 图（n={}，标准化后 μ={:.3} σ={:.3}）", name, sorted.len(), mean, sd),
                    x: ax("理论累积概率", "linear"),
                    y: ax("经验累积概率", "linear"),
                    categories: None,
                    series: vec![ChartSeries {
                        name: name.clone(),
                        kind: "scatter".into(),
                        values: theo,
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"lo": emp, "diag": true})),
                    }],
                    matrix: None,
                    refs: Vec::new(),
                    meta,
                    notes: Vec::new(),
                }
            }
            "violin" => {
                let vars: Vec<(String, Vec<f64>)> = if external {
                    ext_samples.iter().filter(|(_, s)| finite(s).len() >= 4).take(8).cloned().collect()
                } else {
                    r.samples.iter().filter(|(_, s)| finite(s).len() >= 4).take(8).map(|(n, s)| (n.clone(), finite(s))).collect()
                };
                if vars.is_empty() {
                    return Ok(note(kind, "没有可用于小提琴图的样本"));
                }
                let mut cats = Vec::new();
                let mut violins = Vec::new();
                for (name, arr) in &vars {
                    let sample: Vec<f64> = if arr.len() > 1200 {
                        let step = arr.len() as f64 / 1200.0;
                        (0..1200).map(|i| arr[(i as f64 * step) as usize]).collect()
                    } else {
                        arr.clone()
                    };
                    let (xs, ys, _h) = kde1(&sample, 40);
                    let mx = ys.iter().cloned().fold(1e-12f64, f64::max);
                    let w: Vec<f64> = ys.iter().map(|v| (v / mx).clamp(0.02, 1.0)).collect();
                    cats.push(name.clone());
                    violins.push(serde_json::json!({
                        "name": name, "y": xs, "w": w,
                        "lo": sample.iter().cloned().fold(f64::INFINITY, f64::min),
                        "hi": sample.iter().cloned().fold(f64::NEG_INFINITY, f64::max),
                        "med": mathx::quantile_sorted(&sorted_finite(&sample), 50.0),
                        "q1": mathx::quantile_sorted(&sorted_finite(&sample), 25.0),
                        "q3": mathx::quantile_sorted(&sorted_finite(&sample), 75.0),
                        "n": arr.len(),
                    }));
                }
                let ncat = cats.len();
                let nviol = violins.len();
                let stats_arr: Vec<f64> = vars.iter().flat_map(|(_, v)| finite(v)).collect();
                let mut meta = serde_json::json!({"n": ncat, "violins": nviol});
                crate::chart::inject_stats(&mut meta, &stats_arr);
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的核密度小提琴图", ncat),
                    x: ax("", "category"),
                    y: ax("数值", "linear"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: "分布".into(), kind: "violin".into(), values: Vec::new(), axis: None, color_index: 0, extra: Some(serde_json::json!({"violins": violins})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta,
                    notes: Vec::new(),
                }
            }
            "ridgeline" => {
                let vars: Vec<(String, Vec<f64>)> = if external {
                    ext_samples.iter().filter(|(_, s)| finite(s).len() >= 4).take(8).cloned().collect()
                } else {
                    r.samples.iter().filter(|(_, s)| finite(s).len() >= 4).take(8).map(|(n, s)| (n.clone(), finite(s))).collect()
                };
                if vars.is_empty() {
                    return Ok(note(kind, "没有可用于山脊图的样本"));
                }
                let mut cats = Vec::new();
                let mut ridges = Vec::new();
                let mut lo_g = f64::INFINITY;
                let mut hi_g = f64::NEG_INFINITY;
                for (name, arr) in &vars {
                    let sample: Vec<f64> = if arr.len() > 1000 {
                        let step = arr.len() as f64 / 1000.0;
                        (0..1000).map(|i| arr[(i as f64 * step) as usize]).collect()
                    } else {
                        arr.clone()
                    };
                    let (xs, ys, _h) = kde1(&sample, 48);
                    let mx = ys.iter().cloned().fold(1e-12f64, f64::max);
                    let y: Vec<f64> = ys.iter().map(|v| v / mx).collect();
                    lo_g = lo_g.min(xs[0]);
                    hi_g = hi_g.max(xs[xs.len() - 1]);
                    cats.push(name.clone());
                    ridges.push(serde_json::json!({"name": name, "x": xs, "y": y}));
                }
                let nridge = ridges.len();
                let ncat = cats.len();
                let stats_arr: Vec<f64> = vars.iter().flat_map(|(_, v)| finite(v)).collect();
                let mut meta = serde_json::json!({"n": nridge, "lo": lo_g, "hi": hi_g});
                crate::chart::inject_stats(&mut meta, &stats_arr);
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的山脊密度图（错位叠加）", ncat),
                    x: ax("数值", "linear"),
                    y: ax("", "category"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: "密度".into(), kind: "ridgeline".into(), values: Vec::new(), axis: None, color_index: 0, extra: Some(serde_json::json!({"ridges": ridges, "lo": lo_g, "hi": hi_g})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta,
                    notes: Vec::new(),
                }
            }
            "errorbar" => {
                let vars = result_vars(inner);
                let mut cats = Vec::new();
                let mut means = Vec::new();
                let mut lo = Vec::new();
                let mut hi = Vec::new();
                for v in &vars {
                    if let Some((_, vals)) = r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == v) {
                        let arr = finite(vals);
                        if arr.len() < 2 {
                            continue;
                        }
                        let m = mathx::mean(&arr);
                        let se = mathx::std_dev(&arr, 1) / (arr.len() as f64).sqrt();
                        cats.push(v.clone());
                        means.push(m);
                        lo.push(m - 1.96 * se);
                        hi.push(m + 1.96 * se);
                    }
                }
                if cats.is_empty() {
                    return Ok(note(kind, "没有可用于误差棒的变量"));
                }
                let ncat = cats.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的均值与 95% 置信区间（μ ± 1.96·SE）", ncat),
                    x: ax("", "category"),
                    y: ax("数值", "linear"),
                    categories: Some(cats),
                    series: vec![ChartSeries {
                        name: "均值 ± 95% CI".into(),
                        kind: "errorbar".into(),
                        values: means,
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"lo": lo, "hi": hi})),
                    }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": ncat}),
                    notes: Vec::new(),
                }
            }
            "stackarea" => {
                let vars: Vec<(String, Vec<f64>)> = r.samples.iter().filter(|(_, s)| finite(s).len() >= 2).take(6).map(|(n, s)| (n.clone(), finite(s))).collect();
                if vars.is_empty() {
                    return Ok(note(kind, "没有可用于堆叠面积图的样本"));
                }
                let m = vars.iter().map(|(_, v)| v.len()).min().unwrap_or(0);
                let step = (m as f64 / 160.0).max(1.0);
                let idxs: Vec<usize> = (0..m).step_by(step.max(1.0) as usize).collect();
                let xs: Vec<f64> = idxs.iter().map(|i| (*i + 1) as f64).collect();
                let series: Vec<ChartSeries> = vars
                    .iter()
                    .enumerate()
                    .map(|(si, (name, vals))| {
                        let v: Vec<f64> = idxs.iter().map(|i| vals[*i]).collect();
                        ChartSeries { name: name.clone(), kind: "area".into(), values: v, axis: None, color_index: si, extra: Some(serde_json::json!({"xvals": xs})) }
                    })
                    .collect();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个输入变量样本序列堆叠面积（{} 点）", vars.len(), xs.len()),
                    x: ax("样本序号", "linear"),
                    y: ax("数值", "linear"),
                    categories: None,
                    series,
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": m, "points": xs.len(), "stacked": true}),
                    notes: Vec::new(),
                }
            }
            "rose" => {
                let var = req.variable.clone().filter(|v| !v.is_empty()).or_else(|| result_vars(inner).first().cloned()).unwrap_or_default();
                let mut rows: Vec<(String, f64)> = r
                    .rows
                    .iter()
                    .filter(|row| row.variable == var)
                    .filter_map(|row| row.num.map(|v| (row.label.clone(), v)))
                    .filter(|(_, v)| v.is_finite() && v.abs() > 1e-12)
                    .collect();
                rows.sort_by(|a, b| b.1.abs().partial_cmp(&a.1.abs()).unwrap_or(std::cmp::Ordering::Equal));
                rows.truncate(12);
                if rows.is_empty() {
                    return Ok(note(kind, "该变量没有可用于玫瑰图的指标"));
                }
                let cats: Vec<String> = rows.iter().map(|x| x.0.clone()).collect();
                let vals: Vec<f64> = rows.iter().map(|x| x.1.abs()).collect();
                let ncat = cats.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} · 指标绝对值南丁格尔玫瑰图（{} 项）", var, ncat),
                    x: ax("", "category"),
                    y: ax("数值", "linear"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: var, kind: "rose".into(), values: vals, axis: None, color_index: 0, extra: None }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": ncat}),
                    notes: Vec::new(),
                }
            }
            "dumbbell" => {
                let vars = result_vars(inner);
                let (mut cats, mut lo, mut hi, mut med) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
                for v in &vars {
                    if let Some((_, vals)) = r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == v) {
                        let s = sorted_finite(vals);
                        if s.len() < 4 {
                            continue;
                        }
                        cats.push(v.clone());
                        lo.push(mathx::quantile_sorted(&s, 5.0));
                        hi.push(mathx::quantile_sorted(&s, 95.0));
                        med.push(mathx::quantile_sorted(&s, 50.0));
                    }
                }
                if cats.is_empty() {
                    return Ok(note(kind, "没有可用于哑铃图的变量"));
                }
                let ncat = cats.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的 P5–P95 区间（点=中位数）", ncat),
                    x: ax("数值", "linear"),
                    y: ax("", "category"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: "P5–P95".into(), kind: "dumbbell".into(), values: med, axis: None, color_index: 0, extra: Some(serde_json::json!({"lo": lo, "hi": hi})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": ncat}),
                    notes: Vec::new(),
                }
            }
            "bullet" => {
                let vars = result_vars(inner);
                let (mut cats, mut means, mut ranges, mut targets) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
                for v in &vars {
                    if let Some((_, vals)) = r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == v) {
                        let s = sorted_finite(vals);
                        if s.len() < 4 {
                            continue;
                        }
                        cats.push(v.clone());
                        means.push(mathx::mean(&s));
                        let q1 = mathx::quantile_sorted(&s, 25.0);
                        let q3 = mathx::quantile_sorted(&s, 75.0);
                        ranges.push(serde_json::json!([[s[0], q1], [q1, q3], [q3, s[s.len() - 1]]]));
                        targets.push(mathx::quantile_sorted(&s, 95.0));
                    }
                }
                if cats.is_empty() {
                    return Ok(note(kind, "没有可用于子弹图的变量"));
                }
                let ncat = cats.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的子弹图（柱=均值，标线=P95，底色=四分位区间）", ncat),
                    x: ax("数值", "linear"),
                    y: ax("", "category"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: "均值".into(), kind: "bullet".into(), values: means, axis: None, color_index: 0, extra: Some(serde_json::json!({"ranges": ranges, "targets": targets})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": ncat}),
                    notes: Vec::new(),
                }
            }
            "hexbin" => {
                let (n1, v1, n2, v2) = match pick_two(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "六边形分箱需要 2 个数值变量")),
                };
                let m = v1.len().min(v2.len());
                if m < 8 {
                    return Ok(note(kind, "样本不足，无法绘制六边形分箱图"));
                }
                let step = (m as f64 / 12000.0).max(1.0) as usize;
                let (mut xmin, mut xmax, mut ymin, mut ymax) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
                let mut pts: Vec<(f64, f64)> = Vec::new();
                for i in (0..m).step_by(step) {
                    let (x, y) = (v1[i], v2[i]);
                    xmin = xmin.min(x);
                    xmax = xmax.max(x);
                    ymin = ymin.min(y);
                    ymax = ymax.max(y);
                    pts.push((x, y));
                }
                if !(xmax > xmin) || !(ymax > ymin) {
                    return Ok(note(kind, "变量取值过窄，无法分箱"));
                }
                let nx_target = 22.0f64;
                let s = ((xmax - xmin) / nx_target).max((ymax - ymin) / nx_target / 1.8).max(1e-9);
                let (padx, pady) = (s * 2.0, s * 2.0);
                let mut bins: BTreeMap<(i32, i32), usize> = BTreeMap::new();
                let sq3 = 3.0f64.sqrt();
                for &(x, y) in &pts {
                    let xx = x - xmin + padx;
                    let yy = y - ymin + pady;
                    let q = (sq3 / 3.0 * xx - yy / 3.0) / s;
                    let rr = (2.0 / 3.0 * yy) / s;
                    let (hq, hr) = hex_round(q, rr);
                    *bins.entry((hq, hr)).or_insert(0) += 1;
                }
                let mut cx = Vec::new();
                let mut cy = Vec::new();
                let mut counts = Vec::new();
                let mut vmax = 0usize;
                for ((hq, hr), c) in bins {
                    let center_x = xmin - padx + s * sq3 * (hq as f64 + hr as f64 / 2.0);
                    let center_y = ymin - pady + 1.5 * s * hr as f64;
                    cx.push(center_x);
                    cy.push(center_y);
                    counts.push(c);
                    vmax = vmax.max(c);
                }
                // lattice centres reconstructed from rounded axial coordinates keep tiling regular if consistent;
                let nbins = cx.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} × {} · 六边形分箱（{} 点，{} 个非空箱）", n1, n2, pts.len(), nbins),
                    x: ax(&n1, "linear"),
                    y: ax(&n2, "linear"),
                    categories: None,
                    series: vec![ChartSeries {
                        name: "样本计数".into(),
                        kind: "hexbin".into(),
                        values: counts.iter().map(|c| *c as f64).collect(),
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"cx": cx, "cy": cy, "size_x": s * (xmax - xmin).max(1e-9), "s": s, "vmax": vmax})),
                    }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": pts.len(), "bins": nbins, "vmax": vmax}),
                    notes: Vec::new(),
                }
            }
            "contour" => {
                let (n1, v1, n2, v2) = match pick_two(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "二维密度等高线需要 2 个数值变量")),
                };
                let m = v1.len().min(v2.len());
                if m < 20 {
                    return Ok(note(kind, "样本不足，无法估计二维密度"));
                }
                let take = 600usize.min(m);
                let stepf = m as f64 / take as f64;
                let pts: Vec<(f64, f64)> = (0..take).map(|i| (v1[(i as f64 * stepf) as usize], v2[(i as f64 * stepf) as usize])).collect();
                let (mut xmin, mut xmax, mut ymin, mut ymax) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
                for &(x, y) in &pts {
                    xmin = xmin.min(x);
                    xmax = xmax.max(x);
                    ymin = ymin.min(y);
                    ymax = ymax.max(y);
                }
                if !(xmax > xmin) || !(ymax > ymin) {
                    return Ok(note(kind, "变量取值过窄，无法绘制等高线"));
                }
                let (nx, ny) = (34usize, 26usize);
                let hx = (1.06 * mathx::std_dev(&v1, 1) * (m as f64).powf(-0.2)).max((xmax - xmin) * 0.02);
                let hy = (1.06 * mathx::std_dev(&v2, 1) * (m as f64).powf(-0.2)).max((ymax - ymin) * 0.02);
                let xpad = (xmax - xmin) * 0.04;
                let ypad = (ymax - ymin) * 0.04;
                let (x0, x1) = (xmin - xpad, xmax + xpad);
                let (y0, y1) = (ymin - ypad, ymax + ypad);
                let mut matrix = vec![vec![0.0f64; nx]; ny];
                let mut vmax = 0.0f64;
                for j in 0..ny {
                    let y = y0 + (y1 - y0) * j as f64 / (ny - 1) as f64;
                    for i in 0..nx {
                        let x = x0 + (x1 - x0) * i as f64 / (nx - 1) as f64;
                        let mut d = 0.0;
                        for &(px, py) in &pts {
                            let dx = (x - px) / hx;
                            let dy = (y - py) / hy;
                            let e = -0.5 * (dx * dx + dy * dy);
                            if e > -30.0 {
                                d += e.exp();
                            }
                        }
                        matrix[j][i] = d;
                        vmax = vmax.max(d);
                    }
                }
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} × {} · 二维高斯核密度等高线（{}×{} 网格）", n1, n2, ny, nx),
                    x: ax(&n1, "linear"),
                    y: ax(&n2, "linear"),
                    categories: None,
                    series: vec![ChartSeries { name: "密度".into(), kind: "contour".into(), values: vec![vmax], axis: None, color_index: 0, extra: None }],
                    matrix: Some(matrix),
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": m, "nx": nx, "ny": ny, "xmin": x0, "xmax": x1, "ymin": y0, "ymax": y1, "vmax": vmax}),
                    notes: Vec::new(),
                }
            }
            "corr" => {
                let vars = result_vars(inner);
                let mut arrays: Vec<(String, Vec<f64>)> = vars
                    .iter()
                    .filter_map(|v| r.outputs.iter().chain(r.samples.iter()).find(|(n, _)| n == v).map(|(n, s)| (n.clone(), finite(s))))
                    .filter(|(_, s)| s.len() >= 4)
                    .collect();
                if arrays.len() < 2 {
                    // single-output fallback: compare the series with its lagged copy (autocorrelation matrix)
                    let first = r.outputs.first().or_else(|| r.samples.first()).map(|(n, s)| (n.clone(), finite(s)));
                    if let Some((nm, a)) = first {
                        if a.len() >= 8 {
                            let lag: Vec<f64> = a[..a.len() - 1].to_vec();
                            let cur: Vec<f64> = a[1..].to_vec();
                            arrays = vec![(nm.clone(), cur), (format!("{} (t-1)", nm), lag)];
                        }
                    }
                }
                if arrays.len() < 2 {
                    return Ok(note(kind, "相关矩阵至少需要 2 个含有效样本的变量"));
                }
                let k = arrays.len();
                let mut matrix = vec![vec![0.0f64; k]; k];
                for i in 0..k {
                    for j in 0..k {
                        matrix[i][j] = if i == j { 1.0 } else { pearson(&arrays[i].1, &arrays[j].1) };
                    }
                }
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} 个变量的 Pearson 相关系数矩阵", k),
                    x: ax("变量", "category"),
                    y: ax("变量", "category"),
                    categories: Some(arrays.iter().map(|(n, _)| n.clone()).collect()),
                    series: vec![ChartSeries { name: "Pearson r".into(), kind: "corrmat".into(), values: Vec::new(), axis: None, color_index: 0, extra: None }],
                    matrix: Some(matrix),
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": k, "k": k}),
                    notes: Vec::new(),
                }
            }
            "spectrum" => {
                let (name, arr) = match pick_data(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "频谱图需要样本数据")),
                };
                if arr.len() < 8 {
                    return Ok(note(kind, "样本不足，无法计算频谱"));
                }
                let take = arr.len().min(1024);
                let seg: Vec<f64> = arr[..take].to_vec();
                let (mags, n) = spectrum_mag(&seg);
                let shown = mags.len().min(96);
                let cats: Vec<String> = (0..shown).map(|k| format!("{:.3}", k as f64 / n as f64)).collect();
                let vals: Vec<f64> = mags[..shown].to_vec();
                let peak_i = (0..vals.len()).max_by(|a, b| vals[*a].partial_cmp(&vals[*b]).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0);
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} · FFT 幅度谱（N={}，显示前 {} 个频点）", name, n, shown),
                    x: ax("归一化频率（周期/采样）", "category"),
                    y: ax("幅度 |X|/N", "linear"),
                    categories: Some(cats),
                    series: vec![ChartSeries { name: format!("{} 幅度谱", name), kind: "spectrum".into(), values: vals, axis: None, color_index: 0, extra: Some(serde_json::json!({"peak": peak_i})) }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": take, "N": n, "points": shown, "peak_bin": peak_i}),
                    notes: Vec::new(),
                }
            }
            "scalogram" => {
                let (name, arr) = match pick_data(inner, req) {
                    Some(v) => v,
                    None => return Ok(note(kind, "小波时频图需要样本数据")),
                };
                if arr.len() < 16 {
                    return Ok(note(kind, "样本不足，无法计算小波时频图"));
                }
                let tmax = 200usize;
                let seg: Vec<f64> = if arr.len() > tmax {
                    (0..tmax).map(|i| arr[(i as f64 * (arr.len() - 1) as f64 / (tmax - 1) as f64) as usize]).collect()
                } else {
                    arr.clone()
                };
                let rows = 16usize;
                let (matrix, vmax) = cwt_morlet(&seg, rows, seg.len());
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} · Morlet 连续小波时频图（{} 尺度 × {} 时间点）", name, rows, seg.len()),
                    x: ax("时间（样本序号）", "linear"),
                    y: ax("小波尺度", "linear"),
                    categories: None,
                    series: vec![ChartSeries { name: "小波系数模".into(), kind: "scalogram".into(), values: vec![vmax], axis: None, color_index: 0, extra: None }],
                    matrix: Some(matrix),
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": arr.len(), "rows": rows, "cols": seg.len(), "vmax": vmax}),
                    notes: Vec::new(),
                }
            }
            "roc" => {
                let out_s = r.outputs.first().map(|(n, s)| (n.clone(), finite(s)));
                let y_s = r.samples.iter().rev().find(|(n, _)| r.outputs.iter().all(|(on, _)| on != n)).map(|(n, s)| (n.clone(), finite(s)));
                let ((oname, probs), (yname, ytrue)) = match (out_s, y_s) {
                    (Some(a), Some(b)) => (a, b),
                    _ => return Ok(note(kind, "ROC 曲线需要算法输出样本与目标(0/1)输入样本")),
                };
                let m = probs.len().min(ytrue.len());
                let binary = (0..m).all(|i| (ytrue[i] - 0.0).abs() < 1e-9 || (ytrue[i] - 1.0).abs() < 1e-9);
                if !binary || m < 4 {
                    return Ok(note(kind, "目标变量需为 0/1 二分类标签，ROC 曲线不适用"));
                }
                let mut pts: Vec<(f64, f64)> = (0..m).map(|i| (probs[i], ytrue[i])).collect();
                pts.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
                let pos_total: f64 = pts.iter().map(|p| p.1).sum::<f64>().max(1.0);
                let neg_total = (m as f64 - pos_total).max(1.0);
                let (mut tp, mut fp) = (0.0f64, 0.0f64);
                let (mut fprs, mut tprs) = (vec![0.0], vec![0.0]);
                let mut i = 0usize;
                while i < pts.len() {
                    let thr = pts[i].0;
                    while i < pts.len() && (pts[i].0 - thr).abs() <= 1e-12 {
                        if pts[i].1 > 0.5 {
                            tp += 1.0;
                        } else {
                            fp += 1.0;
                        }
                        i += 1;
                    }
                    fprs.push(fp / neg_total);
                    tprs.push(tp / pos_total);
                }
                let mut auc = 0.0;
                for k in 1..fprs.len() {
                    auc += (fprs[k] - fprs[k - 1]) * 0.5 * (tprs[k] + tprs[k - 1]);
                }
                let keep: Vec<usize> = if fprs.len() > 200 {
                    let step = (fprs.len() as f64 / 200.0).ceil() as usize;
                    (0..fprs.len()).step_by(step).chain(std::iter::once(fprs.len() - 1)).collect()
                } else {
                    (0..fprs.len()).collect()
                };
                let xf: Vec<f64> = keep.iter().map(|&k| fprs[k]).collect();
                let yf: Vec<f64> = keep.iter().map(|&k| tprs[k]).collect();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} vs {} · ROC 曲线（AUC = {:.4}，n={}）", oname, yname, auc, m),
                    x: ax("假阳性率 FPR", "linear"),
                    y: ax("真阳性率 TPR", "linear"),
                    categories: None,
                    series: vec![ChartSeries {
                        name: format!("{} ROC", oname),
                        kind: "scatter".into(),
                        values: xf,
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"lo": yf, "diag": true, "line": true, "auc": auc})),
                    }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": m, "auc": auc, "points": keep.len()}),
                    notes: Vec::new(),
                }
            }
            _ => {
                // residual
                let fitted = r.outputs.first().map(|(n, s)| (n.clone(), finite(s)));
                let y_s = r.samples.iter().rev().find(|(n, _)| r.outputs.iter().all(|(on, _)| on != n)).map(|(n, s)| (n.clone(), finite(s)));
                let ((oname, fit), (yname, ytrue)) = match (fitted, y_s) {
                    (Some(a), Some(b)) => (a, b),
                    _ => return Ok(note(kind, "残差图需要算法输出样本与目标输入样本")),
                };
                let m = fit.len().min(ytrue.len());
                if m < 4 {
                    return Ok(note(kind, "样本不足，无法绘制残差图"));
                }
                let step = (m as f64 / 400.0).ceil().max(1.0) as usize;
                let (mut xs, mut rs, mut sse, mut sae) = (Vec::new(), Vec::new(), 0.0, 0.0);
                let mean_y = mathx::mean(&ytrue[..m]);
                let mut sst = 0.0;
                for i in 0..m {
                    let e = ytrue[i] - fit[i];
                    sse += e * e;
                    sae += e.abs();
                    sst += (ytrue[i] - mean_y) * (ytrue[i] - mean_y);
                    if i % step == 0 {
                        xs.push(fit[i]);
                        rs.push(e);
                    }
                }
                let rmse = (sse / m as f64).sqrt();
                let mae = sae / m as f64;
                let r2 = if sst > 1e-12 { 1.0 - sse / sst } else { 0.0 };
                let npts = xs.len();
                ChartData {
                    kind: kind.into(),
                    title_key: tk,
                    subtitle: format!("{} vs {} · 残差图（RMSE={:.4} MAE={:.4} R²={:.4}）", oname, yname, rmse, mae, r2),
                    x: ax(&format!("拟合值 {}", oname), "linear"),
                    y: ax("残差", "linear"),
                    categories: None,
                    series: vec![ChartSeries {
                        name: "残差".into(),
                        kind: "scatter".into(),
                        values: xs,
                        axis: None,
                        color_index: 0,
                        extra: Some(serde_json::json!({"lo": rs, "zero": true})),
                    }],
                    matrix: None,
                    refs: Vec::new(),
                    meta: serde_json::json!({"n": m, "rmse": rmse, "mae": mae, "r2": r2, "points": npts}),
                    notes: Vec::new(),
                }
            }
        };
        Ok(res)
    })();
    Some(out)
}
