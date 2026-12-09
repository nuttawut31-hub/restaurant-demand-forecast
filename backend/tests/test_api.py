from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from app import forecast, main, storage


def _build_csv_bytes(days: int = 100) -> bytes:
    start = date(2026, 1, 1)
    lines = ["date,menu_item,units_sold,units_prepared,units_wasted,unit_cost,promotion"]
    for offset in range(days):
        day_str = (start + timedelta(days=offset)).isoformat()
        sold = 20 + (offset % 7) * 3
        promo = 1 if offset % 14 == 0 else 0
        lines.append(f"{day_str},ผัดซีอิ๊ว,{sold},{sold + 3},3,22.5,{promo}")
    return ("\n".join(lines) + "\n").encode("utf-8")


class ApiEndpointsTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self._orig_db = storage.DB_PATH
        storage.DB_PATH = Path(self._tmpdir.name) / "api_test.sqlite"
        forecast.clear_forecast_cache()
        storage.bump_dataset_revision()
        self._client_ctx = TestClient(main.app)
        self.client = self._client_ctx.__enter__()

    def tearDown(self) -> None:
        self._client_ctx.__exit__(None, None, None)
        storage.DB_PATH = self._orig_db
        forecast.clear_forecast_cache()
        self._tmpdir.cleanup()

    def test_health_overview_forecast_and_sample_csv(self) -> None:
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json(), {"status": "ok"})

        overview = self.client.get("/api/overview")
        self.assertEqual(overview.status_code, 200)
        ov_body = overview.json()
        self.assertTrue(ov_body["is_sample"])
        self.assertIn("forecast_summary", ov_body)
        self.assertIn("procurement_summary", ov_body)

        ok_forecast = self.client.get("/api/forecast", params={"menu_item": "ข้าวกะเพราไก่", "horizon_days": 7})
        self.assertEqual(ok_forecast.status_code, 200)
        self.assertEqual(len(ok_forecast.json()["forecast"]), 7)

        bad_low = self.client.get("/api/forecast", params={"menu_item": "ข้าวกะเพราไก่", "horizon_days": 0})
        self.assertEqual(bad_low.status_code, 422)
        bad_high = self.client.get("/api/forecast", params={"menu_item": "ข้าวกะเพราไก่", "horizon_days": 31})
        self.assertEqual(bad_high.status_code, 422)

        sample_csv = self.client.get("/api/data/sample.csv")
        self.assertEqual(sample_csv.status_code, 200)
        self.assertIn("text/csv", sample_csv.headers["content-type"])

    def test_upload_validation_errors_and_restore_sample(self) -> None:
        wrong_ext = self.client.post(
            "/api/data/upload",
            files={"file": ("sales.txt", b"date,menu_item,units_sold\n", "text/plain")},
        )
        self.assertEqual(wrong_ext.status_code, 415)

        too_large = self.client.post(
            "/api/data/upload",
            files={"file": ("huge.csv", b"a" * 5_000_001, "text/csv")},
        )
        self.assertEqual(too_large.status_code, 413)

        bad_csv = self.client.post(
            "/api/data/upload",
            files={"file": ("bad.csv", b"date,menu_item\n2026-01-01,x\n", "text/csv")},
        )
        self.assertEqual(bad_csv.status_code, 422)

        ok_upload = self.client.post(
            "/api/data/upload",
            files={"file": ("shop.csv", _build_csv_bytes(100), "text/csv")},
        )
        self.assertEqual(ok_upload.status_code, 200)
        self.assertEqual(ok_upload.json()["active_dataset"], "shop")
        self.assertEqual(ok_upload.json()["row_count"], 100)

        restored = self.client.post("/api/data/restore-sample")
        self.assertEqual(restored.status_code, 200)
        self.assertGreater(restored.json()["row_count"], 100)

    def test_procurement_ingredients_and_recipes_http_contracts(self) -> None:
        plan = self.client.get("/api/procurement/plan", params={"window_days": 3, "risk_mode": "balanced"})
        self.assertEqual(plan.status_code, 200)
        self.assertIn("items", plan.json())

        bad_window = self.client.get("/api/procurement/plan", params={"window_days": 2, "risk_mode": "balanced"})
        self.assertEqual(bad_window.status_code, 422)
        bad_mode = self.client.get("/api/procurement/plan", params={"window_days": 3, "risk_mode": "aggressive"})
        self.assertEqual(bad_mode.status_code, 422)

        plan_csv = self.client.get("/api/procurement/plan.csv", params={"window_days": 3, "risk_mode": "lean"})
        self.assertEqual(plan_csv.status_code, 200)
        self.assertTrue(plan_csv.content.startswith(b"\xef\xbb\xbf"))

        # Ingredients CRUD
        created = self.client.post("/api/ingredients", json={
            "name": "ไข่ไก่สด",
            "category": "fresh",
            "base_unit": "ฟอง",
            "stock_on_hand": 30,
            "pack_size": 30,
            "pack_label": "แผง 30 ฟอง",
            "pack_cost": 120,
            "shelf_life_days": 7,
        })
        self.assertEqual(created.status_code, 201)
        ing_id = created.json()["ingredient"]["id"]

        duplicate = self.client.post("/api/ingredients", json={
            "name": "ไข่ไก่สด",
            "category": "fresh",
            "base_unit": "ฟอง",
            "stock_on_hand": 10,
        })
        self.assertEqual(duplicate.status_code, 409)

        invalid_pack = self.client.post("/api/ingredients", json={
            "name": "ซีอิ๊ว",
            "category": "dry",
            "base_unit": "มล.",
            "stock_on_hand": 100,
            "pack_size": None,
            "pack_cost": 45,
        })
        self.assertEqual(invalid_pack.status_code, 422)

        updated = self.client.put(f"/api/ingredients/{ing_id}", json={
            "name": "ไข่ไก่เบอร์ 2",
            "category": "fresh",
            "base_unit": "ฟอง",
            "stock_on_hand": 45,
            "pack_size": 30,
            "pack_label": "แผง 30 ฟอง",
            "pack_cost": 125,
            "shelf_life_days": 7,
        })
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["ingredient"]["name"], "ไข่ไก่เบอร์ 2")

        missing_update = self.client.put("/api/ingredients/999999", json={
            "name": "ไม่มี",
            "category": "dry",
            "base_unit": "กรัม",
            "stock_on_hand": 0,
        })
        self.assertEqual(missing_update.status_code, 404)

        stock_ok = self.client.patch(f"/api/ingredients/{ing_id}/stock", json={"stock_on_hand": 60})
        self.assertEqual(stock_ok.status_code, 200)
        self.assertEqual(stock_ok.json()["ingredient"]["stock_on_hand"], 60.0)

        stock_bad = self.client.patch(f"/api/ingredients/{ing_id}/stock", json={"stock_on_hand": -5})
        self.assertEqual(stock_bad.status_code, 422)

        stock_missing = self.client.patch("/api/ingredients/999999/stock", json={"stock_on_hand": 10})
        self.assertEqual(stock_missing.status_code, 404)

        # Recipes endpoints
        recipes = self.client.get("/api/recipes")
        self.assertEqual(recipes.status_code, 200)
        self.assertIn("menus", recipes.json())

        recipe_ok = self.client.put("/api/recipes/ข้าวกะเพราไก่", json={
            "items": [{"ingredient_id": ing_id, "quantity_per_dish": 1}],
        })
        self.assertEqual(recipe_ok.status_code, 200)

        recipe_missing_ing = self.client.put("/api/recipes/ข้าวกะเพราไก่", json={
            "items": [{"ingredient_id": 999999, "quantity_per_dish": 1}],
        })
        self.assertEqual(recipe_missing_ing.status_code, 404)

        recipe_dup = self.client.put("/api/recipes/ข้าวกะเพราไก่", json={
            "items": [
                {"ingredient_id": ing_id, "quantity_per_dish": 1},
                {"ingredient_id": ing_id, "quantity_per_dish": 2},
            ],
        })
        self.assertEqual(recipe_dup.status_code, 422)

        deleted = self.client.delete(f"/api/ingredients/{ing_id}")
        self.assertEqual(deleted.status_code, 200)
        delete_missing = self.client.delete(f"/api/ingredients/{ing_id}")
        self.assertEqual(delete_missing.status_code, 404)

    def test_promotion_query_params_on_forecast_and_procurement(self) -> None:
        base_fc = self.client.get("/api/forecast", params={"menu_item": "ข้าวกะเพราไก่", "horizon_days": 7}).json()
        first_date = base_fc["forecast"][0]["date"]

        promo_fc = self.client.get(
            "/api/forecast",
            params={"menu_item": "ข้าวกะเพราไก่", "horizon_days": 7, "promo_dates": first_date},
        )
        self.assertEqual(promo_fc.status_code, 200)
        promo_body = promo_fc.json()
        self.assertTrue(promo_body["has_promotion_history"])
        self.assertEqual(promo_body["promo_dates"], [first_date])
        self.assertGreater(promo_body["forecast"][0]["predicted_units"], base_fc["forecast"][0]["predicted_units"])

        bad_date = self.client.get(
            "/api/forecast",
            params={"menu_item": "ข้าวกะเพราไก่", "promo_dates": "not-a-date"},
        )
        self.assertEqual(bad_date.status_code, 422)

        base_plan = self.client.get("/api/procurement/plan", params={"window_days": 3, "risk_mode": "balanced"}).json()
        promo_plan = self.client.get(
            "/api/procurement/plan",
            params={
                "window_days": 3,
                "risk_mode": "balanced",
                "promo_map": f'{{"ข้าวกะเพราไก่": ["{first_date}"]}}',
            },
        )
        self.assertEqual(promo_plan.status_code, 200)
        promo_plan_body = promo_plan.json()
        self.assertEqual(promo_plan_body["applied_promo_map"], {"ข้าวกะเพราไก่": [first_date]})

        base_basil = next(i for i in base_plan["items"] if i["name"] == "ใบกะเพรา")
        promo_basil = next(i for i in promo_plan_body["items"] if i["name"] == "ใบกะเพรา")
        self.assertGreater(promo_basil["required_quantity"], base_basil["required_quantity"])

        bad_map = self.client.get("/api/procurement/plan", params={"promo_map": "invalid-json"})
        self.assertEqual(bad_map.status_code, 422)

    def test_waste_analytics_endpoint_and_overview_summary(self) -> None:
        overview = self.client.get("/api/overview").json()
        self.assertIn("waste_summary", overview)
        self.assertTrue(overview["waste_summary"]["available"])
        self.assertEqual(overview["waste_summary"]["window"], "30")

        for window in ("30", "90", "all"):
            res = self.client.get("/api/analytics/waste", params={"days": window})
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertTrue(body["available"])
            self.assertEqual(body["window"], window)

        bad_window = self.client.get("/api/analytics/waste", params={"days": "7"})
        self.assertEqual(bad_window.status_code, 422)

        # Upload 3-column-only CSV -> analytics returns available=False cleanly
        minimal_csv = "date,menu_item,units_sold\n2026-01-01,ผัดไทย,25\n2026-01-02,ผัดไทย,30\n"
        upload = self.client.post(
            "/api/data/upload",
            files={"file": ("minimal.csv", minimal_csv.encode("utf-8"), "text/csv")},
        )
        self.assertEqual(upload.status_code, 200)
        res_empty = self.client.get("/api/analytics/waste", params={"days": "30"})
        self.assertEqual(res_empty.status_code, 200)
        self.assertFalse(res_empty.json()["available"])

    def test_upload_inventory_auto_clear_preserve_and_reset_modes(self) -> None:
        # 1) Uploading CSV from default sample state auto-clears sample ingredients & recipes
        first_upload = self.client.post(
            "/api/data/upload",
            files={"file": ("store_a.csv", _build_csv_bytes(100), "text/csv")},
        )
        self.assertEqual(first_upload.status_code, 200)
        self.assertTrue(first_upload.json()["inventory_cleared"])

        ings_after_first = self.client.get("/api/ingredients").json()
        self.assertFalse(ings_after_first["is_sample_recipes"])
        self.assertEqual(ings_after_first["ingredients"], [])

        # Add a custom ingredient and recipe for store A
        created = self.client.post("/api/ingredients", json={
            "name": "เส้นใหญ่",
            "category": "fresh",
            "base_unit": "กรัม",
            "stock_on_hand": 2000,
        })
        self.assertEqual(created.status_code, 201)
        ing_id = created.json()["ingredient"]["id"]
        self.client.put("/api/recipes/ผัดซีอิ๊ว", json={
            "items": [{"ingredient_id": ing_id, "quantity_per_dish": 150}],
        })

        # 2) Uploading updated sales with reset_inventory=false preserves custom inventory & recipes
        second_upload = self.client.post(
            "/api/data/upload",
            data={"reset_inventory": "false"},
            files={"file": ("store_a_v2.csv", _build_csv_bytes(105), "text/csv")},
        )
        self.assertEqual(second_upload.status_code, 200)
        self.assertFalse(second_upload.json()["inventory_cleared"])
        ings_after_second = self.client.get("/api/ingredients").json()
        self.assertEqual([item["name"] for item in ings_after_second["ingredients"]], ["เส้นใหญ่"])

        # 3) Uploading new store CSV with reset_inventory=true clears all custom ingredients & recipes
        third_upload = self.client.post(
            "/api/data/upload",
            data={"reset_inventory": "true"},
            files={"file": ("store_b.csv", _build_csv_bytes(100), "text/csv")},
        )
        self.assertEqual(third_upload.status_code, 200)
        self.assertTrue(third_upload.json()["inventory_cleared"])
        ings_after_third = self.client.get("/api/ingredients").json()
        self.assertFalse(ings_after_third["is_sample_recipes"])
        self.assertEqual(ings_after_third["ingredients"], [])
        recipes_after_third = self.client.get("/api/recipes").json()
        self.assertEqual(recipes_after_third["menus"][0]["items"], [])

    def test_daily_sales_entry_get_upsert_and_validation(self) -> None:
        initial = self.client.get("/api/sales/daily", params={"target_date": "2026-12-01"})
        self.assertEqual(initial.status_code, 200)
        init_body = initial.json()
        self.assertEqual(init_body["date"], "2026-12-01")
        self.assertGreaterEqual(len(init_body["entries"]), 3)
        latest_date = init_body["latest_date"]
        self.assertIsNotNone(latest_date)

        # Next day after latest_date -> insert new daily sales rows
        next_day = (date.fromisoformat(latest_date) + timedelta(days=1)).isoformat()
        save_res = self.client.post("/api/sales/daily", json={
            "date": next_day,
            "entries": [
                {
                    "menu_item": "ข้าวกะเพราไก่",
                    "units_sold": 42,
                    "units_prepared": 45,
                    "units_wasted": 3,
                    "promotion": True,
                },
                {
                    "menu_item": "เมนูใหม่ปิดร้าน",
                    "units_sold": 10,
                },
            ],
        })
        self.assertEqual(save_res.status_code, 200)
        save_body = save_res.json()
        self.assertEqual(save_body["inserted_count"], 2)
        self.assertEqual(save_body["updated_count"], 0)
        self.assertEqual(save_body["date_range"]["end"], next_day)

        # Re-read existing day (which already has unit_cost on sample) and update without overwriting unit_cost
        latest_existing = self.client.get("/api/sales/daily", params={"target_date": latest_date}).json()
        existing_entry = next(e for e in latest_existing["entries"] if e["menu_item"] == "ข้าวกะเพราไก่")
        self.assertTrue(existing_entry["exists"])
        orig_cost = existing_entry["unit_cost"]

        update_res = self.client.post("/api/sales/daily", json={
            "date": latest_date,
            "entries": [
                {
                    "menu_item": "ข้าวกะเพราไก่",
                    "units_sold": 50,
                    "units_prepared": 52,
                    "units_wasted": 2,
                    "promotion": False,
                },
            ],
        })
        self.assertEqual(update_res.status_code, 200)
        self.assertEqual(update_res.json()["updated_count"], 1)

        after_update = self.client.get("/api/sales/daily", params={"target_date": latest_date}).json()
        updated_entry = next(e for e in after_update["entries"] if e["menu_item"] == "ข้าวกะเพราไก่")
        self.assertEqual(updated_entry["units_sold"], 50.0)
        self.assertEqual(updated_entry["unit_cost"], orig_cost)

        # Validation failures (422)
        self.assertEqual(self.client.get("/api/sales/daily", params={"target_date": "bad-date"}).status_code, 422)
        self.assertEqual(self.client.post("/api/sales/daily", json={"date": next_day, "entries": []}).status_code, 422)
        self.assertEqual(self.client.post("/api/sales/daily", json={
            "date": next_day,
            "entries": [{"menu_item": "ผัดไทย", "units_sold": -1}],
        }).status_code, 422)
        self.assertEqual(self.client.post("/api/sales/daily", json={
            "date": next_day,
            "entries": [
                {"menu_item": "ผัดไทย", "units_sold": 5},
                {"menu_item": "ผัดไทย", "units_sold": 6},
            ],
        }).status_code, 422)

    def test_menu_batch_size_settings_and_restore_reset(self) -> None:
        settings_init = self.client.get("/api/menu-settings")
        self.assertEqual(settings_init.status_code, 200)
        self.assertEqual(settings_init.json()["batch_sizes"], {})

        bad_batch = self.client.patch("/api/menu-settings/แกงเขียวหวาน", json={"batch_size": 0})
        self.assertEqual(bad_batch.status_code, 422)

        ok_batch = self.client.patch("/api/menu-settings/แกงเขียวหวาน", json={"batch_size": 10})
        self.assertEqual(ok_batch.status_code, 200)
        self.assertEqual(ok_batch.json()["setting"]["batch_size"], 10)

        fc = self.client.get("/api/forecast", params={"menu_item": "แกงเขียวหวาน", "horizon_days": 7}).json()
        self.assertEqual(fc["batch_size"], 10)
        self.assertTrue(all(p["prep_units"] % 10 == 0 for p in fc["forecast"]))

        ov = self.client.get("/api/overview").json()
        curry_ov = next(m for m in ov["forecast_summary"] if m["menu_item"] == "แกงเขียวหวาน")
        self.assertEqual(curry_ov["batch_size"], 10)
        self.assertEqual(curry_ov["next_day_prep_units"] % 10, 0)

        recipes = self.client.get("/api/recipes").json()
        curry_rec = next(m for m in recipes["menus"] if m["menu_item"] == "แกงเขียวหวาน")
        self.assertEqual(curry_rec["batch_size"], 10)

        # restore-sample must reset batch_size settings
        self.client.post("/api/data/restore-sample")
        self.assertEqual(self.client.get("/api/menu-settings").json()["batch_sizes"], {})

    def test_csv_upload_append_mode_preserves_history_and_inventory(self) -> None:
        # Initial store upload (100 days starting 2026-01-01)
        first_res = self.client.post(
            "/api/data/upload",
            files={"file": ("store_main.csv", _build_csv_bytes(100), "text/csv")},
        )
        self.assertEqual(first_res.status_code, 200)
        self.client.post("/api/ingredients", json={
            "name": "คะน้า",
            "category": "fresh",
            "base_unit": "กรัม",
            "stock_on_hand": 500,
        })

        # Append overlapping day (2026-04-10, day index 99) + new day (2026-04-11)
        append_csv = (
            "date,menu_item,units_sold,units_prepared,units_wasted\n"
            "2026-04-10,ผัดซีอิ๊ว,99,100,1\n"
            "2026-04-11,ผัดซีอิ๊ว,40,42,2\n"
        ).encode("utf-8")
        append_res = self.client.post(
            "/api/data/upload",
            data={"mode": "append"},
            files={"file": ("closing_april.csv", append_csv, "text/csv")},
        )
        self.assertEqual(append_res.status_code, 200)
        append_body = append_res.json()
        self.assertEqual(append_body["mode"], "append")
        self.assertEqual(append_body["inserted_count"], 1)
        self.assertEqual(append_body["updated_count"], 1)
        self.assertEqual(append_body["row_count"], 101)
        self.assertFalse(append_body["inventory_cleared"])
        self.assertEqual(append_body["date_range"]["start"], "2026-01-01")
        self.assertEqual(append_body["date_range"]["end"], "2026-04-11")

        # Verify custom inventory survived append
        ings = self.client.get("/api/ingredients").json()["ingredients"]
        self.assertEqual([i["name"] for i in ings], ["คะน้า"])

        # Verify invalid upload mode rejected
        bad_mode = self.client.post(
            "/api/data/upload",
            data={"mode": "overwrite_all"},
            files={"file": ("bad.csv", append_csv, "text/csv")},
        )
        self.assertEqual(bad_mode.status_code, 422)


if __name__ == "__main__":
    unittest.main()
