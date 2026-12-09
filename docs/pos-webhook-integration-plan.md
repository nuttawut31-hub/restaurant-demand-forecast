# แผนอนาคต (v0.6+): เชื่อมต่อ Webhook / API ซิงก์ยอดขายอัตโนมัติจาก POS ภายนอก

> [!NOTE]
> **สถานะเอกสาร:** แผนสถาปัตยกรรมสำหรับเฟส **v0.6+** (ต่อยอดหลังจากปิด **`NUT-8`** ใน v0.4 และ **`NUT-14`** ใน v0.5 แล้ว)  
> เอกสารนี้อธิบายขอบเขตงาน (Scope), สถาปัตยกรรม, สัญญาข้อมูล (Schema & Payload Contract), และข้อจำกัดในการเชื่อมต่อระบบ POS ภายนอกเข้ากับ **ครัวพอดี (Restaurant Demand Forecast)**

---

## 1. บทสรุปและเป้าหมาย (Goal & Context)

ในเวอร์ชัน v0.3–v0.3.1 ระบบรับข้อมูลยอดขายทางเดียวคือการอัปโหลดไฟล์ CSV ทั้งก้อนเข้าตาราง `sales_records` ซึ่งไม่เหมาะกับการใช้งานจริงหลังปิดร้านทุกคืน ต่อมาใน v0.4 (`NUT-8`) ได้ออกแบบแกนกลาง `upsert_daily_sales()` เพื่อรองรับการบันทึกยอดขายรายวัน (Upsert ตามคีย์ `(date, menu_item)`) และการนำเข้า CSV แบบต่อเพิ่ม

เอกสารนี้วางแผนขั้นถัดไปสำหรับ **v0.6+**: เปิดช่องทาง **ซิงก์ยอดขายอัตโนมัติจากระบบ POS ภายนอก** (ทั้งแบบ **Webhook Push** และ **Scheduled API Pull**) ให้ไหลเข้าสู่แกน `upsert_daily_sales()` เดียวกัน โดย **ไม่ต้องรื้อตาราง `sales_records` หรือแกนโมเดล `HistGradientBoostingRegressor`** ที่มีอยู่เดิม

### เป้าหมายหลัก
1. ลดภาระการกรอกยอดขายปิดร้านหรือ Export/Import CSV ด้วยมือสำหรับร้านที่ใช้ระบบ POS อยู่แล้ว
2. ป้องกันข้อมูลซ้ำ ข้อมูลขาดช่วง หรือชื่อเมนู POS แตกเป็นหลายรายการจนทำลายคุณภาพโมเดลพยากรณ์และสูตรอาหาร (BOM)
3. แยกสถาปัตยกรรมเป็นส่วนต่อขยาย (Additive Extension) ที่ไม่กระทบการทำงานแบบ Local-first สำหรับร้านที่ไม่ได้ต่อ POS

---

## 2. สถาปัตยกรรมและลำดับการไหลของข้อมูล (Architecture & Data Flow)

```mermaid
flowchart TD
  PosPush["POS รองรับ Webhook (Push)"] -->|"POST /api/integrations/pos/sales-sync"| AuthGate["Auth & Idempotency Gate (API Key + HMAC-SHA256 + event_id)"]
  PosPull["POS มีเฉพาะ REST API (Pull เช่น Loyverse)"] -->|"Scheduled Pull หลังปิดวัน"| Connector["POS Connector Adapter"]
  Connector --> Mapper["Menu / SKU Mapping (pos_menu_mappings)"]
  AuthGate --> Mapper
  Mapper -->|"จับคู่เมนูสำเร็จ"| Aggregator["Business Day Aggregator (รองรับร้านปิดข้ามคืน)"]
  Mapper -.->|"พบเมนูใหม่ยังไม่เคยจับคู่"| UnmappedQueue["Unmapped Items Queue (แจ้งเตือนใน UI)"]
  Aggregator --> Upsert["upsert_daily_sales() -> SQLite sales_records"]
  Upsert --> CacheInvalidation["clear_forecast_cache() + bump_dataset_revision()"]
  Upsert --> SyncLog["บันทึกสถานะลง pos_sync_events"]
```

