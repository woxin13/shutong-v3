//! 45 probability distributions: sampling, logpdf, cdf, parameter specs and moment/closed-form fitting.

use crate::mathx;
use crate::model::{FitPreview, Top3Item};
use rand::rngs::StdRng;
use rand_distr::{Beta, Distribution, Gamma};
use rand::Rng;
use std::f64::consts::PI;

/// Ordered parameter counts (same order as `PARAM_SPECS` in the Python engine).
pub fn param_count(dist: &str) -> Option<usize> {
    Some(match dist {
        "norm" => 2,
        "lognorm" => 3,
        "uniform" => 2,
        "expon" => 2,
        "triang" => 3,
        "gamma" => 3,
        "beta" => 4,
        "weibull_min" => 3,
        "t" => 3,
        "logistic" => 2,
        "laplace" => 2,
        "cauchy" => 2,
        "pareto" => 3,
        "rayleigh" => 2,
        "chi2" => 3,
        "f" => 4,
        "gumbel_r" => 2,
        "genextreme" => 3,
        "invgamma" => 3,
        "poisson" => 1,
        "binom" => 3,
        "geom" => 2,
        "nbinom" => 3,
        "randint" => 2,
        "pert" => 3,
        "invgauss" => 3,
        "gpd" => 3,
        "loglogistic" => 3,
        "halfnorm" => 2,
        "halflogistic" => 2,
        "lomax" => 2,
        "kumaraswamy" => 4,
        "erlang" => 3,
        "nakagami" => 3,
        "skewnorm" => 3,
        "burr12" => 4,
        "genlogistic" => 3,
        "maxwell" => 2,
        "chi" => 3,
        "betaprime" => 3,
        "frechet" => 3,
        "loguniform" => 2,
        "bernoulli" => 1,
        "zipf" => 2,
        "logseries" => 1,
        "empirical" => 0,
        _ => return None,
    })
}

pub const ALL_DISTS: [&str; 45] = [
    "norm", "lognorm", "uniform", "expon", "triang", "gamma", "beta", "weibull_min", "t", "logistic",
    "laplace", "cauchy", "pareto", "rayleigh", "chi2", "f", "gumbel_r", "genextreme", "invgamma",
    "poisson", "binom", "geom", "nbinom", "randint", "pert",
    "invgauss", "gpd", "loglogistic", "halfnorm", "halflogistic", "lomax", "kumaraswamy", "erlang",
    "nakagami", "skewnorm", "burr12", "genlogistic", "maxwell", "chi", "betaprime", "frechet",
    "loguniform", "bernoulli", "zipf", "logseries",
];

/// Continuous distributions used by the auto-fit pool (12 classic core + 8 V3.2 additions).
pub const CONTINUOUS_POOL: [&str; 20] = [
    "norm", "lognorm", "uniform", "expon", "triang", "gamma", "beta", "weibull_min", "t", "logistic",
    "laplace", "cauchy", "invgauss", "gpd", "loglogistic", "halfnorm", "lomax", "erlang", "nakagami", "skewnorm",
];

pub const DISCRETE_POOL: [&str; 6] = ["poisson", "binom", "geom", "nbinom", "randint", "bernoulli"];

pub fn is_discrete(dist: &str) -> bool {
    matches!(dist, "poisson" | "binom" | "geom" | "nbinom" | "randint" | "bernoulli" | "zipf" | "logseries")
}

/// Resolve Chinese / English names and common aliases to a canonical key.
pub fn resolve_name(name: &str) -> Option<String> {
    let n = name.trim();
    if n.is_empty() {
        return None;
    }
    let low = n.to_lowercase();
    let direct = ALL_DISTS.iter().find(|d| **d == low);
    if let Some(d) = direct {
        return Some(d.to_string());
    }
    let alias = match n {
        "正态" | "正态分布" => "norm",
        "对数正态" | "对数正态分布" => "lognorm",
        "均匀" | "均匀分布" => "uniform",
        "指数" | "指数分布" => "expon",
        "三角" | "三角分布" => "triang",
        "伽马" | "伽玛" | "伽马分布" => "gamma",
        "贝塔" | "贝塔分布" => "beta",
        "威布尔" | "威布尔分布" => "weibull_min",
        "t分布" | "学生t" => "t",
        "逻辑斯蒂" | "逻辑斯蒂分布" => "logistic",
        "拉普拉斯" | "拉普拉斯分布" => "laplace",
        "柯西" | "柯西分布" => "cauchy",
        "帕累托" | "帕累托分布" => "pareto",
        "瑞利" | "瑞利分布" => "rayleigh",
        "卡方" | "卡方分布" | "chi-square" | "chisq" => "chi2",
        "f分布" => "f",
        "耿贝尔" | "冈贝尔" | "gumbel" => "gumbel_r",
        "广义极值" | "gev" => "genextreme",
        "逆伽马" | "逆伽玛" => "invgamma",
        "泊松" | "泊松分布" => "poisson",
        "二项" | "二项分布" => "binom",
        "几何" | "几何分布" => "geom",
        "负二项" | "负二项分布" => "nbinom",
        "离散均匀" | "随机整数" => "randint",
        "pert分布" => "pert",
        "经验" | "经验分布" | "bootstrap" => "empirical",
        "逆高斯" | "逆高斯分布" | "瓦尔德" | "inverse gaussian" | "wald" => "invgauss",
        "广义帕累托" | "广义帕累托分布" | "genpareto" => "gpd",
        "对数逻辑斯蒂" | "对数逻辑斯蒂分布" | "fisk" => "loglogistic",
        "半正态" | "半正态分布" => "halfnorm",
        "半逻辑斯蒂" | "半逻辑斯蒂分布" => "halflogistic",
        "洛马克斯" | "洛马克斯分布" | "lomax分布" => "lomax",
        "库马拉斯瓦米" | "库马拉斯瓦米分布" => "kumaraswamy",
        "爱尔朗" | "爱尔朗分布" | "erlang分布" => "erlang",
        "中上分布" | "中上" | "nakagami分布" => "nakagami",
        "偏正态" | "偏正态分布" | "skewnormal" => "skewnorm",
        "布尔" | "布尔xii" | "burr" | "burrxii" => "burr12",
        "广义逻辑斯蒂" | "广义逻辑斯蒂分布" => "genlogistic",
        "马克士威" | "马克士威分布" | "maxwell分布" => "maxwell",
        "卡分布" | "chi分布" => "chi",
        "贝塔主" | "贝塔主分布" | "beta prime" | "betaprime分布" => "betaprime",
        "弗雷歇" | "弗雷歇分布" | "frechet分布" => "frechet",
        "对数均匀" | "对数均匀分布" => "loguniform",
        "伯努利" | "伯努利分布" | "0-1分布" => "bernoulli",
        "齐普夫" | "齐普夫分布" | "zeta分布" => "zipf",
        "对数级数" | "对数级数分布" => "logseries",
        "normal" => "norm",
        "lognormal" => "lognorm",
        "weibull" => "weibull_min",
        "gumbel" => "gumbel_r",
        "chisquare" => "chi2",
        _ => return None,
    };
    Some(alias.to_string())
}

pub fn label_zh(dist: &str) -> &'static str {
    match dist {
        "norm" => "正态分布",
        "lognorm" => "对数正态",
        "uniform" => "均匀分布",
        "expon" => "指数分布",
        "triang" => "三角分布",
        "gamma" => "伽马分布",
        "beta" => "贝塔分布",
        "weibull_min" => "威布尔分布",
        "t" => "t 分布",
        "logistic" => "逻辑斯蒂",
        "laplace" => "拉普拉斯",
        "cauchy" => "柯西分布",
        "pareto" => "帕累托分布",
        "rayleigh" => "瑞利分布",
        "chi2" => "卡方分布",
        "f" => "F 分布",
        "gumbel_r" => "耿贝尔分布",
        "genextreme" => "广义极值",
        "invgamma" => "逆伽马分布",
        "poisson" => "泊松分布",
        "binom" => "二项分布",
        "geom" => "几何分布",
        "nbinom" => "负二项分布",
        "randint" => "离散均匀",
        "pert" => "PERT 分布",
        "invgauss" => "逆高斯分布",
        "gpd" => "广义帕累托",
        "loglogistic" => "对数逻辑斯蒂",
        "halfnorm" => "半正态分布",
        "halflogistic" => "半逻辑斯蒂",
        "lomax" => "洛马克斯分布",
        "kumaraswamy" => "库马拉斯瓦米",
        "erlang" => "爱尔朗分布",
        "nakagami" => "中上分布",
        "skewnorm" => "偏正态分布",
        "burr12" => "布尔 XII 分布",
        "genlogistic" => "广义逻辑斯蒂",
        "maxwell" => "马克士威分布",
        "chi" => "卡分布",
        "betaprime" => "贝塔主分布",
        "frechet" => "弗雷歇分布",
        "loguniform" => "对数均匀分布",
        "bernoulli" => "伯努利分布",
        "zipf" => "齐普夫分布",
        "logseries" => "对数级数分布",
        "empirical" => "经验分布",
        _ => "未知分布",
    }
}

pub fn label_en(dist: &str) -> &'static str {
    match dist {
        "norm" => "Normal",
        "lognorm" => "Log-normal",
        "uniform" => "Uniform",
        "expon" => "Exponential",
        "triang" => "Triangular",
        "gamma" => "Gamma",
        "beta" => "Beta",
        "weibull_min" => "Weibull",
        "t" => "Student t",
        "logistic" => "Logistic",
        "laplace" => "Laplace",
        "cauchy" => "Cauchy",
        "pareto" => "Pareto",
        "rayleigh" => "Rayleigh",
        "chi2" => "Chi-square",
        "f" => "F",
        "gumbel_r" => "Gumbel",
        "genextreme" => "GEV",
        "invgamma" => "Inv-Gamma",
        "poisson" => "Poisson",
        "binom" => "Binomial",
        "geom" => "Geometric",
        "nbinom" => "Neg-Binomial",
        "randint" => "Discrete Uniform",
        "pert" => "PERT",
        "invgauss" => "Inverse Gaussian",
        "gpd" => "Gen. Pareto",
        "loglogistic" => "Log-logistic",
        "halfnorm" => "Half-normal",
        "halflogistic" => "Half-logistic",
        "lomax" => "Lomax",
        "kumaraswamy" => "Kumaraswamy",
        "erlang" => "Erlang",
        "nakagami" => "Nakagami",
        "skewnorm" => "Skew-normal",
        "burr12" => "Burr XII",
        "genlogistic" => "Gen. Logistic",
        "maxwell" => "Maxwell",
        "chi" => "Chi",
        "betaprime" => "Beta Prime",
        "frechet" => "Frechet",
        "loguniform" => "Log-uniform",
        "bernoulli" => "Bernoulli",
        "zipf" => "Zipf",
        "logseries" => "Log-series",
        "empirical" => "Empirical",
        _ => "Unknown",
    }
}

