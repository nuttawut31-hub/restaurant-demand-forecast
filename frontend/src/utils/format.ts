import type { ProcurementItem, ProcurementPlan, RiskMode } from "../api/client";

export const RISK_MODE_META: Record<RiskMode, { label: string; hint: string }> = {
  lean: {
    label: "ประหยัด",
    hint: "อิงจากยอดขายคาดการณ์หลัก เพื่อลดความเสี่ยงของเหลือทิ้ง",
  },
  balanced: {
    label: "สมดุล",
    hint: "ใช้ค่ากึ่งกลางระหว่างยอดคาดการณ์กับขอบบน เพื่อลดของขาดโดยไม่ตุนเกินจำเป็น",
  },
  safe: {
    label: "กันของขาด",
    hint: "ใช้ขอบบนจากความคลาดเคลื่อนย้อนหลัง เหมาะกับวันขายดีหรือช่วงเร่งด่วน",
  },
};

export function formatNumber(value: number, maxFractionDigits = 2): string {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: maxFractionDigits }).format(value);
}

export function formatQuantity(amount: number, baseUnit: string): string {
  let value = amount;
  let unit = baseUnit.trim();
  if (unit === "กรัม" && Math.abs(value) >= 1000) {
    value = value / 1000;
    unit = "กก.";
  } else if (unit === "มล." && Math.abs(value) >= 1000) {
    value = value / 1000;
    unit = "ลิตร";
  }
  const decimals = Math.abs(value - Math.round(value)) < 1e-6 ? 0 : 2;
  return `${formatNumber(value, decimals)} ${unit}`;
}

export function formatBaht(value: number | null | undefined): string {
  if (value == null) return "—";
  const decimals = Math.abs(value - Math.round(value)) < 1e-6 ? 0 : 2;
  return "฿" + formatNumber(value, decimals);
}

export function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(
    new Date(value + "T00:00:00"),
  );
}

export function formatPackSummary(item: ProcurementItem): string {
  if (item.shortfall_quantity <= 0) return "พอใช้แล้ว";
  if (item.packs_to_buy != null) {
    const label = item.pack_label || "แพ็ก";
    return `${formatNumber(item.packs_to_buy, 0)} ${label} (${formatQuantity(item.order_quantity, item.base_unit)})`;
  }
  return formatQuantity(item.shortfall_quantity, item.base_unit);
}

export function buildLineSummary(plan: ProcurementPlan): string {
  const modeLabel = RISK_MODE_META[plan.risk_mode].label;
  const rangeText = plan.date_range
    ? `${formatShortDate(plan.date_range.start)} – ${formatShortDate(plan.date_range.end)}`
    : `${plan.window_days} วันถัดไป`;

  const lines: string[] = [
    `ครัวพอดี · ใบสั่งซื้อวัตถุดิบ (${plan.window_days} วัน · โหมด${modeLabel})`,
    `ช่วงวันที่: ${rangeText}`,
  ];
  const appliedPromos = plan.applied_promo_map ? Object.entries(plan.applied_promo_map) : [];
  if (appliedPromos.length > 0) {
    const promoSummary = appliedPromos
      .map(([menu, dates]) => `${menu} (${dates.map(formatShortDate).join(", ")})`)
      .join(" · ");
    lines.push(`รวมวันจำลองโปรโมชัน: ${promoSummary}`);
  }

  const toOrder = plan.items.filter((item) => item.status === "order");
  if (toOrder.length === 0) {
    lines.push("", "สต็อกปัจจุบันเพียงพอสำหรับรอบนี้ ยังไม่ต้องสั่งซื้อเพิ่ม");
  } else {
    const fresh = toOrder.filter((item) => item.category === "fresh");
    const dry = toOrder.filter((item) => item.category === "dry");

    const appendGroup = (title: string, group: ProcurementItem[]) => {
      if (group.length === 0) return;
      lines.push("", `[${title}]`);
      for (const item of group) {
        const buyText = formatPackSummary(item);
        const costText = item.estimated_cost != null ? ` · ประมาณ ${formatBaht(item.estimated_cost)}` : "";
        lines.push(`- ${item.name}: ซื้อ ${buyText}${costText}`);
        const alert = item.perishability_alert;
        if (alert) {
          if (alert.first_batch_shortfall <= 0) {
            lines.push(`  * อายุเก็บ ${alert.shelf_life_days} วัน: สต็อกพอสำหรับ ${alert.shelf_life_days} วันแรกแล้ว ค่อยซื้อเพิ่มภายหลัง`);
          } else {
            const fbQty = formatQuantity(alert.first_batch_order_quantity, item.base_unit);
            const fbPack = alert.first_batch_packs != null ? ` (${alert.first_batch_packs} ${item.pack_label || "แพ็ก"})` : "";
            lines.push(`  * อายุเก็บ ${alert.shelf_life_days} วัน: แนะนำแบ่งซื้อรอบแรก ${alert.shelf_life_days} วัน = ${fbQty}${fbPack}`);
          }
        }
      }
    };

    appendGroup("ของสด", fresh);
    appendGroup("ของแห้งและเครื่องปรุง", dry);

    lines.push("");
    if (plan.summary.estimated_total_cost != null) {
      const missingNote = plan.summary.items_missing_cost_count > 0
        ? ` (ยังไม่รวม ${plan.summary.items_missing_cost_count} รายการที่ไม่ได้ระบุราคา)`
        : "";
      lines.push(`งบจัดซื้อโดยประมาณ: ${formatBaht(plan.summary.estimated_total_cost)}${missingNote}`);
    }
  }

  if (plan.warnings.menus_without_recipe.length > 0) {
    lines.push(`หมายเหตุ: ยังไม่รวมเมนูที่ยังไม่มีสูตร (${plan.warnings.menus_without_recipe.join(", ")})`);
  }
  if (plan.warnings.menus_insufficient_history.length > 0) {
    lines.push(`หมายเหตุ: เมนูที่ข้อมูลไม่ถึง 90 วัน (${plan.warnings.menus_insufficient_history.join(", ")})`);
  }
  if (plan.is_sample_sales || plan.is_sample_recipes) {
    lines.push("(คำนวณจากข้อมูลจำลองเพื่อการสาธิต)");
  }

  return lines.join("\n");
}
