from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
import sqlite3
import tempfile
import unittest

import pandas as pd
from pydantic import ValidationError

from app import forecast, main, procurement, schemas, storage


def _make_custom_sales(days_per_menu: dict[str, int], start: date = date(2026, 1, 1)) -> pd.DataFrame:
    rows = []
    for menu_item, count in days_per_menu.items():
        for offset in range(count):
            rows.append({
                "date": (start + timedelta(days=offset)).isoformat(),
                "menu_item": menu_item,
                "units_sold": 20 + (offset % 7) * 2,
            })
    frame = pd.DataFrame(rows)
    frame.attrs["available_fields"] = ["date", "menu_item", "units_sold"]
    return frame


class ProcurementBackendTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self._orig_db = storage.DB_PATH
        storage.DB_PATH = Path(self._tmpdir.name) / "test.sqlite"
        forecast.clear_forecast_cache()
        storage.bump_dataset_revision()

    def tearDown(self) -> None:
        storage.DB_PATH = self._orig_db
        forecast.clear_forecast_cache()
        self._tmpdir.cleanup()

    def test_migration_preserves_existing_sales_records(self) -> None:
        # Simulate an older v1 SQLite database containing only dataset_meta and sales_records
        conn = sqlite3.connect(storage.DB_PATH)
        conn.execute("""
            CREATE TABLE dataset_meta (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name TEXT NOT NULL,
                is_sample INTEGER NOT NULL,
                available_fields TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE sales_records (
                date TEXT NOT NULL,
                menu_item TEXT NOT NULL,
                units_sold REAL NOT NULL,
                units_prepared REAL,
                units_wasted REAL,
                unit_cost REAL,
                promotion INTEGER,
                PRIMARY KEY (date, menu_item)
            )
        """)
        conn.execute(
            "INSERT INTO dataset_meta (id, name, is_sample, available_fields) VALUES (1, 'ร้านเดิม', 0, '[\"date\",\"menu_item\",\"units_sold\"]')"
        )
        conn.execute(
            "INSERT INTO sales_records (date, menu_item, units_sold) VALUES ('2026-01-01', 'ผัดไทย', 25)"
        )
        conn.commit()
        conn.close()

        storage.initialize()

        frame, name, _, is_sample = storage.load_active_dataset()
        self.assertEqual(name, "ร้านเดิม")
        self.assertFalse(is_sample)
        self.assertEqual(len(frame), 1)
        self.assertEqual(frame.iloc[0]["menu_item"], "ผัดไทย")

        ingredients, is_sample_recipes = storage.list_ingredients()
        self.assertEqual(len(ingredients), 12)
        self.assertTrue(is_sample_recipes)

    def test_risk_modes_and_bom_aggregation(self) -> None:
        storage.initialize()
        plan_lean = main.get_procurement_plan(window_days=3, risk_mode="lean")
        plan_balanced = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        plan_safe = main.get_procurement_plan(window_days=3, risk_mode="safe")

        chicken_lean = next(i for i in plan_lean["items"] if i["name"] == "เนื้อไก่สด")
        chicken_bal = next(i for i in plan_balanced["items"] if i["name"] == "เนื้อไก่สด")
        chicken_safe = next(i for i in plan_safe["items"] if i["name"] == "เนื้อไก่สด")

        self.assertLessEqual(chicken_lean["required_quantity"], chicken_bal["required_quantity"])
        self.assertLessEqual(chicken_bal["required_quantity"], chicken_safe["required_quantity"])
        # Chicken is shared across all 3 sample menus
        self.assertEqual(len(chicken_bal["breakdown"]), 3)
        breakdown_sum = sum(row["total_quantity"] for row in chicken_bal["breakdown"])
        self.assertAlmostEqual(breakdown_sum, chicken_bal["required_quantity"], places=2)

    def test_pack_rounding_cost_and_optional_pack_size(self) -> None:
        storage.initialize()
        # Add an ingredient with NO pack_size and NO pack_cost
        loose = storage.create_ingredient({
            "name": "ต้นหอมซอย",
            "category": "fresh",
            "base_unit": "กรัม",
            "stock_on_hand": 50.0,
            "pack_size": None,
            "pack_label": None,
            "pack_cost": None,
            "shelf_life_days": 2,
        })
        storage.replace_menu_recipe("ข้าวมันไก่", [{"ingredient_id": loose["id"], "quantity_per_dish": 10.0}])
        plan = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        loose_item = next(i for i in plan["items"] if i["ingredient_id"] == loose["id"])

        self.assertEqual(loose_item["status"], "order")
        self.assertIsNone(loose_item["packs_to_buy"])
        self.assertIsNone(loose_item["estimated_cost"])
        self.assertAlmostEqual(loose_item["order_quantity"], loose_item["shortfall_quantity"], places=2)
        self.assertGreaterEqual(plan["summary"]["items_missing_cost_count"], 1)

    def test_perishability_alert_keeps_full_total_and_computes_first_batch(self) -> None:
        storage.initialize()
        # ใบกะเพรา has shelf_life_days = 2, stock = 250g
        plan_3d = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        basil = next(i for i in plan_3d["items"] if i["name"] == "ใบกะเพรา")
        self.assertIsNotNone(basil["perishability_alert"])
        alert = basil["perishability_alert"]
        self.assertEqual(alert["shelf_life_days"], 2)
        # Main required_quantity must still reflect full 3 days (> 2-day first_batch_required)
        self.assertGreater(basil["required_quantity"], alert["first_batch_required"])

        # Now increase stock so it covers 2 days but NOT 7 days
        plan_7d_before = main.get_procurement_plan(window_days=7, risk_mode="balanced")
        basil_7d_before = next(i for i in plan_7d_before["items"] if i["name"] == "ใบกะเพรา")
        two_day_need = basil_7d_before["perishability_alert"]["first_batch_required"]
        storage.update_ingredient_stock(basil["ingredient_id"], two_day_need + 100.0)

        plan_7d = main.get_procurement_plan(window_days=7, risk_mode="balanced")
        basil_7d = next(i for i in plan_7d["items"] if i["name"] == "ใบกะเพรา")
        self.assertEqual(basil_7d["status"], "order")
        self.assertIsNotNone(basil_7d["perishability_alert"])
        self.assertEqual(basil_7d["perishability_alert"]["first_batch_shortfall"], 0.0)
        self.assertEqual(basil_7d["perishability_alert"]["first_batch_packs"], 0)

    def test_upload_preserves_recipes_and_flags_missing_and_short_history(self) -> None:
        storage.initialize()
        custom_ing = storage.create_ingredient({
            "name": "เส้นจันท์",
            "category": "dry",
            "base_unit": "กรัม",
            "stock_on_hand": 500.0,
            "pack_size": 1000.0,
            "pack_label": "ห่อ 1 กก.",
            "pack_cost": 55.0,
            "shelf_life_days": None,
        })
        storage.replace_menu_recipe("ผัดไทย", [{"ingredient_id": custom_ing["id"], "quantity_per_dish": 100.0}])

        custom_sales = _make_custom_sales({
            "ผัดไทย": 120,
            "ต้มยำกุ้ง": 120,      # No recipe
            "เมนูใหม่ลองขาย": 30,  # < 90 days history & no recipe
        })
        storage.replace_dataset(custom_sales, "ร้านทดสอบ", False)
        forecast.clear_forecast_cache()

        # Verify custom ingredient and recipe survived dataset replacement
        ingredients, is_sample_recipes = storage.list_ingredients()
        self.assertFalse(is_sample_recipes)
        self.assertTrue(any(i["name"] == "เส้นจันท์" for i in ingredients))

        plan = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        self.assertIn("ต้มยำกุ้ง", plan["warnings"]["menus_without_recipe"])
        self.assertIn("เมนูใหม่ลองขาย", plan["warnings"]["menus_without_recipe"])
        self.assertIn("เมนูใหม่ลองขาย", plan["warnings"]["menus_insufficient_history"])
        self.assertEqual(plan["summary"]["included_menus_count"], 1)

        # Restore sample resets both sales and inventory/recipes
        main.restore_sample_data()
        ingredients_after, is_sample_after = storage.list_ingredients()
        self.assertTrue(is_sample_after)
        self.assertEqual(len(ingredients_after), 12)
        self.assertFalse(any(i["name"] == "เส้นจันท์" for i in ingredients_after))

    def test_csv_export_has_utf8_bom_and_thai_content(self) -> None:
        storage.initialize()
        plan = main.get_procurement_plan(window_days=7, risk_mode="safe")
        raw = procurement.render_plan_csv(plan)
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        text = raw.decode("utf-8-sig")
        self.assertIn("เนื้อไก่สด", text)
        self.assertIn("อายุเก็บ 2 วัน", text)

    def test_crud_validation_and_cascade_delete(self) -> None:
        storage.initialize()
        # Pack cost without pack size rejected
        with self.assertRaises(ValidationError):
            schemas.IngredientPayload(
                name="เกลือ",
                category="dry",
                base_unit="กรัม",
                stock_on_hand=100,
                pack_size=None,
                pack_cost=20,
            )
        # Duplicate ingredient in recipe rejected
        with self.assertRaises(ValidationError):
            schemas.RecipeUpdatePayload(items=[
                schemas.RecipeLinePayload(ingredient_id=1, quantity_per_dish=10),
                schemas.RecipeLinePayload(ingredient_id=1, quantity_per_dish=20),
            ])
        # Duplicate ingredient name rejected with ConflictError
        with self.assertRaises(storage.ConflictError):
            storage.create_ingredient({
                "name": "เนื้อไก่สด",
                "category": "fresh",
                "base_unit": "กรัม",
                "stock_on_hand": 0.0,
                "pack_size": None,
                "pack_label": None,
                "pack_cost": None,
                "shelf_life_days": None,
            })
        # Deleting an ingredient cascades from recipe_items
        ingredients, _ = storage.list_ingredients()
        ginger = next(i for i in ingredients if i["name"] == "ขิงแก่")
        storage.delete_ingredient(ginger["id"])
        recipe_map = storage.load_recipe_map()
        khao_man_gai_ids = [line["ingredient_id"] for line in recipe_map["ข้าวมันไก่"]]
        self.assertNotIn(ginger["id"], khao_man_gai_ids)

    def test_overview_includes_procurement_summary(self) -> None:
        storage.initialize()
        ov = main.overview()
        self.assertIn("procurement_summary", ov)
        summary = ov["procurement_summary"]
        self.assertEqual(summary["window_days"], 3)
        self.assertEqual(summary["risk_mode"], "balanced")
        self.assertGreater(summary["items_to_order_count"], 0)
        self.assertTrue(summary["is_sample_recipes"])

    def test_batch_size_rounding_preserves_risk_order_and_scales_ingredients(self) -> None:
        storage.initialize()
        base_plan = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        base_coconut = next(i for i in base_plan["items"] if i["name"] == "กะทิกล่อง")

        storage.update_menu_batch_size("แกงเขียวหวาน", 10)
        plan_lean = main.get_procurement_plan(window_days=3, risk_mode="lean")
        plan_bal = main.get_procurement_plan(window_days=3, risk_mode="balanced")
        plan_safe = main.get_procurement_plan(window_days=3, risk_mode="safe")

        curry_demand = next(d for d in plan_bal["menu_demands"] if d["menu_item"] == "แกงเขียวหวาน")
        self.assertEqual(curry_demand["batch_size"], 10)
        for day in curry_demand["daily_dishes"]:
            self.assertEqual(day["dishes"] % 10, 0)

        bal_coconut = next(i for i in plan_bal["items"] if i["name"] == "กะทิกล่อง")
        lean_coconut = next(i for i in plan_lean["items"] if i["name"] == "กะทิกล่อง")
        safe_coconut = next(i for i in plan_safe["items"] if i["name"] == "กะทิกล่อง")

        self.assertGreaterEqual(bal_coconut["required_quantity"], base_coconut["required_quantity"])
        self.assertLessEqual(lean_coconut["required_quantity"], bal_coconut["required_quantity"])
        self.assertLessEqual(bal_coconut["required_quantity"], safe_coconut["required_quantity"])


if __name__ == "__main__":
    unittest.main()
