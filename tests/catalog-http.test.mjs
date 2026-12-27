import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { get, request } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createCatalogHttp } from "../server/presentation/catalog-http.mjs";
import { FacebookBusyError } from "../server/domain/errors.mjs";

function send(url, headers, method = "GET", body) {
  return new Promise((resolve, reject) => {
    request(url, { headers, method }, async (response) => {
      try {
        const chunks = [];
        for await (const bytes of response) chunks.push(bytes);
        resolve(
          new Response(Buffer.concat(chunks), {
            status: response.statusCode,
            headers: response.headers,
          }),
        );
      } catch (error) {
        reject(error);
      }
    })
      .on("error", reject)
      .end(body);
  });
}

test("sync status exposes daily official progress and the current public link without starting work", async (t) => {
  let statusCalls = 0;
  const app = createCatalogHttp({
    repository: {
      getSettings: async () => ({}),
      alerts: async () => [],
      getState: async () => null,
    },
    sync: { status: () => ({ running: false }) },
    facebook: { status: async () => ({ running: false }) },
    officialReports: {
      status: () => {
        statusCalls++;
        return {
          enabled: true,
          running: false,
          pendingProperties: 3,
          failedProperties: 1,
        };
      },
    },
    hosting: {
      status: async () => ({
        publicUrl: "https://current-example.trycloudflare.com",
        temporary: true,
      }),
    },
    root: tmpdir(),
    evidencePath: tmpdir(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const response = await send(
    `http://127.0.0.1:${server.address().port}/api/sync`,
    {},
  );
  assert.equal(response.status, 200);
  const value = await response.json();
  assert.equal(value.officialReports.pendingProperties, 3);
  assert.equal(value.officialReports.failedProperties, 1);
  assert.equal(
    value.hosting.publicUrl,
    "https://current-example.trycloudflare.com",
  );
  assert.equal(statusCalls, 1);
});

test("Facebook date mapping is an explicit background action with validated dates", async (t) => {
  const dates = [];
  const app = createCatalogHttp({
    repository: { alert: async () => {} },
    facebook: {
      map: async (date) => {
        dates.push(date);
        return { running: true, activePhase: "mapping", activeDate: date };
      },
    },
    sync: {},
    root: tmpdir(),
    evidencePath: tmpdir(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (date) => {
    const body = JSON.stringify({ date });
    return send(
      base + "/api/facebook/library/map",
      {
        "X-Land-Radar": "1",
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
      "POST",
      body,
    );
  };
  const accepted = await post("2026-11-05");
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).running, true);
  assert.equal((await post("2026-02-30")).status, 400);
  assert.equal((await post({})).status, 400);
  assert.deepEqual(dates, ["2026-11-05"]);
});

test("Facebook stage actions accept only the two explicit kinds and retain existing same-origin write protection", async (t) => {
  const calls = [];
  const app = createCatalogHttp({
    repository: { alert: async () => {} },
    facebook: {
      start: async (date, kind) => {
        calls.push(["sync", date, kind]);
        return { running: true };
      },
      map: async (date, kind) => {
        calls.push(["map", date, kind]);
        return { running: true };
      },
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/facebook/library`;
  const submit = (route, kind, headers = {}) =>
    fetch(base + route, {
      method: "POST",
      headers: {
        "X-Land-Radar": "1",
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ date: "2026-12-24", kind }),
    });
  assert.equal((await submit("/refresh", "announcement")).status, 202);
  assert.equal((await submit("/map", "result")).status, 202);
  assert.deepEqual(calls, [
    ["sync", "2026-12-24", "announcement"],
    ["map", "2026-12-24", "result"],
  ]);
  for (const kind of ["wrong", [], {}, 1])
    for (const route of ["/refresh", "/map"])
      assert.equal((await submit(route, kind)).status, 400);
  assert.equal(
    (await submit("/refresh", "result", { Origin: "https://evil.example" }))
      .status,
    403,
  );
  assert.equal(calls.length, 2);
});

test("busy Facebook requests return a visible conflict without adding a false source-failure alert", async (t) => {
  const alerts = [];
  const app = createCatalogHttp({
    repository: { alert: async (value) => alerts.push(value) },
    facebook: {
      start: async () => {
        throw new FacebookBusyError();
      },
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/facebook/library/refresh`,
    {
      method: "POST",
      headers: { "X-Land-Radar": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-12-24", kind: "result" }),
    },
  );
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /กำลังทำงาน/);
  assert.deepEqual(alerts, []);
});

test("new Quick Tunnel hostnames serve the full app and same-origin edits without reconfiguration", async (t) => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "land-radar-quick-tunnel-"),
  );
  t.after(async () => {
    assert(
      path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep),
    );
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(path.join(directory, "wwwroot"));
  await writeFile(
    path.join(directory, "wwwroot", "index.html"),
    "<main>Land Radar</main>",
  );
  await writeFile(path.join(directory, "evidence.txt"), "controlled evidence");
  const id = "a".repeat(32),
    property = { id, user: { comment: "saved note", stars: 3 } };
  let starts = 0;
  const app = createCatalogHttp({
    repository: {
      getProperty: async () => property,
      updateUser: async (propertyId, patch) => {
        assert.equal(propertyId, id);
        Object.assign(property.user, patch);
        return property;
      },
    },
    facebook: { forProperty: async () => ({ posts: [] }) },
    sync: {
      start: async () => ({ started: ++starts }),
      settings: async (settings) => settings,
      retention: async (retention) => ({ retention }),
    },
    root: directory,
    evidencePath: directory,
    remoteAccess: { requirePassword: false, allowQuickTunnels: true },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [index, host] of [
    "first-session.trycloudflare.com",
    "new-session.trycloudflare.com",
  ].entries()) {
    const proxy = {
      Host: host,
      "CF-Ray": "0123456789abcdef-BKK",
      "CF-Connecting-IP": "203.0.113.4",
    };
    assert.equal((await send(base + "/", proxy)).status, 200);
    assert.equal(
      await (await send(base + "/evidence/evidence.txt", proxy)).text(),
      "controlled evidence",
    );
    const detail = await send(base + "/api/properties/" + id, proxy);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).user.comment, "saved note");
    const headers = {
      ...proxy,
      Origin: "https://" + host,
      "X-Land-Radar": "1",
    };
    const body = JSON.stringify({ stars: index + 4 });
    const saved = await send(
      base + "/api/properties/" + id + "/user",
      {
        ...headers,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
      "PATCH",
      body,
    );
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).user.stars, index + 4);
    assert.deepEqual(
      await (await send(base + "/api/sync/start", headers, "POST")).json(),
      { started: index + 1 },
    );
    for (const route of ["settings", "retention"]) {
      const payload = JSON.stringify({ retention: { protected: true } });
      assert.equal(
        (
          await send(
            base + "/api/sync/" + route,
            {
              ...headers,
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            },
            "PUT",
            payload,
          )
        ).status,
        200,
      );
    }
    for (const extra of [
      { Origin: "https://other-session.trycloudflare.com" },
      { Origin: "http://" + host },
      { Origin: "null" },
      { Origin: "" },
      { "X-Land-Radar": "" },
    ])
      assert.equal(
        (await send(base + "/api/sync/start", { ...headers, ...extra }, "POST"))
          .status,
        403,
      );
  }
  assert.equal(starts, 2, "rejected origins never reach sync");
});

test("Quick Tunnel access is opt-in and rejects unrelated domains or missing proxy headers", async (t) => {
  const app = createCatalogHttp({
    repository: { health: async () => {} },
    root: process.cwd(),
    evidencePath: process.cwd(),
    remoteAccess: {
      hostname: "fixed.example.test",
      requirePassword: false,
      allowQuickTunnels: true,
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/health`;
  const headers = {
    Host: "current-session.trycloudflare.com",
    "CF-Ray": "0123456789abcdef-BKK",
    "CF-Connecting-IP": "203.0.113.4",
  };
  assert.equal((await send(url, headers)).status, 200);
  assert.equal(
    (
      await send(url, {
        ...headers,
        Host: "current-session.trycloudflare.com:443",
      })
    ).status,
    200,
  );
  for (const Host of [
    "evil.example.test",
    "session.trycloudflare.com.evil.test",
    "nested.session.trycloudflare.com",
    "trycloudflare.com",
    "-session.trycloudflare.com",
    "session.trycloudflare.com:5080",
  ])
    assert.equal((await send(url, { ...headers, Host })).status, 403);
  for (const changed of [
    { "CF-Ray": "" },
    { "CF-Connecting-IP": "" },
    { "CF-Connecting-IP": "invalid" },
    { Host: "localhost" },
    { Host: "evil.example.test", "X-Forwarded-Host": headers.Host },
  ])
    assert.equal((await send(url, { ...headers, ...changed })).status, 403);
  assert.equal((await send(url, { Host: headers.Host })).status, 403);
  assert.equal((await send(url, { Host: "fixed.example.test" })).status, 200);
});

test("Quick Tunnel hostname changes preserve configured password authentication", async (t) => {
  const password = "example-remote-password-for-test";
  const app = createCatalogHttp({
    repository: { health: async () => {} },
    root: process.cwd(),
    evidencePath: process.cwd(),
    remoteAccess: { allowQuickTunnels: true, password },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/health`;
  const headers = {
    Host: "another-session.trycloudflare.com",
    "CF-Ray": "0123456789abcdef-BKK",
    "CF-Connecting-IP": "2001:db8::1",
  };
  assert.equal((await send(url, headers)).status, 401);
  assert.equal(
    (await send(url, { ...headers, Authorization: "Basic bad" })).status,
    401,
  );
  assert.equal(
    (
      await send(url, {
        ...headers,
        Authorization:
          "Basic " + Buffer.from("landradar:" + password).toString("base64"),
      })
    ).status,
    200,
  );
});

test("the full case review is read-only and uses the dedicated review use case", async (t) => {
  let calls = 0;
  const report = { version: 4, summary: { total: 2, matched: 1 }, items: [] };
  const app = createCatalogHttp({
    repository: {},
    caseReview: async () => {
      calls++;
      return report;
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/facebook/cases/review`,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), report);
  assert.equal(calls, 1);
  assert.match(response.headers.get("cache-control"), /no-store/);
});

test("expiry settings have an independent guarded endpoint", async (t) => {
  const received = [];
  const app = createCatalogHttp({
    repository: {},
    sync: {
      retention: async (value) => {
        received.push(value);
        return { retention: value };
      },
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/sync/retention`;
  const body = JSON.stringify({ retention: "bookmarked" });
  const denied = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(denied.status, 403);
  assert.deepEqual(received, []);
  const saved = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Land-Radar": "1" },
    body,
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { retention: "bookmarked" });
  assert.deepEqual(received, ["bookmarked"]);
});

test("database outages preserve server identity and malformed JSON stays out of alerts", async (t) => {
  const messages = [];
  const app = createCatalogHttp({
    repository: {
      health: async () => {
        throw Error("connection refused");
      },
      alert: async (message) => messages.push(message),
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  const nonLocalHost = await new Promise((resolve, reject) => {
    get(url + "/api/health", { headers: { Host: "example.invalid" } }, (r) => {
      r.resume();
      resolve(r.statusCode);
    }).on("error", reject);
  });
  assert.equal(nonLocalHost, 403);
  const health = await fetch(url + "/api/health");
  assert.equal(health.status, 503);
  const healthBody = await health.json();
  assert.equal(healthBody.source, "LED + LandsMaps");
  assert.equal(healthBody.capabilities.facebookAlbumCoverage, true);
  assert.equal(healthBody.capabilities.facebookPublicExactDates, true);
  assert.equal(healthBody.capabilities.facebookAuctionSchedule, true);
  const malformed = await fetch(url + "/api/sync/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Land-Radar": "1" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error, "ข้อมูล JSON ไม่ถูกต้อง");
  assert.deepEqual(messages, []);
});

test("property reads use shared Facebook albums without starting source retrieval", async (t) => {
  const property = { id: "a".repeat(32) };
  let sharedReads = 0,
    refreshes = 0;
  const app = createCatalogHttp({
    repository: { getProperty: async () => property },
    facebook: {
      forProperty: async (p) => {
        assert.equal(p.id, property.id);
        sharedReads++;
        return { posts: [{ images: [{ url: "/evidence/fb-1-shared.jpg" }] }] };
      },
      start: async () => {
        refreshes++;
        return { photos: 1 };
      },
      library: async () => ({ groups: [{ date: "2026-11-05" }] }),
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const detail = await fetch(`${base}/properties/${property.id}`);
  assert.equal(
    (await detail.json()).facebook.posts[0].images[0].url,
    "/evidence/fb-1-shared.jpg",
  );
  const headers = { "X-Land-Radar": "1" };
  const legacy = await fetch(`${base}/properties/${property.id}/facebook`, {
    method: "POST",
    headers,
  });
  assert.equal(legacy.status, 200);
  assert.equal(sharedReads, 2);
  assert.equal(refreshes, 0);
  const refreshed = await fetch(`${base}/facebook/library/refresh`, {
    method: "POST",
    headers,
  });
  assert.deepEqual(await refreshed.json(), { photos: 1 });
  assert.equal(refreshed.status, 202);
  assert.equal(refreshes, 1);
  const library = await fetch(base + "/facebook/library");
  assert.deepEqual((await library.json()).groups, [{ date: "2026-11-05" }]);
  const invalid = await fetch(base + "/facebook/library/refresh", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-02-30" }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(refreshes, 1);
});

test("explicit property Facebook refresh submits the stored property to the shared workflow with existing write guards", async (t) => {
  const property = {
    id: "a".repeat(32),
    auctionDates: ["24/12/2569", "14/01/2570"],
  };
  const calls = [];
  const app = createCatalogHttp({
    repository: {
      getProperty: async (id) => (id === property.id ? property : null),
      alert: async () => {},
    },
    facebook: {
      startProperty: async (p) => {
        calls.push(p);
        return { running: true, targetDates: ["2026-12-24", "2027-01-14"] };
      },
    },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}/api/properties/${property.id}/facebook/refresh`;
  assert.equal((await fetch(url, { method: "POST" })).status, 403);
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { "X-Land-Radar": "1", Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
  assert.equal(calls.length, 0);
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Land-Radar": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2020-01-01" }),
  });
  assert.equal(response.status, 202);
  assert.deepEqual((await response.json()).targetDates, [
    "2026-12-24",
    "2027-01-14",
  ]);
  assert.deepEqual(calls, [property]);
  assert.equal(
    (
      await fetch(url.replace(property.id, "b".repeat(32)), {
        method: "POST",
        headers: { "X-Land-Radar": "1" },
      })
    ).status,
    404,
  );
  assert.equal(calls.length, 1);
});

test("the configured remote host requires credentials for the app, data and evidence", async (t) => {
  const hostname = "land-radar.example.test";
  const password = "example-remote-password-for-test";
  const authorization =
    "Basic " + Buffer.from("landradar:" + password).toString("base64");
  let starts = 0;
  const app = createCatalogHttp({
    repository: { health: async () => {} },
    sync: { start: async () => ({ started: ++starts }) },
    root: process.cwd(),
    evidencePath: process.cwd(),
    remoteAccess: { hostname, password },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const route of ["/", "/api/health", "/evidence/photo.jpg"]) {
    const response = await send(base + route, { Host: hostname });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate"), /^Basic /);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  for (const headers of [
    { Host: "other.example.test", Authorization: authorization },
    {
      Host: "unconfigured.trycloudflare.com",
      Authorization: authorization,
      "CF-Ray": "0123456789abcdef-BKK",
      "CF-Connecting-IP": "203.0.113.4",
    },
    { "CF-Ray": "test", Host: "localhost" },
  ]) {
    assert.equal((await send(base + "/api/health", headers)).status, 403);
  }
  assert.equal((await fetch(base + "/api/health")).status, 200);

  const headers = { Host: hostname, Authorization: authorization };
  assert.equal((await send(base + "/api/health", headers)).status, 200);
  const start = (extraHeaders) =>
    send(base + "/api/sync/start", { ...headers, ...extraHeaders }, "POST");
  assert.equal((await start({ Origin: "https://" + hostname })).status, 403);
  assert.equal(
    (
      await start({
        Origin: "https://other.example.test",
        "X-Land-Radar": "1",
      })
    ).status,
    403,
  );
  const started = await start({
    Origin: "https://" + hostname,
    "X-Land-Radar": "1",
  });
  assert.deepEqual(await started.json(), { started: 1 });
});

test("passwordless remote sessions use the same notes, edits and sync routes as local sessions", async (t) => {
  const hostname = "land-radar.example.test";
  const id = "a".repeat(32);
  const property = { id, user: { comment: "existing note", stars: 4 } };
  const app = createCatalogHttp({
    repository: {
      getProperty: async () => property,
      updateUser: async (propertyId, patch) => {
        assert.equal(propertyId, id);
        Object.assign(property.user, patch);
        return property;
      },
    },
    facebook: { forProperty: async () => ({ posts: [] }) },
    sync: { start: async () => ({ started: true }) },
    root: process.cwd(),
    evidencePath: process.cwd(),
    remoteAccess: { hostname, requirePassword: false },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const url = `${base}/properties/${id}`;
  const detail = await send(url, { Host: hostname });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("www-authenticate"), null);
  assert.equal((await detail.json()).user.comment, "existing note");

  const headers = {
    Host: hostname,
    Origin: "https://" + hostname,
    "X-Land-Radar": "1",
  };
  const patch = JSON.stringify({ stars: 5 });
  const saved = await send(
    url + "/user",
    {
      ...headers,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(patch),
    },
    "PATCH",
    patch,
  );
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).user.stars, 5);

  const sync = base + "/sync/start";
  assert.equal((await send(sync, { Host: hostname }, "POST")).status, 403);
  assert.equal(
    (
      await send(
        sync,
        { ...headers, Origin: "https://other.example.test" },
        "POST",
      )
    ).status,
    403,
  );
  assert.deepEqual(await (await send(sync, headers, "POST")).json(), {
    started: true,
  });
});
