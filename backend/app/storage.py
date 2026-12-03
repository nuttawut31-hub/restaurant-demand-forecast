from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

import pandas as pd

from .data import frame_to_records, make_sample_frame, normalize_frame

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "restaurant.sqlite"
SAMPLE_PATH = DB_PATH.parent / "sample_sales.csv"


def load_sample_frame() -> pd.DataFrame:
    if SAMPLE_PATH.exists():
        frame = pd.read_csv(SAMPLE_PATH, encoding="utf-8-sig")
        return normalize_frame(frame)[0]
    return make_sample_frame()


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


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
        exists = connection.execute("SELECT 1 FROM dataset_meta WHERE id = 1").fetchone()
        if not exists:
            sample = load_sample_frame()
            _replace_in_connection(connection, frame_to_records(sample), "ร้านตัวอย่าง", True,
                                   sample.attrs.get("available_fields", []))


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


def replace_dataset(frame: pd.DataFrame, name: str, is_sample: bool = False) -> None:
    records = frame_to_records(frame)
    fields = frame.attrs.get("available_fields", ["date", "menu_item", "units_sold"])
    with connect() as connection:
        connection.execute("BEGIN")
        _replace_in_connection(connection, records, name, is_sample, fields)


def restore_sample() -> tuple[pd.DataFrame, str]:
    frame = load_sample_frame()
    replace_dataset(frame, "ร้านตัวอย่าง", True)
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