### หลักการทำงานสำคัญ
- **End-of-Day Summary Sync (ไม่ฝึกโมเดลต่อ 1 บิล):** ระบบรับยอดสรุปรายวัน/รายกะเข้า `sales_records` ด้วย `ON CONFLICT(date, menu_item) DO UPDATE` แล้วค่อยล้าง Forecast Cache (`clear_forecast_cache()` + `bump_dataset_revision()`) เมื่อการซิงก์ระดับวันเสร็จสมบูรณ์ เพื่อไม่ให้ CPU ค้างจากการฝึกโมเดลซ้ำระหว่างชั่วโมงขายจริง
- **Idempotency First:** ทุก Event ที่เข้ามาต้องมี `idempotency_key` (เช่น `store-01:2026-12-05:close`) เพื่อป้องกันการบวกยอดซ้ำเมื่อ POS ภายนอกยิง Webhook Retry

---

## 3. ขอบเขตงาน (Scope)

### 3.1 สิ่งที่รวมในขอบเขต (In Scope)

| เฟสย่อย | ขอบเขตงาน | รายละเอียดความสามารถ |
|---|---|---|
| **Phase A: Generic Webhook Push API** | ช่องทางรับยอดขายมาตรฐานกลาง | - เปิด Endpoint `POST /api/integrations/pos/sales-sync` รับ JSON ยอดขายสรุปรายวัน<br>- ตรวจสอบสิทธิ์ด้วย `X-API-Key` + ลายเซ็น `HMAC-SHA256` (`X-Signature-256`) และ `X-Timestamp` (กัน Replay Attack เกิน 5 นาที)<br>- ตรวจสอบ `idempotency_key` ใน `pos_sync_events` (ถ้าซ้ำคืน `200 OK` พร้อมสถานะ `"duplicate_ignored"` โดยไม่เขียนทับซ้ำโดยไม่จำเป็น หรืออัปเดตเฉพาะเมื่อ `payload_hash` เปลี่ยนตามโหมดปิดรอบ) |
| **Phase B: Menu / SKU Mapping & Normalization** | แปลงชื่อเมนู POS → เมนูหลักในครัวพอดี | - ตาราง `pos_menu_mappings` แปลง `external_item_id` / `external_name` (เช่น `"กะเพราไก่ พิเศษไข่ดาว"`) เป็น `menu_item` หลัก (`"ข้าวกะเพราไก่"`)<br>- รองรับ `unit_multiplier` (เช่น เซตอาหารคู่ = `2` จาน) และ `ignore_flag` (ข้ามรายการท็อปปิ้ง/น้ำดื่ม/ค่าส่งที่ไม่ต้องพยากรณ์)<br>- **Unmapped Items Queue:** หากพบเมนูใหม่จาก POS ที่ยังไม่เคยจับคู่ ระบบจะยังบันทึกเมนูที่จับคู่ได้ตามปกติ และเก็บเมนูใหม่ไว้ในคิวแจ้งเตือนให้เจ้าของร้านกดจับคู่ผ่านหน้าเว็บใน 1 คลิก |
| **Phase C: Pull Connectors & Sync Monitoring UI** | ดึงข้อมูลอัตโนมัติ + หน้าจอมอนิเตอร์ | - Adapter กลาง (`PosConnector`) สำหรับ POS ที่มี REST API แต่ไม่มี Webhook โดยเริ่มจาก **Loyverse POS** (Open REST API)<br>- ตั้งเวลาซิงก์อัตโนมัติหลังเวลาปิดวัน (`business_day_cutoff_hour` เช่น `04:00 น.`) และมีปุ่ม **"ซิงก์ตอนนี้"** / **"ทดสอบ Webhook"**<br>- หน้า **Sync Logs** แสดงสถานะ (`success` / `partial` / `failed`), เวลาซิงก์ล่าสุด, จำนวนแถวที่อัปเดต, และรายการเมนูรอจับคู่ |

