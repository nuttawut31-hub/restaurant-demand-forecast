import type { ForecastPoint, HistoryPoint } from "../api/client";

type Props = {
  history: HistoryPoint[];
  forecast: ForecastPoint[];
  label: string;
};

const width = 900;
const height = 316;
const left = 62;
const right = 28;
const top = 22;
const bottom = 48;

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(new Date(value + "T00:00:00"));
}

export function SalesChart({ history, forecast, label }: Props) {
  if (!history.length && !forecast.length) {
    return <div className="chart-empty">ยังไม่มีข้อมูลพอสำหรับแสดงกราฟ</div>;
  }

  const actual = history.map((point) => point.units_sold);
  const projected = forecast.map((point) => point.predicted_units);
  const hasPromoForecast = forecast.some((point) => point.promotion);
  const allValues = [...actual, ...forecast.flatMap((point) => [point.lower_units, point.upper_units])];
  const maximum = Math.max(10, ...allValues) * 1.15;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const total = Math.max(1, actual.length + forecast.length - 1);
  const x = (index: number) => left + (index / total) * plotWidth;
  const y = (value: number) => top + plotHeight - (value / maximum) * plotHeight;
  const linePath = (points: number[], offset = 0) =>
    points.map((value, index) => (index === 0 ? "M " : "L ") + x(index + offset) + " " + y(value)).join(" ");

  const joinedForecast = actual.length ? [actual[actual.length - 1], ...projected] : projected;
  const forecastOffset = Math.max(0, actual.length - 1);
  const line = linePath(joinedForecast, forecastOffset);
  const upper = forecast.map((point, index) =>
    (index === 0 ? "M " : "L ") + x(actual.length + index) + " " + y(point.upper_units),
  ).join(" ");
  const lower = [...forecast].reverse().map((point, index) => {
    const sourceIndex = forecast.length - 1 - index;
    return "L " + x(actual.length + sourceIndex) + " " + y(point.lower_units);
  }).join(" ");
  const band = forecast.length ? upper + " " + lower + " Z" : "";
  const dividerX = x(Math.max(0, actual.length - 1)) + (actual.length ? plotWidth / total / 2 : 0);
  const yTicks = [0, Math.round(maximum / 2), Math.round(maximum)];
  const midX = actual.length > 1 ? x(actual.length - 1) : null;
  const showMidLabel =
    midX != null &&
    midX - left >= 95 &&
    (forecast.length === 0 || width - right - midX >= 95);

  return (
    <div className="chart-frame">
      <div className="chart-legend">
        <span><i className="legend-dot legend-actual" />ยอดขายจริง</span>
        <span><i className="legend-dot legend-forecast" />คาดการณ์</span>
        <span><i className="legend-band" />ช่วงที่เป็นไปได้</span>
        {hasPromoForecast && <span><i className="legend-dot legend-promo" />วันจำลองโปรโมชัน</span>}
      </div>
      <svg className="sales-chart" viewBox={"0 0 " + width + " " + height} role="img" aria-label={"กราฟยอดขายจริงและยอดคาดการณ์ของ " + label}>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="chart-grid" />
            <text x={left - 12} y={y(tick) + 5} textAnchor="end" className="chart-axis">{tick.toLocaleString("th-TH")}</text>
          </g>
        ))}
        {band && <path d={band} className="chart-range" />}
        {actual.length > 0 && <path d={linePath(actual)} className="chart-actual-line" />}
        {forecast.length > 0 && <path d={line} className="chart-forecast-line" />}
        {actual.length > 0 && <line x1={dividerX} x2={dividerX} y1={top} y2={height - bottom} className="chart-divider" />}
        {actual.length > 0 && <circle cx={x(actual.length - 1)} cy={y(actual[actual.length - 1])} r="5" className="chart-point-actual" />}
        {forecast.map((point, index) => (
          <circle
            key={point.date}
            cx={x(actual.length + index)}
            cy={y(point.predicted_units)}
            r={point.promotion ? "6.5" : "4.5"}
            className={point.promotion ? "chart-point-promo" : "chart-point-forecast"}
          />
        ))}
        <text x={left} y={height - 12} className="chart-axis">{dateLabel(actual.length ? history[0].date : forecast[0].date)}</text>
        {showMidLabel && midX != null && (
          <text
            x={midX}
            y={height - 12}
            textAnchor={forecast.length === 0 ? "end" : "middle"}
            className="chart-axis"
          >
            {dateLabel(history[history.length - 1].date)}
          </text>
        )}
        {forecast.length > 0 && <text x={width - right} y={height - 12} textAnchor="end" className="chart-axis">{dateLabel(forecast[forecast.length - 1].date)}</text>}
      </svg>
      <div className="chart-footnote">เส้นแบ่งแสดงจุดเริ่มต้นของการคาดการณ์ · หน่วย: จานต่อวัน</div>
    </div>
  );
}
