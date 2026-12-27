import express from "express";
import path from "node:path";
import { createRemoteAccess, restrictHost } from "./remote-access.mjs";
import { auctionISO } from "../domain/catalog.mjs";
import { TagError } from "../domain/tags.mjs";
import { attachMaintenanceHttp } from "./maintenance-http.mjs";
import { facebookKinds } from "../domain/facebook-stages.mjs";
import { FacebookBusyError } from "../domain/errors.mjs";
export function createCatalogHttp({
  repository: db,
  sync,
  geography,
  facebook,
  officialReports,
  hosting,
  caseReview,
  tags,
  management,
  root,
  evidencePath,
  remoteAccess,
}) {
  const propertyDetails = async (property) => ({
    ...property,
    facebook: await facebook.forProperty(property),
  });
  const app = express();
  const remote = createRemoteAccess(remoteAccess);
  app.disable("x-powered-by");
  app.use(restrictHost(remote));
  app.use(express.json({ limit: "150kb" }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const origin = req.get("Origin");
    const validOrigin = res.locals.remoteAccess
      ? origin === res.locals.remoteOrigin
      : !origin ||
        [
          "http://127.0.0.1:5080",
          "http://localhost:5080",
          "http://127.0.0.1:5173",
        ].includes(origin);
    if (
      req.method !== "GET" &&
      (req.get("X-Land-Radar") !== "1" || !validOrigin)
    )
      return res.status(403).json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" });
    next();
  });
  if (management) attachMaintenanceHttp(app, management);
  app.get("/api/health", async (req, res) => {
    const capabilities = {
      unitPriceFilter: true,
      nextAuctionFilter: true,
      propertyTags: Boolean(tags),
      facebookPropertySync: Boolean(facebook?.startProperty),
      gracefulRestart: Boolean(management?.service.supported()),
      officialDailyResults: Boolean(officialReports),
      facebookTwoStages: true,
      facebookSourceReview: true,
      facebookAlbumCoverage: true,
      facebookPublicExactDates: true,
      facebookAuctionSchedule: true,
      facebookFeedPermalinks: true,
      facebookPublicIndex: true,
      facebookSharedAlbums: true,
      facebookCaseFilter: true,
      facebookCaseReview: true,
      facebookDailyWorkflow: true,
      propertyVisibility: true,
      deedRefresh: true,
    };
    try {
      await db.health();
      res.json({
        status: "ok",
        source: "LED + LandsMaps",
        version: 2,
        capabilities,
      });
    } catch {
      res.status(503).json({
        status: "unavailable",
        source: "LED + LandsMaps",
        version: 2,
        capabilities,
        error: "เชื่อมต่อฐานข้อมูลไม่สำเร็จ",
      });
    }
  });
  app.get("/api/geography", (req, res) => res.json(geography));
  app.get("/api/sync", async (req, res) =>
    res.json({
      settings: await db.getSettings(),
      runtime: sync.status(),
      alerts: await db.alerts(),
      facebookLibrary: await facebook.status(),
      officialReports: officialReports?.status() || null,
      hosting: hosting ? await hosting.status() : null,
      lastCleanup: await db.getState("last_cleanup"),
    }),
  );
  app.put("/api/sync/settings", async (req, res) =>
    res.json(await sync.settings(req.body)),
  );
  app.put("/api/sync/retention", async (req, res) =>
    res.json(await sync.retention(req.body?.retention)),
  );
  app.post("/api/sync/start", async (req, res) => res.json(await sync.start()));
  app.post("/api/sync/geocode", async (req, res) =>
    res.json(await sync.start(true)),
  );
  app.post("/api/sync/cancel", (req, res) => {
    sync.cancel();
    res.json({ ok: true });
  });
  app.post("/api/alerts/:alertId/resolve", async (req, res) => {
    if (!/^\d+$/.test(req.params.alertId)) throw Error("ID ไม่ถูกต้อง");
    await db.resolveAlert(req.params.alertId);
    res.json({ ok: true });
  });
  app.get("/api/properties", async (req, res) =>
    res.json(await db.queryProperties(req.query)),
  );
  const tagAction = (action) => async (req, res, next) => {
    if (!tags)
      return res.status(503).json({ error: "ระบบแท็กยังไม่พร้อมใช้งาน" });
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof TagError)
        return res
          .status(
            error.code === "not_found"
              ? 404
              : error.code === "duplicate"
                ? 409
                : 400,
          )
          .json({ error: error.message });
      next(error);
    }
  };
  app.get(
    "/api/tags",
    tagAction(async (_req, res) => res.json({ items: await tags.list() })),
  );
  app.post(
    "/api/tags",
    tagAction(async (req, res) =>
      res.status(201).json(await tags.create(req.body)),
    ),
  );
  app.delete(
    "/api/tags/:tagId",
    tagAction(async (req, res) =>
      res.json(await tags.remove(req.params.tagId)),
    ),
  );
  app.param("propertyId", (req, res, next, id) =>
    /^[a-f0-9]{32}$/.test(id)
      ? next()
      : res.status(400).json({ error: "รหัสทรัพย์ไม่ถูกต้อง" }),
  );
  app.get("/api/properties/:propertyId", async (req, res) => {
    const p = await db.getProperty(req.params.propertyId);
    p
      ? res.json(await propertyDetails(p))
      : res.status(404).json({ error: "ไม่พบทรัพย์ อาจหมดอายุและถูกลบแล้ว" });
  });
  app.put(
    "/api/properties/:propertyId/tag",
    tagAction(async (req, res) =>
      res.json(await tags.assign(req.params.propertyId, req.body)),
    ),
  );
  app.patch("/api/properties/:propertyId/user", async (req, res) =>
    res.json(await db.updateUser(req.params.propertyId, req.body)),
  );
  app.post("/api/properties/:propertyId/photos/refresh", async (req, res) => {
    const result = await sync.refreshPhotos(req.params.propertyId);
    res.json({ ...result, property: await propertyDetails(result.property) });
  });
  app.post("/api/properties/:propertyId/deeds/refresh", async (req, res) => {
    const result = await sync.refreshDeeds(req.params.propertyId);
    res.json({ ...result, property: await propertyDetails(result.property) });
  });
  app.post("/api/properties/:propertyId/facebook", async (req, res) => {
    const p = await db.getProperty(req.params.propertyId);
    if (!p) throw Error("ไม่พบทรัพย์");
    res.json(await propertyDetails(p));
  });
  app.post("/api/properties/:propertyId/facebook/refresh", async (req, res) => {
    const property = await db.getProperty(req.params.propertyId);
    if (!property)
      return res
        .status(404)
        .json({ error: "ไม่พบทรัพย์ อาจหมดอายุและถูกลบแล้ว" });
    res.status(202).json(await facebook.startProperty(property));
  });
  app.get("/api/facebook/library", async (_req, res) =>
    res.json(await facebook.library()),
  );
  app.get("/api/facebook/cases/review", async (_req, res) =>
    res.json(await caseReview()),
  );
  app.post("/api/facebook/library/refresh", async (req, res) => {
    const date = req.body?.date ?? null;
    const kind = req.body?.kind ?? null;
    if (kind !== null && !facebookKinds.includes(kind))
      return res.status(400).json({ error: "ประเภทชุด Facebook ไม่ถูกต้อง" });
    if (
      date !== null &&
      (typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        auctionISO(date.split("-").reverse().join("/")) !== date)
    )
      return res.status(400).json({ error: "วันที่ค้นหาไม่ถูกต้อง" });
    res.status(202).json(await facebook.start(date, kind));
  });
  app.post("/api/facebook/library/map", async (req, res) => {
    const date = req.body?.date ?? null;
    const kind = req.body?.kind ?? null;
    if (kind !== null && !facebookKinds.includes(kind))
      return res.status(400).json({ error: "ประเภทชุด Facebook ไม่ถูกต้อง" });
    if (
      date !== null &&
      (typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        auctionISO(date.split("-").reverse().join("/")) !== date)
    )
      return res.status(400).json({ error: "วันที่ค้นหาไม่ถูกต้อง" });
    res.status(202).json(await facebook.map(date, kind));
  });
  app.use("/api", (req, res) => res.status(404).json({ error: "ไม่พบ API" }));
  app.use("/evidence", express.static(evidencePath, { dotfiles: "deny" }));
  app.use(express.static(path.join(root, "wwwroot")));
  app.get("/", (req, res) =>
    res.sendFile(path.join(root, "wwwroot", "index.html")),
  );
  app.use((e, req, res, next) => {
    if (res.headersSent) return next(e);
    if (e instanceof FacebookBusyError)
      return res.status(409).json({ error: e.message });
    if (e.type === "entity.parse.failed")
      return res.status(400).json({ error: "ข้อมูล JSON ไม่ถูกต้อง" });
    if (e.type === "entity.too.large")
      return res.status(413).json({ error: "ข้อมูลที่ส่งมีขนาดใหญ่เกินไป" });
    const message = /password|postgres/i.test(e.message)
      ? "เชื่อมต่อฐานข้อมูลไม่สำเร็จ"
      : String(e.message).split("\n")[0];
    void db.alert(message).catch(() => {});
    res.status(400).json({ error: message });
  });
  return app;
}
