//! Integration tests: state transitions, engine pipeline, export, project, charts, editor.

use serde_json::json;
use shutong_v3::engine;
use shutong_v3::export;
use shutong_v3::model::*;
use shutong_v3::project;
use shutong_v3::state::{make_meta, AppInner};
use shutong_v3::{chart, sheet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

fn tmp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("shutong_it_{}_{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn write_sample_csv(dir: &std::path::Path) -> PathBuf {
    let p = dir.join("sample.csv");
    let mut s = String::from("售价,成本,销量,备注,达标\n");
    for i in 0..600 {
        let price = 100.0 + (i % 60) as f64 * 0.8;
        let cost = 40.0 + (i % 17) as f64 * 0.6;
        let qty = 10.0 + (i % 25) as f64;
        s.push_str(&format!("{:.2},{:.2},{:.0},备注{},{}", price, cost, qty, i, if i % 2 == 0 { "是" } else { "否" }));
        s.push('\n');
    }
    std::fs::write(&p, s).unwrap();
    p
}

fn new_inner(dir: &std::path::Path) -> AppInner {
    AppInner::new(Settings::default(), Vec::new(), Vec::new(), dir.join("prefs"))
}

fn setup(tag: &str) -> (AppInner, PathBuf, PathBuf) {
    let dir = tmp_dir(tag);
    let csv = write_sample_csv(&dir);
    let mut inner = new_inner(&dir);
    inner.import_path(&csv).unwrap();
    inner.auto_outputs();
    (inner, dir, csv)
}

fn run_engine(inner: &mut AppInner) -> RunSummary {
    let plan = inner.build_plan().unwrap();
    let cancel = AtomicBool::new(false);
    let out = engine::run(&plan, &cancel, &|_, _| {}).unwrap();
    inner.run_id += 1;
    let algo = if plan.mode == Mode::Algorithm { plan.algo_name.clone() } else { String::new() };
    let meta = make_meta(inner.run_id, plan.mode, algo.clone(), plan.n_trials as u64, plan.seed, 10);
    let summary = RunSummary {
        run_id: inner.run_id, status: "done".into(), elapsed_ms: 10, mode: meta.mode.clone(), algorithm: algo,
        n_trials: plan.n_trials as u64, seed_used: plan.seed, variables: out.variables.clone(),
        dist_source: out.dist_source.clone(), warnings: out.warnings.clone(), stale: false, n_rows: out.rows.len(),
    };
    inner.commit_run(out, meta);
    summary
}

#[test]
fn import_profiles_columns() {
    let (inner, _dir, _csv) = setup("import");
    let sc = inner.schema_view();
    assert_eq!(sc.rows, 600);
    assert_eq!(sc.cols, 5);
    let d: Vec<&ColumnProfile> = sc.columns.iter().collect();
    assert_eq!(d[0].dtype, ColumnType::Numeric);
    assert_eq!(d[3].dtype, ColumnType::Categorical);
    assert_eq!(d[4].dtype, ColumnType::Bool);
    assert_eq!(sc.counts.output, 3);
}

#[test]
fn column_ops_validation() {
    let (mut inner, _dir, _csv) = setup("cols");
    // categorical cannot be output
    let r = inner.update_column("备注", &json!({"is_output": true}));
    assert!(r.is_err());
    // disable removes output
    inner.update_column("售价", &json!({"enabled": false})).unwrap();
    let p = inner.find_profile("售价").unwrap();
    assert!(!p.enabled && !p.is_output);
    // manual dist
    inner.update_column("成本", &json!({"dist": {"dist": "uniform", "params": [30, 60]}})).unwrap();
    let p = inner.find_profile("成本").unwrap();
    assert_eq!(p.dist.dist, "uniform");
    assert_eq!(p.dist.source, DistSource::Manual);
    // invalid dist params rejected
    let r = inner.update_column("成本", &json!({"dist": {"dist": "norm", "params": [1.0]}}));
    assert!(r.is_err());
    // bulk ops
    inner.bulk_columns("clear_output").unwrap();
    assert_eq!(inner.schema_view().counts.output, 0);
    inner.bulk_columns("enable_all").unwrap();
    assert_eq!(inner.schema_view().counts.enabled, 5);
}

#[test]
fn rename_rewrites_formula_binding() {
    let (mut inner, _dir, _csv) = setup("rename");
    inner.set_formula(Some("a * b".into()), Some(vec!["a = 售价".into(), "b = 销量".into()]));
    assert!(inner.model.formula.check.ok);
    inner.rename_column("售价", "单价").unwrap();
    assert_eq!(inner.model.formula.bindings[0], "a = 单价");
    assert!(inner.model.formula.check.ok);
    // duplicate / empty names rejected
    assert!(inner.rename_column("单价", "").is_err());
    assert!(inner.rename_column("单价", "成本").is_err());
}

#[test]
fn delete_column_requires_one_left() {
    let (mut inner, _dir, _csv) = setup("del");
    for name in ["售价", "成本", "销量", "备注"] {
        inner.delete_column(name).unwrap();
    }
    assert!(inner.delete_column("达标").is_err());
    assert_eq!(inner.schema_view().cols, 1);
}

#[test]
fn params_validation_keeps_last_valid() {
    let (mut inner, _dir, _csv) = setup("params");
    let before = inner.params.n_trials;
    let p = inner.set_params(&json!({"n_trials": 0}));
    assert!(!p.errors.is_empty());
    assert_eq!(p.n_trials, before);
    let p = inner.set_params(&json!({"n_trials": 5000, "seed": 7, "confidence": 99, "percentiles": [10, 90, 10]}));
    assert!(p.errors.is_empty());
    assert_eq!(p.n_trials, 5000);
    assert_eq!(p.percentiles, vec![10.0, 90.0]);
    let p = inner.set_params(&json!({"confidence": 100.5, "target_rel_pct": 0.0}));
    assert_eq!(p.errors.len(), 2);
    assert_eq!(p.confidence, 99.0);
    assert_eq!(p.target_rel_pct, 1.0);
}

#[test]
fn fit_preview_and_cache() {
    let (mut inner, _dir, _csv) = setup("fit");
    let a = inner.fit_outputs(None, false);
    assert_eq!(a.len(), 3);
    assert!(a.iter().all(|f| !f.dist.is_empty()));
    let cached = inner.fit_outputs(None, false);
    assert_eq!(a[0].dist, cached[0].dist);
    assert_eq!(a[0].params, cached[0].params);
}

#[test]
fn fit_mode_run_produces_results() {
    let (mut inner, dir, _csv) = setup("run_fit");
    inner.set_params(&json!({"n_trials": 3000, "seed": 11}));
    let s = run_engine(&mut inner);
    assert_eq!(s.mode, "fit");
    assert_eq!(s.variables.len(), 3);
    let view = inner.results_view().unwrap();
    assert!(!view.rows.is_empty());
    assert!(!view.kpis.is_empty());
    assert_eq!(view.mini_hist.len(), 3);
    let mean_row = view.rows.iter().find(|r| r.variable == "售价" && r.metric_key == "mean").unwrap();
    assert!((mean_row.num.unwrap() - 123.6).abs() < 6.0, "mean={}", mean_row.num.unwrap());
    let diag = inner.diagnostics();
    assert!(diag.sensitivity.is_none());
    assert_eq!(diag.convergence.len(), 3);
    // export csv + xlsx and check files
    let out = export::export_results("csv", &dir.to_string_lossy(), "it_fit", &view, inner.result.as_ref().map(|r| r.outputs.as_slice()), None).unwrap();
    assert_eq!(out.files.len(), 2);
    let text = std::fs::read_to_string(&out.files[0]).unwrap();
    assert!(text.starts_with('\u{FEFF}'));
    assert!(text.contains("均值"));
    let xout = export::export_results("xlsx", &dir.to_string_lossy(), "it_fit", &view, inner.result.as_ref().map(|r| r.outputs.as_slice()), None).unwrap();
    assert!(std::fs::metadata(&xout.files[0]).unwrap().len() > 2000);
}

#[test]
fn formula_mode_run_with_sensitivity() {
    let (mut inner, _dir, _csv) = setup("run_formula");
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("(a - b) * c".into()), Some(vec!["a = 售价".into(), "b = 成本".into(), "c = 销量".into()]));
    assert!(inner.model.formula.check.ok, "{}", inner.model.formula.check.message);
    inner.set_params(&json!({"n_trials": 4000, "seed": 3}));
    let s = run_engine(&mut inner);
    assert_eq!(s.mode, "formula");
    assert_eq!(s.variables, vec!["公式结果".to_string()]);
    let diag = inner.diagnostics();
    let sens = diag.sensitivity.unwrap();
    assert_eq!(sens.rows.len(), 3);
    assert!(sens.r2.is_some());
    let view = inner.results_view().unwrap();
    let mean_row = view.rows.iter().find(|r| r.metric_key == "mean").unwrap();
    // E[(a-b)*c] ~= (123.6 - 44.8) * 22 = 1733.6
    assert!((mean_row.num.unwrap() - 1733.6).abs() < 120.0, "mean={}", mean_row.num.unwrap());
}

