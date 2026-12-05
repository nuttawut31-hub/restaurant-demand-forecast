import { useState } from "react";
import type { ForecastSummary } from "../api/client";

type Props = {
  items: ForecastSummary[];
  selectedItem: string;
  onSelect: (menuItem: string) => void;
  ariaLabel?: string;
  showNextDayBadge?: boolean;
};

export function PosMenuSelector({
  items,
  selectedItem,
  onSelect,
  ariaLabel = "เลือกเมนูอาหาร",
  showNextDayBadge = false,
}: Props) {
  const [query, setQuery] = useState("");
  const isLargeMenu = items.length > 8;
  const trimmed = query.trim().toLowerCase();
  const visibleItems = isLargeMenu && trimmed
    ? items.filter((item) => item.menu_item.toLowerCase().includes(trimmed))
    : items;

  return (
    <div className="pos-menu-selector">
      {isLargeMenu && (
        <div className="pos-menu-search-row">
          <input
            type="search"
            className="pos-menu-search"
            placeholder={`ค้นหาเมนู (${items.length} รายการ)...`}
            aria-label="ค้นหาเมนูอาหาร"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="button-secondary btn-xs"
              onClick={() => setQuery("")}
            >
              ล้าง
            </button>
          )}
        </div>
      )}

      <div
        className={"pos-menu-strip " + (isLargeMenu ? "is-scroll" : "is-wrap")}
        role="tablist"
        aria-label={ariaLabel}
      >
        {visibleItems.length === 0 ? (
          <div className="pos-menu-empty">ไม่พบเมนูที่ตรงกับ "{query}"</div>
        ) : (
          visibleItems.map((item) => {
            const isSelected = item.menu_item === selectedItem;
            return (
              <button
                key={item.menu_item}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={"pos-menu-btn " + (isSelected ? "is-active" : "")}
                onClick={() => onSelect(item.menu_item)}
              >
                <span className="pos-menu-name">{item.menu_item}</span>
                {showNextDayBadge && item.next_day_prep_units != null && (
                  <small className="pos-menu-meta">
                    พรุ่งนี้ {new Intl.NumberFormat("th-TH").format(item.next_day_prep_units)} จาน
                  </small>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
