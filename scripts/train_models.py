"""Evaluate known-role forecasts against outcomes available at each training cutoff."""

import argparse
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
PANEL = BASE / "data/features/master_role_month_features.csv"
TEMPORAL = ["lag1", "lag2", "lag3", "lag6"]
MOMENTUM = ["roll3m", "roll6m", "std3m", "max6m", "min6m", "mom1", "mom3", "mom6", "slope6m", "accel"]


def train_model(rows, features, target):
    model = lgb.LGBMRegressor(
        n_estimators=120, learning_rate=0.04, num_leaves=18, min_child_samples=4,
        random_state=42, verbosity=-1, n_jobs=1,
    )
    return model.fit(rows[features], rows[target])


def measured_rows(panel, horizon):
    """Exclude missing outcomes and zero-padded labels beyond the observed months."""
    panel = panel.copy()
    panel["feature_month"] = pd.PeriodIndex(panel["month"], freq="M")
    panel["outcome_month"] = panel["feature_month"] + horizon
    cutoff = panel["feature_month"].max()
    return panel[panel["outcome_month"].le(cutoff) & panel[f"target_t{horizon}"].notna()]


def ranking_metrics(actual, predicted, k=10):
    k = min(k, len(actual))
    if not k or not (actual > 0).any():
        return np.nan, np.nan
    order = np.argsort(-predicted, kind="stable")[:k]
    ideal = np.argsort(-actual, kind="stable")[:k]
    weights = np.log2(np.arange(2, k + 2))
    relevant = set(ideal[actual[ideal] > 0])
    precision = sum(i in relevant for i in order) / k
    ndcg = np.sum(actual[order] / weights) / np.sum(actual[ideal] / weights)
    return float(precision), float(ndcg)


def evaluate(panel, horizon):
    target = f"target_t{horizon}"
    observed = measured_rows(panel, horizon)
    variants = {"Persistence (lag1)": None, "LightGBM lags": TEMPORAL,
                "LightGBM lags + momentum": TEMPORAL + MOMENTUM}
    rows = []
    for month, test in observed.groupby("feature_month", sort=True):
        train = observed[observed["outcome_month"].lt(month)]
        if train["feature_month"].nunique() < 2:
            continue
        test = test.sort_values("role")
        actual = test[target].to_numpy()
        for model, features in variants.items():
            predicted = test["lag1"].to_numpy() if features is None else train_model(train, features, target).predict(test[features])
            predicted = np.maximum(predicted, 0)
            diff = actual - predicted
            precision, ndcg = ranking_metrics(actual, predicted)
            rows.append({
                "model": model, "feature_month": str(month), "train_rows": len(train), "test_rows": len(test),
                "latest_training_outcome": str(train["outcome_month"].max()),
                "mae_bps": np.abs(diff).mean(), "rmse_bps": np.sqrt(np.mean(diff ** 2)),
                "precision_at_10": precision, "ndcg_at_10": ndcg,
            })
    return pd.DataFrame(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", type=Path, default=PANEL)
    parser.add_argument("--horizon", choices=(6, 12), default=6, type=int)
    parser.add_argument("--output", type=Path, default=BASE / "outputs" / "audited_forecasting")
    args = parser.parse_args()
    panel = pd.read_csv(args.panel)
    folds = evaluate(panel, args.horizon)
    if folds.empty:
        parser.error("Insufficient observed labels for a chronological evaluation at this horizon.")
    args.output.mkdir(parents=True, exist_ok=True)
    folds.to_csv(args.output / f"folds_{args.horizon}m.csv", index=False)
    summary = folds.groupby("model", as_index=False).agg(
        folds=("feature_month", "nunique"), mae_bps=("mae_bps", "mean"),
        precision_at_10=("precision_at_10", "mean"), ndcg_at_10=("ndcg_at_10", "mean"),
        mean_fold_rmse_bps=("rmse_bps", "mean"),
    )
    summary.to_csv(args.output / f"comparison_{args.horizon}m.csv", index=False)
    model = train_model(measured_rows(panel, args.horizon), TEMPORAL + MOMENTUM, f"target_t{args.horizon}")
    joblib.dump(model, args.output / f"temporal_{args.horizon}m.joblib")
    print(summary.to_string(index=False))


if __name__ == "__main__":
    main()
