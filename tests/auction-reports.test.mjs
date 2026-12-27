import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import {
  auctionReportIdentity,
  retainedAuctionReports,
  selectAuctionReports,
} from "../server/domain/auction-reports.mjs";
import { createAuctionReportSource } from "../server/infrastructure/auction-report-source.mjs";
import { createAuctionReportRetrieval } from "../server/application/auction-report-retrieval.mjs";
import { facebookLibraryGroups } from "../server/domain/facebook-library.mjs";

const property = {
  id: "fixture",
  caseNumber: "ล.987 / 2560",
  rawText: "ศาล\nล้มละลายกลาง\nคดีหมายเลขแดงที่\nล.987 / 2560",
  deed: "112233",
  plaintiff: "บริษัท ตัวอย่าง จำกัด",
  auctionDates: ["09/11/2569", "30/11/2569", "11/01/2570"],
  price: 100,
  user: { auctionStatus: "active", stars: 4 },
};
const header = [
  "วันที่ขาย",
  "ศาล",
  "เลขคดีแดง",
  "ที่ดินโฉนด",
  "โจทก์",
  "ประเภททรัพย์",
  "ราคาประเมิน",
  "ผลการขาย",
  "ราคาขายได้ / ราคาเสนอสูงสุด",
];
const row = [
  "30-11-2569",
  "ล้มละลายกลาง",
  "ล.987/2560",
  "112233",
  "บริษัท ตัวอย่าง จำกัด",
  "ที่ดิน",
  "0",
  "งดขาย ส่งหมายมิชอบ",
  "0",
];

test("official reports require literal case prefix, court, deed, plaintiff and current scheduled date", () => {
  const unrelated = [
    row.map((v, i) => (i === 2 ? "987/2560" : v)),
    row.map((v, i) => (i === 2 ? "ลE.987/2560" : v)),
    row.map((v, i) => (i === 1 ? "จังหวัดตัวอย่าง" : v)),
    row.map((v, i) => (i === 3 ? "112234" : v)),
    row.map((v, i) => (i === 4 ? "โจทก์อื่น" : v)),
    row.map((v, i) => (i === 0 ? "10-04-2569" : v)),
  ];
  const result = selectAuctionReports(
    [header, ...unrelated, row, row],
    property,
    ["2026-11-09", "2026-11-30", "2026-04-10", "2027-01-11"],
    "2026-12-26",
  );
  assert.deepEqual(
    result.map((r) => [r.date, r.status, r.matches.length]),
    [
      ["2026-11-09", "not_observed", 0],
      ["2026-11-30", "matched", 1],
    ],
  );
  assert.equal(result[1].matches[0].row.reportedAppraisal, 0);
  const conflict = selectAuctionReports(
    [row, row.map((v, i) => (i === 7 ? "ขายได้" : v))],
    property,
    ["2026-11-30"],
    "2026-12-26",
  );
  assert.equal(conflict[0].status, "conflict");
  assert.equal(auctionReportIdentity({ ...property, plaintiff: "" }), null);
  const numeric = { ...property, caseNumber: "456 / 2545" };
  assert.equal(
    selectAuctionReports(
      [row.map((v, i) => (i === 2 ? "456/2545" : v))],
      numeric,
      ["2026-11-30"],
      "2026-12-26",
    )[0].status,
    "matched",
  );
  const evidence = {
    date: "2026-11-30",
    identity: auctionReportIdentity(property),
  };
  assert.equal(retainedAuctionReports([evidence], property).length, 1);
  assert.equal(
    retainedAuctionReports([evidence], { ...property, deed: "other" }).length,
    0,
  );
  assert.equal(
    retainedAuctionReports([evidence], { ...property, auctionDates: [] })
      .length,
    0,
  );
});

