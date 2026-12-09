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
HORIZON_BUCKETS: tuple[tuple[str, int, int], ...] = (
    ("1-7", 0, 7),
    ("8-14", 7, 14),
    ("15-30", 14, 30),
)
MIN_BUCKET_SAMPLES = 6
MIN_ROLLING_TRAIN_DAYS = FEATURE_START + 45

_MODEL_CACHE: dict[tuple[int, str], dict[str, Any]] = {}
_FORECAST_CACHE: dict[tuple[int, str, int, tuple[str, ...], int], dict[str, Any]] = {}


def round_up_to_batch(units: float, batch_size: int = 1) -> int:
    if units <= 0:
        return 0
    step = max(1, int(batch_size))
    return int(ceil(units / step) * step)


def clear_forecast_cache() -> None:
    _MODEL_CACHE.clear()
    _FORECAST_CACHE.clear()


def _bucket_name_for_step(step: int) -> str:
    for name, start, end in HORIZON_BUCKETS:
        if start <= step < end:
            return name
    return HORIZON_BUCKETS[-1][0]


def _features(
    history: list[float],
    promotions: list[bool],
    index: int,
    start_date: date,
) -> list[float]:
    current_date = start_date + timedelta(days=index)
    recent_7 = history[max(0, index - 7):index]
    recent_28 = history[max(0, index - 28):index]
    day = current_date.weekday()
    day_of_month = current_date.day
    month_angle = 2 * np.pi * (current_date.month - 1) / 12
    is_month_start = 1.0 if day_of_month <= 5 else 0.0
    is_month_end = 1.0 if day_of_month >= 25 else 0.0
    is_payday = 1.0 if (day_of_month <= 5 or day_of_month >= 25) else 0.0
    is_promo = 1.0 if (index < len(promotions) and promotions[index]) else 0.0
    return [
        float(day),
        float(day >= 5),
        float(np.sin(2 * np.pi * day / 7)),
        float(np.cos(2 * np.pi * day / 7)),
        is_month_start,
        is_month_end,
        is_payday,
        float(np.sin(month_angle)),
        float(np.cos(month_angle)),
        is_promo,
        float(index),
        float(history[index - 1]),
        float(history[index - 7]),
        float(history[index - 14]),
        float(np.mean(recent_7)),
        float(np.mean(recent_28)),
    ]


def _series_for_item(
    frame: pd.DataFrame,
    menu_item: str,
) -> tuple[list[date], list[float], list[bool], int, bool]:
    selected = frame[frame["menu_item"] == menu_item].copy()
    if selected.empty:
        return [], [], [], 0, False
    selected["date"] = pd.to_datetime(selected["date"]).dt.date
    first, last = selected["date"].min(), selected["date"].max()
    calendar = [first + timedelta(days=offset) for offset in range((last - first).days + 1)]
    sold_by_day = selected.groupby("date")["units_sold"].sum()
    values = [float(sold_by_day.get(day, 0.0)) for day in calendar]

    if "promotion" in selected.columns:
        promo_col = selected["promotion"].fillna(False).astype(bool)
        promo_by_day = selected.assign(_promo=promo_col).groupby("date")["_promo"].max()
        promotions = [bool(promo_by_day.get(day, False)) for day in calendar]
    else:
        promotions = [False] * len(calendar)

    has_promotion_history = any(promotions)
    return calendar, values, promotions, int(selected["date"].nunique()), has_promotion_history


def _model() -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        max_iter=120,
        max_leaf_nodes=15,
        min_samples_leaf=8,
        l2_regularization=1.0,
        learning_rate=0.08,
        random_state=17,
    )


def _build_training_data(
    history: list[float],
    promotions: list[bool],
    start_date: date,
    end_index: int,
) -> tuple[np.ndarray, np.ndarray]:
    features = [
        _features(history, promotions, index, start_date)
        for index in range(FEATURE_START, end_index)
    ]
    targets = history[FEATURE_START:end_index]
    return np.asarray(features, dtype=float), np.asarray(targets, dtype=float)


def _wape(actual: list[float], predicted: list[float]) -> float | None:
    denominator = float(np.sum(np.abs(actual)))
    if denominator == 0:
        return None
    return float(np.sum(np.abs(np.asarray(actual) - np.asarray(predicted))) / denominator * 100)


