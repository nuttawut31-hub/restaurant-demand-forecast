import { useEffect, useState, type FormEvent } from "react";
import {
  getDailySales,
  saveDailySales,
  type DailySalesSaveEntry,
  type DailySalesSaveResult,
} from "../api/client";
import { formatShortDate } from "../utils/format";

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: (result: DailySalesSaveResult) => Promise<void>;
};

type DraftDailyRow = {
  menu_item: string;
  exists: boolean;
  units_sold: string;
  units_prepared: string;
  units_wasted: string;
  promotion: boolean;
  isNew?: boolean;
};

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getRelativeLocalIsoDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return toLocalIsoDate(d);
}

export function DailySalesModal({ open, onClose, onSaved }: Props) {
  const [todayStr] = useState(() => toLocalIsoDate(new Date()));
  const [yesterdayStr] = useState(() => getRelativeLocalIsoDate(-1));
  const [targetDate, setTargetDate] = useState(() =>
    toLocalIsoDate(new Date()),
  );
  const [latestDate, setLatestDate] = useState<string | null>(null);
  const [rows, setRows] = useState<DraftDailyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showExtras, setShowExtras] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [newMenuName, setNewMenuName] = useState("");

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, saving, onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError("");
    getDailySales(targetDate)
      .then((res) => {
        if (!active) return;
        setLatestDate(res.latest_date);
        const mapped: DraftDailyRow[] = res.entries.map((entry) => ({
          menu_item: entry.menu_item,
          exists: entry.exists,
          units_sold: entry.units_sold != null ? String(entry.units_sold) : "",
          units_prepared:
            entry.units_prepared != null ? String(entry.units_prepared) : "",
          units_wasted:
            entry.units_wasted != null ? String(entry.units_wasted) : "",
          promotion: Boolean(entry.promotion),
        }));
        setRows(mapped);
        if (
          mapped.some(
            (row) => row.units_prepared !== "" || row.units_wasted !== "",
          )
        ) {
          setShowExtras(true);
        }
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(
          reason instanceof Error
            ? reason.message
            : "โหลดข้อมูลยอดขายรายวันไม่สำเร็จ",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, targetDate]);

  if (!open) return null;

  const hasExistingOnDate = rows.some((row) => row.exists);

  function updateRow(menuItem: string, patch: Partial<DraftDailyRow>) {
    setRows((prev) =>
      prev.map((row) =>
        row.menu_item === menuItem ? { ...row, ...patch } : row,
      ),
    );
  }

  function stepSold(menuItem: string, delta: number) {
    setRows((prev) =>
      prev.map((row) => {
        if (row.menu_item !== menuItem) return row;
        const current =
          row.units_sold.trim() === "" ? 0 : Number(row.units_sold);
        const safeCurrent = Number.isNaN(current) ? 0 : current;
        const nextVal = Math.max(
          0,
          Math.round((safeCurrent + delta) * 100) / 100,
        );
        return { ...row, units_sold: String(nextVal) };
      }),
    );
  }

  function handleAddMenu() {
    const cleaned = newMenuName.trim();
    if (!cleaned) {
      setError("กรุณากรอกชื่อเมนูที่ต้องการเพิ่ม");
      return;
    }
    if (
      rows.some(
        (row) => row.menu_item.trim().toLowerCase() === cleaned.toLowerCase(),
      )
    ) {
      setError(`มีเมนู "${cleaned}" อยู่ในรายการแล้ว`);
      return;
    }
    setError("");
    setRows((prev) => [
      ...prev,
      {
        menu_item: cleaned,
        exists: false,
        units_sold: "0",
        units_prepared: "",
        units_wasted: "",
        promotion: false,
        isNew: true,
      },
    ]);
    setNewMenuName("");
    setNewMenuOpen(false);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!targetDate.trim()) {
      setError("กรุณาเลือกวันที่ปิดยอดขาย");
      return;
    }

    const entries: DailySalesSaveEntry[] = [];
    for (const row of rows) {
      const soldRaw = row.units_sold.trim();
      if (soldRaw === "") continue;
      const sold = Number(soldRaw);
      if (!Number.isFinite(sold) || sold < 0) {
        setError(`ยอดขายของ "${row.menu_item}" ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`);
        return;
      }

      let prepared: number | null = null;
      if (row.units_prepared.trim() !== "") {
        prepared = Number(row.units_prepared);
        if (!Number.isFinite(prepared) || prepared < 0) {
          setError(
            `ยอดเตรียมของ "${row.menu_item}" ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`,
          );
          return;
        }
      }

      let wasted: number | null = null;
      if (row.units_wasted.trim() !== "") {
        wasted = Number(row.units_wasted);
        if (!Number.isFinite(wasted) || wasted < 0) {
          setError(
            `ของเหลือทิ้งของ "${row.menu_item}" ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`,
          );
          return;
        }
      }

      entries.push({
        menu_item: row.menu_item,
        units_sold: sold,
        units_prepared: prepared,
        units_wasted: wasted,
        promotion: row.promotion,
      });
    }

    if (entries.length === 0) {
      setError("กรุณากรอกยอดขายอย่างน้อย 1 เมนูก่อนบันทึก");
      return;
    }

    setSaving(true);
    try {
      const result = await saveDailySales({ date: targetDate, entries });
      await onSaved(result);
      onClose();
    } catch (reason: unknown) {
      setError(
        reason instanceof Error ? reason.message : "บันทึกยอดขายไม่สำเร็จ",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="modal-sheet daily-sales-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-sales-title"
      >
        <div className="modal-header">
          <div>
            <p className="eyebrow">ปิดยอดขายประจำวัน</p>
            <h2 id="daily-sales-title">บันทึกยอดขายหลังปิดร้าน</h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="ปิดหน้าต่างบันทึกยอดขาย"
            disabled={saving}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="daily-sales-form">
          <div className="daily-date-bar">
            <label className="daily-date-field">
              <span>วันที่ขาย</span>
              <input
                type="date"
                value={targetDate}
                disabled={saving}
                onChange={(event) => setTargetDate(event.target.value)}
              />
            </label>
            <div
              className="daily-quick-dates"
              role="group"
              aria-label="เลือกวันที่ด่วน"
            >
              <button
                type="button"
                className={
                  "quick-unit-pill " +
                  (targetDate === todayStr ? "is-active" : "")
                }
                disabled={saving}
                onClick={() => setTargetDate(todayStr)}
              >
                วันนี้
              </button>
              <button
                type="button"
                className={
                  "quick-unit-pill " +
                  (targetDate === yesterdayStr ? "is-active" : "")
                }
                disabled={saving}
                onClick={() => setTargetDate(yesterdayStr)}
              >
                เมื่อวาน
              </button>
              {latestDate &&
                latestDate !== todayStr &&
                latestDate !== yesterdayStr && (
                  <button
                    type="button"
                    className={
                      "quick-unit-pill " +
                      (targetDate === latestDate ? "is-active" : "")
                    }
                    disabled={saving}
                    onClick={() => setTargetDate(latestDate)}
                  >
                    วันล่าสุดในระบบ ({formatShortDate(latestDate)})
                  </button>
                )}
            </div>
          </div>

          {hasExistingOnDate && (
            <div className="daily-existing-banner" role="status">
              พบข้อมูลเดิมของวันที่ {formatShortDate(targetDate)} อยู่แล้ว —
              การบันทึกจะเป็นการอัปเดตทับข้อมูลของเมนูที่กรอก
            </div>
          )}

          <div className="daily-toolbar-row">
            <button
              type="button"
              className="optional-fields-toggle daily-extras-toggle"
              aria-expanded={showExtras}
              onClick={() => setShowExtras((prev) => !prev)}
            >
              {showExtras
                ? "ซ่อนช่องเตรียมจริง / ของเหลือ ▴"
                : "แสดงช่องเตรียม / ของเหลือ (ไม่บังคับ) ▾"}
            </button>
            <button
              type="button"
              className="button-secondary btn-xs"
              disabled={saving}
              onClick={() => {
                setNewMenuOpen((prev) => !prev);
                setError("");
              }}
            >
              + เพิ่มเมนูใหม่
            </button>
          </div>

          {newMenuOpen && (
            <div className="daily-new-menu-bar">
              <input
                type="text"
                placeholder="พิมพ์ชื่อเมนูใหม่ เช่น ข้าวผัดปู"
                value={newMenuName}
                onChange={(event) => setNewMenuName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleAddMenu();
                  }
                }}
              />
              <button
                type="button"
                className="button-primary btn-xs"
                onClick={handleAddMenu}
              >
                เพิ่มในรายการ
              </button>
            </div>
          )}

          {loading ? (
            <div className="daily-loading">
              กำลังโหลดรายการเมนูของวันที่เลือก...
            </div>
          ) : (
            <div className="daily-rows-list">
              {rows.map((row) => (
                <div className="daily-menu-row" key={row.menu_item}>
                  <div className="daily-menu-head">
                    <div className="daily-menu-title">
                      <strong>{row.menu_item}</strong>
                      {row.exists && (
                        <span className="status-badge is-ok">มีข้อมูลเดิม</span>
                      )}
                      {row.isNew && (
                        <span className="cat-badge is-fresh">เมนูใหม่</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className={
                        "promo-toggle-btn " + (row.promotion ? "is-active" : "")
                      }
                      aria-pressed={row.promotion}
                      disabled={saving}
                      onClick={() =>
                        updateRow(row.menu_item, { promotion: !row.promotion })
                      }
                    >
                      {row.promotion ? "จัดโปร ✓" : "ปกติ"}
                    </button>
                  </div>

                  <div className="daily-inputs-grid">
                    <div className="daily-qty-field">
                      <span className="daily-field-label">ขายได้ (จาน)</span>
                      <div className="daily-qty-input">
                        <button
                          type="button"
                          className="recipe-step-btn"
                          aria-label={`ลดยอดขาย ${row.menu_item}`}
                          disabled={saving || Number(row.units_sold || 0) <= 0}
                          onClick={() => stepSold(row.menu_item, -1)}
                        >
                          −
                        </button>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          placeholder="ว่าง = ข้าม"
                          aria-label={`จำนวนขายได้ ${row.menu_item}`}
                          value={row.units_sold}
                          disabled={saving}
                          onChange={(event) =>
                            updateRow(row.menu_item, {
                              units_sold: event.target.value,
                            })
                          }
                        />
                        <button
                          type="button"
                          className="recipe-step-btn"
                          aria-label={`เพิ่มยอดขาย ${row.menu_item}`}
                          disabled={saving}
                          onClick={() => stepSold(row.menu_item, 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {showExtras && (
                      <>
                        <label className="daily-extra-field">
                          <span>เตรียมจริง (จาน)</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            placeholder="ไม่ระบุ"
                            value={row.units_prepared}
                            disabled={saving}
                            onChange={(event) =>
                              updateRow(row.menu_item, {
                                units_prepared: event.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="daily-extra-field">
                          <span>เหลือทิ้ง (จาน)</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            placeholder="ไม่ระบุ"
                            value={row.units_wasted}
                            disabled={saving}
                            onChange={(event) =>
                              updateRow(row.menu_item, {
                                units_wasted: event.target.value,
                              })
                            }
                          />
                        </label>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-footer">
            <span className="daily-hint-text">
              ช่องที่เว้นว่างจะไม่ถูกบันทึก ·
              กดบันทึกแล้วโมเดลพยากรณ์จะคำนวณใหม่ทันที
            </span>
            <div className="modal-footer-actions">
              <button
                type="button"
                className="button-secondary"
                disabled={saving}
                onClick={onClose}
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="button-primary"
                disabled={saving || loading}
              >
                {saving ? "กำลังบันทึกยอดขาย..." : "บันทึกยอดขายประจำวัน"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
