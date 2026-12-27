import { readFile, stat } from "node:fs/promises";
import { publicTunnelUrl } from "../../shared/public-url.mjs";

export function createPublicHosting(file) {
  return {
    async status() {
      try {
        const [value, info] = await Promise.all([
          readFile(file, "utf8"),
          stat(file),
        ]);
        return {
          publicUrl: publicTunnelUrl(value),
          updatedAt: info.mtime.toISOString(),
          temporary: true,
        };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return { publicUrl: null, updatedAt: null, temporary: true };
      }
    },
  };
}
