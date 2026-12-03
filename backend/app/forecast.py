from __future__ import annotations

from copy import deepcopy
from datetime import date, timedelta
from math import ceil
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error

MIN_HISTORY_DAYS = 90
FEATURE_START = 28

_FORECAST_CACHE: dict[tuple[int, str, int], dict[str, Any]] = {}


def clear_forecast_cache() -> None:
    _FORECAST_CACHE.clear()


def _features(history: list[float], index: int, start_date: date) -> list[float]:
    current_date = start_date + timedelta(days=index)
    recent_7 = history[max(0, index - 7):index]
    recent_28 = history[max(0, index - 28):index]
    day = current_date.weekday()
    return [
        float(day), float(day >= 5),
        float(np.sin(2 * np.pi * day / 7)), float(np.cos(2 * np.pi * day / 7)),
        float(index), float(history[index - 1]), float(history[index - 7]),
        float(history[index - 14]), float(np.mean(recent_7)), float(np.mean(recent_28)),
    ]


def _series_for_item(frame: pd.DataFrame, menu_item: str) -> tuple[list[date], list[float], int]:
    selected = frame[frame["menu_item"] == menu_item].copy()
    if selected.empty:
        return [], [], 0
    selected["date"] = pd.to_datetime(selected["date"]).dt.date
    first, last = selected["date"].min(), selected["date"].max()
    calendar = [first + timedelta(days=offset) for offset in range((last - first).days + 1)]
    sold_by_day = selected.groupby("date")["units_sold"].sum()
    values = [float(sold_by_day.get(day, 0.0)) for day in calendar]
    return calendar, values, int(selected["date"].nunique())


def _model() -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        max_iter=120, max_leaf_nodes=15, min_samples_leaf=15,
        l2_regularization=1.0, learning_rate=0.08, random_state=17,
    )


def _build_training_data(history: list[float], start_date: date, end_index: int) -> tuple[np.ndarray, np.ndarray]:
    features = [_features(history, index, start_date) for index in range(FEATURE_START, end_index)]
    targets = history[FEATURE_START:end_index]
    return np.asarray(features, dtype=float), np.asarray(targets, dtype=float)


def _wape(actual: list[float], predicted: list[float]) -> float | None:
    denominator = float(np.sum(np.abs(actual)))
    if denominator == 0:
        return None
    return float(np.sum(np.abs(np.asarray(actual) - np.asarray(predicted))) / denominator * 100)


def _evaluate(history: list[float], start_date: date) -> dict[str, Any]:
    count = len(history)
    holdout_size = min(28, max(7, int(count * 0.2)))
    split = count - holdout_size
    x_train, y_train = _build_training_data(history, start_date, split)
    model = _model().fit(x_train, y_train)

    recursive = history[:split]
    model_predictions: list[float] = []
    baseline_predictions: list[float] = []
    for index in range(split, count):
        model_value = max(0.0, float(model.predict(np.asarray([_features(recursive, index, start_date)]))[0]))
        baseline_value = max(0.0, float(recursive[index - 7]))
        model_predictions.append(model_value)
        baseline_predictions.append(baseline_value)
        recursive.append(model_value)

    actual = history[split:]
    residuals = np.asarray(actual, dtype=float) - np.asarray(model_predictions, dtype=float)
    errors = np.abs(np.asarray(actual) - np.asarray(model_predictions))
    baseline_errors = np.abs(np.asarray(actual) - np.asarray(baseline_predictions))
    return {
        "mae": float(mean_absolute_error(actual, model_predictions)),
        "wape": _wape(actual, model_predictions),
        "baseline_mae": float(mean_absolute_error(actual, baseline_predictions)),
        "baseline_wape": _wape(actual, baseline_predictions),
        "holdout_days": holdout_size,
        "residual_low": float(np.quantile(residuals, 0.10)),
        "residual_high": float(np.quantile(residuals, 0.90)),
        "actual_sum": float(np.sum(actual)),
        "absolute_error_sum": float(np.sum(errors)),
        "baseline_absolute_error_sum": float(np.sum(baseline_errors)),
    }


