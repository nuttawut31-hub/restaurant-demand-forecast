import { useState } from "react";
import { getWasteAnalytics, type WasteSummary, type WasteWindow } from "../api/client";
import { formatBaht, formatNumber, formatShortDate } from "../utils/format";

type Props = {
  initialSummary?: WasteSummary;
  onOpenProcurement: () => void;
};

const WINDOW_OPTIONS: { value: WasteWindow; label: string }[] = [
  { value: "30", label: "30 วัน" },
  { value: "90", label: "90 วัน" },
  { value: "all", label: "ทั้งหมด" },
];

const TOP_MENU_LIMIT = 5;

export function WasteAnalyticsSection({ initialSummary, onOpenProcurement }: Props) {
  const [windowChoice, setWindowChoice] = useState<WasteWindow>("30");
  const [summary, setSummary] = useState<WasteSummary | undefined>(initialSummary);
  const [loading, setLoading] = useState(false);
  const [showAllMenus, setShowAllMenus] = useState(false);

  async function handleWindowChange(nextWindow: WasteWindow) {
    setWindowChoice(nextWindow);
    if (nextWindow === "30" && initialSummary && initialSummary.window === "30") {
      setSummary(initialSummary);
      return;
    }
    setLoading(true);
    try {
      const data = await getWasteAnalytics(nextWindow);
      setSummary(data);
    } finally {
      setLoading(false);
    }
  }

  if (!summary) return null;

  const maxWeekdayAvg = Math.max(
    1,
    ...summary.by_weekday.map((row) => row.avg_wasted_units),
  );
  const maxMenuMetric = Math.max(
    1,
    ...summary.by_menu.map((row) => row.waste_rate_pct ?? row.total_wasted_units),
  );
  const hasMoreMenus = summary.by_menu.length > TOP_MENU_LIMIT;
  const visibleMenus = showAllMenus ? summary.by_menu : summary.by_menu.slice(0, TOP_MENU_LIMIT);

  return (
    <section className="waste-section" aria-label="วิเคราะห์ของเสียและต้นทุนสูญเปล่า">
      <div className="section-heading">
        <div>
          <p className="eyebrow">วิเคราะห์ของเสียและต้นทุนสูญเปล่า</p>
          <h2>เมนูไหนเหลือทิ้งมากสุด และวันไหนควรลดยอดเตรียม</h2>
        </div>
        <div className="waste-header-actions">
          <div className="segmented-pills" role="group" aria-label="ช่วงเวลาวิเคราะห์ของเสีย">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={"seg-pill " + (windowChoice === opt.value ? "is-active" : "")}
                aria-pressed={windowChoice === opt.value}
                onClick={() => void handleWindowChange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button type="button" className="button-secondary" onClick={onOpenProcurement}>
            ปรับแผนจัดซื้อ ↗
          </button>
        </div>
      </div>

      {!summary.available || !summary.totals ? (
        <div className="waste-empty">
          <strong>ยังไม่มีข้อมูลบันทึกของเสียในชุดข้อมูลนี้</strong>
          <p>
            {summary.notes[0] ?? "อัปโหลดไฟล์ CSV ที่มีคอลัมน์ units_wasted หรือ units_prepared (และ unit_cost หากต้องการดูมูลค่าเป็นบาท) เพื่อเปิดใช้งานมุมมองวิเคราะห์ของเสีย"}
          </p>
        </div>
      ) : (
        <div className={"waste-body " + (loading ? "is-loading" : "")}>
          <div className="waste-kpi-grid">
            <div className="waste-kpi-card">
              <span className="metric-label">ของเหลือรวม ({summary.totals.observed_days} วัน)</span>
              <strong>{formatNumber(summary.totals.total_wasted_units, 0)} <small>จาน</small></strong>
              <span className="waste-kpi-sub">เฉลี่ย {formatNumber(summary.totals.avg_daily_wasted_units, 1)} จาน/วัน</span>
            </div>
            <div className="waste-kpi-card">
              <span className="metric-label">อัตราของเสียเทียบยอดเตรียม</span>
              <strong>
                {summary.totals.waste_rate_pct == null ? "—" : `${formatNumber(summary.totals.waste_rate_pct, 1)}%`}
              </strong>
              <span className="waste-kpi-sub">
                {summary.totals.total_prepared_units != null
                  ? `จากยอดเตรียมรวม ${formatNumber(summary.totals.total_prepared_units, 0)} จาน`
                  : "ไม่มีข้อมูลยอดเตรียม (units_prepared)"}
              </span>
            </div>
            <div className="waste-kpi-card">
              <span className="metric-label">มูลค่าต้นทุนสูญเปล่าโดยประมาณ</span>
              <strong className={summary.has_cost_data ? "is-cost-accent" : ""}>
                {formatBaht(summary.totals.total_waste_cost)}
              </strong>
              <span className="waste-kpi-sub">
                {summary.has_cost_data && summary.date_range
                  ? `ช่วง ${formatShortDate(summary.date_range.start)} – ${formatShortDate(summary.date_range.end)}`
                  : "ไม่มีคอลัมน์ unit_cost ในไฟล์"}
              </span>
            </div>
            <div className="waste-kpi-card">
              <span className="metric-label">วันที่ของเสียเฉลี่ยสูงสุด</span>
              <strong>{summary.highest_waste_weekday?.full_label ?? "—"}</strong>
              <span className="waste-kpi-sub">
                {summary.highest_waste_weekday
                  ? `เฉลี่ย ${formatNumber(summary.highest_waste_weekday.avg_wasted_units, 1)} จาน/วัน`
                  : "ไม่มีข้อมูลของเสีย"}
              </span>
            </div>
          </div>

          <div className="waste-columns">
            <div className="waste-card">
              <div className="waste-card-head">
                <h3>อันดับเมนูที่มีของเสียสูงสุด</h3>
                <span>เรียงตามอัตราของเสีย (Waste %)</span>
              </div>
              <div className="waste-menu-list">
                {visibleMenus.map((item, idx) => {
                  const metricVal = item.waste_rate_pct ?? item.total_wasted_units;
                  const pctWidth = Math.max(6, Math.round((metricVal / maxMenuMetric) * 100));
                  return (
                    <div className="waste-menu-row" key={item.menu_item}>
                      <div className="waste-menu-top">
                        <div className="waste-menu-title">
                          <span className={"waste-rank " + (idx === 0 ? "is-top" : "")}>#{idx + 1}</span>
                          <strong>{item.menu_item}</strong>
                          {idx === 0 && <span className="waste-tip-badge">ควรพิจารณาโหมดประหยัด</span>}
                        </div>
                        <div className="waste-menu-nums">
                          {item.waste_rate_pct != null && (
                            <span className="waste-rate-pill">{formatNumber(item.waste_rate_pct, 1)}%</span>
                          )}
                          <strong>{formatNumber(item.total_wasted_units, 0)} จาน</strong>
                          {summary.has_cost_data && (
                            <span className="waste-cost-tag">{formatBaht(item.total_waste_cost)}</span>
                          )}
                        </div>
                      </div>
                      <div className="waste-bar-track" aria-hidden="true">
                        <div className={"waste-bar-fill " + (idx === 0 ? "is-top" : "")} style={{ width: `${pctWidth}%` }} />
                      </div>
                      <div className="waste-menu-meta">
                        <span>เฉลี่ย {formatNumber(item.avg_daily_wasted_units, 1)} จาน/วัน</span>
                        {item.total_prepared_units != null && (
                          <span>เตรียมรวม {formatNumber(item.total_prepared_units, 0)} จาน</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {hasMoreMenus && (
                <button
                  type="button"
                  className="button-secondary waste-expand-btn"
                  aria-expanded={showAllMenus}
                  onClick={() => setShowAllMenus((prev) => !prev)}
                >
                  {showAllMenus
                    ? "ย่อเหลือ 5 อันดับแรก ▴"
                    : `ดูทั้งหมด (${summary.by_menu.length} เมนู) ▾`}
                </button>
              )}
            </div>

            <div className="waste-card">
              <div className="waste-card-head">
                <h3>ของเสียเฉลี่ยรายวันในสัปดาห์</h3>
                <span>หน่วย: จาน/วัน (รวมทุกเมนู)</span>
              </div>
              <div className="waste-weekday-chart" role="list" aria-label="ของเสียเฉลี่ยรายวันในสัปดาห์">
                {summary.by_weekday.map((day) => {
                  const isPeak = summary.highest_waste_weekday?.weekday === day.weekday;
                  const heightPct = day.avg_wasted_units > 0
                    ? Math.max(12, Math.round((day.avg_wasted_units / maxWeekdayAvg) * 100))
                    : 4;
                  return (
                    <div className={"waste-day-col " + (isPeak ? "is-peak" : "")} key={day.weekday} role="listitem">
                      <span className="waste-day-val">{formatNumber(day.avg_wasted_units, 1)}</span>
                      <div className="waste-day-bar-wrap">
                        <div className="waste-day-bar" style={{ height: `${heightPct}%` }} />
                      </div>
                      <span className="waste-day-label" title={day.full_label}>{day.label}</span>
                    </div>
                  );
                })}
              </div>
              {hasMoreMenus && (
                <button
                  type="button"
                  className="button-secondary waste-expand-btn"
                  aria-expanded={showAllMenus}
                  onClick={() => setShowAllMenus((prev) => !prev)}
                >
                  {showAllMenus
                    ? "ย่อเหลือ 5 อันดับแรก ▴"
                    : `ดูทั้งหมด (${summary.by_menu.length} เมนู) ▾`}
                </button>
              )}
            </div>
          </div>

          {summary.notes.length > 0 && (
            <div className="waste-notes" role="note">
              {summary.notes.map((note) => (
                <p key={note}>• {note}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