def _recursive_backtest(
    history: list[float],
    promotions: list[bool],
    start_date: date,
    origin: int,
    horizon: int,
) -> tuple[list[float], list[float]]:
    x_train, y_train = _build_training_data(history, promotions, start_date, origin)
    model = _model().fit(x_train, y_train)

    recursive = list(history[:origin])
    model_predictions: list[float] = []
    baseline_predictions: list[float] = []
    for index in range(origin, origin + horizon):
        model_value = max(
            0.0,
            float(model.predict(np.asarray([_features(recursive, promotions, index, start_date)]))[0]),
        )
        baseline_value = max(0.0, float(recursive[index - 7]))
        model_predictions.append(model_value)
        baseline_predictions.append(baseline_value)
        recursive.append(model_value)
    return model_predictions, baseline_predictions


def _compute_horizon_quantiles(
    history: list[float],
    promotions: list[bool],
    start_date: date,
    primary_split: int,
    primary_residuals: np.ndarray,
) -> dict[str, tuple[float, float]]:
    count = len(history)
    bucket_residuals: dict[str, list[float]] = {name: [] for name, _, _ in HORIZON_BUCKETS}

    for step, residual in enumerate(primary_residuals.tolist()):
        bucket_residuals[_bucket_name_for_step(step)].append(float(residual))

    # Multi-origin rolling backtest (up to 3 additional historical origins spaced by 28 days)
    # strictly fits on history[:origin] so no future data leaks into earlier origins.
    earlier_origins: list[int] = []
    for offset_idx in range(1, 4):
        origin = primary_split - offset_idx * 28
        if origin >= MIN_ROLLING_TRAIN_DAYS and (count - origin) >= 7:
            earlier_origins.append(origin)

    for origin in earlier_origins:
        horizon = min(30, count - origin)
        preds, _ = _recursive_backtest(history, promotions, start_date, origin, horizon)
        actual = history[origin:origin + horizon]
        for step, (act, pred) in enumerate(zip(actual, preds)):
            bucket_residuals[_bucket_name_for_step(step)].append(float(act - pred))

    pooled = [val for name, _, _ in HORIZON_BUCKETS for val in bucket_residuals[name]]
    if not pooled:
        pooled = primary_residuals.tolist() or [0.0]

    pooled_low = min(0.0, float(np.quantile(pooled, 0.10)))
    pooled_high = max(0.0, float(np.quantile(pooled, 0.90)))

    # Enforce monotonic widening across horizon buckets (1-7 -> 8-14 -> 15-30)
    # and keep low <= 0 <= high so lower_units <= predicted_units <= upper_units
    # (preserving lean <= balanced <= safe in procurement planning).
    quantiles: dict[str, tuple[float, float]] = {}
    prev_low: float | None = None
    prev_high: float | None = None
    for name, _, _ in HORIZON_BUCKETS:
        samples = bucket_residuals[name]
        if len(samples) >= MIN_BUCKET_SAMPLES:
            raw_low = min(0.0, float(np.quantile(samples, 0.10)))
            raw_high = max(0.0, float(np.quantile(samples, 0.90)))
        else:
            raw_low, raw_high = pooled_low, pooled_high

        if prev_low is not None and prev_high is not None:
            low = min(prev_low, raw_low)
            high = max(prev_high, raw_high)
        else:
            low, high = raw_low, raw_high

        quantiles[name] = (low, high)
        prev_low, prev_high = low, high

    return quantiles


def _evaluate(
    history: list[float],
    promotions: list[bool],
    start_date: date,
) -> dict[str, Any]:
    count = len(history)
    holdout_size = min(28, max(7, int(count * 0.2)))
    split = count - holdout_size

    model_predictions, baseline_predictions = _recursive_backtest(
        history,
        promotions,
        start_date,
        split,
        holdout_size,
    )

    actual = history[split:]
    residuals = np.asarray(actual, dtype=float) - np.asarray(model_predictions, dtype=float)
    errors = np.abs(np.asarray(actual) - np.asarray(model_predictions))
    baseline_errors = np.abs(np.asarray(actual) - np.asarray(baseline_predictions))
    horizon_quantiles = _compute_horizon_quantiles(history, promotions, start_date, split, residuals)

    return {
        "mae": float(mean_absolute_error(actual, model_predictions)),
        "wape": _wape(actual, model_predictions),
        "baseline_mae": float(mean_absolute_error(actual, baseline_predictions)),
        "baseline_wape": _wape(actual, baseline_predictions),
        "holdout_days": holdout_size,
        "residual_low": horizon_quantiles["1-7"][0],
        "residual_high": horizon_quantiles["1-7"][1],
        "horizon_quantiles": horizon_quantiles,
        "actual_sum": float(np.sum(actual)),
        "absolute_error_sum": float(np.sum(errors)),
        "baseline_absolute_error_sum": float(np.sum(baseline_errors)),
    }


