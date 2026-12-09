from __future__ import annotations

import csv
from io import StringIO
from math import ceil
from typing import Any

import pandas as pd

from .forecast import forecast_all_menus, round_up_to_batch

ALLOWED_WINDOWS = (1, 3, 7)
ALLOWED_RISK_MODES = ("lean", "balanced", "safe")

RISK_MODE_LABELS = {
    "lean": "ประหยัด",
    "balanced": "สมดุล",
    "safe": "กันของขาด",
}

CATEGORY_LABELS = {
    "fresh": "ของสด",
    "dry": "ของแห้ง/เครื่องปรุง",
}


def target_dishes_for_point(point: dict[str, Any], risk_mode: str, batch_size: int = 1) -> int:
    predicted = float(point["predicted_units"])
    upper = float(point["upper_units"])
    if risk_mode == "lean":
        demand = predicted
    elif risk_mode == "balanced":
        demand = (predicted + upper) / 2.0
    elif risk_mode == "safe":
        demand = upper
    else:
        raise ValueError(f"Unsupported risk_mode: {risk_mode}")
    return round_up_to_batch(demand, batch_size)


def _pack_math(
    shortfall: float,
    pack_size: float | None,
    pack_cost: float | None,
) -> tuple[int | None, float, float | None]:
    if shortfall <= 0:
        packs = 0 if pack_size is not None else None
        cost = 0.0 if pack_cost is not None else None
        return packs, 0.0, cost
    if pack_size is not None and pack_size > 0:
        packs = int(ceil(shortfall / pack_size))
        order_qty = round(packs * pack_size, 2)
        cost = round(packs * pack_cost, 2) if pack_cost is not None else None
        return packs, order_qty, cost
    return None, round(shortfall, 2), None


def format_quantity_th(amount: float, base_unit: str) -> str:
    value = float(amount)
    unit = base_unit.strip()
    if unit == "กรัม" and value >= 1000:
        value = value / 1000.0
        unit = "กก."
    elif unit == "มล." and value >= 1000:
        value = value / 1000.0
        unit = "ลิตร"
    if abs(value - round(value)) < 1e-6:
        formatted = f"{int(round(value)):,}"
    else:
        formatted = f"{value:,.2f}".rstrip("0").rstrip(".")
    return f"{formatted} {unit}"


