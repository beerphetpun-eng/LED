import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import {
  BrowserService,
  root,
  evidencePath,
} from "./infrastructure/browser-service.mjs";
import * as db from "./infrastructure/postgres-repository.mjs";
import { createLedSource } from "./infrastructure/led-source.mjs";
import { createLandsMapsGeocoder } from "./infrastructure/landsmaps-geocoder.mjs";
import { createSyncService } from "./application/sync-service.mjs";
import { createCatalogHttp } from "./presentation/catalog-http.mjs";
import { createEvidenceStore } from "./infrastructure/evidence-store.mjs";
import { loadGeography } from "./infrastructure/geography-source.mjs";
import { createFacebookSource } from "./infrastructure/facebook-source.mjs";
import { createFacebookCaseIndex } from "./infrastructure/facebook-case-index.mjs";
import { facebookCaseVersion } from "./domain/facebook-case.mjs";
import { auctionISO, facebookPostDetails } from "./domain/catalog.mjs";
import { createFacebookCaseReview } from "./application/facebook-case-review.mjs";
import { createFacebookVerifiedReadings } from "./infrastructure/facebook-verified-readings.mjs";
import { createFacebookRowContexts } from "./infrastructure/facebook-row-context.mjs";
import { createFacebookMapper } from "./application/facebook-mapper.mjs";
import { createFacebookWorkflow } from "./application/facebook-workflow.mjs";
import { createTagService } from "./application/tag-service.mjs";
import { randomUUID } from "node:crypto";
import { createMaintenanceService } from "./application/maintenance-service.mjs";
import { loadManagementToken } from "./infrastructure/management-token.mjs";
import { createAuctionReportSource } from "./infrastructure/auction-report-source.mjs";
import { createAuctionReportRetrieval } from "./application/auction-report-retrieval.mjs";
import { createAuctionReportWorkflow } from "./application/auction-report-workflow.mjs";
import { createPublicHosting } from "./infrastructure/public-hosting.mjs";
import { loadStablePortal } from "./infrastructure/stable-portal.mjs";
import { createStableEntryWorkflow } from "./application/stable-entry-workflow.mjs";
import path from "node:path";
const remoteAccess = await readFile(
  new URL("./data/remote-access.json", import.meta.url),
  "utf8",
)
  .then(JSON.parse)
  .catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
await db.init();
await mkdir(evidencePath, { recursive: true });
const browser = new BrowserService();
const geography = await loadGeography();
const sync = createSyncService({
  repository: db,
  source: createLedSource(browser, { findExisting: db.getProperty }),
  geocoder: createLandsMapsGeocoder(browser),
  files: createEvidenceStore(evidencePath),
  geography,
});
await sync.init();
const caseAudit = await db.getState("facebook_verified_case_readings", {
  images: {},
  findings: [],
});
const verifiedCases = createFacebookVerifiedReadings({
  evidencePath,
  records: caseAudit.images,
});
const rowContexts = createFacebookRowContexts({
  evidencePath,
  async candidates(url) {
    const [properties, library] = await Promise.all([
      db.facebookMatchingProperties(),
      db.getState("facebook_public_posts", { albums: [] }),
    ]);
    const dates = new Set(
      library.albums
        .filter((album) => album.images.some((image) => image.url === url))
        .map((album) => facebookPostDetails(album)?.date)
        .filter(Boolean),
    );
    return properties.filter((property) =>
      property.auctionDates?.some((raw) => dates.has(auctionISO(raw))),
    );
  },
  report: (url, message) =>
    db.recordCheck({
      key: "facebook-row:" + url,
      message: message ? "Facebook อ่านลำดับ/โจทก์ไม่ได้: " + message : null,
      retryable: true,
      attempts: 1,
    }),
  read: (url) => db.getState("facebook_rows_v1:" + url),
  write: (url, record) => db.setState("facebook_rows_v1:" + url, record),
});
const verifyFacebookIndex = async (url, index) =>
  rowContexts.verify(url, await verifiedCases.verify(url, index));