### 3.2 สิ่งที่อยู่นอกขอบเขต (Out of Scope)

> [!WARNING]
> รายการต่อไปนี้ **ไม่รวมอยู่ในขอบเขตงาน v0.6+** เพื่อรักษาความเรียบง่ายและโฟกัสของผลิตภัณฑ์ **ครัวพอดี**

1. **ไม่ทำ Real-time Order Stream / Kitchen Display System (KDS):** ครัวพอดีเป็นระบบวางแผนเตรียมอาหารและจัดซื้อล่วงหน้า ไม่ใช่ระบบรับออเดอร์สดรายโต๊ะ
2. **ไม่ทำ Two-way Sync กลับไปแก้ไขระบบ POS ภายนอก:** ไม่แก้ราคา เปิด-ปิดเมนู หรือตัดสต็อกกลับเข้าไปในฐานข้อมูลของ POS ต้นทาง
3. **ไม่ทำระบบบัญชี ภาษี และกระทบยอดการเงิน (Payment / VAT Reconciliation):** ไม่เก็บข้อมูลวิธีชำระเงิน (เงินสด / QR / บัตรเครดิต), VAT, Service Charge หรือค่า GP เดลิเวอรี
4. **ไม่ทำ Web Scraping / Reverse-engineering:** ไม่ดึงข้อมูลจากระบบ POS ปิดที่ไม่มี Official API หรือ Official Webhook (เสี่ยงผิดเงื่อนไขการให้บริการและพังเมื่อหน้าเว็บ POS เปลี่ยน)
5. **ไม่รองรับ Multi-branch Enterprise ERP เต็มรูปแบบใน v0.6:** โครงสร้าง v0.6 ยังยึด 1 ร้านต่อ 1 อินสแตนซ์ (หากขยายหลายสาขาในอนาคตต้องเพิ่มคอลัมน์ `branch_id` ในทุกตารางหลัก)

---

## 4. โครงสร้างข้อมูลและสัญญาการเชื่อมต่อ (Additive Schema & Contract)

### 4.1 ตาราง SQLite เพิ่มเติม (Additive Migration — ไม่กระทบตารางเดิม)

```sql
CREATE TABLE IF NOT EXISTS pos_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,                 -- 'generic_webhook' | 'loyverse'
    display_name TEXT NOT NULL,
    api_key_hash TEXT,
    webhook_secret_enc TEXT,
    access_token_enc TEXT,
    business_day_cutoff_hour INTEGER NOT NULL DEFAULT 4 CHECK (business_day_cutoff_hour BETWEEN 0 AND 23),
    is_active INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pos_menu_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id INTEGER NOT NULL,
    external_item_id TEXT NOT NULL,
    external_name TEXT NOT NULL,
    menu_item TEXT,                         -- NULL เมื่อยังไม่จับคู่หรือ ignore_flag = 1
    unit_multiplier REAL NOT NULL DEFAULT 1.0 CHECK (unit_multiplier > 0),
    ignore_flag INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    UNIQUE (connection_id, external_item_id),
    FOREIGN KEY (connection_id) REFERENCES pos_connections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pos_sync_events (
    idempotency_key TEXT PRIMARY KEY,
    connection_id INTEGER NOT NULL,
    business_date TEXT NOT NULL,            -- YYYY-MM-DD
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed', 'duplicate_ignored')),
    synced_rows INTEGER NOT NULL DEFAULT 0,
    unmapped_items TEXT NOT NULL DEFAULT '[]',
    error_detail TEXT,
    received_at TEXT NOT NULL,
    FOREIGN KEY (connection_id) REFERENCES pos_connections(id) ON DELETE CASCADE
);
```

