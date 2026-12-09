import { useRef, useState } from "react";
import { API_ROOT, type Overview, type UploadMode } from "../api/client";

type Props = {
  overview: Overview;
  busy: boolean;
  onUpload: (
    file: File,
    resetInventory: boolean,
    mode: UploadMode,
  ) => Promise<void>;
  onRestore: () => Promise<void>;
  onOpenDailySales: () => void;
};

const schema = [
  { name: "date", required: true, detail: "วันที่ขาย รูปแบบ YYYY-MM-DD" },
  { name: "menu_item", required: true, detail: "ชื่อเมนู" },
  { name: "units_sold", required: true, detail: "จำนวนที่ขายได้" },
  { name: "units_prepared", required: false, detail: "จำนวนที่เตรียม" },
  { name: "units_wasted", required: false, detail: "จำนวนที่เหลือหรือทิ้ง" },
  { name: "unit_cost", required: false, detail: "ต้นทุนต่อหน่วย" },
  { name: "promotion", required: false, detail: "มีโปรโมชันหรือไม่" },
];

export function DataModelPage({
  overview,
  busy,
  onUpload,
  onRestore,
  onOpenDailySales,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [resetInventory, setResetInventory] = useState(false);
  const [selectedMode, setSelectedMode] = useState<UploadMode | null>(null);
  const effectiveMode: UploadMode =
    selectedMode ?? (overview.is_sample ? "replace" : "append");
  const hasCustomInventory =
    overview.procurement_summary?.is_sample_recipes === false;

  async function accept(file?: File) {
    if (!file) return;
    await onUpload(
      file,
      effectiveMode === "replace" ? resetInventory : false,
      effectiveMode,
    );
    setResetInventory(false);
    setSelectedMode(null);
    if (input.current) input.current.value = "";
  }

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <p className="eyebrow">ข้อมูลและโมเดล</p>
          <h1>รู้ว่าระบบใช้ข้อมูลอะไร</h1>
          <p className="subheading">
            ตรวจสอบชุดข้อมูล อัปโหลดไฟล์ยอดขาย หรือกลับไปใช้ข้อมูลตัวอย่าง
          </p>
        </div>
        <span
          className={
            "dataset-pill " + (overview.is_sample ? "is-sample" : "is-uploaded")
          }
        >
          <span className="status-dot" />
          {overview.is_sample
            ? "ข้อมูลจำลอง"
            : "ชุดข้อมูล: " + overview.active_dataset}
        </span>
      </section>

      <section className="data-status">
        <div className="data-status-symbol">▤</div>
        <div className="data-status-main">
          <p className="eyebrow">ชุดข้อมูลที่ใช้อยู่</p>
          <h2>{overview.active_dataset}</h2>
          <p>
            {overview.row_count.toLocaleString("th-TH")} แถว ·{" "}
            {new Intl.DateTimeFormat("th-TH", {
              day: "numeric",
              month: "short",
              year: "numeric",
            }).format(new Date(overview.date_range.start + "T00:00:00"))}{" "}
            –{" "}
            {new Intl.DateTimeFormat("th-TH", {
              day: "numeric",
              month: "short",
              year: "numeric",
            }).format(new Date(overview.date_range.end + "T00:00:00"))}
          </p>
        </div>
        <div className="data-status-actions">
          <button
            type="button"
            className="button-primary"
            onClick={onOpenDailySales}
            disabled={busy}
          >
            + บันทึกยอดขายรายวัน
          </button>
          {(!overview.is_sample ||
            overview.procurement_summary?.is_sample_recipes === false) && (
            <button
              className="button-secondary"
              onClick={onRestore}
              disabled={busy}
            >
              {busy ? "กำลังคืนข้อมูล..." : "คืนค่าข้อมูลตัวอย่าง"}
            </button>
          )}
        </div>
      </section>

      <div className="data-grid">
        <section className="data-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">นำเข้าข้อมูล</p>
              <h2>ใช้ไฟล์ยอดขายของคุณ</h2>
            </div>
          </div>
          <div
            className={"dropzone " + (dragging ? "is-dragging" : "")}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void accept(event.dataTransfer.files[0]).catch(() => undefined);
            }}
          >
            <div className="upload-symbol">↑</div>
            <strong>วางไฟล์ CSV ที่นี่</strong>
            <span>หรือเลือกไฟล์จากอุปกรณ์ของคุณ · สูงสุด 5 MB</span>
            <button
              className="button-primary"
              type="button"
              onClick={() => input.current?.click()}
              disabled={busy}
            >
              {busy ? "กำลังประมวลผล..." : "เลือกไฟล์"}
            </button>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(event) =>
                void accept(event.target.files?.[0]).catch(() => undefined)
              }
            />
          </div>
          <div className="upload-mode-box">
            <span className="control-label">รูปแบบการนำเข้าไฟล์</span>
            <div
              className="segmented-pills upload-mode-pills"
              role="group"
              aria-label="รูปแบบการนำเข้า CSV"
            >
              <button
                type="button"
                className={
                  "seg-pill " + (effectiveMode === "append" ? "is-active" : "")
                }
                aria-pressed={effectiveMode === "append"}
                disabled={busy}
                onClick={() => setSelectedMode("append")}
              >
                เพิ่มต่อจากเดิม (Append)
              </button>
              <button
                type="button"
                className={
                  "seg-pill " + (effectiveMode === "replace" ? "is-active" : "")
                }
                aria-pressed={effectiveMode === "replace"}
                disabled={busy}
                onClick={() => setSelectedMode("replace")}
              >
                แทนที่ชุดข้อมูลทั้งหมด (Replace)
              </button>
            </div>
            <p className="upload-mode-hint">
              {effectiveMode === "append"
                ? "เก็บยอดขายเดิม สูตรอาหาร และสต็อกคงเหลือไว้ แล้วผสานวัน/เมนูใหม่เข้าไป (วันที่และเมนูที่ซ้ำจะอัปเดตด้วยค่าจากไฟล์ใหม่)"
                : "ลบยอดขายชุดเก่าทั้งหมดแล้วใช้ข้อมูลจากไฟล์นี้เป็นชุดหลัก"}
            </p>
            {overview.is_sample && effectiveMode === "append" && (
              <div className="upload-sample-warn" role="alert">
                คำเตือน: ขณะนี้ระบบกำลังใช้ข้อมูลจำลอง (ร้านตัวอย่าง) หากเลือกโหมดเพิ่มต่อจากเดิม ยอดขายจริงจะถูกนำไปรวมกับข้อมูลจำลอง แนะนำให้เลือก "แทนที่ชุดข้อมูลทั้งหมด (Replace)" สำหรับการอัปโหลดครั้งแรก
              </div>
            )}
          </div>
          {effectiveMode === "replace" &&
            (hasCustomInventory ? (
              <label className="upload-reset-option">
                <input
                  type="checkbox"
                  checked={resetInventory}
                  disabled={busy}
                  onChange={(event) => setResetInventory(event.target.checked)}
                />
                <span>
                  ล้างสูตรอาหารและวัตถุดิบเดิมทั้งหมด
                  (ใช้เมื่อเปลี่ยนชุดข้อมูลร้านใหม่)
                </span>
              </label>
            ) : (
              <p className="upload-auto-clear-note">
                เมื่ออัปโหลดไฟล์ใหม่แบบแทนที่ทั้งหมด
                ระบบจะล้างสูตรและวัตถุดิบตัวอย่างออกให้อัตโนมัติ
              </p>
            ))}
          <a
            className="sample-download"
            href={API_ROOT + "/api/data/sample.csv"}
          >
            ดาวน์โหลด CSV ตัวอย่าง
          </a>
          <p className="data-storage-note">
            ระบบเก็บข้อมูลที่อัปโหลดไว้ในเครื่องนี้ จนกว่าจะเปลี่ยนชุดข้อมูล
          </p>
        </section>

        <section className="data-section schema-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">รูปแบบไฟล์</p>
              <h2>คอลัมน์ที่รองรับ</h2>
            </div>
          </div>
          <div className="schema-list">
            {schema.map((column) => (
              <div className="schema-row" key={column.name}>
                <div>
                  <code>{column.name}</code>
                  <span>{column.detail}</span>
                </div>
                <em className={column.required ? "required-mark" : ""}>
                  {column.required ? "จำเป็น" : "เสริม"}
                </em>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="method-section">
        <div className="method-heading">
          <span className="method-mark">≈</span>
          <div>
            <p className="eyebrow">วิธีคาดการณ์</p>
            <h2>เรียนรู้จากวันในสัปดาห์และยอดขายก่อนหน้า</h2>
          </div>
        </div>
        <div className="method-columns">
          <p>
            โมเดลใช้จำนวนขายย้อนหลัง วันในสัปดาห์ แนวโน้ม
            และค่าเฉลี่ยช่วงล่าสุดเพื่อประมาณยอดขายของแต่ละเมนู
            จากนั้นปัดขึ้นเป็นจำนวนจานที่ควรเตรียม
          </p>
          <p>
            ระบบทดสอบกับช่วงข้อมูลท้ายที่กันไว้
            และเปรียบเทียบกับการใช้ยอดขายวันเดียวกันของสัปดาห์ก่อน
            ช่วงต่ำ–สูงมาจากความคลาดเคลื่อนที่พบในการทดสอบย้อนหลัง
          </p>
        </div>
        <div className="method-warning">
          <strong>ข้อจำกัดของต้นแบบ</strong>
          <span>
            ข้อมูลตัวอย่างสร้างขึ้นเพื่อสาธิตเท่านั้น
            ผลคาดการณ์ไม่ใช่คำรับรองว่าจะลดของเสียหรือแทนการตัดสินใจของร้านได้
          </span>
        </div>
      </section>
    </div>
  );
}