def build_procurement_plan(
    frame: pd.DataFrame,
    ingredients: list[dict[str, Any]],
    recipe_map: dict[str, list[dict[str, Any]]],
    window_days: int = 3,
    risk_mode: str = "balanced",
    is_sample_sales: bool = True,
    is_sample_recipes: bool = True,
    revision: int | None = None,
    promo_dates: set[str] | None = None,
    promo_map: dict[str, set[str]] | None = None,
    batch_sizes: dict[str, int] | None = None,
) -> dict[str, Any]:
    if window_days not in ALLOWED_WINDOWS:
        raise ValueError("รอบจัดซื้อต้องเป็น 1, 3 หรือ 7 วัน")
    if risk_mode not in ALLOWED_RISK_MODES:
        raise ValueError("โหมดความเสี่ยงต้องเป็น lean, balanced หรือ safe")

    forecasts = forecast_all_menus(
        frame,
        7,
        revision=revision,
        promo_dates=promo_dates,
        promo_map=promo_map,
        batch_sizes=batch_sizes,
    )
    active_menus = sorted(frame["menu_item"].unique().tolist())

    menus_without_recipe: list[str] = []
    menus_insufficient_history: list[str] = []
    menu_demands: list[dict[str, Any]] = []
    window_dates: list[str] = []

    daily_usage: dict[int, list[float]] = {int(ing["id"]): [0.0] * window_days for ing in ingredients}
    breakdown_by_ingredient: dict[int, list[dict[str, Any]]] = {int(ing["id"]): [] for ing in ingredients}

    for menu_item in active_menus:
        result = forecasts[menu_item]
        points = result["forecast"][:window_days]
        recipe_lines = recipe_map.get(menu_item, [])
        has_forecast = bool(points)
        has_recipe = bool(recipe_lines)

        if has_forecast and not window_dates:
            window_dates = [point["date"] for point in points]
        if not has_forecast:
            menus_insufficient_history.append(menu_item)
        if not has_recipe:
            menus_without_recipe.append(menu_item)

        menu_batch_size = max(1, int((batch_sizes or {}).get(menu_item, 1)))
        daily_dishes = [
            {
                "date": point["date"],
                "dishes": target_dishes_for_point(point, risk_mode, batch_size=menu_batch_size),
                "promotion": bool(point.get("promotion", False)),
            }
            for point in points
        ]
        total_dishes = sum(entry["dishes"] for entry in daily_dishes)

        menu_demands.append({
            "menu_item": menu_item,
            "batch_size": menu_batch_size,
            "total_dishes": total_dishes if has_forecast else None,
            "daily_dishes": daily_dishes,
            "has_recipe": has_recipe,
            "has_forecast": has_forecast,
            "limitation": result["limitations"][0] if (not has_forecast and result["limitations"]) else None,
        })

        if has_forecast and has_recipe:
            for line in recipe_lines:
                ing_id = int(line["ingredient_id"])
                if ing_id not in daily_usage:
                    continue
                qty_per_dish = float(line["quantity_per_dish"])
                for day_idx, entry in enumerate(daily_dishes):
                    daily_usage[ing_id][day_idx] += entry["dishes"] * qty_per_dish
                total_for_menu = round(total_dishes * qty_per_dish, 2)
                if total_for_menu > 0:
                    breakdown_by_ingredient[ing_id].append({
                        "menu_item": menu_item,
                        "dishes": total_dishes,
                        "quantity_per_dish": qty_per_dish,
                        "total_quantity": total_for_menu,
                    })

    planned_items: list[dict[str, Any]] = []
    items_to_order_count = 0
    estimated_total_cost = 0.0
    has_any_cost = False
    items_missing_cost_count = 0
    perishability_alert_count = 0

    for ing in ingredients:
        ing_id = int(ing["id"])
        per_day = daily_usage[ing_id]
        required_qty = round(sum(per_day), 2)
        stock = float(ing["stock_on_hand"])
        shortfall = round(max(0.0, required_qty - stock), 2)
        pack_size = ing["pack_size"]
        pack_cost = ing["pack_cost"]
        packs_to_buy, order_qty, est_cost = _pack_math(shortfall, pack_size, pack_cost)

        if required_qty <= 0:
            status = "unused"
        elif shortfall > 0:
            status = "order"
            items_to_order_count += 1
            if est_cost is not None:
                estimated_total_cost += est_cost
                has_any_cost = True
            else:
                items_missing_cost_count += 1
        else:
            status = "ok"

        shelf_life = ing["shelf_life_days"]
        perishability_alert: dict[str, Any] | None = None
        if shelf_life is not None and window_days > shelf_life and required_qty > 0:
            first_batch_days = int(shelf_life)
            first_batch_required = round(sum(per_day[:first_batch_days]), 2)
            first_batch_shortfall = round(max(0.0, first_batch_required - stock), 2)
            fb_packs, fb_order_qty, fb_cost = _pack_math(first_batch_shortfall, pack_size, pack_cost)
            perishability_alert = {
                "shelf_life_days": first_batch_days,
                "first_batch_required": first_batch_required,
                "first_batch_shortfall": first_batch_shortfall,
                "first_batch_packs": fb_packs,
                "first_batch_order_quantity": fb_order_qty,
                "first_batch_estimated_cost": fb_cost,
            }
            perishability_alert_count += 1

        planned_items.append({
            "ingredient_id": ing_id,
            "name": ing["name"],
            "category": ing["category"],
            "base_unit": ing["base_unit"],
            "stock_on_hand": stock,
            "pack_size": pack_size,
            "pack_label": ing["pack_label"],
            "pack_cost": pack_cost,
            "shelf_life_days": shelf_life,
            "required_quantity": required_qty,
            "shortfall_quantity": shortfall,
            "packs_to_buy": packs_to_buy,
            "order_quantity": order_qty,
            "estimated_cost": est_cost,
            "status": status,
            "perishability_alert": perishability_alert,
            "breakdown": sorted(breakdown_by_ingredient[ing_id], key=lambda row: row["total_quantity"], reverse=True),
        })

    status_rank = {"order": 0, "ok": 1, "unused": 2}
    category_rank = {"fresh": 0, "dry": 1}
    planned_items.sort(
        key=lambda row: (status_rank[row["status"]], category_rank[row["category"]], row["name"].lower())
    )

    included_menus_count = sum(1 for item in menu_demands if item["has_forecast"] and item["has_recipe"])
    applied_promo_map: dict[str, list[str]] = {}
    for demand in menu_demands:
        promo_days = [day["date"] for day in demand["daily_dishes"] if day.get("promotion")]
        if promo_days:
            applied_promo_map[demand["menu_item"]] = promo_days

    return {
        "window_days": window_days,
        "risk_mode": risk_mode,
        "date_range": {"start": window_dates[0], "end": window_dates[-1]} if window_dates else None,
        "is_sample_sales": is_sample_sales,
        "is_sample_recipes": is_sample_recipes,
        "applied_promo_map": applied_promo_map,
        "summary": {
            "items_to_order_count": items_to_order_count,
            "total_ingredients_count": len(ingredients),
            "included_menus_count": included_menus_count,
            "active_menus_count": len(active_menus),
            "estimated_total_cost": round(estimated_total_cost, 2) if (has_any_cost or items_to_order_count == 0) else None,
            "items_missing_cost_count": items_missing_cost_count,
            "perishability_alert_count": perishability_alert_count,
        },
        "menu_demands": menu_demands,
        "items": planned_items,
        "warnings": {
            "menus_without_recipe": menus_without_recipe,
            "menus_insufficient_history": menus_insufficient_history,
        },
    }


