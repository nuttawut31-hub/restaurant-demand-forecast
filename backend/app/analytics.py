from __future__ import annotations

from datetime import timedelta
from typing import Any

import pandas as pd

ALLOWED_WASTE_WINDOWS: dict[str, int | None] = {
    "30": 30,
    "90": 90,
    "all": None,
}

THAI_WEEKDAYS: tuple[tuple[str, str], ...] = (
    ("จ.", "วันจันทร์"),
    ("อ.", "วันอังคาร"),
    ("พ.", "วันพุธ"),
    ("พฤ.", "วันพฤหัสบดี"),
    ("ศ.", "วันศุกร์"),
    ("ส.", "วันเสาร์"),
    ("อา.", "วันอาทิตย์"),
)


def build_waste_summary(
    frame: pd.DataFrame,
    window: str = "30",
) -> dict[str, Any]:
    if window not in ALLOWED_WASTE_WINDOWS:
        raise ValueError("ช่วงเวลาวิเคราะห์ของเสียต้องเป็น 30, 90 หรือ all")
    window_days = ALLOWED_WASTE_WINDOWS[window]
    available_fields = set(frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"]))

    if frame.empty:
        return {
            "available": False,
            "window": window,
            "window_days": window_days,
            "date_range": None,
            "waste_source": "none",
            "has_prepared_data": False,
            "has_cost_data": False,
            "totals": None,
            "by_menu": [],
            "by_weekday": [],
            "highest_waste_weekday": None,
            "notes": ["ยังไม่มีข้อมูลยอดขายในระบบ"],
        }

    working = frame.copy()
    working["_dt"] = pd.to_datetime(working["date"])
    max_dt = working["_dt"].max()
    if window_days is not None:
        cutoff = max_dt - timedelta(days=window_days - 1)
        working = working[working["_dt"] >= cutoff].copy()

    date_range = {
        "start": working["_dt"].min().date().isoformat(),
        "end": working["_dt"].max().date().isoformat(),
    }

    has_wasted_col = (
        "units_wasted" in available_fields
        and "units_wasted" in working.columns
        and bool(working["units_wasted"].notna().any())
    )
    has_prepared_col = (
        "units_prepared" in available_fields
        and "units_prepared" in working.columns
        and bool(working["units_prepared"].notna().any())
    )
    has_cost_col = (
        "unit_cost" in available_fields
        and "unit_cost" in working.columns
        and bool(working["unit_cost"].notna().any())
    )

    notes: list[str] = []
    if has_wasted_col:
        waste_source = "units_wasted"
        working["_waste"] = pd.to_numeric(working["units_wasted"], errors="coerce")
    elif has_prepared_col:
        waste_source = "derived_from_prepared"
        prepared_num = pd.to_numeric(working["units_prepared"], errors="coerce")
        sold_num = pd.to_numeric(working["units_sold"], errors="coerce").fillna(0.0)
        working["_waste"] = (prepared_num - sold_num).clip(lower=0.0)
        notes.append("คำนวณของเสียโดยประมาณจาก (ยอดเตรียม − ยอดขาย) เนื่องจากไม่มีคอลัมน์ units_wasted")
    else:
        return {
            "available": False,
            "window": window,
            "window_days": window_days,
            "date_range": date_range,
            "waste_source": "none",
            "has_prepared_data": False,
            "has_cost_data": has_cost_col,
            "totals": None,
            "by_menu": [],
            "by_weekday": [],
            "highest_waste_weekday": None,
            "notes": ["ชุดข้อมูลนี้ไม่มีคอลัมน์บันทึกของเสีย (units_wasted หรือ units_prepared)"],
        }

    valid = working[working["_waste"].notna()].copy()
    if valid.empty:
        return {
            "available": False,
            "window": window,
            "window_days": window_days,
            "date_range": date_range,
            "waste_source": "none",
            "has_prepared_data": has_prepared_col,
            "has_cost_data": has_cost_col,
            "totals": None,
            "by_menu": [],
            "by_weekday": [],
            "highest_waste_weekday": None,
            "notes": ["ไม่พบตัวเลขบันทึกของเสียในช่วงเวลานี้"],
        }

    if has_prepared_col:
        valid["_prepared"] = pd.to_numeric(valid["units_prepared"], errors="coerce")
    else:
        valid["_prepared"] = float("nan")

    if has_cost_col:
        cost_num = pd.to_numeric(valid["unit_cost"], errors="coerce")
        valid["_waste_cost"] = valid["_waste"] * cost_num
        has_effective_cost = bool(valid["_waste_cost"].notna().any())
    else:
        valid["_waste_cost"] = float("nan")
        has_effective_cost = False

    if not has_effective_cost:
        notes.append("ไม่มีคอลัมน์ unit_cost ในไฟล์ จึงยังไม่แสดงมูลค่าความสูญเสียเป็นบาท")

    observed_days = int(valid["date"].nunique())
    total_wasted = float(valid["_waste"].sum())
    total_prepared = float(valid["_prepared"].sum()) if has_prepared_col and valid["_prepared"].notna().any() else None
    waste_rate_pct = (
        round((total_wasted / total_prepared) * 100.0, 1)
        if (total_prepared is not None and total_prepared > 0)
        else None
    )
    total_waste_cost = round(float(valid["_waste_cost"].sum()), 2) if has_effective_cost else None

    by_menu: list[dict[str, Any]] = []
    for menu_item, group in valid.groupby("menu_item", sort=True):
        menu_days = int(group["date"].nunique())
        menu_wasted = float(group["_waste"].sum())
        menu_prepared = (
            float(group["_prepared"].sum())
            if has_prepared_col and group["_prepared"].notna().any()
            else None
        )
        menu_rate = (
            round((menu_wasted / menu_prepared) * 100.0, 1)
            if (menu_prepared is not None and menu_prepared > 0)
            else None
        )
        menu_cost = (
            round(float(group["_waste_cost"].sum()), 2)
            if has_effective_cost and group["_waste_cost"].notna().any()
            else None
        )
        by_menu.append({
            "menu_item": str(menu_item),
            "total_wasted_units": round(menu_wasted, 1),
            "avg_daily_wasted_units": round(menu_wasted / menu_days, 1) if menu_days > 0 else 0.0,
            "total_prepared_units": round(menu_prepared, 1) if menu_prepared is not None else None,
            "waste_rate_pct": menu_rate,
            "total_waste_cost": menu_cost,
            "days_recorded": menu_days,
        })

    by_menu.sort(
        key=lambda row: (
            row["waste_rate_pct"] if row["waste_rate_pct"] is not None else -1.0,
            row["total_wasted_units"],
            row["menu_item"],
        ),
        reverse=True,
    )

    # Aggregate daily total waste first so weekday averages represent total kitchen waste per day
    daily_totals = valid.groupby("date", as_index=False).agg(
        _waste=("_waste", "sum"),
        _waste_cost=("_waste_cost", lambda s: s.sum(min_count=1)),
    )
    daily_totals["_weekday"] = pd.to_datetime(daily_totals["date"]).dt.weekday

    by_weekday: list[dict[str, Any]] = []
    for weekday_idx, (short_label, full_label) in enumerate(THAI_WEEKDAYS):
        w_rows = daily_totals[daily_totals["_weekday"] == weekday_idx]
        day_count = int(len(w_rows))
        w_total = float(w_rows["_waste"].sum()) if day_count > 0 else 0.0
        w_avg = round(w_total / day_count, 1) if day_count > 0 else 0.0
        w_cost = (
            round(float(w_rows["_waste_cost"].sum()), 2)
            if (has_effective_cost and day_count > 0 and w_rows["_waste_cost"].notna().any())
            else None
        )
        by_weekday.append({
            "weekday": weekday_idx,
            "label": short_label,
            "full_label": full_label,
            "days_count": day_count,
            "total_wasted_units": round(w_total, 1),
            "avg_wasted_units": w_avg,
            "total_waste_cost": w_cost,
        })

    nonzero_weekdays = [row for row in by_weekday if row["avg_wasted_units"] > 0]
    highest_waste_weekday = (
        max(nonzero_weekdays, key=lambda row: (row["avg_wasted_units"], row["total_wasted_units"]))
        if nonzero_weekdays
        else None
    )

    return {
        "available": True,
        "window": window,
        "window_days": window_days,
        "date_range": date_range,
        "waste_source": waste_source,
        "has_prepared_data": has_prepared_col and total_prepared is not None,
        "has_cost_data": has_effective_cost,
        "totals": {
            "total_wasted_units": round(total_wasted, 1),
            "avg_daily_wasted_units": round(total_wasted / observed_days, 1) if observed_days > 0 else 0.0,
            "total_prepared_units": round(total_prepared, 1) if total_prepared is not None else None,
            "waste_rate_pct": waste_rate_pct,
            "total_waste_cost": total_waste_cost,
            "observed_days": observed_days,
        },
        "by_menu": by_menu,
        "by_weekday": by_weekday,
        "highest_waste_weekday": highest_waste_weekday,
        "notes": notes,
    }
