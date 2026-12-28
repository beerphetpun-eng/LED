import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import { createStableEntryWorkflow } from "../server/application/stable-entry-workflow.mjs";
import { createGitPortalPublisher } from "../server/infrastructure/stable-portal.mjs";
import { buildPortal } from "../scripts/build-portal.mjs";

test("stable entry publishes changed healthy destinations once and persists backoff/state through restart", async () => {
  let stored = {},
    url = "https://first-example.trycloudflare.com",
    now = new Date("2026-12-29T01:00:00Z"),
    failed = false;
  const published = [],
    checks = [];
  const options = {
    entryUrl: "https://fixture.github.io/land-radar/",
    repository: {
      getState: async () => structuredClone(stored),
      setState: async (_, s) => {
        stored = structuredClone(s);
      },
      recordCheck: async (c) => checks.push(c),
    },
    destination: {
      current: async () => url,
      verify: async () => {
        if (failed) throw Error("not ready");
      },
    },
    publisher: {
      publish: async (u) => {
        published.push(u);
        return { updatedAt: now.toISOString() };
      },
    },
    clock: () => now,
  };
  const w = createStableEntryWorkflow(options);
  await w.init();
  await Promise.all([w.tick(), w.tick()]);
  assert.equal(published.length, 1);
  await w.tick();
  assert.equal(published.length, 1);
  const restart = createStableEntryWorkflow(options);
  await restart.init();
  await restart.tick();
  assert.equal(published.length, 1);
  failed = true;
  url = "https://next-example.trycloudflare.com";
  await restart.tick();
  assert.match(restart.status().lastError, /not ready/);
  assert.equal(restart.status().publishedUrl, published[0]);
  assert.ok(checks.some((c) => c.message));
  const again = createStableEntryWorkflow(options);
  await again.init();
  failed = false;
  await again.tick();
  assert.equal(published.length, 1);
  now = new Date(now.getTime() + 61000);
  await again.tick();
  assert.equal(published.length, 2);
  assert.equal(again.status().lastError, null);
  again.pauseSchedule();
  url = "https://ignored-example.trycloudflare.com";
  await again.tick();
  assert.equal(published.length, 2);
  await again.stop();
});

test("Git routing updates preserve remote assets and local staged work without mutable index/ref resets", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-portal-git-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const remote = path.join(dir, "remote"),
    local = path.join(dir, "local");
  await mkdir(local);
  const git = (args, cwd = local) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  git(["init", "--bare", remote]);
  git(["init", "-b", "main"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "user.email", "fixture@example.test"]);
  await writeFile(
    path.join(local, "current.json"),
    JSON.stringify({
      version: 1,
      url: "https://first-example.trycloudflare.com",
      updatedAt: "2026-12-29T01:00:00Z",
    }),
  );
  await writeFile(path.join(local, "index.html"), "unchanged portal");
  git(["add", "."]);
  git(["commit", "-m", "feat(portal): fixture"]);
  git(["remote", "add", "origin", remote]);
  git(["push", "origin", "main"]);
  await writeFile(
    path.join(local, "private-local.txt"),
    "local work must never publish",
  );
  git(["add", "private-local.txt"]);
  const before = git(["status", "--porcelain"]);
  const publisher = createGitPortalPublisher({
    directory: local,
    owner: "fixture",
  });
  const result = await publisher.publish(
    "https://next-example.trycloudflare.com",
  );
  assert.equal(result.url, "https://next-example.trycloudflare.com");
  assert.equal(git(["status", "--porcelain"]), before);
  assert.equal(
    git(["--git-dir", remote, "show", "refs/heads/main:index.html"]),
    "unchanged portal",
  );
  assert.throws(() =>
    git(["--git-dir", remote, "show", "refs/heads/main:private-local.txt"]),
  );
  const head = git(["ls-remote", "origin", "refs/heads/main"]);
  await publisher.publish(result.url);
  assert.equal(git(["ls-remote", "origin", "refs/heads/main"]), head);
  await assert.rejects(publisher.publish("https://evil.test"), /ไม่อนุญาต/);
});

test("fixed portal handles offline recovery/destination changes and keeps writes on the child app origin", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-portal-ui-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildPortal(dir, { owner: "fixture", repo: "land-radar" });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  let url = "https://first-example.trycloudflare.com",
    stamp = "2026-12-29T01:00:00Z",
    healthy = false;
  const writes = [];
  await context.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "fixture.github.io") {
      const name = u.pathname.split("/").pop() || "index.html";
      const body = await readFile(path.join(dir, name));
      return route.fulfill({
        body,
        contentType: name.endsWith(".mjs")
          ? "text/javascript"
          : name.endsWith(".css")
            ? "text/css"
            : name.endsWith(".json")
              ? "application/json"
              : "text/html",
      });
    }
    if (u.hostname === "raw.githubusercontent.com")
      return route.fulfill({
        json: { url, updatedAt: stamp },
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (u.hostname.endsWith(".trycloudflare.com")) {
      if (u.pathname === "/api/health")
        return route.fulfill({
          status: healthy ? 200 : 503,
          json: { status: "ok", source: "LED + LandsMaps" },
        });
      if (u.pathname === "/handshake.mjs")
        return route.fulfill({
          contentType: "text/javascript",
          body: await readFile(
            new URL("../client/src/portal-handshake.ts", import.meta.url),
            "utf8",
          ),
        });
      if (u.pathname === "/api/notes") {
        writes.push(route.request().headers().origin);
        return route.fulfill({ json: { saved: true } });
      }
      return route.fulfill({
        contentType: "text/html",
        body: `<script type="module">import {installPortalHandshake} from '/handshake.mjs';installPortalHandshake();document.querySelector('button').onclick=()=>fetch('/api/notes',{method:'POST',headers:{'X-Land-Radar':'1'}});</script><button>save fixture</button>`,
      });
    }
    return route.abort();
  });
  const page = await context.newPage();
  await page.clock.install();
  await page.goto("https://fixture.github.io/land-radar/");
  assert.equal(await page.locator("body").getAttribute("class"), null);
  healthy = true;
  await page.clock.fastForward(2200);
  await page.waitForFunction(() => document.body.classList.contains("ready"));
  assert.equal(page.url(), "https://fixture.github.io/land-radar/");
  await page
    .frameLocator("#app")
    .getByRole("button", { name: "save fixture" })
    .click();
  await page.waitForTimeout(30);
  assert.equal(writes[0], "https://first-example.trycloudflare.com");
  url = "https://next-example.trycloudflare.com";
  stamp = "2026-12-29T02:00:00Z";
  await page.clock.fastForward(31000);
  await page.waitForFunction(() =>
    document.querySelector("iframe").src.startsWith("https://next-example"),
  );
  await page.waitForFunction(() => document.body.classList.contains("ready"));
  assert.equal(page.url(), "https://fixture.github.io/land-radar/");
  await page
    .frameLocator("#app")
    .getByRole("button", { name: "save fixture" })
    .click();
  await page.waitForTimeout(30);
  assert.equal(writes[1], "https://next-example.trycloudflare.com");
  url = "javascript:alert(1)";
  stamp = "2026-12-29T03:00:00Z";
  await page.clock.fastForward(31000);
  assert.match(
    await page.locator("iframe").getAttribute("src"),
    /^https:\/\/next-example/,
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
});