pub fn param_names(dist: &str) -> &'static [&'static str] {
    match dist {
        "norm" => &["μ", "σ"],
        "lognorm" => &["s", "loc", "scale"],
        "uniform" => &["min", "max"],
        "expon" => &["loc", "scale"],
        "triang" => &["c", "loc", "scale"],
        "gamma" => &["a", "loc", "scale"],
        "beta" => &["a", "b", "loc", "scale"],
        "weibull_min" => &["c", "loc", "scale"],
        "t" => &["df", "loc", "scale"],
        "logistic" => &["loc", "scale"],
        "laplace" => &["loc", "scale"],
        "cauchy" => &["loc", "scale"],
        "pareto" => &["b", "loc", "scale"],
        "rayleigh" => &["loc", "scale"],
        "chi2" => &["df", "loc", "scale"],
        "f" => &["dfn", "dfd", "loc", "scale"],
        "gumbel_r" => &["loc", "scale"],
        "genextreme" => &["c", "loc", "scale"],
        "invgamma" => &["a", "loc", "scale"],
        "poisson" => &["λ"],
        "binom" => &["n", "p", "loc"],
        "geom" => &["p", "loc"],
        "nbinom" => &["n", "p", "loc"],
        "randint" => &["low", "high"],
        "pert" => &["min", "mode", "max"],
        "invgauss" => &["mu", "loc", "scale"],
        "gpd" => &["c", "loc", "scale"],
        "loglogistic" => &["shape", "loc", "scale"],
        "halfnorm" => &["loc", "scale"],
        "halflogistic" => &["loc", "scale"],
        "lomax" => &["shape", "scale"],
        "kumaraswamy" => &["a", "b", "loc", "scale"],
        "erlang" => &["shape", "loc", "scale"],
        "nakagami" => &["m", "loc", "omega"],
        "skewnorm" => &["shape", "loc", "scale"],
        "burr12" => &["c", "k", "loc", "scale"],
        "genlogistic" => &["c", "loc", "scale"],
        "maxwell" => &["loc", "scale"],
        "chi" => &["df", "loc", "scale"],
        "betaprime" => &["a", "b", "scale"],
        "frechet" => &["shape", "loc", "scale"],
        "loguniform" => &["min", "max"],
        "bernoulli" => &["p"],
        "zipf" => &["s", "kmax"],
        "logseries" => &["p"],
        _ => &[],
    }
}

/// Validate & normalise parameters (count, finiteness, domain). Returns `None` if invalid.
pub fn normalize_params(dist: &str, params: &[f64]) -> Option<Vec<f64>> {
    let k = param_count(dist)?;
    if params.len() != k || params.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let p: Vec<f64> = params.to_vec();
    let ok = match dist {
        "norm" => p[1] > 0.0,
        "lognorm" => p[0] > 0.0 && p[2] > 0.0,
        "uniform" => p[1] != p[0],
        "expon" => p[1] > 0.0,
        "triang" => p[1] > 0.0 && p[0] > 0.0 && p[0] < 1.0,
        "gamma" => p[0] > 0.0 && p[2] > 0.0,
        "beta" => p[0] > 0.0 && p[1] > 0.0 && p[3] > 0.0,
        "weibull_min" => p[0] > 0.0 && p[2] > 0.0,
        "t" => p[0] > 0.0 && p[2] > 0.0,
        "logistic" => p[1] > 0.0,
        "laplace" => p[1] > 0.0,
        "cauchy" => p[1] > 0.0,
        "pareto" => p[0] > 0.0 && p[2] > 0.0,
        "rayleigh" => p[1] > 0.0,
        "chi2" => p[0] > 0.0 && p[2] > 0.0,
        "f" => p[0] > 0.0 && p[1] > 0.0 && p[3] > 0.0,
        "gumbel_r" => p[1] > 0.0,
        "genextreme" => p[2] > 0.0 && p[0].abs() > 1e-9,
        "invgamma" => p[0] > 0.0 && p[2] > 0.0,
        "poisson" => p[0] > 0.0,
        "binom" => p[0] >= 1.0 && p[1] >= 0.0 && p[1] <= 1.0,
        "geom" => p[0] > 0.0 && p[0] <= 1.0,
        "nbinom" => p[0] > 0.0 && p[1] > 0.0 && p[1] <= 1.0,
        "randint" => p[1] > p[0],
        "pert" => p[0] <= p[1] && p[1] <= p[2] && p[2] > p[0],
        "invgauss" => p[0] > 0.0 && p[2] > 0.0,
        "gpd" => p[2] > 0.0,
        "loglogistic" => p[0] > 0.0 && p[2] > 0.0,
        "halfnorm" => p[1] > 0.0,
        "halflogistic" => p[1] > 0.0,
        "lomax" => p[0] > 0.0 && p[1] > 0.0,
        "kumaraswamy" => p[0] > 0.0 && p[1] > 0.0 && p[3] > 0.0,
        "erlang" => p[0] >= 1.0 && (p[0] - p[0].round()).abs() < 1e-9 && p[2] > 0.0,
        "nakagami" => p[0] > 0.0 && p[2] > 0.0,
        "skewnorm" => p[2] > 0.0,
        "burr12" => p[0] > 0.0 && p[1] > 0.0 && p[3] > 0.0,
        "genlogistic" => p[0] > 0.0 && p[2] > 0.0,
        "maxwell" => p[1] > 0.0,
        "chi" => p[0] > 0.0 && p[2] > 0.0,
        "betaprime" => p[0] > 0.0 && p[1] > 0.0 && p[2] > 0.0,
        "frechet" => p[0] > 0.0 && p[2] > 0.0,
        "loguniform" => p[0] > 0.0 && p[1] > p[0],
        "bernoulli" => p[0] > 0.0 && p[0] < 1.0,
        "zipf" => p[0] > 1.0 && p[1] >= 2.0,
        "logseries" => p[0] > 0.0 && p[0] < 1.0,
        "empirical" => true,
        _ => false,
    };
    if ok {
        Some(p)
    } else {
        None
    }
}

fn u01(rng: &mut StdRng) -> f64 {
    rng.gen_range(1e-12..1.0 - 1e-12)
}

fn gamma_sample(shape: f64, scale: f64, rng: &mut StdRng) -> f64 {
    match Gamma::new(shape, scale) {
        Ok(g) => g.sample(rng),
        Err(_) => f64::NAN,
    }
}

fn poisson_sample(lambda: f64, rng: &mut StdRng) -> f64 {
    if lambda <= 0.0 {
        return f64::NAN;
    }
    if lambda < 30.0 {
        // Knuth
        let l = (-lambda).exp();
        let mut k = 0u32;
        let mut p = 1.0;
        loop {
            p *= u01(rng);
            if p <= l {
                break;
            }
            k += 1;
            if k > 100_000 {
                break;
            }
        }
        k as f64
    } else {
        // Normal approximation with continuity (sufficient for simulation)
        let z = mathx::norm_ppf(u01(rng));
        (lambda + z * lambda.sqrt()).round().max(0.0)
    }
}

fn binom_sample(n: u64, p: f64, rng: &mut StdRng) -> f64 {
    if p <= 0.0 {
        return 0.0;
    }
    if p >= 1.0 {
        return n as f64;
    }
    if n <= 1000 {
        let mut k = 0u32;
        for _ in 0..n {
            if u01(rng) < p {
                k += 1;
            }
        }
        k as f64
    } else {
        let mean = n as f64 * p;
        let sd = (n as f64 * p * (1.0 - p)).sqrt();
        (mean + sd * mathx::norm_ppf(u01(rng))).round().clamp(0.0, n as f64)
    }
}

fn geom_sample(p: f64, rng: &mut StdRng) -> f64 {
    if p <= 0.0 || p > 1.0 {
        return f64::NAN;
    }
    let u = u01(rng);
    (u.ln() / (1.0 - p).ln()).floor().max(0.0).min(1e12)
}

fn nbinom_sample(n: f64, p: f64, rng: &mut StdRng) -> f64 {
    // Gamma-Poisson mixture: lambda ~ Gamma(n, (1-p)/p)
    let lam = gamma_sample(n, (1.0 - p) / p, rng);
    poisson_sample(lam, rng).round()
}

/// Draw `n` samples from `dist` with `params`.

fn zipf_cum(s: f64, kmax: usize) -> Vec<f64> {
    let mut cum = Vec::with_capacity(kmax);
    let mut acc = 0.0;
    for k in 1..=kmax {
        acc += (k as f64).powf(-s);
        cum.push(acc);
    }
    cum
}

fn sample_zipf(s: f64, kmax: usize, n: usize, rng: &mut StdRng) -> Vec<f64> {
    let cum = zipf_cum(s, kmax);
    let total = cum.last().copied().unwrap_or(1.0).max(1e-300);
    (0..n)
        .map(|_| {
            let u = u01(rng) * total;
            let idx = cum.partition_point(|x| *x < u);
            (idx + 1).min(kmax) as f64
        })
        .collect()
}

fn logseries_pmf(p: f64, k: u64) -> f64 {
    let l = -(1.0 - p).ln();
    p.powi(k as i32) / (k as f64 * l)
}

