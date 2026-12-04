export type FontScale = "standard" | "large";

const STORAGE_KEY = "krua-phodi:font-scale";

export function readStoredFontScale(): FontScale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === "large" ? "large" : "standard";
  } catch {
    return "standard";
  }
}

export function applyFontScale(scale: FontScale): void {
  if (scale === "large") {
    document.documentElement.dataset.fontScale = "large";
  } else {
    delete document.documentElement.dataset.fontScale;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, scale);
  } catch {
    // Ignore storage write errors (e.g. private browsing or restricted storage)
  }
}

export function initFontScale(): FontScale {
  const initial = readStoredFontScale();
  if (initial === "large") {
    document.documentElement.dataset.fontScale = "large";
  } else {
    delete document.documentElement.dataset.fontScale;
  }
  return initial;
}
