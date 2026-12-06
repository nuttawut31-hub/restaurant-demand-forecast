from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import sqlite3
from pathlib import Path
from typing import Any, Iterator

import pandas as pd

from .data import (
    SAMPLE_INGREDIENTS,
    SAMPLE_RECIPES,
    frame_to_records,
    make_sample_frame,
    normalize_frame,
)

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "restaurant.sqlite"
SAMPLE_PATH = DB_PATH.parent / "sample_sales.csv"

_dataset_revision = 0


class StorageError(ValueError):
    pass


class NotFoundError(StorageError):
    pass


class ConflictError(StorageError):
    pass


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_dataset_revision() -> int:
    return _dataset_revision


def bump_dataset_revision() -> int:
    global _dataset_revision
    _dataset_revision += 1
    return _dataset_revision


def load_sample_frame() -> pd.DataFrame:
    if SAMPLE_PATH.exists():
        frame = pd.read_csv(SAMPLE_PATH, encoding="utf-8-sig")
        return normalize_frame(frame)[0]
    return make_sample_frame()


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _seed_sample_inventory_in_connection(connection: sqlite3.Connection) -> None:
    connection.execute("DELETE FROM recipe_items")
    connection.execute("DELETE FROM ingredients")
    id_by_name: dict[str, int] = {}
    for item in SAMPLE_INGREDIENTS:
        cursor = connection.execute("""
            INSERT INTO ingredients
            (name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days)
            VALUES (:name, :category, :base_unit, :stock_on_hand, :pack_size, :pack_label, :pack_cost, :shelf_life_days)
        """, item)
        id_by_name[str(item["name"])] = int(cursor.lastrowid)

    recipe_rows: list[tuple[str, int, float]] = []
    for menu_item, lines in SAMPLE_RECIPES.items():
        for ingredient_name, quantity in lines:
            recipe_rows.append((menu_item, id_by_name[ingredient_name], float(quantity)))
    connection.executemany("""
        INSERT INTO recipe_items (menu_item, ingredient_id, quantity_per_dish)
        VALUES (?, ?, ?)
    """, recipe_rows)
    connection.execute("""
        INSERT INTO inventory_meta (id, is_sample, updated_at)
        VALUES (1, 1, ?)
        ON CONFLICT(id) DO UPDATE SET is_sample = 1, updated_at = excluded.updated_at
    """, (_now_iso(),))


def _clear_inventory_in_connection(connection: sqlite3.Connection) -> None:
    connection.execute("DELETE FROM recipe_items")
    connection.execute("DELETE FROM ingredients")
    _mark_inventory_custom(connection)


def _mark_inventory_custom(connection: sqlite3.Connection) -> None:
    connection.execute("""
        INSERT INTO inventory_meta (id, is_sample, updated_at)
        VALUES (1, 0, ?)
        ON CONFLICT(id) DO UPDATE SET is_sample = 0, updated_at = excluded.updated_at
    """, (_now_iso(),))