fn sample_logseries(p: f64, n: usize, rng: &mut StdRng) -> Vec<f64> {
    let mut cum = Vec::new();
    let mut acc = 0.0;
    for k in 1..=20000u64 {
        acc += logseries_pmf(p, k);
        cum.push(acc);
        if k > 10 && logseries_pmf(p, k) < 1e-12 {
            break;
        }
    }
    let total = cum.last().copied().unwrap_or(1.0).max(1e-300);
    (0..n)
        .map(|_| {
            let u = u01(rng) * total;
            let idx = cum.partition_point(|x| *x < u);
            (idx + 1) as f64
        })
        .collect()
}

fn cdf_zipf(s: f64, kmax: usize, x: f64) -> f64 {
    if x < 1.0 {
        return 0.0;
    }
    let k = (x.floor() as usize).min(kmax);
    let mut num = 0.0;
    let mut den = 0.0;
    for i in 1..=kmax {
        let w = (i as f64).powf(-s);
        den += w;
        if i <= k {
            num += w;
        }
    }
    if den > 0.0 { (num / den).clamp(0.0, 1.0) } else { 0.0 }
}

fn cdf_logseries(p: f64, x: f64) -> f64 {
    if x < 1.0 {
        return 0.0;
    }
    let k = (x.floor() as u64).min(20000);
    let mut acc = 0.0;
    for i in 1..=k {
        acc += logseries_pmf(p, i);
    }
    acc.clamp(0.0, 1.0)
}

/// Owen's T function T(h, a) via Simpson integration (used by the skew-normal CDF).
fn owen_t(h: f64, a: f64) -> f64 {
    let steps = 64usize;
    let f = |x: f64| -> f64 { (-0.5 * h * h * (1.0 + x * x)).exp() / (1.0 + x * x) };
    let dx = a / steps as f64;
    let mut sum = f(0.0) + f(a);
    for i in 1..steps {
        let x = i as f64 * dx;
        sum += if i % 2 == 1 { 4.0 } else { 2.0 } * f(x);
    }
    sum * dx / 3.0 / (2.0 * PI)
}

/// Closed-form inverse CDF `F^{-1}(u)` for distributions with elementary quantile functions.
/// Returns `None` for distributions that need numerical inversion or reference quantile mapping.
pub fn inv_cdf(dist: &str, params: &[f64], u: f64) -> Option<f64> {
    let p = normalize_params(dist, params)?;
    let u = u.clamp(1e-12, 1.0 - 1e-12);
    let v = match dist {
        "norm" => p[0] + p[1] * mathx::norm_ppf(u),
        "lognorm" => p[1] + p[2] * (p[0] * mathx::norm_ppf(u)).exp(),
        "uniform" => p[0] + (p[1] - p[0]) * u,
        "expon" => p[0] - p[1] * (1.0 - u).ln(),
        "weibull_min" => p[1] + p[2] * (-(1.0 - u).ln()).powf(1.0 / p[0]),
        "logistic" => p[0] + p[1] * (u / (1.0 - u)).ln(),
        "laplace" => {
            let d = u - 0.5;
            let sg = if d >= 0.0 { 1.0 } else { -1.0 };
            p[0] - p[1] * sg * (1.0 - 2.0 * d.abs()).ln()
        }
        "cauchy" => p[0] + p[1] * (PI * (u - 0.5)).tan(),
        "pareto" => p[1] + p[2] * u.powf(-1.0 / p[0]),
        "rayleigh" => p[0] + p[1] * (-2.0 * (1.0 - u).ln()).sqrt(),
        "gumbel_r" => p[0] - p[1] * (-u.ln()).ln(),
        "genextreme" => {
            if p[0].abs() < 1e-9 {
                p[1] - p[2] * (-u.ln()).ln()
            } else {
                p[1] + p[2] / p[0] * ((-u.ln()).powf(-p[0]) - 1.0)
            }
        }
        "loglogistic" => p[1] + p[2] * (u / (1.0 - u)).powf(1.0 / p[0]),
        "halfnorm" => p[0] + p[1] * mathx::norm_ppf(0.5 + 0.5 * u).abs(),
        "halflogistic" => p[0] + p[1] * (u / (1.0 - u)).ln(),
        "lomax" => p[1] * (u.powf(-1.0 / p[0]) - 1.0),
        "kumaraswamy" => p[2] + p[3] * (1.0 - (1.0 - u).powf(1.0 / p[1])).powf(1.0 / p[0]),
        "burr12" => p[2] + p[3] * ((1.0 - u).powf(-1.0 / p[1]) - 1.0).powf(1.0 / p[0]),
        "genlogistic" => p[1] + p[2] * -(u.powf(-1.0 / p[0]) - 1.0).ln(),
        "frechet" => p[1] + p[2] * (-u.ln()).powf(-1.0 / p[0]),
        "loguniform" => (u * (p[1].ln() - p[0].ln()) + p[0].ln()).exp(),
        "pert" => {
            let (a, m, b) = (p[0], p[1], p[2]);
            let alpha = 1.0 + 4.0 * (m - a) / (b - a);
            let beta = 1.0 + 4.0 * (b - m) / (b - a);
            // approximate inverse via beta quantile not closed-form → not available
            let _ = (alpha, beta, a, b);
            return None;
        }
        _ => return None,
    };
    if v.is_finite() { Some(v) } else { None }
}

pub fn sample(dist: &str, params: &[f64], n: usize, rng: &mut StdRng) -> Result<Vec<f64>, String> {
    if dist == "empirical" {
        return Err("经验分布需要观测样本".into());
    }
    let p = normalize_params(dist, params)
        .ok_or_else(|| format!("分布「{}」的参数不合法（需要 {} 个有限参数）", label_zh(dist), param_count(dist).unwrap_or(0)))?;
    if dist == "zipf" {
        return Ok(sample_zipf(p[0], p[1].round() as usize, n, rng));
    }
    if dist == "logseries" {
        return Ok(sample_logseries(p[0], n, rng));
    }
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let v = match dist {
            "norm" => p[0] + p[1] * mathx::norm_ppf(u01(rng)),
            "lognorm" => p[2] * (p[0] * mathx::norm_ppf(u01(rng))).exp() + p[1],
            "uniform" => p[0] + (p[1] - p[0]) * u01(rng),
            "expon" => p[0] - p[1] * u01(rng).ln(),
            "triang" => {
                let a = p[1];
                let b = p[1] + p[2];
                let c = p[0];
                let u = u01(rng);
                let fc = c;
                if u < fc {
                    a + (u * (b - a) * (a + (c * (b - a)) - a)).max(0.0).sqrt()
                } else {
                    b - ((1.0 - u) * (b - a) * (b - (a + c * (b - a)))).max(0.0).sqrt()
                }
            }
            "gamma" => p[1] + gamma_sample(p[0], p[2], rng),
            "beta" => {
                let z = match Beta::new(p[0], p[1]) {
                    Ok(b) => b.sample(rng),
                    Err(_) => f64::NAN,
                };
                p[2] + z * p[3]
            }
            "weibull_min" => p[1] + p[2] * (-(1.0 - u01(rng)).ln()).powf(1.0 / p[0]),
            "t" => {
                let z = mathx::norm_ppf(u01(rng));
                let chi = gamma_sample(p[0] / 2.0, 2.0, rng);
                p[1] + p[2] * z / (chi / p[0]).sqrt()
            }
            "logistic" => {
                let u = u01(rng);
                p[0] + p[1] * (u / (1.0 - u)).ln()
            }
            "laplace" => {
                let u = u01(rng);
                let d = u - 0.5;
                let s = if d >= 0.0 { 1.0 } else { -1.0 };
                p[0] - p[1] * s * (1.0 - 2.0 * d.abs()).ln()
            }
            "cauchy" => p[0] + p[1] * (PI * (u01(rng) - 0.5)).tan(),
            "pareto" => p[1] + p[2] * u01(rng).powf(-1.0 / p[0]),
            "rayleigh" => p[0] + p[1] * (-2.0 * (1.0 - u01(rng)).ln()).sqrt(),
            "chi2" => p[1] + p[2] * gamma_sample(p[0] / 2.0, 2.0, rng),
            "f" => {
                let a = gamma_sample(p[0] / 2.0, 2.0, rng) / p[0];
                let b = gamma_sample(p[1] / 2.0, 2.0, rng) / p[1];
                p[2] + p[3] * a / b
            }
            "gumbel_r" => p[0] - p[1] * (-u01(rng).ln()).ln(),
            "genextreme" => {
                let u = u01(rng);
                if p[0].abs() < 1e-9 {
                    p[1] - p[2] * (-u.ln()).ln()
                } else {
                    p[1] + p[2] / p[0] * ((-u.ln()).powf(-p[0]) - 1.0)
                }
            }
            "invgamma" => p[1] + p[2] / gamma_sample(p[0], 1.0, rng),
            "poisson" => poisson_sample(p[0], rng),
            "binom" => p[2] + binom_sample(p[0].round().max(0.0) as u64, p[1], rng),
            "geom" => p[1] + geom_sample(p[0], rng),
            "nbinom" => p[2] + nbinom_sample(p[0], p[1], rng),
            "randint" => p[0] + (u01(rng) * (p[1] - p[0])).floor(),
            "pert" => {
                let (a, m, b) = (p[0], p[1], p[2]);
                let alpha = 1.0 + 4.0 * (m - a) / (b - a);
                let beta = 1.0 + 4.0 * (b - m) / (b - a);
                let z = match Beta::new(alpha, beta) {
                    Ok(bb) => bb.sample(rng),
                    Err(_) => f64::NAN,
                };
                a + z * (b - a)
            }
            "invgauss" => {
                let mu = p[0];
                let z = mathx::norm_ppf(u01(rng));
                let y = z * z;
                let x = mu + mu * mu * y / 2.0 - (mu / 2.0) * (4.0 * mu * y + mu * mu * y * y).sqrt();
                let v = if u01(rng) <= mu / (mu + x) { x } else { mu * mu / x };
                p[1] + p[2] * v
            }
            "gpd" => {
                let u = u01(rng);
                let v = if p[0].abs() < 1e-9 { -(1.0 - u).ln() } else { (u.powf(-p[0]) - 1.0) / p[0] };
                p[1] + p[2] * v
            }
            "loglogistic" => {
                let u = u01(rng);
                p[1] + p[2] * (u / (1.0 - u)).powf(1.0 / p[0])
            }
            "halfnorm" => p[0] + p[1] * mathx::norm_ppf(u01(rng)).abs(),
            "halflogistic" => {
                let u = u01(rng);
                p[0] + p[1] * (u / (1.0 - u)).ln().abs()
            }
            "lomax" => p[1] * (u01(rng).powf(-1.0 / p[0]) - 1.0),
            "kumaraswamy" => {
                let u = u01(rng);
                p[2] + p[3] * (1.0 - (1.0 - u).powf(1.0 / p[1])).powf(1.0 / p[0])
            }
            "erlang" => p[1] + gamma_sample(p[0], p[2], rng),
            "nakagami" => p[1] + gamma_sample(p[0], p[2] / p[0], rng).sqrt(),
            "skewnorm" => {
                let z0 = mathx::norm_ppf(u01(rng)).abs();
                let z1 = mathx::norm_ppf(u01(rng));
                let d = p[0] / (1.0 + p[0] * p[0]).sqrt();
                p[1] + p[2] * (d * z0 + (1.0 - d * d).sqrt() * z1)
            }
            "burr12" => {
                let u = u01(rng);
                p[2] + p[3] * ((1.0 - u).powf(-1.0 / p[1]) - 1.0).powf(1.0 / p[0])
            }
            "genlogistic" => {
                let u = u01(rng);
                p[1] + p[2] * -(u.powf(-1.0 / p[0]) - 1.0).ln()
            }
            "maxwell" => p[0] + p[1] * gamma_sample(1.5, 2.0, rng).sqrt(),
            "chi" => p[1] + p[2] * gamma_sample(p[0] / 2.0, 2.0, rng).sqrt(),
            "betaprime" => p[2] * gamma_sample(p[0], 1.0, rng) / gamma_sample(p[1], 1.0, rng),
            "frechet" => p[1] + p[2] * (-u01(rng).ln()).powf(-1.0 / p[0]),
            "loguniform" => (u01(rng) * (p[1].ln() - p[0].ln()) + p[0].ln()).exp(),
            "bernoulli" => if u01(rng) < p[0] { 1.0 } else { 0.0 },
            _ => return Err(format!("未知分布：{}", dist)),
        };
        out.push(v);
    }
    Ok(out)
}

