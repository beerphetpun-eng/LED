import test from "node:test";
import assert from "node:assert/strict";
import { createFacebookWorkflow } from "../server/application/facebook-workflow.mjs";

function fixture() {
  let now = new Date("2026-12-08T03:00:00Z");
  const properties = [
    {
      id: "one",
      caseNumber: "ผบE123/66",
      auctionDates: ["05/11/2569"],
      user: { hidden: true },
    },
  ];
  const album = {
    text: "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 5 พฤศจิกายน 2569",
    url: "post",
    publishedOn: "2026-11-09",
    expectedPhotos: 1,
    photoCountVerified: true,
    images: [{ url: "/evidence/fb-1.jpg", photoId: "1" }],
  };
  const announcement = {
    ...album,
    url: "announcement",
    text: "บัญชีขายทอดตลาดทรัพย์ วันที่ 5 พฤศจิกายน 2569",
    publishedOn: "2026-11-04",
    images: [{ url: "/evidence/fb-2.jpg", photoId: "2" }],
  };
  const states = new Map([
      ["facebook_public_posts", { albums: [album, announcement] }],
    ]),
    calls = {
      fetch: [],
      map: [],
      files: [],
      completed: [],
      alerts: [],
      validated: 0,
    };
  const indexes = new Map([
    ["/evidence/fb-1.jpg", { column: { "ผบE123/66": [{}] } }],
    ["/evidence/fb-2.jpg", { column: { "ผบE123/66": [{}] } }],
  ]);
  const repository = {
    allProperties: async () => properties,
    getState: async (key, fallback) =>
      structuredClone(states.get(key) ?? fallback),
    setState: async (key, value) => states.set(key, structuredClone(value)),
    pruneUnusedFacebook: async () => ({ removedAlbums: 0, queuedFiles: 0 }),
    pendingFiles: async () => [
      "/evidence/fb-orphan.jpg",
      "/evidence/fb-shared.jpg",
      "/evidence/led-1.png",
    ],
    fileReferenced: async (url) => url.includes("shared"),
    completeFile: async (url) => calls.completed.push(url),
    alert: async (message) => calls.alerts.push(message),
  };
  const source = {
    status: async () => ({ running: false, warnings: [] }),
    refresh: async (force, date) => calls.fetch.push(date),
    validateLibrary: async () => calls.validated++,
    stopIndex: async () => {},
    forProperty: async (p) => ({ id: p.id }),
  };
  const caseIndex = { snapshot: async () => indexes, rebuild: async () => {} };
  const mapper = {
    map: async (args) => calls.map.push(args),
    stop: async () => {},
  };
  const options = {
    repository,
    source,
    caseIndex,
    mapper,
    files: { remove: async (url) => calls.files.push(url) },
    clock: () => now,
  };
  return {
    options,
    properties,
    states,
    calls,
    source,
    indexes,
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

test("a locked orphan file stays queued and visible without blocking property mapping", async () => {
  const f = fixture();
  f.options.files.remove = async () => {
    throw Error("file locked");
  };
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  assert(
    Date.parse((await workflow.status()).nextDailyAt) >=
      Date.parse("2026-12-08T03:00:00Z"),
    "overdue daily work never displays a past next-run time",
  );
  await workflow.map("2026-11-05");
  await workflow.wait();
  assert.equal(f.calls.map.length, 2);
  assert.equal(f.calls.alerts.length, 1);
  assert.match((await workflow.status()).lastError, /1 ไฟล์/);
  assert.deepEqual(f.calls.completed, ["/evidence/fb-shared.jpg"]);
  assert.equal((await workflow.status()).lastCleanup.failedFiles, 1);
});
test("mapping one catalog day performs no Facebook network calls and includes hidden properties", async () => {
  const f = fixture(),
    workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  const receipt = await workflow.map("2026-11-05");
  assert.equal(receipt.running, true);
  await workflow.wait();
  assert.deepEqual(f.calls.fetch, []);
  assert.equal(f.calls.map.length, 2);
  assert.equal(f.calls.map[0].properties[0].id, "one");
  assert.deepEqual(f.calls.files, ["/evidence/fb-orphan.jpg"]);
  assert.deepEqual(f.calls.completed, [
    "/evidence/fb-orphan.jpg",
    "/evidence/fb-shared.jpg",
  ]);
  assert.equal((await workflow.library()).groups[0].mapping.complete, true);
  assert.ok(f.states.get("facebook_workflow").mapping["2026-11-05"].checkedAt);
  await assert.rejects(workflow.map("2026-11-06"), /ไม่พบวัน/);
});

test("a kind-scoped sync/maps only that set and maintains independent stage timestamps", async () => {
  const f = fixture(),
    fetched = [];
  f.source.refresh = async (...args) => fetched.push(args);
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.start("2026-11-05", "result");
  await workflow.wait();
  assert.deepEqual(fetched, [[true, "2026-11-05", "result"]]);
  assert.equal(f.calls.map.length, 1);
  assert.ok(
    f.calls.map[0].albums.every((album) => album.match.kind === "result"),
  );
  assert.equal(
    f.states.get("facebook_workflow").mapping["2026-11-05"].stages.announcement,
    undefined,
  );
  await workflow.map("2026-11-05", "announcement");
  await workflow.wait();
  assert.equal(fetched.length, 1);
  assert.equal(f.calls.map.length, 2);
  assert.ok(
    f.calls.map[1].albums.every((album) => album.match.kind === "announcement"),
  );
  const stages = f.states.get("facebook_workflow").mapping["2026-11-05"].stages;
  assert.ok(stages.announcement.checkedAt);
  assert.ok(stages.result.checkedAt);
});

test("a concurrent different-set request is rejected instead of silently returning the first set's receipt", async () => {
  const f = fixture();
  let release;
  f.source.refresh = async () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.start("2026-11-05", "announcement");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(
    workflow.start("2026-11-05", "result"),
    (error) => error.name === "FacebookBusyError",
  );
  assert.equal(
    (await workflow.start("2026-11-05", "announcement")).running,
    true,
  );
  release();
  await workflow.wait();
  assert.equal(f.calls.map.length, 1);
  assert.equal(f.calls.map[0].albums[0].match.kind, "announcement");
});

test("daily mapping repairs a missing stage even when the other already matches every property", async () => {
  const f = fixture();
  f.indexes.delete("/evidence/fb-2.jpg");
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.tick();
  await workflow.wait();
  assert.equal(f.calls.fetch.length, 0);
  assert.equal(f.calls.map.length, 1);
  assert.equal(f.calls.map[0].albums[0].match.kind, "announcement");
});

test("results cannot be manually fetched before auction day and unknown stage values are rejected", async () => {
  const f = fixture();
  f.properties[0].auctionDates = ["14/01/2570"];
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await assert.rejects(workflow.start("2027-01-14", "result"), /ยังไม่ถึงวัน/);
  await assert.rejects(workflow.start("2027-01-14", "other"), /ประเภท/);
  assert.equal(f.calls.fetch.length, 0);
  assert.equal(f.calls.map.length, 0);
  await workflow.map("2027-01-14", "announcement");
  await workflow.wait();
  assert.equal(f.calls.map.length, 1);
  assert.equal(
    f.states.get("facebook_workflow").mapping["2027-01-14"].stages.result,
    undefined,
  );
});

test("the two-set policy schedules a one-time backfill without discarding a persisted retry delay or old mapping history", async () => {
  const f = fixture();
  f.states.set("facebook_workflow", {
    mapping: { "2026-11-05": { checkedAt: "old" } },
    lastDailyDay: "2026-12-08",
    retryAt: "2026-12-08T04:00:00Z",
  });
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  const saved = f.states.get("facebook_workflow");
  assert.equal(saved.stagePolicy, 1);
  assert.equal(saved.lastDailyDay, null);
  assert.equal(saved.retryAt, "2026-12-08T04:00:00Z");
  assert.equal(saved.mapping["2026-11-05"].checkedAt, "old");
  await workflow.tick();
  await workflow.wait();
  assert.equal(f.calls.fetch.length, 0);
  assert.equal(f.calls.validated, 0);
});

test("property-triggered sync uses one shared source session for all its valid unique dates and maps every related property", async () => {
  const f = fixture();
  const property = {
    ...f.properties[0],
    auctionDates: ["12/11/2569", "05/11/2569", "5/11/2569", "invalid"],
  };
  f.properties[0] = property;
  f.properties.push(
    { id: "same-day", auctionDates: ["05/11/2569"], user: { hidden: true } },
    { id: "second-day", auctionDates: ["12/11/2569"] },
    { id: "outside", auctionDates: ["19/11/2569"] },
  );
  const original = structuredClone(f.properties);
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  const receipt = await workflow.startProperty(property);
  assert.equal(receipt.running, true);
  assert.deepEqual(receipt.targetDates, ["2026-11-05", "2026-11-12"]);
  await workflow.wait();
  assert.deepEqual(f.calls.fetch, [["2026-11-05", "2026-11-12"]]);
  assert.equal(f.calls.map.length, 4);
  assert.deepEqual(
    f.calls.map
      .map((call) => call.properties.map((p) => p.id).join(","))
      .sort(),
    ["one,same-day", "one,same-day", "one,second-day", "one,second-day"],
  );
  assert.deepEqual(f.properties, original);
  assert.ok(f.states.get("facebook_workflow").mapping["2026-11-05"].checkedAt);
  assert.ok(f.states.get("facebook_workflow").mapping["2026-11-12"].checkedAt);
  assert.equal(
    f.states.get("facebook_workflow").mapping["2026-11-19"],
    undefined,
  );
  assert.deepEqual((await workflow.status()).targetDates, []);
});

test("property sync rejects an empty schedule and an overlapping job instead of claiming an unrelated job covers the request", async () => {
  const f = fixture();
  let release;
  f.source.refresh = async () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await assert.rejects(
    workflow.startProperty({ auctionDates: ["invalid"] }),
    /ไม่พบวัน/,
  );
  await workflow.startProperty(f.properties[0]);
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(workflow.startProperty(f.properties[0]), /กำลังทำงาน/);
  release();
  await workflow.wait();
  assert.equal(f.calls.map.length, 2);
});
test("daily scheduling persists Bangkok days and repairs only missing stages across restart", async () => {
  const f = fixture(),
    workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.tick();
  await workflow.wait();
  assert.equal(f.calls.validated, 1);
  assert.equal(f.calls.fetch.length, 0);
  assert.equal(f.calls.map.length, 0);
  await workflow.tick();
  await workflow.wait();
  assert.equal(f.calls.validated, 1);
  const restarted = createFacebookWorkflow(f.options);
  await restarted.init();
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.validated, 1);
  f.advance(86400000);
  f.indexes.clear();
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.map.length, 2);
  assert.equal(f.calls.fetch.length, 0);
  f.advance(86400000);
  f.states.get("facebook_public_posts").albums[0].photoCountVerified = false;
  await restarted.tick();
  await restarted.wait();
  assert.equal(f.calls.fetch.length, 1);
});

