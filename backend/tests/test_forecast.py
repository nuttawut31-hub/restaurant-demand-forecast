from __future__ import annotations

from datetime import date, timedelta
import unittest
from unittest.mock import patch

import pandas as pd

from app import forecast
from app.data import make_sample_frame


def _make_menu_frame(
    menu_item: str,
    values: list[float],
    start: date = date(2025, 1, 1),
    promotions: list[bool] | None = None,
) -> pd.DataFrame:
    rows = []
    for offset, sold in enumerate(values):
        row = {
            "date": (start + timedelta(days=offset)).isoformat(),
            "menu_item": menu_item,
            "units_sold": sold,
        }
        if promotions is not None:
            row["promotion"] = bool(promotions[offset])
        rows.append(row)
    frame = pd.DataFrame(rows)
    fields = ["date", "menu_item", "units_sold"]
    if promotions is not None:
        fields.append("promotion")
    frame.attrs["available_fields"] = fields
    return frame


class ForecastModuleTest(unittest.TestCase):
    def setUp(self) -> None:
        forecast.clear_forecast_cache()

    def tearDown(self) -> None:
        forecast.clear_forecast_cache()

    def test_missing_menu_and_short_history_return_limitations(self) -> None:
        frame = _make_menu_frame("ผัดไทย", [20.0] * 45)

        missing = forecast.forecast_menu(frame, "ไม่มีเมนูนี้", horizon_days=7)
        self.assertEqual(missing["forecast"], [])
        self.assertIsNone(missing["metrics"])
        self.assertTrue(any("ไม่พบเมนูนี้" in msg for msg in missing["limitations"]))

        short = forecast.forecast_menu(frame, "ผัดไทย", horizon_days=7)
        self.assertEqual(short["forecast"], [])
        self.assertIsNone(short["metrics"])
        self.assertTrue(any("90 วัน" in msg for msg in short["limitations"]))

    def test_zero_holdout_actuals_produce_none_wape_and_non_negative_bounds(self) -> None:
        # 100 days of sales followed by 30 days of zero sales -> holdout actual sum == 0
        values = [25.0 + (i % 7) * 2 for i in range(100)] + [0.0] * 30
        frame = _make_menu_frame("ต้มยำ", values)

        result = forecast.forecast_menu(frame, "ต้มยำ", horizon_days=14)
        self.assertIsNotNone(result["metrics"])
        self.assertIsNone(result["metrics"]["wape"])
        self.assertIsNone(result["metrics"]["baseline_wape"])
        self.assertEqual(len(result["forecast"]), 14)

        for point in result["forecast"]:
            self.assertGreaterEqual(point["predicted_units"], 0.0)
            self.assertGreaterEqual(point["lower_units"], 0.0)
            self.assertGreaterEqual(point["upper_units"], point["lower_units"])
            self.assertGreaterEqual(point["prep_units"], 0)

    def test_chronological_holdout_and_cache_invalidation(self) -> None:
        frame = make_sample_frame(end_date=date(2026, 5, 1))
        with patch.object(forecast, "_evaluate", wraps=forecast._evaluate) as spy_eval:
            first = forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=1)
            second = forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=1)
            self.assertEqual(spy_eval.call_count, 1)
            self.assertEqual(first, second)

            # Mutating returned copy must not corrupt cached object
            first["forecast"][0]["predicted_units"] = -999.0
            third = forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=1)
            self.assertGreaterEqual(third["forecast"][0]["predicted_units"], 0.0)

            # Changing revision or clearing cache forces fresh run
            forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=2)
            self.assertEqual(spy_eval.call_count, 2)

            forecast.clear_forecast_cache()
            forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=2)
            self.assertEqual(spy_eval.call_count, 3)

        self.assertEqual(third["metrics"]["holdout_days"], 28)
        self.assertEqual(third["forecast"][0]["date"], "2026-05-02")

    def test_promotion_simulation_lifts_forecast_and_reuses_model_cache(self) -> None:
        frame = make_sample_frame(end_date=date(2026, 5, 1))
        with patch.object(forecast, "_evaluate", wraps=forecast._evaluate) as spy_eval:
            base = forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=7, revision=10)
            target_date = base["forecast"][0]["date"]
            promo = forecast.forecast_menu(
                frame,
                "ข้าวกะเพราไก่",
                horizon_days=7,
                revision=10,
                promo_dates={target_date},
            )
            # Switching promo_dates must reuse the cached fitted model & evaluation
            self.assertEqual(spy_eval.call_count, 1)

        self.assertTrue(base["has_promotion_history"])
        self.assertEqual(base["promo_dates"], [])
        self.assertEqual(promo["promo_dates"], [target_date])
        self.assertFalse(base["forecast"][0]["promotion"])
        self.assertTrue(promo["forecast"][0]["promotion"])
        self.assertGreater(promo["forecast"][0]["predicted_units"], base["forecast"][0]["predicted_units"])
        self.assertIsNotNone(base["metrics"]["wape"])
        self.assertLess(base["metrics"]["wape"], base["metrics"]["baseline_wape"])

    def test_missing_promotion_column_defaults_to_false(self) -> None:
        values = [25.0 + (i % 7) * 2 for i in range(120)]
        frame = _make_menu_frame("ข้าวผัด", values, promotions=None)
        result = forecast.forecast_menu(frame, "ข้าวผัด", horizon_days=7, promo_dates={"2025-05-02"})
        self.assertFalse(result["has_promotion_history"])
        self.assertEqual(result["promo_dates"], [])
        self.assertTrue(all(not p["promotion"] for p in result["forecast"]))

    def test_horizon_aware_uncertainty_bands_widen_monotonically(self) -> None:
        frame = make_sample_frame(end_date=date(2026, 5, 1))
        result = forecast.forecast_menu(frame, "ข้าวกะเพราไก่", horizon_days=30, revision=20)
        bands = result["uncertainty_bands"]
        self.assertEqual([b["label"] for b in bands], ["1-7", "8-14", "15-30"])

        # Each band must contain 0 (low <= 0 <= high) and widen monotonically
        widths = [b["residual_high"] - b["residual_low"] for b in bands]
        for band in bands:
            self.assertLessEqual(band["residual_low"], 0.0)
            self.assertGreaterEqual(band["residual_high"], 0.0)
        self.assertLessEqual(widths[0], widths[1])
        self.assertLessEqual(widths[1], widths[2])
        self.assertGreater(widths[2], 0.0)

        # Verify forecast points respect lower <= predicted <= upper and non-negativity
        for point in result["forecast"]:
            self.assertGreaterEqual(point["lower_units"], 0.0)
            self.assertLessEqual(point["lower_units"], point["predicted_units"])
            self.assertGreaterEqual(point["upper_units"], point["predicted_units"])

    def test_short_history_falls_back_gracefully_for_horizon_buckets(self) -> None:
        # Exactly 95 days: holdout is 19 days, not enough for 3 rolling origins -> still safe & valid
        values = [20.0 + (i % 7) * 2 + (i % 3) for i in range(95)]
        frame = _make_menu_frame("สุกี้น้ำ", values)
        result = forecast.forecast_menu(frame, "สุกี้น้ำ", horizon_days=30)
        self.assertEqual(len(result["forecast"]), 30)
        bands = result["uncertainty_bands"]
        self.assertEqual(len(bands), 3)
        widths = [b["residual_high"] - b["residual_low"] for b in bands]
        self.assertLessEqual(widths[0], widths[1])
        self.assertLessEqual(widths[1], widths[2])

    def test_round_up_to_batch_and_forecast_batch_size(self) -> None:
        self.assertEqual(forecast.round_up_to_batch(0.0, 10), 0)
        self.assertEqual(forecast.round_up_to_batch(20.0, 10), 20)
        self.assertEqual(forecast.round_up_to_batch(20.1, 10), 30)
        self.assertEqual(forecast.round_up_to_batch(14.2, 1), 15)

        frame = make_sample_frame(end_date=date(2026, 5, 1))
        base = forecast.forecast_menu(frame, "แกงเขียวหวาน", horizon_days=7, revision=30, batch_size=1)
        batched = forecast.forecast_menu(frame, "แกงเขียวหวาน", horizon_days=7, revision=30, batch_size=10)
        self.assertEqual(base["batch_size"], 1)
        self.assertEqual(batched["batch_size"], 10)
        for point in batched["forecast"]:
            self.assertEqual(point["prep_units"] % 10, 0)
            self.assertGreaterEqual(point["prep_units"], point["predicted_units"])


if __name__ == "__main__":
    unittest.main()