/// Empirical bootstrap resample.
pub fn sample_empirical(obs: &[f64], n: usize, rng: &mut StdRng) -> Vec<f64> {
    let m = obs.len();
    if m == 0 {
        return vec![f64::NAN; n];
    }
    (0..n).map(|_| obs[rng.gen_range(0..m)]).collect()
}

/// Log density (or log probability mass for discrete distributions).
pub fn logpdf(dist: &str, p: &[f64], x: f64) -> f64 {
    if !x.is_finite() {
        return f64::NEG_INFINITY;
    }
    match dist {
        "norm" => {
            let z = (x - p[0]) / p[1];
            -0.5 * (2.0 * PI).ln() - p[1].ln() - 0.5 * z * z
        }
        "lognorm" => {
            if x <= p[1] {
                return f64::NEG_INFINITY;
            }
            let z = ((x - p[1]) / p[2]).ln();
            -z.ln() - p[0].ln() - 0.5 * (2.0 * PI).ln() - 0.5 * (z / p[0]).powi(2)
        }
        "uniform" => {
            if x < p[0] || x > p[1] {
                f64::NEG_INFINITY
            } else {
                -(p[1] - p[0]).ln()
            }
        }
        "expon" => {
            if x < p[0] {
                f64::NEG_INFINITY
            } else {
                -p[1].ln() - (x - p[0]) / p[1]
            }
        }
        "triang" => {
            let (a, c, w) = (p[1], p[0], p[2]);
            let b = a + w;
            if x < a || x > b {
                f64::NEG_INFINITY
            } else {
                let m = a + c * w;
                let d = if x <= m {
                    2.0 * (x - a) / (w * (m - a))
                } else {
                    2.0 * (b - x) / (w * (b - m))
                };
                if d <= 0.0 {
                    f64::NEG_INFINITY
                } else {
                    d.ln()
                }
            }
        }
        "gamma" => {
            if x <= p[1] {
                return f64::NEG_INFINITY;
            }
            let z = (x - p[1]) / p[2];
            (p[0] - 1.0) * z.ln() - z - mathx::log_gamma(p[0]) - p[2].ln()
        }
        "beta" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 || z >= 1.0 {
                return f64::NEG_INFINITY;
            }
            let lb = mathx::log_gamma(p[0]) + mathx::log_gamma(p[1]) - mathx::log_gamma(p[0] + p[1]);
            (p[0] - 1.0) * z.ln() + (p[1] - 1.0) * (1.0 - z).ln() - lb - p[3].ln()
        }
        "weibull_min" => {
            if x <= p[1] {
                return f64::NEG_INFINITY;
            }
            let z = (x - p[1]) / p[2];
            p[0].ln() - p[2].ln() + (p[0] - 1.0) * z.ln() - z.powf(p[0])
        }
        "t" => {
            let z = (x - p[1]) / p[2];
            let nu = p[0];
            mathx::log_gamma((nu + 1.0) / 2.0) - mathx::log_gamma(nu / 2.0) - 0.5 * (nu * PI).ln()
                - ((nu + 1.0) / 2.0) * (1.0 + z * z / nu).ln()
                - p[2].ln()
        }
        "logistic" => {
            let z = (x - p[0]) / p[1];
            -p[1].ln() - z - 2.0 * (1.0 + (-z).exp()).ln()
        }
        "laplace" => -((2.0 * p[1]).ln()) - (x - p[0]).abs() / p[1],
        "cauchy" => -((PI * p[1]).ln()) - (1.0 + ((x - p[0]) / p[1]).powi(2)).ln(),
        "pareto" => {
            if x < p[2] {
                return f64::NEG_INFINITY;
            }
            p[0].ln() + p[0] * p[2].ln() - (p[0] + 1.0) * x.ln()
        }
        "rayleigh" => {
            if x <= p[0] {
                return f64::NEG_INFINITY;
            }
            let z = (x - p[0]) / p[1];
            z.ln() - 0.5 * z * z - p[1].ln()
        }
        "chi2" => {
            if x <= p[1] {
                return f64::NEG_INFINITY;
            }
            let z = (x - p[1]) / p[2];
            let k = p[0] / 2.0;
            (k - 1.0) * z.ln() - z - mathx::log_gamma(k) - k * 2.0f64.ln() - p[2].ln()
        }
        "f" => {
            if x <= p[2] {
                return f64::NEG_INFINITY;
            }
            let z = (x - p[2]) / p[3];
            let (d1, d2) = (p[0], p[1]);
            let lb = mathx::log_gamma(d1 / 2.0) + mathx::log_gamma(d2 / 2.0) - mathx::log_gamma((d1 + d2) / 2.0);
            (d1 / 2.0) * (d1 / d2).ln() + (d1 / 2.0 - 1.0) * z.ln()
                - ((d1 + d2) / 2.0) * (1.0 + d1 * z / d2).ln()
                - lb
                - p[3].ln()
        }
        "gumbel_r" => {
            let z = (x - p[0]) / p[1];
            -z - (-z).exp() - p[1].ln()
        }
        "genextreme" => {
            let z = (x - p[1]) / p[2];
            let c = p[0];
            let t = 1.0 + c * z;
            if t <= 0.0 {
                return f64::NEG_INFINITY;
            }
            -p[2].ln() + (-1.0 / c - 1.0) * t.ln() - t.powf(-1.0 / c)
        }
        "invgamma" => {
            if x <= p[1] {
                return f64::NEG_INFINITY;
            }
            let z = p[2] / (x - p[1]);
            p[0] * z.ln() - z - mathx::log_gamma(p[0]) - p[2].ln() - (x - p[1]).ln()
        }
        "poisson" => {
            let k = x.round();
            if k < 0.0 {
                return f64::NEG_INFINITY;
            }
            k * p[0].ln() - p[0] - mathx::log_gamma(k + 1.0)
        }
        "binom" => {
            let n = p[0].round();
            let k = x.round();
            if k < 0.0 || k > n {
                return f64::NEG_INFINITY;
            }
            mathx::log_gamma(n + 1.0) - mathx::log_gamma(k + 1.0) - mathx::log_gamma(n - k + 1.0)
                + k * p[1].ln()
                + (n - k) * (1.0 - p[1]).ln()
        }
        "geom" => {
            let k = x.round();
            if k < 0.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() + k * (1.0 - p[0]).ln()
        }
        "nbinom" => {
            let k = x.round();
            if k < 0.0 {
                return f64::NEG_INFINITY;
            }
            mathx::log_gamma(k + p[0]) - mathx::log_gamma(k + 1.0) - mathx::log_gamma(p[0])
                + p[0] * p[1].ln()
                + k * (1.0 - p[1]).ln()
        }
        "randint" => {
            if x < p[0] || x >= p[1] {
                f64::NEG_INFINITY
            } else {
                -(p[1] - p[0]).ln()
            }
        }
        "pert" => {
            let (a, m, b) = (p[0], p[1], p[2]);
            if x < a || x > b {
                return f64::NEG_INFINITY;
            }
            let alpha = 1.0 + 4.0 * (m - a) / (b - a);
            let beta = 1.0 + 4.0 * (b - m) / (b - a);
            let z = (x - a) / (b - a);
            if z <= 0.0 || z >= 1.0 {
                return f64::NEG_INFINITY;
            }
            let lb = mathx::log_gamma(alpha) + mathx::log_gamma(beta) - mathx::log_gamma(alpha + beta);
            (alpha - 1.0) * z.ln() + (beta - 1.0) * (1.0 - z).ln() - lb - (b - a).ln()
        }
        "invgauss" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            -0.5 * (2.0 * PI * z * z * z).ln() - (z - p[0]).powi(2) / (2.0 * p[0] * p[0] * z) - p[2].ln()
        }
        "gpd" => {
            let z = x - p[1];
            if z < 0.0 {
                return f64::NEG_INFINITY;
            }
            if p[0].abs() < 1e-9 {
                -p[2].ln() - z / p[2]
            } else {
                let t = 1.0 + p[0] * z / p[2];
                if t <= 0.0 {
                    f64::NEG_INFINITY
                } else {
                    -p[2].ln() - (1.0 + 1.0 / p[0]) * t.ln()
                }
            }
        }
        "loglogistic" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() - p[2].ln() + (p[0] - 1.0) * z.ln() - 2.0 * (1.0 + z.powf(p[0])).ln()
        }
        "halfnorm" => {
            let z = (x - p[0]) / p[1];
            if z < 0.0 {
                return f64::NEG_INFINITY;
            }
            (2.0 / PI).sqrt().ln() - p[1].ln() - 0.5 * z * z
        }
        "halflogistic" => {
            let z = (x - p[0]) / p[1];
            if z < 0.0 {
                return f64::NEG_INFINITY;
            }
            2.0f64.ln() - p[1].ln() - z - 2.0 * (1.0 + (-z).exp()).ln()
        }
        "lomax" => {
            if x < 0.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() - p[1].ln() - (p[0] + 1.0) * (1.0 + x / p[1]).ln()
        }
        "kumaraswamy" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 || z >= 1.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() + p[1].ln() - p[3].ln() + (p[0] - 1.0) * z.ln() + (p[1] - 1.0) * (1.0 - z.powf(p[0])).ln()
        }
        "erlang" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            (p[0] - 1.0) * z.ln() - z - mathx::log_gamma(p[0]) - p[2].ln()
        }
        "nakagami" => {
            let z = x - p[1];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            let m = p[0];
            let w = p[2];
            2.0f64.ln() + m * (m / w).ln() - mathx::log_gamma(m) + (2.0 * m - 1.0) * z.ln() - m * z * z / w
        }
        "skewnorm" => {
            let z = (x - p[1]) / p[2];
            2.0f64.ln() - p[2].ln() - 0.5 * (2.0 * PI).ln() - 0.5 * z * z + mathx::norm_cdf(p[0] * z).max(1e-300).ln()
        }
        "burr12" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() + p[1].ln() - p[3].ln() + (p[0] - 1.0) * z.ln() - (p[1] + 1.0) * (1.0 + z.powf(p[0])).ln()
        }
        "genlogistic" => {
            let z = (x - p[1]) / p[2];
            -p[2].ln() + p[0].ln() - z - (p[0] + 1.0) * (1.0 + (-z).exp()).ln()
        }
        "maxwell" => {
            let z = (x - p[0]) / p[1];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            (2.0 / PI).sqrt().ln() + 2.0 * z.ln() - 0.5 * z * z - p[1].ln()
        }
        "chi" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            (1.0 - p[0] / 2.0) * 2.0f64.ln() - mathx::log_gamma(p[0] / 2.0) + (p[0] - 1.0) * z.ln() - 0.5 * z * z - p[2].ln()
        }
        "betaprime" => {
            let z = x / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            let lb = mathx::log_gamma(p[0]) + mathx::log_gamma(p[1]) - mathx::log_gamma(p[0] + p[1]);
            (p[0] - 1.0) * z.ln() - (p[0] + p[1]) * (1.0 + z).ln() - lb - p[2].ln()
        }
        "frechet" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 {
                return f64::NEG_INFINITY;
            }
            p[0].ln() - p[2].ln() - (p[0] + 1.0) * z.ln() - z.powf(-p[0])
        }
        "loguniform" => {
            if x < p[0] || x > p[1] {
                return f64::NEG_INFINITY;
            }
            -x.ln() - (p[1] / p[0]).ln().ln()
        }
        "bernoulli" => {
            if x == 0.0 {
                (1.0 - p[0]).ln()
            } else if x == 1.0 {
                p[0].ln()
            } else {
                f64::NEG_INFINITY
            }
        }
        "zipf" => {
            let k = x.round();
            let kmax = p[1].round() as usize;
            if (x - k).abs() > 1e-9 || k < 1.0 || k > kmax as f64 {
                return f64::NEG_INFINITY;
            }
            let h: f64 = zipf_cum(p[0], kmax).last().copied().unwrap_or(1.0);
            -p[0] * k.ln() - h.ln()
        }
        "logseries" => {
            let k = x.round();
            if (x - k).abs() > 1e-9 || k < 1.0 {
                return f64::NEG_INFINITY;
            }
            logseries_pmf(p[0], k as u64).max(1e-300).ln()
        }
        _ => f64::NEG_INFINITY,
    }
}