### 4.2 ตัวอย่างสัญญาข้อมูล Webhook (`POST /api/integrations/pos/sales-sync`)

**Headers ที่ต้องส่ง:**
- `Content-Type: application/json`
- `X-API-Key: <connection_api_key>`
- `X-Timestamp: <unix_epoch_seconds>`
- `X-Signature-256: sha256=<hmac_hex_of_timestamp_dot_raw_body>`

**Request Body:**
```json
{
  "idempotency_key": "pos-main-2026-12-05-eod-v1",
  "business_date": "2026-12-05",
  "items": [
    {
      "external_item_id": "SKU-001",
      "external_name": "กะเพราไก่ ราดข้าว",
      "units_sold": 38,
      "promotion": false,
      "unit_cost": 18.5
    },
    {
      "external_item_id": "SKU-999",
      "external_name": "ข้าวเปล่าเพิ่ม",
      "units_sold": 12
    }
  ]
}
```

**Response (`200 OK`):**
```json
{
  "status": "partial",
  "business_date": "2026-12-05",
  "upserted_menus": ["ข้าวกะเพราไก่"],
  "unmapped_items": [
    { "external_item_id": "SKU-999", "external_name": "ข้าวเปล่าเพิ่ม", "units_sold": 12 }
  ]
}
```

---

## 5. ข้อจำกัดและความเสี่ยงสำคัญ (Limitations, Risks & Mitigations)

| ด้าน | ข้อจำกัด / ความเสี่ยง | แนวทางรับมือ (Mitigation) |
|---|---|---|
| **1. เครือข่าย (Localhost vs Public HTTPS)** | ปัจจุบันครัวพอดีรันบน `127.0.0.1:8000` ในเครื่องร้าน ซึ่ง **POS Cloud ภายนอกไม่สามารถยิง Webhook เข้ามาที่ `localhost` ได้** | - ต้อง Deploy ขึ้น Cloud ที่มี Public HTTPS (ต่อยอดจาก `NUT-14` Docker/Env) หรือใช้ Tunnel ที่ปลอดภัย (เช่น Cloudflare Tunnel)<br>- หากร้านใช้งานแบบ Offline/Local เท่านั้น ให้ใช้โหมด **Pull Adapter** (เครื่องร้านเป็นฝ่ายดึงออก) |
| **2. ระบบนิเวศ POS ในไทย** | POS ร้านอาหารรายใหญ่ในไทยหลายเจ้า (เช่น Wongnai POS, FoodStory, Ocha) **จำกัด Webhook/API เฉพาะระดับ Enterprise/Partner** ไม่เปิดให้ร้านรายย่อยทั่วไป | - วางลำดับผลิตภัณฑ์ให้ใช้งานได้ทันทีตั้งแต่ v0.4 (`บันทึกปิดร้านผ่านเว็บ + CSV Append`)<br>- เชื่อมต่อตรงใน v0.6 เริ่มจาก Generic Webhook และ POS ที่เปิด API สาธารณะ (เช่น Loyverse) ก่อนเจรจา Partner POS |
| **3. ช่องว่างข้อมูลจาก POS (Data Gaps)** | POS ภายนอกส่วนใหญ่ส่งเฉพาะยอดขาย (`units_sold`) แต่ **ไม่มี `units_prepared` และ `units_wasted`** ทำให้การ์ดวิเคราะห์ของเสีย (`NUT-6`) ไม่มีข้อมูลใหม่จาก POS | - หากร้านต้องการวิเคราะห์ของเสีย พนักงานยังต้องกรอก `ของเหลือ/ทิ้ง` เพิ่มในหน้าปิดร้านรายวัน หรือใช้ค่าประมาณจากยอดเตรียม |
| **4. เมนูแตกย่อย / ท็อปปิ้ง (Variants & Modifiers)** | POS มักแยก `"กะเพราไก่ ธรรมดา"` / `"พิเศษ"` / `"ไข่ดาว"` ทำให้ข้อมูลแต่ละชื่อไม่ถึง `MIN_HISTORY_DAYS = 90` และไม่ตรงกับสูตร BOM | - บังคับผ่าน `pos_menu_mappings` เพื่อยุบรวม Variant กลับเป็นเมนูหลัก หรือตั้ง `ignore_flag` สำหรับรายการเสริม |
| **5. บิลยกเลิก (Void/Refund) และร้านปิดข้ามคืน** | การรับข้อมูลสดรายบิลเสี่ยงยอดคลาดเคลื่อนเมื่อมี Void ย้อนหลัง และร้านที่เปิดถึงตี 2 มีบิลของวันขายเดียวกันข้ามไปวันปฏิทินใหม่ | - ใช้รูปแบบ **End-of-Day Upsert** ให้ POS ส่งยอดสุทธิทั้งวันมาทับวันเดิมได้<br>- กำหนด `business_day_cutoff_hour` (ค่าเริ่มต้น `04:00 น.`) เพื่อจัดกลุ่มยอดขายเข้าวันทำการเดียวกัน |
| **6. ความพร้อมใช้งานฐานข้อมูล SQLite** | SQLite เหมาะกับการใช้งาน 1 ร้านต่อ 1 อินสแตนซ์ ไม่เหมาะกับการรับ Webhook พร้อมกันสูง ๆ แบบ Multi-tenant SaaS | - ใช้ WAL Mode + Retry Lock สำหรับ 1 ร้าน; หากยกระดับเป็น SaaS หลายร้านพร้อมกัน ต้องย้ายไป PostgreSQL + Job Queue และเข้ารหัส Secrets ด้วย KMS/Vault |
| **7. การคำนวณโมเดล (ML Cache)** | การฝึก `HistGradientBoostingRegressor` ใหม่ทุกครั้งที่รับ HTTP Request จะกิน CPU และช้าลงเมื่อมีหลายเมนู | - ล้าง `clear_forecast_cache()` เฉพาะเมื่อสรุปยอดระดับวันเปลี่ยน และคำนวณพยากรณ์แบบ Lazy หรือ Background Job หลังปิดรอบ |

