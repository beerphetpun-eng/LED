import test from "node:test";
import assert from "node:assert/strict";
import { filterProperties } from "../server/domain/catalog.mjs";
import {
  matchesNextAuction,
  nextAuctionBounds,
} from "../shared/auction-date.mjs";

const reference = "2026-12-17";
test("date ranges filter the nearest remaining auction, not a later matching appointment", () => {
  const bounds = nextAuctionBounds({
    nextAuctionFrom: "2026-12-25",
    nextAuctionTo: "2026-12-25",
  });
  assert.equal(
    matchesNextAuction(
      { auctionDates: ["25/12/2569", "18/12/2569"] },
      bounds,
      reference,
    ),
    false,
  );
  assert.equal(
    matchesNextAuction(
      { auctionDates: ["16/12/2569", "25/12/2569", "08/01/2570"] },
      bounds,
      reference,
    ),
    true,
  );
  assert.equal(
    matchesNextAuction({ auctionDates: ["25/12/2026"] }, bounds, reference),
    true,
  );
});

test("auction date bounds include both endpoints and support either bound independently", () => {
  const today = { auctionDates: ["17/12/2569"] };
  const later = { auctionDates: ["08/01/2570"] };
  assert.equal(
    matchesNextAuction(
      today,
      nextAuctionBounds({ nextAuctionTo: reference }),
      reference,
    ),
    true,
  );
  assert.equal(
    matchesNextAuction(
      later,
      nextAuctionBounds({ nextAuctionFrom: "2027-01-08" }),
      reference,
    ),
    true,
  );
  assert.equal(
    matchesNextAuction(
      today,
      nextAuctionBounds({ nextAuctionFrom: "2026-12-18" }),
      reference,
    ),
    false,
  );
  for (const p of [
    {},
    { auctionDates: [] },
    { auctionDates: ["16/12/2569"] },
    { auctionDates: ["31/02/2570"] },
  ]) {
    assert.equal(matchesNextAuction(p, nextAuctionBounds({}), reference), true);
    assert.equal(
      matchesNextAuction(
        p,
        nextAuctionBounds({ nextAuctionFrom: reference }),
        reference,
      ),
      false,
    );
  }
});

test("date ranges reject impossible dates, duplicate values and reversed ranges", () => {
  for (const filters of [
    { nextAuctionFrom: "2026-02-29" },
    { nextAuctionTo: "2026-13-01" },
    { nextAuctionFrom: "17/12/2569" },
    { nextAuctionFrom: ["2026-12-17", "2026-12-18"] },
    { nextAuctionFrom: "2027-01-01", nextAuctionTo: "2026-12-31" },
  ])
    assert.throws(() => nextAuctionBounds(filters));
  assert.deepEqual(
    nextAuctionBounds({ nextAuctionFrom: "", nextAuctionTo: "" }),
    { from: null, to: null },
  );
  assert.equal(
    nextAuctionBounds({ nextAuctionFrom: "2028-02-29" }).from,
    "2028-02-29",
  );
});

test("server date filtering uses Bangkok's current day and combines with unit price and user filters", (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-16T17:00:00Z"));
  const p = {
    price: 1000000,
    pricing: { total: 1000000 },
    areaSqWa: 100,
    auctionDates: ["16/12/2569", "17/12/2569", "25/12/2569"],
    user: { bookmarked: true, hidden: true, stars: 4 },
  };
  const filters = {
    nextAuctionFrom: reference,
    nextAuctionTo: reference,
    minUnitPrice: "10000",
    maxUnitPrice: "10000",
    showHidden: "true",
    bookmarked: "true",
    stars: "4",
  };
  assert.deepEqual(filterProperties([p], filters), [p]);
  assert.deepEqual(
    filterProperties([p], {
      ...filters,
      nextAuctionFrom: "2026-12-25",
      nextAuctionTo: "2026-12-25",
    }),
    [],
  );
  assert.deepEqual(filterProperties([p], { ...filters, showHidden: "" }), []);
  assert.throws(() => filterProperties([p], { nextAuctionFrom: [reference] }));
});
