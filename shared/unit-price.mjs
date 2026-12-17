export const isCondo = (property) =>
  property.areaUnit === "sqm" || /ห้องชุด|คอนโด/.test(property.propertyType);

export function pricePerArea(property) {
  const condo = isCondo(property);
  const unit = condo ? "ตรม" : "ตรว";
  const area = (property.areaSqWa ?? 0) * (condo ? 4 : 1);
  const total = property.pricing.total;
  const value =
    total !== null &&
    Number.isFinite(total) &&
    total >= 0 &&
    Number.isFinite(area) &&
    area > 0
      ? total / area
      : null;
  return {
    value: value !== null && Number.isFinite(value) ? value : null,
    unit,
  };
}

export function unitPriceBounds(filters = {}) {
  const numeric = (key) => {
    const value = filters[key];
    if (value === undefined || value === "") return null;
    if (typeof value !== "string") throw Error("แต่ละตัวกรองต้องระบุค่าเดียว");
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0)
      throw Error("ตัวกรองตัวเลขไม่ถูกต้อง: " + key);
    return number;
  };
  const min = numeric("minUnitPrice"),
    max = numeric("maxUnitPrice");
  if (min !== null && max !== null && min > max)
    throw Error("ค่าต่ำสุดต้องไม่เกินค่าสูงสุด");
  return { min, max };
}

export function matchesUnitPrice(property, { min, max }) {
  if (min === null && max === null) return true;
  const value = pricePerArea(property).value;
  if (value === null) return false;
  const rounded = Math.ceil(value);
  return (min === null || rounded >= min) && (max === null || rounded <= max);
}
