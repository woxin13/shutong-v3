//! 1359 built-in algorithms (15 common + 205 finance + 114 opt + 251 signal + 251 stats + 318 ML + 135 neural + 70 classic).
//! `algo_ext.rs` holds the 30-algorithm pack, `algo_ext2.rs` the 100-algorithm classic pack, `algo_ext3.rs` the 300-algorithm pack, `algo_ext4.rs` the 300-algorithm V3.5 pack and `algo_ext5.rs` the 600-algorithm V3.7 pack; shared helpers here are `pub(crate)`.
//! All randomness derives from `StdRng::seed_from_u64(seed)` so results are reproducible.

use crate::error::{AppError, AppResult};
use crate::mathx;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde_json::Value;

#[derive(Debug, Clone)]
pub struct Samples {
    pub names: Vec<String>,
    pub cols: Vec<Vec<f64>>,
}

#[derive(Debug, Clone)]
pub struct AlgoOut {
    pub values: Vec<f64>,
    pub notes: Vec<String>,
}

// ---------------------------------------------------------------------------
// Param helpers
// ---------------------------------------------------------------------------

pub(crate) fn as_f64(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

pub(crate) fn num_p(p: &Value, key: &str, def: f64) -> f64 {
    p.get(key).and_then(as_f64).filter(|v| v.is_finite()).unwrap_or(def)
}

pub(crate) fn int_p(p: &Value, key: &str, def: i64) -> i64 {
    p.get(key).and_then(as_f64).filter(|v| v.is_finite()).map(|v| v.round() as i64).unwrap_or(def)
}

pub(crate) fn bool_p(p: &Value, key: &str, def: bool) -> bool {
    match p.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => matches!(s.as_str(), "true" | "1" | "是"),
        Some(Value::Number(n)) => n.as_f64().map(|v| v != 0.0).unwrap_or(def),
        _ => def,
    }
}

pub(crate) fn str_p(p: &Value, key: &str) -> String {
    match p.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => String::new(),
    }
}

pub(crate) fn arr_num(p: &Value, key: &str) -> Option<Vec<f64>> {
    match p.get(key) {
        Some(Value::Array(a)) if !a.is_empty() => {
            let v: Vec<f64> = a.iter().filter_map(as_f64).collect();
            if v.is_empty() {
                None
            } else {
                Some(v)
            }
        }
        _ => None,
    }
}

