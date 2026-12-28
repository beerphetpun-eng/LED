import { readFile, stat } from "node:fs/promises";
import { publicTunnelUrl } from "../../shared/public-url.mjs";

export function createPublicHosting(file, { entryStatus = () => null } = {}) {
  return {
    async status() {
      try {
        const [value, info] = await Promise.all([
          readFile(file, "utf8"),
          stat(file),
        ]);
        const entry = entryStatus();
        return {
          publicUrl: entry?.entryUrl || publicTunnelUrl(value),
          tunnelUrl: publicTunnelUrl(value),
          entry,
          updatedAt: info.mtime.toISOString(),
          temporary: !entry?.entryUrl,
        };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const entry = entryStatus();
        return {
          publicUrl: entry?.entryUrl || null,
          tunnelUrl: null,
          entry,
          updatedAt: null,
          temporary: !entry?.entryUrl,
        };
      }
    },
  };
}