def _get_or_fit_menu_bundle(
    frame: pd.DataFrame,
    menu_item: str,
    revision: int | None = None,
) -> dict[str, Any]:
    model_key = (revision, menu_item) if revision is not None else None
    if model_key is not None and model_key in _MODEL_CACHE:
        return _MODEL_CACHE[model_key]

    calendar, values, promotions, observed_days, has_promotion_history = _series_for_item(frame, menu_item)
    if not values:
        bundle: dict[str, Any] = {
            "status": "missing",
            "has_promotion_history": False,
        }
    elif observed_days < MIN_HISTORY_DAYS:
        bundle = {
            "status": "insufficient",
            "has_promotion_history": has_promotion_history,
        }
    else:
        first_day = calendar[0]
        evaluation = _evaluate(values, promotions, first_day)
        x_all, y_all = _build_training_data(values, promotions, first_day, len(values))
        fitted_model = _model().fit(x_all, y_all)
        start_index = max(0, len(calendar) - 28)
        history_points = [
            {
                "date": calendar[index].isoformat(),
                "units_sold": values[index],
                "promotion": bool(promotions[index]),
            }
            for index in range(start_index, len(calendar))
        ]
        bundle = {
            "status": "ready",
            "calendar": calendar,
            "values": values,
            "promotions": promotions,
            "has_promotion_history": has_promotion_history,
            "evaluation": evaluation,
            "model": fitted_model,
            "history": history_points,
        }

    if model_key is not None:
        _MODEL_CACHE[model_key] = bundle
    return bundle