pub(crate) fn arr_str(p: &Value, key: &str) -> Vec<String> {
    match p.get(key) {
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

pub(crate) fn pick(s: &Samples, p: &Value, key: &str, idx: usize) -> AppResult<Vec<f64>> {
    let wanted = str_p(p, key);
    if !wanted.is_empty() {
        if let Some(pos) = s.names.iter().position(|n| n == &wanted) {
            return Ok(s.cols[pos].clone());
        }
        return Err(AppError::algo(format!("参数 {} 指定的变量「{}」不在输入变量中", key, wanted)));
    }
    if idx < s.cols.len() {
        return Ok(s.cols[idx].clone());
    }
    Err(AppError::algo(format!("至少需要 {} 个输入变量（或用 {} 指定变量名）", idx + 1, key)))
}

pub(crate) fn common_len(s: &Samples) -> usize {
    s.cols.iter().map(|c| c.len()).min().unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Common algorithms (15)
// ---------------------------------------------------------------------------

fn weighted_sum(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    if s.cols.is_empty() {
        return Err(AppError::algo("至少需要一个输入变量"));
    }
    let n = common_len(s);
    let weights = arr_num(p, "weights");
    let mut out = vec![0.0f64; n];
    for (i, col) in s.cols.iter().enumerate() {
        let w = weights
            .as_ref()
            .and_then(|v| v.get(i).copied())
            .unwrap_or_else(|| num_p(p, &format!("w{}", i + 1), 1.0));
        for j in 0..n {
            out[j] += w * col[j];
        }
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn weighted_avg(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    if s.cols.is_empty() {
        return Err(AppError::algo("至少需要一个输入变量"));
    }
    let n = common_len(s);
    let weights = arr_num(p, "weights");
    let mut total = vec![0.0f64; n];
    let mut wsum = 0.0f64;
    for (i, col) in s.cols.iter().enumerate() {
        let w = weights
            .as_ref()
            .and_then(|v| v.get(i).copied())
            .unwrap_or_else(|| num_p(p, &format!("w{}", i + 1), 1.0));
        wsum += w;
        for j in 0..n {
            total[j] += w * col[j];
        }
    }
    if wsum.abs() < 1e-12 {
        return Err(AppError::algo("权重之和不能为 0"));
    }
    Ok(AlgoOut { values: total.iter().map(|v| v / wsum).collect(), notes: Vec::new() })
}

fn linear_combo(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    if s.cols.is_empty() {
        return Err(AppError::algo("至少需要一个输入变量"));
    }
    let n = common_len(s);
    let b0 = num_p(p, "intercept", 0.0);
    let coef = arr_num(p, "coef");
    let mut out = vec![b0; n];
    for (i, col) in s.cols.iter().enumerate() {
        let b = coef
            .as_ref()
            .and_then(|v| v.get(i).copied())
            .unwrap_or_else(|| num_p(p, &format!("b{}", i + 1), 1.0));
        for j in 0..n {
            out[j] += b * col[j];
        }
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn profit_model(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let price = pick(s, p, "price_col", 0)?;
    let cost = pick(s, p, "cost_col", 1)?;
    let qty = pick(s, p, "qty_col", 2)?;
    let fixed = num_p(p, "fixed_cost", 0.0);
    let n = price.len().min(cost.len()).min(qty.len());
    Ok(AlgoOut { values: (0..n).map(|i| (price[i] - cost[i]) * qty[i] - fixed).collect(), notes: Vec::new() })
}

fn compound_value(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pr = pick(s, p, "principal_col", 0)?;
    let r = pick(s, p, "rate_col", 1)?;
    let nper = pick(s, p, "periods_col", 2)?;
    let n = pr.len().min(r.len()).min(nper.len());
    Ok(AlgoOut { values: (0..n).map(|i| pr[i] * (1.0 + r[i]).powf(nper[i])).collect(), notes: Vec::new() })
}

fn annuity_payment(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pr = pick(s, p, "principal_col", 0)?;
    let r = pick(s, p, "rate_col", 1)?;
    let nper = pick(s, p, "periods_col", 2)?;
    let n = pr.len().min(r.len()).min(nper.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let rr = r[i];
        let nn = nper[i];
        let v = if rr.abs() < 1e-12 {
            if nn.abs() < 1e-12 {
                f64::NAN
            } else {
                pr[i] / nn
            }
        } else {
            let f = (1.0 + rr).powf(nn);
            pr[i] * rr * f / (f - 1.0)
        };
        out.push(v);
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn call_payoff(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let k = num_p(p, "strike", 100.0);
    Ok(AlgoOut { values: spot.iter().map(|v| (v - k).max(0.0)).collect(), notes: Vec::new() })
}

fn put_payoff(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let k = num_p(p, "strike", 100.0);
    Ok(AlgoOut { values: spot.iter().map(|v| (k - v).max(0.0)).collect(), notes: Vec::new() })
}

fn power_model(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let a = num_p(p, "a", 1.0);
    let b = num_p(p, "b", 1.0);
    Ok(AlgoOut {
        values: x.iter().map(|v| if *v < 0.0 && b.fract() != 0.0 { f64::NAN } else { a * v.powf(b) }).collect(),
        notes: Vec::new(),
    })
}

fn npv_at(r: f64, initial: f64, cfs: &[f64]) -> f64 {
    if (1.0 + r).abs() < 1e-12 {
        return f64::NAN;
    }
    let mut v = -initial;
    for (t, cf) in cfs.iter().enumerate() {
        v += cf / (1.0 + r).powi(t as i32 + 1);
    }
    v
}

fn run_npv(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let initial = pick(s, p, "initial_col", 0)?;
    let rate = pick(s, p, "rate_col", 1)?;
    let cf_names = arr_str(p, "cf_cols");
    let mut cfs: Vec<Vec<f64>> = Vec::new();
    if !cf_names.is_empty() {
        for nm in &cf_names {
            let pos = s.names.iter().position(|x| x == nm).ok_or_else(|| AppError::algo(format!("参数 cf_cols 指定的变量「{}」不在输入变量中", nm)))?;
            cfs.push(s.cols[pos].clone());
        }
    } else if s.cols.len() > 2 {
        for c in s.cols.iter().skip(2) {
            cfs.push(c.clone());
        }
    }
    let n = initial.len().min(rate.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let r = rate[i];
        let mut v = -initial[i];
        if (1.0 + r).abs() < 1e-12 {
            out.push(f64::NAN);
            continue;
        }
        let mut ok = true;
        for (t, cf) in cfs.iter().enumerate() {
            let x = cf.get(i).copied().unwrap_or(f64::NAN);
            if !x.is_finite() {
                ok = false;
                break;
            }
            v += x / (1.0 + r).powi(t as i32 + 1);
        }
        out.push(if ok { v } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn run_irr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let initial = pick(s, p, "initial_col", 0)?;
    let cf_names = arr_str(p, "cf_cols");
    let mut cfs: Vec<Vec<f64>> = Vec::new();
    if !cf_names.is_empty() {
        for nm in &cf_names {
            let pos = s.names.iter().position(|x| x == nm).ok_or_else(|| AppError::algo(format!("参数 cf_cols 指定的变量「{}」不在输入变量中", nm)))?;
            cfs.push(s.cols[pos].clone());
        }
    } else if s.cols.len() > 1 {
        for c in s.cols.iter().skip(1) {
            cfs.push(c.clone());
        }
    }
    let guess = num_p(p, "guess", 0.1);
    let iters = int_p(p, "iters", 30).clamp(1, 200) as usize;
    let n = initial.len();
    let mut out = Vec::with_capacity(n);
    let mut notes = Vec::new();
    for i in 0..n {
        let flow: Vec<f64> = cfs
            .iter()
            .map(|c| c.get(i).copied().unwrap_or(f64::NAN))
            .collect();
        if flow.iter().any(|v| !v.is_finite()) {
            out.push(f64::NAN);
            continue;
        }
        let f = |r: f64| -> f64 {
            let mut v = -initial[i];
            for (t, cf) in flow.iter().enumerate() {
                v += cf / (1.0 + r).powi(t as i32 + 1);
            }
            v
        };
        let mut r = guess;
        let mut ok = true;
        for _ in 0..iters {
            let fv = f(r);
            let h = 1e-6;
            let d = (f(r + h) - f(r - h)) / (2.0 * h);
            if !d.is_finite() || d.abs() < 1e-12 || !fv.is_finite() {
                ok = false;
                break;
            }
            let step = fv / d;
            r -= step;
            if r <= -0.999999 {
                r = -0.999999;
            }
            if step.abs() < 1e-10 {
                break;
            }
        }
        if ok && r.is_finite() && f(r).abs() < 1e-4 {
            out.push(r);
        } else {
            out.push(f64::NAN);
        }
    }
    if out.iter().any(|v| v.is_nan()) {
        notes.push("部分样本 IRR 不收敛，已标记为不适用".into());
    }
    Ok(AlgoOut { values: out, notes })
}

fn run_annuity_pv(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pmt = pick(s, p, "payment_col", 0)?;
    let r = pick(s, p, "rate_col", 1)?;
    let nper = pick(s, p, "periods_col", 2)?;
    let n = pmt.len().min(r.len()).min(nper.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let rr = r[i];
        let nn = nper[i];
        let v = if rr.abs() < 1e-12 {
            pmt[i] * nn
        } else {
            pmt[i] * (1.0 - (1.0 + rr).powf(-nn)) / rr
        };
        out.push(v);
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn run_loan_balance(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pr = pick(s, p, "principal_col", 0)?;
    let r = pick(s, p, "rate_col", 1)?;
    let nper = pick(s, p, "periods_col", 2)?;
    let n = pr.len().min(r.len()).min(nper.len());
    let paid_param = p.get("paid").cloned().unwrap_or(Value::from(1));
    let paid_arr: Option<Vec<f64>> = match &paid_param {
        Value::String(sv) if !sv.trim().is_empty() => {
            let nm = sv.trim();
            match s.names.iter().position(|x| x == nm) {
                Some(pos) => Some(s.cols[pos].clone()),
                None => return Err(AppError::algo(format!("参数 paid 指定的变量「{}」不在输入变量中", nm))),
            }
        }
        _ => None,
    };
    let paid_const = as_f64(&paid_param).unwrap_or(1.0);
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let rr = r[i];
        let nn = nper[i];
        let paid = paid_arr.as_ref().and_then(|v| v.get(i).copied()).unwrap_or(paid_const);
        let v = if rr.abs() < 1e-12 {
            let pay = if nn.abs() < 1e-12 { f64::NAN } else { pr[i] / nn };
            pr[i] - pay * paid
        } else {
            let f = (1.0 + rr).powf(nn);
            let pay = if (f - 1.0).abs() < 1e-12 { f64::NAN } else { pr[i] * rr * f / (f - 1.0) };
            let fp = (1.0 + rr).powf(paid);
            pr[i] * fp - pay * (fp - 1.0) / rr
        };
        out.push(v);
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn run_after_tax_profit(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let rev = pick(s, p, "revenue_col", 0)?;
    let cost = pick(s, p, "cost_col", 1)?;
    let tax = num_p(p, "tax_rate", 0.25);
    let tax_col_name = str_p(p, "tax_col");
    let tax_col: Option<Vec<f64>> = if tax_col_name.is_empty() {
        None
    } else {
        let pos = s.names.iter().position(|x| x == &tax_col_name).ok_or_else(|| AppError::algo(format!("参数 tax_col 指定的变量「{}」不在输入变量中", tax_col_name)))?;
        Some(s.cols[pos].clone())
    };
    let n = rev.len().min(cost.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let rate = tax_col.as_ref().and_then(|c| c.get(i).copied()).unwrap_or(tax);
        out.push((rev[i] - cost[i]) * (1.0 - rate));
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn run_breakeven_qty(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let price = pick(s, p, "price_col", 0)?;
    let cost = pick(s, p, "cost_col", 1)?;
    let fixed = num_p(p, "fixed_cost", 0.0);
    let n = price.len().min(cost.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let margin = price[i] - cost[i];
        out.push(if margin <= 0.0 { f64::NAN } else { fixed / margin });
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

// ---------------------------------------------------------------------------
// Linear algebra helpers
// ---------------------------------------------------------------------------

/// Solve A x = b via Gaussian elimination with partial pivoting.
pub fn solve_linear(a: &mut [Vec<f64>], b: &mut [f64]) -> Option<Vec<f64>> {
    let n = b.len();
    for col in 0..n {
        let mut piv = col;
        for r in col + 1..n {
            if a[r][col].abs() > a[piv][col].abs() {
                piv = r;
            }
        }
        if a[piv][col].abs() < 1e-14 {
            return None;
        }
        if piv != col {
            a.swap(piv, col);
            b.swap(piv, col);
        }
        let d = a[col][col];
        for r in col + 1..n {
            let f = a[r][col] / d;
            if f == 0.0 {
                continue;
            }
            for c in col..n {
                a[r][c] -= f * a[col][c];
            }
            b[r] -= f * b[col];
        }
    }
    let mut x = vec![0.0f64; n];
    for i in (0..n).rev() {
        let mut s = b[i];
        for j in i + 1..n {
            s -= a[i][j] * x[j];
        }
        x[i] = s / a[i][i];
    }
    Some(x)
}

/// Least squares with intercept and optional ridge penalty on slopes. Returns weights (without intercept) and intercept.
pub fn ridge_ols(x: &[Vec<f64>], y: &[f64], lambda: f64) -> (Vec<f64>, f64) {
    ridge_fit(x, y, lambda)
}

pub(crate) fn ridge_fit(x: &[Vec<f64>], y: &[f64], lambda: f64) -> (Vec<f64>, f64) {
    let n = x.len();
    if n == 0 {
        return (Vec::new(), 0.0);
    }
    let d = x[0].len();
    let mut a = vec![vec![0.0f64; d + 1]; d + 1];
    let mut b = vec![0.0f64; d + 1];
    for i in 0..n {
        for j in 0..d {
            let xj = x[i][j];
            if !xj.is_finite() {
                continue;
            }
            b[j] += xj * y[i];
            for k in 0..d {
                a[j][k] += xj * x[i][k];
            }
            a[j][d] += xj;
            a[d][j] += xj;
        }
        b[d] += y[i];
        a[d][d] += 1.0;
    }
    for j in 0..d {
        a[j][j] += lambda;
    }
    match solve_linear(&mut a, &mut b) {
        Some(w) => (w[..d].to_vec(), w[d]),
        None => (vec![0.0; d], mathx::mean(y)),
    }
}

pub(crate) fn predict_linear(x: &[Vec<f64>], w: &[f64], b: f64) -> Vec<f64> {
    x.iter()
        .map(|row| {
            let mut s = b;
            for (j, wj) in w.iter().enumerate() {
                s += wj * row.get(j).copied().unwrap_or(0.0);
            }
            s
        })
        .collect()
}

pub(crate) struct XY {
    pub x: Vec<Vec<f64>>,
    pub y: Vec<f64>,
    pub names: Vec<String>,
    pub y_name: String,
}

pub(crate) fn resolve_xy(s: &Samples, p: &Value) -> AppResult<XY> {
    if s.cols.len() < 2 {
        return Err(AppError::algo("至少需要 2 个输入变量（1 个目标 + 1 个以上特征）"));
    }
    let n = common_len(s);
    let y_name = {
        let w = str_p(p, "y_var");
        if w.is_empty() {
            s.names[s.names.len() - 1].clone()
        } else if s.names.contains(&w) {
            w
        } else {
            return Err(AppError::algo(format!("参数 y_var 指定的变量「{}」不在输入变量中", w)));
        }
    };
    let mut x_names = arr_str(p, "x_vars");
    if x_names.is_empty() {
        x_names = s.names.iter().filter(|nm| **nm != y_name).cloned().collect();
    } else {
        for nm in &x_names {
            if !s.names.contains(nm) {
                return Err(AppError::algo(format!("参数 x_vars 指定的变量「{}」不在输入变量中", nm)));
            }
        }
    }
    let y_idx = s.names.iter().position(|nm| nm == &y_name).unwrap_or(s.names.len() - 1);
    let mut x_cols: Vec<Vec<f64>> = Vec::new();
    for nm in &x_names {
        let idx = s.names.iter().position(|k| k == nm).unwrap_or(0);
        x_cols.push(s.cols[idx].clone());
    }
    let mut x = vec![vec![0.0f64; x_cols.len()]; n];
    for i in 0..n {
        for (j, c) in x_cols.iter().enumerate() {
            let v = c.get(i).copied().unwrap_or(f64::NAN);
            x[i][j] = if v.is_finite() { v } else { 0.0 };
        }
    }
    let y: Vec<f64> = (0..n)
        .map(|i| {
            let v = s.cols[y_idx].get(i).copied().unwrap_or(f64::NAN);
            if v.is_finite() {
                v
            } else {
                0.0
            }
        })
        .collect();
    Ok(XY { x, y, names: x_names, y_name })
}

pub(crate) fn subset_idx(n: usize, max_train: usize, rng: &mut StdRng, random: bool) -> Vec<usize> {
    if n <= max_train || max_train == 0 {
        return (0..n).collect();
    }
    if random {
        let mut idx: Vec<usize> = (0..n).collect();
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            idx.swap(i, j);
        }
        idx.truncate(max_train);
        idx.sort_unstable();
        idx
    } else {
        (0..max_train).map(|i| (i as f64 * (n - 1) as f64 / (max_train - 1) as f64).round() as usize).collect()
    }
}

pub(crate) fn standardize(x: &[Vec<f64>]) -> (Vec<Vec<f64>>, Vec<f64>, Vec<f64>) {
    let n = x.len();
    let d = x.first().map(|r| r.len()).unwrap_or(0);
    let mut mean = vec![0.0f64; d];
    let mut sd = vec![1.0f64; d];
    for j in 0..d {
        let col: Vec<f64> = (0..n).map(|i| x[i][j]).collect();
        let m = mathx::mean(&col);
        let s = mathx::std_dev(&col, 0);
        mean[j] = m;
        sd[j] = if s > 1e-12 { s } else { 1.0 };
    }
    let z: Vec<Vec<f64>> = x
        .iter()
        .map(|row| (0..d).map(|j| if sd[j] > 1e-12 { (row[j] - mean[j]) / sd[j] } else { 0.0 }).collect())
        .collect();
    (z, mean, sd)
}

pub(crate) fn y_stats(y: &[f64]) -> (f64, f64) {
    let m = mathx::mean(y);
    let s = mathx::std_dev(y, 0);
    (m, if s > 1e-12 { s } else { 1.0 })
}

pub(crate) fn std_y(y: &[f64], m: f64, s: f64) -> Vec<f64> {
    y.iter().map(|v| (v - m) / s).collect()
}

// ---------------------------------------------------------------------------
// ML (10)
// ---------------------------------------------------------------------------

fn linear_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let coef = arr_num(p, "coef");
    if let Some(c) = coef {
        let b = num_p(p, "intercept", 0.0);
        let pred = predict_linear(&xy.x, &c, b);
        return Ok(AlgoOut { values: pred, notes: Vec::new() });
    }
    let mut rng = StdRng::seed_from_u64(42);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&xt, &yt, 1e-10);
    let pred = predict_linear(&xy.x, &w, b);
    Ok(AlgoOut { values: pred, notes: vec![format!("y = {}；特征：{}", xy.y_name, xy.names.join(", "))] })
}

fn ridge_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0);
    let mut rng = StdRng::seed_from_u64(42);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&xt, &yt, alpha.max(0.0));
    Ok(AlgoOut { values: predict_linear(&xy.x, &w, b), notes: Vec::new() })
}

pub(crate) fn sigmoid(z: f64) -> f64 {
    if z >= 0.0 {
        1.0 / (1.0 + (-z).exp())
    } else {
        let e = z.exp();
        e / (1.0 + e)
    }
}

fn logistic_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", 0.1);
    let epochs = int_p(p, "epochs", 200).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 0.001);
    let (z, _, _) = standardize(&xy.x);
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let y = &xy.y;
    let mut w = vec![0.0f64; d];
    let mut b = 0.0f64;
    for _ in 0..epochs {
        let mut gw = vec![0.0f64; d];
        let mut gb = 0.0f64;
        for i in 0..n {
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let pred = sigmoid(s);
            let err = pred - y[i];
            for j in 0..d {
                gw[j] += err * z[i][j];
            }
            gb += err;
        }
        for j in 0..d {
            w[j] -= lr * (gw[j] / n as f64 + l2 * w[j]);
        }
        b -= lr * gb / n as f64;
    }
    let out: Vec<f64> = z
        .iter()
        .map(|row| {
            let mut s = b;
            for j in 0..d {
                s += w[j] * row[j];
            }
            sigmoid(s)
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn knn_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "k", 5).clamp(1, 200) as usize;
    let ref_size = int_p(p, "ref_size", 500).clamp(1, 20000) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let n = xy.x.len();
    let ref_idx = subset_idx(n, ref_size.min(n), &mut rng, true);
    let k = k.min(ref_idx.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let mut dists: Vec<(f64, f64)> = ref_idx
            .iter()
            .map(|r| {
                let d2: f64 = xy.x[i]
                    .iter()
                    .zip(xy.x[*r].iter())
                    .map(|(a, b)| (a - b) * (a - b))
                    .sum();
                (d2, xy.y[*r])
            })
            .collect();
        dists.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let m = dists.iter().take(k).map(|d| d.1).sum::<f64>() / k as f64;
        out.push(m);
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

// ---- CART ----
#[derive(Clone)]
pub(crate) struct TreeNode {
    pub feature: usize,
    pub thr: f64,
    pub left: usize,
    pub right: usize,
    pub value: f64,
    pub leaf: bool,
}

pub(crate) fn build_cart(x: &[Vec<f64>], y: &[f64], idx: &[usize], depth: usize, max_depth: usize, min_leaf: usize, max_thr: usize) -> Vec<TreeNode> {
    let mut nodes: Vec<TreeNode> = Vec::new();
    fn rec(x: &[Vec<f64>], y: &[f64], idx: &[usize], depth: usize, max_depth: usize, min_leaf: usize, max_thr: usize, nodes: &mut Vec<TreeNode>) -> usize {
        let mean_v = idx.iter().map(|i| y[*i]).sum::<f64>() / idx.len().max(1) as f64;
        let node_id = nodes.len();
        nodes.push(TreeNode { feature: 0, thr: 0.0, left: 0, right: 0, value: mean_v, leaf: true });
        if depth >= max_depth || idx.len() < min_leaf * 2 {
            return node_id;
        }
        let sst: f64 = idx.iter().map(|i| (y[*i] - mean_v).powi(2)).sum();
        if sst <= 1e-12 {
            return node_id;
        }
        let d = x.first().map(|r| r.len()).unwrap_or(0);
        let mut best_gain = 0.0f64;
        let mut best_f = 0usize;
        let mut best_t = 0.0f64;
        for f in 0..d {
            let vals: Vec<f64> = idx.iter().map(|i| x[*i][f]).collect();
            let mut sorted = vals.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let lo = sorted[0];
            let hi = sorted[sorted.len() - 1];
            if hi - lo <= 1e-12 {
                continue;
            }
            for t in 0..max_thr.max(1) {
                let q = (t as f64 + 0.5) / max_thr.max(1) as f64;
                let thr = lo + (hi - lo) * q;
                let (mut sl, mut nl, mut sr, mut nr) = (0.0f64, 0usize, 0.0f64, 0usize);
                for i in idx {
                    if x[*i][f] <= thr {
                        sl += y[*i];
                        nl += 1;
                    } else {
                        sr += y[*i];
                        nr += 1;
                    }
                }
                if nl < min_leaf || nr < min_leaf {
                    continue;
                }
                let gain = sl * sl / nl as f64 + sr * sr / nr as f64 - sst / idx.len() as f64 * 0.0;
                let base = sst;
                let _ = base;
                let score = sl * sl / nl as f64 + sr * sr / nr as f64;
                let _ = gain;
                if score > best_gain {
                    best_gain = score;
                    best_f = f;
                    best_t = thr;
                }
            }
        }
        // total score baseline for a leaf: sum^2/n
        let base_score = { let s: f64 = idx.iter().map(|i| y[*i]).sum(); s * s / idx.len() as f64 };
        if best_gain <= base_score {
            return node_id;
        }
        let (mut li, mut ri) = (Vec::new(), Vec::new());
        for i in idx {
            if x[*i][best_f] <= best_t {
                li.push(*i);
            } else {
                ri.push(*i);
            }
        }
        if li.is_empty() || ri.is_empty() {
            return node_id;
        }
        let l = rec(x, y, &li, depth + 1, max_depth, min_leaf, max_thr, nodes);
        let r = rec(x, y, &ri, depth + 1, max_depth, min_leaf, max_thr, nodes);
        nodes[node_id] = TreeNode { feature: best_f, thr: best_t, left: l, right: r, value: mean_v, leaf: false };
        node_id
    }
    rec(x, y, idx, depth, max_depth, min_leaf, max_thr, &mut nodes);
    nodes
}

pub(crate) fn predict_cart(nodes: &[TreeNode], row: &[f64]) -> f64 {
    let mut cur = 0usize;
    loop {
        let n = &nodes[cur];
        if n.leaf {
            return n.value;
        }
        let v = row.get(n.feature).copied().unwrap_or(0.0);
        cur = if v <= n.thr { n.left } else { n.right };
    }
}

fn cart_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_depth = int_p(p, "max_depth", 4).clamp(1, 20) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 16).clamp(1, 64) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), 4000, &mut rng, false);
    let tree = build_cart(&xy.x, &xy.y, &idx, 0, max_depth, min_leaf, max_thr);
    let out: Vec<f64> = xy.x.iter().map(|r| predict_cart(&tree, r)).collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn lasso_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0).max(0.0);
    let max_iter = int_p(p, "max_iter", 500).clamp(1, 10000) as usize;
    let tol = num_p(p, "tol", 1e-6).max(1e-12);
    let l1_ratio = num_p(p, "l1_ratio", 1.0);
    let mut rng = StdRng::seed_from_u64(42);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let l1 = alpha * l1_ratio;
    let l2 = alpha * (1.0 - l1_ratio);
    let mut w = vec![0.0f64; d];
    // coordinate descent on standardised data (no intercept)
    for _ in 0..max_iter {
        let mut max_change = 0.0f64;
        for j in 0..d {
            let mut rho = 0.0f64;
            for i in 0..n {
                let mut pred = 0.0;
                for k in 0..d {
                    if k != j {
                        pred += w[k] * z[i][k];
                    }
                }
                rho += z[i][j] * (yz[i] - pred);
            }
            rho /= n as f64;
            let denom = z.iter().map(|r| r[j] * r[j]).sum::<f64>() / n as f64 + l2;
            let new_w = soft(rho, l1) / denom.max(1e-12);
            max_change = max_change.max((new_w - w[j]).abs());
            w[j] = new_w;
        }
        if max_change < tol {
            break;
        }
    }
    // transform back to raw scale
    let wraw: Vec<f64> = (0..d).map(|j| w[j] * ys / xs[j]).collect();
    let mut b = ym;
    for j in 0..d {
        b -= wraw[j] * xm[j];
    }
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, b), notes: Vec::new() })
}

fn soft(x: f64, lambda: f64) -> f64 {
    if x > lambda {
        x - lambda
    } else if x < -lambda {
        x + lambda
    } else {
        0.0
    }
}

fn random_forest(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 16).clamp(1, 200) as usize;
    let max_depth = int_p(p, "max_depth", 5).clamp(1, 20) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_feat_frac = num_p(p, "max_features", 1.0).clamp(0.1, 1.0);
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 64) as usize;
    let bootstrap = bool_p(p, "bootstrap", true);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5EED);
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let train = subset_idx(n, max_train.min(n), &mut rng, true);
    let fcount = ((d as f64 * max_feat_frac).ceil() as usize).clamp(1, d);
    let mut trees: Vec<Vec<TreeNode>> = Vec::new();
    for _ in 0..n_trees {
        let mut idx: Vec<usize> = if bootstrap {
            (0..train.len()).map(|_| train[rng.gen_range(0..train.len())]).collect()
        } else {
            train.clone()
        };
        idx.sort_unstable();
        // feature subsample by masking excluded features with a constant
        let mut xs: Vec<Vec<f64>> = xy.x.clone();
        if fcount < d {
            let mut perm: Vec<usize> = (0..d).collect();
            for i in (1..d).rev() {
                let j = rng.gen_range(0..=i);
                perm.swap(i, j);
            }
            let keep: Vec<usize> = perm[..fcount].to_vec();
            for row in xs.iter_mut() {
                for j in 0..d {
                    if !keep.contains(&j) {
                        row[j] = 0.0;
                    }
                }
            }
        }
        trees.push(build_cart(&xs, &xy.y, &idx, 0, max_depth, min_leaf, max_thr));
    }
    let mut out = vec![0.0f64; n];
    for t in &trees {
        for (i, row) in xy.x.iter().enumerate() {
            out[i] += predict_cart(t, row);
        }
    }
    for v in out.iter_mut() {
        *v /= trees.len().max(1) as f64;
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn gbrt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_est = int_p(p, "n_estimators", 30).clamp(1, 500) as usize;
    let lr = num_p(p, "learning_rate", 0.1);
    let max_depth = int_p(p, "max_depth", 2).clamp(1, 10) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let subsample = num_p(p, "subsample", 1.0).clamp(0.1, 1.0);
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 64) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x6B27);
    let n = xy.x.len();
    let train = subset_idx(n, max_train.min(n), &mut rng, false);
    let mut pred_train: Vec<f64> = train.iter().map(|i| xy.y[*i]).collect();
    let init = mathx::mean(&pred_train);
    let mut base = vec![init; n];
    let mut trees: Vec<Vec<TreeNode>> = Vec::new();
    for _ in 0..n_est {
        let resid: Vec<f64> = train.iter().map(|i| xy.y[*i] - base[*i]).collect();
        // residuals are stored relative to full-length array -> build compact arrays
        let x_train: Vec<Vec<f64>> = train.iter().map(|i| xy.x[*i].clone()).collect();
        let mut sub: Vec<usize> = (0..train.len()).collect();
        if subsample < 1.0 {
            let m = ((train.len() as f64 * subsample).ceil() as usize).max(10).min(train.len());
            let mut perm = sub.clone();
            for i in (1..perm.len()).rev() {
                let j = rng.gen_range(0..=i);
                perm.swap(i, j);
            }
            sub = perm[..m].to_vec();
            sub.sort_unstable();
        }
        let tree = build_cart(&x_train, &resid, &sub, 0, max_depth, min_leaf, max_thr);
        for i in 0..n {
            base[i] += lr * predict_cart(&tree, &xy.x[i]);
        }
        for (t, i) in train.iter().enumerate() {
            pred_train[t] = base[*i];
        }
        trees.push(tree);
    }
    Ok(AlgoOut { values: base, notes: Vec::new() })
}

fn gaussian_nb(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let vs = num_p(p, "var_smoothing", 1e-9).max(0.0);
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let mut stats: [(f64, Vec<f64>, Vec<f64>); 2] = [(0.0, vec![0.0; d], vec![1.0; d]), (0.0, vec![0.0; d], vec![1.0; d])];
    for c in 0..2 {
        let members: Vec<usize> = idx.iter().cloned().filter(|i| (xy.y[*i] > 0.5) == (c == 1)).collect();
        let prior = (members.len() as f64 + 1.0) / (idx.len() as f64 + 2.0);
        let mut mean_v = vec![0.0; d];
        let mut var_v = vec![1.0; d];
        if !members.is_empty() {
            for j in 0..d {
                let col: Vec<f64> = members.iter().map(|i| xy.x[*i][j]).collect();
                mean_v[j] = mathx::mean(&col);
                var_v[j] = mathx::variance(&col, 0) + vs;
            }
        }
        stats[c] = (prior, mean_v, var_v);
    }
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let mut logp = [0.0f64; 2];
            for c in 0..2 {
                let (prior, mean_v, var_v) = &stats[c];
                let mut lp = prior.max(1e-12).ln();
                for j in 0..d {
                    let v = var_v[j].max(1e-12);
                    let z = row[j] - mean_v[j];
                    lp += -0.5 * (2.0 * std::f64::consts::PI * v).ln() - z * z / (2.0 * v);
                }
                logp[c] = lp;
            }
            let m = logp[0].max(logp[1]);
            let e0 = (logp[0] - m).exp();
            let e1 = (logp[1] - m).exp();
            e1 / (e0 + e1)
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

// ---------------------------------------------------------------------------
// Neural networks (4)
// ---------------------------------------------------------------------------

fn mlp_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 8).clamp(1, 256) as usize;
    let lr = num_p(p, "lr", 0.05);
    let epochs = int_p(p, "epochs", 80).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 1e-4);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 1200).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0xA11CE);
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, _, _) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let nt = z.len();
    let mut w1 = vec![vec![0.0f64; d]; hidden];
    let mut b1 = vec![0.0f64; hidden];
    let mut w2 = vec![0.0f64; hidden];
    let mut b2 = 0.0f64;
    for h in 0..hidden {
        for j in 0..d {
            w1[h][j] = rng.gen_range(-1.0..1.0) / (d as f64).sqrt();
        }
        b1[h] = rng.gen_range(-0.5..0.5);
        w2[h] = rng.gen_range(-1.0..1.0) / (hidden as f64).sqrt();
    }
    let mut a1 = vec![vec![0.0f64; hidden]; nt];
    for _ in 0..epochs {
        // forward
        for i in 0..nt {
            for h in 0..hidden {
                let mut sum = b1[h];
                for j in 0..d {
                    sum += w1[h][j] * z[i][j];
                }
                a1[i][h] = sum.tanh();
            }
        }
        let mut err = vec![0.0f64; nt];
        for i in 0..nt {
            let mut o = b2;
            for h in 0..hidden {
                o += w2[h] * a1[i][h];
            }
            err[i] = o - yz[i];
        }
        // gradients
        let mut gw2 = vec![0.0f64; hidden];
        let mut gb2 = 0.0f64;
        let mut gb1 = vec![0.0f64; hidden];
        let mut gw1 = vec![vec![0.0f64; d]; hidden];
        for i in 0..nt {
            gb2 += err[i] / nt as f64;
            let e = err[i] / nt as f64;
            for h in 0..hidden {
                gw2[h] += e * a1[i][h];
                let delta = e * w2[h] * (1.0 - a1[i][h] * a1[i][h]);
                gb1[h] += delta;
                for j in 0..d {
                    gw1[h][j] += delta * z[i][j];
                }
            }
        }
        for h in 0..hidden {
            w2[h] -= lr * (gw2[h] + l2 * w2[h]);
            b1[h] -= lr * gb1[h];
            for j in 0..d {
                w1[h][j] -= lr * (gw1[h][j] + l2 * w1[h][j]);
            }
        }
        b2 -= lr * gb2;
    }
    // predict on full data
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let mut o = b2;
            for h in 0..hidden {
                let mut sum = b1[h];
                for j in 0..d {
                    sum += w1[h][j] * ((row[j] - mean_of(&xt, j)) / sd_of(&xt, j));
                }
                o += w2[h] * sum.tanh();
            }
            o * ys + ym
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn mean_of(x: &[Vec<f64>], j: usize) -> f64 {
    let col: Vec<f64> = x.iter().map(|r| r[j]).collect();
    mathx::mean(&col)
}