/// Cumulative distribution function.
pub fn cdf(dist: &str, p: &[f64], x: f64) -> f64 {
    if !x.is_finite() {
        return f64::NAN;
    }
    match dist {
        "norm" => mathx::norm_cdf((x - p[0]) / p[1]),
        "lognorm" => {
            if x <= p[1] {
                0.0
            } else {
                mathx::norm_cdf(((x - p[1]) / p[2]).ln() / p[0])
            }
        }
        "uniform" => ((x - p[0]) / (p[1] - p[0])).clamp(0.0, 1.0),
        "expon" => {
            if x <= p[0] {
                0.0
            } else {
                1.0 - (-(x - p[0]) / p[1]).exp()
            }
        }
        "triang" => {
            let (a, c, w) = (p[1], p[0], p[2]);
            let b = a + w;
            let m = a + c * w;
            if x <= a {
                0.0
            } else if x >= b {
                1.0
            } else if x <= m {
                (x - a) * (x - a) / (w * (m - a))
            } else {
                1.0 - (b - x) * (b - x) / (w * (b - m))
            }
        }
        "gamma" => {
            if x <= p[1] {
                0.0
            } else {
                mathx::gamma_p(p[0], (x - p[1]) / p[2])
            }
        }
        "beta" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 {
                0.0
            } else if z >= 1.0 {
                1.0
            } else {
                mathx::beta_inc(p[0], p[1], z)
            }
        }
        "weibull_min" => {
            if x <= p[1] {
                0.0
            } else {
                1.0 - (-((x - p[1]) / p[2]).powf(p[0])).exp()
            }
        }
        "t" => {
            let z = (x - p[1]) / p[2];
            let nu = p[0];
            let i = mathx::beta_inc(nu / 2.0, 0.5, nu / (nu + z * z));
            if z > 0.0 {
                1.0 - 0.5 * i
            } else {
                0.5 * i
            }
        }
        "logistic" => 1.0 / (1.0 + (-(x - p[0]) / p[1]).exp()),
        "laplace" => {
            let z = (x - p[0]) / p[1];
            if z < 0.0 {
                0.5 * z.exp()
            } else {
                1.0 - 0.5 * (-z).exp()
            }
        }
        "cauchy" => 0.5 + ((x - p[0]) / p[1]).atan() / PI,
        "rayleigh" => {
            if x <= p[0] {
                0.0
            } else {
                1.0 - (-0.5 * ((x - p[0]) / p[1]).powi(2)).exp()
            }
        }
        "gumbel_r" => (-(-(x - p[0]) / p[1]).exp()).exp(),
        "invgauss" => {
            if x <= p[1] {
                return 0.0;
            }
            let z = (x - p[1]) / p[2];
            let mu = p[0];
            let a = (1.0 / z).sqrt() * (z / mu - 1.0);
            let b = -(1.0 / z).sqrt() * (z / mu + 1.0);
            let v = mathx::norm_cdf(a) + (2.0 / mu).exp() * mathx::norm_cdf(b);
            v.clamp(0.0, 1.0)
        }
        "gpd" => {
            let z = x - p[1];
            if z <= 0.0 {
                0.0
            } else if p[0].abs() < 1e-9 {
                1.0 - (-z / p[2]).exp()
            } else {
                let t = 1.0 + p[0] * z / p[2];
                if t <= 0.0 { 1.0 } else { 1.0 - t.powf(-1.0 / p[0]) }
            }
        }
        "loglogistic" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 { 0.0 } else { let q = z.powf(p[0]); q / (1.0 + q) }
        }
        "halfnorm" => {
            let z = (x - p[0]) / p[1];
            if z <= 0.0 { 0.0 } else { (2.0 * mathx::norm_cdf(z) - 1.0).clamp(0.0, 1.0) }
        }
        "halflogistic" => {
            let z = (x - p[0]) / p[1];
            if z <= 0.0 { 0.0 } else { (0.5 * z).tanh().clamp(0.0, 1.0) }
        }
        "lomax" => {
            if x <= 0.0 { 0.0 } else { 1.0 - (1.0 + x / p[1]).powf(-p[0]) }
        }
        "kumaraswamy" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 { 0.0 } else if z >= 1.0 { 1.0 } else { 1.0 - (1.0 - z.powf(p[0])).powf(p[1]) }
        }
        "erlang" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 { 0.0 } else { mathx::gamma_p(p[0], z) }
        }
        "nakagami" => {
            let z = x - p[1];
            if z <= 0.0 { 0.0 } else { mathx::gamma_p(p[0], p[0] * z * z / p[2]) }
        }
        "skewnorm" => {
            let z = (x - p[1]) / p[2];
            (mathx::norm_cdf(z) - 2.0 * owen_t(z, p[0])).clamp(0.0, 1.0)
        }
        "burr12" => {
            let z = (x - p[2]) / p[3];
            if z <= 0.0 { 0.0 } else { 1.0 - (1.0 + z.powf(p[0])).powf(-p[1]) }
        }
        "genlogistic" => {
            let z = (x - p[1]) / p[2];
            (1.0 + (-z).exp()).powf(-p[0])
        }
        "maxwell" => {
            let z = (x - p[0]) / p[1];
            if z <= 0.0 { 0.0 } else { mathx::gamma_p(1.5, 0.5 * z * z) }
        }
        "chi" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 { 0.0 } else { mathx::gamma_p(p[0] / 2.0, 0.5 * z * z) }
        }
        "betaprime" => {
            let z = x / p[2];
            if z <= 0.0 { 0.0 } else { mathx::beta_inc(p[0], p[1], z / (1.0 + z)) }
        }
        "frechet" => {
            let z = (x - p[1]) / p[2];
            if z <= 0.0 { 0.0 } else { (-z.powf(-p[0])).exp() }
        }
        "loguniform" => {
            if x <= p[0] { 0.0 } else if x >= p[1] { 1.0 } else { (x / p[0]).ln() / (p[1] / p[0]).ln() }
        }
        "bernoulli" => {
            if x < 0.0 { 0.0 } else if x < 1.0 { 1.0 - p[0] } else { 1.0 }
        }
        "zipf" => cdf_zipf(p[0], p[1].round() as usize, x),
        "logseries" => cdf_logseries(p[0], x),
        _ => f64::NAN,
    }
}