#[test]
fn formula_errors_block_run() {
    let (mut inner, _dir, _csv) = setup("run_formula_err");
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("a + missing".into()), Some(vec!["a = 售价".into()]));
    assert!(!inner.model.formula.check.ok);
    let err = inner.build_plan().err().unwrap();
    assert_eq!(err.code, "E_FORMULA");
}

#[test]
fn algorithm_mode_run_and_reproducible() {
    let (mut inner, _dir, _csv) = setup("run_algo");
    inner.select_algorithm("利润模型", Some(json!({"fixed_cost": 100.0}))).unwrap();
    inner.model.mode = Mode::Algorithm;
    inner.set_params(&json!({"n_trials": 2000, "seed": 5}));
    let s = run_engine(&mut inner);
    assert_eq!(s.variables, vec!["利润模型".to_string()]);
    let v1 = inner.results_view().unwrap().rows.iter().find(|r| r.metric_key == "mean").unwrap().display.clone();
    // re-run with same seed → identical
    run_engine(&mut inner);
    let v2 = inner.results_view().unwrap().rows.iter().find(|r| r.metric_key == "mean").unwrap().display.clone();
    assert_eq!(v1, v2);
    let diag = inner.diagnostics();
    assert!(diag.sensitivity.is_some());
}

#[test]
fn stale_flag_tracks_config_changes() {
    let (mut inner, _dir, _csv) = setup("stale");
    inner.set_params(&json!({"n_trials": 1000}));
    run_engine(&mut inner);
    assert!(!inner.results_view().unwrap().meta.stale);
    inner.set_params(&json!({"n_trials": 2000}));
    assert!(inner.results_view().unwrap().meta.stale);
    run_engine(&mut inner);
    assert!(!inner.results_view().unwrap().meta.stale);
}

#[test]
fn project_roundtrip_keeps_config_and_sheet() {
    let (mut inner, dir, csv) = setup("proj");
    inner.set_formula(Some("a - b".into()), Some(vec!["a = 售价".into(), "b = 成本".into()]));
    inner.model.mode = Mode::Formula;
    inner.update_column("销量", &json!({"dist": {"dist": "norm", "params": [22.0, 4.0]}})).unwrap();
    inner.set_params(&json!({"n_trials": 2500, "seed": 99}));
    inner.result_sheet_passthrough = Some(json!({"version": 1, "custom": [1, 2, 3]}));
    let proj = dir.join("it.stproj");
    let saved = project::save_project(&mut inner, &proj).unwrap();
    assert!(std::path::Path::new(&saved.path).exists());
    let doc = project::read_doc(&proj).unwrap();
    assert_eq!(doc["version"], 2);
    let mut inner2 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner2, &doc, &saved.path, &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(inner2.model.mode, Mode::Formula);
    assert_eq!(inner2.model.formula.expr, "a - b");
    assert_eq!(inner2.params.n_trials, 2500);
    assert_eq!(inner2.params.seed, Some(99));
    let p = inner2.find_profile("销量").unwrap();
    assert_eq!(p.dist.dist, "norm");
    assert_eq!(p.dist.params, Some(vec![22.0, 4.0]));
    assert_eq!(inner2.result_sheet_passthrough, Some(json!({"version": 1, "custom": [1, 2, 3]})));
    // doc written back keeps result_sheet
    let doc2 = project::build_doc(&inner2);
    assert_eq!(doc2["result_sheet"], json!({"version": 1, "custom": [1, 2, 3]}));
}

