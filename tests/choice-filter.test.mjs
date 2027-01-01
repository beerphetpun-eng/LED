import test from "node:test";
import assert from "node:assert/strict";
import {
  choiceFilters,
  matchesChoices,
  initialViewFilters,
} from "../shared/choice-filter.mjs";
import { filterProperties } from "../server/domain/catalog.mjs";

const items = [
  { id: "land", propertyType: "ที่ดิน", user: { stars: 0, auctionStatus: "" } },
  {
    id: "condo",
    propertyType: "ห้องชุด",
    user: { stars: 4, auctionStatus: "auctioning" },
  },
  {
    id: "house",
    propertyType: "ที่ดิน, พร้อมสิ่งปลูกสร้าง",
    user: { stars: 5, auctionStatus: "ended" },
  },
  { id: "unrated", propertyType: "ที่ดิน" },
];
const ids = (f) => filterProperties(items, f).map((p) => p.id);

test("multi-choice filters OR within a group and AND across groups; exclusions retain other values", () => {
  assert.deepEqual(
    ids({ includeTypes: JSON.stringify(["ที่ดิน", "ห้องชุด"]) }),
    ["land", "condo", "unrated"],
  );
  assert.deepEqual(ids({ excludeTypes: JSON.stringify(["ห้องชุด"]) }), [
    "land",
    "house",
    "unrated",
  ]);
  assert.deepEqual(
    ids({ includeStars: '["0","4"]', excludeStatuses: '["auctioning"]' }),
    ["land", "unrated"],
  );
  assert.deepEqual(
    ids({ includeStatuses: '["auctioning","ended"]', excludeStars: '["4"]' }),
    ["house"],
  );
  assert.deepEqual(
    ids({ includeTypes: JSON.stringify(["ที่ดิน, พร้อมสิ่งปลูกสร้าง"]) }),
    ["house"],
  );
  assert.deepEqual(
    ids({ includeStatuses: '["unset"]', includeStars: '["0"]' }),
    ["land", "unrated"],
  );
  const choices = choiceFilters({
    excludeTypes: '["ห้องชุด"]',
    includeStars: '["5"]',
  });
  assert.deepEqual(
    items.filter((p) => matchesChoices(p, choices)).map((p) => p.id),
    ["house"],
  );
});

test("new choices combine with hidden, bookmark, price and tag filters and preserve legacy links", () => {
  const tag = { id: "11111111-1111-1111-1111-111111111111" };
  const property = {
    ...items[1],
    price: 100,
    pricing: { total: 100 },
    areaSqWa: 1,
    tag,
    user: { ...items[1].user, bookmarked: true, hidden: true },
  };
  const filters = {
    includeStars: '["4","5"]',
    includeStatuses: '["auctioning"]',
    minPrice: "100",
    maxUnitPrice: "100",
    includeTags: tag.id,
    bookmarked: "true",
  };
  assert.equal(filterProperties([property], filters).length, 0);
  assert.equal(
    filterProperties([property], { ...filters, showHidden: "true" }).length,
    1,
  );
  assert.deepEqual(
    ids({ type: "ห้องชุด", stars: "4", auctionStatus: "auctioning" }),
    ["condo"],
  );
  assert.deepEqual(ids({ stars: "4", includeStars: '["0"]' }), [
    "land",
    "unrated",
  ]);
});

test("choice inputs reject contradictions, invalid stars/statuses and non-string query values", () => {
  for (const filters of [
    { includeStars: '["4"]', excludeStars: '["4"]' },
    { includeStars: '["6"]' },
    { includeStars: "[4]" },
    { includeStatuses: '["unknown"]' },
    { includeTypes: "not-json" },
    { includeTypes: '"ที่ดิน"' },
    { includeTypes: '[""]' },
    { includeTypes: ["ที่ดิน"] },
    { stars: "2.5" },
    { auctionStatus: "unknown" },
  ])
    assert.throws(() => choiceFilters(filters));
  assert.deepEqual(choiceFilters({ includeStars: '["4","4"]' }).stars.include, [
    "4",
  ]);
});

test("first view is limited once; explicit unit limits and later cleared/saved views survive reload", () => {
  assert.deepEqual(initialViewFilters(null), { maxUnitPrice: "1000" });
  assert.deepEqual(initialViewFilters("{}"), { maxUnitPrice: "1000" });
  assert.deepEqual(initialViewFilters("{}", true), {});
  assert.deepEqual(initialViewFilters('{"maxUnitPrice":"2500"}'), {
    maxUnitPrice: "2500",
  });
  assert.deepEqual(initialViewFilters('{"minUnitPrice":"200"}'), {
    minUnitPrice: "200",
  });
  assert.deepEqual(
    initialViewFilters('{"q":"เชียงใหม่","maxUnitPrice":""}', true),
    { q: "เชียงใหม่", maxUnitPrice: "" },
  );
  assert.deepEqual(initialViewFilters("invalid"), { maxUnitPrice: "1000" });
});

test("saved single choices migrate without losing other filters, and damaged choices cannot break the UI", () => {
  const result = initialViewFilters(
    JSON.stringify({
      type: "ห้องชุด",
      stars: "0",
      auctionStatus: "unset",
      q: "abc",
    }),
    true,
  );
  assert.deepEqual(result, {
    q: "abc",
    includeTypes: '["ห้องชุด"]',
    includeStars: '["0"]',
    includeStatuses: '["unset"]',
  });
  assert.deepEqual(
    initialViewFilters('{"includeStars":"bad","q":"keep"}', true),
    { q: "keep" },
  );
  assert.deepEqual(
    initialViewFilters('{"type":"ที่ดิน","includeTypes":"[]"}', true),
    { includeTypes: "[]" },
  );
});
