import { useEffect, useMemo, useState } from "react";
import {
  createIngredient,
  deleteIngredient,
  getIngredients,
  getProcurementPlan,
  getRecipes,
  saveMenuRecipe,
  updateIngredient,
  updateIngredientStock,
  updateMenuBatchSize,
  type Ingredient,
  type IngredientInput,
  type MenuRecipe,
  type Overview,
  type ProcurementPlan,
  type PromoMap,
  type RiskMode,
} from "../api/client";
import { RecipeManagerPanel } from "../components/RecipeManagerPanel";
import { ShoppingPlanPanel } from "../components/ShoppingPlanPanel";

type SubView = "plan" | "recipes";

type Props = {
  overview: Overview;
  datasetVersion: number;
  promoMap: PromoMap;
  onClearPromos: () => void;
  onDataChanged: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
};

export function ProcurementPage({
  overview,
  datasetVersion,
  promoMap,
  onClearPromos,
  onDataChanged,
  onNotice,
  onError,
}: Props) {
  const [subView, setSubView] = useState<SubView>("plan");
  const [windowDays, setWindowDays] = useState(3);
  const [riskMode, setRiskMode] = useState<RiskMode>("balanced");
  const [plan, setPlan] = useState<ProcurementPlan | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<MenuRecipe[]>([]);
  const [isSampleRecipes, setIsSampleRecipes] = useState(true);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [busy, setBusy] = useState(false);

  const promoMapKey = useMemo(() => JSON.stringify(promoMap), [promoMap]);

  useEffect(() => {
    let active = true;
    const parsedPromoMap = JSON.parse(promoMapKey) as PromoMap;
    getProcurementPlan(windowDays, riskMode, parsedPromoMap)
      .then((data) => {
        if (!active) return;
        setPlan(data);
        setIsSampleRecipes(data.is_sample_recipes);
      })
      .catch((reason: unknown) => {
        if (active)
          onError(
            reason instanceof Error ? reason.message : "โหลดแผนจัดซื้อไม่ได้",
          );
      })
      .finally(() => {
        if (active) setLoadingPlan(false);
      });
    return () => {
      active = false;
    };
  }, [
    windowDays,
    riskMode,
    promoMapKey,
    overview.active_dataset,
    overview.row_count,
    datasetVersion,
    onError,
  ]);

  useEffect(() => {
    let active = true;
    Promise.all([getIngredients(), getRecipes()])
      .then(([ingRes, recRes]) => {
        if (!active) return;
        setIngredients(ingRes.ingredients);
        setRecipes(recRes.menus);
        setIsSampleRecipes(ingRes.is_sample_recipes);
      })
      .catch((reason: unknown) => {
        if (active)
          onError(
            reason instanceof Error
              ? reason.message
              : "โหลดข้อมูลสูตรและวัตถุดิบไม่ได้",
          );
      });
    return () => {
      active = false;
    };
  }, [overview.active_dataset, overview.row_count, datasetVersion, onError]);

  function handleWindowChange(days: number) {
    setLoadingPlan(true);
    setWindowDays(days);
  }

  function handleRiskModeChange(mode: RiskMode) {
    setLoadingPlan(true);
    setRiskMode(mode);
  }

  async function refreshAll(message?: string) {
    const [nextPlan, ingRes, recRes] = await Promise.all([
      getProcurementPlan(windowDays, riskMode, promoMap),
      getIngredients(),
      getRecipes(),
    ]);
    setPlan(nextPlan);
    setIngredients(ingRes.ingredients);
    setRecipes(recRes.menus);
    setIsSampleRecipes(ingRes.is_sample_recipes);
    await onDataChanged();
    if (message) onNotice(message);
  }

  async function handleUpdateStock(ingredientId: number, stockOnHand: number) {
    onError("");
    try {
      const res = await updateIngredientStock(ingredientId, stockOnHand);
      await refreshAll(`อัปเดตสต็อก "${res.ingredient.name}" แล้ว`);
    } catch (reason) {
      onError(
        reason instanceof Error ? reason.message : "อัปเดตสต็อกไม่สำเร็จ",
      );
    }
  }

  async function handleSaveRecipe(
    menuItem: string,
    items: { ingredient_id: number; quantity_per_dish: number }[],
    batchSize?: number,
  ) {
    setBusy(true);
    onError("");
    try {
      await saveMenuRecipe(menuItem, items);
      if (batchSize != null) {
        await updateMenuBatchSize(menuItem, batchSize);
      }
      const message =
        batchSize != null
          ? `บันทึกสูตรและตั้งค่าชุดเตรียม "${menuItem}" (ชุดละ ${batchSize} จาน) แล้ว`
          : `บันทึกสูตร "${menuItem}" แล้ว`;
      await refreshAll(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateBatchSize(menuItem: string, batchSize: number) {
    setBusy(true);
    onError("");
    try {
      await updateMenuBatchSize(menuItem, batchSize);
      await refreshAll(
        `ตั้งค่าชุดเตรียม "${menuItem}" เป็นชุดละ ${batchSize} จานแล้ว`,
      );
    } catch (reason) {
      onError(
        reason instanceof Error
          ? reason.message
          : "บันทึกขนาดชุดเตรียมไม่สำเร็จ",
      );
      throw reason;
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateIngredient(input: IngredientInput) {
    setBusy(true);
    onError("");
    try {
      const res = await createIngredient(input);
      await refreshAll(`เพิ่มวัตถุดิบ "${res.ingredient.name}" แล้ว`);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateIngredient(id: number, input: IngredientInput) {
    setBusy(true);
    onError("");
    try {
      const res = await updateIngredient(id, input);
      await refreshAll(`แก้ไขข้อมูล "${res.ingredient.name}" แล้ว`);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteIngredient(id: number) {
    setBusy(true);
    onError("");
    try {
      await deleteIngredient(id);
      await refreshAll("ลบวัตถุดิบออกจากคลังแล้ว");
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "ลบวัตถุดิบไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  const showSampleBadge = overview.is_sample || isSampleRecipes;
  const missingRecipeCount = plan?.warnings.menus_without_recipe.length ?? 0;

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <p className="eyebrow">วัตถุดิบและจัดซื้อ</p>
          <h1>แปลงยอดขายเป็นใบสั่งซื้อของสด</h1>
          <p className="subheading">
            คำนวณปริมาณวัตถุดิบจากสูตรอาหาร หักสต็อกคงเหลือ
            และแจ้งเตือนของสดที่ควรแบ่งซื้อ
          </p>
        </div>
        <div
          className={
            "dataset-pill " + (showSampleBadge ? "is-sample" : "is-uploaded")
          }
        >
          <span className="status-dot" />
          {overview.is_sample && isSampleRecipes
            ? "ข้อมูลจำลอง (ยอดขาย + สูตร)"
            : isSampleRecipes
              ? "สูตรและสต็อกจำลอง"
              : overview.is_sample
                ? "ยอดขายจำลอง · สูตรที่แก้ไขเอง"
                : "ชุดข้อมูล: " + overview.active_dataset}
        </div>
      </section>

      <div
        className="subnav-tabs"
        role="tablist"
        aria-label="มุมมองย่อยวัตถุดิบและจัดซื้อ"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subView === "plan"}
          className={"subnav-tab " + (subView === "plan" ? "is-active" : "")}
          onClick={() => setSubView("plan")}
        >
          แผนจัดซื้อและสต็อก
          {plan && plan.summary.items_to_order_count > 0 && (
            <span className="subnav-badge">
              {plan.summary.items_to_order_count}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "recipes"}
          className={"subnav-tab " + (subView === "recipes" ? "is-active" : "")}
          onClick={() => setSubView("recipes")}
        >
          สูตรอาหารและวัตถุดิบ
          {missingRecipeCount > 0 && (
            <span className="subnav-badge is-warn">! {missingRecipeCount}</span>
          )}
        </button>
      </div>

      {subView === "plan" ? (
        <ShoppingPlanPanel
          plan={plan}
          loading={loadingPlan}
          windowDays={windowDays}
          riskMode={riskMode}
          promoMap={promoMap}
          onClearPromos={onClearPromos}
          onWindowChange={handleWindowChange}
          onRiskModeChange={handleRiskModeChange}
          onUpdateStock={handleUpdateStock}
          onOpenRecipes={() => setSubView("recipes")}
        />
      ) : (
        <RecipeManagerPanel
          ingredients={ingredients}
          recipes={recipes}
          busy={busy}
          onSaveRecipe={handleSaveRecipe}
          onUpdateBatchSize={handleUpdateBatchSize}
          onCreateIngredient={handleCreateIngredient}
          onUpdateIngredient={handleUpdateIngredient}
          onDeleteIngredient={handleDeleteIngredient}
        />
      )}
    </div>
  );
}
