import type { MenuForecast, Overview } from "../api/client";
import { SalesChart } from "../components/SalesChart";

type Props = {
  overview: Overview;
  forecast: MenuForecast | null;
  selectedItem: string;
  onSelectItem: (item: string) => void;
  horizonDays: number;
  onHorizonChange: (days: number) => void;
};

function metric(value: number | null | undefined, suffix = "") {
  return value == null ? "—" : new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 }).format(value) + suffix;
}

export function ForecastPage({ overview, forecast, selectedItem, onSelectItem, horizonDays, onHorizonChange }: Props) {
  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <p className="eyebrow">คาดการณ์รายเมนู</p>
          <h1>เตรียมตามแนวโน้ม ไม่ใช่ความรู้สึก</h1>
          <p className="subheading">เทียบยอดขายที่ผ่านมา กับจำนวนที่โมเดลคาดไว้ในช่วง {horizonDays} วันข้างหน้า</p>
        </div>
        <span className={"dataset-pill " + (overview.is_sample ? "is-sample" : "is-uploaded")}>
          <span className="status-dot" />
          {overview.is_sample ? "ข้อมูลจำลอง" : "ชุดข้อมูล: " + overview.active_dataset}
        </span>
      </section>

      <section className="forecast-toolbar">
        <div>
          <label htmlFor="forecast-menu">เมนูที่ดู</label>
          <select id="forecast-menu" value={selectedItem} onChange={(event) => onSelectItem(event.target.value)}>
            {overview.forecast_summary.map((item) => <option key={item.menu_item}>{item.menu_item}</option>)}
          </select>
        </div>
        <div className="horizon-control">
          <label htmlFor="forecast-horizon">ช่วงคาดการณ์</label>
          <select id="forecast-horizon" value={horizonDays} onChange={(event) => onHorizonChange(Number(event.target.value))}>
            <option value={7}>7 วัน</option>
            <option value={14}>14 วัน</option>
            <option value={30}>30 วัน</option>
          </select>
        </div>
      </section>

      {forecast?.metrics ? (
        <>
          <section className="forecast-chart-panel">
            <div className="section-heading">
              <div><p className="eyebrow">ยอดขายต่อวัน</p><h2>{selectedItem}</h2></div>
              <div className="forecast-method">โมเดล: HistGradientBoosting</div>
            </div>
            <SalesChart history={forecast.history} forecast={forecast.forecast} label={selectedItem} />
          </section>

          <section className="forecast-bottom">
            <div className="prep-table-section">
              <div className="section-heading"><div><p className="eyebrow">แผนเตรียมอาหาร</p><h2>จำนวนที่แนะนำ</h2></div></div>
              <div className="forecast-table">
                <div className="forecast-table-head"><span>วันที่</span><span>คาดว่าจะขาย</span><span>เตรียมอย่างน้อย</span></div>
                {forecast.forecast.map((point) => (
                  <div className="forecast-table-row" key={point.date}>
                    <span>{new Intl.DateTimeFormat("th-TH", { weekday: "short", day: "numeric", month: "short" }).format(new Date(point.date + "T00:00:00"))}</span>
                    <span>{metric(point.predicted_units)} <small>จาน</small></span>
                    <strong>{metric(point.prep_units)} <small>จาน</small></strong>
                  </div>
                ))}
              </div>
              <p className="table-note">ช่วงต่ำ–สูงอิงจากความคลาดเคลื่อนในข้อมูลย้อนหลัง ไม่ใช่การรับประกันผล</p>
            </div>

            <aside className="quality-panel">
              <p className="eyebrow">ตรวจสอบคุณภาพโมเดล</p>
              <h2>ทำนายย้อนหลังได้ใกล้แค่ไหน</h2>
              <p className="quality-intro">ทดสอบกับข้อมูลช่วงท้ายที่ไม่ได้ใช้ฝึก แล้วเทียบกับยอดของวันเดียวกันในสัปดาห์ก่อน</p>
              <div className="quality-stat"><span>คลาดเคลื่อนเฉลี่ย (MAE)</span><strong>{metric(forecast.metrics.mae)} <small>จาน/วัน</small></strong></div>
              <div className="quality-stat"><span>คลาดเคลื่อนเทียบยอดจริง (WAPE)</span><strong>{metric(forecast.metrics.wape, "%")}</strong></div>
              <div className="quality-stat"><span>วิธีเทียบพื้นฐาน (WAPE)</span><strong>{metric(forecast.metrics.baseline_wape, "%")}</strong></div>
              <div className="quality-foot">ทดสอบย้อนหลัง {forecast.metrics.holdout_days} วัน · ใช้ข้อมูลตามลำดับเวลา</div>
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
