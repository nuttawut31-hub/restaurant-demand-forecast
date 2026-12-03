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
  total_dishes: number | null;
  daily_dishes: { date: string; dishes: number }[];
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

export async function getProcurementPlan(windowDays: number, riskMode: RiskMode): Promise<ProcurementPlan> {
  const query = new URLSearchParams({ window_days: String(windowDays), risk_mode: riskMode });
  return readJson<ProcurementPlan>(await fetch(API_ROOT + "/api/procurement/plan?" + query.toString()));
}

export function getProcurementCsvUrl(windowDays: number, riskMode: RiskMode): string {
  const query = new URLSearchParams({ window_days: String(windowDays), risk_mode: riskMode });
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
