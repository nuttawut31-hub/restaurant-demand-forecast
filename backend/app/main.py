from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import date
import json
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .analytics import ALLOWED_WASTE_WINDOWS, build_waste_summary
from .data import DataValidationError, parse_csv_bytes
from .forecast import build_overview, clear_forecast_cache, forecast_menu
from .procurement import (
    ALLOWED_RISK_MODES,
    ALLOWED_WINDOWS,
    build_procurement_plan,
    build_procurement_summary,
    render_plan_csv,
)
from .schemas import (
    DailySalesPayload,
    IngredientPayload,
    MenuBatchSizePayload,
    RecipeUpdatePayload,
    StockUpdatePayload,
)
from .storage import (
    SAMPLE_PATH,
    ConflictError,
    NotFoundError,
    StorageError,
    append_dataset,
    create_ingredient,
    delete_ingredient,
    get_daily_sales,
    get_dataset_revision,
    get_menu_batch_sizes,
    initialize,
    list_ingredients,
    list_recipes,
    load_active_dataset,
    load_recipe_map,
    replace_dataset,
    replace_menu_recipe,
    restore_sample,
    update_ingredient,
    update_ingredient_stock,
    update_menu_batch_size,
    upsert_daily_sales,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize()
    yield


app = FastAPI(
    title="Restaurant Prep Forecast",
    description="ตัวอย่างระบบพยากรณ์ยอดขาย สูตรอาหาร สต็อกคงเหลือ และวางแผนจัดซื้อสำหรับร้านอาหาร",
    version="0.4.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    messages: list[str] = []
    for err in exc.errors():
        msg = str(err.get("msg", "ข้อมูลไม่ถูกต้อง"))
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        if msg not in messages:
            messages.append(msg)
    detail = " · ".join(messages) if messages else "ข้อมูลที่ส่งมาไม่ถูกต้อง"
    return JSONResponse(status_code=422, content={"detail": detail})


def _parse_iso_date(value: str) -> str:
    cleaned = value.strip()
    try:
        return date.fromisoformat(cleaned).isoformat()
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"รูปแบบวันที่ไม่ถูกต้อง ({cleaned}) กรุณาใช้ YYYY-MM-DD",
        ) from exc


def _parse_promo_dates(raw: str | None) -> set[str]:
    if not raw or not raw.strip():
        return set()
    return {_parse_iso_date(token) for token in raw.split(",") if token.strip()}


def _parse_promo_map(raw: str | None) -> dict[str, set[str]]:
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="รูปแบบ promo_map ต้องเป็น JSON object") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=422, detail="รูปแบบ promo_map ต้องเป็น object ของเมนูและรายการวันที่")
    result: dict[str, set[str]] = {}
    for menu_item, dates in parsed.items():
        if not isinstance(menu_item, str) or not isinstance(dates, list):
            raise HTTPException(status_code=422, detail="รูปแบบ promo_map ไม่ถูกต้อง")
        valid_dates = {_parse_iso_date(str(item)) for item in dates if str(item).strip()}
        if valid_dates:
            result[menu_item] = valid_dates
    return result


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/overview")
def overview() -> dict[str, Any]:
    frame, name, _, is_sample = load_active_dataset()
    revision = get_dataset_revision()
    ingredients, is_sample_recipes = list_ingredients()
    recipe_map = load_recipe_map()
    batch_sizes = get_menu_batch_sizes()
    procurement_summary = build_procurement_summary(
        frame,
        ingredients,
        recipe_map,
        is_sample_sales=is_sample,
        is_sample_recipes=is_sample_recipes,
        revision=revision,
        batch_sizes=batch_sizes,
    )
    result = build_overview(
        frame,
        name,
        is_sample,
        revision=revision,
        procurement_summary=procurement_summary,
        batch_sizes=batch_sizes,
    )
    result["waste_summary"] = build_waste_summary(frame, window="30")
    return result


@app.get("/api/analytics/waste")
def get_waste_analytics(days: str = "30") -> dict[str, Any]:
    if days not in ALLOWED_WASTE_WINDOWS:
        raise HTTPException(status_code=422, detail="ช่วงเวลาวิเคราะห์ของเสียต้องเป็น 30, 90 หรือ all")
    frame, _, _, _ = load_active_dataset()
    return build_waste_summary(frame, window=days)