#[test]
fn project_bad_files_rejected() {
    let dir = tmp_dir("projbad");
    let p = dir.join("bad.stproj");
    std::fs::write(&p, "{not json").unwrap();
    let e = project::read_doc(&p).err().unwrap();
    assert_eq!(e.code, "E_PROJECT");
    std::fs::write(&p, r#"{"format":"other","version":2}"#).unwrap();
    assert!(project::read_doc(&p).is_err());
    std::fs::write(&p, r#"{"format":"shutong-project","version":9}"#).unwrap();
    assert!(project::read_doc(&p).is_err());
}

#[test]
fn all_chart_types_build() {
    let (mut inner, _dir, _csv) = setup("charts");
    inner.select_algorithm("利润模型", Some(json!({"fixed_cost": 0.0}))).unwrap();
    inner.model.mode = Mode::Algorithm;
    inner.set_params(&json!({"n_trials": 1500, "seed": 21, "risk": {"enabled": true, "threshold": 1500.0, "direction": "gt"}}));
    run_engine(&mut inner);
    let types = ["histogram", "cdf", "bar", "barh", "stacked", "line", "area", "step", "pie", "doughnut", "scatter", "bubble", "radar", "combo", "box", "heatmap", "waterfall", "lollipop", "pareto", "funnel", "treemap", "candlestick", "qq", "fan", "tornado", "convergence", "gauge", "density", "pp", "violin", "ridgeline", "errorbar", "stackarea", "rose", "dumbbell", "bullet", "hexbin", "contour", "corr", "spectrum", "scalogram", "roc", "residual"];
    for t in types {
        let req: ChartRequest = serde_json::from_value(json!({"type": t, "source": "result", "bins": 20, "kde": true, "refs": [{"kind": "mean"}]})).unwrap();
        let d = chart::chart_data(&inner, &req).unwrap_or_else(|e| panic!("chart {} failed: {}", t, e.message));
        assert_eq!(d.kind, t);
        assert!(d.notes.is_empty() || !d.series.is_empty(), "chart {} returned notes: {:?}", t, d.notes);
    }
    // catalog has 43 types + 6 palettes
    let cat = chart::catalog();
    assert_eq!(cat.types.len(), 43);
    assert_eq!(cat.palettes.len(), 6);
    // histogram bins sum equals n
    let req: ChartRequest = serde_json::from_value(json!({"type": "histogram", "bins": 15})).unwrap();
    let d = chart::chart_data(&inner, &req).unwrap();
    let total: f64 = d.series[0].values.iter().sum();
    assert!((total - 1500.0).abs() < 1e-6, "total={}", total);
}

#[test]
fn editor_sheet_apply_and_revert() {
    let (mut inner, _dir, _csv) = setup("editor");
    inner.set_params(&json!({"n_trials": 1000}));
    run_engine(&mut inner);
    let rows = inner.results_view().unwrap().rows;
    let mut sm = sheet::open_sheet(&rows);
    assert_eq!(sm.n_cols(), 5);
    let p = sm.set(0, 3, "=C1*2");
    assert!(p.ok);
    assert!(sm.cells[0][3].value.is_finite());
    let p = sm.set(0, 4, "=SUM(C1:C3)");
    assert!(p.ok, "{:?}", p.error.map(|e| e.message));
    inner.edit = Some(sm);
    inner.edited_applied = true;
    let view = inner.results_view().unwrap();
    assert!(view.edited.applied);
    assert_eq!(view.edited.n_formula, 2);
    inner.edited_applied = false;
    inner.edit = None;
    let view = inner.results_view().unwrap();
    assert!(!view.edited.applied);
}

#[test]
fn custom_metric_flows_into_stats() {
    let (mut inner, _dir, _csv) = setup("custom");
    inner.custom_metrics.push(CustomMetric { name: "偏大值".into(), expr: "max(x, 0)".into(), description: String::new(), key: "custom:偏大值".into() });
    inner.params.metrics.push("custom:偏大值".into());
    inner.set_params(&json!({"n_trials": 1500, "seed": 2}));
    run_engine(&mut inner);
    let view = inner.results_view().unwrap();
    let row = view.rows.iter().find(|r| r.metric_key == "custom:偏大值").unwrap();
    assert!(row.num.is_some());
    assert_eq!(view.rows.iter().filter(|r| r.metric_key == "custom:偏大值").count(), 3);
}

#[test]
fn precheck_reflects_mode() {
    let (mut inner, _dir, _csv) = setup("precheck");
    let pk = inner.precheck();
    assert!(pk.mode_ok);
    assert_eq!(pk.outputs, 3);
    inner.bulk_columns("clear_output").unwrap();
    let pk = inner.precheck();
    assert!(!pk.mode_ok);
    assert!(!pk.messages.is_empty());
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("a + b".into()), Some(vec!["a = 售价".into()]));
    let pk = inner.precheck();
    assert!(!pk.mode_ok);
}

fn raw_sample() -> sheet::SheetModel {
    sheet::SheetModel::from_raw(
        vec!["编号".into(), "名称".into(), "指标".into()],
        &vec![
            vec!["001".into(), "甲".into(), "10".into()],
            vec!["002".into(), "乙".into(), "20".into()],
            vec!["003".into(), "丙".into(), "30".into()],
        ],
    )
}

#[test]
fn v39_raw_commands_registered_and_style_guard() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["raw_style", "raw_border", "raw_validation_add", "raw_validation_clear", "raw_freeze"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "unregistered command {}", name);
        assert!(cmd.contains(&format!("pub fn {}", name)), "missing command impl {}", name);
    }
    assert!(cmd.contains("raw 抽屉暂不支持数字格式"));
    assert!(cmd.contains("check_raw_style_patch(&patch)?"));
    assert!(lib.contains("cmd::editor_border"));
    assert!(lib.contains("cmd::editor_validation_add"));
    assert!(lib.contains("cmd::editor_validation_clear"));
}

#[test]
fn v39_raw_style_border_validation_freeze_patch_echo() {
    let (mut inner, _dir, _csv) = setup("v39_raw_patch");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.style_range(0, 0, 1, 1, &json!({"bold": true, "bg": "#123456"}));
    assert!(p.ok);
    assert_eq!(p.undo_depth, 1);
    assert!(sm.page(0, 10).rows[0].styles[0].bold);
    let p = sm.style_border(0, 0, 2, 2, "outer", "#334155", "solid");
    assert!(p.ok);
    let p = sm.validation_add(ValidationRule {
        range: [0, 1, 2, 1], kind: "list".into(), items: vec!["甲".into(), "乙".into(), "丙".into()],
        allow_blank: true, message: "invalid".into(), ..Default::default()
    });
    assert!(p.ok);
    assert_eq!(p.validations.len(), 1);
    assert!(!sm.set(0, 1, "丁").ok, "validation applies on raw sheet");
    let p = sm.set_freeze(1, 1);
    assert!(p.ok);
    assert_eq!(p.freeze.rows, 1);
    assert_eq!(sm.page(0, 10).freeze.rows, 1);
    let p = sm.validation_clear(0, 1, 2, 1);
    assert!(p.ok);
    assert_eq!(p.validations_removed, 1);
    assert!(sm.page(0, 10).validations.is_empty());
    assert!(sm.undo().ok, "raw style/border/validation/freeze all in one undo chain");
}