fn mean_v_from(v: &[f64]) -> f64 {
    if v.is_empty() { 0.0 } else { v.iter().sum::<f64>() / v.len() as f64 }
}
fn variance_from(v: &[f64]) -> f64 {
    if v.len() < 2 {
        return 0.0;
    }
    let m = mean_v_from(v);
    v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (v.len() - 1) as f64
}

/// Moment / closed-form parameter estimate for a candidate distribution.
pub fn fit_params(dist: &str, x: &[f64], mean_v: f64, std_v: f64) -> Option<Vec<f64>> {
    let n = x.len() as f64;
    let mut sorted = x.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let min_v = sorted[0];
    let max_v = sorted[sorted.len() - 1];
    let med = mathx::quantile_sorted(&sorted, 50.0);
    let q25 = mathx::quantile_sorted(&sorted, 25.0);
    let q75 = mathx::quantile_sorted(&sorted, 75.0);
    let params: Vec<f64> = match dist {
        "norm" => vec![mean_v, std_v],
        "lognorm" => {
            if min_v <= 0.0 || mean_v <= 0.0 {
                return None;
            }
            let s2 = (1.0 + (std_v / mean_v).powi(2)).ln();
            let s = s2.sqrt();
            let scale = mean_v / (s2 / 2.0).exp();
            vec![s, 0.0, scale]
        }
        "uniform" => vec![min_v, max_v],
        "expon" => {
            let scale = mean_v - min_v;
            vec![min_v, scale]
        }
        "triang" => {
            let w = max_v - min_v;
            if w <= 0.0 {
                return None;
            }
            let c = ((mean_v - min_v) / w).clamp(0.02, 0.98);
            vec![c, min_v, w]
        }
        "gamma" => {
            if mean_v <= 0.0 || std_v <= 0.0 {
                return None;
            }
            let a = (mean_v / std_v).powi(2);
            let scale = std_v * std_v / mean_v;
            vec![a, 0.0, scale]
        }
        "beta" => {
            let w = max_v - min_v;
            if w <= 0.0 {
                return None;
            }
            let u = ((mean_v - min_v) / w).clamp(0.001, 0.999);
            let su = std_v / w;
            if su <= 0.0 {
                return None;
            }
            let t = u * (1.0 - u) / (su * su) - 2.0;
            if t <= 0.0 {
                return None;
            }
            vec![u * t, (1.0 - u) * t, min_v, w]
        }
        "weibull_min" => {
            if mean_v <= 0.0 || std_v <= 0.0 || min_v <= 0.0 {
                return None;
            }
            let c = (std_v / mean_v).powf(-1.086);
            let scale = mean_v / mathx::gamma_fn(1.0 + 1.0 / c);
            vec![c, 0.0, scale]
        }
        "t" => {
            let devs: Vec<f64> = x.iter().map(|v| (v - med).abs()).collect();
            let mut d = devs.clone();
            d.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mad = mathx::quantile_sorted(&d, 50.0);
            let scale = 1.4826 * mad;
            if scale <= 0.0 {
                return None;
            }
            let k = crate::stats::kurtosis(x, mean_v, x.len());
            let df = if k.is_finite() && k > 0.0 { 4.0 + 6.0 / k } else { 30.0 };
            vec![df.clamp(2.1, 200.0), med, scale]
        }
        "logistic" => vec![med, std_v * 3.0f64.sqrt() / PI],
        "laplace" => vec![med, std_v / 2.0f64.sqrt()],
        "cauchy" => {
            let scale = (q75 - q25) / 2.0;
            if scale <= 0.0 {
                return None;
            }
            vec![med, scale]
        }
        "poisson" => vec![mean_v],
        "binom" => {
            let nn = max_v.round();
            if nn < 1.0 || mean_v <= 0.0 || mean_v >= nn {
                return None;
            }
            vec![nn, mean_v / nn, 0.0]
        }
        "geom" => {
            if mean_v <= 0.0 {
                return None;
            }
            let p = 1.0 / (mean_v + 1.0);
            vec![p, 0.0]
        }
        "nbinom" => {
            let var_v = std_v * std_v;
            if var_v <= mean_v || mean_v <= 0.0 {
                return None;
            }
            let p = mean_v / var_v;
            let nn = mean_v * p / (1.0 - p);
            vec![nn, p, 0.0]
        }
        "randint" => vec![min_v.round(), max_v.round() + 1.0],
        "invgauss" => {
            if mean_v <= 0.0 || std_v <= 0.0 || min_v > 0.3 * mean_v {
                return None;
            }
            let var = std_v * std_v;
            let mu = var / (mean_v * mean_v);
            let scale = mean_v * mean_v * mean_v / var;
            vec![mu.max(1e-4), 0.0, scale.max(1e-6)]
        }
        "gpd" => {
            let thr = min_v;
            let ex: Vec<f64> = x.iter().copied().filter(|v| *v >= thr).map(|v| v - thr).collect();
            if ex.len() < 10 {
                return None;
            }
            let m = mean_v_from(&ex);
            let v = variance_from(&ex);
            if m <= 0.0 || v <= 0.0 {
                return None;
            }
            let c = (0.5 * (1.0 - m * m / v)).clamp(-0.5, 0.85);
            let scale = m * (1.0 - c);
            if scale <= 0.0 {
                return None;
            }
            vec![c, thr, scale]
        }
        "loglogistic" => {
            if std_v <= 0.0 || min_v > 0.25 * mean_v {
                return None;
            }
            let loc = if min_v > 0.0 { 0.0 } else { min_v - std_v.max(1e-3) };
            let ys: Vec<f64> = x.iter().map(|v| (v - loc).max(1e-12).ln()).collect();
            let my = mathx::mean(&ys);
            let sy = mathx::std_dev(&ys, 1);
            if sy <= 0.0 {
                return None;
            }
            let shape = PI / (3.0f64.sqrt() * sy);
            vec![shape, loc, my.exp()]
        }
        "halfnorm" => {
            if std_v <= 0.0 {
                return None;
            }
            let mut loc = min_v;
            let mut scale = (x.iter().map(|v| (v - loc).powi(2)).sum::<f64>() / n).sqrt();
            loc = (mean_v - scale * (2.0 / PI).sqrt()).min(min_v);
            scale = (x.iter().map(|v| (v - loc).powi(2)).sum::<f64>() / n).sqrt();
            if scale <= 0.0 {
                return None;
            }
            vec![loc, scale]
        }
        "halflogistic" => {
            let loc = min_v;
            let m = mean_v - loc;
            if m <= 0.0 {
                return None;
            }
            vec![loc, m / (2.0 * 2.0f64.ln())]
        }
        "lomax" => {
            if mean_v <= 0.0 || std_v <= 0.0 {
                return None;
            }
            let var = std_v * std_v;
            let (shape, scale) = if var > mean_v * mean_v * 1.001 {
                (2.0 * var / (var - mean_v * mean_v), 0.0)
            } else {
                (3.0, 0.0)
            };
            let scale = if scale > 0.0 { scale } else { mean_v * (shape - 1.0) };
            if scale <= 0.0 || shape <= 0.0 {
                return None;
            }
            vec![shape, scale]
        }
        "kumaraswamy" => {
            let w = max_v - min_v;
            if w <= 0.0 || std_v <= 0.0 {
                return None;
            }
            let m = ((mean_v - min_v) / w).clamp(0.001, 0.999);
            let su = std_v / w;
            let s = m * (1.0 - m) / (su * su) - 1.0;
            if s <= 0.0 {
                return None;
            }
            vec![(m * s).max(0.3), ((1.0 - m) * s).max(0.3), min_v, w]
        }
        "erlang" => {
            if mean_v <= 0.0 || std_v <= 0.0 || min_v > 0.25 * mean_v {
                return None;
            }
            let shape = ((mean_v / std_v).powi(2)).round().clamp(1.0, 60.0);
            vec![shape, 0.0, std_v * std_v / mean_v]
        }
        "nakagami" => {
            let ex2 = x.iter().map(|v| v * v).sum::<f64>() / n;
            if ex2 <= 0.0 || min_v > 0.25 * mean_v {
                return None;
            }
            let vx2 = x.iter().map(|v| (v * v - ex2).powi(2)).sum::<f64>() / n;
            let m = if vx2 > 1e-12 { ex2 * ex2 / vx2 } else { 50.0 };
            vec![m.clamp(0.3, 100.0), 0.0, ex2]
        }
        "skewnorm" => {
            if std_v <= 0.0 {
                return None;
            }
            let g1 = crate::stats::skewness(x, mean_v, x.len());
            let g = if g1.is_finite() { g1 } else { 0.0 };
            let ag = g.abs().powf(2.0 / 3.0);
            let c0 = ((4.0 - PI) / 2.0).powf(2.0 / 3.0);
            let ad = (PI / 2.0 * ag / (ag + c0)).sqrt().min(0.95);
            let delta = if g >= 0.0 { ad } else { -ad };
            let alpha = delta / (1.0 - delta * delta).sqrt();
            let scale = std_v / (1.0 - 2.0 * delta * delta / PI).sqrt();
            if scale <= 0.0 {
                return None;
            }
            let loc = mean_v - scale * delta * (2.0 / PI).sqrt();
            vec![alpha, loc, scale]
        }
        "burr12" => {
            let w = max_v - min_v;
            if w <= 0.0 {
                return None;
            }
            vec![1.5, 2.0, min_v, w]
        }
        "genlogistic" => {
            let iqr = q75 - q25;
            if iqr <= 0.0 {
                return None;
            }
            vec![2.0, med, iqr / 1.866]
        }
        "maxwell" => {
            if mean_v <= 0.0 {
                return None;
            }
            vec![0.0, mean_v * PI.sqrt() / (2.0 * 2.0f64.sqrt())]
        }
        "chi" => {
            if mean_v <= 0.0 || std_v <= 0.0 || min_v < -1e-9 {
                return None;
            }
            let df = ((mean_v / std_v).powi(2) + 0.5).clamp(0.5, 60.0);
            let scale = if df > 0.75 { mean_v / (df - 0.5).sqrt() } else { mean_v / 0.8 };
            vec![df, 0.0, scale.max(1e-6)]
        }
        "betaprime" => {
            if mean_v <= 0.0 || std_v <= 0.0 {
                return None;
            }
            vec![2.0, 3.0, mean_v]
        }
        "frechet" => {
            if min_v <= 0.0 || std_v <= 0.0 {
                return None;
            }
            let lx: Vec<f64> = x.iter().map(|v| v.ln()).collect();
            let sd = mathx::std_dev(&lx, 1);
            if sd <= 0.0 {
                return None;
            }
            let shape = PI / (6.0f64.sqrt() * sd);
            let ln_scale = mathx::mean(&lx) - 0.5772156649015329 / shape;
            vec![shape, 0.0, ln_scale.exp()]
        }
        "loguniform" => {
            if min_v <= 0.0 || max_v <= min_v {
                return None;
            }
            vec![min_v, max_v]
        }
        "bernoulli" => {
            if x.iter().any(|v| (*v - 0.0).abs() > 1e-9 && (*v - 1.0).abs() > 1e-9) {
                return None;
            }
            vec![mean_v.clamp(0.001, 0.999)]
        }
        "zipf" => {
            if min_v < 0.999 || mean_v <= 1.01 {
                return None;
            }
            let kmax = (max_v.ceil() as usize).clamp(2, 20000) as f64;
            let mean_at = |sv: f64| -> f64 {
                let mut num = 0.0;
                let mut den = 0.0;
                for k in 1..=(kmax as usize) {
                    let w = (k as f64).powf(-sv);
                    den += w;
                    num += k as f64 * w;
                }
                num / den.max(1e-300)
            };
            let (mut lo, mut hi) = (1.01f64, 10.0f64);
            if mean_at(lo) < mean_v || mean_at(hi) > mean_v {
                return None;
            }
            for _ in 0..50 {
                let mid = 0.5 * (lo + hi);
                if mean_at(mid) > mean_v { lo = mid; } else { hi = mid; }
            }
            vec![0.5 * (lo + hi), kmax]
        }
        "logseries" => {
            if min_v < 0.999 || mean_v <= 1.001 {
                return None;
            }
            let mean_at = |pv: f64| -> f64 { -pv / ((1.0 - pv) * (1.0 - pv).ln()) };
            let (mut lo, mut hi) = (1e-4f64, 0.999f64);
            if mean_at(hi) < mean_v {
                return None;
            }
            for _ in 0..60 {
                let mid = 0.5 * (lo + hi);
                if mean_at(mid) < mean_v { lo = mid; } else { hi = mid; }
            }
            vec![0.5 * (lo + hi)]
        }
        _ => return None,
    };
    let _ = n;
    normalize_params(dist, &params)
}

