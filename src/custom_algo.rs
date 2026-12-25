//! User-built (custom) algorithms: a safe, sandboxed multi-line expression script
//! evaluated element-wise per simulated sample.
//!
//! Language (a strict superset of the main formula dialect):
//!   * inputs: `x1`, `x2`, … (sampled input columns in order)
//!   * parameters: referenced by their key (numbers, ints, booleans as 0/1)
//!   * assignment lines: `name = expression` define intermediate variables
//!   * last statement is the output (a bare expression, or an assignment)
//!   * operators: + - * / ^, comparisons < <= > >= == != (yield 1 / 0)
//!   * functions: abs sqrt exp ln log log10 log2 pow mod min max round floor ceil sign
//!                sin cos tan asin acos atan sinh cosh tanh clamp(x,lo,hi) if(cond,a,b)
//!   * `#` starts a comment
//! No loops, no recursion, no I/O — execution is bounded by the script length.

use crate::algo::{AlgoOut, Samples};
use crate::algo_meta;
use crate::error::{AppError, AppResult};
use crate::formula::{self, Expr};
use crate::model::{AlgoMeta, CustomAlgo, CustomAlgoCheck, CustomParam, KeyMsg};
use serde_json::Value;
use std::collections::HashMap;

pub const MAX_PARAMS: usize = 12;
pub const MAX_INPUTS: usize = 64;
pub const MAX_SCRIPT_CHARS: usize = 4000;

const RESERVED: [&str; 27] = [
    "if", "clamp", "min", "max", "abs", "sqrt", "exp", "ln", "log", "log10", "log2", "pow", "mod", "round", "floor",
    "ceil", "sign", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "hypot",
];

fn valid_ident(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' || ('\u{4e00}'..='\u{9fa5}').contains(&c) => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || ('\u{4e00}'..='\u{9fa5}').contains(&c))
}

fn is_x_input(name: &str) -> Option<usize> {
    let rest = name.strip_prefix('x')?;
    if rest.is_empty() || !rest.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    rest.parse::<usize>().ok().filter(|k| *k >= 1)
}

fn is_reserved(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    RESERVED.contains(&lower.as_str())
}

fn err_at(pos: usize, msg: impl Into<String>) -> (usize, String) {
    (pos, msg.into())
}

/// One parsed statement with its position inside the whole script (in chars).
struct Stmt {
    lhs: Option<String>,
    ast: Expr,
    /// char offset of the start of the RHS expression
    base: usize,
}

struct Analysis {
    stmts: Vec<Stmt>,
    required_inputs: usize,
    used_params: Vec<String>,
}

fn strip_comment(line: &str) -> &str {
    match line.find('#') {
        Some(i) => &line[..i],
        None => line,
    }
}

fn parse_script(script: &str) -> Result<Vec<Stmt>, (usize, String)> {
    let mut out: Vec<Stmt> = Vec::new();
    let mut offset = 0usize;
    for raw_line in script.split('\n') {
        let line_len = raw_line.chars().count();
        let line = strip_comment(raw_line);
        let trimmed = line.trim();
        if trimmed.is_empty() {
            offset += line_len + 1;
            continue;
        }
        let lead = line.chars().take_while(|c| c.is_whitespace()).count();
        // locate a single '=' (assignment) outside comparison operators
        let chars: Vec<char> = line.chars().collect();
        let mut eq: Option<usize> = None;
        for i in 0..chars.len() {
            if chars[i] != '=' {
                continue;
            }
            let prev = if i > 0 { Some(chars[i - 1]) } else { None };
            let next = if i + 1 < chars.len() { Some(chars[i + 1]) } else { None };
            if matches!(prev, Some('<') | Some('>') | Some('!') | Some('=')) || next == Some('=') {
                continue;
            }
            eq = Some(i);
            break;
        }
        let (lhs, expr, expr_col) = match eq {
            Some(i) => {
                let left: String = chars[..i].iter().collect::<String>().trim().to_string();
                let right_start = chars[i + 1..].iter().take_while(|c| c.is_whitespace()).count() + i + 1;
                let right: String = chars[i + 1..].iter().collect::<String>().trim().to_string();
                if right.is_empty() {
                    return Err(err_at(offset + i + 1, "赋值语句缺少表达式"));
                }
                if left.is_empty() {
                    return Err(err_at(offset + i, "赋值语句缺少变量名"));
                }
                (Some(left), right, offset + right_start)
            }
            None => (None, trimmed.to_string(), offset + lead),
        };
        let _ = expr_col;
        let ast = formula::parse(&expr).map_err(|e| err_at(expr_col + e.pos, e.message))?;
        out.push(Stmt { lhs, ast, base: expr_col });
        offset += line_len + 1;
    }
    if out.is_empty() {
        return Err(err_at(0, "算法脚本不能为空"));
    }
    Ok(out)
}

