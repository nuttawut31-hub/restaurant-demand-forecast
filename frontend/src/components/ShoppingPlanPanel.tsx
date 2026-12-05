import { Fragment, useEffect, useRef, useState } from "react";
import {
  getProcurementCsvUrl,
  type ProcurementItem,
  type ProcurementPlan,
  type PromoMap,
  type RiskMode,
} from "../api/client";
import {
  RISK_MODE_META,
  buildLineSummary,
  formatBaht,
  formatNumber,
  formatPackSummary,
  formatQuantity,
  formatShortDate,
} from "../utils/format";

type FilterMode = "all" | "order" | "fresh" | "dry";

type Props = {
  plan: ProcurementPlan | null;
  loading: boolean;
  windowDays: number;
  riskMode: RiskMode;
  promoMap: PromoMap;
  onClearPromos: () => void;
  onWindowChange: (days: number) => void;
  onRiskModeChange: (mode: RiskMode) => void;
  onUpdateStock: (ingredientId: number, stockOnHand: number) => Promise<void>;
  onOpenRecipes: () => void;
};

function getStockStep(item: ProcurementItem): number {
  const unit = item.base_unit.trim();
  const isWeightOrVolume = unit === "กรัม" || unit === "มล.";
  if (item.pack_size != null && item.pack_size > 0) {
    const half = item.pack_size / 2;
    if (isWeightOrVolume) {
      if (half >= 500) return Math.round(half / 100) * 100;
      if (half >= 100) return Math.round(half / 50) * 50;
      return Math.max(25, Math.round(half / 25) * 25);
    }
    return item.pack_size <= 4 ? 1 : Math.max(1, Math.round(half));
  }
  return isWeightOrVolume ? 100 : 1;
}