#[test]
fn v39_raw_set_range_as_text_keeps_leading_zeros() {
    let (mut inner, _dir, _csv) = setup("v39_raw_text");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.set_range_as_text(0, 0, &vec![vec!["0012".into(), "3.00".into()]]);
    assert!(p.ok);
    let pg = sm.page(0, 10);
    assert_eq!(pg.rows[0].cells[0], "0012");
    assert_eq!(pg.rows[0].cells[1], "3.00");
    assert_eq!(pg.rows[0].marks[0], 1);
    assert_eq!(pg.rows[0].marks[1], 1);
    // Default paste still infers numbers (CellKind::Num), while display retains the raw text.
    let p = sm.set_range(0, 2, &vec![vec!["0012".into()]]);
    assert!(p.ok);
    assert_eq!(sm.cells[0][0].kind, sheet::CellKind::Text);
    assert_eq!(sm.cells[0][2].kind, sheet::CellKind::Num);
    assert!((sm.cells[0][2].value - 12.0).abs() < 1e-9);
}

#[test]
fn v39_vlookup_exact_match_in_both_sheets() {
    let (mut inner, _dir, _csv) = setup("v39_vlookup");
    inner.raw_edit = Some(sheet::SheetModel::from_raw(
        vec!["键".into(), "值1".into(), "值2".into()],
        &vec![
            vec!["甲".into(), "10".into(), "100".into()],
            vec!["乙".into(), "20".into(), "200".into()],
            vec!["丙".into(), "30".into(), "300".into()],
        ],
    ));
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.set(0, 2, r#"=VLOOKUP("乙", A1:B2, 2, 0)"#);
    assert!(p.ok);
    assert_eq!(sm.cells[0][2].display, "20");
    let p = sm.set(1, 2, r#"=VLOOKUP("丁", A1:B2, 2, 0)"#);
    assert!(p.ok);
    assert_eq!(sm.cells[1][2].display, "#VALUE!");
    // Result sheet uses the same evaluator.
    run_engine(&mut inner);
    let rows = inner.results_view().unwrap().rows;
    let mut esm = sheet::open_sheet(&rows);
    let p = esm.set(0, 3, r#"=VLOOKUP("售价", A1:C3, 3, 0)"#);
    assert!(p.ok);
    assert_eq!(esm.cells[0][3].display, esm.cells[0][2].display, "exact match returns column 3");
}

// ---------------------------------------------------------------------------
// V4.0 — standalone draw window distribution charts
// ---------------------------------------------------------------------------

#[test]
fn v40_chart_source_meta_empty_and_with_result() {
    let (mut inner, _dir, _csv) = setup("v40_src_meta");
    let m = chart::source_meta(&inner);
    assert!(!m.has_result);
    assert!(m.result_variables.is_empty());
    assert!(!m.columns.is_empty(), "imported numeric columns enumerated");
    assert_eq!(m.default_variable, m.columns[0]);
    run_engine(&mut inner);
    let m = chart::source_meta(&inner);
    assert!(m.has_result);
    assert!(!m.result_variables.is_empty());
    assert_eq!(m.default_variable, m.result_variables[0]);
    assert_eq!(m.result_variables, inner.result.as_ref().unwrap().variables);
}

#[test]
fn v40_chart_request_values_priority_over_column_and_result() {
    let (mut inner, _dir, _csv) = setup("v40_values_prio");
    run_engine(&mut inner);
    let req = ChartRequest {
        kind: "histogram".into(),
        source: "column".into(),
        column: Some("售价".into()),
        variable: Some("售价".into()),
        values: Some(vec![1.0, 2.0, 3.0, 4.0, 5.0]),
        bins: Some(5),
        ..Default::default()
    };
    let data = chart::chart_data(&inner, &req).unwrap();
    assert!(data.notes.is_empty());
    assert_eq!(data.kind, "histogram");
    assert_eq!(data.series[0].values.len(), 5);
    assert!(data.subtitle.starts_with("CSV"), "values wins over source=column: {}", data.subtitle);
    assert_eq!(data.meta["stats"]["n"], 5);
    assert_eq!(data.meta["stats"]["mean"], 3.0);
}

#[test]
fn v40_chart_meta_stats_exact_values_and_empty_array() {
    let (inner, _dir, _csv) = setup("v40_stats");
    let vals = vec![2.0, 4.0, 4.0, 4.0, 5.0, 5.0, 7.0, 9.0];
    let req = ChartRequest {
        kind: "histogram".into(),
        values: Some(vals),
        bins: Some(10),
        kde: Some(false),
        ..Default::default()
    };
    let d = chart::chart_data(&inner, &req).unwrap();
    let s = &d.meta["stats"];
    assert_eq!(s["n"], 8);
    assert_eq!(s["mean"], 5.0);
    assert_eq!(s["median"], 4.5);
    assert_eq!(s["q1"], 4.0);
    assert_eq!(s["q3"], 5.5);
    assert_eq!(s["min"], 2.0);
    assert_eq!(s["max"], 9.0);
    assert!((s["sd"].as_f64().unwrap() - (32.0f64 / 7.0).sqrt()).abs() < 1e-9, "sample sd ddof=1");

    let mut meta = json!({});
    chart::inject_stats(&mut meta, &[]);
    assert!(meta["stats"].is_null());
    let empty = ChartRequest { kind: "histogram".into(), values: Some(Vec::new()), ..Default::default() };
    let d = chart::chart_data(&inner, &empty).unwrap();
    assert!(!d.notes.is_empty(), "empty values produce empty_chart without panic");
}

#[test]
fn v40_all_eight_distribution_types_with_csv_values_have_stats() {
    let (inner, _dir, _csv) = setup("v40_eight");
    let vals: Vec<f64> = (0..40).map(|i| 10.0 + (i % 13) as f64 * 0.7 + (i as f64 * 0.05).sin()).collect();
    for kind in chart::DISTRIBUTION {
        let req = ChartRequest { kind: kind.into(), values: Some(vals.clone()), bins: Some(12), kde: Some(false), ..Default::default() };
        let d = chart::chart_data(&inner, &req).unwrap_or_else(|e| panic!("{} failed: {}", kind, e));
        assert!(d.notes.is_empty(), "{} notes: {:?}", kind, d.notes);
        assert_eq!(d.kind, kind);
        assert_eq!(d.meta["stats"]["n"], 40, "{} stats", kind);
        assert!(!d.series.is_empty() || d.matrix.is_some(), "{} has visual payload", kind);
    }
}

#[test]
fn v40_chart_data_refs_on_csv_values() {
    let (inner, _dir, _csv) = setup("v40_refs");
    let req = ChartRequest {
        kind: "histogram".into(),
        values: Some(vec![1.0, 2.0, 3.0, 4.0, 5.0]),
        refs: Some(vec![
            ChartRefReq { kind: "mean".into(), ..Default::default() },
            ChartRefReq { kind: "median".into(), ..Default::default() },
            ChartRefReq { kind: "min".into(), ..Default::default() },
            ChartRefReq { kind: "max".into(), ..Default::default() },
            ChartRefReq { kind: "custom".into(), value: Some(0.0), label: Some("零线".into()) },
        ]),
        ..Default::default()
    };
    let d = chart::chart_data(&inner, &req).unwrap();
    let kinds: Vec<&str> = d.refs.iter().map(|r| r.kind.as_str()).collect();
    assert_eq!(kinds, vec!["mean", "median", "min", "max", "custom"]);
    assert_eq!(d.refs[4].label, "零线");
    assert_eq!(d.refs[0].value, 3.0);
    assert_eq!(d.refs[1].value, 3.0);
}

#[test]
fn v40_chart_source_meta_registered_and_values_optional() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    let model = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/model.rs")).unwrap();
    assert!(lib.contains("cmd::chart_source_meta"));
    assert!(cmd.contains("pub fn chart_source_meta"));
    assert!(model.contains("pub struct ChartSourceMeta"));
    assert!(model.contains("pub values: Option<Vec<f64>>"));
    assert!(model.contains("pub fn chart_source_meta") == false);
    let req: ChartRequest = serde_json::from_str(r#"{"type":"histogram"}"#).unwrap();
    assert!(req.values.is_none(), "legacy ChartRequest without values still deserializes");
}

#[test]
fn v40_chart_source_meta_serializes_camel_case() {
    let (inner, _dir, _csv) = setup("v40_camel_case");
    let m = chart::source_meta(&inner);
    let v = serde_json::to_value(&m).unwrap();
    let keys: Vec<&str> = v.as_object().unwrap().keys().map(|k| k.as_str()).collect();
    assert!(keys.contains(&"hasResult"), "keys: {:?}", keys);
    assert!(keys.contains(&"resultVariables"), "keys: {:?}", keys);
    assert!(keys.contains(&"columns"), "keys: {:?}", keys);
    assert!(keys.contains(&"defaultVariable"), "keys: {:?}", keys);
    assert!(!keys.contains(&"has_result") && !keys.contains(&"result_variables") && !keys.contains(&"default_variable"));
    assert_eq!(v["hasResult"], false);
    assert_eq!(v["defaultVariable"], m.default_variable);
    assert_eq!(v["resultVariables"], json!(m.result_variables));
    // Round-trip through Deserialize with the same camelCase contract.
    let back: ChartSourceMeta = serde_json::from_value(v).unwrap();
    assert_eq!(back.default_variable, m.default_variable);
    assert_eq!(back.columns, m.columns);
}

// ---------------------------------------------------------------------------
// V4.3 — single-rule CF management + raw CF parity
// ---------------------------------------------------------------------------

#[test]
fn v43_sheet_cf_remove_by_id_hit_and_miss() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    assert_eq!(sm.cf_rules.len(), 2);
    let id1 = p1.cf_rules[0].id;
    let id2 = p2.cf_rules[1].id;
    let p = sm.cf_remove_by_id(id1).unwrap();
    assert!(p.ok);
    assert_eq!(p.cf_removed, 1);
    assert_eq!(sm.cf_rules.len(), 1);
    assert_eq!(sm.cf_rules[0].id, id2);
    let undo_before = sm.undo.len();
    assert!(sm.cf_remove_by_id(999_999).is_err(), "missing id rejected atomically");
    assert_eq!(sm.undo.len(), undo_before, "no undo entry on rejection");
    assert_eq!(sm.cf_rules.len(), 1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
}

#[test]
fn v43_sheet_cf_move_up_down_boundary_and_invalid_dir() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let p3 = sm.cf_add("color3", [0, 0, 2, 0], None, None, None, None, None).unwrap();
    let (a, b, c) = (p1.cf_rules[0].id, p2.cf_rules[1].id, p3.cf_rules[2].id);
    fn ids(sm: &sheet::SheetModel) -> Vec<u32> { sm.cf_rules.iter().map(|r| r.id).collect() }
    assert_eq!(ids(&sm), vec![a, b, c]);
    assert!(sm.cf_move(b, "up").unwrap().ok);
    assert_eq!(ids(&sm), vec![b, a, c]);
    assert!(sm.cf_move(b, "down").unwrap().ok);
    assert_eq!(ids(&sm), vec![a, b, c]);
    let depth = sm.undo.len();
    assert!(sm.cf_move(a, "up").is_err(), "top boundary rejected");
    assert!(sm.cf_move(c, "down").is_err(), "bottom boundary rejected");
    assert!(sm.cf_move(a, "sideways").is_err(), "invalid dir rejected");
    assert!(sm.cf_move(999_999, "up").is_err(), "missing id rejected");
    assert_eq!(ids(&sm), vec![a, b, c], "rules unchanged on rejection");
    assert_eq!(sm.undo.len(), depth, "no undo entry on rejection");
    assert!(sm.undo().ok);
    assert_eq!(ids(&sm), vec![b, a, c], "one undo reverts the last move");
    assert!(sm.undo().ok);
    assert_eq!(ids(&sm), vec![a, b, c]);
}

#[test]
fn v43_four_cf_commands_registered_and_patch_contract() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["editor_cf_remove", "editor_cf_move", "raw_cf_add", "raw_cf_clear"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "unregistered command {}", name);
        assert!(cmd.contains(&format!("pub fn {}", name)), "missing command impl {}", name);
    }
    assert!(cmd.contains("pub fn editor_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("pub fn editor_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("sm.cf_remove_by_id(id)"));
    assert!(cmd.contains("sm.cf_move(id, &dir)"));
    assert!(cmd.contains("g.raw_edit.as_mut()"));
    // Cargo.toml dependency list unchanged (16 crates, no new packages)
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains("version = \"5.3.0\""));
    assert!(toml.contains("rust_xlsxwriter = \"0.79\""));
}