def initialize() -> None:
    with connect() as connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS dataset_meta (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name TEXT NOT NULL,
                is_sample INTEGER NOT NULL,
                available_fields TEXT NOT NULL
            )
        """)
        connection.execute("""
            CREATE TABLE IF NOT EXISTS sales_records (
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
        connection.execute("""
            CREATE TABLE IF NOT EXISTS inventory_meta (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                is_sample INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL
            )
        """)
        connection.execute("""
            CREATE TABLE IF NOT EXISTS ingredients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                category TEXT NOT NULL CHECK (category IN ('fresh', 'dry')),
                base_unit TEXT NOT NULL,
                stock_on_hand REAL NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
                pack_size REAL CHECK (pack_size IS NULL OR pack_size > 0),
                pack_label TEXT,
                pack_cost REAL CHECK (pack_cost IS NULL OR pack_cost >= 0),
                shelf_life_days INTEGER CHECK (shelf_life_days IS NULL OR shelf_life_days >= 1)
            )
        """)
        connection.execute("""
            CREATE TABLE IF NOT EXISTS recipe_items (
                menu_item TEXT NOT NULL,
                ingredient_id INTEGER NOT NULL,
                quantity_per_dish REAL NOT NULL CHECK (quantity_per_dish > 0),
                PRIMARY KEY (menu_item, ingredient_id),
                FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
            )
        """)
        exists = connection.execute("SELECT 1 FROM dataset_meta WHERE id = 1").fetchone()
        if not exists:
            sample = load_sample_frame()
            _replace_in_connection(connection, frame_to_records(sample), "ร้านตัวอย่าง", True,
                                   sample.attrs.get("available_fields", []))
        inventory_exists = connection.execute("SELECT 1 FROM inventory_meta WHERE id = 1").fetchone()
        if not inventory_exists:
            _seed_sample_inventory_in_connection(connection)


def _replace_in_connection(connection: sqlite3.Connection, records: list[dict[str, Any]],
                           name: str, is_sample: bool, available_fields: list[str]) -> None:
    connection.execute("DELETE FROM sales_records")
    connection.executemany("""
        INSERT INTO sales_records
        (date, menu_item, units_sold, units_prepared, units_wasted, unit_cost, promotion)
        VALUES (:date, :menu_item, :units_sold, :units_prepared, :units_wasted, :unit_cost, :promotion)
    """, [{**record, "promotion": int(record["promotion"]) if record["promotion"] is not None else None}
          for record in records])
    connection.execute("""
        INSERT INTO dataset_meta (id, name, is_sample, available_fields)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,
            is_sample=excluded.is_sample, available_fields=excluded.available_fields
    """, (name, int(is_sample), json.dumps(available_fields, ensure_ascii=False)))


def replace_dataset(
    frame: pd.DataFrame,
    name: str,
    is_sample: bool = False,
    reset_inventory: bool = False,
) -> bool:
    """Replace active sales records and optionally reset ingredients and recipes.

    Automatically clears sample inventory when uploading a non-sample CSV so sample
    ingredients/recipes do not mix with a user's own dataset.
    """
    records = frame_to_records(frame)
    fields = frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"])
    inventory_cleared = False
    with connect() as connection:
        connection.execute("BEGIN")
        _replace_in_connection(connection, records, name, is_sample, fields)
        meta_row = connection.execute("SELECT is_sample FROM inventory_meta WHERE id = 1").fetchone()
        inventory_is_sample = bool(meta_row["is_sample"]) if meta_row is not None else False
        if reset_inventory or (not is_sample and inventory_is_sample):
            _clear_inventory_in_connection(connection)
            inventory_cleared = True
    bump_dataset_revision()
    return inventory_cleared


def restore_sample() -> tuple[pd.DataFrame, str]:
    """Reset sales, ingredients, stock, and recipes back to the sample restaurant."""
    frame = load_sample_frame()
    records = frame_to_records(frame)
    fields = frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"])
    with connect() as connection:
        connection.execute("BEGIN")
        _replace_in_connection(connection, records, "ร้านตัวอย่าง", True, fields)
        _seed_sample_inventory_in_connection(connection)
    bump_dataset_revision()
    return frame, "ร้านตัวอย่าง"


def load_active_dataset() -> tuple[pd.DataFrame, str, list[str], bool]:
    with connect() as connection:
        meta = connection.execute("SELECT name, available_fields, is_sample FROM dataset_meta WHERE id = 1").fetchone()
        rows = connection.execute("""
            SELECT date, menu_item, units_sold, units_prepared, units_wasted, unit_cost, promotion
            FROM sales_records ORDER BY date, menu_item
        """).fetchall()
    if meta is None or not rows:
        initialize()
        return load_active_dataset()
    frame = pd.DataFrame([dict(row) for row in rows])
    frame["promotion"] = frame["promotion"].map(lambda value: bool(value) if value is not None else False)
    available_fields = json.loads(meta["available_fields"])
    frame.attrs["available_fields"] = available_fields
    return frame, meta["name"], available_fields, bool(meta["is_sample"])


def _row_to_ingredient(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "category": str(row["category"]),
        "base_unit": str(row["base_unit"]),
        "stock_on_hand": float(row["stock_on_hand"]),
        "pack_size": float(row["pack_size"]) if row["pack_size"] is not None else None,
        "pack_label": str(row["pack_label"]) if row["pack_label"] is not None else None,
        "pack_cost": float(row["pack_cost"]) if row["pack_cost"] is not None else None,
        "shelf_life_days": int(row["shelf_life_days"]) if row["shelf_life_days"] is not None else None,
    }


def get_inventory_is_sample() -> bool:
    with connect() as connection:
        row = connection.execute("SELECT is_sample FROM inventory_meta WHERE id = 1").fetchone()
    if row is None:
        initialize()
        return get_inventory_is_sample()
    return bool(row["is_sample"])


def list_ingredients() -> tuple[list[dict[str, Any]], bool]:
    with connect() as connection:
        meta = connection.execute("SELECT is_sample FROM inventory_meta WHERE id = 1").fetchone()
        if meta is None:
            initialize()
            return list_ingredients()
        rows = connection.execute("""
            SELECT id, name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days
            FROM ingredients
            ORDER BY CASE category WHEN 'fresh' THEN 0 ELSE 1 END, name COLLATE NOCASE
        """).fetchall()
    return [_row_to_ingredient(row) for row in rows], bool(meta["is_sample"])


def create_ingredient(payload: dict[str, Any]) -> dict[str, Any]:
    with connect() as connection:
        try:
            cursor = connection.execute("""
                INSERT INTO ingredients
                (name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days)
                VALUES (:name, :category, :base_unit, :stock_on_hand, :pack_size, :pack_label, :pack_cost, :shelf_life_days)
            """, payload)
        except sqlite3.IntegrityError as exc:
            raise ConflictError(f"มีวัตถุดิบชื่อ '{payload['name']}' อยู่ในระบบแล้ว") from exc
        _mark_inventory_custom(connection)
        row = connection.execute("""
            SELECT id, name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days
            FROM ingredients WHERE id = ?
        """, (cursor.lastrowid,)).fetchone()
    assert row is not None
    return _row_to_ingredient(row)


def update_ingredient(ingredient_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    with connect() as connection:
        exists = connection.execute("SELECT 1 FROM ingredients WHERE id = ?", (ingredient_id,)).fetchone()
        if not exists:
            raise NotFoundError("ไม่พบวัตถุดิบที่ต้องการแก้ไข")
        try:
            connection.execute("""
                UPDATE ingredients
                SET name = :name,
                    category = :category,
                    base_unit = :base_unit,
                    stock_on_hand = :stock_on_hand,
                    pack_size = :pack_size,
                    pack_label = :pack_label,
                    pack_cost = :pack_cost,
                    shelf_life_days = :shelf_life_days
                WHERE id = :id
            """, {**payload, "id": ingredient_id})
        except sqlite3.IntegrityError as exc:
            raise ConflictError(f"มีวัตถุดิบชื่อ '{payload['name']}' อยู่ในระบบแล้ว") from exc
        _mark_inventory_custom(connection)
        row = connection.execute("""
            SELECT id, name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days
            FROM ingredients WHERE id = ?
        """, (ingredient_id,)).fetchone()
    assert row is not None
    return _row_to_ingredient(row)


def update_ingredient_stock(ingredient_id: int, stock_on_hand: float) -> dict[str, Any]:
    with connect() as connection:
        cursor = connection.execute(
            "UPDATE ingredients SET stock_on_hand = ? WHERE id = ?",
            (float(stock_on_hand), ingredient_id),
        )
        if cursor.rowcount == 0:
            raise NotFoundError("ไม่พบวัตถุดิบที่ต้องการอัปเดตสต็อก")
        _mark_inventory_custom(connection)
        row = connection.execute("""
            SELECT id, name, category, base_unit, stock_on_hand, pack_size, pack_label, pack_cost, shelf_life_days
            FROM ingredients WHERE id = ?
        """, (ingredient_id,)).fetchone()
    assert row is not None
    return _row_to_ingredient(row)


def delete_ingredient(ingredient_id: int) -> None:
    with connect() as connection:
        cursor = connection.execute("DELETE FROM ingredients WHERE id = ?", (ingredient_id,))
        if cursor.rowcount == 0:
            raise NotFoundError("ไม่พบวัตถุดิบที่ต้องการลบ")
        _mark_inventory_custom(connection)


def load_recipe_map() -> dict[str, list[dict[str, Any]]]:
    with connect() as connection:
        meta = connection.execute("SELECT is_sample FROM inventory_meta WHERE id = 1").fetchone()
        if meta is None:
            initialize()
            return load_recipe_map()
        rows = connection.execute("""
            SELECT r.menu_item, r.ingredient_id, r.quantity_per_dish, i.name AS ingredient_name, i.base_unit
            FROM recipe_items r
            JOIN ingredients i ON i.id = r.ingredient_id
            ORDER BY r.menu_item, i.name COLLATE NOCASE
        """).fetchall()
    recipe_map: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        recipe_map.setdefault(str(row["menu_item"]), []).append({
            "ingredient_id": int(row["ingredient_id"]),
            "ingredient_name": str(row["ingredient_name"]),
            "base_unit": str(row["base_unit"]),
            "quantity_per_dish": float(row["quantity_per_dish"]),
        })
    return recipe_map


def list_recipes(active_menu_items: list[str]) -> tuple[list[dict[str, Any]], bool]:
    recipe_map = load_recipe_map()
    is_sample = get_inventory_is_sample()
    active_set = set(active_menu_items)
    ordered_menus = sorted(active_set) + sorted(set(recipe_map.keys()) - active_set)
    menus = [
        {
            "menu_item": menu_item,
            "in_active_dataset": menu_item in active_set,
            "items": recipe_map.get(menu_item, []),
        }
        for menu_item in ordered_menus
    ]
    return menus, is_sample


def replace_menu_recipe(menu_item: str, items: list[dict[str, Any]]) -> dict[str, Any]:
    cleaned_menu = menu_item.strip()
    if not cleaned_menu:
        raise StorageError("กรุณาระบุชื่อเมนู")
    with connect() as connection:
        connection.execute("BEGIN")
        if items:
            requested_ids = [int(item["ingredient_id"]) for item in items]
            placeholders = ",".join("?" for _ in requested_ids)
            existing_rows = connection.execute(
                f"SELECT id FROM ingredients WHERE id IN ({placeholders})",
                requested_ids,
            ).fetchall()
            existing_ids = {int(row["id"]) for row in existing_rows}
            missing = [item_id for item_id in requested_ids if item_id not in existing_ids]
            if missing:
                raise NotFoundError("ไม่พบวัตถุดิบบางรายการในคลัง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง")

        connection.execute("DELETE FROM recipe_items WHERE menu_item = ?", (cleaned_menu,))
        if items:
            connection.executemany("""
                INSERT INTO recipe_items (menu_item, ingredient_id, quantity_per_dish)
                VALUES (?, ?, ?)
            """, [(cleaned_menu, int(item["ingredient_id"]), float(item["quantity_per_dish"])) for item in items])
        _mark_inventory_custom(connection)

        rows = connection.execute("""
            SELECT r.ingredient_id, r.quantity_per_dish, i.name AS ingredient_name, i.base_unit
            FROM recipe_items r
            JOIN ingredients i ON i.id = r.ingredient_id
            WHERE r.menu_item = ?
            ORDER BY i.name COLLATE NOCASE
        """, (cleaned_menu,)).fetchall()

    return {
        "menu_item": cleaned_menu,
        "items": [
            {
                "ingredient_id": int(row["ingredient_id"]),
                "ingredient_name": str(row["ingredient_name"]),
                "base_unit": str(row["base_unit"]),
                "quantity_per_dish": float(row["quantity_per_dish"]),
            }
            for row in rows
        ],
    }
