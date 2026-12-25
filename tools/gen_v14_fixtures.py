"""Dev-only: generate V1.4 `.stproj` fixtures for the V3 compatibility tests.

Uses the **old V1.4 project module** (`montecarlo_tool/app/core/project.py`) so the fixtures are
authentic V1.4 output. Not used at runtime; run once after changing fixtures:

    python tools/gen_v14_fixtures.py
"""
import copy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
V14_ROOT = os.environ.get("SHUTONG_V14_ROOT", os.path.abspath(os.path.join(ROOT, "..", "..", "2026-12-19-21-18-27", "montecarlo_tool")))
sys.path.insert(0, V14_ROOT)

from app.core import project as v14  # noqa: E402

OUT_DIR = os.path.join(ROOT, "tests", "fixtures")
DATA_PLACEHOLDER = "__DATA__"

DEFAULT_METRICS = ["count", "mean", "median", "std", "var", "min", "max", "percentiles", "var_risk", "cvar_risk"]


def write(name, payload):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, name)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print("wrote", path)


def formula_doc():
    return v14.ProjectDoc(
        data_path=DATA_PLACEHOLDER,
        data_file_name="compat.csv",
        data_size=12345,
        data_mtime=1734600000.0,
        dataset="compat",
        columns={
            "售价": {"type_override": None, "enabled": True, "is_output": False, "dist": None},
            "成本": {"type_override": None, "enabled": True, "is_output": False, "dist": {"dist": "norm", "params": (60.0, 8.0)}},
            "销量": {"type_override": None, "enabled": True, "is_output": False, "dist": None},
            "交付周期天": {"type_override": None, "enabled": False, "is_output": False, "dist": None},
            "达标": {"type_override": "bool", "enabled": True, "is_output": False, "dist": None},
            "日期": {"type_override": None, "enabled": True, "is_output": False, "dist": None},
        },
        mode="formula",
        formula_expr="(price - cost) * qty - fee",
        formula_vars={
            "price": {"column": "售价"},
            "cost": {"column": "成本"},
            "qty": {"dist": "norm", "params": (30.0, 5.0)},
            "fee": {"dist": "pert", "params": (10.0, 20.0, 40.0)},
        },
        algorithm_name="",           # V1.4 formula projects leave algorithm empty (D9)
        algorithm_params={},
        custom_metrics=[],
        n_trials=3333,
        seed=77,
        metrics=["count", "mean", "std", "var_risk", "cvar_risk"],
        percentiles=[5.0, 50.0, 95.0],
        risk_threshold_enabled=True,
        risk_threshold=2000.0,
        risk_direction="lt",
        risk_confidence_pct=99.0,
        conv_target_rel_pct=0.5,
        show_histogram=False,
        result_sheet={"version": 1, "cols": ["变量", "指标", "数值", "调整后", "备注"], "edits": [{"r": 2, "c": 4, "raw": "=C2*2"}]},
    )


def algorithm_doc():
    return v14.ProjectDoc(
        data_path=DATA_PLACEHOLDER,
        data_file_name="compat.csv",
        data_size=12345,
        data_mtime=1734600000.0,
        dataset="compat",
        columns={
            "售价": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
            "成本": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
            "销量": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
        },
        mode="algorithm",
        formula_expr="",
        formula_vars={},
        algorithm_name="利润模型",
        algorithm_params={"price_col": "售价", "cost_col": "成本", "qty_col": "销量", "fixed_cost": 50.0},
        custom_metrics=[],
        n_trials=2000,
        seed=42,
        metrics=list(DEFAULT_METRICS),
        percentiles=[5.0, 25.0, 50.0, 75.0, 95.0],
        risk_threshold_enabled=False,
        risk_threshold=0.0,
        risk_direction="gt",
        risk_confidence_pct=95.0,
        conv_target_rel_pct=1.0,
        show_histogram=True,
        result_sheet=None,
    )


def custom_doc():
    return v14.ProjectDoc(
        data_path=DATA_PLACEHOLDER,
        data_file_name="compat.csv",
        data_size=12345,
        data_mtime=1734600000.0,
        dataset="compat",
        columns={
            "售价": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
            "成本": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
            "销量": {"type_override": None, "enabled": True, "is_output": True, "dist": None},
        },
        mode="algorithm",
        formula_expr="",
        formula_vars={},
        algorithm_name="利润模型",
        algorithm_params={"price_col": "售价", "cost_col": "成本", "qty_col": "销量", "fixed_cost": 0.0},
        custom_metrics=[
            {"name": "极差P90", "expr": "quantile(90) - quantile(10)", "description": "P90-P10"},
            {"name": "超阈值概率", "expr": "prob_gt(1500)", "description": "P(X>1500)"},
        ],
        n_trials=1500,
        seed=7,
        metrics=["count", "mean", "custom:极差P90", "custom:超阈值概率"],
        percentiles=[5.0, 25.0, 50.0, 75.0, 95.0],
        risk_threshold_enabled=True,
        risk_threshold=1500.0,
        risk_direction="gt",
        risk_confidence_pct=95.0,
        conv_target_rel_pct=1.0,
        show_histogram=True,
        result_sheet={"version": 1, "custom": [1, 2, 3]},
    )


def main():
    write("v14_formula.stproj", v14.to_dict(formula_doc()))
    write("v14_algorithm.stproj", v14.to_dict(algorithm_doc()))
    write("v14_custom.stproj", v14.to_dict(custom_doc()))
    d = copy.deepcopy(v14.to_dict(formula_doc()))
    d["version"] = 1
    d.pop("result_sheet", None)
    write("v14_v1.stproj", d)
    print("done")


if __name__ == "__main__":
    main()