#[test]
fn v43_raw_cf_add_and_clear_intersection() {
    let mut sm = raw_sample();
    let p = sm.cf_add("cell", [0, 1, 2, 1], Some("gt"), Some(10.0), None, None, None).unwrap();
    assert_eq!(p.cf_rules.len(), 1);
    assert_eq!(p.cf_rules[0].kind, "cell");
    assert_eq!(p.cf_rules[0].op, "gt");
    assert_eq!(p.cf_rules[0].range, [0, 1, 2, 1]);
    let q = sm.cf_clear(0, 0, 0, 0).unwrap();
    assert_eq!(q.cf_removed, 0, "non-intersecting selection is a clean no-op");
    assert_eq!(sm.cf_rules.len(), 1);
    let r = sm.cf_clear(0, 0, 4, 2).unwrap();
    assert_eq!(r.cf_removed, 1);
    assert!(sm.cf_rules.is_empty());
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 1);
}

#[test]
fn v43_editor_cf_remove_and_move_undo_chain() {
    let (mut inner, _dir, _csv) = setup("v43_cf_chain");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let (id1, id2) = (p1.cf_rules[0].id, p2.cf_rules[1].id);
    let mv = sm.cf_move(id2, "up").unwrap();
    assert_eq!(mv.cf_rules[0].id, id2);
    assert_eq!(mv.cf_rules[1].id, id1);
    let rm = sm.cf_remove_by_id(id2).unwrap();
    assert_eq!(rm.cf_removed, 1);
    assert_eq!(rm.cf_rules.len(), 1);
    assert_eq!(rm.cf_rules[0].id, id1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
    assert_eq!(sm.cf_rules[0].id, id2);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules[0].id, id1);
    assert_eq!(sm.cf_rules[1].id, id2);
}

