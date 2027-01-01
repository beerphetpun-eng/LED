// Controlled UI verification against a running build. All writes are mocked;
// production properties, tags, user notes and sync schedules remain unchanged.
import { chromium } from "../server/node_modules/playwright/index.mjs";
import { filterProperties } from "../server/domain/catalog.mjs";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:5080";
const read = async (route) => {
  const response = await fetch(base + "/api" + route);
  assert.equal(response.status, 200);
  return response.json();
};
const [catalog, sync, geography] = await Promise.all([
  read("/properties?"),
  read("/sync"),
  read("/geography"),
]);
assert.ok(catalog.items.length);
const original = await read("/properties/" + catalog.items[0].id);
const tag = { id: "11111111-1111-1111-1111-111111111111", name: "แท็กทดสอบ" };
const types = ["ที่ดิน", "ห้องชุด", "ที่ดินพร้อมสิ่งปลูกสร้าง"];
const browser = await chromium.launch(),
  checks = [];
try {
  for (const width of [1440, 390]) {
    const items = Array.from({ length: 9 }, (_, index) => ({
      ...original,
      id: (index + 1).toString(16).padStart(32, "0"),
      propertyType: types[index % 3],
      areaSqWa: 100,
      tag: null,
      user: {
        ...original.user,
        hidden: false,
        stars: index % 6,
        auctionStatus: ["", "auctioning", "ended"][index % 3],
      },
      deed: String(1000 + index),
      parcels: [
        {
          deed: String(1000 + index),
          latitude: 18.75 + index * 0.03,
          longitude: 98.95 + index * 0.02,
        },
      ],
      pricing: {
        ...original.pricing,
        total: index === 8 ? 9000000 : 50000 + index * 1000,
      },
    }));
    for (const index of [5, 6])
      Object.assign(items[index], {
        deed: "",
        landDocument: "น.ส.3 ก.",
        parcels: [],
        province: "เชียงใหม่",
        district: "เมืองเชียงใหม่",
        subdistrict: "สุเทพ",
      });
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
    });
    const page = await context.newPage(),
      queries = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route(base + "/api/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (request.method() === "PUT" && url.pathname.endsWith("/tag")) {
        const property = items.find((p) => url.pathname.includes(p.id));
        assert.ok(property);
        property.tag = request.postDataJSON().tagId ? tag : null;
        return route.fulfill({ json: { tag: property.tag } });
      }
      assert.equal(request.method(), "GET", "Unexpected production write");
      if (url.pathname === "/api/properties") {
        const filters = Object.fromEntries(url.searchParams);
        queries.push(filters);
        return route.fulfill({
          json: {
            ...catalog,
            total: items.length,
            facets: { ...catalog.facets, types },
            items: filterProperties(items, filters),
          },
        });
      }
      if (url.pathname.startsWith("/api/properties/")) {
        const property = items.find(
          (p) => url.pathname === "/api/properties/" + p.id,
        );
        assert.ok(property);
        return route.fulfill({ json: property });
      }
      if (url.pathname === "/api/tags")
        return route.fulfill({
          json: {
            items: [{ ...tag, count: items.filter((p) => p.tag).length }],
          },
        });
      if (url.pathname === "/api/sync")
        return route.fulfill({
          json: { ...sync, runtime: { ...sync.runtime, running: true } },
        });
      if (url.pathname === "/api/geography")
        return route.fulfill({ json: geography });
      return route.continue();
    });
    await page.route("**/evidence/**", (route) => route.abort());
    await page.route("**/*tile*", (route) => route.abort());
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => document.querySelectorAll(".price-marker").length === 8,
    );
    assert.ok(
      queries.length && queries.every((q) => q.maxUnitPrice === "1000"),
    );
    await page
      .getByRole("button", { name: "เปิดแถบตัวกรอง", exact: true })
      .click();
    const filters = page.locator("#library-filters");
    const groupButton = (name) =>
      filters.getByRole("button", { name: new RegExp("^" + name) });
    for (const title of ["ประเภททรัพย์", "สถานะที่ผู้ใช้กรอก", "คะแนนดาว"]) {
      await groupButton(title).click();
      assert.equal(
        await groupButton(title).getAttribute("aria-expanded"),
        "true",
      );
    }
    await filters
      .getByRole("button", { name: "เอาประเภททรัพย์ ที่ดิน", exact: true })
      .click();
    await filters
      .getByRole("button", { name: "เอาประเภททรัพย์ ห้องชุด", exact: true })
      .click();
    await filters
      .getByRole("button", { name: "ไม่เอาประเภททรัพย์ ห้องชุด", exact: true })
      .click();
    assert.equal(
      await filters
        .getByRole("button", { name: "เอาประเภททรัพย์ ห้องชุด", exact: true })
        .getAttribute("aria-pressed"),
      "false",
    );
    await filters
      .getByRole("button", { name: "เอาคะแนนดาว 0 ดาว", exact: true })
      .click();
    await filters
      .getByRole("button", { name: "เอาคะแนนดาว 3 ดาว", exact: true })
      .click();
    await filters
      .getByRole("button", {
        name: "ไม่เอาสถานะที่ผู้ใช้กรอก จบการประมูลแล้ว",
        exact: true,
      })
      .click();
    await page.waitForFunction(
      () => document.querySelectorAll(".price-marker").length === 3,
    );
    await groupButton("คะแนนดาว").click();
    assert.equal(
      await groupButton("คะแนนดาว").getAttribute("aria-expanded"),
      "false",
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "เปิดแถบตัวกรอง", exact: true })
      .click();
    assert.equal(
      await groupButton("คะแนนดาว").getAttribute("aria-expanded"),
      "false",
    );
    assert.equal(
      await filters
        .getByRole("button", { name: "เอาประเภททรัพย์ ที่ดิน", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await filters.locator(".filter-title button").click();
    await page.waitForFunction(
      () => document.querySelectorAll(".price-marker").length === 9,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => document.querySelectorAll(".price-marker").length === 9,
    );
    assert.equal(
      queries.at(-1).maxUnitPrice,
      undefined,
      "Clear must survive reload",
    );
    await page.evaluate(() => document.fonts.ready);
    // Select first, then record the unchanged nodes after highlight/resize settle.
    await page.locator(".price-marker").first().click();
    await page
      .getByRole("complementary", { name: "รายละเอียดทรัพย์" })
      .waitFor();
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      window.__markerSnapshot = [
        ...document.querySelectorAll(".price-marker"),
      ].map((node) => ({
        node,
        content: node.firstChild,
        transform: node.style.transform,
      }));
      window.__tileSnapshot = [...document.querySelectorAll(".leaflet-tile")];
    });
    const catalogRequests = queries.length;
    await page
      .getByLabel("เลือกแท็กทรัพย์", { exact: true })
      .selectOption(tag.id);
    await page.locator(".price-marker .pin-tag").waitFor();
    const result = await page.evaluate(() => {
      const old = window.__markerSnapshot,
        current = [...document.querySelectorAll(".price-marker")];
      return {
        markerCount: current.length,
        sameNodes: old.filter((p) => p.node.isConnected).length,
        changedContents: old.filter((p) => p.node.firstChild !== p.content)
          .length,
        movedOtherPins: old
          .slice(1)
          .filter((p) => p.node.style.transform !== p.transform).length,
        tileNodesRetained: window.__tileSnapshot.every(
          (node) => node.isConnected,
        ),
      };
    });
    assert.equal(result.markerCount, 9);
    assert.equal(result.sameNodes, 9);
    assert.equal(
      result.changedContents,
      1,
      "Only the tagged property icon may change",
    );
    assert.equal(result.movedOtherPins, 0);
    assert.ok(result.tileNodesRetained);
    assert.equal(
      queries.length,
      catalogRequests,
      "Tag assignment must not reload the full catalog",
    );
    await page
      .getByRole("button", { name: "ถอดแท็กทรัพย์", exact: true })
      .click();
    await page.waitForFunction(
      () => !document.querySelector(".price-marker .pin-tag"),
    );
    await page
      .getByRole("button", { name: "ปิดรายละเอียด", exact: true })
      .click();
    assert.equal(await page.locator(".price-marker.approximate").count(), 2);
    await page.locator(".price-marker.approximate").first().click();
    await page
      .getByRole("complementary", { name: "รายละเอียดทรัพย์" })
      .waitFor();
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      window.__approxSnapshot = [
        ...document.querySelectorAll(".price-marker"),
      ].map((node) => ({
        node,
        content: node.firstChild,
        transform: node.style.transform,
        target: node.classList.contains("highlighted"),
      }));
    });
    await page
      .getByLabel("เลือกแท็กทรัพย์", { exact: true })
      .selectOption(tag.id);
    await page.locator(".price-marker.approximate .pin-tag").waitFor();
    const approximate = await page.evaluate(() => ({
      changed: window.__approxSnapshot.filter(
        (p) => p.node.firstChild !== p.content,
      ).length,
      movedOthers: window.__approxSnapshot.filter(
        (p) => !p.target && p.node.style.transform !== p.transform,
      ).length,
      overlapping: (() => {
        const boxes = [
          ...document.querySelectorAll(".price-marker.approximate"),
        ].map((node) => node.getBoundingClientRect());
        return (
          boxes[0].left < boxes[1].right &&
          boxes[0].right > boxes[1].left &&
          boxes[0].top < boxes[1].bottom &&
          boxes[0].bottom > boxes[1].top
        );
      })(),
    }));
    assert.deepEqual(approximate, {
      changed: 1,
      movedOthers: 0,
      overlapping: false,
    });
    if (width === 390) {
      await page
        .getByRole("button", { name: "ปิดรายละเอียด", exact: true })
        .click();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
    }
    assert.deepEqual(errors, []);
    checks.push({
      width,
      ...result,
      approximate,
      multiChoice: true,
      collapseAndSelectionsPersist: true,
      defaultAppliedOnce: true,
    });
    await context.close();
  }
  await writeFile(
    "server/data/library-choice-ui-verification.json",
    JSON.stringify(
      { checkedAt: new Date().toISOString(), productionWrites: 0, checks },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(checks));
} finally {
  await browser.close();
}