fn analyze(script: &str, param_keys: &[String]) -> Result<Analysis, (usize, String)> {
    let stmts = parse_script(script)?;
    let mut defined: Vec<String> = Vec::new();
    let mut required_inputs = 0usize;
    let mut used_params: Vec<String> = Vec::new();
    for st in &stmts {
        if let Some(lhs) = &st.lhs {
            if !valid_ident(lhs) {
                return Err(err_at(st.base, format!("无效的变量名「{}」", lhs)));
            }
            if is_reserved(lhs) {
                return Err(err_at(st.base, format!("变量名「{}」是保留函数名", lhs)));
            }
            if is_x_input(lhs).is_some() {
                return Err(err_at(st.base, format!("「{}」是输入变量保留名，不能作为中间变量", lhs)));
            }
            if param_keys.contains(lhs) {
                return Err(err_at(st.base, format!("中间变量「{}」与参数同名", lhs)));
            }
            if defined.contains(lhs) {
                return Err(err_at(st.base, format!("中间变量「{}」重复定义", lhs)));
            }
        }
        let mut vars: Vec<String> = Vec::new();
        formula::collect_vars(&st.ast, &mut vars);
        for v in vars {
            if let Some(k) = is_x_input(&v) {
                if k > MAX_INPUTS {
                    return Err(err_at(st.base, format!("输入变量 x{} 超出上限 x{}", k, MAX_INPUTS)));
                }
                required_inputs = required_inputs.max(k);
            } else if param_keys.contains(&v) {
                if !used_params.contains(&v) {
                    used_params.push(v);
                }
            } else if defined.contains(&v) {
                // intermediate defined earlier
            } else {
                let extra = if param_keys.is_empty() { "（如使用参数，请先在参数列表中添加）" } else { "" };
                return Err(err_at(st.base, format!("未知变量「{}」：可用输入 x1…xN、已定义参数或前面的中间变量{}", v, extra)));
            }
        }
        if let Some(lhs) = &st.lhs {
            defined.push(lhs.clone());
        }
    }
    if required_inputs == 0 {
        return Err(err_at(0, "脚本至少需要引用一个输入变量（x1、x2…）"));
    }
    Ok(Analysis { stmts, required_inputs, used_params })
}

fn default_f64(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => s.trim().parse::<f64>().unwrap_or(0.0),
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        _ => 0.0,
    }
}

fn default_bool(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0).unwrap_or(false),
        Value::String(s) => matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes" | "是"),
        _ => false,
    }
}