fn ks_statistic(dist: &str, params: &[f64], sorted: &[f64]) -> f64 {
    let n = sorted.len() as f64;
    let mut d: f64 = 0.0;
    for (i, v) in sorted.iter().enumerate() {
        let f = cdf(dist, params, *v);
        if !f.is_finite() {
            return f64::NAN;
        }
        let i1 = i as f64 + 1.0;
        d = d.max((i1 / n - f).abs()).max((f - (i as f64) / n).abs());
    }
    d
}

fn chi2_gof(dist: &str, params: &[f64], sorted: &[f64], mean_v: f64, std_v: f64) -> f64 {
    // Coarse chi-square goodness-of-fit on 10 equal-width bins.
    let lo = sorted[0];
    let hi = sorted[sorted.len() - 1];
    if !(hi > lo) {
        return 1.0;
    }
    let bins = 10usize;
    let w = (hi - lo) / bins as f64 * 1.000001;
    let mut obs = vec![0.0f64; bins];
    for v in sorted {
        let mut i = ((v - lo) / w).floor() as usize;
        if i >= bins {
            i = bins - 1;
        }
        obs[i] += 1.0;
    }
    let mut exp = vec![0.0f64; bins];
    let mut prev = 0.0;
    for i in 0..bins {
        let x = lo + (i as f64 + 1.0) * w;
        let f = match dist {
            "poisson" => {
                // cumulative poisson up to x
                let k = x.floor();
                if k < 0.0 {
                    0.0
                } else {
                    let mut s = 0.0;
                    let mut term = (-params[0]).exp();
                    for j in 0..=(k as usize).min(2000) {
                        s += term;
                        term *= params[0] / (j as f64 + 1.0);
                    }
                    s.min(1.0)
                }
            }
            "binom" => {
                let nn = params[0].round();
                let k = x.floor().min(nn);
                let mut s = 0.0;
                let lnn = mathx::log_gamma(nn + 1.0);
                for j in 0..=(k.max(0.0) as usize) {
                    let lj = lnn - mathx::log_gamma(j as f64 + 1.0) - mathx::log_gamma(nn - j as f64 + 1.0)
                        + (j as f64) * params[1].ln()
                        + (nn - j as f64) * (1.0 - params[1]).ln();
                    s += lj.exp();
                }
                s.min(1.0)
            }
            "geom" => 1.0 - (1.0 - params[0]).powf(x.floor() + 1.0),
            _ => cdf(dist, params, x),
        };
        let f = if f.is_finite() { f.clamp(0.0, 1.0) } else { 1.0 };
        exp[i] = ((f - prev) * sorted.len() as f64).max(0.0);
        prev = f;
    }
    let mut chi: f64 = 0.0;
    let mut df = 0usize;
    for i in 0..bins {
        if exp[i] >= 5.0 {
            chi += (obs[i] - exp[i]).powi(2) / exp[i];
            df += 1;
        }
    }
    if df < 2 {
        return 1.0;
    }
    let p = 1.0 - mathx::gamma_p(df as f64 / 2.0, chi / 2.0);
    let _ = (mean_v, std_v);
    if p.is_finite() {
        p.clamp(0.0, 1.0)
    } else {
        1.0
    }
}

/// Fit the auto candidate pool to `samples` and return the best model (with top3).
pub fn fit_column(column: &str, samples: &[f64]) -> FitPreview {
    let arr: Vec<f64> = samples.iter().copied().filter(|v| v.is_finite()).collect();
    if arr.len() < 30 {
        return FitPreview {
            column: column.to_string(),
            dist: "empirical".into(),
            params: Vec::new(),
            kind: "empirical".into(),
            aic: f64::INFINITY,
            failed: true,
            fail_reason: "样本不足（<30），已使用经验分布".into(),
            top3: Vec::new(),
        };
    }
    // Subsample to at most 20 000 points evenly for fitting.
    let data: Vec<f64> = if arr.len() > 20_000 {
        let idx = mathx::linspace(0.0, (arr.len() - 1) as f64, 20_000);
        idx.iter().map(|f| arr[*f as usize]).collect()
    } else {
        arr.clone()
    };
    let mean_v = mathx::mean(&data);
    let std_v = mathx::std_dev(&data, 0);
    let looks_counts = data.iter().all(|v| *v >= 0.0 && (*v - v.round()).abs() < 1e-9)
        && data.iter().cloned().fold(f64::NEG_INFINITY, f64::max) <= 1e9;
    let is_disc = looks_counts && data.iter().any(|v| (*v - data[0]).abs() > 0.0) && std_v < mean_v * 3.0;
    let pool: Vec<&str> = if is_disc { DISCRETE_POOL.to_vec() } else { CONTINUOUS_POOL.to_vec() };
    let mut sorted = data.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    struct Cand {
        dist: String,
        params: Vec<f64>,
        aic: f64,
        gof: f64,
    }
    let mut cands: Vec<Cand> = Vec::new();
    for d in &pool {
        let params = match fit_params(d, &data, mean_v, std_v) {
            Some(p) => p,
            None => continue,
        };
        let k = params.len() as f64;
        let mut ll = 0.0f64;
        let mut bad = false;
        for v in &data {
            let lp = logpdf(d, &params, *v);
            if !lp.is_finite() {
                bad = true;
                break;
            }
            ll += lp;
        }
        if bad || !ll.is_finite() {
            continue;
        }
        let aic = 2.0 * k - 2.0 * ll;
        let gof = if is_discrete(d) {
            chi2_gof(d, &params, &sorted, mean_v, std_v)
        } else {
            let dd = ks_statistic(d, &params, &sorted);
            mathx::ks_p_value(dd.max(0.0), sorted.len())
        };
        cands.push(Cand { dist: d.to_string(), params, aic, gof: if gof.is_finite() { gof } else { 0.0 } });
    }
    if cands.is_empty() {
        return FitPreview {
            column: column.to_string(),
            dist: "empirical".into(),
            params: Vec::new(),
            kind: "empirical".into(),
            aic: f64::INFINITY,
            failed: true,
            fail_reason: "所有候选分布拟合失败，已使用经验分布".into(),
            top3: Vec::new(),
        };
    }
    cands.sort_by(|a, b| a.aic.partial_cmp(&b.aic).unwrap_or(std::cmp::Ordering::Equal));
    let top3: Vec<Top3Item> = cands
        .iter()
        .take(3)
        .map(|c| Top3Item { name: c.dist.clone(), aic: c.aic, gof: c.gof })
        .collect();
    let best = &cands[0];
    let kind = if is_discrete(&best.dist) { "discrete" } else { "continuous" };
    if kind == "continuous" && best.gof < 0.05 {
        return FitPreview {
            column: column.to_string(),
            dist: "empirical".into(),
            params: Vec::new(),
            kind: "empirical".into(),
            aic: best.aic,
            failed: true,
            fail_reason: "拟合优度未通过（KS p<0.05），已使用经验分布".into(),
            top3,
        };
    }
    FitPreview {
        column: column.to_string(),
        dist: best.dist.clone(),
        params: best.params.clone(),
        kind: kind.to_string(),
        aic: best.aic,
        failed: false,
        fail_reason: String::new(),
        top3,
    }
}

