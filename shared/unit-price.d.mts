type UnitPriceProperty = {
  areaSqWa?: number | null;
  areaUnit?: string;
  propertyType?: string;
  pricing: { total: number | null };
};

export function isCondo(
  property: Pick<UnitPriceProperty, "areaUnit" | "propertyType">,
): boolean;
export function pricePerArea(property: UnitPriceProperty): {
  value: number | null;
  unit: "ตรว" | "ตรม";
};
export type UnitPriceBounds = { min: number | null; max: number | null };
export function unitPriceBounds(
  filters?: Record<string, string | undefined>,
): UnitPriceBounds;
export function matchesUnitPrice(
  property: UnitPriceProperty,
  bounds: UnitPriceBounds,
): boolean;