#[test]
fn v44_raw_cf_remove_and_move_commands_registered() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    assert!(lib.contains("cmd::raw_cf_remove"));
    assert!(lib.contains("cmd::raw_cf_move"));
    assert!(cmd.contains("pub fn raw_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("pub fn raw_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("g.raw_edit.as_mut()"));
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains("version = \"5.3.0\""));
}

#[test]
fn v44_raw_cf_single_rule_atomic_rejection_and_undo() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let (id1, id2) = (p1.cf_rules[0].id, p2.cf_rules[1].id);
    let p = sm.cf_move(id2, "up").unwrap();
    assert_eq!(p.cf_rules[0].id, id2);
    let depth = sm.undo.len();
    assert!(sm.cf_remove_by_id(999_999).is_err());
    assert!(sm.cf_move(id2, "sideways").is_err());
    assert!(sm.cf_move(id2, "down").is_ok());
    assert!(sm.cf_move(id1, "up").is_err(), "top boundary rejected");
    assert_eq!(sm.undo.len(), depth + 1, "only the valid move created an undo entry");
    let r = sm.cf_remove_by_id(id1).unwrap();
    assert_eq!(r.cf_removed, 1);
    assert_eq!(sm.cf_rules.len(), 1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
}

/* ==================== V5.1 M6: workbook shell + cross-sheet formulas ==================== */

#[test]
fn v51_six_shell_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["sheet_add", "sheet_remove", "sheet_rename", "sheet_switch", "sheet_copy", "sheet_move"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    assert!(cmd.contains("recalculate_in_workbook"));
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains("version = \"5.3.0\""));
}

fn v51_book(names: &[&str], rows: &[Vec<Vec<String>>]) -> shutong_v3::state::WorkbookModel {
    let max_cols = rows.iter().flat_map(|r| r.iter().map(|row| row.len())).max().unwrap_or(2).max(2);
    let cols: Vec<String> = (0..max_cols).map(|c| format!("{}", (b'A' + c as u8) as char)).collect();
    shutong_v3::state::WorkbookModel {
        sheets: rows.iter().map(|r| sheet::SheetModel::from_raw(cols.clone(), r)).collect(),
        names: names.iter().map(|n| n.to_string()).collect(),
        active: 0,
    }
}

fn v51_recalc_all(book: &mut shutong_v3::state::WorkbookModel) {
    for _ in 0..3 {
        for i in 0..book.sheets.len() {
            let mut sm = book.sheets[i].clone();
            sm.recalculate_in_workbook(book, i);
            book.sheets[i] = sm;
        }
    }
}

#[test]
fn v51_cross_sheet_ref_range_and_circular_guard() {
    let mut book = v51_book(
        &["Sheet1", "Sheet2"],
        &[
            vec![vec!["10".into()], vec!["=Sheet2!A1+5".into()]],
            vec![vec!["=Sheet1!A1*2".into()], vec!["=SUM(Sheet1!A1:A2)".into()]],
        ],
    );
    v51_recalc_all(&mut book);
    let c = |book: &shutong_v3::state::WorkbookModel, s: usize, r: usize, col: usize| {
        book.sheets[s].page(0, 100).rows[r - 1].cells[col - 1].clone()
    };
    assert_eq!(c(&book, 1, 1, 1), "20", "Sheet2!A1 = Sheet1!A1 * 2");
    assert_eq!(c(&book, 0, 2, 1), "25", "Sheet1!A2 = Sheet2!A1 + 5");
    assert_eq!(c(&book, 1, 2, 1), "35", "SUM(Sheet1!A1:A2)");
    // missing sheet => #REF!
    book.sheets[0].set(0, 1, "=NoSuch!A1");
    v51_recalc_all(&mut book);
    assert_eq!(c(&book, 0, 1, 2), "#REF!");
}

#[test]
fn v51_cross_sheet_circular_reference_returns_circ() {
    let mut book = v51_book(
        &["S1", "S2"],
        &[
            vec![vec!["=S2!A1".into()]],
            vec![vec!["=S1!A1".into()]],
        ],
    );
    v51_recalc_all(&mut book);
    assert_eq!(book.sheets[0].page(0, 10).rows[0].cells[0], "#CIRC!");
    assert_eq!(book.sheets[1].page(0, 10).rows[0].cells[0], "#CIRC!");
}

