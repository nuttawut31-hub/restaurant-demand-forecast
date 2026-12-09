export type DateRange = { start: string; end: string };
export type PromoMap = Record<string, string[]>;

export type ForecastSummary = {
  menu_item: string;
  batch_size?: number;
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

export type RiskMode = "lean" | "balanced" | "safe";
export type IngredientCategory = "fresh" | "dry";

export type ProcurementSummary = {
  window_days: number;
  risk_mode: RiskMode;
  items_to_order_count: number;
  total_ingredients_count: number;
  estimated_total_cost: number | null;
  items_missing_cost_count: number;
  perishability_alert_count: number;
  menus_without_recipe_count: number;
  is_sample_recipes: boolean;
};

export type WasteWindow = "30" | "90" | "all";

export type WasteMenuStat = {
  menu_item: string;
  total_wasted_units: number;
  avg_daily_wasted_units: number;
  total_prepared_units: number | null;
  waste_rate_pct: number | null;
  total_waste_cost: number | null;
  days_recorded: number;
};

export type WasteWeekdayStat = {
  weekday: number;
  label: string;
  full_label: string;
  days_count: number;
  total_wasted_units: number;
  avg_wasted_units: number;
  total_waste_cost: number | null;
};

export type WasteSummary = {
  available: boolean;
  window: WasteWindow;
  window_days: number | null;
  date_range: DateRange | null;
  waste_source: "units_wasted" | "derived_from_prepared" | "none";
  has_prepared_data: boolean;
  has_cost_data: boolean;
  totals: {
    total_wasted_units: number;
    avg_daily_wasted_units: number;
    total_prepared_units: number | null;
    waste_rate_pct: number | null;
    total_waste_cost: number | null;
    observed_days: number;
  } | null;
  by_menu: WasteMenuStat[];
  by_weekday: WasteWeekdayStat[];
  highest_waste_weekday: WasteWeekdayStat | null;
  notes: string[];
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
  procurement_summary?: ProcurementSummary;
  waste_summary?: WasteSummary;
};

export type HistoryPoint = { date: string; units_sold: number; promotion?: boolean };
export type ForecastPoint = {
  date: string;
  predicted_units: number;
  lower_units: number;
  upper_units: number;
  prep_units: number;
  promotion?: boolean;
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
  batch_size?: number;
  history: HistoryPoint[];
  forecast: ForecastPoint[];
  metrics: ForecastMetrics | null;
  model: string;
  limitations: string[];
  has_promotion_history: boolean;
  promo_dates: string[];
  is_sample: boolean;
  available_fields: string[];
};

export type Ingredient = {
  id: number;
  name: string;
  category: IngredientCategory;
  base_unit: string;
  stock_on_hand: number;
  pack_size: number | null;
  pack_label: string | null;
  pack_cost: number | null;
  shelf_life_days: number | null;
};

export type IngredientInput = Omit<Ingredient, "id">;

export type RecipeLine = {
  ingredient_id: number;
  ingredient_name: string;
  base_unit: string;
  quantity_per_dish: number;
};

export type MenuRecipe = {
  menu_item: string;
  in_active_dataset: boolean;
  batch_size?: number;
  items: RecipeLine[];
};

export type PerishabilityAlert = {
  shelf_life_days: number;
  first_batch_required: number;
  first_batch_shortfall: number;
  first_batch_packs: number | null;
  first_batch_order_quantity: number;
  first_batch_estimated_cost: number | null;
};

export type IngredientBreakdown = {
  menu_item: string;
  dishes: number;
  quantity_per_dish: number;
  total_quantity: number;
};

export type ProcurementItem = {
  ingredient_id: number;
  name: string;
  category: IngredientCategory;
  base_unit: string;
  stock_on_hand: number;
  pack_size: number | null;
  pack_label: string | null;
  pack_cost: number | null;
  shelf_life_days: number | null;
  required_quantity: number;
  shortfall_quantity: number;
  packs_to_buy: number | null;
  order_quantity: number;
  estimated_cost: number | null;
  status: "order" | "ok" | "unused";
  perishability_alert: PerishabilityAlert | null;
  breakdown: IngredientBreakdown[];
};

export type MenuDemand = {
  menu_item: string;
  batch_size?: number;
  total_dishes: number | null;
  daily_dishes: { date: string; dishes: number; promotion?: boolean }[];
  has_recipe: boolean;
  has_forecast: boolean;
  limitation: string | null;
};

export type ProcurementPlan = {
  window_days: number;
  risk_mode: RiskMode;
  date_range: DateRange | null;
  is_sample_sales: boolean;
  is_sample_recipes: boolean;
  applied_promo_map?: PromoMap;
  summary: {
    items_to_order_count: number;
    total_ingredients_count: number;
    included_menus_count: number;
    active_menus_count: number;
    estimated_total_cost: number | null;
    items_missing_cost_count: number;
    perishability_alert_count: number;
  };
  menu_demands: MenuDemand[];
  items: ProcurementItem[];
  warnings: {
    menus_without_recipe: string[];
    menus_insufficient_history: string[];
  };
};

export type UploadMode = "replace" | "append";

export type UploadCsvResult = {
  active_dataset: string;
  row_count: number;
  date_range: DateRange;
  warnings: string[];
  inventory_cleared?: boolean;
  mode?: UploadMode;
  inserted_count?: number;
  updated_count?: number;
};

export type DailySalesEntry = {
  menu_item: string;
  exists: boolean;
  units_sold: number | null;
  units_prepared: number | null;
  units_wasted: number | null;
  unit_cost: number | null;
  promotion: boolean;
};

export type DailySalesResponse = {
  date: string;
  latest_date: string | null;
  active_dataset: string;
  is_sample: boolean;
  entries: DailySalesEntry[];
};

export type DailySalesSaveEntry = {
  menu_item: string;
  units_sold: number;
  units_prepared?: number | null;
  units_wasted?: number | null;
  promotion: boolean;
};

export type DailySalesSaveResult = {
  date: string;
  saved_count: number;
  inserted_count: number;
  updated_count: number;
  row_count: number;
  date_range: DateRange;
};

export const API_ROOT = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    let detail = "ระบบไม่สามารถทำรายการได้";
    if (typeof payload.detail === "string") {
      detail = payload.detail;
    } else if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      detail = payload.detail
        .map((item: { msg?: string }) => String(item.msg ?? "").replace(/^Value error,\s*/, ""))
        .filter(Boolean)
        .join(" · ") || detail;
    }
    throw new Error(detail);
  }
  return payload as T;
}

