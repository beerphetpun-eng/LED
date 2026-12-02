import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

const digest = (value) => createHash("sha256").update(value).digest();
const localHost = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;
const quickTunnelHost =
  /^([a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com)(?::443)?$/i;
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function createRemoteAccess(settings) {
  if (!settings) return null;
  const {
    hostname,
    password,
    requirePassword = true,
    allowQuickTunnels = false,
  } = settings;
  if (
    (hostname !== undefined &&
      (typeof hostname !== "string" ||
        !/^(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+[a-z0-9]+$/i.test(hostname))) ||
    (!hostname && !allowQuickTunnels) ||
    typeof allowQuickTunnels !== "boolean" ||
    typeof requirePassword !== "boolean" ||
    (requirePassword &&
      (typeof password !== "string" || !/^[!-~]{24,}$/.test(password)))
  )
    throw Error("Invalid configuration in server/data/remote-access.json");

  const host = hostname?.toLowerCase();
  const origin = host ? "https://" + host : undefined;
  if (!requirePassword) return { host, origin, allowQuickTunnels };
  const credentials = digest(
    Buffer.from("landradar:" + password, "ascii").toString("base64"),
  );
  return {
    host,
    origin,
    allowQuickTunnels,
    authenticates(authorization) {
      const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(
        authorization || "",
      );
      return Boolean(
        encoded && timingSafeEqual(digest(encoded[1]), credentials),
      );
    },
  };
}

export function restrictHost(remote) {
  return (req, res, next) => {
    const host = req.get("Host")?.toLowerCase();
    const quickHost =
      remote?.allowQuickTunnels &&
      loopback.has(req.socket.remoteAddress) &&
      req.get("CF-Ray")?.trim() &&
      isIP(req.get("CF-Connecting-IP") || "") &&
      quickTunnelHost.exec(host || "")?.[1];
    if (remote && ((remote.host && host === remote.host) || quickHost)) {
      res.set("Cache-Control", "private, no-store");
      res.set("Referrer-Policy", "same-origin");
      if (
        remote.authenticates &&
        !remote.authenticates(req.get("Authorization"))
      )
        return res
          .set("WWW-Authenticate", 'Basic realm="Land Radar"')
          .status(401)
          .json({ error: "กรุณาเข้าสู่ระบบ Land Radar" });
      res.locals.remoteAccess = true;
      res.locals.remoteOrigin = quickHost
        ? "https://" + quickHost
        : remote.origin;
      return next();
    }
    if (
      localHost.test(host || "") &&
      !req.get("CF-Ray") &&
      !req.get("CF-Connecting-IP")
    )
      return next();
    res
      .status(403)
      .json({ error: "โดเมนนี้ไม่ได้รับอนุญาตให้เปิด Land Radar" });
  };
}
