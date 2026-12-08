import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import { waitForEvidenceImages } from "../server/infrastructure/evidence-images.mjs";
import {
  evidenceIssue,
  nonEvidenceWarnings,
} from "../server/domain/evidence.mjs";

test("broken LED photos retry their exact public URL; HTML, invalid bytes and HTTP failures never become pictures", async () => {
  const browser = await chromium.launch();
  let server;
  try {
    const page = await browser.newPage();
    await page.setContent('<body style="background:green;margin:0"></body>');
    const valid = await page.screenshot({
        clip: { x: 0, y: 0, width: 600, height: 400 },
      }),
      counts = new Map();
    server = createServer((req, res) => {
      const url = new URL(req.url, "http://fixture");
      if (url.pathname === "/detail") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.end(
          `<img alt="ภาพทรัพย์ที่จะขาย" src="/PPKPicture/${url.searchParams.get("mode")}.png"><img alt="โลโก้" src="/logo.png">`,
        );
      }
      if (url.pathname === "/logo.png") {
        res.setHeader("Content-Type", "image/png");
        return res.end(valid);
      }
      const count = (counts.get(url.pathname) || 0) + 1;
      counts.set(url.pathname, count);
      const mode = url.pathname.split("/").at(-1).split(".")[0];
      if (mode === "recover" && count > 1) {
        res.setHeader("Content-Type", "image/png");
        return res.end(valid);
      }
      if (mode === "timeout" && count > 1) return;
      if (mode === "missing") res.statusCode = 404;
      if (mode === "denied") res.statusCode = 403;
      res.setHeader(
        "Content-Type",
        mode === "invalid" ? "image/png" : "text/html",
      );
      res.end(mode === "invalid" ? "not PNG bytes" : "Error Pages");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const check = async (mode, timeout = 5000) => {
      await page.goto(base + "/detail?mode=" + mode);
      return waitForEvidenceImages(page, new AbortController().signal, {
        timeout,
        settle: 10,
        requirePhoto: true,
      });
    };
    const recovered = await check("recover");
    assert.equal(recovered.ready, true, JSON.stringify(recovered));
    assert.deepEqual(recovered.photos, { total: 1, loaded: 1 });
    assert.deepEqual(recovered.photoChecks.recovered, [
      base + "/PPKPicture/recover.png",
    ]);
    assert.deepEqual(recovered.photoChecks.failures, []);
    assert.equal(counts.get("/PPKPicture/recover.png"), 2);
    assert.equal(
      await page.locator("img").first().getAttribute("src"),
      base + "/PPKPicture/recover.png",
    );
    for (const [mode, kind, status] of [
      ["unavailable", "error_page", 200],
      ["missing", "http_error", 404],
      ["denied", "http_error", 403],
      ["invalid", "invalid_image", 200],
    ]) {
      const started = Date.now(),
        result = await check(mode);
      assert.equal(result.ready, false);
      assert.equal(result.photos.loaded, 0);
      assert.equal(result.photoChecks.failures[0].kind, kind);
      assert.equal(result.photoChecks.failures[0].status, status);
      assert.equal(counts.get(`/PPKPicture/${mode}.png`), 2);
      assert(
        Date.now() - started < 4000,
        "a confirmed error response need not wait the full image timeout",
      );
    }
    const unavailable = await check("unavailable");
    assert.match(evidenceIssue(unavailable), /Error Pages.*HTTP 200/);
    const started = Date.now(),
      timed = await check("timeout", 300);
    assert.equal(timed.ready, false);
    assert.equal(timed.photoChecks.failures[0].kind, "retry_failed");
    assert(Date.now() - started < 2000);
    await page.route("https://other.invalid/**", (route) => route.abort());
    await page.setContent(
      '<img alt="ภาพทรัพย์" src="https://other.invalid/PPKPicture/different.png">',
    );
    const foreign = await waitForEvidenceImages(
      page,
      new AbortController().signal,
      { timeout: 100, settle: 10, requirePhoto: true },
    );
    assert.equal(foreign.ready, false);
    assert.equal(foreign.photoChecks.attempts, 0);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(waitForEvidenceImages(page, abort.signal));
  } finally {
    await browser.close();
    server?.closeAllConnections();
    await new Promise((resolve) =>
      server ? server.close(resolve) : resolve(),
    );
  }
});

test("capture diagnostics preserve unrelated warnings and clear only image errors after successful repair", () => {
  const imageError = evidenceIssue({
    photos: { total: 1, loaded: 0 },
    photoChecks: { failures: [{ kind: "error_page", status: 200 }] },
  });
  assert.match(imageError, /รูปถ่ายทรัพย์จากต้นทางยังตรวจได้ไม่ครบ/);
  assert.deepEqual(nonEvidenceWarnings("อ่านวันประมูลไม่ได้ · " + imageError), [
    "อ่านวันประมูลไม่ได้",
  ]);
  assert.equal(evidenceIssue({ ready: true }), null);
  assert.match(
    evidenceIssue({ photos: { total: 0, loaded: 0 } }),
    /ไม่พบรูปถ่ายทรัพย์ในประกาศ/,
  );
});
