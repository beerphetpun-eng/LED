import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

export async function restartServer({
  token,
  base = "http://127.0.0.1:5080",
  timeoutMs = 30 * 60000,
  pollMs = 2000,
  fetcher = fetch,
  sleep = pause,
  now = Date.now,
  log = console.log,
} = {}) {
  const origin = new URL(base);
  if (
    origin.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/"
  )
    throw Error("Management requires a loopback HTTP origin");
  if (!/^[a-f0-9]{64}$/.test(token || ""))
    throw Error("Local management token is unavailable");
  const deadline = now() + timeoutMs;
  const request = async (method = "GET", route = "") => {
    const response = await fetcher(origin.origin + "/api/maintenance" + route, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "X-Land-Radar": "1", "X-Land-Radar-Management": token },
    });
    const data = await response.json();
    if (response.ok) return data;
    const error = Error(data.error || "Local management request failed");
    error.code = data.code;
    error.status = response.status;
    throw error;
  };
  let receipt;
  while (now() < deadline) {
    const status = await request();
    if (!status.supported)
      throw Error(
        "This server is not supervised; start it with Start.cmd first",
      );
    if (status.restarting) {
      receipt = status;
      break;
    }
    if (status.jobs.length) {
      log("Waiting for active work: " + status.jobs.join(", "));
      await sleep(pollMs);
      continue;
    }
    try {
      receipt = await request("POST", "/restart");
      break;
    } catch (error) {
      if (error.code !== "busy") throw error;
      await sleep(pollMs);
    }
  }
  if (!receipt)
    throw Error("Timed out waiting for active work; no restart was forced");
  log("Restart accepted; waiting for the supervised server...");
  while (now() < deadline) {
    try {
      const status = await request();
      if (status.instanceId !== receipt.instanceId && !status.restarting) {
        log("Land Radar restarted: http://127.0.0.1:5080");
        return status;
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
    }
    await sleep(pollMs);
  }
  throw Error(
    "Restart was requested but the new server did not become ready before the timeout",
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (process.argv.length > 2)
      throw Error("Usage: node scripts/restart-server.mjs");
    const token = (
      await readFile(
        new URL("../server/data/management-token", import.meta.url),
        "utf8",
      )
    ).trim();
    await restartServer({ token });
  } catch (error) {
    console.error(
      error.code === "ENOENT"
        ? "Install the backend version with graceful restart first. The initial reload requires the existing manual step."
        : error.message,
    );
    process.exitCode = 1;
  }
}
