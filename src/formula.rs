//! Main formula engine: tokenizer + recursive-descent parser + vectorised evaluator.
//! No `eval`, whitelist-only functions, errors carry a char position.

use crate::dist;
use crate::mathx;
use crate::model::{BindingView, FormulaCheck};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct FErr {
    pub pos: usize,
    pub message: String,
}

impl FErr {
    fn new(pos: usize, msg: impl Into<String>) -> Self {
        Self { pos, message: msg.into() }
    }
}

#[derive(Debug, Clone)]
pub enum Expr {
    Num(f64),
    Var(String),
    Neg(Box<Expr>),
    Bin(char, Box<Expr>, Box<Expr>),
    /// Comparison: 0 `<`, 1 `>`, 2 `<=`, 3 `>=`, 4 `==`, 5 `!=` (yields 1.0 / 0.0).
    Cmp(u8, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
    Comma,
    Lt,
    Gt,
    Le,
    Ge,
    Eq,
    Ne,
    End,
}

fn is_ident_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_' || ('\u{4e00}'..='\u{9fa5}').contains(&c)
}

fn is_ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || ('\u{4e00}'..='\u{9fa5}').contains(&c)
}

fn tokenize(src: &str) -> Result<Vec<(Tok, usize)>, FErr> {
    let chars: Vec<char> = src.chars().collect();
    let mut out: Vec<(Tok, usize)> = Vec::new();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && i + 1 < chars.len() && chars[i + 1].is_ascii_digit()) {
            let start = i;
            let mut s = String::new();
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                s.push(chars[i]);
                i += 1;
            }
            // exponent part: 1e-3
            if i < chars.len() && (chars[i] == 'e' || chars[i] == 'E') {
                let mut j = i + 1;
                if j < chars.len() && (chars[j] == '+' || chars[j] == '-') {
                    j += 1;
                }
                if j < chars.len() && chars[j].is_ascii_digit() {
                    s.push('e');
                    i += 1;
                    if chars[i] == '+' || chars[i] == '-' {
                        s.push(chars[i]);
                        i += 1;
                    }
                    while i < chars.len() && chars[i].is_ascii_digit() {
                        s.push(chars[i]);
                        i += 1;
                    }
                }
            }
            let v: f64 = s.parse().map_err(|_| FErr::new(start, format!("非法数字 '{}'", s)))?;
            out.push((Tok::Num(v), start));
            continue;
        }
        if is_ident_start(c) {
            let start = i;
            let mut s = String::new();
            while i < chars.len() && is_ident_char(chars[i]) {
                s.push(chars[i]);
                i += 1;
            }
            out.push((Tok::Ident(s), start));
            continue;
        }
        let next = if i + 1 < chars.len() { Some(chars[i + 1]) } else { None };
        let (tok, width) = match c {
            '+' => (Tok::Plus, 1),
            '-' => (Tok::Minus, 1),
            '*' => (Tok::Star, 1),
            '/' => (Tok::Slash, 1),
            '^' => (Tok::Caret, 1),
            '(' => (Tok::LParen, 1),
            ')' => (Tok::RParen, 1),
            ',' => (Tok::Comma, 1),
            '<' => (if next == Some('=') { Tok::Le } else { Tok::Lt }, if next == Some('=') { 2 } else { 1 }),
            '>' => (if next == Some('=') { Tok::Ge } else { Tok::Gt }, if next == Some('=') { 2 } else { 1 }),
            '=' => {
                if next == Some('=') {
                    (Tok::Eq, 2)
                } else {
                    return Err(FErr::new(i, "无法识别的字符 '='（比较请使用 ==）"));
                }
            }
            '!' => {
                if next == Some('=') {
                    (Tok::Ne, 2)
                } else {
                    return Err(FErr::new(i, "无法识别的字符 '!'（不等请使用 !=）"));
                }
            }
            other => return Err(FErr::new(i, format!("无法识别的字符 '{}'", other))),
        };
        out.push((tok, i));
        i += width;
    }
    out.push((Tok::End, chars.len()));
    Ok(out)
}

struct Parser {
    toks: Vec<(Tok, usize)>,
    pos: usize,
    custom: bool,
}

impl Parser {
    fn peek(&self) -> &Tok {
        &self.toks[self.pos].0
    }
    fn peek_pos(&self) -> usize {
        self.toks[self.pos].1
    }
    fn next(&mut self) -> (Tok, usize) {
        let t = self.toks[self.pos].clone();
        if self.pos + 1 < self.toks.len() {
            self.pos += 1;
        }
        t
    }