/// Validate/normalise the structural fields (without evaluating the script).
pub fn normalize(c: &CustomAlgo) -> Result<CustomAlgo, (Option<usize>, String)> {
    let name = c.name.trim().to_string();
    if name.is_empty() {
        return Err((None, "算法名称不能为空".into()));
    }
    if name.chars().count() > 24 {
        return Err((None, "算法名称不能超过 24 个字符".into()));
    }
    if name.contains(':') || name.chars().any(|ch| ch.is_control()) {
        return Err((None, "算法名称不能包含冒号或控制字符".into()));
    }
    let description = c.description.trim().to_string();
    if description.chars().count() > 160 {
        return Err((None, "算法说明不能超过 160 个字符".into()));
    }
    let mut output_name = c.output_name.trim().to_string();
    if output_name.is_empty() {
        output_name = name.clone();
    }
    if output_name.chars().count() > 24 {
        return Err((None, "输出名称不能超过 24 个字符".into()));
    }
    let script = c.expr.replace("\r\n", "\n").replace('\r', "\n");
    let script = script.trim().to_string();
    if script.is_empty() {
        return Err((Some(0), "算法脚本不能为空".into()));
    }
    if script.chars().count() > MAX_SCRIPT_CHARS {
        return Err((None, format!("算法脚本不能超过 {} 个字符", MAX_SCRIPT_CHARS)));
    }
    if c.params.len() > MAX_PARAMS {
        return Err((None, format!("参数数量不能超过 {}", MAX_PARAMS)));
    }
    let mut params: Vec<CustomParam> = Vec::new();
    for (idx, p) in c.params.iter().enumerate() {
        let key = p.key.trim().to_string();
        if key.is_empty() {
            return Err((None, format!("第 {} 个参数缺少参数名", idx + 1)));
        }
        if !valid_ident(&key) {
            return Err((None, format!("参数名「{}」不是合法标识符（字母/下划线/中文开头，仅含字母数字下划线中文）", key)));
        }
        if is_reserved(&key) {
            return Err((None, format!("参数名「{}」是保留函数名", key)));
        }
        if let Some(k) = is_x_input(&key) {
            return Err((None, format!("参数名「{}」与输入变量 x{} 冲突，请改用其他名称", key, k)));
        }
        if params.iter().any(|q| q.key == key) {
            return Err((None, format!("参数名「{}」重复", key)));
        }
        let kind = match p.kind.trim().to_ascii_lowercase().as_str() {
            "" | "number" | "float" | "num" | "数字" => "number",
            "int" | "integer" | "整数" => "int",
            "bool" | "boolean" | "布尔" => "bool",
            other => return Err((None, format!("参数「{}」的类型「{}」不受支持（可选 number / int / bool）", key, other))),
        };
        let label = p.label.trim().to_string();
        if label.chars().count() > 16 {
            return Err((None, format!("参数「{}」的显示名不能超过 16 个字符", key)));
        }
        let default = match kind {
            "bool" => Value::Bool(default_bool(&p.default)),
            "int" => Value::from(default_f64(&p.default).round() as i64),
            _ => {
                let f = default_f64(&p.default);
                Value::from(if f.is_finite() { f } else { 0.0 })
            }
        };
        params.push(CustomParam { key, label, kind: kind.to_string(), default });
    }
    Ok(CustomAlgo { name, description, output_name, expr: script, params })
}

fn param_keys(c: &CustomAlgo) -> Vec<String> {
    c.params.iter().map(|p| p.key.clone()).collect()
}

/// Highest `xN` index referenced by the script (0 when invalid).
pub fn required_inputs(c: &CustomAlgo) -> usize {
    analyze(&c.expr, &param_keys(c)).map(|a| a.required_inputs).unwrap_or(1)
}

/// Metadata for the UI (name, param form, defaults, groups).
pub fn to_meta(c: &CustomAlgo) -> AlgoMeta {
    let req = required_inputs(c);
    algo_meta::meta_from_custom(c, req)
}

/// Build the variable table for a single scenario and evaluate the script.
fn eval_with(an: &Analysis, param_values: &HashMap<String, f64>, inputs: &[Vec<f64>]) -> Result<Vec<f64>, (usize, String)> {
    let mut vars: HashMap<String, Vec<f64>> = HashMap::new();
    for (i, col) in inputs.iter().enumerate() {
        vars.insert(format!("x{}", i + 1), col.clone());
    }
    for (k, v) in param_values {
        let n = inputs.first().map(|c| c.len()).unwrap_or(0);
        vars.insert(k.clone(), vec![*v; n]);
    }
    let mut last: Vec<f64> = Vec::new();
    for st in &an.stmts {
        let vals = formula::eval_vec(&st.ast, &vars).map_err(|e| (st.base + e.pos, e.message))?;
        last = vals.clone();
        if let Some(lhs) = &st.lhs {
            vars.insert(lhs.clone(), vals);
        }
    }
    Ok(last)
}

