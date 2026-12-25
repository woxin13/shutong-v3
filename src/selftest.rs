//! `--selftest`: headless end-to-end check of the core pipeline (no window, no WebView).

use crate::algo;
use crate::dist;
use crate::engine;
use crate::error::AppError;
use crate::export;
use crate::formula;
use crate::model::*;
use crate::project;
use crate::state::{make_meta, AppInner};
use crate::stats::{self, StatOpts};
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

fn find_fixture() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("fixtures/示例数据_销售利润.csv"),
        PathBuf::from("../fixtures/示例数据_销售利润.csv"),
        PathBuf::from("../../fixtures/示例数据_销售利润.csv"),
    ];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("fixtures/示例数据_销售利润.csv"));
            candidates.push(dir.join("../../fixtures/示例数据_销售利润.csv"));
            candidates.push(dir.join("../../../fixtures/示例数据_销售利润.csv"));
        }
    }
    candidates.into_iter().find(|p| p.exists())
}

fn write_synthetic_csv(dir: &std::path::Path) -> Result<PathBuf, String> {
    let p = dir.join("synthetic.csv");
    let mut s = String::from("单价,成本,销量\n");
    for i in 0..300 {
        let price = 100.0 + ((i * 37) % 50) as f64;
        let cost = 40.0 + ((i * 13) % 20) as f64;
        let qty = 10.0 + ((i * 7) % 30) as f64;
        s.push_str(&format!("{:.2},{:.2},{:.0}\n", price, cost, qty));
    }
    std::fs::write(&p, s).map_err(|e| e.to_string())?;
    Ok(p)
}

fn err<T>(msg: impl Into<String>) -> Result<T, String> {
    Err(msg.into())
}

