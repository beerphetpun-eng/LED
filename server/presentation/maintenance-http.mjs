import { timingSafeEqual } from "node:crypto";
import { MaintenanceError } from "../application/maintenance-service.mjs";

export function attachMaintenanceHttp(app, { service, token }) {
  app.use("/api/maintenance", (req, res, next) => {
    if (
      res.locals.remoteAccess ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      ) ||
      !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.get("Host") || "")
    )
      return res
        .status(403)
        .json({ error: "คำสั่งจัดการใช้ได้เฉพาะในเครื่องเซิร์ฟเวอร์" });
    const supplied = req.get("X-Land-Radar-Management") || "";
    if (
      !/^[a-f0-9]{64}$/.test(supplied) ||
      !/^[a-f0-9]{64}$/.test(token || "") ||
      !timingSafeEqual(Buffer.from(supplied, "hex"), Buffer.from(token, "hex"))
    )
      return res.status(401).json({ error: "ไม่อนุญาตคำสั่งจัดการ" });
    next();
  });
  app.get("/api/maintenance", async (_req, res) =>
    res.json(await service.status()),
  );
  app.post("/api/maintenance/restart", async (_req, res, next) => {
    try {
      const receipt = await service.request();
      // Flush the receipt before closing this server's own listener.
      res.once("finish", () => void service.run());
      res.once("close", () => void service.run());
      if (res.destroyed) {
        void service.run();
        return;
      }
      res.status(202).json(receipt);
    } catch (error) {
      if (error instanceof MaintenanceError)
        return res.status(409).json({ code: error.code, error: error.message });
      next(error);
    }
  });
  app.use("/api", (req, res, next) => {
    if (service.restarting && req.method !== "GET")
      return res.status(503).set("Retry-After", "2").json({
        error: "กำลังรีสตาร์ต Land Radar กรุณาลองอีกครั้งเมื่อเปิดกลับแล้ว",
      });
    if (req.method !== "GET" && req.method !== "HEAD") {
      const finished = service.beginWrite(),
        end = res.end;
      // Keep awaiting the handler even if its client disconnected mid-save.
      res.end = function (...args) {
        finished();
        return end.apply(this, args);
      };
    }
    next();
  });
}
