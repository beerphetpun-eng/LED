import test from "node:test";
import assert from "node:assert/strict";
import { filterProperties } from "../server/domain/catalog.mjs";
import { pricePerArea } from "../shared/unit-price.mjs";

const property = (patch = {}) => ({
  id: "land",
  price: 1000000,
  pricing: { total: 1000000 },
  areaSqWa: 100,
  propertyType: "ที่ดิน",
  areaUnit: "sqwa",
  ...patch,
});

test("unit-price bounds use the displayed whole-baht ceiling and inclusive endpoints", () => {
  const items = [
    property({ id: "exact" }),
    property({ id: "rounded", pricing: { total: 999999.5 } }),
    property({ id: "higher", pricing: { total: 1000000.01 } }),
  ];
  assert.deepEqual(
    filterProperties(items, {
      minUnitPrice: "10000",
      maxUnitPrice: "10000",
    }).map((p) => p.id),
    ["exact", "rounded"],
  );
  assert.deepEqual(
    filterProperties(items, { minUnitPrice: "10001" }).map((p) => p.id),
    ["higher"],
  );
  assert.equal(pricePerArea(items[1]).value, 9999.995);
});

test("unit-price filters use mortgage-inclusive totals and the correct condo area", () => {
  const land = property({ pricing: { total: 1500000 }, areaSqWa: 100.5 });
  assert.equal(pricePerArea(land).value, 1500000 / 100.5);
  assert.deepEqual(
    filterProperties([land], {
      minUnitPrice: "14926",
      maxUnitPrice: "14926",
    }),
    [land],
  );
  const condo = property({ propertyType: "ห้องชุด", areaSqWa: 25 });
  assert.deepEqual(pricePerArea(condo), { value: 10000, unit: "ตรม" });
  assert.equal(
    pricePerArea({ ...condo, propertyType: "อื่นๆ", areaUnit: "sqm" }).value,
    10000,
  );
  assert.deepEqual(filterProperties([condo], { maxUnitPrice: "10000" }), [
    condo,
  ]);
  const raw = {
    id: "mortgage",
    price: 100,
    areaSqWa: 100,
    rawText: "จะทำการขายโดย การจำนองติดไป ติดจำนอง ยอดหนี้จำนอง 640,242.67 บาท",
  };
  assert.deepEqual(
    filterProperties([raw], { minUnitPrice: "6404", maxUnitPrice: "6404" }),
    [raw],
  );
});

test("unknown unit prices are retained without bounds and excluded with a bound, including zero", () => {
  const valid = property({ pricing: { total: 0 } });
  const invalid = [
    property({ pricing: { total: null } }),
    property({ areaSqWa: null }),
    property({ areaSqWa: 0 }),
    property({ areaSqWa: -1 }),
    property({ areaSqWa: Infinity }),
    property({ pricing: { total: NaN } }),
    property({ pricing: { total: -1 } }),
  ];
  assert.deepEqual(filterProperties(invalid), invalid);
  assert.deepEqual(
    filterProperties([valid, ...invalid], { maxUnitPrice: "0" }),
    [valid],
  );
  assert.deepEqual(
    filterProperties([valid, ...invalid], { minUnitPrice: "0" }),
    [valid],
  );
});

test("unit-price ranges validate inputs and combine with existing filters", () => {
  const p = property({
    province: "เชียงใหม่",
    user: { hidden: true, bookmarked: true, stars: 4 },
  });
  assert.deepEqual(
    filterProperties([p], {
      minUnitPrice: "10000",
      maxUnitPrice: "10000",
      minPrice: "1000000",
      maxPrice: "1000000",
      showHidden: "true",
      bookmarked: "true",
      stars: "4",
      province: "เชียงใหม่",
    }),
    [p],
  );
  assert.deepEqual(filterProperties([p], { maxUnitPrice: "10000" }), []);
  for (const filters of [
    { minUnitPrice: "2", maxUnitPrice: "1" },
    { minUnitPrice: "-1" },
    { maxUnitPrice: "NaN" },
    { maxUnitPrice: "Infinity" },
    { minUnitPrice: ["1", "2"] },
  ])
    assert.throws(() => filterProperties([p], filters));
  assert.deepEqual(
    filterProperties([p], {
      minUnitPrice: "",
      maxUnitPrice: "",
      showHidden: "true",
    }),
    [p],
  );
});
