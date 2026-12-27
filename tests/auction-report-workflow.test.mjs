import test from "node:test";
import assert from "node:assert/strict";
import { createAuctionReportWorkflow } from "../server/application/auction-report-workflow.mjs";
import { createAuctionReportRetrieval } from "../server/application/auction-report-retrieval.mjs";
import {
  auctionReportIdentity,
  auctionReportPlan,
} from "../server/domain/auction-reports.mjs";

function property(id = "one", caseNumber = "ล.987 / 2560") {
  return {
    id,
    caseNumber,
    court: "ล้มละลายกลาง",
    deed: "112233",
    plaintiff: "โจทก์ทดสอบ",
    auctionDates: ["09/11/2569", "30/11/2569", "11/01/2570"],
    user: { hidden: true, stars: 4, comment: "preserve" },
    price: 123,
  };
}
function fixture(options = {}) {
  let now = new Date("2026-12-27T01:00:00Z"),
    stored = {},
    failing = false,
    permitted = true,
    found = false;
  const properties = options.properties || [property()];
  const calls = [],
    alerts = [],
    sessions = { opened: 0, closed: 0 };
  const repository = {
    allProperties: async () => structuredClone(properties),
    getProperty: async (id) =>
      structuredClone(properties.find((p) => p.id === id)),
    getState: async () => structuredClone(stored),
    setState: async (_key, value) => {
      stored = structuredClone(value);
    },
    recordCheck: async (check) => alerts.push(check),
    saveAuctionReports: async (id, identity, reports) => {
      const p = properties.find((p) => p.id === id),
        old = new Map((p.auctionReports || []).map((r) => [r.date, r]));
      for (const report of reports) old.set(report.date, report);
      p.auctionReports = [...old.values()];
    },
  };
  const source = {
    open: async () => {
      sessions.opened++;
      return {
        search: async (query) => {
          calls.push(query);
          if (failing) throw Error("source unavailable");
          return {
            url: "https://asset.led.go.th/report/reports.asp",
            rows: found
              ? [
                  [
                    "30-11-2569",
                    "ล้มละลายกลาง",
                    query.serial + "/" + query.year,
                    "112233",
                    "โจทก์ทดสอบ",
                    "ที่ดิน",
                    "123",
                    "งดขาย",
                    "0",
                  ],
                ]
              : [],
            capture: async () => ({
              screenshotUrl: "/evidence/fixture.png",
              sha256: "a".repeat(64),
            }),
          };
        },
        close: async () => sessions.closed++,
      };
    },
  };
  const workflow = () =>
    createAuctionReportWorkflow({
      repository,
      source,
      retrieve: createAuctionReportRetrieval({
        repository,
        source,
        clock: () => now,
      }),
      clock: () => now,
      available: async () => permitted,
      batchCases: options.batchCases || 5,
    });
  return {
    workflow,
    properties,
    repository,
    calls,
    alerts,
    sessions,
    setTime: (value) => {
      now = new Date(value);
    },
    fail: (value) => {
      failing = value;
    },
    allow: (value) => {
      permitted = value;
    },
    found: () => {
      found = true;
    },
    stored: () => stored,
  };
}

test("daily reports include hidden properties, skip future/confirmed dates and retry unconfirmed next Bangkok day", async () => {
  const f = fixture(),
    w = f.workflow();
  await w.init();
  const notes = structuredClone(f.properties[0].user);
  await Promise.all([w.tick(), w.tick(), w.tick()]);
  await w.wait();
  assert.equal(f.calls.length, 1);
  assert.equal(w.status().pendingDates, 2);
  assert.equal(w.status().dueProperties, 0);
  assert.equal(f.sessions.opened, 1);
  assert.equal(f.sessions.closed, 1);
  await w.tick();
  await w.wait();
  assert.equal(f.calls.length, 1);
  const restarted = f.workflow();
  await restarted.init();
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.length, 1);
  f.setTime("2026-12-27T17:00:01Z");
  f.found();
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.length, 2);
  assert.equal(restarted.status().pendingDates, 1);
  assert.equal(
    f.properties[0].auctionReports.find((r) => r.date === "2026-11-30").status,
    "matched",
  );
  f.setTime("2026-12-28T17:00:01Z");
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.length, 3);
  assert.equal(restarted.status().pendingDates, 1);
  assert.deepEqual(f.properties[0].user, notes);
  assert.equal(f.properties[0].price, 123);
});