fn sd_of(x: &[Vec<f64>], j: usize) -> f64 {
    let col: Vec<f64> = x.iter().map(|r| r[j]).collect();
    let s = mathx::std_dev(&col, 0);
    if s > 1e-12 {
        s
    } else {
        1.0
    }
}

fn rbf_network(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let centers = int_p(p, "centers", 8).clamp(1, 128) as usize;
    let gamma_p = num_p(p, "gamma", 0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0xB0B);
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, _, _) = standardize(&xt);
    let nt = z.len();
    let k = centers.min(nt);
    let mut cidx: Vec<usize> = (0..nt).collect();
    for i in (1..nt).rev() {
        let j = rng.gen_range(0..=i);
        cidx.swap(i, j);
    }
    let centers_v: Vec<Vec<f64>> = cidx[..k].iter().map(|i| z[*i].clone()).collect();
    let gamma = if gamma_p > 0.0 {
        gamma_p
    } else {
        let mut acc = 0.0;
        let mut cnt = 0usize;
        for a in 0..k.min(8) {
            for b in 0..k.min(8) {
                if a != b {
                    acc += centers_v[a].iter().zip(centers_v[b].iter()).map(|(u, v)| (u - v) * (u - v)).sum::<f64>();
                    cnt += 1;
                }
            }
        }
        if cnt == 0 || acc <= 0.0 {
            1.0
        } else {
            (cnt as f64) / acc
        }
    };
    let phi: Vec<Vec<f64>> = z
        .iter()
        .map(|row| {
            centers_v
                .iter()
                .map(|c| {
                    let d2: f64 = row.iter().zip(c.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                    (-gamma * d2).exp()
                })
                .collect()
        })
        .collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&phi, &yt, 1e-6);
    let xm: Vec<f64> = (0..d).map(|j| mean_of(&xt, j)).collect();
    let xs: Vec<f64> = (0..d).map(|j| sd_of(&xt, j)).collect();
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let zr: Vec<f64> = (0..d).map(|j| (row[j] - xm[j]) / xs[j]).collect();
            let mut o = b;
            for (ci, c) in centers_v.iter().enumerate() {
                let d2: f64 = zr.iter().zip(c.iter()).map(|(a, bb)| (a - bb) * (a - bb)).sum();
                o += w[ci] * (-gamma * d2).exp();
            }
            o
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn dnn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let h1 = int_p(p, "hidden1", 16).clamp(1, 256) as usize;
    let h2 = int_p(p, "hidden2", 8).clamp(1, 256) as usize;
    let lr0 = num_p(p, "lr", 0.05);
    let epochs = int_p(p, "epochs", 100).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 1e-4);
    let dropout = num_p(p, "dropout", 0.0).clamp(0.0, 0.9);
    let lr_decay = num_p(p, "lr_decay", 1.0).clamp(0.5, 1.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 1200).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0xD11);
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, _, _) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let nt = z.len();
    let init = |rng: &mut StdRng, fan_in: usize| -> f64 { rng.gen_range(-1.0..1.0) / (fan_in as f64).sqrt() };
    let mut w1 = vec![vec![0.0; d]; h1];
    let mut b1 = vec![0.0; h1];
    let mut w2 = vec![vec![0.0; h1]; h2];
    let mut b2 = vec![0.0; h2];
    let mut w3 = vec![0.0; h2];
    let mut b3 = 0.0f64;
    for a in 0..h1 {
        for j in 0..d {
            w1[a][j] = init(&mut rng, d);
        }
    }
    for a in 0..h2 {
        for j in 0..h1 {
            w2[a][j] = init(&mut rng, h1);
        }
    }
    for a in 0..h2 {
        w3[a] = init(&mut rng, h2);
    }
    let mut lr = lr0;
    for _ in 0..epochs {
        let mut a1 = vec![vec![0.0f64; h1]; nt];
        let mut a2 = vec![vec![0.0f64; h2]; nt];
        for i in 0..nt {
            for a in 0..h1 {
                let mut s = b1[a];
                for j in 0..d {
                    s += w1[a][j] * z[i][j];
                }
                let act = s.tanh();
                a1[i][a] = if dropout > 0.0 && rng.gen::<f64>() < dropout { 0.0 } else { act / (1.0 - dropout) };
            }
            for a in 0..h2 {
                let mut s = b2[a];
                for j in 0..h1 {
                    s += w2[a][j] * a1[i][j];
                }
                let act = s.tanh();
                a2[i][a] = if dropout > 0.0 && rng.gen::<f64>() < dropout { 0.0 } else { act / (1.0 - dropout) };
            }
        }
        let mut err = vec![0.0f64; nt];
        for i in 0..nt {
            let mut o = b3;
            for a in 0..h2 {
                o += w3[a] * a2[i][a];
            }
            err[i] = o - yz[i];
        }
        let mut gw3 = vec![0.0; h2];
        let mut gb3 = 0.0f64;
        let mut gw2 = vec![vec![0.0; h1]; h2];
        let mut gb2 = vec![0.0; h2];
        let mut gw1 = vec![vec![0.0; d]; h1];
        let mut gb1 = vec![0.0; h1];
        for i in 0..nt {
            let e = err[i] / nt as f64;
            gb3 += e;
            for a in 0..h2 {
                gw3[a] += e * a2[i][a];
                let delta2 = e * w3[a] * (1.0 - a2[i][a] * a2[i][a]);
                gb2[a] += delta2;
                for j in 0..h1 {
                    gw2[a][j] += delta2 * a1[i][j];
                }
                for j in 0..h1 {
                    let delta1 = delta2 * w2[a][j] * (1.0 - a1[i][j] * a1[i][j]);
                    gb1[j] += delta1;
                    for q in 0..d {
                        gw1[j][q] += delta1 * z[i][q];
                    }
                }
            }
        }
        for a in 0..h2 {
            w3[a] -= lr * (gw3[a] + l2 * w3[a]);
            b2[a] -= lr * gb2[a];
            for j in 0..h1 {
                w2[a][j] -= lr * (gw2[a][j] + l2 * w2[a][j]);
            }
        }
        for a in 0..h1 {
            b1[a] -= lr * gb1[a];
            for j in 0..d {
                w1[a][j] -= lr * (gw1[a][j] + l2 * w1[a][j]);
            }
        }
        b3 -= lr * gb3;
        lr *= lr_decay;
    }
    let xm: Vec<f64> = (0..d).map(|j| mean_of(&xt, j)).collect();
    let xs: Vec<f64> = (0..d).map(|j| sd_of(&xt, j)).collect();
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let zr: Vec<f64> = (0..d).map(|j| (row[j] - xm[j]) / xs[j]).collect();
            let mut a1v = vec![0.0; h1];
            for a in 0..h1 {
                let mut s = b1[a];
                for j in 0..d {
                    s += w1[a][j] * zr[j];
                }
                a1v[a] = s.tanh();
            }
            let mut a2v = vec![0.0; h2];
            for a in 0..h2 {
                let mut s = b2[a];
                for j in 0..h1 {
                    s += w2[a][j] * a1v[j];
                }
                a2v[a] = s.tanh();
            }
            let mut o = b3;
            for a in 0..h2 {
                o += w3[a] * a2v[a];
            }
            o * ys + ym
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn elm(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 32).clamp(1, 512) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed ^ 0xE1A);
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, _, _) = standardize(&xt);
    let mut w = vec![vec![0.0; d]; hidden];
    let mut b = vec![0.0; hidden];
    for h in 0..hidden {
        for j in 0..d {
            w[h][j] = rng.gen_range(-1.0..1.0);
        }
        b[h] = rng.gen_range(-1.0..1.0);
    }
    let phi: Vec<Vec<f64>> = z
        .iter()
        .map(|row| {
            (0..hidden)
                .map(|h| {
                    let mut s = b[h];
                    for j in 0..d {
                        s += w[h][j] * row[j];
                    }
                    s.tanh()
                })
                .collect()
        })
        .collect();
    let (beta, b0) = ridge_fit(&phi, &yt, 1e-6);
    let xm: Vec<f64> = (0..d).map(|j| mean_of(&xt, j)).collect();
    let xs: Vec<f64> = (0..d).map(|j| sd_of(&xt, j)).collect();
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let zr: Vec<f64> = (0..d).map(|j| (row[j] - xm[j]) / xs[j]).collect();
            let mut o = b0;
            for h in 0..hidden {
                let mut s = b[h];
                for j in 0..d {
                    s += w[h][j] * zr[j];
                }
                o += beta[h] * s.tanh();
            }
            o
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/// Run one of the 1359 built-in algorithms.
pub fn run(name: &str, params: &Value, s: &Samples, _seed: u64) -> AppResult<AlgoOut> {
    if s.cols.is_empty() {
        return Err(AppError::algo("至少需要一个输入变量"));
    }
    let p = params;
    match name {
        "加权求和" => weighted_sum(s, p),
        "加权平均" => weighted_avg(s, p),
        "线性组合（含截距）" => linear_combo(s, p),
        "利润模型" => profit_model(s, p),
        "复利终值" => compound_value(s, p),
        "等额本息月供" => annuity_payment(s, p),
        "欧式看涨期权收益" => call_payoff(s, p),
        "欧式看跌期权收益" => put_payoff(s, p),
        "幂函数模型" => power_model(s, p),
        "净现值（NPV）" => run_npv(s, p),
        "内部收益率（IRR）" => run_irr(s, p),
        "年金现值" => run_annuity_pv(s, p),
        "贷款余额（剩余本金）" => run_loan_balance(s, p),
        "税后利润" => run_after_tax_profit(s, p),
        "盈亏平衡销量" => run_breakeven_qty(s, p),
        "线性回归（OLS）" => linear_regression(s, p),
        "岭回归（Ridge）" => ridge_regression(s, p),
        "逻辑回归（概率）" => logistic_regression(s, p),
        "K近邻回归（KNN）" => knn_regression(s, p),
        "决策树回归（CART）" => cart_regression(s, p),
        "Lasso 回归" => lasso_regression(s, p),
        "弹性网（Elastic Net）" => lasso_regression(s, p),
        "随机森林回归" => random_forest(s, p),
        "梯度提升树（GBRT）" => gbrt(s, p),
        "高斯朴素贝叶斯（概率）" => gaussian_nb(s, p),
        "多层感知机（MLP）" => mlp_regression(s, p),
        "径向基网络（RBF）" => rbf_network(s, p),
        "深度神经网络（DNN）" => dnn(s, p),
        "极限学习机（ELM）" => elm(s, p),
        _ => match crate::algo_ext2::run(name, p, s) {
            Ok(o) => Ok(o),
            Err(e) if e.message.starts_with("未知算法") => match crate::algo_ext::run(name, p, s) {
                Ok(o) => Ok(o),
                Err(e2) if e2.message.starts_with("未知算法") => match crate::algo_ext3::run(name, p, s) {
                    Ok(o) => Ok(o),
                    Err(e3) if e3.message.starts_with("未知算法") => match crate::algo_ext4::run(name, p, s) {
                        Ok(o) => Ok(o),
                        Err(e4) if e4.message.starts_with("未知算法") => crate::algo_ext5::run(name, p, s),
                        Err(e4) => Err(e4),
                    },
                    Err(e3) => Err(e3),
                },
                Err(e2) => Err(e2),
            },
            Err(e) => Err(e),
        },
    }
}

