import { useState, type FormEvent } from "react";
import type {
  Ingredient,
  IngredientCategory,
  IngredientInput,
  MenuRecipe,
} from "../api/client";
import { formatBaht, formatQuantity } from "../utils/format";

type Props = {
  ingredients: Ingredient[];
  recipes: MenuRecipe[];
  busy: boolean;
  onSaveRecipe: (menuItem: string, items: { ingredient_id: number; quantity_per_dish: number }[]) => Promise<void>;
  onCreateIngredient: (input: IngredientInput) => Promise<void>;
  onUpdateIngredient: (id: number, input: IngredientInput) => Promise<void>;
  onDeleteIngredient: (id: number) => Promise<void>;
};

type DraftRecipeRow = {
  key: string;
  ingredient_id: string;
  quantity_per_dish: string;
};

type IngredientFormState = {
  name: string;
  category: IngredientCategory;
  base_unit: string;
  stock_on_hand: string;
  pack_size: string;
  pack_label: string;
  pack_cost: string;
  shelf_life_days: string;
};

const EMPTY_FORM: IngredientFormState = {
  name: "",
  category: "fresh",
  base_unit: "กรัม",
  stock_on_hand: "0",
  pack_size: "",
  pack_label: "",
  pack_cost: "",
  shelf_life_days: "",
};

function toFormState(item: Ingredient): IngredientFormState {
  return {
    name: item.name,
    category: item.category,
    base_unit: item.base_unit,
    stock_on_hand: String(item.stock_on_hand),
    pack_size: item.pack_size == null ? "" : String(item.pack_size),
    pack_label: item.pack_label ?? "",
    pack_cost: item.pack_cost == null ? "" : String(item.pack_cost),
    shelf_life_days: item.shelf_life_days == null ? "" : String(item.shelf_life_days),
  };
}

function getRecipeStep(baseUnit: string | undefined, currentValue: number): number {
  const unit = (baseUnit ?? "").trim();
  if (unit === "กรัม" || unit === "มล.") {
    return currentValue <= 20 ? 5 : 10;
  }
  return 1;
}

type RecipeEditorFormProps = {
  menu: MenuRecipe;
  ingredients: Ingredient[];
  busy: boolean;
  onSaveRecipe: (menuItem: string, items: { ingredient_id: number; quantity_per_dish: number }[]) => Promise<void>;
};

