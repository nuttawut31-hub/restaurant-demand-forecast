from __future__ import annotations

from datetime import date as dt_date
import math
from typing import Literal

from pydantic import BaseModel, field_validator, model_validator


def _check_finite(value: float | None, label: str) -> float | None:
    if value is not None and not math.isfinite(value):
        raise ValueError(f"{label}ต้องเป็นตัวเลขที่ถูกต้อง")
    return value


class IngredientPayload(BaseModel):
    name: str
    category: Literal["fresh", "dry"]
    base_unit: str
    stock_on_hand: float = 0.0
    pack_size: float | None = None
    pack_label: str | None = None
    pack_cost: float | None = None
    shelf_life_days: int | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("กรุณาระบุชื่อวัตถุดิบ")
        if len(cleaned) > 80:
            raise ValueError("ชื่อวัตถุดิบต้องไม่เกิน 80 ตัวอักษร")
        return cleaned

    @field_validator("base_unit")
    @classmethod
    def validate_base_unit(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("กรุณาระบุหน่วยฐาน เช่น กรัม มล. ฟอง")
        if len(cleaned) > 24:
            raise ValueError("หน่วยฐานต้องไม่เกิน 24 ตัวอักษร")
        return cleaned

    @field_validator("pack_label")
    @classmethod
    def validate_pack_label(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) > 40:
            raise ValueError("ชื่อหน่วยแพ็กต้องไม่เกิน 40 ตัวอักษร")
        return cleaned

    @field_validator("stock_on_hand")
    @classmethod
    def validate_stock(cls, value: float) -> float:
        _check_finite(value, "สต็อกคงเหลือ")
        if value < 0:
            raise ValueError("สต็อกคงเหลือต้องไม่ติดลบ")
        return float(value)

    @field_validator("pack_size")
    @classmethod
    def validate_pack_size(cls, value: float | None) -> float | None:
        _check_finite(value, "ขนาดแพ็ก")
        if value is not None and value <= 0:
            raise ValueError("ขนาดแพ็กต้องมากกว่า 0")
        return float(value) if value is not None else None

    @field_validator("pack_cost")
    @classmethod
    def validate_pack_cost(cls, value: float | None) -> float | None:
        _check_finite(value, "ราคาต่อแพ็ก")
        if value is not None and value < 0:
            raise ValueError("ราคาต่อแพ็กต้องไม่ติดลบ")
        return float(value) if value is not None else None

    @field_validator("shelf_life_days")
    @classmethod
    def validate_shelf_life(cls, value: int | None) -> int | None:
        if value is not None and value < 1:
            raise ValueError("อายุการเก็บต้องตั้งแต่ 1 วันขึ้นไป")
        return value

    @model_validator(mode="after")
    def validate_pack_consistency(self) -> "IngredientPayload":
        if self.pack_cost is not None and self.pack_size is None:
            raise ValueError("หากระบุราคาต่อแพ็ก กรุณาระบุขนาดแพ็กด้วย")
        return self


class StockUpdatePayload(BaseModel):
    stock_on_hand: float

    @field_validator("stock_on_hand")
    @classmethod
    def validate_stock(cls, value: float) -> float:
        _check_finite(value, "สต็อกคงเหลือ")
        if value < 0:
            raise ValueError("สต็อกคงเหลือต้องไม่ติดลบ")
        return float(value)


class RecipeLinePayload(BaseModel):
    ingredient_id: int
    quantity_per_dish: float

    @field_validator("ingredient_id")
    @classmethod
    def validate_ingredient_id(cls, value: int) -> int:
        if value < 1:
            raise ValueError("รหัสวัตถุดิบไม่ถูกต้อง")
        return value

    @field_validator("quantity_per_dish")
    @classmethod
    def validate_quantity(cls, value: float) -> float:
        _check_finite(value, "ปริมาณต่อจาน")
        if value <= 0:
            raise ValueError("ปริมาณวัตถุดิบต่อจานต้องมากกว่า 0")
        return float(value)


class RecipeUpdatePayload(BaseModel):
    items: list[RecipeLinePayload]

    @model_validator(mode="after")
    def validate_unique_ingredients(self) -> "RecipeUpdatePayload":
        seen: set[int] = set()
        for item in self.items:
            if item.ingredient_id in seen:
                raise ValueError("มีวัตถุดิบซ้ำกันในสูตรเดียวกัน กรุณารวมเป็นรายการเดียว")
            seen.add(item.ingredient_id)
        return self


class DailySalesEntryPayload(BaseModel):
    menu_item: str
    units_sold: float
    units_prepared: float | None = None
    units_wasted: float | None = None
    unit_cost: float | None = None
    promotion: bool = False

    @field_validator("menu_item")
    @classmethod
    def validate_menu_item(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("กรุณาระบุชื่อเมนู")
        if len(cleaned) > 80:
            raise ValueError("ชื่อเมนูต้องไม่เกิน 80 ตัวอักษร")
        return cleaned

    @field_validator("units_sold")
    @classmethod
    def validate_units_sold(cls, value: float) -> float:
        _check_finite(value, "จำนวนที่ขายได้")
        if value < 0:
            raise ValueError("จำนวนที่ขายได้ต้องไม่ติดลบ")
        return float(value)

    @field_validator("units_prepared")
    @classmethod
    def validate_units_prepared(cls, value: float | None) -> float | None:
        _check_finite(value, "จำนวนที่เตรียม")
        if value is not None and value < 0:
            raise ValueError("จำนวนที่เตรียมต้องไม่ติดลบ")
        return float(value) if value is not None else None

    @field_validator("units_wasted")
    @classmethod
    def validate_units_wasted(cls, value: float | None) -> float | None:
        _check_finite(value, "จำนวนที่เหลือหรือทิ้ง")
        if value is not None and value < 0:
            raise ValueError("จำนวนที่เหลือหรือทิ้งต้องไม่ติดลบ")
        return float(value) if value is not None else None

    @field_validator("unit_cost")
    @classmethod
    def validate_unit_cost(cls, value: float | None) -> float | None:
        _check_finite(value, "ต้นทุนต่อหน่วย")
        if value is not None and value < 0:
            raise ValueError("ต้นทุนต่อหน่วยต้องไม่ติดลบ")
        return float(value) if value is not None else None


class DailySalesPayload(BaseModel):
    date: str
    entries: list[DailySalesEntryPayload]

    @field_validator("date")
    @classmethod
    def validate_date(cls, value: str) -> str:
        cleaned = value.strip()
        try:
            return dt_date.fromisoformat(cleaned).isoformat()
        except ValueError as exc:
            raise ValueError("รูปแบบวันที่ไม่ถูกต้อง กรุณาใช้ YYYY-MM-DD") from exc

    @model_validator(mode="after")
    def validate_entries(self) -> "DailySalesPayload":
        if not self.entries:
            raise ValueError("กรุณากรอกยอดขายอย่างน้อย 1 เมนู")
        seen: set[str] = set()
        for entry in self.entries:
            normalized = entry.menu_item.strip().lower()
            if normalized in seen:
                raise ValueError("มีชื่อเมนูซ้ำกันในวันเดียวกัน กรุณาตรวจสอบอีกครั้ง")
            seen.add(normalized)
        return self


class MenuBatchSizePayload(BaseModel):
    batch_size: int

    @field_validator("batch_size")
    @classmethod
    def validate_batch_size(cls, value: int) -> int:
        if value < 1 or value > 500:
            raise ValueError("ขนาดชุดเตรียมขั้นต่ำต้องอยู่ระหว่าง 1 ถึง 500 จาน")
        return int(value)
