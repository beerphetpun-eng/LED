import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { loadManagementToken } from "../server/infrastructure/management-token.mjs";
import { createMaintenanceService } from "../server/application/maintenance-service.mjs";
import { createCatalogHttp } from "../server/presentation/catalog-http.mjs";
import { restartServer } from "../scripts/restart-server.mjs";
import { superviseServer } from "../scripts/supervise-server.mjs";
const token = "a".repeat(64);
async function temporary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-management-"));
  t.after(async () => {
    assert(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test("local management token is atomically published, stable across concurrent loads, and never silently replaces an invalid existing secret", async (t) => {
  const dir = await temporary(t),
    file = path.join(dir, "management-token");
  const tokens = await Promise.all(
    Array.from({ length: 8 }, () => loadManagementToken(pathToFileURL(file))),
  );
  assert.equal(new Set(tokens).size, 1);
  assert.match(tokens[0], /^[a-f0-9]{64}$/);
  assert.deepEqual(await readdir(dir), ["management-token"]);
  await writeFile(file, "invalid");
  await assert.rejects(loadManagementToken(file), /Invalid/);
  assert.equal(await readFile(file, "utf8"), "invalid");
});

test("restart management requires the local secret, rejects public tunnels/CSRF, waits for jobs, and gates new mutations after accepting one restart", async (t) => {
  let jobs = ["Facebook"],
    restarts = 0,
    starts = 0;
  const service = createMaintenanceService({
    instanceId: "original",
    supported: () => true,
    inspect: async () => jobs,
    restart: async () => {
      restarts++;
    },
  });
  const app = createCatalogHttp({
    repository: { health: async () => {}, alert: async () => {} },
    sync: {
      start: async () => {
        starts++;
      },
    },
    management: { service, token },
    remoteAccess: { allowQuickTunnels: true, requirePassword: false },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const headers = { "X-Land-Radar": "1", "X-Land-Radar-Management": token };
  const send = (route, method = "GET", extra = {}) =>
    new Promise((resolve, reject) => {
      const request = httpRequest(
        base + route,
        { method, headers: { ...headers, ...extra } },
        async (response) => {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          resolve({
            status: response.statusCode,
            json: async () => JSON.parse(Buffer.concat(chunks).toString()),
          });
        },
      );
      request.on("error", reject);
      request.end();
    });
  assert.equal((await fetch(base + "/maintenance")).status, 401);
  assert.equal((await fetch(base + "/maintenance?token=" + token)).status, 401);
  assert.equal(
    (
      await send("/maintenance", "GET", {
        "X-Land-Radar-Management": "b".repeat(64),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await send("/maintenance/restart", "POST", {
        Origin: "https://evil.example",
      })
    ).status,
    403,
  );
  const proxy = {
    Host: "management-proof.trycloudflare.com",
    "CF-Ray": "0123456789abcdef-BKK",
    "CF-Connecting-IP": "203.0.113.4",
  };
  assert.equal((await send("/health", "GET", proxy)).status, 200);
  assert.equal((await send("/maintenance", "GET", proxy)).status, 403);
  assert.equal(
    (
      await send("/maintenance/restart", "POST", {
        ...proxy,
        Origin: "https://management-proof.trycloudflare.com",
      })
    ).status,
    403,
  );
  const busy = await send("/maintenance/restart", "POST");
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, "busy");
  assert.equal(restarts, 0);
  jobs = [];
  const accepted = await send("/maintenance/restart", "POST");
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).restarting, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(restarts, 1);
  assert.equal((await send("/sync/start", "POST")).status, 503);
  assert.equal(starts, 0);
  assert.equal((await send("/maintenance/restart", "POST")).status, 202);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(restarts, 1);
  const status = await (await send("/maintenance")).json();
  assert.equal(status.instanceId, "original");
  assert.equal(JSON.stringify(status).includes(token), false);
});

test("a standalone server cannot accept a self-restart that has no supervisor to bring it back", async () => {
  let stopped = false;
  const service = createMaintenanceService({
    instanceId: "standalone",
    supported: () => false,
    inspect: async () => [],
    restart: async () => {
      stopped = true;
    },
  });
  await assert.rejects(
    service.request(),
    (error) => error.code === "unsupported",
  );
  await service.run();
  assert.equal(stopped, false);
});

test("pending saves block a restart and drain once without losing accounting on repeated completion", async () => {
  const service = createMaintenanceService({
    instanceId: "one",
    supported: () => true,
    inspect: async () => [],
    restart: async () => {},
  });
  const done = service.beginWrite();
  let drained = false;
  const wait = service.drainWrites().then(() => {
    drained = true;
  });
  await assert.rejects(service.request(), (error) => error.code === "busy");
  assert.equal(drained, false);
  done();
  done();
  await wait;
  assert.deepEqual((await service.status()).jobs, []);
});

test("a disconnected client does not end an in-flight save before its handler commits", async (t) => {
  let entered,
    release,
    note = "old";
  const started = new Promise((resolve) => {
      entered = resolve;
    }),
    pending = new Promise((resolve) => {
      release = resolve;
    });
  const service = createMaintenanceService({
    instanceId: "one",
    supported: () => true,
    inspect: async () => [],
    restart: async () => {},
  });
  const app = createCatalogHttp({
    repository: {
      alert: async () => {},
      updateUser: async (_id, body) => {
        entered();
        await pending;
        note = body.comment;
        return { comment: note };
      },
    },
    management: { service, token },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    release();
    server.closeAllConnections();
    server.close();
  });
  const body = JSON.stringify({ comment: "saved" });
  const request = httpRequest(
    `http://127.0.0.1:${server.address().port}/api/properties/${"a".repeat(32)}/user`,
    {
      method: "PATCH",
      headers: {
        "X-Land-Radar": "1",
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    },
  );
  request.on("error", () => {});
  request.end(body);
  await started;
  request.destroy();
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(service.request(), (error) => error.code === "busy");
  assert.equal(note, "old");
  release();
  await service.drainWrites();
  assert.equal(note, "saved");
});

test("an authenticated restart still runs if its client disconnects before the acceptance response", async (t) => {
  let entered,
    release,
    calls = 0,
    restarts = 0;
  const started = new Promise((resolve) => {
      entered = resolve;
    }),
    pending = new Promise((resolve) => {
      release = resolve;
    });
  const service = createMaintenanceService({
    instanceId: "one",
    supported: () => true,
    inspect: async () => {
      if (calls++ === 0) {
        entered();
        await pending;
      }
      return [];
    },
    restart: async () => {
      restarts++;
    },
  });
  const app = createCatalogHttp({
    repository: { alert: async () => {} },
    management: { service, token },
    root: process.cwd(),
    evidencePath: process.cwd(),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    release();
    server.closeAllConnections();
    server.close();
  });
  const request = httpRequest(
    `http://127.0.0.1:${server.address().port}/api/maintenance/restart`,
    {
      method: "POST",
      headers: { "X-Land-Radar": "1", "X-Land-Radar-Management": token },
    },
  );
  request.on("error", () => {});
  request.end();
  await started;
  request.destroy();
  await pause(10);
  release();
  for (let i = 0; i < 50 && !restarts; i++) await pause(10);
  assert.equal(restarts, 1);
});

test("the normal restart client waits without cancelling jobs and does not follow redirects or expose its secret", async () => {
  let time = 0,
    gets = 0,
    posts = 0;
  const logs = [];
  const result = await restartServer({
    token,
    timeoutMs: 100,
    pollMs: 1,
    now: () => time,
    sleep: async () => {
      time++;
    },
    log: (value) => logs.push(value),
    fetcher: async (url, options) => {
      assert.ok(url.startsWith("http://127.0.0.1:5080/api/maintenance"));
      assert.equal(options.redirect, "error");
      assert.equal(options.headers["X-Land-Radar-Management"], token);
      if (options.method === "POST") {
        posts++;
        return Response.json({ instanceId: "old", restarting: true });
      }
      gets++;
      return Response.json({
        instanceId: posts && gets > 4 ? "new" : "old",
        supported: true,
        restarting: Boolean(posts),
        jobs: gets < 3 ? ["Facebook"] : [],
        ...(posts && gets > 4 ? { restarting: false } : {}),
      });
    },
  });
  assert.equal(posts, 1);
  assert.equal(result.instanceId, "new");
  assert.equal(logs.join(" ").includes(token), false);
  for (const base of [
    "https://localhost",
    "http://example.com",
    "http://user:pass@127.0.0.1",
    "http://127.0.0.1/other",
  ])
    await assert.rejects(restartServer({ token, base }), /loopback/);
});

test("busy timeouts leave active work running and never submit a restart", async () => {
  let time = 0,
    posts = 0;
  await assert.rejects(
    restartServer({
      token,
      timeoutMs: 3,
      pollMs: 1,
      now: () => time,
      sleep: async () => {
        time++;
      },
      log: () => {},
      fetcher: async (_url, options) => {
        if (options.method === "POST") posts++;
        return Response.json({
          supported: true,
          jobs: ["sync"],
          instanceId: "old",
          restarting: false,
        });
      },
    }),
    /no restart was forced/,
  );
  assert.equal(posts, 0);
});

test("the real management route, normal CLI and supervisor restart their own synthetic worker and confirm a new instance without elevation", async (t) => {
  const dir = await temporary(t),
    entry = path.join(dir, "worker.mjs");
  const httpModule = new URL(
    "../server/presentation/catalog-http.mjs",
    import.meta.url,
  ).href;
  const serviceModule = new URL(
    "../server/application/maintenance-service.mjs",
    import.meta.url,
  ).href;
  await writeFile(
    entry,
    `import {readFileSync,writeFileSync,existsSync} from 'node:fs';
    import {createCatalogHttp} from ${JSON.stringify(httpModule)};
    import {createMaintenanceService} from ${JSON.stringify(serviceModule)};
    let server;
    const service=createMaintenanceService({instanceId:String(process.pid),supported:()=>Boolean(process.connected),inspect:async()=>[],restart:()=>new Promise(resolve=>server.close(()=>{resolve();process.exit(75)}))});
    const app=createCatalogHttp({repository:{alert:async()=>{}},management:{service,token:${JSON.stringify(token)}},root:process.cwd(),evidencePath:process.cwd()});
    const port=existsSync('port')?Number(readFileSync('port','utf8')):0;
    server=app.listen(port,'127.0.0.1',()=>writeFileSync('port',String(server.address().port)));
    process.on('message',message=>{if(message==='shutdown')server.close(()=>process.exit(0))});`,
  );
  const controller = new AbortController(),
    messages = [];
  const task = superviseServer(entry, {
    cwd: dir,
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    initialDelayMs: 5,
    log: (message) => messages.push(message),
  });
  try {
    let port;
    const deadline = Date.now() + 8000;
    while (!port && Date.now() < deadline) {
      port = await readFile(path.join(dir, "port"), "utf8")
        .then(Number)
        .catch(() => 0);
      if (!port) await pause(20);
    }
    assert.ok(port);
    const result = await restartServer({
      token,
      base: `http://127.0.0.1:${port}`,
      pollMs: 20,
      timeoutMs: 8000,
      log: () => {},
    });
    assert.ok(result.instanceId);
    assert.equal(
      messages.filter((m) => m.startsWith("Server started")).length,
      2,
    );
    assert.ok(messages.some((m) => m.startsWith("Server restart requested")));
  } finally {
    controller.abort();
    await task;
  }
});