function RecipeEditorForm({ menu, ingredients, busy, onSaveRecipe }: RecipeEditorFormProps) {
  const [recipeRows, setRecipeRows] = useState<DraftRecipeRow[]>(() =>
    menu.items.map((line, index) => ({
      key: `${menu.menu_item}-${line.ingredient_id}-${index}`,
      ingredient_id: String(line.ingredient_id),
      quantity_per_dish: String(line.quantity_per_dish),
    })),
  );
  const [recipeError, setRecipeError] = useState("");
  const [savingRecipe, setSavingRecipe] = useState(false);

  const ingredientById = new Map(ingredients.map((item) => [String(item.id), item]));

  function addRecipeRow() {
    const usedIds = new Set(recipeRows.map((row) => row.ingredient_id));
    const available = ingredients.find((ing) => !usedIds.has(String(ing.id)));
    if (!available) {
      setRecipeError("เพิ่มวัตถุดิบครบทุกรายการในคลังแล้ว หากต้องการเพิ่มให้สร้างวัตถุดิบใหม่ด้านล่างก่อน");
      return;
    }
    setRecipeError("");
    setRecipeRows((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${Math.random()}`,
        ingredient_id: String(available.id),
        quantity_per_dish: "50",
      },
    ]);
  }

  function stepRecipeQty(rowKey: string, baseUnit: string | undefined, direction: -1 | 1) {
    setRecipeRows((prev) =>
      prev.map((item) => {
        if (item.key !== rowKey) return item;
        const current = Number(item.quantity_per_dish);
        const safeCurrent = Number.isNaN(current) || current <= 0 ? 0 : current;
        const step = getRecipeStep(baseUnit, safeCurrent);
        const minVal = baseUnit === "กรัม" || baseUnit === "มล." ? 1 : 0.5;
        const nextVal = Math.max(minVal, Math.round((safeCurrent + direction * step) * 100) / 100);
        return { ...item, quantity_per_dish: String(nextVal) };
      }),
    );
  }

  async function handleRecipeSubmit(event: FormEvent) {
    event.preventDefault();
    setRecipeError("");
    const parsed: { ingredient_id: number; quantity_per_dish: number }[] = [];
    const seen = new Set<number>();
    for (const row of recipeRows) {
      const ingId = Number(row.ingredient_id);
      const qty = Number(row.quantity_per_dish);
      if (!ingId || Number.isNaN(qty) || qty <= 0) {
        setRecipeError("กรุณากรอกปริมาณต่อจานให้มากกว่า 0 ทุกแถว");
        return;
      }
      if (seen.has(ingId)) {
        setRecipeError("มีวัตถุดิบซ้ำกันในสูตรเดียวกัน กรุณาลบแถวที่ซ้ำออก");
        return;
      }
      seen.add(ingId);
      parsed.push({ ingredient_id: ingId, quantity_per_dish: qty });
    }

    setSavingRecipe(true);
    try {
      await onSaveRecipe(menu.menu_item, parsed);
    } catch (reason) {
      setRecipeError(reason instanceof Error ? reason.message : "บันทึกสูตรไม่สำเร็จ");
    } finally {
      setSavingRecipe(false);
    }
  }

  return (
    <form className="recipe-form" onSubmit={handleRecipeSubmit}>
      <div className="recipe-form-head">
        <div>
          <strong>{menu.menu_item}</strong>
          {!menu.in_active_dataset && (
            <span className="inactive-tag">ไม่อยู่ในชุดยอดขายปัจจุบัน</span>
          )}
        </div>
        <button type="button" className="button-secondary" onClick={addRecipeRow} disabled={ingredients.length === 0}>
          + เพิ่มวัตถุดิบในสูตร
        </button>
      </div>

      {recipeRows.length === 0 ? (
        <div className="recipe-empty">
          ยังไม่ได้กำหนดวัตถุดิบสำหรับเมนูนี้ กดปุ่ม "+ เพิ่มวัตถุดิบในสูตร" เพื่อเริ่มต้น
        </div>
      ) : (
        <div className="recipe-lines">
          {recipeRows.map((row) => {
            const chosen = ingredientById.get(row.ingredient_id);
            return (
              <div className="recipe-line-row" key={row.key}>
                <select
                  aria-label="เลือกวัตถุดิบ"
                  value={row.ingredient_id}
                  onChange={(event) =>
                    setRecipeRows((prev) =>
                      prev.map((item) =>
                        item.key === row.key ? { ...item, ingredient_id: event.target.value } : item,
                      ),
                    )
                  }
                >
                  {ingredients.map((ing) => (
                    <option key={ing.id} value={String(ing.id)}>
                      {ing.name} ({ing.base_unit})
                    </option>
                  ))}
                </select>

                <div className="recipe-qty-input">
                  <button
                    type="button"
                    className="recipe-step-btn"
                    aria-label={`ลดปริมาณ ${chosen?.name ?? "วัตถุดิบ"}`}
                    onClick={() => stepRecipeQty(row.key, chosen?.base_unit, -1)}
                  >
                    −
                  </button>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="any"
                    aria-label="ปริมาณต่อจาน"
                    value={row.quantity_per_dish}
                    onChange={(event) =>
                      setRecipeRows((prev) =>
                        prev.map((item) =>
                          item.key === row.key ? { ...item, quantity_per_dish: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="recipe-step-btn"
                    aria-label={`เพิ่มปริมาณ ${chosen?.name ?? "วัตถุดิบ"}`}
                    onClick={() => stepRecipeQty(row.key, chosen?.base_unit, 1)}
                  >
                    +
                  </button>
                  <span>{chosen?.base_unit ?? ""}/จาน</span>
                </div>

                <button
                  type="button"
                  className="icon-remove-btn"
                  aria-label="ลบแถวนี้"
                  onClick={() => setRecipeRows((prev) => prev.filter((item) => item.key !== row.key))}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      {recipeError && <div className="inline-error" role="alert">{recipeError}</div>}

      <div className="recipe-form-actions">
        <button type="submit" className="button-primary" disabled={savingRecipe || busy}>
          {savingRecipe ? "กำลังบันทึกสูตร..." : "บันทึกสูตรเมนูนี้"}
        </button>
      </div>
    </form>
  );
}

export function RecipeManagerPanel({
  ingredients,
  recipes,
  busy,
  onSaveRecipe,
  onCreateIngredient,
  onUpdateIngredient,
  onDeleteIngredient,
}: Props) {
  const [selectedMenu, setSelectedMenu] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<IngredientFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [savingIng, setSavingIng] = useState(false);

  const defaultMenu =
    recipes.find((menu) => menu.in_active_dataset && menu.items.length === 0)?.menu_item ??
    recipes[0]?.menu_item ??
    "";
  const effectiveMenu =
    selectedMenu && recipes.some((menu) => menu.menu_item === selectedMenu)
      ? selectedMenu
      : defaultMenu;
  const activeMenuObj = recipes.find((menu) => menu.menu_item === effectiveMenu);
  const editorKey = activeMenuObj
    ? `${activeMenuObj.menu_item}:${activeMenuObj.items.map((l) => `${l.ingredient_id}=${l.quantity_per_dish}`).join(",")}`
    : "empty";

  function openNewForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError("");
    setFormOpen(true);
  }

  function openEditForm(item: Ingredient) {
    setEditingId(item.id);
    setForm(toFormState(item));
    setFormError("");
    setFormOpen(true);
  }

  async function handleIngredientSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    const name = form.name.trim();
    const baseUnit = form.base_unit.trim();
    const stock = Number(form.stock_on_hand);
    const packSize = form.pack_size.trim() === "" ? null : Number(form.pack_size);
    const packCost = form.pack_cost.trim() === "" ? null : Number(form.pack_cost);
    const shelfLife = form.shelf_life_days.trim() === "" ? null : Number(form.shelf_life_days);

    if (!name) {
      setFormError("กรุณาระบุชื่อวัตถุดิบ");
      return;
    }
    if (!baseUnit) {
      setFormError("กรุณาระบุหน่วยฐาน เช่น กรัม มล. ฟอง");
      return;
    }
    if (Number.isNaN(stock) || stock < 0) {
      setFormError("สต็อกคงเหลือต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป");
      return;
    }
    if (packSize != null && (Number.isNaN(packSize) || packSize <= 0)) {
      setFormError("ขนาดแพ็กต้องมากกว่า 0");
      return;
    }
    if (packCost != null && (Number.isNaN(packCost) || packCost < 0)) {
      setFormError("ราคาต่อแพ็กต้องไม่ติดลบ");
      return;
    }
    if (packCost != null && packSize == null) {
      setFormError("หากระบุราคาต่อแพ็ก กรุณาระบุขนาดแพ็กด้วย");
      return;
    }
    if (shelfLife != null && (!Number.isInteger(shelfLife) || shelfLife < 1)) {
      setFormError("อายุการเก็บต้องเป็นจำนวนเต็มตั้งแต่ 1 วันขึ้นไป");
      return;
    }

    const payload: IngredientInput = {
      name,
      category: form.category,
      base_unit: baseUnit,
      stock_on_hand: stock,
      pack_size: packSize,
      pack_label: form.pack_label.trim() || null,
      pack_cost: packCost,
      shelf_life_days: shelfLife,
    };

    setSavingIng(true);
    try {
      if (editingId == null) {
        await onCreateIngredient(payload);
      } else {
        await onUpdateIngredient(editingId, payload);
      }
      setFormOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "บันทึกวัตถุดิบไม่สำเร็จ");
    } finally {
      setSavingIng(false);
    }
  }

  async function handleDelete(item: Ingredient) {
    const usedIn = recipes.filter((menu) => menu.items.some((line) => line.ingredient_id === item.id));
    const extra = usedIn.length > 0
      ? `\nวัตถุดิบนี้ถูกใช้อยู่ในสูตร ${usedIn.map((m) => m.menu_item).join(", ")} และจะถูกลบออกจากสูตรเหล่านั้นด้วย`
      : "";
    if (!window.confirm(`ลบวัตถุดิบ "${item.name}" ออกจากคลังหรือไม่?${extra}`)) return;
    await onDeleteIngredient(item.id);
  }

  return (
    <div className="recipe-manager-grid">
      <section className="manager-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">สูตรอาหาร (Recipe / BOM)</p>
            <h2>กำหนดวัตถุดิบต่อ 1 จาน</h2>
          </div>
        </div>

        <div className="menu-pill-list" role="tablist" aria-label="เลือกเมนูเพื่อแก้สูตร">
          {recipes.map((menu) => {
            const isSelected = menu.menu_item === effectiveMenu;
            const needsRecipe = menu.in_active_dataset && menu.items.length === 0;
            return (
              <button
                key={menu.menu_item}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={"menu-pill " + (isSelected ? "is-active" : "") + (needsRecipe ? " is-missing" : "")}
                onClick={() => setSelectedMenu(menu.menu_item)}
              >
                <span>{menu.menu_item}</span>
                {needsRecipe ? (
                  <em>ยังไม่มีสูตร</em>
                ) : (
                  <small>{menu.items.length} รายการ</small>
                )}
              </button>
            );
          })}
        </div>

        {activeMenuObj ? (
          <RecipeEditorForm
            key={editorKey}
            menu={activeMenuObj}
            ingredients={ingredients}
            busy={busy}
            onSaveRecipe={onSaveRecipe}
          />
        ) : (
          <div className="recipe-empty">ยังไม่มีเมนูในระบบ</div>
        )}
      </section>

      <section className="manager-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">คลังวัตถุดิบ</p>
            <h2>หน่วยนับ แพ็กสั่งซื้อ และอายุเก็บ ({ingredients.length})</h2>
          </div>
          <button type="button" className="button-primary" onClick={openNewForm}>
            + เพิ่มวัตถุดิบใหม่
          </button>
        </div>

        {formOpen && (
          <form className="ingredient-form" onSubmit={handleIngredientSubmit}>
            <div className="ingredient-form-title">
              <strong>{editingId == null ? "เพิ่มวัตถุดิบใหม่" : "แก้ไขข้อมูลวัตถุดิบ"}</strong>
              <button type="button" className="text-close-btn" onClick={() => setFormOpen(false)}>ยกเลิก</button>
            </div>

            <div className="ing-form-grid">
              <label>
                <span>ชื่อวัตถุดิบ *</span>
                <input
                  type="text"
                  required
                  placeholder="เช่น ไข่ไก่, หมูสับ, ซีอิ๊วดำ"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>

              <label>
                <span>หมวดหมู่ *</span>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value as IngredientCategory })}
                >
                  <option value="fresh">ของสด</option>
                  <option value="dry">ของแห้ง / เครื่องปรุง</option>
                </select>
              </label>

              <label>
                <span>หน่วยฐานในสูตร/สต็อก *</span>
                <input
                  type="text"
                  required
                  placeholder="กรัม, มล., ฟอง, ชิ้น"
                  value={form.base_unit}
                  onChange={(e) => setForm({ ...form, base_unit: e.target.value })}
                />
              </label>

              <label>
                <span>สต็อกคงเหลือ (หน่วยฐาน) *</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  required
                  value={form.stock_on_hand}
                  onChange={(e) => setForm({ ...form, stock_on_hand: e.target.value })}
                />
              </label>

              <label>
                <span>ขนาดแพ็กสั่งซื้อ (หน่วยฐาน · เสริม)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="any"
                  placeholder="เช่น 1000 สำหรับ 1 กก."
                  value={form.pack_size}
                  onChange={(e) => setForm({ ...form, pack_size: e.target.value })}
                />
              </label>

              <label>
                <span>ชื่อหน่วยแพ็ก (เสริม)</span>
                <input
                  type="text"
                  placeholder="เช่น กก., ถุง 500 กรัม, แผง 30 ฟอง"
                  value={form.pack_label}
                  onChange={(e) => setForm({ ...form, pack_label: e.target.value })}
                />
              </label>

              <label>
                <span>ราคาต่อแพ็ก (บาท · เสริม)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  placeholder="เช่น 85"
                  value={form.pack_cost}
                  onChange={(e) => setForm({ ...form, pack_cost: e.target.value })}
                />
              </label>

              <label>
                <span>อายุการเก็บโดยประมาณ (วัน · เสริม)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  placeholder="เช่น 2 หรือ 3 วันสำหรับของสด"
                  value={form.shelf_life_days}
                  onChange={(e) => setForm({ ...form, shelf_life_days: e.target.value })}
                />
              </label>
            </div>

            {formError && <div className="inline-error" role="alert">{formError}</div>}

            <div className="recipe-form-actions">
              <button type="submit" className="button-primary" disabled={savingIng}>
                {savingIng ? "กำลังบันทึก..." : editingId == null ? "เพิ่มวัตถุดิบ" : "บันทึกการแก้ไข"}
              </button>
              <button type="button" className="button-secondary" onClick={() => setFormOpen(false)}>
                ยกเลิก
              </button>
            </div>
          </form>
        )}

        <div className="ing-master-list">
          {ingredients.map((item) => (
            <div className="ing-master-row" key={item.id}>
              <div className="ing-master-main">
                <div className="ing-title-row">
                  <strong>{item.name}</strong>
                  <span className={"cat-badge is-" + item.category}>
                    {item.category === "fresh" ? "ของสด" : "ของแห้ง"}
                  </span>
                </div>
                <div className="ing-master-meta">
                  <span>สต็อก: <b>{formatQuantity(item.stock_on_hand, item.base_unit)}</b></span>
                  {item.pack_size != null ? (
                    <span>
                      แพ็ก: {formatQuantity(item.pack_size, item.base_unit)} ({item.pack_label || "แพ็ก"})
                      {item.pack_cost != null ? ` · ${formatBaht(item.pack_cost)}` : ""}
                    </span>
                  ) : (
                    <span>ซื้อตามปริมาณจริง</span>
                  )}
                  {item.shelf_life_days != null && <span>อายุเก็บ {item.shelf_life_days} วัน</span>}
                </div>
              </div>

              <div className="ing-master-actions">
                <button type="button" className="button-secondary btn-xs" onClick={() => openEditForm(item)}>
                  แก้ไข
                </button>
                <button
                  type="button"
                  className="button-danger-ghost btn-xs"
                  onClick={() => void handleDelete(item)}
                  disabled={busy}
                >
                  ลบ
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