const facebookCases = createFacebookCaseIndex({
  evidencePath,
  verify: verifyFacebookIndex,
  read: (url) => db.getState(`facebook_cases_v${facebookCaseVersion}:` + url),
  write: (url, index) =>
    db.setState(`facebook_cases_v${facebookCaseVersion}:` + url, index),
});
const facebookSource = createFacebookSource(evidencePath, {
  caseIndex: facebookCases,
  postIndex: {
    read: () => db.getState("facebook_public_posts", { posts: [] }),
    write: (data) => db.setState("facebook_public_posts", data),
  },
  async readCatalog() {
    const properties = await db.allProperties();
    return {
      dates: [
        ...new Set(
          properties.flatMap((property) => property.auctionDates || []),
        ),
      ],
      legacy: properties.flatMap((property) => property.facebook?.posts || []),
      properties: properties.map(({ id, auctionDates }) => ({
        id,
        auctionDates,
      })),
    };
  },
});
const facebook = createFacebookWorkflow({
  repository: db,
  source: facebookSource,
  caseIndex: facebookCases,
  mapper: createFacebookMapper({
    caseIndex: facebookCases,
    contexts: rowContexts,
  }),
  files: createEvidenceStore(evidencePath),
});
await facebook.init();
const officialSource = createAuctionReportSource({ evidencePath });
const officialReports = createAuctionReportWorkflow({
  repository: db,
  source: officialSource,
  retrieve: createAuctionReportRetrieval({
    repository: db,
    source: officialSource,
  }),
  available: async () => !sync.busy && !(await facebook.status()).running,
});
await officialReports.init();
const stablePortal = await loadStablePortal(path.join(root, "data")).catch(
  async () => {
    await db.recordCheck({
      key: "stable-entry-config",
      message: "อ่านการตั้งค่าลิงก์ทางเข้าคงที่ไม่สำเร็จ กรุณาตรวจการตั้งค่า",
      retryable: false,
      attempts: 1,
    });
    return null;
  },
);
const stableEntry = createStableEntryWorkflow({
  repository: db,
  ...(stablePortal || {}),
});
await stableEntry.init();
const managementToken = await loadManagementToken(
  new URL("./data/management-token", import.meta.url),
).catch((error) => {
  console.error("Local management unavailable:", error.message);
  return null;
});
const maintenance = createMaintenanceService({
  instanceId: randomUUID(),
  supported: () => Boolean(process.connected && process.send),
  inspect: async () =>
    [
      sync.busy ? "ซิงค์/รีเฟรชทรัพย์" : null,
      (await facebook.status()).running ? "Facebook" : null,
      officialReports.status().running || officialReports.status().checking
        ? "ผลประมูลเว็บกรม"
        : null,
      stableEntry.status().running ? "อัปเดตลิงก์สาธารณะ" : null,
    ].filter(Boolean),
  restart: async () => {
    console.error("Local management: graceful restart requested.");
    try {
      await stop(true);
    } catch (error) {
      console.error("Restart cleanup failed:", error.message);
      process.exit(75);
    }
  },
});
const app = createCatalogHttp({
  management: managementToken
    ? { service: maintenance, token: managementToken }
    : null,
  tags: createTagService({ repository: db.tagRepository }),
  repository: db,
  sync,
  geography,
  facebook,
  officialReports,
  hosting: createPublicHosting(
    new URL("./data/public-url.txt", import.meta.url),
    { entryStatus: stableEntry.status },
  ),
  caseReview: createFacebookCaseReview({
    repository: db,
    verifyIndexes: async (indexes) =>
      new Map(
        await Promise.all(
          [...indexes].map(async ([url, index]) => [
            url,
            await verifyFacebookIndex(url, index),
          ]),
        ),
      ),
    findings: caseAudit.findings || [],
  }),
  root,
  evidencePath,
  remoteAccess,
});
const server = app.listen(5080, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log("Land Radar: http://127.0.0.1:5080");
  sync.schedule();
  facebook.scheduleIndex();
  officialReports.schedule();
  stableEntry.schedule();
  if (process.argv.includes("--open"))
    execFile(
      "explorer.exe",
      ["http://127.0.0.1:5080"],
      { windowsHide: true },
      () => {},
    );
});
let stopping = false;
async function stop(restarting = false) {
  if (stopping) return;
  stopping = true;
  sync.pauseSchedule();
  facebook.pauseSchedule();
  officialReports.pauseSchedule();
  stableEntry.pauseSchedule();
  if (restarting) {
    await maintenance.drainWrites();
    await Promise.all([
      sync.wait(),
      facebook.wait(),
      officialReports.wait(),
      stableEntry.wait(),
    ]);
  }
  const drained = new Promise((resolve) => server.close(resolve));
  await Promise.all([
    sync.stop(),
    browser.close(),
    facebook.stopIndex(),
    officialReports.stop(),
    stableEntry.stop(),
    facebookCases.stop(),
  ]);
  await drained;
  await db.close();
  process.exit(restarting ? 75 : 0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
if (process.send)
  process.on("message", (message) => {
    if (message === "shutdown") void stop();
  });
