import test from "node:test";
import assert from "node:assert/strict";
import { nextAuction } from "../client/src/catalog-api.ts";

test("next auction uses the earliest remaining date including today, regardless of source order", () => {
  const dates = ["08/01/2570", "10/12/2569", "11/12/2026", "25/12/2569"];
  assert.deepEqual(nextAuction(dates, "2026-12-11"), {
    day: "2026-12-11",
    label: "11/12/2026",
  });
  assert.deepEqual(nextAuction(dates, "2026-12-12"), {
    day: "2026-12-25",
    label: "25/12/2569",
  });
});

test("missing or elapsed schedules have no next auction", () => {
  assert.equal(nextAuction([], "2026-12-11"), null);
  assert.equal(nextAuction(["10/12/2569"], "2026-12-11"), null);
});

test("invalid calendar dates are ignored while real leap days remain valid", () => {
  assert.deepEqual(
    nextAuction(["unknown", "31/02/2567", "29/02/2567"], "2024-02-28"),
    { day: "2024-02-29", label: "29/02/2567" },
  );
  assert.equal(
    nextAuction(["29/02/2569", "01/13/2569", "00/12/2569"], "2026-01-01"),
    null,
  );
});

test("the default next auction switches at Bangkok midnight", (t) => {
  let instant = Date.parse("2026-12-10T16:59:59Z");
  t.mock.method(Date, "now", () => instant);
  const dates = ["10/12/2569", "11/12/2569"];
  assert.equal(nextAuction(dates)?.day, "2026-12-10");
  instant = Date.parse("2026-12-10T17:00:00Z");
  assert.equal(nextAuction(dates)?.day, "2026-12-11");
});