/// Mock scenarios used by the "test run" button and save-time validation.
const MOCK_ROWS: [[f64; 8]; 4] = [
    [10.0, 3.0, 2.0, 1.0, 0.5, 4.0, 6.0, 8.0],
    [12.0, 4.0, 2.5, 0.8, 0.6, 5.0, 7.0, 9.0],
    [8.0, 2.0, 1.5, 1.2, 0.4, 3.0, 5.0, 7.0],
    [15.0, 5.0, 3.0, 1.5, 0.7, 6.0, 9.0, 10.0],
];

/// Test-run a custom algorithm on a mock sample and report syntax/semantic errors.
pub fn check(c: &CustomAlgo) -> CustomAlgoCheck {
    let norm = match normalize(c) {
        Ok(n) => n,
        Err((pos, msg)) => {
            return CustomAlgoCheck { ok: false, message: msg, pos, required_inputs: 0, sample: Vec::new(), used_params: Vec::new() };
        }
    };
    let keys = param_keys(&norm);
    let an = match analyze(&norm.expr, &keys) {
        Ok(a) => a,
        Err((pos, msg)) => {
            return CustomAlgoCheck { ok: false, message: msg, pos: Some(pos), required_inputs: 0, sample: Vec::new(), used_params: Vec::new() };
        }
    };
    let mut pv: HashMap<String, f64> = HashMap::new();
    for p in &norm.params {
        pv.insert(p.key.clone(), default_f64(&p.default));
    }
    let req = an.required_inputs.min(MOCK_ROWS[0].len());
    let mut sample = Vec::new();
    for row in &MOCK_ROWS {
        let inputs: Vec<Vec<f64>> = (0..req).map(|j| vec![row[j]]).collect();
        match eval_with(&an, &pv, &inputs) {
            Ok(v) => sample.push(v.first().copied().unwrap_or(f64::NAN)),
            Err((pos, msg)) => {
                return CustomAlgoCheck { ok: false, message: msg, pos: Some(pos), required_inputs: an.required_inputs, sample: Vec::new(), used_params: an.used_params };
            }
        }
    }
    CustomAlgoCheck { ok: true, message: String::new(), pos: None, required_inputs: an.required_inputs, sample, used_params: an.used_params }
}

/// Evaluate the custom algorithm over simulated input columns.
pub fn run(c: &CustomAlgo, params: &Value, s: &Samples) -> AppResult<AlgoOut> {
    let keys = param_keys(c);
    let an = analyze(&c.expr, &keys).map_err(|(_, m)| AppError::algo(format!("自建算法「{}」脚本无效：{}", c.name, m)))?;
    let incoming = params.as_object().cloned().unwrap_or_default();
    let mut pv: HashMap<String, f64> = HashMap::new();
    for p in &c.params {
        let v = incoming.get(&p.key).cloned().unwrap_or_else(|| p.default.clone());
        let num = match p.kind.as_str() {
            "bool" => if default_bool(&v) { 1.0 } else { 0.0 },
            "int" => default_f64(&v).round(),
            _ => default_f64(&v),
        };
        pv.insert(p.key.clone(), num);
    }
    let inputs: Vec<Vec<f64>> = (0..an.required_inputs.min(s.cols.len())).map(|i| s.cols[i].clone()).collect();
    if inputs.len() < an.required_inputs {
        return Err(AppError::algo(format!("自建算法「{}」需要至少 {} 个输入变量（x1…x{}），当前只有 {} 个", c.name, an.required_inputs, an.required_inputs, s.cols.len())));
    }
    let values = eval_with(&an, &pv, &inputs).map_err(|(_, m)| AppError::algo(format!("自建算法「{}」求值失败：{}", c.name, m)))?;
    let mut notes = Vec::new();
    if an.used_params.is_empty() && !c.params.is_empty() {
        notes.push("提示：脚本未引用任何参数".to_string());
    }
    Ok(AlgoOut { values, notes })
}

