const WEIGHT_VOLUME_UNITS = new Set(["กรัม", "ก.", "มล.", "มิลลิลิตร"]);

export function getStockStep(baseUnit: string, packSize: number | null): number {
  const unit = baseUnit.trim();
  const isWeightOrVolume = WEIGHT_VOLUME_UNITS.has(unit);

  if (packSize != null && packSize > 0) {
    if (isWeightOrVolume) {
      if (packSize >= 1000) return 500;
      if (packSize >= 400) return 250;
      if (packSize >= 150) return 100;
      return Math.max(10, Math.round(packSize / 2));
    }
    if (packSize >= 20) return 5;
    if (packSize >= 6) return 2;
    return 1;
  }

  return isWeightOrVolume ? 100 : 1;
}

export function getRecipeStep(baseUnit: string, currentValue: number): number {
  const unit = baseUnit.trim();
  if (WEIGHT_VOLUME_UNITS.has(unit)) {
    return currentValue >= 20 ? 10 : 5;
  }
  return 1;
}

export function clampStepValue(value: number, min = 0): number {
  const rounded = Math.round(value * 100) / 100;
  return Math.max(min, rounded);
}