test("official evidence never changes Facebook completeness or source/manual prices", async () => {
  const sourceProperty = structuredClone(property),
    saved = [];
  let closed = 0,
    searches = 0;
  const retrieve = createAuctionReportRetrieval({
    repository: {
      getProperty: async () => sourceProperty,
      saveAuctionReports: async (...args) => saved.push(args),
    },
    source: {
      open: async () => ({
        search: async (query) => {
          searches++;
          assert.deepEqual(query, { serial: "ล.987", year: "2560" });
          return {
            url: "https://asset.led.go.th/report/reports.asp",
            rows: [row],
            capture: async () => ({
              screenshotUrl: "/evidence/report.png",
              sha256: "hash",
            }),
          };
        },
        close: async () => closed++,
      }),
    },
    clock: () => new Date("2026-12-26T00:00:00Z"),
  });
  await retrieve({ ids: ["fixture"], dates: ["2026-11-30", "2026-11-09"] });
  assert.equal(searches, 1);
  assert.equal(closed, 1);
  assert.equal(saved[0][2][0].status, "matched");
  assert.deepEqual(sourceProperty, property);
  const group = facebookLibraryGroups(
    { albums: [] },
    [{ ...property, auctionReports: saved[0][2] }],
    "2026-12-26",
  ).find((g) => g.date === "2026-11-30");
  assert.equal(group.officialReports[0].records[0].outcome, row[7]);
  assert.equal(group.photoComplete, false);
  assert.equal(group.bothPhotoComplete, false);
  assert.equal(group.mapping.matched, 0);
  await assert.rejects(
    retrieve({ ids: ["fixture"], dates: ["2026-02-30"] }),
    /วันประมูล/,
  );
});

test("official adapter submits the source form, validates headers and captures the actual row", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-report-"));
  let requests = 0,
    error = false,
    changed = false;
  const source = createAuctionReportSource({
    evidencePath: dir,
    url: "http://fixture.test/reports.asp",
    launch: async () => {
      const browser = await chromium.launch();
      const createContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await createContext(options);
        await context.route("http://fixture.test/**", async (route) => {
          const posted = route.request().method() === "POST";
          if (posted) {
            const body = new URLSearchParams(route.request().postData());
            assert.equal(body.get("ALAW_SUIT_NO"), "ล.987");
            assert.equal(body.get("ALAW_SUIT_YEAR"), "2560");
            requests++;
          }
          const tr = (cells) =>
            `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
          await route.fulfill({
            contentType: "text/html; charset=utf-8",
            body:
              posted && error
                ? "Error Pages"
                : `<form method="post"><input name="ALAW_SUIT_NO"><select name="ALAW_SUIT_YEAR"><option>2560</option></select><button name="Action" type="submit">ค้นหา</button></form>${posted ? `<table>${tr(changed ? header.toReversed() : header)}${tr(row)}</table>` : ""}`,
          });
        });
        return context;
      };
      return browser;
    },
  });
  const session = await source.open();
  try {
    const report = await session.search({ serial: "ล.987", year: "2560" });
    assert.deepEqual(report.rows, [header, row]);
    const image = await report.capture(1),
      bytes = await readFile(
        path.join(dir, path.basename(image.screenshotUrl)),
      );
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      image.sha256,
    );
    changed = true;
    await assert.rejects(
      session.search({ serial: "ล.987", year: "2560" }),
      /รูปแบบตาราง/,
    );
    error = true;
    await assert.rejects(
      session.search({ serial: "ล.987", year: "2560" }),
      /หน้าข้อผิดพลาด/,
    );
    assert.equal(requests, 3);
  } finally {
    await session.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a partial report capture failure queues unused evidence and never saves incomplete results", async () => {
  let saved = false,
    closed = false;
  const queued = [];
  const retrieve = createAuctionReportRetrieval({
    repository: {
      getProperty: async () => property,
      saveAuctionReports: async () => {
        saved = true;
      },
      queueAuctionReportFiles: async (files) => queued.push(...files),
    },
    source: {
      open: async () => ({
        search: async () => ({
          url: "https://asset.led.go.th/report/reports.asp",
          rows: [row, row.map((v, i) => (i === 7 ? "ขายได้" : v))],
          capture: async (index) => {
            if (index === 1) throw Error("capture failed");
            return { screenshotUrl: "/evidence/partial.png", sha256: "hash" };
          },
        }),
        close: async () => {
          closed = true;
        },
      }),
    },
    clock: () => new Date("2026-12-27T01:00:00Z"),
  });
  await assert.rejects(
    retrieve({ ids: [property.id], dates: ["2026-11-30"] }),
    /capture failed/,
  );
  assert.equal(saved, false);
  assert.equal(closed, true);
  assert.equal(queued[0].screenshotUrl, "/evidence/partial.png");
});
