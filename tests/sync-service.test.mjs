import test from "node:test";
import assert from "node:assert/strict";
import { createSyncService } from "../server/application/sync-service.mjs";
import { SourceRateLimitError } from "../server/domain/errors.mjs";
const settings = {
  enabled: true,
  intervalHours: 168,
  retention: "manual",
  duplicatePolicy: "skip_unchanged",
  scopes: [{ provinceCode: "50", districtCodes: ["5001", "5002"] }],
};
function setup(
  fail = false,
  hang = false,
  geocoder = {},
  clock = () => new Date("2026-11-12T12:00:00Z"),
) {
  let saved = structuredClone(settings);
  const states = {},
    records = new Map(),
    messages = [];
  let extracts = 0,
    cleanups = 0;
  const repository = {
    getSettings: async () => saved,
    saveSettings: async (s) => {
      saved = s;
    },
    saveRetention: async (retention) => {
      saved = { ...saved, retention };
    },
    getState: async (k, d) => states[k] || d,
    setState: async (k, d) => {
      states[k] = structuredClone(d);
    },
    alert: async (m) => messages.push(m),
    recordCheck: async (check) => {
      if (check.message) messages.push(check.message);
    },
    expireProperties: async () => {
      cleanups++;
      return 0;
    },
    pendingFiles: async () => [],
    fileReferenced: async () => false,
    completeFile: async () => {},
    allProperties: async () => [...records.values()],
    getProperty: async (id) => records.get(id),
    upsertProperty: async (p, run) => records.set(p.id, p),
    updateSource: async (id, patch) =>
      records.set(id, { ...records.get(id), ...patch }),
  };
  const source = {
    prepareScope: async () => ({}),
    extract: async (j, s, save) => {
      extracts++;
      if (hang)
        await new Promise((resolve, reject) =>
          s.addEventListener("abort", () => reject(s.reason), { once: true }),
        );
      if (fail) throw Error("source changed");
      j.properties = [
        {
          id: "one",
          rawText: "fixture",
          deed: "",
          status: "needs_review",
          assetSequence: "1",
          caseNumber: "A",
          parcels: [],
        },
      ];
      j.seen = 1;
      j.pages = 1;
      j.extractionComplete = true;
      await save(j);
    },
  };
  const options = {
    repository,
    source,
    geocoder,
    files: {},
    clock,
    geography: {
      provinces: [
        {
          code: "50",
          name: "เชียงใหม่",
          districts: [
            { code: "5001", name: "เมืองเชียงใหม่" },
            { code: "5002", name: "จอมทอง" },
          ],
        },
      ],
    },
  };
  const service = createSyncService(options);
  return {
    service,
    records,
    messages,
    states,
    options,
    get extracts() {
      return extracts;
    },
    get cleanups() {
      return cleanups;
    },
  };
}
async function waitFor(s, status) {
  for (let n = 0; n < 100; n++) {
    if (s.status().status === status) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error("did not enter " + status);
}

test("maintenance pauses scheduled starts and drains source work without aborting it or clearing quota state", async () => {
  const f = setup();
  let release, signal;
  const cooldown = "2026-11-12T17:02:00.000Z";
  f.states.sync_runtime = {
    geoRetryAt: cooldown,
    lastQuotaAt: "2026-11-12T12:00:00.000Z",
  };
  const extract = f.options.source.extract;
  f.options.source.extract = async (...args) => {
    if (!release) {
      signal = args[1];
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    return extract(...args);
  };
  await f.service.init();
  await f.service.start();
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  f.service.pauseSchedule();
  let drained = false;
  const wait = f.service.wait().then(() => {
    drained = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drained, false);
  assert.equal(signal.aborted, false);
  release();
  await wait;
  assert.equal(f.service.busy, false);
  assert.equal(signal.aborted, false);
  assert.equal(f.records.size, 1);
  assert.equal(f.states.sync_runtime.geoRetryAt, cooldown);
  const before = structuredClone(f.states),
    cleanups = f.cleanups;
  await f.service.tick();
  assert.deepEqual(f.states, before);
  assert.equal(f.cleanups, cleanups);
});

test("saving expiry policy preserves sync scopes and schedules without starting collection", async () => {
  const t = setup();
  t.states.sync_runtime = { nextRunAt: "2026-11-27T12:00:00Z" };
  const before = structuredClone(await t.options.repository.getSettings());
  const result = await t.service.retention("bookmarked");
  assert.deepEqual(result, { ...before, retention: "bookmarked" });
  assert.deepEqual(await t.options.repository.getSettings(), result);
  assert.equal(t.states.sync_runtime.nextRunAt, "2026-11-27T12:00:00Z");
  assert.equal(t.extracts, 0);
  assert.equal(t.cleanups, 0);
  assert.equal(t.service.status().running, false);
  await assert.rejects(t.service.retention("invalid"));
  assert.equal(
    (await t.options.repository.getSettings()).retention,
    "bookmarked",
  );
});

test("expiry policy save excludes concurrent source work and releases its lock", async () => {
  const t = setup();
  let release;
  t.options.repository.saveRetention = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const pending = t.service.retention("engaged");
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(t.service.start(), /กำลังทำงาน/);
  await assert.rejects(t.service.retention("manual"), /งานปัจจุบัน/);
  release();
  await pending;
  t.options.repository.saveRetention = async () => {};
  await t.service.retention("manual");
});

test("manual deed refresh rechecks only the selected property and preserves complete prior evidence", async () => {
  const calls = [];
  const prior = {
    deed: "1",
    status: "located",
    latitude: 18,
    longitude: 98,
    mapEvidenceUrl: "/evidence/old.png",
    backgroundReady: true,
  };
  const t = setup(false, false, {
    async locate(property, deed) {
      calls.push([property.id, deed]);
      return deed === "1"
        ? {
            ...prior,
            latitude: 19,
            backgroundReady: false,
            note: "ภาพพื้นหลังยังโหลดไม่ครบ",
          }
        : { ...prior, deed: "2", mapEvidenceUrl: "/evidence/new.png" };
    },
  });
  t.records.set("one", { id: "one", deed: "1, 2", parcels: [prior] });
  t.records.set("other", { id: "other", deed: "3", parcels: [] });
  const pending = t.service.refreshDeeds("one");
  await assert.rejects(t.service.refreshDeeds("other"), /กำลังทำงาน/);
  const result = await pending;
  assert.deepEqual(calls, [
    ["one", "1"],
    ["one", "2"],
  ]);
  assert.equal(result.requested, 2);
  assert.equal(result.confirmed, 1);
  assert.equal(
    result.property.parcels.find((p) => p.deed === "1").mapEvidenceUrl,
    prior.mapEvidenceUrl,
  );
  assert.equal(
    result.property.parcels.find((p) => p.deed === "1").latitude,
    prior.latitude,
  );
  assert.equal(
    result.property.parcels.find((p) => p.deed === "1").lookupWarning,
    "ภาพพื้นหลังยังโหลดไม่ครบ",
  );
  assert.equal(t.records.get("other").parcels.length, 0);
});

test("manual deed refresh shares LandsMaps quota cooldown with automatic search", async () => {
  let attempts = 0;
  const t = setup(false, false, {
    async locate() {
      attempts++;
      throw new SourceRateLimitError("LandsMaps จำกัดจำนวนการค้นหา");
    },
  });
  t.records.set("one", { id: "one", deed: "1, 2", parcels: [] });
  await assert.rejects(t.service.refreshDeeds("one"), SourceRateLimitError);
  assert.equal(t.service.status().status, "waiting_limit");
  assert.equal(t.service.status().geoRetryAt, "2026-11-12T17:02:00.000Z");
  await assert.rejects(t.service.refreshDeeds("one"), /รอโควตา/);
  await assert.rejects(t.service.start(true), /รอโควตา/);
  assert.equal(attempts, 1);
});

test("scheduler processes all scopes without waiting for user input", async () => {
  const t = setup();
  await t.service.init();
  await t.service.start();
  await t.service.task;
  assert.equal(t.extracts, 2);
  assert.equal(t.records.size, 1);
  assert.equal(t.service.status().status, "completed");
  assert.equal(t.service.running, false);
  assert.equal(t.service.status().nextRunAt, "2026-11-19T12:00:00.000Z");
  await t.service.tick();
  assert.equal(t.extracts, 2);
  assert.equal(t.service.running, false);
});

test("scheduler survives a failure to save its error alert", async (t) => {
  t.mock.method(console, "error", () => {});
  const fixture = setup();
  const { service, options } = fixture;
  await service.init();
  const getSettings = options.repository.getSettings;
  options.repository.getSettings = async () => {
    throw Error("database disconnected");
  };
  options.repository.alert = async () => {
    throw Error("alert insert failed");
  };
  await service.tick();
  assert.equal(console.error.mock.callCount(), 2);
  assert.equal(fixture.extracts, 0);
  options.repository.getSettings = getSettings;
  await service.tick();
  await service.task;
  assert.equal(fixture.extracts, 2);
  assert.equal(service.status().status, "completed");
});

test("photo refresh targets incomplete components and only patches evidence", async () => {
  const t = setup();
  const old = {
    id: "bundle",
    province: "เชียงใหม่",
    district: "อำเภอเมืองเชียงใหม่",
    price: 100,
    user: { comment: "keep" },
    parcels: [{ deed: "1", latitude: 18.8 }],
    error: "อ่านวันประมูลไม่ได้ · ภาพประกาศยังโหลดไม่ครบ (2/3 รูป)",
    assetComponents: [
      {
        componentKey: "a",
        screenshotUrl: "/evidence/a.png",
        evidenceReady: true,
        evidenceImages: { photos: { total: 1, loaded: 1 } },
      },
      {
        componentKey: "b",
        screenshotUrl: "/evidence/b.png",
        evidenceReady: false,
      },
    ],
  };
  t.records.set(old.id, old);
  t.options.source.prepareScope = async (scope) =>
    assert.equal(scope.districtCode, "5001");
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  t.options.source.extract = async (job) => {
    assert.equal(job.targetId, old.id);
    assert.deepEqual([...job.targetKeys], ["b"]);
    await wait;
    job.properties = [
      {
        componentKey: "b",
        price: 999,
        evidenceReady: true,
        screenshotUrl: "/evidence/new.png",
      },
    ];
  };
  const refreshing = t.service.refreshPhotos(old.id);
  await assert.rejects(t.service.start(), /รีเฟรชรูป/);
  release();
  const result = await refreshing;
  assert.equal(result.complete, true);
  assert.equal(
    result.property.assetComponents[1].screenshotUrl,
    "/evidence/new.png",
  );
  assert.deepEqual(result.property.assetComponents[0], old.assetComponents[0]);
  assert.deepEqual(result.property.parcels, old.parcels);
  assert.deepEqual(result.property.user, old.user);
  assert.equal(result.property.price, 100);
  assert.equal(result.property.error, "อ่านวันประมูลไม่ได้");
});

test("an incomplete manual photo refresh keeps a precise warning until the same evidence is repaired", async () => {
  const t = setup(),
    old = {
      id: "photo",
      province: "เชียงใหม่",
      district: "เมืองเชียงใหม่",
      price: 100,
      user: { hidden: true, comment: "keep" },
      parcels: [{ deed: "1" }],
      error: "อ่านวันประมูลไม่ได้",
      componentKey: "one",
      evidenceReady: false,
      screenshotUrl: "/evidence/old.png",
    };
  t.records.set(old.id, old);
  let ready = false;
  t.options.source.extract = async (job) => {
    job.properties = [
      {
        componentKey: "one",
        screenshotUrl: old.screenshotUrl,
        evidenceReady: ready,
        evidenceImages: {
          ready,
          photos: { total: 1, loaded: ready ? 1 : 0 },
          photoChecks: {
            attempts: 1,
            recovered: [],
            failures: ready
              ? []
              : [
                  {
                    url: "https://asset.led.go.th/PPKPicture/one.jpg",
                    kind: "error_page",
                    status: 200,
                  },
                ],
          },
        },
      },
    ];
  };
  const partial = await t.service.refreshPhotos(old.id);
  assert.equal(partial.complete, false);
  assert.match(partial.property.error, /Error Pages/);
  assert.match(partial.property.error, /อ่านวันประมูลไม่ได้/);
  assert.deepEqual(partial.property.user, old.user);
  assert.deepEqual(partial.property.parcels, old.parcels);
  ready = true;
  const repaired = await t.service.refreshPhotos(old.id);
  assert.equal(repaired.complete, true);
  assert.equal(repaired.property.error, "อ่านวันประมูลไม่ได้");
});
test("daily quota pauses the parcel queue for 302 minutes and resumes after restart without duplicating source retrieval", async () => {
  let now = new Date("2026-11-12T12:00:00Z"),
    limited = true,
    calls = 0;
  const t = setup(
    false,
    false,
    {
      locate: async (p, deed) => {
        calls++;
        if (limited) throw new SourceRateLimitError("เกินจำกัด 20 /วัน");
        return {
          deed,
          status: "located",
          latitude: 18.8,
          longitude: 98.9,
          mapEvidenceUrl: "/evidence/map.png",
          backgroundReady: true,
        };
      },
    },
    () => now,
  );
  t.states.sync_runtime = {
    status: "completed",
    nextRunAt: "2026-11-19T12:00:00.000Z",
  };
  t.records.set("a", { id: "a", deed: "1", parcels: [], status: "pending" });
  t.records.set("b", { id: "b", deed: "2", parcels: [], status: "pending" });
  await t.service.init();
  await t.service.start(true);
  await t.service.task;
  assert.equal(calls, 1);
  assert.equal(t.service.status().status, "waiting_limit");
  assert.equal(t.service.status().geoRetryAt, "2026-11-12T17:02:00.000Z");
  assert.equal(t.records.get("a").parcels.length, 0);
  await assert.rejects(t.service.start(true), /รอโควตา/);
  await t.service.tick();
  assert.equal(calls, 1);
  const restarted = createSyncService(t.options);
  await restarted.init();
  assert.equal(restarted.status().status, "waiting_limit");
  now = new Date("2026-11-12T17:02:00Z");
  limited = false;
  await restarted.tick();
  await restarted.task;
  assert.equal(calls, 3);
  assert.equal(t.extracts, 0);
  assert.equal(restarted.status().geoRetryAt, null);
  assert.equal(restarted.status().status, "completed");
  assert.equal(restarted.status().nextRunAt, "2026-11-19T12:00:00.000Z");
});
test("verified exact parcels are reused across listings without spending another source query", async () => {
  let calls = 0;
  const t = setup(false, false, {
    locate: async () => {
      calls++;
      throw Error("must reuse evidence");
    },
  });
  const geography = {
    province: "เชียงใหม่",
    district: "เมืองเชียงใหม่",
    subdistrict: "สุเทพ",
  };
  t.records.set("known", {
    id: "known",
    ...geography,
    deed: "1",
    status: "located",
    parcels: [
      {
        deed: "1",
        status: "located",
        latitude: 18.8,
        longitude: 98.9,
        mapEvidenceUrl: "/evidence/map.png",
        backgroundReady: true,
      },
    ],
  });
  t.records.set("new", {
    id: "new",
    ...geography,
    deed: "1",
    status: "pending",
    parcels: [],
  });
  await t.service.start(true);
  await t.service.task;
  assert.equal(calls, 0);
  assert.equal(t.records.get("new").status, "located");
  assert.equal(
    t.records.get("new").parcels[0].mapEvidenceUrl,
    "/evidence/map.png",
  );
});
test("cancellation releases an automatic sync and prevents overlapping runs", async () => {
  const t = setup(false, true);
  await t.service.start();
  await waitFor(t.service, "extracting");
  await assert.rejects(t.service.start(), /กำลัง/);
  t.service.cancel();
  await t.service.task;
  assert.equal(t.service.status().status, "cancelled");
});
test("source errors persist an alert and incomplete status", async () => {
  const t = setup(true);
  await t.service.start();
  await t.service.task;
  assert.equal(t.service.status().status, "partial");
  assert.deepEqual(t.messages, ["source changed"]);
});

test("stopping announcement sync preserves an active LandsMaps cooldown", async () => {
  const t = setup(false, true);
  const cooldown = "2026-11-12T17:02:00.000Z";
  t.states.sync_runtime = { status: "waiting_limit", geoRetryAt: cooldown };
  await t.service.init();
  await t.service.start();
  await waitFor(t.service, "extracting");
  t.service.cancel();
  await t.service.task;
  assert.equal(t.states.sync_runtime.geoRetryAt, cooldown);
  await assert.rejects(t.service.start(true), /รอโควตา/);
});

test("daily parcel retry keeps verified coordinates and evidence after a failed refresh", async () => {
  let now = new Date("2026-11-12T12:00:00Z");
  const calls = [];
  const t = setup(
    false,
    false,
    {
      locate: async (p, deed) => {
        calls.push(deed);
        return {
          deed,
          status: "not_found",
          latitude: null,
          longitude: null,
          note: "ไม่พบแปลง",
        };
      },
    },
    () => now,
  );
  t.states.sync_runtime = {
    status: "completed",
    nextRunAt: "2026-11-19T12:00:00Z",
  };
  const original = {
    deed: "1",
    status: "located",
    latitude: 18.8,
    longitude: 98.9,
    evidenceUrl: "/evidence/old.png",
    backgroundReady: false,
    lookupDay: "2026-11-11",
  };
  t.records.set("verified", { id: "verified", deed: "1", parcels: [original] });
  t.records.set("untried", { id: "untried", deed: "2", parcels: [] });
  await t.service.init();
  await t.service.tick();
  await t.service.task;
  assert.deepEqual(calls, ["2", "1"]);
  assert.deepEqual(t.records.get("verified").parcels[0], {
    ...original,
    lookupDay: "2026-11-12",
    lookupWarning: "ไม่พบแปลง",
  });
  assert.equal(t.records.get("verified").status, "needs_review");
  assert.equal(t.extracts, 0);
  const restarted = createSyncService(t.options);
  await restarted.init();
  await restarted.tick();
  assert.equal(calls.length, 2);
  now = new Date("2026-11-13T12:00:00Z");
  await restarted.tick();
  await restarted.task;
  assert.equal(calls.length, 4);
  assert.equal(t.extracts, 0);
});

test("saving a selected scope immediately starts sync even if recurring runs are disabled", async () => {
  const t = setup();
  const policies = [];
  const extract = t.options.source.extract;
  t.options.source.extract = async (job, ...args) => {
    policies.push(job.duplicatePolicy);
    await extract(job, ...args);
  };
  await t.service.settings({
    ...settings,
    enabled: false,
    duplicatePolicy: "refresh_all",
  });
  await t.service.task;
  assert.equal(t.extracts, 2);
  assert.deepEqual(policies, ["refresh_all", "refresh_all"]);
  await t.service.settings({ ...settings, enabled: false, scopes: [] });
  assert.equal(t.extracts, 2);
});
test("new deeds in an existing bundle are geocoded without repeating complete parcels", async () => {
  const seen = [];
  const t = setup(false, false, {
    locate: async (record, deed) => {
      seen.push([record.subdistrict, deed]);
      return {
        deed,
        status: "located",
        latitude: 18.8,
        longitude: 98.9,
        mapEvidenceUrl: "/evidence/new-map.png",
        backgroundReady: true,
      };
    },
  });
  t.records.set("bundle", {
    id: "bundle",
    deed: "1, 2",
    status: "pending",
    subdistrict: "first",
    assetComponents: [{ deed: "2", subdistrict: "second" }],
    parcels: [
      {
        deed: "1",
        status: "located",
        latitude: 18.8,
        longitude: 98.9,
        mapEvidenceUrl: "/evidence/old-map.png",
        backgroundReady: true,
      },
    ],
  });
  await t.service.start(true);
  await t.service.task;
  assert.deepEqual(seen, [["second", "2"]]);
  assert.equal(t.records.get("bundle").parcels.length, 2);
  assert.equal(t.records.get("bundle").status, "located");
});
