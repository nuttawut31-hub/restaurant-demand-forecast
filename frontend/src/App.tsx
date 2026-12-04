import { useCallback, useEffect, useState } from "react";
import { getForecast, getOverview, restoreSample, uploadCsv, type MenuForecast, type Overview } from "./api/client";
import { DataModelPage } from "./pages/DataModelPage";
import { ForecastPage } from "./pages/ForecastPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ProcurementPage } from "./pages/ProcurementPage";
import { applyFontScale, readStoredFontScale, type FontScale } from "./utils/fontScale";
import "./App.css";

type Page = "overview" | "forecast" | "procurement" | "data";
const navigation: { id: Page; label: string; glyph: string }[] = [
  { id: "overview", label: "ภาพรวม", glyph: "⌂" },
  { id: "forecast", label: "คาดการณ์", glyph: "⌁" },
  { id: "procurement", label: "วัตถุดิบและจัดซื้อ", glyph: "◫" },
  { id: "data", label: "ข้อมูลและโมเดล", glyph: "▤" },
];

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [forecast, setForecast] = useState<MenuForecast | null>(null);
  const [selectedItem, setSelectedItem] = useState("");
  const [horizonDays, setHorizonDays] = useState(7);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingForecast, setLoadingForecast] = useState(false);
  const [datasetVersion, setDatasetVersion] = useState(0);
  const [today] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fontScale, setFontScale] = useState<FontScale>(() => readStoredFontScale());

  function handleFontScaleChange(next: FontScale) {
    setFontScale(next);
    applyFontScale(next);
  }

  const loadOverview = useCallback(async () => {
    const data = await getOverview();
    setOverview(data);
    setSelectedItem((current) =>
      data.forecast_summary.some((item) => item.menu_item === current)
        ? current
        : data.forecast_summary[0]?.menu_item ?? "",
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
        if (active) setError(reason instanceof Error ? reason.message : "เชื่อมต่อระบบไม่ได้");
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedItem) return;
    let active = true;
    getForecast(selectedItem, horizonDays)
      .then((data) => { if (active) setForecast(data); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "โหลดผลคาดการณ์ไม่ได้"); })
      .finally(() => { if (active) setLoadingForecast(false); });
    return () => { active = false; };
  }, [selectedItem, horizonDays, overview?.active_dataset, datasetVersion]);

  async function handleUpload(file: File) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await uploadCsv(file);
      setForecast(null);
      setLoadingForecast(true);
      await loadOverview();
      setDatasetVersion((v) => v + 1);
      setPage("overview");
      const warnings = result.warnings.slice(0, 2).join(" · ");
      setNotice("นำเข้า " + result.row_count.toLocaleString("th-TH") + " แถวแล้ว" + (warnings ? " · " + warnings : ""));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "นำเข้าไฟล์ไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore() {
    if (!window.confirm("คืนค่าข้อมูลตัวอย่างหรือไม่? ยอดขาย สูตรอาหาร และสต็อกคงเหลือที่แก้ไขไว้จะถูกแทนที่ด้วยชุดข้อมูลตัวอย่าง")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await restoreSample();
      setForecast(null);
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
      return <ForecastPage overview={overview} forecast={forecast} selectedItem={selectedItem} onSelectItem={selectItem} horizonDays={horizonDays} onHorizonChange={selectHorizon} />;
    }
    if (page === "procurement") {
      return (
        <ProcurementPage
          overview={overview}
          onDataChanged={loadOverview}
          onNotice={setNotice}
          onError={setError}
        />
      );
    }
    if (page === "data") {
      return <DataModelPage overview={overview} busy={busy} onUpload={handleUpload} onRestore={handleRestore} />;
    }
    return (
      <OverviewPage
        overview={overview}
        forecast={forecast}
        selectedItem={selectedItem}
        onSelectItem={selectItem}
        onOpenForecast={() => setPage("forecast")}
        onOpenProcurement={() => setPage("procurement")}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 40"><path d="M8 27c5-12 15-18 26-18-1 12-8 22-20 24" /><path d="M11 32 27 14" /><path d="M18 25c-1-5-5-8-10-9 0 5 3 10 8 12" /></svg>
          </div>
          <div><strong>ครัวพอดี</strong><span>วางแผนเตรียมอาหาร</span></div>
        </div>
        <div className="nav-caption">เมนูหลัก</div>
        <nav aria-label="เมนูหลัก">
          {navigation.map((item) => (
            <button
              key={item.id}
              aria-label={item.label}
              title={item.label}
              className={"nav-item " + (page === item.id ? "is-active" : "")}
              onClick={() => { setPage(item.id); setError(""); }}
            >
              <span className="nav-glyph" aria-hidden="true">{item.glyph}</span>
              <span>{item.label}</span>
              {page === item.id && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-rule" />
          <div className="sidebar-caption">ชุดข้อมูลปัจจุบัน</div>
          <div className="sidebar-dataset"><span className="status-dot" /><span>{overview?.is_sample ? "ร้านตัวอย่าง" : overview?.active_dataset ?? "กำลังโหลด"}</span></div>
          <div className="sidebar-foot">ต้นแบบเพื่อการเรียนรู้<br />ผลลัพธ์เป็นการประมาณ</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>ครัวพอดี</span><b>/</b><strong>{navigation.find((item) => item.id === page)?.label}</strong></div>
          <div className="topbar-actions">
            <div className="font-scale-toggle" role="group" aria-label="ขนาดตัวอักษร">
              <button
                type="button"
                className={"font-scale-btn " + (fontScale === "standard" ? "is-active" : "")}
                aria-pressed={fontScale === "standard"}
                onClick={() => handleFontScaleChange("standard")}
              >
                มาตรฐาน
              </button>
              <button
                type="button"
                className={"font-scale-btn " + (fontScale === "large" ? "is-active" : "")}
                aria-pressed={fontScale === "large"}
                onClick={() => handleFontScaleChange("large")}
              >
                <span className="font-scale-label-full">ตัวใหญ่สำหรับหน้าครัว</span>
                <span className="font-scale-label-short" aria-hidden="true">ตัวใหญ่หน้าครัว</span>
              </button>
            </div>
            <div className="topbar-date"><span className="topbar-date-mark">◷</span>{new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "long" }).format(today)}</div>
          </div>
        </header>
        {error && <div className="global-alert" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="ปิดข้อความ">×</button></div>}
        {notice && <div className="global-notice" role="status"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="ปิดข้อความ">×</button></div>}
        {loadingOverview ? (
          <div className="app-loading"><div className="loading-orbit" /><span>กำลังเตรียมข้อมูลของครัว...</span></div>
        ) : overview ? renderPage() : (
          <div className="app-error">
            <h1>เชื่อมต่อข้อมูลไม่ได้</h1>
            <p>ตรวจสอบว่า API กำลังทำงานอยู่ แล้วลองอีกครั้ง</p>
            <button className="button-primary" onClick={() => { setLoadingOverview(true); setError(""); loadOverview().catch((reason) => setError(String(reason))).finally(() => setLoadingOverview(false)); }}>ลองใหม่</button>
          </div>
        )}
        {loadingForecast && <div className="forecast-loading" role="status">กำลังคำนวณแนวโน้ม...</div>}
      </main>
    </div>
  );
}