function serializePromoMap(promoMap?: PromoMap): string | null {
  if (!promoMap) return null;
  const cleaned: PromoMap = {};
  for (const [menu, dates] of Object.entries(promoMap)) {
    const unique = Array.from(new Set(dates)).sort();
    if (unique.length > 0) cleaned[menu] = unique;
  }
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
}

export async function getOverview(): Promise<Overview> {
  return readJson<Overview>(await fetch(API_ROOT + "/api/overview"));
}

export async function getWasteAnalytics(days: WasteWindow = "30"): Promise<WasteSummary> {
  const query = new URLSearchParams({ days });
  return readJson<WasteSummary>(await fetch(API_ROOT + "/api/analytics/waste?" + query.toString()));
}

export async function getForecast(
  menuItem: string,
  horizonDays = 7,
  promoDates?: string[],
): Promise<MenuForecast> {
  const query = new URLSearchParams({ menu_item: menuItem, horizon_days: String(horizonDays) });
  if (promoDates && promoDates.length > 0) {
    query.set("promo_dates", Array.from(new Set(promoDates)).sort().join(","));
  }
  return readJson<MenuForecast>(await fetch(API_ROOT + "/api/forecast?" + query.toString()));
}

export async function uploadCsv(
  file: File,
  resetInventory = false,
  mode: UploadMode = "replace",
): Promise<UploadCsvResult> {
  const body = new FormData();
  body.append("file", file);
  body.append("reset_inventory", resetInventory ? "true" : "false");
  body.append("mode", mode);
  return readJson<UploadCsvResult>(await fetch(API_ROOT + "/api/data/upload", { method: "POST", body }));
}

