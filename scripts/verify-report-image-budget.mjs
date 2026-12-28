// Read-only browser regression against a running catalog with >=100 saved report
// images. API responses are snapshotted locally; image transfers are controlled
// fixtures, so this check never downloads the source originals or edits records.
import { chromium } from "../server/node_modules/playwright/index.mjs";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:5080";
const routes = [
  "/sync",
  "/geography",
  "/tags",
  "/properties?",
  "/facebook/library",
];
const fixtures = Object.fromEntries(
  await Promise.all(
    routes.map(async (route) => {
      const response = await fetch(base + "/api" + route, {
        signal: AbortSignal.timeout(60000),
      });
      assert.equal(response.status, 200);
      return [route, await response.json()];
    }),
  ),
);
const groups = fixtures["/facebook/library"].groups.filter((group) =>
  group.officialReports?.some((report) => report.records.length),
);
groups.sort((a, b) => b.officialReports.length - a.officialReports.length);
assert.ok(groups.length);
const total = groups
  .flatMap((group) => group.officialReports)
  .flatMap((report) => report.records).length;
assert.ok(
  total > 100,
  "This full-catalog regression needs at least100saved report images",
);
const browser = await chromium.launch(),
  checks = [];
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    let requested = 0;
    await page.route(base + "/api/**", async (route) => {
      const url = new URL(route.request().url());
      const key =
        url.pathname.slice(4) +
        (url.search || (url.pathname === "/api/properties" ? "?" : ""));
      const value = fixtures[key];
      return value === undefined
        ? route.continue()
        : route.fulfill({ json: value });
    });
    await page.route(base + "/evidence/auction-report-*", async (route) => {
      requested++;
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="80"><rect width="1280" height="80" fill="white"/></svg>',
      });
    });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "ตั้งค่าซิงค์", exact: true })
      .click();
    await page.getByRole("tab", { name: "คลัง Facebook", exact: true }).click();
    await page.locator(".facebook-date-group").first().waitFor();
    await page.waitForTimeout(700);
    assert.equal(
      requested,
      0,
      "Collapsed days must not start evidence requests",
    );
    assert.equal(
      await page.locator(".facebook-date-group .facebook-date-content").count(),
      0,
    );
    const group = page.locator(
      `.facebook-date-group[data-auction-date="${groups[0].date}"]`,
    );
    await group.locator(":scope>summary").click();
    await group.locator(".official-auction-reports").waitFor();
    await page.waitForFunction(() =>
      [
        ...document.querySelectorAll(
          ".facebook-date-group[open] .official-report-image img",
        ),
      ].some((img) => img.complete && img.naturalWidth > 0),
    );
    assert.ok(
      requested > 0 && requested < 80,
      `Visible image budget exceeded: ${requested}/${total}`,
    );
    const opened = requested;
    await group.locator(":scope>summary").click();
    await group
      .locator(".facebook-date-content")
      .waitFor({ state: "detached" });
    checks.push({
      width,
      totalSavedReportImages: total,
      closedRequests: 0,
      openedRequests: opened,
      closedContentUnmounted: true,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
const result = { passed: true, checks };
await writeFile(
  new URL(
    "../server/data/report-image-budget-verification.json",
    import.meta.url,
  ),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
