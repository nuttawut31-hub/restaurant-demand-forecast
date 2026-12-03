from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .data import DataValidationError, parse_csv_bytes
from .forecast import build_overview, forecast_menu
from .storage import SAMPLE_PATH, initialize, load_active_dataset, replace_dataset, restore_sample


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize()
    yield


app = FastAPI(
    title="Restaurant Prep Forecast",
    description="ตัวอย่างระบบพยากรณ์ยอดขายและวางแผนเตรียมอาหารสำหรับร้านอาหาร",
    version="0.1.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/overview")
def overview() -> dict[str, Any]:
    frame, name, _, is_sample = load_active_dataset()
    return build_overview(frame, name, is_sample)


@app.get("/api/forecast")
def forecast(menu_item: str, horizon_days: int = 7) -> dict[str, Any]:
    if horizon_days < 1 or horizon_days > 30:
        raise HTTPException(status_code=422, detail="ช่วงคาดการณ์ต้องอยู่ระหว่าง 1 ถึง 30 วัน")
    frame, _, available_fields, is_sample = load_active_dataset()
    response = forecast_menu(frame, menu_item, horizon_days)
    response["is_sample"] = is_sample
    response["available_fields"] = available_fields
    return response


@app.post("/api/data/upload")
async def upload_csv(file: UploadFile = File(...)) -> dict[str, Any]:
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
    replace_dataset(frame, name, False)
    dates = sorted(frame["date"].tolist())
    return {
        "active_dataset": name,
        "row_count": len(frame),
        "date_range": {"start": dates[0], "end": dates[-1]},
        "warnings": warnings,
    }


@app.post("/api/data/restore-sample")
def restore_sample_data() -> dict[str, Any]:
    frame, name = restore_sample()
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
