"""Dev-only: verify that a `.stproj` written by V3 (Rust) is fully readable by V1.4 (`project.load`).

Usage:
    cargo test --test project_compat_tests      # writes target/v3_for_v14_check.stproj
    python tools/check_v14_compat.py [path]

Exits 0 when every field is restored by V1.4, non-zero otherwise. Not used at runtime.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
V14_ROOT = os.environ.get("SHUTONG_V14_ROOT", os.path.abspath(os.path.join(ROOT, "..", "..", "2026-12-19-21-18-27", "montecarlo_tool")))
sys.path.insert(0, V14_ROOT)

from app.core import project as v14  # noqa: E402

EXPECT = {
    "mode": "formula",
    "formula_expr": "(price - cost) * qty - fee",
    "n_trials": 4321,
    "seed": 123,
    "metrics": ["count", "mean", "std", "var_risk", "cvar_risk", "custom:极差P90"],
    "percentiles": [5.0, 50.0, 95.0],
    "risk_threshold_enabled": True,
    "risk_threshold": 1500.0,
    "risk_direction": "lt",
    "risk_confidence_pct": 98.5,
    "conv_target_rel_pct": 0.75,
    "show_histogram": False,
    "dataset": "vt",
    "algorithm_name": "加权求和",
}


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "v3_for_v14_check.stproj")
    if not os.path.exists(path):
        print("MISSING", path, "— run `cargo test --test project_compat_tests` first")
        return 2
    doc = v14.load(path)  # validates format/version and parses
    fails = []

    def check(name, got, want):
        if got != want:
            fails.append(f"{name}: got {got!r}, want {want!r}")

    for k, want in EXPECT.items():
        check(k, getattr(doc, k), want)

    # formula vars (V1.4 internal tuples)
    check("formula_vars.price", doc.formula_vars.get("price"), {"column": "售价"})
    check("formula_vars.cost", doc.formula_vars.get("cost"), {"column": "成本"})
    check("formula_vars.qty", doc.formula_vars.get("qty"), {"dist": "norm", "params": (30.0, 5.0)})
    check("formula_vars.fee", doc.formula_vars.get("fee"), {"dist": "pert", "params": (10.0, 20.0, 40.0)})

    # algorithm params (V3 default algorithm is 加权求和 with w1..w3)
    check("algorithm_params.w1", doc.algorithm_params.get("w1"), 1.0)
    check("algorithm_params.w3", doc.algorithm_params.get("w3"), 1.0)

    # custom metrics
    check("custom_metrics", doc.custom_metrics, [{"name": "极差P90", "expr": "quantile(90) - quantile(10)", "description": "P90-P10"}])

    # columns
    col_cost = doc.columns.get("成本") or {}
    check("columns.成本.dist", col_cost.get("dist"), {"dist": "norm", "params": (60.0, 8.0)})
    col_price = doc.columns.get("售价") or {}
    check("columns.售价.dist", col_price.get("dist"), None)
    check("columns.售价.enabled", col_price.get("enabled"), True)
    check("columns.售价.is_output", col_price.get("is_output"), True)
    col_ok = doc.columns.get("达标") or {}
    check("columns.达标.type_override", col_ok.get("type_override"), "bool")

    # result_sheet passthrough
    check("result_sheet", doc.result_sheet, {"version": 1, "cols": ["变量", "指标", "数值", "调整后", "备注"], "edits": [{"r": 2, "c": 4, "raw": "=C2*2"}]})

    # warnings must be clean (no unknown_dist:*:auto, no unknown_metric, no custom_metric_invalid)
    bad_warn = [w for w in doc.warnings if w.startswith("unknown_dist") or w.startswith("unknown_metric") or w.startswith("custom_metric_invalid")]
    check("warnings", bad_warn, [])

    if fails:
        print("V14_COMPAT FAIL")
        for f in fails:
            print("  -", f)
        print("  all warnings:", doc.warnings)
        return 1
    print("V14_COMPAT OK  (mode=%s vars=%d metrics=%d custom=%d warnings=%s)" % (
        doc.mode, len(doc.formula_vars), len(doc.metrics), len(doc.custom_metrics), doc.warnings))
    return 0


if __name__ == "__main__":
    sys.exit(main())