---

## 6. เงื่อนไขก่อนเริ่มพัฒนาและแผนการทดสอบ (Prerequisites & Verification)

### เงื่อนไขที่ต้องเสร็จก่อนเริ่ม v0.6
1. **`NUT-8` (v0.4):** มีฟังก์ชัน `upsert_daily_sales()` และระบบจัดการวันขาย/ข้อมูลต่อเนื่องใน `storage.py` แล้ว
2. **`NUT-14` (v0.5):** รองรับ Environment Variables (`CORS_ORIGINS`, `DB_PATH`, `POS_SECRET_ENCRYPTION_KEY`) และ Docker Deployment พร้อม Reverse Proxy HTTPS

### แนวทางทดสอบเมื่อเริ่มลงมือพัฒนา
- **Security & Auth Tests:** ทดสอบปฏิเสธ Request ที่ `X-API-Key` ผิด, ลายเซ็น `HMAC-SHA256` ไม่ตรง (`401`), หรือ `X-Timestamp` เก่าเกิน 5 นาที (`401`)
- **Idempotency Tests:** ยิง Payload ที่มี `idempotency_key` เดิมซ้ำ 2 ครั้ง ต้องไม่เพิ่มแถวซ้ำและคงยอด `units_sold` ถูกต้อง
- **Mapping & Unmapped Queue Tests:** ทดสอบการคูณ `unit_multiplier`, การข้าม `ignore_flag`, และการแยกเมนูที่ยังไม่จับคู่เข้า `unmapped_items` โดยไม่ทำให้เมนูปกติพัง
- **End-of-Day Cutoff & Cache Tests:** ทดสอบการแปลงเวลา 01:30 น. เข้าวันทำการก่อนหน้า และการล้าง Forecast Cache หลังซิงก์สำเร็จ