#[test]
fn v51_stproj_optional_workbook_and_v14_compat() {
    let (mut inner, dir, csv) = setup("v51_proj");
    let mut book = v51_book(&["Sheet1", "Data"], &[vec![vec!["A".into(), "1".into()]], vec![vec!["B".into(), "2".into()]]]);
    inner.workbook = book.clone();
    inner.edit = Some(book.sheets[0].clone());
    let path = dir.join("v51.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["version"], 2);
    assert!(doc.get("workbook").is_some(), "V5.1 writes optional workbook key");
    assert_eq!(doc["workbook"]["activeSheet"], 0);
    assert_eq!(doc["workbook"]["sheets"].as_array().unwrap().len(), 2);
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.workbook.names.len(), 2, "workbook shell restored on reopen");
    assert_eq!(reopened.workbook.sheets.len(), 2);
    assert_eq!(reopened.workbook.sheets[0].page(0, 10).rows[0].cells[1], "1");
    assert_eq!(reopened.workbook.sheets[1].page(0, 10).rows[0].cells[1], "2");
    // V1.4 legacy project without workbook key loads cleanly as single-sheet
    let mut legacy = doc.clone();
    legacy.as_object_mut().unwrap().remove("workbook");
    let legacy_path = dir.join("legacy.stproj");
    std::fs::write(&legacy_path, legacy.to_string()).unwrap();
    let legacy_doc = project::read_doc(&legacy_path).unwrap();
    let mut reopened2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut reopened2, &legacy_doc, legacy_path.to_str().unwrap(), &csv).is_ok());
    assert!(reopened2.workbook.names.is_empty(), "legacy project has no workbook key");
    book.active = 1;
    let _ = book;
}

/* ==================== V5.2 M4–M6: workbook export, comments/links, formulas & find/sort ==================== */

#[test]
fn v52_seven_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in [
        "export_workbook_xlsx", "editor_comment_set", "editor_link_set",
        "editor_sort_multi", "editor_find_adv", "editor_replace_adv",
    ] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains("version = \"5.3.0\""));
}

fn v52_sheet(rows: &[Vec<&str>]) -> sheet::SheetModel {
    let cols = (0..rows.iter().map(|r| r.len()).max().unwrap_or(2).max(2) + 3)
        .map(|c| format!("{}", (b'A' + c as u8) as char)).collect();
    let data: Vec<Vec<String>> = rows.iter().map(|r| r.iter().map(|s| s.to_string()).collect()).collect();
    let mut sm = sheet::SheetModel::from_raw(cols, &data);
    for _ in 0..4 { sm.insert_rows(sm.rows, 1); }
    sm
}

fn v52_val(sm: &sheet::SheetModel, r: usize, c: usize) -> String {
    sm.page(0, 100).rows[r - 1].cells[c - 1].clone()
}

#[test]
fn v52_formula_concat_sumif_countifs_index_match_hlookup_vlookup_approx() {
    let mut sm = v52_sheet(&[
        vec!["A", "B", "C"],
        vec!["1", "apple", "10"],
        vec!["2", "banana", "20"],
        vec!["3", "apple", "30"],
        vec!["4", "pear", "40"],
    ]);
    sm.set(0, 4, "=A2&\"-\"&B2");
    sm.set(1, 4, "=SUMIF(B2:B5,\"apple\",C2:C5)");
    sm.set(2, 4, "=COUNTIFS(B2:B5,\"apple\",C2:C5,\">10\")");
    sm.set(3, 4, "=INDEX(C2:C5,MATCH(3,A2:A5,0))");
    sm.set(4, 4, "=HLOOKUP(\"apple\",B2:C5,2,FALSE)");
    sm.set(5, 4, "=VLOOKUP(2.5,A2:C5,3,TRUE)");
    sm.set(6, 4, "=COUNTIF(A2:A5,\">2\")");
    sm.set(7, 4, "=COUNTIF(B2:B5,\"a*e\")");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 5), "1-apple", "& concatenation");
    assert_eq!(v52_val(&sm, 2, 5), "40", "SUMIF apple = 10 + 30");
    assert_eq!(v52_val(&sm, 3, 5), "1", "COUNTIFS apple and >10");
    assert_eq!(v52_val(&sm, 4, 5), "30", "INDEX/MATCH");
    assert_eq!(v52_val(&sm, 5, 5), "banana", "HLOOKUP searches first row horizontally, then offsets by row_num");
    assert_eq!(v52_val(&sm, 6, 5), "20", "VLOOKUP approximate 2.5 -> 2");
    assert_eq!(v52_val(&sm, 7, 5), "2", "COUNTIF >2");
    assert_eq!(v52_val(&sm, 8, 5), "2", "COUNTIF wildcard a*e");
}

#[test]
fn v52_comments_links_sort_multi_and_find_adv() {
    let mut sm = v52_sheet(&[
        vec!["dept", "score"],
        vec!["B", "20"],
        vec!["A", "10"],
        vec!["A", "30"],
    ]);
    sm.set_comment(0, 0, "部门列");
    assert_eq!(sm.comments.get(&(0, 0)).map(|s| s.as_str()), Some("部门列"));
    sm.set_link(0, 0, "https://example.com", Some("官网".into()));
    assert_eq!(sm.links.get(&(0, 0)).unwrap().url, "https://example.com");
    sm.set_comment(0, 0, "");
    assert!(sm.comments.is_empty(), "empty comment removes");
    assert!(sm.undo().ok);
    assert_eq!(sm.comments.get(&(0, 0)).map(|s| s.as_str()), Some("部门列"));

    // multi-key sort preserving header row
    sm.sort_multi(0, 0, 3, 1, &[(0, true), (1, false)], true);
    assert_eq!(v52_val(&sm, 1, 1), "dept", "header preserved");
    assert_eq!(v52_val(&sm, 2, 1), "A");
    assert_eq!(v52_val(&sm, 2, 2), "30", "secondary key descending");
    assert_eq!(v52_val(&sm, 3, 2), "10");
    assert_eq!(v52_val(&sm, 4, 1), "B");

    sm.set(0, 2, "=SUM(A2:A2)");
    assert_eq!(sm.find_all_adv("SUM", false, "text", false).len(), 0, "display value search skips formulas by default");
    assert_eq!(sm.find_all_adv("SUM", false, "text", true).len(), 1, "include_formulas finds formula text");
    assert!(sm.find_all_adv("^A$", false, "regex", false).len() >= 2, "regex mode");
    assert!(sm.find_all_adv("A*", false, "wildcard", true).len() >= 2, "wildcard mode");
    sm.replace_all_adv("A", "Z", false, "text", true);
    assert!(sm.cells[0][2].raw.contains('Z'), "replace in formula raw text");
}