/// Label for a distribution chip: "正态(0.0, 1.0)" / "经验分布" / "自动拟合".
pub fn chip_label(dist: &str, params: Option<&Vec<f64>>) -> String {
    if dist == "auto" {
        return "自动拟合".into();
    }
    match params {
        Some(p) if !p.is_empty() && p.len() == param_count(dist).unwrap_or(0) => {
            let ps: Vec<String> = p.iter().map(|v| crate::stats::fmt_g((v * 1e4).round() / 1e4)).collect();
            format!("{}({})", label_zh(dist), ps.join(", "))
        }
        _ => label_zh(dist).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::SeedableRng;

    fn rng() -> StdRng {
        StdRng::seed_from_u64(12345)
    }

    #[test]
    fn normal_sampling_moments() {
        let mut r = rng();
        let s = sample("norm", &[10.0, 2.0], 50000, &mut r).unwrap();
        let m = mathx::mean(&s);
        let sd = mathx::std_dev(&s, 0);
        assert!((m - 10.0).abs() < 0.1);
        assert!((sd - 2.0).abs() < 0.1);
    }

    #[test]
    fn uniform_expon_logistic_sampling() {
        let mut r = rng();
        let s = sample("uniform", &[0.0, 4.0], 50000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 2.0).abs() < 0.08);
        let s = sample("expon", &[0.0, 2.0], 50000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 2.0).abs() < 0.1);
        let s = sample("logistic", &[0.0, 1.0], 50000, &mut r).unwrap();
        assert!(mathx::mean(&s).abs() < 0.08);
    }

    #[test]
    fn gamma_beta_sampling() {
        let mut r = rng();
        let s = sample("gamma", &[2.0, 0.0, 3.0], 50000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 6.0).abs() < 0.2);
        let s = sample("beta", &[2.0, 5.0, 0.0, 1.0], 50000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 2.0 / 7.0).abs() < 0.02);
    }

    #[test]
    fn discrete_sampling() {
        let mut r = rng();
        let s = sample("poisson", &[4.0], 30000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 4.0).abs() < 0.1);
        let s = sample("binom", &[10.0, 0.3, 0.0], 30000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 3.0).abs() < 0.08);
        let s = sample("randint", &[1.0, 7.0], 30000, &mut r).unwrap();
        assert!((mathx::mean(&s) - 3.5).abs() < 0.1);
    }

    #[test]
    fn fit_recovers_normal() {
        let mut r = rng();
        let s = sample("norm", &[100.0, 15.0], 3000, &mut r).unwrap();
        let f = fit_column("x", &s);
        assert!(!f.failed, "fail_reason={}", f.fail_reason);
        assert_eq!(f.dist, "norm");
        assert!((f.params[0] - 100.0).abs() < 1.0);
        assert!((f.params[1] - 15.0).abs() < 1.0);
        assert_eq!(f.top3.len(), 3);
        assert!(f.top3[0].aic <= f.top3[1].aic);
    }

    #[test]
    fn fit_small_sample_falls_back_to_empirical() {
        let f = fit_column("x", &[1.0, 2.0, 3.0]);
        assert!(f.failed);
        assert_eq!(f.dist, "empirical");
    }

    #[test]
    fn cdf_matches_closed_forms() {
        assert!((cdf("uniform", &[0.0, 10.0], 5.0) - 0.5).abs() < 1e-12);
        assert!((cdf("expon", &[0.0, 1.0], 1.0) - (1.0 - (-1.0f64).exp())).abs() < 1e-12);
        assert!((cdf("cauchy", &[0.0, 1.0], 0.0) - 0.5).abs() < 1e-12);
        assert!((cdf("t", &[10.0, 0.0, 1.0], 0.0) - 0.5).abs() < 1e-9);
        assert!((cdf("gamma", &[2.0, 0.0, 1.0], 1.0) - 0.264241117657).abs() < 1e-6);
    }

    #[test]
    fn new_20_distributions_sample_cdf_logpdf_and_fit() {
        let cases: Vec<(&str, Vec<f64>)> = vec![
            ("invgauss", vec![2.0, 0.0, 1.5]),
            ("gpd", vec![0.2, 1.0, 2.0]),
            ("loglogistic", vec![3.0, 0.0, 2.0]),
            ("halfnorm", vec![0.0, 2.0]),
            ("halflogistic", vec![0.0, 1.5]),
            ("lomax", vec![3.0, 2.0]),
            ("kumaraswamy", vec![2.0, 3.0, 0.0, 1.0]),
            ("erlang", vec![3.0, 0.0, 2.0]),
            ("nakagami", vec![2.0, 0.0, 4.0]),
            ("skewnorm", vec![3.0, 1.0, 2.0]),
            ("burr12", vec![2.0, 3.0, 0.0, 2.0]),
            ("genlogistic", vec![2.0, 0.0, 1.0]),
            ("maxwell", vec![0.0, 2.0]),
            ("chi", vec![4.0, 0.0, 1.5]),
            ("betaprime", vec![2.5, 3.0, 2.0]),
            ("frechet", vec![3.0, 0.0, 2.0]),
            ("loguniform", vec![1.0, 10.0]),
            ("bernoulli", vec![0.3]),
            ("zipf", vec![1.6, 200.0]),
            ("logseries", vec![0.6]),
        ];
        let mut r = StdRng::seed_from_u64(99);
        for (d, params) in &cases {
            assert!(normalize_params(d, params).is_some(), "normalize {}", d);
            let smp = sample(d, params, 4000, &mut r).unwrap_or_else(|e| panic!("{} sample: {}", d, e));
            assert_eq!(smp.len(), 4000, "{}", d);
            assert!(smp.iter().all(|v| v.is_finite()), "{} non-finite sample", d);
            let mut sorted = smp.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let med = sorted[sorted.len() / 2];
            let mid = if is_discrete(d) { med.round() } else { med };
            // cdf ∈ [0,1] and monotone; logpdf finite inside support
            let f0 = cdf(d, params, min_check(d, &sorted));
            let f1 = cdf(d, params, med);
            let f2 = cdf(d, params, max_check(d, &sorted));
            assert!(f0.is_finite() && f1.is_finite() && f2.is_finite(), "{} cdf non-finite", d);
            assert!(f0 <= f1 + 1e-9 && f1 <= f2 + 1e-9, "{} cdf not monotone {} {} {}", d, f0, f1, f2);
            assert!((0.0..=1.0 + 1e-9).contains(&f1), "{} cdf range {}", d, f1);
            if d == &"zipf" || d == &"logseries" || d == &"bernoulli" {
                // discrete pmf/cdf consistency at the median integer
                if is_discrete(d) {
                    let lp = logpdf(d, params, mid);
                    assert!(lp.is_finite(), "{} logpmf {}", d, lp);
                    let diff = if d == &"zipf" || d == &"logseries" { cdf(d, params, mid) - cdf(d, params, mid - 1.0) } else { cdf(d, params, 1.0) - cdf(d, params, 0.0) + if mid == 0.0 { 0.0 } else { 0.0 } };
                    if d == &"zipf" || d == &"logseries" {
                        assert!((diff.ln() - lp).abs() < 1e-6, "{} cdf-pmf mismatch {} vs {}", d, diff.ln(), lp);
                    } else {
                        // bernoulli: compare both masses
                        assert!((logpdf(d, params, 0.0) - (1.0 - params[0]).ln()).abs() < 1e-12);
                        assert!((logpdf(d, params, 1.0) - params[0].ln()).abs() < 1e-12);
                    }
                }
            } else {
                let lp = logpdf(d, params, mid);
                assert!(lp.is_finite(), "{} logpdf at median {}", d, lp);
                let h = (sorted[sorted.len() * 3 / 4] - sorted[sorted.len() / 4]).abs().max(1e-4) * 1e-4;
                let num = (cdf(d, params, mid + h) - cdf(d, params, mid - h)) / (2.0 * h);
                let pdf = lp.exp();
                if pdf.is_finite() && num.is_finite() && pdf > 1e-9 {
                    let rel = ((num - pdf) / pdf.max(1e-12)).abs();
                    assert!(rel < 0.02, "{} pdf/cdf mismatch: num={} pdf={} (rel {})", d, num, pdf, rel);
                }
            }
            // method-of-moments / closed-form fit returns valid params for this distribution
            let mean_v = mathx::mean(&smp);
            let std_v = mathx::std_dev(&smp, 1);
            // only test estimators with appropriate shift handling
            if let Some(fp) = fit_params(d, &smp, mean_v, std_v) {
                assert!(normalize_params(d, &fp).is_some(), "{} fit params invalid: {:?}", d, fp);
            } else {
                // zero-location distributions (lomax, frechet, loguniform, logseries, zipf) sample positive data: should fit
                panic!("{} fit_params returned None (mean={}, std={})", d, mean_v, std_v);
            }
        }
    }

    fn min_check(d: &str, s: &[f64]) -> f64 {
        if is_discrete(d) { s[0] } else { s[0] }
    }
    fn max_check(d: &str, s: &[f64]) -> f64 {
        if is_discrete(d) { s[s.len() - 1] } else { s[s.len() - 1] }
    }

    #[test]
    fn resolve_chinese_names() {
        assert_eq!(resolve_name("正态").as_deref(), Some("norm"));
        assert_eq!(resolve_name("泊松分布").as_deref(), Some("poisson"));
        assert_eq!(resolve_name("pert").as_deref(), Some("pert"));
        assert!(resolve_name("不存在").is_none());
    }
}