export function ShoppingPlanPanel({
  plan,
  loading,
  windowDays,
  riskMode,
  promoMap,
  onClearPromos,
  onWindowChange,
  onRiskModeChange,
  onUpdateStock,
  onOpenRecipes,
}: Props) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [stockDrafts, setStockDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const debounceTimersRef = useRef<Record<number, number>>({});

  useEffect(() => {
    const timers = debounceTimersRef.current;
    return () => {
      for (const timerId of Object.values(timers)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  function cancelPendingDebounce(ingredientId: number) {
    const existing = debounceTimersRef.current[ingredientId];
    if (existing != null) {
      window.clearTimeout(existing);
      delete debounceTimersRef.current[ingredientId];
    }
  }

  function clearDraft(ingredientId: number) {
    setStockDrafts((prev) => {
      if (!(ingredientId in prev)) return prev;
      const next = { ...prev };
      delete next[ingredientId];
      return next;
    });
  }

  async function saveStockValue(item: ProcurementItem, nextValue: number) {
    if (Number.isNaN(nextValue) || nextValue < 0) {
      clearDraft(item.ingredient_id);
      return;
    }
    if (Math.abs(nextValue - item.stock_on_hand) < 1e-6) {
      clearDraft(item.ingredient_id);
      return;
    }
    setSavingId(item.ingredient_id);
    try {
      await onUpdateStock(item.ingredient_id, nextValue);
      clearDraft(item.ingredient_id);
    } finally {
      setSavingId(null);
    }
  }

  async function commitStock(item: ProcurementItem) {
    cancelPendingDebounce(item.ingredient_id);
    if (!(item.ingredient_id in stockDrafts)) return;
    const raw = stockDrafts[item.ingredient_id].trim();
    const parsed = Number(raw);
    if (raw === "" || Number.isNaN(parsed) || parsed < 0) {
      clearDraft(item.ingredient_id);
      return;
    }
    await saveStockValue(item, parsed);
  }

  function stepStock(item: ProcurementItem, direction: -1 | 1) {
    const step = getStockStep(item);
    const currentRaw = stockDrafts[item.ingredient_id];
    const currentNum = currentRaw != null && currentRaw.trim() !== "" && !Number.isNaN(Number(currentRaw))
      ? Number(currentRaw)
      : item.stock_on_hand;
    const nextValue = Math.max(0, Math.round((currentNum + direction * step) * 100) / 100);
    setStockDrafts((prev) => ({ ...prev, [item.ingredient_id]: String(nextValue) }));

    cancelPendingDebounce(item.ingredient_id);
    debounceTimersRef.current[item.ingredient_id] = window.setTimeout(() => {
      delete debounceTimersRef.current[item.ingredient_id];
      void saveStockValue(item, nextValue);
    }, 600);
  }

  async function handleCopyLine() {
    if (!plan) return;
    const text = buildLineSummary(plan);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  }

  const visibleItems = (plan?.items ?? []).filter((item) => {
    if (filter === "order") return item.status === "order";
    if (filter === "fresh") return item.category === "fresh" && item.status !== "unused";
    if (filter === "dry") return item.category === "dry" && item.status !== "unused";
    return item.status !== "unused";
  });
  const unusedCount = (plan?.items ?? []).filter((item) => item.status === "unused").length;
  const simulatedPromotions = Object.entries(plan?.applied_promo_map ?? {}).flatMap(([menu_item, dates]) =>
    dates.map((date) => ({ menu_item, date })),
  );

  return (
    <div className="proc-section">
      <section className="proc-controls" aria-label="ตัวเลือกแผนจัดซื้อ">
        <div className="control-group">
          <span className="control-label">รอบวางแผนซื้อ</span>
          <div className="segmented-pills" role="group" aria-label="รอบวางแผนซื้อ">
            {[1, 3, 7].map((days) => (
              <button
                key={days}
                type="button"
                className={"seg-pill " + (windowDays === days ? "is-active" : "")}
                aria-pressed={windowDays === days}
                onClick={() => onWindowChange(days)}
              >
                {days} วัน
              </button>
            ))}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">โหมดความเสี่ยง (Safety Buffer)</span>
          <div className="segmented-pills" role="group" aria-label="โหมดความเสี่ยง">
            {(["lean", "balanced", "safe"] as RiskMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={"seg-pill " + (riskMode === mode ? "is-active" : "")}
                aria-pressed={riskMode === mode}
                onClick={() => onRiskModeChange(mode)}
              >
                {RISK_MODE_META[mode].label}
              </button>
            ))}
          </div>
        </div>

        <div className="proc-export-actions">
          <button
            type="button"
            className="button-primary"
            onClick={handleCopyLine}
            disabled={!plan || loading}
          >
            {copied ? "คัดลอกข้อความแล้ว" : "คัดลอกส่ง LINE"}
          </button>
          <a
            className="button-secondary export-link"
            href={getProcurementCsvUrl(windowDays, riskMode, promoMap)}
            download={`shopping-list-${windowDays}d-${riskMode}.csv`}
          >
            ดาวน์โหลด CSV
          </a>
        </div>
      </section>

      <p className="proc-mode-hint">
        <strong>โหมด{RISK_MODE_META[riskMode].label}:</strong> {RISK_MODE_META[riskMode].hint}
        {plan?.date_range && (
          <span> · ช่วงวันที่ {formatShortDate(plan.date_range.start)} – {formatShortDate(plan.date_range.end)}</span>
        )}
      </p>

      {simulatedPromotions.length > 0 && (
        <section className="proc-promo-banner" role="status">
          <div>
            <strong>กำลังคำนวณรวมวันโปรโมชันจำลอง ({simulatedPromotions.length} รายการเมนู-วัน)</strong>
            <p>
              {simulatedPromotions
                .slice(0, 4)
                .map((entry) => `${entry.menu_item} (${formatShortDate(entry.date)})`)
                .join(" · ")}
              {simulatedPromotions.length > 4 ? ` และอีก ${simulatedPromotions.length - 4} รายการ` : ""}
            </p>
          </div>
          <button type="button" className="button-secondary btn-xs" onClick={onClearPromos}>
            ล้างการจำลองโปรโมชัน
          </button>
        </section>
      )}

      {plan && (plan.warnings.menus_without_recipe.length > 0 || plan.warnings.menus_insufficient_history.length > 0) && (
        <section className="proc-warning-banner" role="status">
          <div className="proc-warning-copy">
            <strong>มีบางเมนูที่ยังไม่ถูกนำมารวมในยอดวัตถุดิบ</strong>
            {plan.warnings.menus_without_recipe.length > 0 && (
              <p>ยังไม่มีสูตรอาหาร: {plan.warnings.menus_without_recipe.join(" · ")}</p>
            )}
            {plan.warnings.menus_insufficient_history.length > 0 && (
              <p>ข้อมูลยอดขายไม่ถึง 90 วัน: {plan.warnings.menus_insufficient_history.join(" · ")}</p>
            )}
          </div>
          {plan.warnings.menus_without_recipe.length > 0 && (
            <button type="button" className="button-secondary" onClick={onOpenRecipes}>
              ไปผูกสูตรอาหาร →
            </button>
          )}
        </section>
      )}

      {plan && (
        <section className="metrics-strip proc-kpi-strip" aria-label="สรุปแผนจัดซื้อ">
          <div className="metric-cell">
            <span className="metric-label">วัตถุดิบที่ต้องสั่งซื้อ</span>
            <strong>{formatNumber(plan.summary.items_to_order_count, 0)} <small>รายการ</small></strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">งบจัดซื้อโดยประมาณ</span>
            <strong>
              {formatBaht(plan.summary.estimated_total_cost)}
              {plan.summary.items_missing_cost_count > 0 && (
                <small> (+{plan.summary.items_missing_cost_count} ไม่ระบุราคา)</small>
              )}
            </strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">ของสดควรแบ่งซื้อ</span>
            <strong>{formatNumber(plan.summary.perishability_alert_count, 0)} <small>รายการ</small></strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">เมนูที่รวมในแผน</span>
            <strong>
              {formatNumber(plan.summary.included_menus_count, 0)} / {formatNumber(plan.summary.active_menus_count, 0)}
              <small> เมนู</small>
            </strong>
          </div>
        </section>
      )}

      <div className="proc-list-bar">
        <div className="filter-pills" role="group" aria-label="กรองรายการวัตถุดิบ">
          {([
            ["all", "ทั้งหมดที่ใช้"],
            ["order", "ต้องสั่งซื้อ"],
            ["fresh", "ของสด"],
            ["dry", "ของแห้ง/เครื่องปรุง"],
          ] as [FilterMode, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={"filter-pill " + (filter === key ? "is-active" : "")}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="proc-list-meta">
          แสดง {visibleItems.length} รายการ{unusedCount > 0 ? ` · ซ่อน ${unusedCount} รายการที่ไม่ได้ใช้ในรอบนี้` : ""}
        </span>
      </div>

      {loading && !plan ? (
        <div className="chart-empty">กำลังคำนวณปริมาณวัตถุดิบและใบสั่งซื้อ...</div>
      ) : visibleItems.length === 0 ? (
        <div className="insufficient-panel proc-empty">
          <h2>ไม่มีรายการในตัวกรองนี้</h2>
          <p>
            {filter === "order"
              ? "สต็อกคงเหลือปัจจุบันเพียงพอสำหรับรอบวางแผนนี้แล้ว"
              : "ยังไม่มีวัตถุดิบที่เชื่อมสูตรกับเมนูที่พยากรณ์ได้"}
          </p>
          {plan && plan.summary.included_menus_count === 0 && (
            <button type="button" className="button-primary" onClick={onOpenRecipes}>
              จัดการสูตรอาหาร
            </button>
          )}
        </div>
      ) : (
        <div className="shopping-table-wrap">
          <table className="shopping-table">
            <thead>
              <tr>
                <th>วัตถุดิบ</th>
                <th>ต้องใช้ ({windowDays} วัน)</th>
                <th>สต็อกคงเหลือ (แตะปรับหรือพิมพ์)</th>
                <th>แนะนำให้ซื้อ</th>
                <th className="num-col">งบประมาณ</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item) => {
                const draftVal = stockDrafts[item.ingredient_id] ?? String(item.stock_on_hand);
                const parsedDraft = Number(draftVal);
                const step = getStockStep(item);
                const isDirty =
                  item.ingredient_id in stockDrafts &&
                  draftVal.trim() !== "" &&
                  !Number.isNaN(parsedDraft) &&
                  Math.abs(parsedDraft - item.stock_on_hand) > 1e-6;
                const isExpanded = expandedId === item.ingredient_id;
                const alert = item.perishability_alert;
                const showFriendlyStock =
                  !Number.isNaN(parsedDraft) &&
                  parsedDraft >= 1000 &&
                  (item.base_unit === "กรัม" || item.base_unit === "มล.");
                const isSaving = savingId === item.ingredient_id;

                return (
                  <Fragment key={item.ingredient_id}>
                    <tr className={"shopping-row " + (item.status === "order" ? "is-order" : "is-ok")}>
                      <td>
                        <div className="ing-title-row">
                          <strong>{item.name}</strong>
                          <span className={"cat-badge is-" + item.category}>
                            {item.category === "fresh" ? "ของสด" : "ของแห้ง"}
                          </span>
                          <span className={"status-badge is-" + item.status}>
                            {item.status === "order" ? "ต้องสั่งซื้อ" : "พอใช้"}
                          </span>
                        </div>
                        <div className="ing-sub-row">
                          {item.shelf_life_days != null && (
                            <span>อายุเก็บ ~{item.shelf_life_days} วัน</span>
                          )}
                          {item.breakdown.length > 0 && (
                            <button
                              type="button"
                              className="breakdown-toggle"
                              onClick={() => setExpandedId(isExpanded ? null : item.ingredient_id)}
                            >
                              {isExpanded ? "ซ่อนที่มา ▴" : `ดูที่มา (${item.breakdown.length} เมนู) ▾`}
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="qty-cell" data-label={`ต้องใช้ (${windowDays} วัน)`}>
                        <strong>{formatQuantity(item.required_quantity, item.base_unit)}</strong>
                      </td>

                      <td className="stock-cell" data-label="สต็อกคงเหลือ">
                        <div className="inline-stock-editor">
                          <button
                            type="button"
                            className="stock-step-btn"
                            aria-label={`ลดสต็อก ${item.name} ทีละ ${formatNumber(step, 0)} ${item.base_unit}`}
                            title={`ลดทีละ ${formatNumber(step, 0)} ${item.base_unit}`}
                            disabled={isSaving || parsedDraft <= 0}
                            onClick={() => stepStock(item, -1)}
                          >
                            −
                          </button>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            aria-label={`สต็อกคงเหลือ ${item.name} (${item.base_unit})`}
                            value={draftVal}
                            disabled={isSaving}
                            onChange={(event) => {
                              cancelPendingDebounce(item.ingredient_id);
                              setStockDrafts((prev) => ({
                                ...prev,
                                [item.ingredient_id]: event.target.value,
                              }));
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.currentTarget.blur();
                                void commitStock(item);
                              }
                            }}
                            onBlur={() => void commitStock(item)}
                          />
                          <button
                            type="button"
                            className="stock-step-btn"
                            aria-label={`เพิ่มสต็อก ${item.name} ทีละ ${formatNumber(step, 0)} ${item.base_unit}`}
                            title={`เพิ่มทีละ ${formatNumber(step, 0)} ${item.base_unit}`}
                            disabled={isSaving}
                            onClick={() => stepStock(item, 1)}
                          >
                            +
                          </button>
                          <span className="unit-tag">{item.base_unit}</span>
                          {isDirty && (
                            <button
                              type="button"
                              className="stock-save-btn"
                              disabled={isSaving}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => void commitStock(item)}
                            >
                              {isSaving ? "..." : "บันทึก"}
                            </button>
                          )}
                        </div>
                        <div className="stock-helper">
                          {showFriendlyStock ? `= ${formatQuantity(parsedDraft, item.base_unit)} · ` : ""}
                          ปุ่ม ±{formatNumber(step, 0)} {item.base_unit}
                        </div>
                      </td>

                      <td className="order-cell" data-label="แนะนำให้ซื้อ">
                        {item.status === "order" ? (
                          <>
                            <strong className="order-primary">{formatPackSummary(item)}</strong>
                            {item.packs_to_buy != null && (
                              <div className="order-shortfall">
                                ขาดสุทธิ {formatQuantity(item.shortfall_quantity, item.base_unit)}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="order-ok">พอใช้สำหรับ {windowDays} วัน</span>
                        )}
                      </td>

                      <td className="num-col cost-cell" data-label="งบประมาณ">
                        {item.status === "order" ? (
                          <strong>{formatBaht(item.estimated_cost)}</strong>
                        ) : (
                          <span className="muted-dash">฿0</span>
                        )}
                      </td>
                    </tr>

                    {alert && (
                      <tr className="shopping-detail-row">
                        <td colSpan={5}>
                          <div className="perish-alert">
                            <span className="perish-mark" aria-hidden="true">!</span>
                            <div>
                              <strong>อายุเก็บ {alert.shelf_life_days} วัน (สั้นกว่ารอบซื้อ {windowDays} วัน)</strong>
                              {alert.first_batch_shortfall <= 0 ? (
                                <span>
                                  {" "}— สต็อกที่มีอยู่พอสำหรับ {alert.shelf_life_days} วันแรกแล้ว
                                  (ใช้ช่วงแรก {formatQuantity(alert.first_batch_required, item.base_unit)})
                                  แนะนำค่อยสั่งซื้อเพิ่มในรอบถัดไป
                                </span>
                              ) : (
                                <span>
                                  {" "}— แนะนำแบ่งซื้อรอบแรกสำหรับ {alert.shelf_life_days} วัน ={" "}
                                  <b>
                                    {alert.first_batch_packs != null
                                      ? `${formatNumber(alert.first_batch_packs, 0)} ${item.pack_label || "แพ็ก"} (${formatQuantity(alert.first_batch_order_quantity, item.base_unit)})`
                                      : formatQuantity(alert.first_batch_shortfall, item.base_unit)}
                                  </b>
                                  {alert.first_batch_estimated_cost != null
                                    ? ` · ประมาณ ${formatBaht(alert.first_batch_estimated_cost)}`
                                    : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}

                    {isExpanded && item.breakdown.length > 0 && (
                      <tr className="shopping-detail-row">
                        <td colSpan={5}>
                          <div className="breakdown-box">
                            <div className="breakdown-title">ที่มาของปริมาณต้องใช้ ({windowDays} วัน · โหมด{RISK_MODE_META[riskMode].label})</div>
                            <div className="breakdown-list">
                              {item.breakdown.map((entry) => (
                                <div className="breakdown-item" key={entry.menu_item}>
                                  <span>{entry.menu_item}</span>
                                  <span>
                                    {formatNumber(entry.dishes, 0)} จาน × {formatQuantity(entry.quantity_per_dish, item.base_unit)} ={" "}
                                    <strong>{formatQuantity(entry.total_quantity, item.base_unit)}</strong>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