@app.get("/api/forecast")
def forecast(
    menu_item: str,
    horizon_days: int = 7,
    promo_dates: str | None = None,
) -> dict[str, Any]:
    if horizon_days < 1 or horizon_days > 30:
        raise HTTPException(status_code=422, detail="ช่วงคาดการณ์ต้องอยู่ระหว่าง 1 ถึง 30 วัน")
    parsed_promos = _parse_promo_dates(promo_dates)
    frame, _, available_fields, is_sample = load_active_dataset()
    batch_sizes = get_menu_batch_sizes()
    response = forecast_menu(
        frame,
        menu_item,
        horizon_days,
        revision=get_dataset_revision(),
        promo_dates=parsed_promos or None,
        batch_size=batch_sizes.get(menu_item, 1),
    )
    response["is_sample"] = is_sample
    response["available_fields"] = available_fields
    return response


@app.post("/api/data/upload")
async def upload_csv(
    file: UploadFile = File(...),
    reset_inventory: bool = Form(False),
    mode: str = Form("replace"),
) -> dict[str, Any]:
    if mode not in ("replace", "append"):
        raise HTTPException(status_code=422, detail="โหมดการนำเข้าไฟล์ต้องเป็น replace หรือ append")
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=415, detail="กรุณาเลือกไฟล์ .csv")
    payload = await file.read()
    if len(payload) > 5_000_000:
        raise HTTPException(status_code=413, detail="ไฟล์ใหญ่เกินไป (จำกัด 5 MB)")
    try:
        frame, warnings = parse_csv_bytes(payload)
    except DataValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    name = file.filename.rsplit(".", 1)[0][:80] or "ข้อมูลที่อัปโหลด"
    if mode == "append":
        append_res = append_dataset(frame, name)
        clear_forecast_cache()
        return {
            **append_res,
            "mode": "append",
            "warnings": warnings,
        }
    inventory_cleared = replace_dataset(frame, name, False, reset_inventory=reset_inventory)
    clear_forecast_cache()
    dates = sorted(frame["date"].tolist())
    return {
        "active_dataset": name,
        "row_count": len(frame),
        "date_range": {"start": dates[0], "end": dates[-1]},
        "warnings": warnings,
        "inventory_cleared": inventory_cleared,
        "mode": "replace",
    }


@app.get("/api/sales/daily")
def api_get_daily_sales(target_date: str | None = None) -> dict[str, Any]:
    resolved_date = _parse_iso_date(target_date) if target_date else date.today().isoformat()
    return get_daily_sales(resolved_date)


@app.post("/api/sales/daily")
def api_save_daily_sales(payload: DailySalesPayload) -> dict[str, Any]:
    try:
        result = upsert_daily_sales(
            payload.date,
            [entry.model_dump() for entry in payload.entries],
        )
    except StorageError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    clear_forecast_cache()
    return result


@app.get("/api/menu-settings")
def api_get_menu_settings() -> dict[str, Any]:
    return {"batch_sizes": get_menu_batch_sizes()}


@app.patch("/api/menu-settings/{menu_item}")
def api_update_menu_batch_size(menu_item: str, payload: MenuBatchSizePayload) -> dict[str, Any]:
    try:
        setting = update_menu_batch_size(menu_item, payload.batch_size)
    except StorageError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"setting": setting}


@app.post("/api/data/restore-sample")
def restore_sample_data() -> dict[str, Any]:
    frame, name = restore_sample()
    clear_forecast_cache()
    dates = sorted(frame["date"].tolist())
    return {
        "active_dataset": name,
        "row_count": len(frame),
        "date_range": {"start": dates[0], "end": dates[-1]},
    }


@app.get("/api/data/sample.csv")
def download_sample_csv() -> FileResponse:
    if not SAMPLE_PATH.exists():
        raise HTTPException(status_code=404, detail="ไม่พบไฟล์ข้อมูลตัวอย่าง")
    return FileResponse(SAMPLE_PATH, media_type="text/csv; charset=utf-8", filename="restaurant-sample-sales.csv")


def _validate_plan_params(window_days: int, risk_mode: str) -> None:
    if window_days not in ALLOWED_WINDOWS:
        raise HTTPException(status_code=422, detail="รอบจัดซื้อต้องเป็น 1, 3 หรือ 7 วัน")
    if risk_mode not in ALLOWED_RISK_MODES:
        raise HTTPException(status_code=422, detail="โหมดความเสี่ยงต้องเป็น lean, balanced หรือ safe")


