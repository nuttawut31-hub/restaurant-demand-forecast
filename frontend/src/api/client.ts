export type DateRange = { start: string; end: string };

export type ForecastSummary = {
  menu_item: string;
  next_day_prep_units: number | null;
  next_7_days_units: number | null;
  limitations: string[];
};

export type ModelMetrics = {
  model: string;
  mae: number | null;
  wape: number | null;
  baseline_wape: number | null;
  holdout_days: number;
};

export type Overview = {
  active_dataset: string;
  is_sample: boolean;
  date_range: DateRange;
  total_sales: number;
  total_waste: number | null;
  row_count: number;
  menu_item_count: number;
  available_fields: string[];
  forecast_summary: ForecastSummary[];
  model_metrics: ModelMetrics;
};

export type HistoryPoint = { date: string; units_sold: number };
export type ForecastPoint = {
  date: string;
  predicted_units: number;
  lower_units: number;
  upper_units: number;
  prep_units: number;
};

export type ForecastMetrics = {
  mae: number;
  wape: number | null;
  baseline_mae: number;
  baseline_wape: number | null;
  holdout_days: number;
  actual_sum: number;
  absolute_error_sum: number;
  baseline_absolute_error_sum: number;
};

export type MenuForecast = {
  menu_item: string;
  history: HistoryPoint[];
  forecast: ForecastPoint[];
  metrics: ForecastMetrics | null;
  model: string;
  limitations: string[];
  is_sample: boolean;
  available_fields: string[];
};

export const API_ROOT = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.detail === "string" ? payload.detail : "ระบบไม่สามารถทำรายการได้";
    throw new Error(detail);
  }
  return payload as T;
}

export async function getOverview(): Promise<Overview> {
  return readJson<Overview>(await fetch(API_ROOT + "/api/overview"));
}

export async function getForecast(menuItem: string, horizonDays = 7): Promise<MenuForecast> {
  const query = new URLSearchParams({ menu_item: menuItem, horizon_days: String(horizonDays) });
  return readJson<MenuForecast>(await fetch(API_ROOT + "/api/forecast?" + query.toString()));
}

export async function uploadCsv(file: File): Promise<{
  active_dataset: string;
  row_count: number;
  date_range: DateRange;
  warnings: string[];
}> {
  const body = new FormData();
  body.append("file", file);
  return readJson(await fetch(API_ROOT + "/api/data/upload", { method: "POST", body }));
}

export async function restoreSample(): Promise<{ active_dataset: string; row_count: number }> {
  return readJson(await fetch(API_ROOT + "/api/data/restore-sample", { method: "POST" }));
}
