import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getForecast,
  getOverview,
  restoreSample,
  uploadCsv,
  type DailySalesSaveResult,
  type MenuForecast,
  type Overview,
  type PromoMap,
  type UploadMode,
} from "./api/client";
import { DailySalesModal } from "./components/DailySalesModal";
import { DataModelPage } from "./pages/DataModelPage";
import { ForecastPage } from "./pages/ForecastPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ProcurementPage } from "./pages/ProcurementPage";
import {
  applyFontScale,
  readStoredFontScale,
  type FontScale,
} from "./utils/fontScale";
import "./App.css";

type Page = "overview" | "forecast" | "procurement" | "data";
const navigation: {
  id: Page;
  label: string;
  shortLabel: string;
  glyph: string;
}[] = [
  { id: "overview", label: "ภาพรวม", shortLabel: "ภาพรวม", glyph: "⌂" },
  { id: "forecast", label: "คาดการณ์", shortLabel: "คาดการณ์", glyph: "⌁" },
  {
    id: "procurement",
    label: "วัตถุดิบและจัดซื้อ",
    shortLabel: "จัดซื้อ",
    glyph: "◫",
  },
  { id: "data", label: "ข้อมูลและโมเดล", shortLabel: "ข้อมูล", glyph: "▤" },
];

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [forecast, setForecast] = useState<MenuForecast | null>(null);
  const [selectedItem, setSelectedItem] = useState("");
  const [horizonDays, setHorizonDays] = useState(7);
  const [promoMap, setPromoMap] = useState<PromoMap>({});
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingForecast, setLoadingForecast] = useState(false);
  const [datasetVersion, setDatasetVersion] = useState(0);
  const [today] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [fontScale, setFontScale] = useState<FontScale>(() =>
    readStoredFontScale(),
  );

  const selectedPromoDates = useMemo(
    () => (selectedItem ? (promoMap[selectedItem] ?? []) : []),
    [promoMap, selectedItem],
  );
  const selectedPromoKey = selectedPromoDates.join(",");

  function handleFontScaleChange(next: FontScale) {
    setFontScale(next);
    applyFontScale(next);
  }

  function handleToggleMenuPromo(menuItem: string, dateStr: string) {
    setLoadingForecast(true);
    setPromoMap((prev) => {
      const current = new Set(prev[menuItem] ?? []);
      if (current.has(dateStr)) {
        current.delete(dateStr);
      } else {
        current.add(dateStr);
      }
      const next = { ...prev };
      const sorted = Array.from(current).sort();
      if (sorted.length > 0) {
        next[menuItem] = sorted;
      } else {
        delete next[menuItem];
      }
      return next;
    });
  }

  function handleToggleStorePromo(dateStr: string) {
    if (!overview) return;
    const allMenus = overview.forecast_summary.map((row) => row.menu_item);
    setLoadingForecast(true);
    setPromoMap((prev) => {
      const everyMenuHasDate =
        allMenus.length > 0 &&
        allMenus.every((menu) => (prev[menu] ?? []).includes(dateStr));
      const next: PromoMap = { ...prev };
      for (const menu of allMenus) {
        const set = new Set(next[menu] ?? []);
        if (everyMenuHasDate) {
          set.delete(dateStr);
        } else {
          set.add(dateStr);
        }
        const sorted = Array.from(set).sort();
        if (sorted.length > 0) {
          next[menu] = sorted;
        } else {
          delete next[menu];
        }
      }
      return next;
    });
  }

  function handleClearPromos() {
    setLoadingForecast(true);
    setPromoMap({});
  }

  const loadOverview = useCallback(async () => {
    const data = await getOverview();
    setOverview(data);
    setSelectedItem((current) =>
      data.forecast_summary.some((item) => item.menu_item === current)
        ? current
        : (data.forecast_summary[0]?.menu_item ?? ""),
    );
  }, []);

  useEffect(() => {
    let active = true;
    getOverview()
      .then((data) => {
        if (!active) return;
        setOverview(data);
        setSelectedItem(data.forecast_summary[0]?.menu_item ?? "");
        setLoadingForecast(Boolean(data.forecast_summary.length));
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error ? reason.message : "เชื่อมต่อระบบไม่ได้",
          );
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedItem) return;
    let active = true;
    const promos = selectedPromoKey ? selectedPromoKey.split(",") : [];
    getForecast(selectedItem, horizonDays, promos)
      .then((data) => {
        if (active) setForecast(data);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error ? reason.message : "โหลดผลคาดการณ์ไม่ได้",
          );
      })
      .finally(() => {
        if (active) setLoadingForecast(false);
      });
    return () => {
      active = false;
    };
  }, [
    selectedItem,
    horizonDays,
    selectedPromoKey,
    overview?.active_dataset,
    datasetVersion,
  ]);

  async function handleUpload(
    file: File,
    resetInventory = false,
    mode: UploadMode = "replace",
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await uploadCsv(file, resetInventory, mode);
      setForecast(null);
      setPromoMap({});
      setLoadingForecast(true);
      await loadOverview();
      setDatasetVersion((v) => v + 1);
      setPage("overview");
      const warnings = result.warnings.slice(0, 2).join(" · ");
      if (mode === "append") {
        setNotice(
          `เพิ่มข้อมูลต่อจากเดิมแล้ว (เพิ่มใหม่ ${result.inserted_count ?? 0} แถว · อัปเดต ${result.updated_count ?? 0} แถว · รวมทั้งหมด ${result.row_count.toLocaleString("th-TH")} แถว)` +
            (warnings ? " · " + warnings : ""),
        );
      } else {
        const resetNote = result.inventory_cleared
          ? " · ล้างสูตรและวัตถุดิบชุดเดิมแล้ว"
          : "";
        setNotice(
          "นำเข้า " +
            result.row_count.toLocaleString("th-TH") +
            " แถวแล้ว" +
            resetNote +
            (warnings ? " · " + warnings : ""),
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "นำเข้าไฟล์ไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  async function handleDailySalesSaved(result: DailySalesSaveResult) {
    setError("");
    setForecast(null);
    setLoadingForecast(true);
    setPromoMap((prev) => {
      const next: PromoMap = {};
      for (const [menu, dates] of Object.entries(prev)) {
        const futureDates = dates.filter((d) => d > result.date);
        if (futureDates.length > 0) next[menu] = futureDates;
      }
      return next;
    });
    await loadOverview();
    setDatasetVersion((v) => v + 1);
    const dateLabel = new Intl.DateTimeFormat("th-TH", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(result.date + "T00:00:00"));
    setNotice(
      `บันทึกยอดขายวันที่ ${dateLabel} แล้ว (เพิ่มใหม่ ${result.inserted_count} · อัปเดต ${result.updated_count} · อัปเดตผลพยากรณ์แล้ว)`,
    );
  }

  const handleProcurementDataChanged = useCallback(async () => {
    await loadOverview();
    setDatasetVersion((v) => v + 1);
  }, [loadOverview]);

  async function handleRestore() {
    if (
      !window.confirm(
        "คืนค่าข้อมูลตัวอย่างหรือไม่? ยอดขาย สูตรอาหาร และสต็อกคงเหลือที่แก้ไขไว้จะถูกแทนที่ด้วยชุดข้อมูลตัวอย่าง",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await restoreSample();
      setForecast(null);
      setPromoMap({});
      setLoadingForecast(true);
      await loadOverview();
      setDatasetVersion((v) => v + 1);
      setNotice("คืนค่าข้อมูลตัวอย่าง (ยอดขาย สูตรอาหาร และสต็อก) แล้ว");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "คืนค่าข้อมูลไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  function selectItem(item: string) {
    setForecast(null);
    setLoadingForecast(true);
    setSelectedItem(item);
  }

  function selectHorizon(days: number) {
    setForecast(null);
    setLoadingForecast(true);
    setHorizonDays(days);
  }

  function renderPage() {
    if (!overview) return null;
    if (page === "forecast") {
      return (
        <ForecastPage
          overview={overview}
          forecast={forecast}
          selectedItem={selectedItem}
          onSelectItem={selectItem}
          horizonDays={horizonDays}
          onHorizonChange={selectHorizon}
          promoMap={promoMap}
          onToggleMenuPromo={handleToggleMenuPromo}
          onToggleStorePromo={handleToggleStorePromo}
          onClearPromos={handleClearPromos}
        />
      );
    }
    if (page === "procurement") {
      return (
        <ProcurementPage
          overview={overview}
          datasetVersion={datasetVersion}
          promoMap={promoMap}
          onClearPromos={handleClearPromos}
          onDataChanged={handleProcurementDataChanged}
          onNotice={setNotice}
          onError={setError}
        />
      );
    }
    if (page === "data") {
      return (
        <DataModelPage
          overview={overview}
          busy={busy}
          onUpload={handleUpload}
          onRestore={handleRestore}
          onOpenDailySales={() => setDailyModalOpen(true)}
        />
      );
    }
    return (
      <OverviewPage
        overview={overview}
        datasetVersion={datasetVersion}
        forecast={forecast}
        selectedItem={selectedItem}
        onSelectItem={selectItem}
        onOpenForecast={() => setPage("forecast")}
        onOpenProcurement={() => setPage("procurement")}
        onOpenDailySales={() => setDailyModalOpen(true)}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 40">
              <path d="M8 27c5-12 15-18 26-18-1 12-8 22-20 24" />
              <path d="M11 32 27 14" />
              <path d="M18 25c-1-5-5-8-10-9 0 5 3 10 8 12" />
            </svg>
          </div>
          <div>
            <strong>ครัวพอดี</strong>
            <span>วางแผนเตรียมอาหาร</span>
          </div>
        </div>
        <div className="nav-caption">เมนูหลัก</div>
        <nav aria-label="เมนูหลัก">
          {navigation.map((item) => (
            <button
              key={item.id}
              aria-label={item.label}
              title={item.label}
              className={"nav-item " + (page === item.id ? "is-active" : "")}
              onClick={() => {
                setPage(item.id);
                setError("");
              }}
            >
              <span className="nav-glyph" aria-hidden="true">
                {item.glyph}
              </span>
              <span className="nav-label-full">{item.label}</span>
              <span className="nav-label-short" aria-hidden="true">
                {item.shortLabel}
              </span>
              {page === item.id && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-rule" />
          <div className="sidebar-caption">ชุดข้อมูลปัจจุบัน</div>
          <div className="sidebar-dataset">
            <span className="status-dot" />
            <span>
              {overview?.is_sample
                ? "ร้านตัวอย่าง"
                : (overview?.active_dataset ?? "กำลังโหลด")}
            </span>
          </div>
          <div className="sidebar-foot">
            ต้นแบบเพื่อการเรียนรู้
            <br />
            ผลลัพธ์เป็นการประมาณ
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>ครัวพอดี</span>
            <b>/</b>
            <strong>
              {navigation.find((item) => item.id === page)?.label}
            </strong>
          </div>
          <div className="topbar-actions">
            <div
              className="font-scale-toggle"
              role="group"
              aria-label="ขนาดตัวอักษร"
            >
              <button
                type="button"
                className={
                  "font-scale-btn " +
                  (fontScale === "standard" ? "is-active" : "")
                }
                aria-pressed={fontScale === "standard"}
                onClick={() => handleFontScaleChange("standard")}
              >
                มาตรฐาน
              </button>
              <button
                type="button"
                className={
                  "font-scale-btn " + (fontScale === "large" ? "is-active" : "")
                }
                aria-pressed={fontScale === "large"}
                onClick={() => handleFontScaleChange("large")}
              >
                <span className="font-scale-label-full">
                  ตัวใหญ่สำหรับหน้าครัว
                </span>
                <span className="font-scale-label-short" aria-hidden="true">
                  ตัวใหญ่หน้าครัว
                </span>
              </button>
            </div>
            <div className="topbar-date">
              <span className="topbar-date-mark">◷</span>
              {new Intl.DateTimeFormat("th-TH", {
                weekday: "long",
                day: "numeric",
                month: "long",
              }).format(today)}
            </div>
          </div>
        </header>
        {error && (
          <div className="global-alert" role="alert">
            <span>{error}</span>
            <button onClick={() => setError("")} aria-label="ปิดข้อความ">
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="global-notice" role="status">
            <span>{notice}</span>
            <button onClick={() => setNotice("")} aria-label="ปิดข้อความ">
              ×
            </button>
          </div>
        )}
        {loadingOverview ? (
          <div className="app-loading">
            <div className="loading-orbit" />
            <span>กำลังเตรียมข้อมูลของครัว...</span>
          </div>
        ) : overview ? (
          renderPage()
        ) : (
          <div className="app-error">
            <h1>เชื่อมต่อข้อมูลไม่ได้</h1>
            <p>ตรวจสอบว่า API กำลังทำงานอยู่ แล้วลองอีกครั้ง</p>
            <button
              className="button-primary"
              onClick={() => {
                setLoadingOverview(true);
                setError("");
                loadOverview()
                  .catch((reason) => setError(String(reason)))
                  .finally(() => setLoadingOverview(false));
              }}
            >
              ลองใหม่
            </button>
          </div>
        )}
        {loadingForecast && (
          <div className="forecast-loading" role="status">
            กำลังคำนวณแนวโน้ม...
          </div>
        )}
      </main>
      {dailyModalOpen && (
        <DailySalesModal
          onClose={() => setDailyModalOpen(false)}
          onSaved={handleDailySalesSaved}
        />
      )}
    </div>
  );
}