@app.get("/api/procurement/plan")
def get_procurement_plan(
    window_days: int = 3,
    risk_mode: str = "balanced",
    promo_dates: str | None = None,
    promo_map: str | None = None,
) -> dict[str, Any]:
    _validate_plan_params(window_days, risk_mode)
    parsed_promos = _parse_promo_dates(promo_dates)
    parsed_map = _parse_promo_map(promo_map)
    frame, _, _, is_sample_sales = load_active_dataset()
    ingredients, is_sample_recipes = list_ingredients()
    recipe_map = load_recipe_map()
    batch_sizes = get_menu_batch_sizes()
    return build_procurement_plan(
        frame,
        ingredients,
        recipe_map,
        window_days=window_days,
        risk_mode=risk_mode,
        is_sample_sales=is_sample_sales,
        is_sample_recipes=is_sample_recipes,
        revision=get_dataset_revision(),
        promo_dates=parsed_promos or None,
        promo_map=parsed_map or None,
        batch_sizes=batch_sizes,
    )


@app.get("/api/procurement/plan.csv")
def download_procurement_plan_csv(
    window_days: int = 3,
    risk_mode: str = "balanced",
    promo_dates: str | None = None,
    promo_map: str | None = None,
) -> Response:
    _validate_plan_params(window_days, risk_mode)
    parsed_promos = _parse_promo_dates(promo_dates)
    parsed_map = _parse_promo_map(promo_map)
    frame, _, _, is_sample_sales = load_active_dataset()
    ingredients, is_sample_recipes = list_ingredients()
    recipe_map = load_recipe_map()
    batch_sizes = get_menu_batch_sizes()
    plan = build_procurement_plan(
        frame,
        ingredients,
        recipe_map,
        window_days=window_days,
        risk_mode=risk_mode,
        is_sample_sales=is_sample_sales,
        is_sample_recipes=is_sample_recipes,
        revision=get_dataset_revision(),
        promo_dates=parsed_promos or None,
        promo_map=parsed_map or None,
        batch_sizes=batch_sizes,
    )
    payload = render_plan_csv(plan)
    filename = f"shopping-list-{window_days}d-{risk_mode}.csv"
    return Response(
        content=payload,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/ingredients")
def api_list_ingredients() -> dict[str, Any]:
    ingredients, is_sample_recipes = list_ingredients()
    return {"is_sample_recipes": is_sample_recipes, "ingredients": ingredients}


@app.post("/api/ingredients", status_code=status.HTTP_201_CREATED)
def api_create_ingredient(payload: IngredientPayload) -> dict[str, Any]:
    try:
        ingredient = create_ingredient(payload.model_dump())
    except ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ingredient": ingredient, "is_sample_recipes": False}


@app.put("/api/ingredients/{ingredient_id}")
def api_update_ingredient(ingredient_id: int, payload: IngredientPayload) -> dict[str, Any]:
    try:
        ingredient = update_ingredient(ingredient_id, payload.model_dump())
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ingredient": ingredient, "is_sample_recipes": False}


@app.patch("/api/ingredients/{ingredient_id}/stock")
def api_update_ingredient_stock(ingredient_id: int, payload: StockUpdatePayload) -> dict[str, Any]:
    try:
        ingredient = update_ingredient_stock(ingredient_id, payload.stock_on_hand)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"ingredient": ingredient, "is_sample_recipes": False}


@app.delete("/api/ingredients/{ingredient_id}")
def api_delete_ingredient(ingredient_id: int) -> dict[str, Any]:
    try:
        delete_ingredient(ingredient_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"deleted_id": ingredient_id, "is_sample_recipes": False}


@app.get("/api/recipes")
def api_list_recipes() -> dict[str, Any]:
    frame, _, _, _ = load_active_dataset()
    active_menus = sorted(frame["menu_item"].unique().tolist())
    menus, is_sample_recipes = list_recipes(active_menus)
    return {"is_sample_recipes": is_sample_recipes, "menus": menus}


@app.put("/api/recipes/{menu_item}")
def api_replace_recipe(menu_item: str, payload: RecipeUpdatePayload) -> dict[str, Any]:
    try:
        recipe = replace_menu_recipe(menu_item, [item.model_dump() for item in payload.items])
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except StorageError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"recipe": recipe, "is_sample_recipes": False}