/// Run the full self test; returns `Ok(())` on success.
pub fn run_selftest() -> Result<(), String> {
    let tmp = std::env::temp_dir().join(format!("shutong_selftest_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let outcome = run_inner(&tmp);
    let _ = std::fs::remove_dir_all(&tmp);
    outcome
}

fn run_inner(tmp: &std::path::Path) -> Result<(), String> {
    let prefs_dir = tmp.join("prefs");
    let mut inner = AppInner::new(Settings::default(), Vec::new(), Vec::new(), prefs_dir.clone());

    // ---- 1. import ----
    let data_path = match find_fixture() {
        Some(p) => p,
        None => write_synthetic_csv(tmp)?,
    };
    let imp = inner.import_path(&data_path).map_err(|e: AppError| format!("import: {}", e.message))?;
    let schema = inner.schema_view();
    if schema.rows == 0 || schema.cols < 2 {
        return err("import: empty schema");
    }
    if imp.datasets.is_empty() {
        return err("import: no dataset");
    }
    if !inner.columns.iter().any(|c| c.is_output) {
        inner.auto_outputs();
    }
    let first_output = inner
        .columns
        .iter()
        .find(|c| c.is_output && c.dtype == ColumnType::Numeric)
        .map(|c| c.name.clone())
        .ok_or_else(|| "import: no numeric output column".to_string())?;

    // ---- 2. fit ----
    let fits = inner.fit_outputs(None, false);
    if fits.is_empty() {
        return err("fit: no preview");
    }
    if fits[0].dist.is_empty() {
        return err("fit: empty dist");
    }
    if fits.iter().all(|f| f.failed) && fits.iter().all(|f| f.top3.is_empty()) {
        return err("fit: all candidates failed unexpectedly");
    }

    // ---- 3. formula validation ----
    let cols = inner.column_names();
    let c_ok = formula::validate("a + b * 2", &[format!("a = {}", cols[0]), format!("b = {}", cols[1])], &cols);
    if !c_ok.ok {
        return err(format!("formula: unexpected error {}", c_ok.message));
    }
    let c_bad = formula::validate("a + missing_var", &[format!("a = {}", cols[0])], &cols);
    if c_bad.ok {
        return err("formula: undefined variable not detected");
    }

    // ---- 4. algorithms ----
    let n = 200usize;
    let price: Vec<f64> = (0..n).map(|i| 100.0 + i as f64 * 0.5).collect();
    let cost: Vec<f64> = (0..n).map(|i| 40.0 + (i % 17) as f64).collect();
    let qty: Vec<f64> = (0..n).map(|i| 10.0 + (i % 23) as f64 * 1.5).collect();
    let profit: Vec<f64> = (0..n).map(|i| (price[i] - cost[i]) * qty[i]).collect();
    let samples = algo::Samples { names: vec!["price".into(), "cost".into(), "qty".into()], cols: vec![price.clone(), cost.clone(), qty.clone()] };
    let pm = algo::run("利润模型", &json!({"fixed_cost": 0.0}), &samples, 42).map_err(|e| format!("algo profit: {}", e.message))?;
    if pm.values.len() != n || (pm.values[0] - profit[0]).abs() > 1e-9 {
        return err("algo profit: wrong output");
    }
    let npv_s = algo::Samples { names: vec!["初始".into(), "r".into(), "cf1".into(), "cf2".into()], cols: vec![vec![100.0], vec![0.1], vec![60.0], vec![60.0]] };
    let npv = algo::run("净现值（NPV）", &json!({}), &npv_s, 42).map_err(|e| format!("algo npv: {}", e.message))?;
    let expect_npv = -100.0 + 60.0 / 1.1 + 60.0 / 1.21;
    if (npv.values[0] - expect_npv).abs() > 1e-9 {
        return err("algo npv: wrong value");
    }
    let xs: Vec<f64> = (0..n).map(|i| i as f64 * 0.1).collect();
    let ys: Vec<f64> = xs.iter().map(|v| 5.0 + 3.0 * v).collect();
    let ols_s = algo::Samples { names: vec!["x".into(), "y".into()], cols: vec![xs.clone(), ys.clone()] };
    let ols = algo::run("线性回归（OLS）", &json!({}), &ols_s, 42).map_err(|e| format!("algo ols: {}", e.message))?;
    let r2 = algo::r2_score(&ys, &ols.values);
    if !(r2 > 0.9999) {
        return err(format!("algo ols: r2={}", r2));
    }
    let names = crate::algo_meta::algo_names();
    if names.len() != 1359 || !crate::algo_meta::check_consistency() {
        return err("algo: meta inconsistency");
    }
    crate::algo_metrics::selftest().map_err(|e| format!("algo metrics: {}", e.message))?;

    // ---- 5. stats (all 19 metrics) ----
    use rand::SeedableRng;
    let mut rng = rand::rngs::StdRng::seed_from_u64(7);
    let xsamp = dist::sample("norm", &[100.0, 10.0], 20000, &mut rng).map_err(|e| format!("dist: {}", e))?;
    let metrics: Vec<String> = stats::METRIC_ORDER.iter().map(|s| s.to_string()).collect();
    let rows = stats::compute("x", &xsamp, &metrics, &StatOpts::default());
    if rows.is_empty() {
        return err("stats: no rows");
    }
    let mean_row = rows.iter().find(|r| r.metric_key == "mean").ok_or("stats: missing mean")?;
    let mv = mean_row.num.ok_or("stats: mean not numeric")?;
    if (mv - 100.0).abs() > 0.6 {
        return err(format!("stats: mean off ({})", mv));
    }

    // ---- 6. engine run ----
    inner.set_params(&json!({"n_trials": 2000, "seed": 42}));
    if !inner.params.errors.is_empty() {
        return err("params: unexpected validation errors");
    }
    let plan = inner.build_plan().map_err(|e| format!("plan: {}", e.message))?;
    let cancel = AtomicBool::new(false);
    let out = engine::run(&plan, &cancel, &|_, _| {}).map_err(|e| format!("engine: {}", e.message))?;
    if out.rows.is_empty() || out.variables.is_empty() {
        return err("engine: empty output");
    }
    let meta = make_meta(1, plan.mode, String::new(), plan.n_trials as u64, plan.seed, 0);
    inner.commit_run(out, meta);
    let view = inner.results_view().map_err(|e| format!("results: {}", e.message))?;
    if view.kpis.is_empty() {
        return err("results: no kpis");
    }
    let _ = first_output;

    // ---- 7. export csv + xlsx ----
    let samples_owned = inner.result.as_ref().map(|r| r.outputs.clone());
    let csv_out = export::export_results("csv", &tmp.to_string_lossy(), "selftest", &view, samples_owned.as_deref(), None).map_err(|e| format!("export csv: {}", e.message))?;
    for f in &csv_out.files {
        if !std::path::Path::new(f).exists() {
            return err(format!("export csv: missing {}", f));
        }
    }
    let csv_text = std::fs::read_to_string(&csv_out.files[0]).map_err(|e| e.to_string())?;
    if !csv_text.contains('\u{FEFF}') || !csv_text.contains("均值") {
        return err("export csv: missing BOM or header");
    }
    let xlsx_out = export::export_results("xlsx", &tmp.to_string_lossy(), "selftest", &view, samples_owned.as_deref(), None).map_err(|e| format!("export xlsx: {}", e.message))?;
    let x_size = std::fs::metadata(&xlsx_out.files[0]).map(|m| m.len()).unwrap_or(0);
    if x_size < 1000 {
        return err("export xlsx: file too small");
    }

    // ---- 8. project roundtrip ----
    let proj_path = tmp.join("selftest.stproj");
    let saved = project::save_project(&mut inner, &proj_path).map_err(|e| format!("project save: {}", e.message))?;
    let doc = project::read_doc(std::path::Path::new(&saved.path)).map_err(|e| format!("project read: {}", e.message))?;
    let mut inner2 = AppInner::new(Settings::default(), Vec::new(), Vec::new(), tmp.join("prefs2"));
    let opened = project::open_from_doc(&mut inner2, &doc, &saved.path, &data_path).map_err(|e| format!("project open: {}", e.message))?;
    if !opened.ok || inner2.columns.len() != inner.columns.len() {
        return err("project: roundtrip mismatch");
    }
    let v2 = project::build_doc(&inner2);
    if v2["format"] != "shutong-project" || v2["version"] != 2 {
        return err("project: invalid doc after roundtrip");
    }

    // ---- 9. editor sheet sanity ----
    let sheet_rows = inner2.results_view().map(|v| v.rows).unwrap_or_default();
    let _ = sheet_rows;
    Ok(())
}