def forecast_menu(
    frame: pd.DataFrame,
    menu_item: str,
    horizon_days: int = 7,
    revision: int | None = None,
) -> dict[str, Any]:
    cache_key = (revision, menu_item, horizon_days) if revision is not None else None
    if cache_key is not None and cache_key in _FORECAST_CACHE:
        return deepcopy(_FORECAST_CACHE[cache_key])

    calendar, values, observed_days = _series_for_item(frame, menu_item)
    if not values:
        result: dict[str, Any] = {
            "menu_item": menu_item,
            "history": [],
            "forecast": [],
            "metrics": None,
            "model": "HistGradientBoostingRegressor",
            "limitations": ["ไม่พบเมนูนี้ในข้อมูล"],
        }
        if cache_key is not None:
            _FORECAST_CACHE[cache_key] = deepcopy(result)
        return result
    if observed_days < MIN_HISTORY_DAYS:
        result = {
            "menu_item": menu_item,
            "history": [],
            "forecast": [],
            "metrics": None,
            "model": "HistGradientBoostingRegressor",
            "limitations": [f"ต้องมีข้อมูลรายวันอย่างน้อย {MIN_HISTORY_DAYS} วันต่อเมนู"],
        }
        if cache_key is not None:
            _FORECAST_CACHE[cache_key] = deepcopy(result)
        return result

    first_day = calendar[0]
    evaluation = _evaluate(values, first_day)
    x_all, y_all = _build_training_data(values, first_day, len(values))
    model = _model().fit(x_all, y_all)
    recursive = list(values)
    predictions: list[dict[str, Any]] = []
    for step in range(horizon_days):
        index = len(recursive)
        prediction = max(0.0, float(model.predict(np.asarray([_features(recursive, index, first_day)]))[0]))
        low = max(0.0, prediction + evaluation["residual_low"])
        high = max(low, prediction + evaluation["residual_high"])
        prediction_date = calendar[-1] + timedelta(days=step + 1)
        predictions.append({
            "date": prediction_date.isoformat(),
            "predicted_units": round(prediction, 1),
            "lower_units": round(low, 1),
            "upper_units": round(high, 1),
            "prep_units": max(0, int(ceil(prediction))),
        })
        recursive.append(prediction)

    start_index = max(0, len(calendar) - 28)
    history = [{"date": calendar[index].isoformat(), "units_sold": values[index]}
               for index in range(start_index, len(calendar))]
    metric_keys = ("mae", "wape", "baseline_mae", "baseline_wape", "holdout_days",
                   "actual_sum", "absolute_error_sum", "baseline_absolute_error_sum")
    result = {
        "menu_item": menu_item,
        "history": history,
        "forecast": predictions,
        "metrics": {key: evaluation[key] for key in metric_keys},
        "model": "HistGradientBoostingRegressor",
        "limitations": ["ช่วงคาดการณ์และค่าความไม่แน่นอนขึ้นกับข้อมูลที่มี"],
    }
    if cache_key is not None:
        _FORECAST_CACHE[cache_key] = deepcopy(result)
    return result


def forecast_all_menus(
    frame: pd.DataFrame,
    horizon_days: int = 7,
    revision: int | None = None,
) -> dict[str, dict[str, Any]]:
    menu_items = sorted(frame["menu_item"].unique().tolist())
    return {
        item: forecast_menu(frame, item, horizon_days, revision=revision)
        for item in menu_items
    }


def build_overview(
    frame: pd.DataFrame,
    active_dataset: str,
    is_sample: bool = False,
    revision: int | None = None,
    procurement_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    dates = pd.to_datetime(frame["date"])
    menu_items = sorted(frame["menu_item"].unique().tolist())
    available_fields = set(frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"]))
    forecasts = forecast_all_menus(frame, 7, revision=revision)
    forecast_summary: list[dict[str, Any]] = []
    aggregate_actual = aggregate_error = aggregate_baseline_error = 0.0
    holdout_days = 0
    available_metrics = []

    for item in menu_items:
        result = forecasts[item]
        points = result["forecast"]
        forecast_summary.append({
            "menu_item": item,
            "next_day_prep_units": points[0]["prep_units"] if points else None,
            "next_7_days_units": round(sum(point["predicted_units"] for point in points), 1) if points else None,
            "limitations": result["limitations"],
        })
        if result["metrics"]:
            metrics = result["metrics"]
            available_metrics.append(metrics)
            aggregate_actual += metrics["actual_sum"]
            aggregate_error += metrics["absolute_error_sum"]
            aggregate_baseline_error += metrics["baseline_absolute_error_sum"]
            holdout_days = max(holdout_days, int(metrics["holdout_days"]))

    total_waste = None
    if "units_wasted" in available_fields and frame["units_wasted"].notna().any():
        total_waste = float(frame["units_wasted"].sum())
    mae = (sum(metric["mae"] for metric in available_metrics) / len(available_metrics)) if available_metrics else None

    overview: dict[str, Any] = {
        "active_dataset": active_dataset,
        "is_sample": is_sample,
        "date_range": {"start": dates.min().date().isoformat(), "end": dates.max().date().isoformat()},
        "total_sales": float(frame["units_sold"].sum()),
        "total_waste": total_waste,
        "row_count": int(len(frame)),
        "menu_item_count": len(menu_items),
        "available_fields": sorted(available_fields),
        "forecast_summary": forecast_summary,
        "model_metrics": {
            "model": "HistGradientBoostingRegressor",
            "mae": mae,
            "wape": aggregate_error / aggregate_actual * 100 if aggregate_actual > 0 else None,
            "baseline_wape": aggregate_baseline_error / aggregate_actual * 100 if aggregate_actual > 0 else None,
            "holdout_days": holdout_days,
        },
    }
    if procurement_summary is not None:
        overview["procurement_summary"] = procurement_summary
    return overview
