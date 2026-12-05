from __future__ import annotations

from datetime import date, timedelta
import unittest

import pandas as pd

from app.analytics import build_waste_summary
from app.data import make_sample_frame, parse_csv_bytes


class WasteAnalyticsTest(unittest.TestCase):
    def test_sample_data_computes_menu_ranking_weekday_and_cost(self) -> None:
        frame = make_sample_frame(end_date=date(2026, 6, 30))
        summary_30 = build_waste_summary(frame, window="30")
        summary_all = build_waste_summary(frame, window="all")

        self.assertTrue(summary_30["available"])
        self.assertEqual(summary_30["waste_source"], "units_wasted")
        self.assertTrue(summary_30["has_cost_data"])
        self.assertTrue(summary_30["has_prepared_data"])
        self.assertEqual(summary_30["totals"]["observed_days"], 30)
        self.assertGreater(summary_30["totals"]["total_wasted_units"], 0)
        self.assertGreater(summary_30["totals"]["total_waste_cost"], 0)
        self.assertGreater(summary_all["totals"]["total_wasted_units"], summary_30["totals"]["total_wasted_units"])

        self.assertEqual(len(summary_30["by_menu"]), 3)
        # Verify sorted descending by waste_rate_pct
        rates = [row["waste_rate_pct"] for row in summary_30["by_menu"]]
        self.assertEqual(rates, sorted(rates, reverse=True))

        self.assertEqual(len(summary_30["by_weekday"]), 7)
        self.assertIsNotNone(summary_30["highest_waste_weekday"])

    def test_fallback_derives_waste_from_prepared_minus_sold_without_cost(self) -> None:
        csv_text = "\n".join([
            "date,menu_item,units_sold,units_prepared",
            "2026-05-01,ข้าวผัด,20,25",
            "2026-05-02,ข้าวผัด,22,20",  # prepared < sold -> clamped at 0
            "2026-05-01,ต้มยำ,10,15",
        ])
        frame, _ = parse_csv_bytes(csv_text.encode("utf-8"))
        summary = build_waste_summary(frame, window="all")

        self.assertTrue(summary["available"])
        self.assertEqual(summary["waste_source"], "derived_from_prepared")
        self.assertFalse(summary["has_cost_data"])
        self.assertEqual(summary["totals"]["total_wasted_units"], 10.0)
        self.assertIsNone(summary["totals"]["total_waste_cost"])
        self.assertTrue(any("ยอดเตรียม" in note for note in summary["notes"]))
        self.assertTrue(any("unit_cost" in note for note in summary["notes"]))
        for row in summary["by_menu"]:
            self.assertIsNone(row["total_waste_cost"])

    def test_three_column_csv_returns_unavailable_without_error(self) -> None:
        start = date(2026, 1, 1)
        rows = [
            {
                "date": (start + timedelta(days=i)).isoformat(),
                "menu_item": "ก๋วยเตี๋ยว",
                "units_sold": 15,
            }
            for i in range(10)
        ]
        frame = pd.DataFrame(rows)
        frame.attrs["available_fields"] = ["date", "menu_item", "units_sold"]

        summary = build_waste_summary(frame, window="30")
        self.assertFalse(summary["available"])
        self.assertEqual(summary["waste_source"], "none")
        self.assertIsNone(summary["totals"])
        self.assertEqual(summary["by_menu"], [])
        self.assertTrue(summary["notes"])


if __name__ == "__main__":
    unittest.main()
