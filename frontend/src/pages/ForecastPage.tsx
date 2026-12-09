import type { MenuForecast, Overview, PromoMap } from "../api/client";
import { PosMenuSelector } from "../components/PosMenuSelector";
import { SalesChart } from "../components/SalesChart";

type Props = {
  overview: Overview;
  forecast: MenuForecast | null;
  selectedItem: string;
  onSelectItem: (item: string) => void;
  horizonDays: number;
  onHorizonChange: (days: number) => void;
  promoMap: PromoMap;
  onToggleMenuPromo: (menuItem: string, dateStr: string) => void;
  onToggleStorePromo: (dateStr: string) => void;
  onClearPromos: () => void;
};

const HORIZON_OPTIONS = [7, 14, 30];

function metric(value: number | null | undefined, suffix = "") {
  return value == null
    ? "—"
    : new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 }).format(
        value,
      ) + suffix;
}

export function ForecastPage({
  overview,
  forecast,
  selectedItem,
  onSelectItem,
  horizonDays,
  onHorizonChange,
  promoMap,
  onToggleMenuPromo,
  onToggleStorePromo,
  onClearPromos,
}: Props) {
  const allMenus = overview.forecast_summary.map((item) => item.menu_item);
  const selectedPromos = new Set(promoMap[selectedItem] ?? []);
  const totalSimulatedEntries = Object.values(promoMap).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const canSimulatePromo = Boolean(forecast?.has_promotion_history);

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <p className="eyebrow">คาดการณ์รายเมนู</p>
          <h1>เตรียมตามแนวโน้ม ไม่ใช่ความรู้สึก</h1>
          <p className="subheading">
            เทียบยอดขายที่ผ่านมา กับจำนวนที่โมเดลคาดไว้ในช่วง {horizonDays}{" "}
            วันข้างหน้า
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

      <section
        className="forecast-toolbar pos-forecast-toolbar"
        aria-label="ตัวเลือกเมนูและช่วงคาดการณ์"
      >
        <div className="forecast-menu-picker">
          <span className="control-label">เมนูที่ดู</span>
          <PosMenuSelector
            items={overview.forecast_summary}
            selectedItem={selectedItem}
            onSelect={onSelectItem}
            ariaLabel="เลือกเมนูที่ต้องการคาดการณ์"
            showNextDayBadge
          />
        </div>
        <div className="horizon-control">
          <span className="control-label">ช่วงคาดการณ์</span>
          <div
            className="segmented-pills"
            role="group"
            aria-label="เลือกช่วงวันคาดการณ์"
          >
            {HORIZON_OPTIONS.map((days) => (
              <button
                key={days}
                type="button"
                className={
                  "seg-pill " + (horizonDays === days ? "is-active" : "")
                }
                aria-pressed={horizonDays === days}
                onClick={() => onHorizonChange(days)}
              >
                {days} วัน
              </button>
            ))}
          </div>
        </div>
      </section>

      {forecast?.metrics ? (
        <>
          <section className="forecast-chart-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">ยอดขายต่อวัน</p>
                <h2>{selectedItem}</h2>
              </div>
              <div className="forecast-method">
                โมเดล: HistGradientBoosting · ปฏิทิน & โปรโมชัน
              </div>
            </div>
            <SalesChart
              history={forecast.history}
              forecast={forecast.forecast}
              label={selectedItem}
            />
          </section>

          <section className="forecast-bottom">
            <div className="prep-table-section">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">แผนเตรียมอาหาร</p>
                  <h2>จำนวนที่แนะนำ & จำลองโปรโมชัน</h2>
                </div>
                <div className="forecast-head-pills">
                  {(forecast.batch_size ?? 1) > 1 && (
                    <span className="batch-info-pill">
                      ขนาดชุดเตรียมขั้นต่ำ: ชุดละ {forecast.batch_size} จาน
                    </span>
                  )}
                  {canSimulatePromo && totalSimulatedEntries > 0 && (
                    <button
                      type="button"
                      className="button-secondary btn-xs"
                      onClick={onClearPromos}
                    >
                      ล้างวันโปรทั้งหมด ({totalSimulatedEntries})
                    </button>
                  )}
                </div>
              </div>

              {!canSimulatePromo ? (
                <div className="promo-sim-banner is-disabled" role="status">
                  ชุดข้อมูลนี้ยังไม่มีประวัติวันโปรโมชัน
                  โมเดลจึงยังไม่สามารถคำนวณผลโปรโมชันได้
                </div>
              ) : (
                <div className="promo-sim-banner">
                  <span>
                    แตะปุ่ม <strong>จัดโปร</strong>{" "}
                    ในวันที่ต้องการจำลองเพื่อดูผลต่อยอดเตรียมและใบสั่งซื้อทันที
                  </span>
                  {selectedPromos.size > 0 && (
                    <span className="promo-sim-count">
                      กำลังจำลองเมนูนี้ {selectedPromos.size} วัน
                    </span>
                  )}
                </div>
              )}

              <div className="forecast-table is-promo-table">
                <div className="forecast-table-head">
                  <span>วันที่</span>
                  <span>คาดว่าจะขาย</span>
                  <span>เตรียมอย่างน้อย</span>
                  <span>โปรโมชัน (จำลอง)</span>
                </div>
                {forecast.forecast.map((point) => {
                  const isPromo = Boolean(point.promotion);
                  const isStoreWide =
                    allMenus.length > 1 &&
                    allMenus.every((menu) =>
                      (promoMap[menu] ?? []).includes(point.date),
                    );
                  return (
                    <div
                      className={
                        "forecast-table-row " + (isPromo ? "is-promo-row" : "")
                      }
                      key={point.date}
                    >
                      <span>
                        {new Intl.DateTimeFormat("th-TH", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        }).format(new Date(point.date + "T00:00:00"))}
                      </span>
                      <span>
                        {metric(point.predicted_units)} <small>จาน</small>
                        <em className="forecast-range-hint">
                          ({metric(point.lower_units)}–
                          {metric(point.upper_units)})
                        </em>
                      </span>
                      <strong>
                        {metric(point.prep_units)} <small>จาน</small>
                      </strong>
                      <div className="promo-row-actions">
                        <button
                          type="button"
                          className={
                            "promo-toggle-btn " + (isPromo ? "is-active" : "")
                          }
                          aria-pressed={isPromo}
                          disabled={!canSimulatePromo}
                          onClick={() =>
                            onToggleMenuPromo(selectedItem, point.date)
                          }
                        >
                          {isPromo ? "จัดโปร ✓" : "ปกติ"}
                        </button>
                        {canSimulatePromo && allMenus.length > 1 && (
                          <button
                            type="button"
                            className={
                              "promo-all-btn " +
                              (isStoreWide ? "is-active" : "")
                            }
                            aria-pressed={isStoreWide}
                            title={
                              isStoreWide
                                ? "ยกเลิกโปรทั้งร้านวันนี้"
                                : "ใช้โปรวันนี้กับทุกเมนู"
                            }
                            onClick={() => onToggleStorePromo(point.date)}
                          >
                            {isStoreWide ? "ทั้งร้าน ✓" : "ทุกเมนู"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="table-note">
                ช่วงต่ำ–สูงอิงจากความคลาดเคลื่อนย้อนหลังแยกตามระยะวันพยากรณ์
                ไม่ใช่การรับประกันผล ·
                วันโปรโมชันจำลองจะถูกส่งต่อไปคำนวณในหน้าจัดซื้อด้วย
              </p>
            </div>

            <aside className="quality-panel">
              <p className="eyebrow">ตรวจสอบคุณภาพโมเดล</p>
              <h2>ทำนายย้อนหลังได้ใกล้แค่ไหน</h2>
              <p className="quality-intro">
                ทดสอบกับข้อมูลช่วงท้ายที่ไม่ได้ใช้ฝึก
                แล้วเทียบกับยอดของวันเดียวกันในสัปดาห์ก่อน
              </p>
              <div className="quality-stat">
                <span>คลาดเคลื่อนเฉลี่ย (MAE)</span>
                <strong>
                  {metric(forecast.metrics.mae)} <small>จาน/วัน</small>
                </strong>
              </div>
              <div className="quality-stat">
                <span>คลาดเคลื่อนเทียบยอดจริง (WAPE)</span>
                <strong>{metric(forecast.metrics.wape, "%")}</strong>
              </div>
              <div className="quality-stat">
                <span>วิธีเทียบพื้นฐาน (WAPE)</span>
                <strong>{metric(forecast.metrics.baseline_wape, "%")}</strong>
              </div>
              <div className="quality-foot">
                ทดสอบย้อนหลัง {forecast.metrics.holdout_days} วันล่าสุด ·
                ช่วงความไม่แน่นอนขยายตามระยะวันพยากรณ์
              </div>
            </aside>
          </section>
        </>
      ) : (
        <div className="insufficient-panel">
          <div className="insufficient-icon">↗</div>
          <h2>ยังคาดการณ์เมนูนี้ไม่ได้</h2>
          <p>{forecast?.limitations[0] ?? "กำลังโหลดข้อมูลการคาดการณ์"}</p>
          <span>ต้องมีข้อมูลรายวันอย่างน้อย 90 วันต่อเมนู</span>
        </div>
      )}
    </div>
  );
}