export async function getDailySales(targetDate?: string): Promise<DailySalesResponse> {
  const query = targetDate ? "?" + new URLSearchParams({ target_date: targetDate }).toString() : "";
  return readJson<DailySalesResponse>(await fetch(API_ROOT + "/api/sales/daily" + query));
}

export async function saveDailySales(payload: {
  date: string;
  entries: DailySalesSaveEntry[];
}): Promise<DailySalesSaveResult> {
  return readJson<DailySalesSaveResult>(
    await fetch(API_ROOT + "/api/sales/daily", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

export async function updateMenuBatchSize(
  menuItem: string,
  batchSize: number,
): Promise<{ setting: { menu_item: string; batch_size: number } }> {
  return readJson(
    await fetch(API_ROOT + "/api/menu-settings/" + encodeURIComponent(menuItem), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ batch_size: batchSize }),
    }),
  );
}

export async function restoreSample(): Promise<{ active_dataset: string; row_count: number }> {
  return readJson(await fetch(API_ROOT + "/api/data/restore-sample", { method: "POST" }));
}

export async function getProcurementPlan(
  windowDays: number,
  riskMode: RiskMode,
  promoMap?: PromoMap,
): Promise<ProcurementPlan> {
  const query = new URLSearchParams({ window_days: String(windowDays), risk_mode: riskMode });
  const serialized = serializePromoMap(promoMap);
  if (serialized) query.set("promo_map", serialized);
  return readJson<ProcurementPlan>(await fetch(API_ROOT + "/api/procurement/plan?" + query.toString()));
}

export function getProcurementCsvUrl(
  windowDays: number,
  riskMode: RiskMode,
  promoMap?: PromoMap,
): string {
  const query = new URLSearchParams({ window_days: String(windowDays), risk_mode: riskMode });
  const serialized = serializePromoMap(promoMap);
  if (serialized) query.set("promo_map", serialized);
  return API_ROOT + "/api/procurement/plan.csv?" + query.toString();
}

export async function getIngredients(): Promise<{ is_sample_recipes: boolean; ingredients: Ingredient[] }> {
  return readJson(await fetch(API_ROOT + "/api/ingredients"));
}

export async function createIngredient(input: IngredientInput): Promise<{ ingredient: Ingredient; is_sample_recipes: boolean }> {
  return readJson(await fetch(API_ROOT + "/api/ingredients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

export async function updateIngredient(
  id: number,
  input: IngredientInput,
): Promise<{ ingredient: Ingredient; is_sample_recipes: boolean }> {
  return readJson(await fetch(API_ROOT + "/api/ingredients/" + id, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

export async function updateIngredientStock(
  id: number,
  stockOnHand: number,
): Promise<{ ingredient: Ingredient; is_sample_recipes: boolean }> {
  return readJson(await fetch(API_ROOT + "/api/ingredients/" + id + "/stock", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stock_on_hand: stockOnHand }),
  }));
}

export async function deleteIngredient(id: number): Promise<{ deleted_id: number; is_sample_recipes: boolean }> {
  return readJson(await fetch(API_ROOT + "/api/ingredients/" + id, { method: "DELETE" }));
}

export async function getRecipes(): Promise<{ is_sample_recipes: boolean; menus: MenuRecipe[] }> {
  return readJson(await fetch(API_ROOT + "/api/recipes"));
}

export async function saveMenuRecipe(
  menuItem: string,
  items: { ingredient_id: number; quantity_per_dish: number }[],
): Promise<{ recipe: { menu_item: string; items: RecipeLine[] }; is_sample_recipes: boolean }> {
  return readJson(await fetch(API_ROOT + "/api/recipes/" + encodeURIComponent(menuItem), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  }));
}