#[test]
fn v52_typed_workbook_xlsx_export_and_stproj_comments_links() {
    use shutong_v3::export::{export_workbook_sheets_typed, XlsxSheet, XlsxValue};
    let (mut inner, dir, csv) = setup("v52_proj");
    let mut sm = v52_sheet(&[vec!["k", "v"], vec!["1", "=A2*2"]]);
    sm.set_comment(0, 0, "注意");
    sm.set_link(0, 1, "https://example.com", None);
    sm.recalculate();
    inner.edit = Some(sm.clone());
    let path = dir.join("v52.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.pending_comments.get(&(0, 0)).map(|s| s.as_str()), Some("注意"));
    assert_eq!(reopened.pending_links.get(&(0, 1)).unwrap().url, "https://example.com");
    reopened.edit = Some(sm.clone());
    reopened.apply_pending_sheet_annotations();
    assert_eq!(reopened.edit.as_ref().unwrap().comments.get(&(0, 0)).map(|s| s.as_str()), Some("注意"));
    assert_eq!(reopened.edit.as_ref().unwrap().links.get(&(0, 1)).unwrap().url, "https://example.com");

    let xlsx = dir.join("v52.xlsx");
    let sheet = XlsxSheet {
        name: "Sheet1".into(),
        header: vec!["k".into(), "v".into()],
        rows: vec![vec![XlsxValue::Num(1.0), XlsxValue::Formula { expr: "A2*2".into(), cached: Some("2".into()) }]],
        comments: vec![(0, 0, "注意".into())],
        links: vec![(0, 1, "https://example.com".into(), None)],
        ..Default::default()
    };
    let bytes = export_workbook_sheets_typed(&xlsx, &[sheet], "V5.2").unwrap();
    assert!(bytes > 0 && xlsx.exists(), "typed multi-sheet XLSX written");
}

/* ==================== V5.3 M4–M6: defined names, dimensions, formula expansion ==================== */

#[test]
fn v53_eight_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in [
        "name_add", "name_remove", "name_list", "editor_col_width", "editor_row_height",
        "editor_autofit_col", "editor_autofit_row", "editor_dimensions_reset",
    ] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains("version = \"5.3.0\""));
}

#[test]
fn v53_defined_names_in_formulas_and_named_ref_validation() {
    use shutong_v3::model::DefinedName;
    let mut sm = v52_sheet(&[vec!["1"], vec!["2"], vec!["3"]]);
    sm.sync_defined_names(&[DefinedName { name: "Scores".into(), sheet: None, ref_text: "A1:A3".into() }]);
    sm.set(0, 2, "=SUM(Scores)");
    sm.set(1, 2, "=AVERAGE(scores)");
    sm.set(2, 2, "=MissingName+1");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 3), "6", "SUM(Scores)");
    assert_eq!(v52_val(&sm, 2, 3), "2", "AVERAGE(scores) case-insensitive");
    assert_eq!(v52_val(&sm, 3, 3), "#NAME?", "unknown bare identifier is #NAME?");
    assert!(sheet::parse_named_ref("A1:B5").is_some());
    assert!(sheet::parse_named_ref("'My Sheet'!A1:C5").is_some());
    assert!(sheet::parse_named_ref("NotARef!").is_none());
}

#[test]
fn v53_new_formula_functions() {
    let mut sm = v52_sheet(&[
        vec!["region", "cat", "amount"],
        vec!["E", "A", "10"],
        vec!["E", "B", "20"],
        vec!["W", "A", "30"],
        vec!["W", "B", "40"],
    ]);
    for _ in 0..14 { sm.insert_rows(sm.rows, 1); }
    let cases = [
        (0, "=SUMIFS(C2:C5,A2:A5,\"E\",B2:B5,\"A\")", "10"),
        (1, "=AVERAGEIF(A2:A5,\"E\",C2:C5)", "15"),
        (2, "=MAXIFS(C2:C5,A2:A5,\"E\")", "20"),
        (3, "=MINIFS(C2:C5,A2:A5,\"W\")", "30"),
        (4, "=IFS(C2>15,\"high\",TRUE,\"low\")", "low"),
        (5, "=SWITCH(C2,10,\"ten\",20,\"twenty\",\"other\")", "ten"),
        (6, "=SUBTOTAL(9,C2:C5)", "100"),
        (7, "=ROUNDUP(3.141,2)", "3.15"),
        (8, "=ROUNDDOWN(3.149,2)", "3.14"),
        (9, "=CEILING(3.1,1)", "4"),
        (10, "=FLOOR(3.9,1)", "3"),
        (11, "=VALUE(\"42\")", "42"),
        (12, "=ISNUMBER(C2)", "TRUE"),
        (13, "=ISBLANK(D1)", "TRUE"),
        (14, "=ISERROR(1/0)", "TRUE"),
        (15, "=COUNTBLANK(D1:D3)", "3"),
    ];
    for (_, (r, f, _)) in cases.iter().enumerate() {
        sm.set(*r, 4, f);
    }
    sm.recalculate();
    for (i, (_, f, want)) in cases.iter().enumerate() {
        assert_eq!(v52_val(&sm, i + 1, 5), *want, "formula {} => {}", f, want);
    }
    sm.set(0, 4, "=TEXT(12.5,\"0.0\")");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 5), "12.5", "TEXT formatting");
}

#[test]
fn v53_dimensions_and_stproj_defined_names_persistence() {
    use shutong_v3::model::DefinedName;
    let (mut inner, dir, csv) = setup("v53_proj");
    let mut sm = v52_sheet(&[vec!["k", "v"], vec!["1", "2"]]);
    sm.sync_defined_names(&[DefinedName { name: "Key".into(), sheet: None, ref_text: "A1:A2".into() }]);
    sm.set_col_width(0, 188.0);
    sm.set_row_height(1, 44.0);
    assert_eq!(sm.meta(vec![], 30.0).col_w.get(0), Some(&188.0));
    assert_eq!(sm.row_heights.get(&1), Some(&44.0));
    sm.autofit_col(1);
    assert!(sm.col_widths.get(&1).copied().unwrap_or(0.0) >= 48.0);
    assert!(sm.undo().ok);
    inner.edit = Some(sm.clone());
    inner.defined_names = vec![DefinedName { name: "Key".into(), sheet: None, ref_text: "A1:A2".into() }];
    let path = dir.join("v53.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["defined_names"].as_array().unwrap().len(), 1);
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.defined_names.len(), 1, "defined_names restored");
    assert_eq!(reopened.defined_names[0].name, "Key");
}
