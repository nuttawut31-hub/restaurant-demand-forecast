from __future__ import annotations

from datetime import date
import unittest

import pandas as pd

from app.data import DataValidationError, frame_to_records, make_sample_frame, parse_csv_bytes


class DataModuleTest(unittest.TestCase):
    def test_parse_csv_aggregates_duplicates_and_parses_promotions(self) -> None:
        csv_text = "\n".join([
            " Date , Menu_Item , Units_Sold , units_prepared , units_wasted , unit_cost , promotion ",
            "2026-01-01, ข้าวกะเพราไก่ ,10,12,2,20.0,0",
            "2026-01-01,ข้าวกะเพราไก่,5,6,1,24.0,มี",
            "2026-01-03,ข้าวกะเพราไก่,18,20,2,22.0,yes",
            "2026-01-04,ข้าวมันไก่,12,,,18.5,false",
        ])
        frame, warnings = parse_csv_bytes(csv_text.encode("utf-8-sig"))

        self.assertEqual(len(frame), 3)
        jan1 = frame[(frame["date"] == "2026-01-01") & (frame["menu_item"] == "ข้าวกะเพราไก่")].iloc[0]
        self.assertEqual(float(jan1["units_sold"]), 15.0)
        self.assertEqual(float(jan1["units_prepared"]), 18.0)
        self.assertEqual(float(jan1["units_wasted"]), 3.0)
        self.assertAlmostEqual(float(jan1["unit_cost"]), 22.0)
        self.assertTrue(bool(jan1["promotion"]))

        jan3 = frame[(frame["date"] == "2026-01-03") & (frame["menu_item"] == "ข้าวกะเพราไก่")].iloc[0]
        self.assertTrue(bool(jan3["promotion"]))

        jan4 = frame[(frame["date"] == "2026-01-04") & (frame["menu_item"] == "ข้าวมันไก่")].iloc[0]
        self.assertFalse(bool(jan4["promotion"]))
        self.assertTrue(pd.isna(jan4["units_prepared"]))
        self.assertTrue(pd.isna(jan4["units_wasted"]))

        # Gap on 2026-01-02 for ข้าวกะเพราไก่ should produce missing-day zero warning
        self.assertTrue(any("นับเป็นยอดขาย 0" in warning for warning in warnings))

    def test_parse_csv_with_only_required_columns_warns_optional_fields(self) -> None:
        csv_text = "date,menu_item,units_sold\n2026-01-01,ผัดไทย,25\n2026-01-02,ผัดไทย,30\n"
        frame, warnings = parse_csv_bytes(csv_text.encode("utf-8"))

        self.assertEqual(frame.attrs["available_fields"], ["date", "menu_item", "units_sold"])
        self.assertEqual(len(warnings), 4)
        records = frame_to_records(frame)
        self.assertEqual(len(records), 2)
        self.assertIsNone(records[0]["units_prepared"])
        self.assertIsNone(records[0]["units_wasted"])
        self.assertIsNone(records[0]["unit_cost"])
        self.assertIsNone(records[0]["promotion"])

    def test_rejects_malformed_csv_payloads(self) -> None:
        invalid_cases = [
            (b"\xff\xfe\x00invalid", "อ่าน CSV ไม่ได้"),
            ("date,menu_item,units_sold\n".encode("utf-8"), "ไฟล์ไม่มีข้อมูล"),
            ("date,menu_item\n2026-01-01,ผัดไทย\n".encode("utf-8"), "ขาดคอลัมน์ที่จำเป็น"),
            ("date,menu_item,units_sold\nnot-a-date,ผัดไทย,10\n".encode("utf-8"), "รูปแบบวันที่ไม่ถูกต้อง"),
            ("date,menu_item,units_sold\n2026-01-01,   ,10\n".encode("utf-8"), "ชื่อเมนูต้องไม่เว้นว่าง"),
            ("date,menu_item,units_sold\n2026-01-01,ผัดไทย,-5\n".encode("utf-8"), "ยอดขายต้องเป็นตัวเลขตั้งแต่ 0"),
            (
                "date,menu_item,units_sold,units_wasted\n2026-01-01,ผัดไทย,10,-1\n".encode("utf-8"),
                "units_wasted ต้องเป็นตัวเลขตั้งแต่ 0",
            ),
            (
                "date,menu_item,units_sold,units_prepared\n2026-01-01,ผัดไทย,10,-2\n".encode("utf-8"),
                "units_prepared ต้องเป็นตัวเลขตั้งแต่ 0",
            ),
        ]
        for payload, expected_fragment in invalid_cases:
            with self.subTest(expected=expected_fragment):
                with self.assertRaises(DataValidationError) as ctx:
                    parse_csv_bytes(payload)
                self.assertIn(expected_fragment, str(ctx.exception))

    def test_make_sample_frame_is_repeatable_and_complete(self) -> None:
        frame = make_sample_frame(end_date=date(2026, 6, 30))
        self.assertEqual(len(frame), 540 * 3)
        self.assertEqual(frame["date"].max(), "2026-06-30")
        self.assertTrue((frame["units_sold"] >= 0).all())
        self.assertTrue(frame["promotion"].any())


if __name__ == "__main__":
    unittest.main()
