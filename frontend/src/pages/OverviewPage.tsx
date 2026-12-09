import type { ForecastSummary, MenuForecast, Overview } from "../api/client";
import { PosMenuSelector } from "../components/PosMenuSelector";
import { SalesChart } from "../components/SalesChart";
import { WasteAnalyticsSection } from "../components/WasteAnalyticsSection";
import { RISK_MODE_META, formatBaht } from "../utils/format";

type Props = {
  overview: Overview;
  datasetVersion: number;
  forecast: MenuForecast | null;
  selectedItem: string;
  onSelectItem: (item: string) => void;
  onOpenForecast: () => void;
  onOpenProcurement: () => void;
  onOpenDailySales: () => void;
};

function number(value: number | null | undefined) {
  return value == null
    ? "—"
    : new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 }).format(
        value,
      );
}

function shortDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value + "T00:00:00"));
}

function PrepList({
  rows,
  selectedItem,
  onSelectItem,
}: {
  rows: ForecastSummary[];
  selectedItem: string;
  onSelectItem: (item: string) => void;
}) {
  return (
    <div
      className="prep-list"
      role="listbox"
      aria-label="เลือกเมนูจากสรุปสำหรับครัว"
    >
      {rows.map((row) => {
        const isSelected = row.menu_item === selectedItem;
        return (
          <button
            type="button"
            role="option"
            aria-selected={isSelected}
            className={
              "prep-row prep-row-btn " + (isSelected ? "is-selected" : "")
            }
            key={row.menu_item}
            onClick={() => onSelectItem(row.menu_item)}
          >
            <div className="prep-name">
              <span className="prep-indicator" />
              <span>{row.menu_item}</span>
              {(row.batch_size ?? 1) > 1 && (
                <span className="batch-pill-xs">
                  ชุดละ {number(row.batch_size)}
                </span>
              )}
            </div>
            {row.next_day_prep_units == null ? (
              <span className="prep-insufficient">ข้อมูลยังไม่พอ</span>
            ) : (
              <strong>
                {number(row.next_day_prep_units)} <small>จาน</small>
              </strong>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function OverviewPage({
  overview,
  datasetVersion,
  forecast,
  selectedItem,
  onSelectItem,
  onOpenForecast,
  onOpenProcurement,
  onOpenDailySales,
}: Props) {
  const firstForecast = forecast?.forecast[0];
  const proc = overview.procurement_summary;
  const selectedBatchSize =
    forecast?.batch_size ??
    overview.forecast_summary.find((row) => row.menu_item === selectedItem)
      ?.batch_size ??
    1;
  const modelWape = overview.model_metrics.wape;
  const baselineWape = overview.model_metrics.baseline_wape;
  const comparisonAvailable = modelWape != null && baselineWape != null;
  const modelBeatsBaseline =
    modelWape != null && baselineWape != null && modelWape <= baselineWape;
  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <p className="eyebrow">แผนเตรียมครัว</p>
          <h1>เห็นยอดวันหน้า ก่อนเริ่มเตรียม</h1>
          <p className="subheading">
            ดูรูปแบบการขายที่ผ่านมา แล้ววางแผนจำนวนอาหารสำหรับรอบถัดไป
          </p>
        </div>
        <div className="welcome-actions">
          <button
            type="button"
            className="button-primary"
            onClick={onOpenDailySales}
          >
            + บันทึกยอดขายวันนี้
          </button>
          <div
            className={
              "dataset-pill " +
              (overview.is_sample ? "is-sample" : "is-uploaded")
            }
          >
            <span className="status-dot" />
            {overview.is_sample
              ? "ข้อมูลจำลอง"
              : "ชุดข้อมูล: " + overview.active_dataset}
          </div>
        </div>
      </section>

      <section className="overview-hero">
        <div className="hero-copy">
          <div className="hero-kicker">รายการที่เลือก · เตรียมพรุ่งนี้</div>
          <div className="hero-number">
            {firstForecast ? number(firstForecast.prep_units) : "—"}
            <span>จาน</span>
          </div>
          <div className="hero-menu">
            {selectedItem || "เลือกเมนูเพื่อดูคำแนะนำ"}
            {selectedBatchSize > 1 && (
              <span className="hero-batch-pill">
                ชุดละ {number(selectedBatchSize)} จาน
              </span>
            )}
          </div>
          <div className="hero-date">
            {firstForecast
              ? shortDate(firstForecast.date)
              : "กำลังคำนวณจากข้อมูล"}
          </div>
          <button className="hero-link" onClick={onOpenForecast}>
            ดูแผนรายเมนู <span aria-hidden="true">↗</span>
          </button>
          <div className="hero-mark" aria-hidden="true">
            <svg viewBox="0 0 146 146">
              <circle cx="73" cy="73" r="61" />
              <circle cx="73" cy="73" r="45" />
              <path d="M39 81c17-26 49-36 75-25M52 94c17-15 37-20 58-15" />
              <path d="M73 30v10M73 106v10M30 73h10M106 73h10" />
            </svg>
          </div>
        </div>
        <div className="prep-panel">
          <div className="prep-panel-heading">
            <div>
              <p className="eyebrow">เตรียมอะไรบ้าง</p>
              <h2>สรุปสำหรับครัว</h2>
            </div>
            <span className="prep-count">
              {overview.forecast_summary.length} เมนู
            </span>
          </div>
          <PrepList
            rows={overview.forecast_summary}
            selectedItem={selectedItem}
            onSelectItem={onSelectItem}
          />
          <p className="prep-note">
            แตะชื่อเมนูเพื่อสลับดูกราฟและยอดเตรียมด้านซ้าย ·
            ดูการแปลงเป็นวัตถุดิบได้ที่หน้า "วัตถุดิบและจัดซื้อ"
          </p>
        </div>
      </section>

      {proc && (
        <section
          className="overview-proc-card"
          aria-label="สรุปแผนจัดซื้อวัตถุดิบ"
        >
          <div className="overview-proc-main">
            <p className="eyebrow">
              แผนจัดซื้อวัตถุดิบ · รอบ {proc.window_days} วัน · โหมด
              {RISK_MODE_META[proc.risk_mode].label}
            </p>
            <h2>
              {proc.items_to_order_count > 0
                ? `มีวัตถุดิบต้องสั่งซื้อ ${number(proc.items_to_order_count)} รายการ`
                : "สต็อกปัจจุบันเพียงพอสำหรับรอบนี้แล้ว"}
            </h2>
            <div className="overview-proc-meta">
              <span>
                งบประมาณโดยประมาณ{" "}
                <strong>{formatBaht(proc.estimated_total_cost)}</strong>
              </span>
              {proc.perishability_alert_count > 0 && (
                <span className="proc-meta-warn">
                  ของสดควรแบ่งซื้อ {number(proc.perishability_alert_count)}{" "}
                  รายการ
                </span>
              )}
              {proc.menus_without_recipe_count > 0 && (
                <span className="proc-meta-warn">
                  {number(proc.menus_without_recipe_count)} เมนูยังไม่มีสูตร
                </span>
              )}
              {proc.is_sample_recipes && (
                <span className="proc-meta-sample">สูตรและสต็อกจำลอง</span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="button-primary"
            onClick={onOpenProcurement}
          >
            เปิดแผนจัดซื้อและวัตถุดิบ ↗
          </button>
        </section>
      )}

      <section className="metrics-strip" aria-label="สรุปข้อมูล">
        <div className="metric-cell">
          <span className="metric-label">ขายสะสมในชุดข้อมูล</span>
          <strong>
            {number(overview.total_sales)} <small>จาน</small>
          </strong>
        </div>
        <div className="metric-cell">
          <span className="metric-label">ของเหลือที่บันทึก</span>
          <strong>
            {overview.total_waste == null
              ? "—"
              : number(overview.total_waste) + " จาน"}
          </strong>
        </div>
        <div className="metric-cell">
          <span className="metric-label">เมนูในระบบ</span>
          <strong>
            {number(overview.menu_item_count)} <small>รายการ</small>
          </strong>
        </div>
        <div className="metric-cell">
          <span className="metric-label">ความคลาดเคลื่อนเฉลี่ย</span>
          <strong>
            {overview.model_metrics.mae == null
              ? "—"
              : number(overview.model_metrics.mae) + " จาน"}
          </strong>
        </div>
      </section>

      <section className="chart-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">ยอดขายและแนวโน้ม</p>
            <h2>ดูรูปแบบของแต่ละเมนู</h2>
          </div>
        </div>
        <PosMenuSelector
          items={overview.forecast_summary}
          selectedItem={selectedItem}
          onSelect={onSelectItem}
          ariaLabel="เลือกเมนูเพื่อดูกราฟยอดขาย"
        />
        {forecast ? (
          <SalesChart
            history={forecast.history}
            forecast={forecast.forecast}
            label={forecast.menu_item}
          />
        ) : (
          <div className="chart-empty">กำลังโหลดแนวโน้มของเมนู...</div>
        )}
      </section>

      <WasteAnalyticsSection
        key={`${overview.active_dataset}:${overview.row_count}:${overview.date_range.end}:${datasetVersion}`}
        initialSummary={overview.waste_summary}
        onOpenProcurement={onOpenProcurement}
      />

      <section className="model-note">
        <div className="model-note-mark">i</div>
        <div>
          <strong>
            {!comparisonAvailable
              ? "ยังเปรียบเทียบความคลาดเคลื่อนไม่ได้"
              : modelBeatsBaseline
                ? "โมเดลทำได้ดีกว่าวิธีพื้นฐานในชุดข้อมูลนี้"
                : "วิธีพื้นฐานยังแม่นกว่าในชุดข้อมูลนี้"}
          </strong>
          <p>
            ระบบประเมินย้อนหลังด้วยข้อมูลช่วงก่อนหน้า
            แล้วเทียบกับวิธีใช้ยอดขายวันเดียวกันของสัปดาห์ก่อน
            ผลนี้เป็นเพียงข้อมูลประกอบ
            และข้อมูลจำลองอาจไม่สะท้อนยอดขายจริงของร้าน
          </p>
        </div>
        <span className="model-score">
          {overview.model_metrics.wape == null
            ? "WAPE —"
            : "WAPE " + number(overview.model_metrics.wape) + "%"}
        </span>
      </section>
    </div>
  );
}
