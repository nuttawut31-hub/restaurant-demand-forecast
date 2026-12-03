from __future__ import annotations

from datetime import date
from io import BytesIO
from typing import Any

import numpy as np
import pandas as pd

REQUIRED_COLUMNS = ("date", "menu_item", "units_sold")
OPTIONAL_COLUMNS = ("units_prepared", "units_wasted", "unit_cost", "promotion")
MENU = (
    ("ข้าวกะเพราไก่", 34, (0.88, 0.94, 1.16, 1.10, 1.02, 1.22, 1.18), 1.2),
    ("ข้าวมันไก่", 27, (0.92, 0.98, 1.08, 1.05, 1.00, 1.20, 1.14), 0.6),
    ("แกงเขียวหวาน", 19, (0.90, 0.93, 1.11, 1.07, 1.00, 1.23, 1.15), 0.4),
)


class DataValidationError(ValueError):
    pass


def make_sample_frame(end_date: date | None = None) -> pd.DataFrame:
    """Create repeatable daily sample data for one illustrative restaurant."""
    anchor = end_date or date.today()
    dates = pd.date_range(end=anchor, periods=540, freq="D")
    rows: list[dict[str, Any]] = []

    for item_index, (label, base, weekday_factors, slope) in enumerate(MENU):
        for index, timestamp in enumerate(dates):
            weekday_factor = weekday_factors[timestamp.weekday()]
            slow_trend = 1.0 + slope * index / len(dates) / 100
            seasonal = 1.0 + 0.07 * np.sin(2 * np.pi * index / 90 + item_index)
            noise = 1.0 + 0.10 * np.sin(index * 1.71 + item_index * 2.3) + 0.04 * np.cos(index * 0.43)
            promotion = int(index > 0 and (index + item_index * 5) % 47 in (0, 1))
            sold = max(0, int(round(base * weekday_factor * slow_trend * seasonal * noise * (1.25 if promotion else 1.0))))
            prepared = sold + 2 + (3 if (index + item_index) % 5 == 0 else 0)
            rows.append({
                "date": timestamp.date().isoformat(),
                "menu_item": label,
                "units_sold": sold,
                "units_prepared": prepared,
                "units_wasted": prepared - sold,
                "unit_cost": round((18 + item_index * 3) * (1 + index / len(dates) / 80), 2),
                "promotion": promotion,
            })
    return normalize_frame(pd.DataFrame(rows))[0]


def parse_csv_bytes(payload: bytes) -> tuple[pd.DataFrame, list[str]]:
    try:
        frame = pd.read_csv(BytesIO(payload), encoding="utf-8-sig")
    except (UnicodeDecodeError, pd.errors.ParserError) as exc:
        raise DataValidationError("อ่าน CSV ไม่ได้ กรุณาบันทึกเป็น UTF-8 แล้วลองใหม่") from exc
    return normalize_frame(frame)


def normalize_frame(frame: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    if frame.empty:
        raise DataValidationError("ไฟล์ไม่มีข้อมูล")
    normalized_columns = {str(column).strip().lower(): column for column in frame.columns}
    missing = [column for column in REQUIRED_COLUMNS if column not in normalized_columns]
    if missing:
        raise DataValidationError(f"ขาดคอลัมน์ที่จำเป็น: {', '.join(missing)}")

    result = pd.DataFrame()
    result["date"] = pd.to_datetime(frame[normalized_columns["date"]], errors="coerce").dt.date
    result["menu_item"] = frame[normalized_columns["menu_item"]].astype("string").str.strip()
    result["units_sold"] = pd.to_numeric(frame[normalized_columns["units_sold"]], errors="coerce")
    if result["date"].isna().any():
        raise DataValidationError("มีวันที่ว่างหรือรูปแบบวันที่ไม่ถูกต้อง")
    if result["menu_item"].isna().any() or result["menu_item"].eq("").any():
        raise DataValidationError("ชื่อเมนูต้องไม่เว้นว่าง")
    if result["units_sold"].isna().any() or (result["units_sold"] < 0).any():
        raise DataValidationError("ยอดขายต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป")

    warnings: list[str] = []
    present_optional: list[str] = []
    for column in OPTIONAL_COLUMNS:
        original = normalized_columns.get(column)
        if original is None:
            warnings.append(f"ไม่มีคอลัมน์ {column}")
            result[column] = np.nan if column != "promotion" else False
            continue
        present_optional.append(column)
        values = frame[original]
        if column == "promotion":
            truthy = values.astype("string").str.strip().str.lower().isin(("1", "true", "yes", "y", "มี"))
            result[column] = truthy.fillna(False).astype(bool)
        else:
            numeric = pd.to_numeric(values, errors="coerce")
            if column in ("units_prepared", "units_wasted") and (numeric.dropna() < 0).any():
                raise DataValidationError(f"{column} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป")
            result[column] = numeric

    aggregations: dict[str, Any] = {
        "units_sold": "sum",
        "units_prepared": lambda values: values.sum(min_count=1),
        "units_wasted": lambda values: values.sum(min_count=1),
        "unit_cost": "mean",
        "promotion": "max",
    }
    result = result.groupby(["date", "menu_item"], as_index=False, sort=True).agg(aggregations)
    result = result.sort_values(["date", "menu_item"]).reset_index(drop=True)
    result["date"] = result["date"].map(lambda value: value.isoformat())
    for _, item_rows in result.groupby("menu_item"):
        item_dates = pd.to_datetime(item_rows["date"])
        expected_days = (item_dates.max() - item_dates.min()).days + 1
        if item_dates.nunique() < expected_days and not any("นับเป็นยอดขาย 0" in warning for warning in warnings):
            warnings.append("วันของเมนูที่ไม่มีแถวข้อมูลจะถูกนับเป็นยอดขาย 0")
            break
    result.attrs["available_fields"] = list(REQUIRED_COLUMNS) + present_optional
    result.attrs["source_row_count"] = int(len(frame))
    return result, warnings


def frame_to_records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    available = set(frame.attrs.get("available_fields", REQUIRED_COLUMNS))
    records: list[dict[str, Any]] = []
    for row in frame.to_dict(orient="records"):
        record: dict[str, Any] = {
            "date": str(row["date"]),
            "menu_item": str(row["menu_item"]),
            "units_sold": float(row["units_sold"]),
        }
        for column in OPTIONAL_COLUMNS:
            value = row.get(column)
            if column not in available or pd.isna(value):
                record[column] = None
            elif column == "promotion":
                record[column] = bool(value)
            else:
                record[column] = float(value)
        records.append(record)
    return records