def forecast_menu(
    frame: pd.DataFrame,
    menu_item: str,
    horizon_days: int = 7,
    revision: int | None = None,
    promo_dates: set[str] | None = None,
    batch_size: int = 1,
) -> dict[str, Any]:
    safe_batch_size = max(1, int(batch_size))
    normalized_promos = tuple(sorted(promo_dates)) if promo_dates else ()
    cache_key = (
        (revision, menu_item, horizon_days, normalized_promos, safe_batch_size)
        if revision is not None
        else None
    )
    if cache_key is not None and cache_key in _FORECAST_CACHE:
        return deepcopy(_FORECAST_CACHE[cache_key])

    bundle = _get_or_fit_menu_bundle(frame, menu_item, revision=revision)
    if bundle["status"] == "missing":
        result: dict[str, Any] = {
            "menu_item": menu_item,
            "batch_size": safe_batch_size,
            "history": [],
            "forecast": [],
            "metrics": None,
            "model": "HistGradientBoostingRegressor",
            "limitations": ["ไม่พบเมนูนี้ในข้อมูล"],
            "has_promotion_history": False,
            "promo_dates": [],
        }
        if cache_key is not None:
            _FORECAST_CACHE[cache_key] = deepcopy(result)
        return result

    if bundle["status"] == "insufficient":
        result = {
            "menu_item": menu_item,
            "batch_size": safe_batch_size,
            "history": [],
            "forecast": [],
            "metrics": None,
            "model": "HistGradientBoostingRegressor",
            "limitations": [f"ต้องมีข้อมูลรายวันอย่างน้อย {MIN_HISTORY_DAYS} วันต่อเมนู"],
            "has_promotion_history": bool(bundle["has_promotion_history"]),
            "promo_dates": [],
        }
        if cache_key is not None:
            _FORECAST_CACHE[cache_key] = deepcopy(result)
        return result

    calendar: list[date] = bundle["calendar"]
    values: list[float] = bundle["values"]
    promotions: list[bool] = bundle["promotions"]
    has_promotion_history: bool = bool(bundle["has_promotion_history"])
    evaluation: dict[str, Any] = bundle["evaluation"]
    model: HistGradientBoostingRegressor = bundle["model"]
    horizon_quantiles: dict[str, tuple[float, float]] = evaluation["horizon_quantiles"]

    promo_set = set(normalized_promos) if has_promotion_history else set()
    first_day = calendar[0]
    recursive = list(values)
    recursive_promos = list(promotions)
    predictions: list[dict[str, Any]] = []
    applied_promos: list[str] = []

    for step in range(horizon_days):
        prediction_date = calendar[-1] + timedelta(days=step + 1)
        iso_date = prediction_date.isoformat()
        is_promo = iso_date in promo_set
        if is_promo:
            applied_promos.append(iso_date)
        recursive_promos.append(is_promo)
        index = len(recursive)
        prediction = max(
            0.0,
            float(model.predict(np.asarray([_features(recursive, recursive_promos, index, first_day)]))[0]),
        )
        bucket = _bucket_name_for_step(step)
        q_low, q_high = horizon_quantiles[bucket]
        low = max(0.0, min(prediction, prediction + q_low))
        high = max(prediction, prediction + q_high)
        predictions.append({
            "date": iso_date,
            "predicted_units": round(prediction, 1),
            "lower_units": round(low, 1),
            "upper_units": round(high, 1),
            "prep_units": round_up_to_batch(prediction, safe_batch_size),
            "promotion": is_promo,
        })
        recursive.append(prediction)

    metric_keys = (
        "mae",
        "wape",
        "baseline_mae",
        "baseline_wape",
        "holdout_days",
        "actual_sum",
        "absolute_error_sum",
        "baseline_absolute_error_sum",
    )
    uncertainty_bands = [
        {
            "label": name,
            "residual_low": round(horizon_quantiles[name][0], 2),
            "residual_high": round(horizon_quantiles[name][1], 2),
        }
        for name, _, _ in HORIZON_BUCKETS
    ]
    result = {
        "menu_item": menu_item,
        "batch_size": safe_batch_size,
        "history": deepcopy(bundle["history"]),
        "forecast": predictions,
        "metrics": {key: evaluation[key] for key in metric_keys},
        "uncertainty_bands": uncertainty_bands,
        "model": "HistGradientBoostingRegressor",
        "limitations": ["ช่วงคาดการณ์และค่าความไม่แน่นอนขยายตามระยะวันพยากรณ์และขึ้นกับข้อมูลที่มี"],
        "has_promotion_history": has_promotion_history,
        "promo_dates": applied_promos,
    }
    if cache_key is not None:
        _FORECAST_CACHE[cache_key] = deepcopy(result)
    return result


def forecast_all_menus(
    frame: pd.DataFrame,
    horizon_days: int = 7,
    revision: int | None = None,
    promo_dates: set[str] | None = None,
    promo_map: dict[str, set[str]] | None = None,
    batch_sizes: dict[str, int] | None = None,
) -> dict[str, dict[str, Any]]:
    menu_items = sorted(frame["menu_item"].unique().tolist())
    global_promos = promo_dates or set()
    results: dict[str, dict[str, Any]] = {}
    for item in menu_items:
        item_promos = set(global_promos)
        if promo_map and item in promo_map:
            item_promos.update(promo_map[item])
        results[item] = forecast_menu(
            frame,
            item,
            horizon_days,
            revision=revision,
            promo_dates=item_promos or None,
            batch_size=(batch_sizes or {}).get(item, 1),
        )
    return results


def build_overview(
    frame: pd.DataFrame,
    active_dataset: str,
    is_sample: bool = False,
    revision: int | None = None,
    procurement_summary: dict[str, Any] | None = None,
    batch_sizes: dict[str, int] | None = None,
) -> dict[str, Any]:
    dates = pd.to_datetime(frame["date"])
    menu_items = sorted(frame["menu_item"].unique().tolist())
    available_fields = set(frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"]))
    forecasts = forecast_all_menus(frame, 7, revision=revision, batch_sizes=batch_sizes)
    forecast_summary: list[dict[str, Any]] = []
    aggregate_actual = aggregate_error = aggregate_baseline_error = 0.0
    holdout_days = 0
    available_metrics = []

    for item in menu_items:
        result = forecasts[item]
        points = result["forecast"]
        forecast_summary.append({
            "menu_item": item,
            "batch_size": result.get("batch_size", 1),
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