test("bounded batches reuse one session, group exact case queries and resume remaining cases the same day", async () => {
  const f = fixture({
    properties: [
      property("one"),
      property("two"),
      property("three", "ลE.987 / 2560"),
    ],
    batchCases: 1,
  });
  const w = f.workflow();
  await w.init();
  await w.tick();
  await w.wait();
  assert.equal(f.calls.length, 1);
  assert.equal(w.status().dueProperties, 1);
  assert.equal(w.status().checkedProperties, 2);
  await w.tick();
  await w.wait();
  assert.equal(f.calls.length, 2);
  assert.equal(w.status().dueProperties, 0);
  assert.equal(f.calls[1].serial, "ลE.987");
  f.properties.push(property("new", "ล.999 / 2560"));
  await w.tick();
  await w.wait();
  assert.equal(f.calls.length, 3);
});

test("source failures stay visible, preserve prior evidence and persist cooldown/retry across restart", async () => {
  const f = fixture(),
    identity = auctionReportIdentity(f.properties[0]);
  f.properties[0].auctionReports = [
    {
      date: "2026-11-30",
      status: "matched",
      identity,
      checkedAt: "2026-12-26T01:00:00Z",
      records: [{ screenshotUrl: "/evidence/previous.png" }],
    },
  ];
  f.fail(true);
  const w = f.workflow();
  await w.init();
  await w.tick();
  await w.wait();
  assert.match(w.status().lastError, /source unavailable/);
  assert.equal(w.status().failedProperties, 1);
  assert.ok(w.status().retryAt);
  assert.ok(f.alerts.some((a) => a.message?.includes("source unavailable")));
  const restarted = f.workflow();
  await restarted.init();
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.length, 1);
  f.fail(false);
  f.setTime("2026-12-28T01:00:00Z");
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.length, 2);
  assert.equal(restarted.status().failedProperties, 0);
  assert.equal(restarted.status().lastError, null);
  assert.equal(
    f.properties[0].auctionReports.find((r) => r.date === "2026-11-30")
      .records[0].screenshotUrl,
    "/evidence/previous.png",
  );
});

test("other source jobs delay the daily queue and maintenance drains or prevents new work", async () => {
  const f = fixture(),
    w = f.workflow();
  await w.init();
  f.allow(false);
  await w.tick();
  await w.wait();
  assert.equal(w.status().waitingForSources, true);
  assert.equal(f.sessions.opened, 0);
  f.allow(true);
  w.pauseSchedule();
  await w.tick();
  assert.equal(f.sessions.opened, 0);
  await w.stop();
  let release;
  const f2 = fixture();
  const original = f2.repository.allProperties;
  f2.repository.allProperties = async () => {
    await new Promise((resolve) => {
      release = resolve;
    });
    return original();
  };
  const w2 = f2.workflow();
  await w2.init();
  const tick = w2.tick();
  const stop = w2.stop();
  release();
  await Promise.all([tick, stop]);
  assert.equal(f2.sessions.opened, 0);
});

test("a valid persisted same-day negative survives interruption while changed identity/new dates are eligible", () => {
  const p = property(),
    identity = auctionReportIdentity(p);
  p.auctionReports = ["2026-11-09", "2026-11-30"].map((date) => ({
    date,
    identity,
    status: "not_observed",
    checkedAt: "2026-12-27T01:00:00Z",
  }));
  assert.equal(auctionReportPlan([p], {}, "2026-12-27").due.length, 0);
  assert.equal(
    auctionReportPlan([{ ...p, deed: "445566" }], {}, "2026-12-27").due.length,
    1,
  );
  assert.equal(
    auctionReportPlan(
      [{ ...p, auctionDates: [...p.auctionDates, "24/12/2569"] }],
      {},
      "2026-12-27",
    ).due.length,
    1,
  );
  assert.equal(
    auctionReportPlan([{ ...p, court: "" }], {}, "2026-12-27").unverifiable
      .length,
    1,
  );
});

test("recovery from an interrupted batch does not mark unfinished properties as checked", async () => {
  const f = fixture();
  await f.repository.setState("official_auction_workflow", {
    attempts: {},
    active: { caseNumber: "ล.987 / 2560", done: 0, total: 1 },
  });
  const w = f.workflow();
  await w.init();
  assert.match(w.status().lastError, /ขัดจังหวะ/);
  await w.tick();
  await w.wait();
  assert.equal(f.calls.length, 1);
  assert.equal(w.status().running, false);
  assert.equal(w.status().lastError, null);
  assert.equal(f.stored().active, null);
});