def build_procurement_summary(
    frame: pd.DataFrame,
    ingredients: list[dict[str, Any]],
    recipe_map: dict[str, list[dict[str, Any]]],
    is_sample_sales: bool = True,
    is_sample_recipes: bool = True,
    revision: int | None = None,
    window_days: int = 3,
    risk_mode: str = "balanced",
    batch_sizes: dict[str, int] | None = None,
) -> dict[str, Any]:
    plan = build_procurement_plan(
        frame,
        ingredients,
        recipe_map,
        window_days=window_days,
        risk_mode=risk_mode,
        is_sample_sales=is_sample_sales,
        is_sample_recipes=is_sample_recipes,
        revision=revision,
        batch_sizes=batch_sizes,
    )
    summary = plan["summary"]
    return {
        "window_days": window_days,
        "risk_mode": risk_mode,
        "items_to_order_count": summary["items_to_order_count"],
        "total_ingredients_count": summary["total_ingredients_count"],
        "estimated_total_cost": summary["estimated_total_cost"],
        "items_missing_cost_count": summary["items_missing_cost_count"],
        "perishability_alert_count": summary["perishability_alert_count"],
        "menus_without_recipe_count": len(plan["warnings"]["menus_without_recipe"]),
        "is_sample_recipes": is_sample_recipes,
    }


def render_plan_csv(plan: dict[str, Any]) -> bytes:
    buffer = StringIO()
    writer = csv.writer(buffer)
    writer.writerow([
        "วัตถุดิบ",
        "หมวด",
        "สถานะ",
        "ปริมาณต้องใช้",
        "สต็อกคงเหลือ",
        "ปริมาณต้องซื้อเพิ่ม",
        "จำนวนแพ็กที่แนะนำ",
        "หน่วยแพ็ก",
        "งบประมาณโดยประมาณ (บาท)",
        "หมายเหตุของสด",
    ])
    status_labels = {"order": "ต้องสั่งซื้อ", "ok": "สต็อกพอใช้", "unused": "ไม่ได้ใช้ในรอบนี้"}
    for item in plan["items"]:
        if item["status"] == "unused":
            continue
        alert = item["perishability_alert"]
        note = ""
        if alert:
            if alert["first_batch_shortfall"] <= 0:
                note = f"อายุเก็บ {alert['shelf_life_days']} วัน — สต็อกที่มีพอสำหรับ {alert['shelf_life_days']} วันแรกแล้ว"
            else:
                first_qty = format_quantity_th(alert["first_batch_order_quantity"], item["base_unit"])
                pack_hint = ""
                if alert["first_batch_packs"] is not None:
                    label = item["pack_label"] or "แพ็ก"
                    pack_hint = f" ({alert['first_batch_packs']} {label})"
                note = f"อายุเก็บ {alert['shelf_life_days']} วัน — แนะนำแบ่งซื้อรอบแรก {alert['shelf_life_days']} วัน = {first_qty}{pack_hint}"

        pack_count = item["packs_to_buy"] if item["packs_to_buy"] is not None else ""
        pack_label = (item["pack_label"] or "แพ็ก") if item["pack_size"] is not None else ""
        cost_str = f"{item['estimated_cost']:.2f}" if item["estimated_cost"] is not None else ""
        writer.writerow([
            item["name"],
            CATEGORY_LABELS.get(item["category"], item["category"]),
            status_labels[item["status"]],
            format_quantity_th(item["required_quantity"], item["base_unit"]),
            format_quantity_th(item["stock_on_hand"], item["base_unit"]),
            format_quantity_th(item["shortfall_quantity"], item["base_unit"]) if item["shortfall_quantity"] > 0 else "0",
            pack_count,
            pack_label,
            cost_str,
            note,
        ])
    return buffer.getvalue().encode("utf-8-sig")