test("maintenance pauses future daily work and drains an existing shared Facebook job without stopping the source", async () => {
  const f = fixture();
  let release,
    stopped = false;
  f.source.refresh = async () =>
    new Promise((resolve) => {
      release = resolve;
    });
  f.source.stopIndex = async () => {
    stopped = true;
  };
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.start("2026-11-05");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  workflow.pauseSchedule();
  let drained = false;
  const wait = workflow.wait().then(() => {
    drained = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drained, false);
  assert.equal(stopped, false);
  release();
  await wait;
  assert.equal(stopped, false);
  assert.equal(f.calls.map.length, 2);
  const validated = f.calls.validated;
  await workflow.tick();
  assert.equal(f.calls.validated, validated);
});
test("jobs are single-flight, errors are visible, and failed daily work resumes after a bounded delay", async () => {
  const f = fixture();
  let release;
  f.source.refresh = async () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const workflow = createFacebookWorkflow(f.options);
  await workflow.init();
  await workflow.start("2026-11-05");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  await workflow.start("2026-11-05");
  assert.equal((await workflow.status()).running, true);
  f.source.status = async () => ({
    running: true,
    warnings: [],
    progress: { message: "archive", targetDate: "2026-11-05" },
  });
  assert.equal((await workflow.status()).activeDate, "2026-11-05");
  f.source.status = async () => ({ running: false, warnings: [] });
  release();
  await workflow.wait();
  assert.equal(f.calls.map.length, 2);
  f.states.get("facebook_public_posts").albums = [];
  f.source.refresh = async () => {
    throw Error("public source unavailable");
  };
  await workflow.tick();
  await workflow.wait();
  assert.equal(
    (await workflow.status()).lastError,
    "public source unavailable",
  );
  assert.equal(f.calls.alerts.length, 1);
  await workflow.tick();
  await workflow.wait();
  assert.equal(f.calls.alerts.length, 1);
  f.advance(15 * 60000);
  f.source.refresh = async () => {};
  await workflow.tick();
  await workflow.wait();
  assert.equal((await workflow.status()).lastError, null);
  f.states.get("facebook_workflow").activeJob = { action: "mapping" };
  const resumed = createFacebookWorkflow(f.options);
  await resumed.init();
  assert.match((await resumed.status()).lastError, /ขัดจังหวะ/);
  assert.equal(f.states.get("facebook_workflow").lastDailyDay, null);
});