    fn parse_expr(&mut self) -> Result<Expr, FErr> {
        let left = self.parse_add()?;
        let code = match self.peek() {
            Tok::Lt => Some(0u8),
            Tok::Gt => Some(1),
            Tok::Le => Some(2),
            Tok::Ge => Some(3),
            Tok::Eq => Some(4),
            Tok::Ne => Some(5),
            _ => None,
        };
        if let Some(c) = code {
            self.next();
            let right = self.parse_add()?;
            return Ok(Expr::Cmp(c, Box::new(left), Box::new(right)));
        }
        Ok(left)
    }

    fn parse_add(&mut self) -> Result<Expr, FErr> {
        let mut left = self.parse_term()?;
        loop {
            match self.peek() {
                Tok::Plus => {
                    self.next();
                    let right = self.parse_term()?;
                    left = Expr::Bin('+', Box::new(left), Box::new(right));
                }
                Tok::Minus => {
                    self.next();
                    let right = self.parse_term()?;
                    left = Expr::Bin('-', Box::new(left), Box::new(right));
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_term(&mut self) -> Result<Expr, FErr> {
        let mut left = self.parse_unary()?;
        loop {
            match self.peek() {
                Tok::Star => {
                    self.next();
                    let right = self.parse_unary()?;
                    left = Expr::Bin('*', Box::new(left), Box::new(right));
                }
                Tok::Slash => {
                    self.next();
                    let right = self.parse_unary()?;
                    left = Expr::Bin('/', Box::new(left), Box::new(right));
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<Expr, FErr> {
        match self.peek() {
            Tok::Minus => {
                self.next();
                let e = self.parse_unary()?;
                Ok(Expr::Neg(Box::new(e)))
            }
            Tok::Plus => {
                self.next();
                self.parse_unary()
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<Expr, FErr> {
        let base = self.parse_atom()?;
        if *self.peek() == Tok::Caret {
            self.next();
            let exp = self.parse_unary()?;
            Ok(Expr::Bin('^', Box::new(base), Box::new(exp)))
        } else {
            Ok(base)
        }
    }

    fn parse_atom(&mut self) -> Result<Expr, FErr> {
        let (tok, pos) = self.next();
        match tok {
            Tok::Num(v) => Ok(Expr::Num(v)),
            Tok::Ident(name) => {
                if *self.peek() == Tok::LParen {
                    self.next();
                    let mut args: Vec<Expr> = Vec::new();
                    if *self.peek() == Tok::RParen {
                        self.next();
                    } else {
                        loop {
                            args.push(self.parse_expr()?);
                            match self.peek() {
                                Tok::Comma => {
                                    self.next();
                                }
                                Tok::RParen => {
                                    self.next();
                                    break;
                                }
                                _ => {
                                    return Err(FErr::new(self.peek_pos(), "缺少右括号"));
                                }
                            }
                        }
                    }
                    let lname = name.to_ascii_lowercase();
                    let unary_known = matches!(
                        lname.as_str(),
                        "abs" | "sqrt" | "exp" | "ln" | "log" | "log10" | "log2" | "round" | "floor" | "ceil" | "sign"
                            | "sin" | "cos" | "tan" | "asin" | "acos" | "atan" | "sinh" | "cosh" | "tanh"
                    );
                    let binary_known = matches!(lname.as_str(), "pow" | "mod" | "atan2" | "hypot");
                    let ternary_known = matches!(lname.as_str(), "if" | "clamp");
                    let base_known = unary_known || binary_known || ternary_known || lname == "min" || lname == "max";
                    // V1.4 aggregate-statistics dialect (custom metrics): mean(), std(), quantile(95), prob_gt(v) …
                    let custom_known = matches!(
                        lname.as_str(),
                        "mean" | "median" | "mode" | "std" | "var" | "sem" | "cv" | "iqr" | "sum" | "count" | "quantile"
                            | "percentile" | "prob_gt" | "prob_lt" | "skew" | "kurt" | "pow"
                    );
                    if !base_known && !(self.custom && custom_known) {
                        return Err(FErr::new(pos, format!("未知函数 {}", name)));
                    }
                    if self.custom && custom_known && !base_known {
                        if args.len() > 2 {
                            return Err(FErr::new(pos, format!("函数 {} 最多 2 个参数", lname)));
                        }
                    } else if unary_known {
                        if args.len() != 1 {
                            return Err(FErr::new(pos, format!("函数 {} 需要 1 个参数", lname)));
                        }
                    } else if binary_known {
                        if args.len() != 2 {
                            return Err(FErr::new(pos, format!("函数 {} 需要 2 个参数", lname)));
                        }
                    } else if ternary_known {
                        if args.len() != 3 {
                            return Err(FErr::new(pos, format!("函数 {} 需要 3 个参数", lname)));
                        }
                    } else if lname == "min" || lname == "max" {
                        if self.custom {
                            if args.len() > 2 {
                                return Err(FErr::new(pos, format!("函数 {} 最多 2 个参数", lname)));
                            }
                        } else if args.is_empty() || args.len() > 2 {
                            return Err(FErr::new(pos, format!("函数 {} 需要 1 或 2 个参数", lname)));
                        }
                    }
                    Ok(Expr::Call(lname, args))
                } else {
                    Ok(Expr::Var(name))
                }
            }
            Tok::LParen => {
                let e = self.parse_expr()?;
                match self.next() {
                    (Tok::RParen, _) => Ok(e),
                    _ => Err(FErr::new(pos, "缺少右括号")),
                }
            }
            Tok::RParen => Err(FErr::new(pos, "多余的输入 ')'")),
            Tok::End => Err(FErr::new(pos, "表达式不完整")),
            _ => Err(FErr::new(pos, "此处需要数字、变量或括号")),
        }
    }
}

/// Parse an expression string into an AST (main-formula whitelist).
pub fn parse(src: &str) -> Result<Expr, FErr> {
    parse_mode(src, false)
}

/// Parse a custom-metric expression: additionally accepts the V1.4 statistics dialect.
pub fn parse_custom(src: &str) -> Result<Expr, FErr> {
    parse_mode(src, true)
}

fn parse_mode(src: &str, custom: bool) -> Result<Expr, FErr> {
    if src.trim().is_empty() {
        return Err(FErr::new(0, "表达式不能为空"));
    }
    let toks = tokenize(src)?;
    let mut p = Parser { toks, pos: 0, custom };
    let e = p.parse_expr()?;
    if *p.peek() != Tok::End {
        return Err(FErr::new(p.peek_pos(), "多余的输入"));
    }
    Ok(e)
}

/// Collect variable names referenced by an expression (in order of appearance).
pub fn collect_vars(e: &Expr, out: &mut Vec<String>) {
    match e {
        Expr::Var(n) => {
            if !out.contains(n) {
                out.push(n.clone());
            }
        }
        Expr::Neg(a) => collect_vars(a, out),
        Expr::Bin(_, a, b) | Expr::Cmp(_, a, b) => {
            collect_vars(a, out);
            collect_vars(b, out);
        }
        Expr::Call(_, args) => {
            for a in args {
                collect_vars(a, out);
            }
        }
        Expr::Num(_) => {}
    }
}

fn apply_fn(name: &str, a: &[f64]) -> f64 {
    let x = a.first().copied().unwrap_or(f64::NAN);
    let y = a.get(1).copied().unwrap_or(f64::NAN);
    match name {
        "abs" => x.abs(),
        "sqrt" => x.sqrt(),
        "exp" => x.exp(),
        "ln" | "log" => x.ln(),
        "log10" => x.log10(),
        "log2" => x.log2(),
        "round" => x.round(),
        "floor" => x.floor(),
        "ceil" => x.ceil(),
        "sin" => x.sin(),
        "cos" => x.cos(),
        "tan" => x.tan(),
        "asin" => x.asin(),
        "acos" => x.acos(),
        "atan" => x.atan(),
        "sinh" => x.sinh(),
        "cosh" => x.cosh(),
        "tanh" => x.tanh(),
        "sign" => {
            if x > 0.0 {
                1.0
            } else if x < 0.0 {
                -1.0
            } else if x == 0.0 {
                0.0
            } else {
                f64::NAN
            }
        }
        "min" => {
            if a.len() > 1 {
                x.min(y)
            } else {
                x
            }
        }
        "max" => {
            if a.len() > 1 {
                x.max(y)
            } else {
                x
            }
        }
        "pow" => x.powf(y),
        "mod" => {
            if y == 0.0 || !y.is_finite() {
                f64::NAN
            } else {
                x - y * (x / y).floor()
            }
        }
        "atan2" => x.atan2(y),
        "hypot" => x.hypot(y),
        "if" => {
            if x != 0.0 && !x.is_nan() {
                y
            } else {
                a.get(2).copied().unwrap_or(f64::NAN)
            }
        }
        "clamp" => {
            let hi = a.get(2).copied().unwrap_or(f64::NAN);
            if x < y {
                y
            } else if x > hi {
                hi
            } else {
                x
            }
        }
        _ => f64::NAN,
    }
}

fn cmp_apply(code: u8, x: f64, y: f64) -> f64 {
    let b = match code {
        0 => x < y,
        1 => x > y,
        2 => x <= y,
        3 => x >= y,
        4 => x == y,
        _ => x != y,
    };
    if b {
        1.0
    } else {
        0.0
    }
}

fn eval_at(e: &Expr, get: &dyn Fn(&str) -> f64) -> f64 {
    match e {
        Expr::Num(v) => *v,
        Expr::Var(n) => get(n),
        Expr::Neg(a) => -eval_at(a, get),
        Expr::Bin(op, a, b) => {
            let x = eval_at(a, get);
            let y = eval_at(b, get);
            match op {
                '+' => x + y,
                '-' => x - y,
                '*' => x * y,
                '/' => x / y,
                '^' => x.powf(y),
                _ => f64::NAN,
            }
        }
        Expr::Cmp(code, a, b) => cmp_apply(*code, eval_at(a, get), eval_at(b, get)),
        Expr::Call(name, args) => {
            let vals: Vec<f64> = args.iter().map(|a| eval_at(a, get)).collect();
            apply_fn(name, &vals)
        }
    }
}

/// Evaluate the AST element-wise over the supplied variable arrays.
pub fn eval_vec(e: &Expr, vars: &HashMap<String, Vec<f64>>) -> Result<Vec<f64>, FErr> {
    let n = {
        let mut it = vars.values().map(|v| v.len());
        match it.next() {
            Some(v) => it.fold(v, |a, b| a.min(b)),
            None => 0,
        }
    };
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let v = eval_at(e, &|name| vars.get(name).and_then(|a| a.get(i)).copied().unwrap_or(f64::NAN));
        out.push(v);
    }
    Ok(out)
}

/// Evaluate a scalar expression over an array, binding `x` to each element (custom metrics).
pub fn eval_scalar_over(expr: &str, arr: &[f64]) -> Result<f64, String> {
    let e = parse(expr).map_err(|er| er.message)?;
    let mut vars: Vec<String> = Vec::new();
    collect_vars(&e, &mut vars);
    for v in &vars {
        if v != "x" {
            return Err(format!("未知变量 {}", v));
        }
    }
    let mut acc = 0.0f64;
    let mut cnt = 0usize;
    for x in arr {
        let v = eval_at(&e, &|name| if name == "x" { *x } else { f64::NAN });
        if v.is_finite() {
            acc += v;
            cnt += 1;
        }
    }
    if cnt == 0 {
        Ok(f64::NAN)
    } else {
        Ok(acc / cnt as f64)
    }
}

/// Validate a formula expression against a list of defined variables.
pub fn check_expr(expr: &str, defined: &[String]) -> (Result<Expr, FErr>, Vec<String>) {
    match parse(expr) {
        Err(e) => (Err(e), Vec::new()),
        Ok(ast) => {
            let mut vars = Vec::new();
            collect_vars(&ast, &mut vars);
            let undefined: Vec<String> = vars.iter().filter(|v| !defined.contains(v)).cloned().collect();
            if let Some(u) = undefined.first() {
                // position of the first undefined variable occurrence
                let pos = find_var_pos(expr, u).unwrap_or(0);
                return (Err(FErr::new(pos, format!("未知变量 {}", u))), undefined);
            }
            (Ok(ast), Vec::new())
        }
    }
}

fn find_var_pos(src: &str, name: &str) -> Option<usize> {
    let chars: Vec<char> = src.chars().collect();
    let target: Vec<char> = name.chars().collect();
    if target.is_empty() || target.len() > chars.len() {
        return None;
    }
    for i in 0..=(chars.len() - target.len()) {
        if chars[i..i + target.len()] == target[..] {
            let before_ok = i == 0 || !is_ident_char(chars[i - 1]);
            let after_ok = i + target.len() >= chars.len() || !is_ident_char(chars[i + target.len()]);
            if before_ok && after_ok {
                return Some(i);
            }
        }
    }
    None
}

/// A parsed binding line.
#[derive(Debug, Clone)]
pub struct Binding {
    pub var: String,
    pub kind: String, // "column" | "dist"
    pub column: Option<String>,
    pub dist: Option<String>,
    pub params: Option<Vec<f64>>,
    pub ok: bool,
    pub note: String,
}

pub fn valid_var_name(v: &str) -> bool {
    let mut cs = v.chars();
    match cs.next() {
        Some(c) if is_ident_start(c) => cs.all(is_ident_char),
        _ => false,
    }
}

/// Parse one binding line: `var = 列名` or `var : 分布, p1, p2`.
pub fn parse_binding(line: &str, columns: &[String]) -> Option<Binding> {
    let s = line.trim();
    if s.is_empty() || s.starts_with('#') {
        return None;
    }
    if let Some(idx) = s.find('=') {
        let var = s[..idx].trim().to_string();
        let col = s[idx + 1..].trim().to_string();
        let mut ok = true;
        let mut note = String::new();
        if !valid_var_name(&var) {
            ok = false;
            note = format!("变量名「{}」不合法", var);
        } else if col.is_empty() {
            ok = false;
            note = "缺少列名".into();
        } else if !columns.iter().any(|c| c == &col) {
            ok = false;
            note = format!("列「{}」不存在", col);
        }
        return Some(Binding { var, kind: "column".into(), column: Some(col), dist: None, params: None, ok, note });
    }
    if let Some(idx) = s.find(':') {
        let var = s[..idx].trim().to_string();
        let rest = s[idx + 1..].trim();
        let parts: Vec<&str> = rest.split(',').map(|p| p.trim()).collect();
        let dname = parts.first().copied().unwrap_or("").to_string();
        let mut ok = true;
        let mut note = String::new();
        if !valid_var_name(&var) {
            ok = false;
            note = format!("变量名「{}」不合法", var);
        }
        let resolved = dist::resolve_name(&dname);
        if resolved.is_none() {
            ok = false;
            note = format!("未知分布「{}」", dname);
            return Some(Binding { var, kind: "dist".into(), column: None, dist: None, params: None, ok, note });
        }
        let d = resolved.unwrap_or_default();
        let rest_parts = &parts[1..];
        let mut params: Vec<f64> = Vec::new();
        let mut bad_param = false;
        for p in rest_parts {
            if p.is_empty() {
                continue;
            }
            match p.parse::<f64>() {
                Ok(v) if v.is_finite() => params.push(v),
                _ => {
                    bad_param = true;
                }
            }
        }
        if bad_param {
            ok = false;
            note = "参数必须为有限数字".into();
        }
        let need = dist::param_count(&d).unwrap_or(0);
        let params_opt = if params.is_empty() {
            if d == "empirical" || need == 0 {
                None
            } else {
                // empty → auto fit this distribution
                None
            }
        } else {
            if params.len() != need {
                ok = false;
                note = format!("分布「{}」需要 {} 个参数，收到 {}", dist::label_zh(&d), need, params.len());
            } else if dist::normalize_params(&d, &params).is_none() {
                ok = false;
                note = "分布参数超出合法范围".into();
            }
            Some(params)
        };
        return Some(Binding { var, kind: "dist".into(), column: None, dist: Some(d), params: params_opt, ok, note });
    }
    Some(Binding { var: s.to_string(), kind: "column".into(), column: None, dist: None, params: None, ok: false, note: "无法识别的绑定行".into() })
}

/// Full validation used by `validate_formula` and `run_simulation`.
pub fn validate(expr: &str, binding_lines: &[String], columns: &[String]) -> FormulaCheck {
    let mut views: Vec<BindingView> = Vec::new();
    let mut defined: Vec<String> = Vec::new();
    for line in binding_lines {
        if let Some(b) = parse_binding(line, columns) {
            if b.ok {
                defined.push(b.var.clone());
            }
            views.push(BindingView {
                var: b.var,
                kind: b.kind,
                column: b.column,
                dist: b.dist,
                params: b.params,
                ok: b.ok,
                note: b.note,
            });
        }
    }
    match check_expr(expr, &defined) {
        (Err(e), undefined) => FormulaCheck {
            ok: false,
            pos: Some(e.pos),
            message: e.message,
            n_vars: defined.len(),
            undefined,
            bindings: views,
        },
        (Ok(ast), _) => {
            let mut vars = Vec::new();
            collect_vars(&ast, &mut vars);
            FormulaCheck { ok: true, pos: None, message: String::new(), n_vars: vars.len(), undefined: Vec::new(), bindings: views }
        }
    }
}

/// Variables referenced by the expression, assuming it parses.
pub fn expr_vars(expr: &str) -> Vec<String> {
    match parse(expr) {
        Ok(ast) => {
            let mut v = Vec::new();
            collect_vars(&ast, &mut v);
            v
        }
        Err(_) => Vec::new(),
    }
}

// ---------------------------------------------------------------------------
// Custom metric evaluator: supports both
//   * V1.4 aggregate dialect: mean(), std(), quantile(95), prob_gt(100), n, pi, e
//   * V3 scalar-dialect expressions over x (e.g. sqrt(max(x, 0))) — result is averaged
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum CV {
    S(f64),
    A(Vec<f64>),
}

fn cv_map(v: &CV, f: impl Fn(f64) -> f64) -> CV {
    match v {
        CV::S(x) => CV::S(f(*x)),
        CV::A(a) => CV::A(a.iter().map(|x| f(*x)).collect()),
    }
}

fn cv_zip(a: &CV, b: &CV, f: impl Fn(f64, f64) -> f64) -> CV {
    match (a, b) {
        (CV::S(x), CV::S(y)) => CV::S(f(*x, *y)),
        (CV::A(x), CV::S(y)) => CV::A(x.iter().map(|v| f(*v, *y)).collect()),
        (CV::S(x), CV::A(y)) => CV::A(y.iter().map(|v| f(*x, *v)).collect()),
        (CV::A(x), CV::A(y)) => CV::A(x.iter().zip(y.iter()).map(|(u, v)| f(*u, *v)).collect()),
    }
}

fn cv_sorted(data: &[f64]) -> Vec<f64> {
    let mut s: Vec<f64> = data.iter().copied().filter(|v| v.is_finite()).collect();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s
}

fn aggregate(name: &str, data: &[f64]) -> f64 {
    let s = cv_sorted(data);
    let n = s.len();
    if n == 0 {
        return f64::NAN;
    }
    let mean_v = mathx::mean(&s);
    match name {
        "mean" => mean_v,
        "median" => mathx::quantile_sorted(&s, 50.0),
        "mode" => crate::stats::mode_of(&s),
        "std" => {
            if n > 1 {
                mathx::std_dev(&s, 1)
            } else {
                f64::NAN
            }
        }
        "var" => {
            if n > 1 {
                mathx::variance(&s, 1)
            } else {
                f64::NAN
            }
        }
        "sem" => {
            if n > 1 {
                mathx::std_dev(&s, 1) / (n as f64).sqrt()
            } else {
                f64::NAN
            }
        }
        "cv" => {
            if n > 1 && mean_v != 0.0 {
                mathx::std_dev(&s, 1) / mean_v
            } else {
                f64::NAN
            }
        }
        "iqr" => mathx::quantile_sorted(&s, 75.0) - mathx::quantile_sorted(&s, 25.0),
        "min" => s[0],
        "max" => s[n - 1],
        "sum" => s.iter().sum(),
        "count" => n as f64,
        "skew" => crate::stats::skewness(&s, mean_v, n),
        "kurt" => crate::stats::kurtosis(&s, mean_v, n),
        _ => f64::NAN,
    }
}

fn eval_cv(e: &Expr, arr: &[f64]) -> Result<CV, String> {
    match e {
        Expr::Num(v) => Ok(CV::S(*v)),
        Expr::Var(name) => match name.as_str() {
            "x" => Ok(CV::A(arr.to_vec())),
            "n" => Ok(CV::S(arr.len() as f64)),
            "pi" => Ok(CV::S(std::f64::consts::PI)),
            "e" => Ok(CV::S(std::f64::consts::E)),
            other => Err(format!("未知变量 {}", other)),
        },
        Expr::Neg(a) => Ok(cv_map(&eval_cv(a, arr)?, |v| -v)),
        Expr::Bin(op, a, b) => {
            let x = eval_cv(a, arr)?;
            let y = eval_cv(b, arr)?;
            Ok(cv_zip(&x, &y, |u, v| match op {
                '+' => u + v,
                '-' => u - v,
                '*' => u * v,
                '/' => u / v,
                '^' => u.powf(v),
                _ => f64::NAN,
            }))
        }
        Expr::Cmp(code, a, b) => {
            let x = eval_cv(a, arr)?;
            let y = eval_cv(b, arr)?;
            Ok(cv_zip(&x, &y, |u, v| cmp_apply(*code, u, v)))
        }
        Expr::Call(name, args) => {
            let arg_cv = |i: usize| -> Result<CV, String> {
                match args.get(i) {
                    Some(a) => eval_cv(a, arr),
                    None => Err(format!("函数 {} 缺少参数", name)),
                }
            };
            let scalar_arg = |i: usize| -> Result<f64, String> {
                match arg_cv(i)? {
                    CV::S(x) => Ok(x),
                    CV::A(a) if a.len() == 1 => Ok(a[0]),
                    CV::A(_) => Err(format!("函数 {} 的参数需为标量", name)),
                }
            };
            let data_arg = || -> Result<Vec<f64>, String> {
                if args.is_empty() {
                    return Ok(arr.to_vec());
                }
                match arg_cv(0)? {
                    CV::A(a) => Ok(a),
                    CV::S(x) => Ok(vec![x]),
                }
            };
            match name.as_str() {
                "mean" | "median" | "mode" | "std" | "var" | "sem" | "cv" | "iqr" | "sum" | "count" | "skew" | "kurt" => {
                    Ok(CV::S(aggregate(name, &data_arg()?)))
                }
                "min" | "max" => {
                    if args.len() == 2 {
                        let x = arg_cv(0)?;
                        let y = arg_cv(1)?;
                        Ok(cv_zip(&x, &y, |u, v| if name == "min" { u.min(v) } else { u.max(v) }))
                    } else {
                        Ok(CV::S(aggregate(name, &data_arg()?)))
                    }
                }
                "quantile" | "percentile" => {
                    let p = scalar_arg(0)?;
                    let s = cv_sorted(arr);
                    Ok(CV::S(mathx::quantile_sorted(&s, p)))
                }
                "prob_gt" | "prob_lt" => {
                    let t = scalar_arg(0)?;
                    let cnt = arr
                        .iter()
                        .filter(|x| if name == "prob_gt" { **x > t } else { **x < t })
                        .count();
                    Ok(CV::S(if arr.is_empty() { f64::NAN } else { cnt as f64 / arr.len() as f64 }))
                }
                "pow" | "mod" | "atan2" | "hypot" => {
                    let x = arg_cv(0)?;
                    let y = arg_cv(1)?;
                    Ok(cv_zip(&x, &y, |u, v| match name.as_str() {
                        "pow" => u.powf(v),
                        "mod" => if v == 0.0 || !v.is_finite() { f64::NAN } else { u - v * (u / v).floor() },
                        "atan2" => u.atan2(v),
                        _ => u.hypot(v),
                    }))
                }
                "abs" | "sqrt" | "exp" | "ln" | "log" | "log10" | "log2" | "round" | "floor" | "ceil" | "sign"
                | "sin" | "cos" | "tan" | "asin" | "acos" | "atan" | "sinh" | "cosh" | "tanh" => {
                    let x = arg_cv(0)?;
                    Ok(cv_map(&x, |v| match name.as_str() {
                        "abs" => v.abs(),
                        "sqrt" => v.sqrt(),
                        "exp" => v.exp(),
                        "ln" | "log" => v.ln(),
                        "log10" => v.log10(),
                        "log2" => v.log2(),
                        "round" => v.round(),
                        "floor" => v.floor(),
                        "ceil" => v.ceil(),
                        "sin" => v.sin(),
                        "cos" => v.cos(),
                        "tan" => v.tan(),
                        "asin" => v.asin(),
                        "acos" => v.acos(),
                        "atan" => v.atan(),
                        "sinh" => v.sinh(),
                        "cosh" => v.cosh(),
                        "tanh" => v.tanh(),
                        _ => {
                            if v > 0.0 {
                                1.0
                            } else if v < 0.0 {
                                -1.0
                            } else {
                                0.0
                            }
                        }
                    }))
                }
                other => Err(format!("未知函数 {}", other)),
            }
        }
    }
}

/// Evaluate a custom-metric expression over a sample array.
///
/// Accepts the V1.4 aggregate dialect (`mean()`, `std() / mean()`, `quantile(95) - quantile(5)`,
/// `prob_gt(100)`, plus `n`, `pi`, `e`) and V3 array expressions over `x`
/// (e.g. `sqrt(max(x, 0))` → mean of the element-wise result).
pub fn eval_custom_over(expr: &str, arr: &[f64]) -> Result<f64, String> {
    let ast = parse_custom(expr).map_err(|e| format!("{}（位置 {}）", e.message, e.pos))?;
    let mut vars: Vec<String> = Vec::new();
    collect_vars(&ast, &mut vars);
    for v in &vars {
        if !matches!(v.as_str(), "x" | "n" | "pi" | "e") {
            return Err(format!("未知变量 {}", v));
        }
    }
    let finite: Vec<f64> = arr.iter().copied().filter(|v| v.is_finite()).collect();
    match eval_cv(&ast, &finite)? {
        CV::S(x) => Ok(x),
        CV::A(a) => {
            let f: Vec<f64> = a.into_iter().filter(|v| v.is_finite()).collect();
            if f.is_empty() {
                Ok(f64::NAN)
            } else {
                Ok(f.iter().sum::<f64>() / f.len() as f64)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars() -> HashMap<String, Vec<f64>> {
        let mut m = HashMap::new();
        m.insert("a".to_string(), vec![1.0, 2.0, 3.0]);
        m.insert("b".to_string(), vec![10.0, 20.0, 30.0]);
        m
    }

    #[test]
    fn precedence_and_power() {
        let e = parse("1 + 2 * 3 ^ 2").unwrap();
        let v = eval_vec(&e, &vars()).unwrap();
        assert_eq!(v[0], 19.0);
    }

    #[test]
    fn power_right_assoc() {
        let e = parse("2 ^ 3 ^ 2").unwrap();
        let v = eval_vec(&e, &vars()).unwrap();
        assert_eq!(v[0], 512.0);
    }

    #[test]
    fn unary_minus_and_functions() {
        let e = parse("-a + max(a, b) - abs(-3) + sqrt(16)").unwrap();
        let v = eval_vec(&e, &vars()).unwrap();
        assert_eq!(v[0], -1.0 + 10.0 - 3.0 + 4.0);
    }

    #[test]
    fn unknown_variable_reports_position() {
        let e = parse("a + qty2 * 2").unwrap();
        let (r, undef) = check_expr("a + qty2 * 2", &["a".to_string()]);
        assert!(r.is_err());
        let err = r.err().unwrap();
        assert_eq!(err.pos, 4);
        assert!(err.message.contains("未知变量 qty2"));
        assert_eq!(undef, vec!["qty2".to_string()]);
        let _ = e;
    }

    #[test]
    fn error_positions_for_syntax() {
        let e = parse("(a + 2").err().unwrap();
        assert!(e.message.contains("缺少右括号"));
        let e = parse("a + 2)").err().unwrap();
        assert!(e.message.contains("多余的输入"));
        let e = parse("foo(a)").err().unwrap();
        assert!(e.message.contains("未知函数 foo"));
    }

    #[test]
    fn bindings_parse() {
        let cols = vec!["售价".to_string(), "成本".to_string()];
        let b = parse_binding("price = 售价", &cols).unwrap();
        assert!(b.ok);
        assert_eq!(b.kind, "column");
        let b = parse_binding("qty : 正态, 30, 5", &cols).unwrap();
        assert!(b.ok);
        assert_eq!(b.dist.as_deref(), Some("norm"));
        assert_eq!(b.params, Some(vec![30.0, 5.0]));
        let b = parse_binding("qty : 正态, 30", &cols).unwrap();
        assert!(!b.ok);
        let b = parse_binding("qty : 不存在, 1", &cols).unwrap();
        assert!(!b.ok);
        let b = parse_binding("price = 不存在", &cols).unwrap();
        assert!(!b.ok);
    }

    #[test]
    fn full_validation_ok() {
        let cols = vec!["售价".to_string()];
        let c = validate("price * 2 + qty", &["price = 售价".into(), "qty : 正态, 10, 2".into()], &cols);
        assert!(c.ok);
        assert_eq!(c.n_vars, 2);
        assert_eq!(c.bindings.len(), 2);
    }

    #[test]
    fn division_produces_non_finite() {
        let e = parse("a / 0").unwrap();
        let v = eval_vec(&e, &vars()).unwrap();
        assert!(!v[0].is_finite());
    }

    #[test]
    fn custom_dialect_aggregates() {
        let arr: Vec<f64> = (1..=100).map(|i| i as f64).collect();
        let m = eval_custom_over("mean()", &arr).unwrap();
        assert!((m - 50.5).abs() < 1e-12);
        let r = eval_custom_over("quantile(95) - quantile(5)", &arr).unwrap();
        assert!((r - (95.05 - 5.95)).abs() < 1e-9, "r={}", r);
        let p = eval_custom_over("prob_gt(90)", &arr).unwrap();
        assert!((p - 0.1).abs() < 1e-12);
        let z = eval_custom_over("std() / mean()", &arr).unwrap();
        let expect = mathx::std_dev(&arr, 1) / 50.5;
        assert!((z - expect).abs() < 1e-12);
        let ci = eval_custom_over("mean() + 1.96 * std() / sqrt(n)", &arr).unwrap();
        assert!((ci - (50.5 + 1.96 * expect * 50.5 / 10.0)).abs() < 1e-9);
    }

    #[test]
    fn custom_dialect_scalar_x_expression() {
        let arr = vec![-2.0, 2.0, -4.0, 4.0];
        let v = eval_custom_over("sqrt(max(x, 0))", &arr).unwrap();
        // mean of [0, sqrt2, 0, 2] = 1.7071
        assert!((v - (2.0f64.sqrt() + 2.0) / 4.0).abs() < 1e-9, "v={}", v);
        let unknown = eval_custom_over("mean() + foo", &arr);
        assert!(unknown.is_err());
    }
}