/// Validate incoming params against a custom algorithm and return an `AlgoCheck`.
pub fn validate_params(c: &CustomAlgo, params: &Value) -> crate::model::AlgoCheck {
    let meta = to_meta(c);
    algo_meta::validate_meta(&meta, params)
}

/// Convenience: build a `KeyMsg` error for the command layer.
pub fn name_error(msg: impl Into<String>) -> KeyMsg {
    KeyMsg::new("name", msg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_algo(expr: &str) -> CustomAlgo {
        CustomAlgo {
            name: "利润".into(),
            description: "自建利润测试".into(),
            output_name: "利润".into(),
            expr: expr.into(),
            params: vec![
                CustomParam { key: "k".into(), label: "固定成本".into(), kind: "number".into(), default: json!(50.0) },
                CustomParam { key: "flag".into(), label: "开关".into(), kind: "bool".into(), default: json!(true) },
            ],
        }
    }

    #[test]
    fn script_evaluates_with_inputs_params_and_intermediates() {
        let c = sample_algo("rev = (x1 - x2) * x3\nprofit = rev - k\nif(flag > 0, profit, 0)");
        let chk = check(&c);
        assert!(chk.ok, "{}", chk.message);
        assert_eq!(chk.required_inputs, 3);
        assert_eq!(chk.used_params, vec!["k".to_string(), "flag".to_string()]);
        assert!(chk.sample.iter().all(|v| v.is_finite()));
        // mock row 0: (10-3)*2 - 50 = -36
        assert!((chk.sample[0] + 36.0).abs() < 1e-9, "{:?}", chk.sample);

        let s = Samples { names: vec!["p".into(), "c".into(), "q".into()], cols: vec![vec![100.0, 80.0], vec![40.0, 30.0], vec![10.0, 20.0]] };
        let out = run(&c, &json!({"k": 20.0, "flag": true}), &s).unwrap();
        assert!((out.values[0] - 580.0).abs() < 1e-9);
        assert!((out.values[1] - 980.0).abs() < 1e-9);
    }

    #[test]
    fn comparisons_and_data_guards_work() {
        let c = sample_algo("x1 > x2 ? 1 : 0");
        // C-style ternary is NOT supported; must report a syntax error rather than panic
        assert!(!check(&c).ok);
        let c = sample_algo("if(x1 > x2, (x1 - x2) / max(x1, 1), 0)");
        let chk = check(&c);
        assert!(chk.ok, "{}", chk.message);
        assert!((chk.sample[0] - 0.7).abs() < 1e-9);
    }

    #[test]
    fn validation_reports_unknown_vars_and_bad_names() {
        let mut c = sample_algo("x1 * missing");
        let chk = check(&c);
        assert!(!chk.ok);
        assert!(chk.message.contains("未知变量"));
        c.expr = "x1 * x2".into();
        c.params[0].key = "x1".into();
        let chk = check(&c);
        assert!(!chk.ok);
        assert!(chk.message.contains("冲突"));
        let mut c2 = sample_algo("x2 + 1");
        c2.expr = "k = x1 + 1".into();
        let chk = check(&c2);
        assert!(!chk.ok);
        assert!(chk.message.contains("同名"));
    }

    #[test]
    fn meta_exposes_defaults_and_required_inputs() {
        let c = normalize(&sample_algo("(x1 - x2) * x3 - k")).unwrap();
        let m = to_meta(&c);
        assert!(m.custom);
        assert_eq!(m.group, "custom");
        assert_eq!(m.min_inputs, 3);
        assert_eq!(m.defaults["k"], json!(50.0));
        assert_eq!(m.defaults["flag"], json!(true));
        let ok = validate_params(&c, &json!({"k": "12.5"}));
        assert!(ok.ok);
        assert_eq!(ok.normalized["k"], json!(12.5));
        let bad = validate_params(&c, &json!({"k": "abc"}));
        assert!(!bad.ok);
    }
}
