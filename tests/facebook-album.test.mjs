import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import { downloadFacebookAlbum } from "../server/infrastructure/facebook-album.mjs";
import { facebookAlbumComplete } from "../server/domain/facebook-library.mjs";

test("unknown attachment counts still collect public photos; corrupt responses never become saved evidence", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-album-test-"));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(),
      page = await context.newPage();
    await page.setContent('<body style="margin:0;background:green"></body>');
    const valid = await page.screenshot({
      clip: { x: 0, y: 0, width: 600, height: 400 },
    });
    const photo = (id) =>
      `https://web.facebook.com/photo/?fbid=${id}&set=pcb.900`;
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname.endsWith(".fbcdn.net"))
        return route.fulfill({ contentType: "image/png", body: valid });
      await route.fulfill({
        contentType: "text/html",
        body: `<img width="600" height="400" src="https://scontent.example.fbcdn.net/${url.searchParams.get("fbid")}.png">`,
      });
    });
    let corrupt = false;
    const request = {
      get: async (src) => ({
        ok: () => true,
        headers: () => ({ "content-type": "image/png" }),
        body: async () =>
          corrupt && src.endsWith("/1.png")
            ? Buffer.from("invalid image")
            : valid,
      }),
    };
    const navigate = async (page, current, direction) => {
      const id = current.searchParams.get("fbid");
      if (direction === "previous" && id === "2") {
        await page.goto(photo("1"));
        return { advanced: true, loginRequired: false };
      }
      if (direction === "previous" || id === "2")
        return { advanced: false, loginRequired: false };
      await page.goto(photo("2"));
      return { advanced: true, loginRequired: false };
    };
    const candidate = { photoUrls: [photo("1")] },
      warnings = [];
    const result = await downloadFacebookAlbum({
      page,
      context: { request },
      candidate,
      priorImages: [],
      expectedPhotos: null,
      evidencePath: dir,
      warnings,
      navigate,
    });
    assert.deepEqual(
      result.images.map((i) => i.photoId),
      ["1", "2"],
    );
    assert.equal(
      facebookAlbumComplete({
        expectedPhotos: null,
        photoCountVerified: false,
        images: result.images,
      }),
      false,
    );
    assert.deepEqual(await readFile(path.join(dir, "fb-1-shared.png")), valid);
    const estimated = await downloadFacebookAlbum({
      page,
      context: { request },
      candidate: { photoUrls: [photo("2")] },
      priorImages: [],
      expectedPhotos: 1,
      evidencePath: dir,
      warnings: [],
      navigate,
    });
    assert.deepEqual(
      estimated.images.map((image) => image.photoId).sort(),
      ["1", "2"],
      "an unverified preview count must not truncate the album",
    );
    corrupt = true;
    const failedWarnings = [];
    const partial = await downloadFacebookAlbum({
      page,
      context: { request },
      candidate: { ...candidate, photoCountVerified: true },
      priorImages: [],
      expectedPhotos: 2,
      evidencePath: dir,
      warnings: failedWarnings,
      navigate,
    });
    assert.deepEqual(
      partial.images.map((i) => i.photoId),
      ["2"],
    );
    assert(failedWarnings.some((w) => w.includes("โหลดภาพ 1 ไม่สำเร็จ")));
    assert.deepEqual(
      await readFile(path.join(dir, "fb-1-shared.png")),
      valid,
      "a failed replacement preserves the previous original",
    );
  } finally {
    await browser.close();
    assert(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(dir, { recursive: true, force: true });
  }
});