/// R² of predicted values against observed (for tests / diagnostics).
pub fn r2_score(y_true: &[f64], y_pred: &[f64]) -> f64 {
    let n = y_true.len().min(y_pred.len());
    if n == 0 {
        return f64::NAN;
    }
    let mean_v = mathx::mean(&y_true[..n]);
    let sst: f64 = y_true[..n].iter().map(|v| (v - mean_v).powi(2)).sum();
    let sse: f64 = (0..n).map(|i| (y_true[i] - y_pred[i]).powi(2)).sum();
    if sst <= 0.0 {
        return f64::NAN;
    }
    1.0 - sse / sst
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn samples() -> Samples {
        Samples {
            names: vec!["售价".into(), "成本".into(), "销量".into()],
            cols: vec![vec![100.0, 110.0, 120.0], vec![40.0, 50.0, 60.0], vec![10.0, 20.0, 30.0]],
        }
    }

    #[test]
    fn weighted_sum_and_avg() {
        let s = samples();
        let out = run("加权求和", &json!({"w1": 1.0, "w2": 2.0, "w3": 3.0}), &s, 0).unwrap();
        assert!((out.values[0] - (100.0 + 80.0 + 30.0)).abs() < 1e-9);
        let out = run("加权平均", &json!({"weights": [1.0, 1.0, 2.0]}), &s, 0).unwrap();
        assert!((out.values[0] - (100.0 + 40.0 + 20.0) / 4.0).abs() < 1e-9);
    }

    #[test]
    fn profit_model_picks_columns() {
        let s = samples();
        let out = run("利润模型", &json!({"fixed_cost": 50.0}), &s, 0).unwrap();
        assert!((out.values[0] - ((100.0 - 40.0) * 10.0 - 50.0)).abs() < 1e-9);
    }

    #[test]
    fn finance_formulas() {
        let s = Samples { names: vec!["x".into()], cols: vec![vec![100.0]] };
        let out = run("复利终值", &json!({}), &s, 0);
        // needs 3 inputs -> error
        assert!(out.is_err());
        let s3 = Samples { names: vec!["本金".into(), "利率".into(), "期数".into()], cols: vec![vec![1000.0], vec![0.1], vec![2.0]] };
        let out = run("复利终值", &json!({}), &s3, 0).unwrap();
        assert!((out.values[0] - 1210.0).abs() < 1e-9);
        let out = run("等额本息月供", &json!({}), &s3, 0).unwrap();
        let expect = 1000.0 * 0.1 * 1.21 / 0.21;
        assert!((out.values[0] - expect).abs() < 1e-9);
    }

    #[test]
    fn npv_and_irr() {
        let s = Samples {
            names: vec!["初始".into(), "r".into(), "cf1".into(), "cf2".into()],
            cols: vec![vec![100.0], vec![0.1], vec![60.0], vec![60.0]],
        };
        let out = run("净现值（NPV）", &json!({}), &s, 0).unwrap();
        let expect = -100.0 + 60.0 / 1.1 + 60.0 / 1.21;
        assert!((out.values[0] - expect).abs() < 1e-9);
        let s2 = Samples { names: vec!["初始".into(), "cf1".into(), "cf2".into()], cols: vec![vec![100.0], vec![60.0], vec![60.0]] };
        let out = run("内部收益率（IRR）", &json!({"guess": 0.1}), &s2, 0).unwrap();
        // IRR satisfies 60/(1+r)+60/(1+r)^2 = 100 -> ~0.13066
        let r = out.values[0];
        assert!(r.is_finite());
        assert!((60.0 / (1.0 + r) + 60.0 / (1.0 + r).powi(2) - 100.0).abs() < 1e-3);
    }

    #[test]
    fn option_payoffs_and_breakeven() {
        let s = Samples { names: vec!["spot".into()], cols: vec![vec![90.0, 120.0]] };
        let out = run("欧式看涨期权收益", &json!({"strike": 100.0}), &s, 0).unwrap();
        assert_eq!(out.values, vec![0.0, 20.0]);
        let out = run("欧式看跌期权收益", &json!({"strike": 100.0}), &s, 0).unwrap();
        assert_eq!(out.values, vec![10.0, 0.0]);
        let s2 = Samples { names: vec!["p".into(), "c".into()], cols: vec![vec![10.0, 5.0], vec![6.0, 6.0]] };
        let out = run("盈亏平衡销量", &json!({"fixed_cost": 400.0}), &s2, 0).unwrap();
        assert!((out.values[0] - 100.0).abs() < 1e-9);
        assert!(out.values[1].is_nan());
    }

    #[test]
    fn ols_ridge_recover_linear() {
        let n = 200;
        let x1: Vec<f64> = (0..n).map(|i| i as f64 * 0.1).collect();
        let x2: Vec<f64> = (0..n).map(|i| ((i * 7) % 13) as f64).collect();
        let y: Vec<f64> = (0..n).map(|i| 3.0 + 2.0 * x1[i] - 1.5 * x2[i]).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1.clone(), x2.clone(), y.clone()] };
        let out = run("线性回归（OLS）", &json!({}), &s, 0).unwrap();
        let r2 = r2_score(&y, &out.values);
        assert!(r2 > 0.9999, "r2={}", r2);
        let out = run("岭回归（Ridge）", &json!({"alpha": 0.01}), &s, 0).unwrap();
        assert!(r2_score(&y, &out.values) > 0.999);
    }

    #[test]
    fn cart_and_forest_fit_nonlinear() {
        let n = 400;
        let x1: Vec<f64> = (0..n).map(|i| (i as f64) / 40.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| ((i * 37) % 100) as f64 / 100.0).collect();
        let y: Vec<f64> = (0..n).map(|i| if x1[i] > 5.0 { 10.0 + x2[i] } else { 2.0 * x2[i] }).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1, x2, y.clone()] };
        let out = run("决策树回归（CART）", &json!({"max_depth": 4, "min_samples_leaf": 10}), &s, 0).unwrap();
        assert!(r2_score(&y, &out.values) > 0.85, "r2={}", r2_score(&y, &out.values));
        let out = run("随机森林回归", &json!({"n_trees": 8, "max_depth": 4}), &s, 0).unwrap();
        assert!(r2_score(&y, &out.values) > 0.8);
        let out = run("梯度提升树（GBRT）", &json!({"n_estimators": 20, "learning_rate": 0.2}), &s, 0).unwrap();
        assert!(r2_score(&y, &out.values) > 0.8);
    }

    #[test]
    fn mlp_is_reproducible_with_same_seed() {
        let n = 200;
        let x1: Vec<f64> = (0..n).map(|i| (i as f64) / 50.0).collect();
        let y: Vec<f64> = x1.iter().map(|v| v.sin() * 5.0 + 10.0).collect();
        let s = Samples { names: vec!["x".into(), "y".into()], cols: vec![x1, y.clone()] };
        let a = run("多层感知机（MLP）", &json!({"seed": 7, "epochs": 60}), &s, 0).unwrap();
        let b = run("多层感知机（MLP）", &json!({"seed": 7, "epochs": 60}), &s, 0).unwrap();
        assert_eq!(a.values, b.values);
        assert!(r2_score(&y, &a.values) > 0.3, "r2={}", r2_score(&y, &a.values));
    }

    #[test]
    fn all_1359_algorithms_are_callable() {
        let s = Samples {
            names: vec!["a".into(), "b".into(), "c".into(), "d".into(), "e".into()],
            cols: vec![
                (0..60).map(|i| i as f64 * 0.5 + 90.0).collect(),
                (0..60).map(|i| ((i * 11) % 17 + 1) as f64).collect(),
                (0..60).map(|i| ((i % 9) as f64 * 0.05) + 0.05).collect(),
                (0..60).map(|i| ((i % 30) + 1) as f64).collect(),
                (0..60).map(|i| if i % 2 == 0 { 1.0 } else { 0.0 }).collect(),
            ],
        };
        let names = crate::algo_meta::algo_names();
        assert_eq!(names.len(), crate::algo_meta::BUILTIN_ALGORITHM_COUNT);
        for n in &names {
            let meta = crate::algo_meta::meta_of(n).unwrap();
            let out = run(n, &meta.defaults, &s, 0);
            assert!(out.is_ok(), "algo {} failed: {:?}", n, out.err());
            let o = out.unwrap();
            assert_eq!(o.values.len(), 60, "algo {} output len", n);
        }
    }
}
