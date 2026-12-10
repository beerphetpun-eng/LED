import { fork, spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ensureProcess, quickTunnelUrl } from "./background-services.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const data = path.join(root, "server", "data");
mkdirSync(data, { recursive: true });
const logFile = path.join(data, "background-services.log");
function log(message) {
  try {
    if (existsSync(logFile) && statSync(logFile).size > 1024 * 1024)
      renameSync(logFile, logFile + ".previous");
    appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
  } catch (error) {
    console.error(error.message);
  }
}

// The OS releases this loopback-only singleton lock even after a forced exit.
const lock = createServer((socket) => socket.end());
try {
  await new Promise((resolve, reject) => {
    lock.once("error", reject);
    lock.listen(5081, "127.0.0.1", resolve);
  });
} catch (error) {
  if (error.code === "EADDRINUSE") process.exit(0);
  throw error;
}

const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());
process.on("message", (message) => {
  if (message === "shutdown") stop.abort();
});
const web = {},
  tunnel = {};
const connected = (port) =>
  new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(2000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
const cloudflared =
  process.env.LAND_RADAR_CLOUDFLARED ||
  "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe";
let publicUrl;
log("Background services starting.");
try {
  while (!stop.signal.aborted) {
    try {
      await ensureProcess(web, {
        reachable: () => connected(5080),
        start: () => {
          const child = fork(path.join(root, "launch.mjs"), ["--no-browser"], {
            cwd: root,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe", "ipc"],
          });
          child.stdout.on("data", (data) =>
            log(`Web: ${data.toString().trimEnd()}`),
          );
          child.stderr.on("data", (data) =>
            log(`Web: ${data.toString().trimEnd()}`),
          );
          return child;
        },
        log,
        label: "Web launcher",
      });
      const health = await fetch("http://127.0.0.1:5080/api/health", {
        signal: AbortSignal.timeout(5000),
      })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null);
      if (health?.status === "ok" && health?.source === "LED + LandsMaps") {
        await ensureProcess(tunnel, {
          reachable: () => connected(20241),
          start: () => {
            const child = spawn(
              cloudflared,
              [
                "tunnel",
                "--no-autoupdate",
                "--metrics",
                "127.0.0.1:20241",
                "--url",
                "http://127.0.0.1:5080",
              ],
              {
                cwd: root,
                windowsHide: true,
                stdio: ["ignore", "pipe", "pipe"],
              },
            );
            child.stdout.on("data", (data) =>
              log(`Tunnel: ${data.toString().trimEnd()}`),
            );
            child.stderr.on("data", (data) =>
              log(`Tunnel: ${data.toString().trimEnd()}`),
            );
            return child;
          },
          log,
          label: "Cloudflare Tunnel",
        });
        const discovered = await fetch("http://127.0.0.1:20241/quicktunnel", {
          signal: AbortSignal.timeout(2000),
        })
          .then((response) => response.json())
          .then(quickTunnelUrl)
          .catch(() => null);
        if (discovered && discovered !== publicUrl) {
          publicUrl = discovered;
          writeFileSync(path.join(data, "public-url.txt"), discovered + "\n");
          log(`Public URL: ${discovered}`);
        }
      } else
        log(
          "Waiting for the local web/database health check before starting Tunnel.",
        );
    } catch (error) {
      log(`Background check failed: ${error.message}`);
    }
    await delay(10_000, undefined, { signal: stop.signal }).catch(() => {});
  }
} finally {
  const waiting = [web.child, tunnel.child].filter(Boolean).map(
    (child) =>
      new Promise((resolve) => {
        child.once("close", resolve);
        if (child.connected) child.send("shutdown", () => {});
        else child.kill();
        const timeout = setTimeout(() => child.kill(), 20_000).unref();
        child.once("close", () => clearTimeout(timeout));
      }),
  );
  await Promise.all(waiting);
  lock.close();
  log("Background services stopped.");
  if (process.connected) process.disconnect();
}
