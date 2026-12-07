import { unlink, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
export function createEvidenceStore(directory) {
  return {
    async remove(url) {
      if (!/^\/evidence\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(url))
        throw Error("ชื่อไฟล์หลักฐานไม่ถูกต้อง");
      const target = path.resolve(directory, path.basename(url));
      if (path.dirname(target) !== path.resolve(directory))
        throw Error("ไฟล์อยู่นอกโฟลเดอร์หลักฐาน");
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await unlink(target);
          return;
        } catch (error) {
          if (error.code === "ENOENT") return;
          if (!["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
          // Windows can report EPERM while another cleanup finishes unlinking.
          const exists = await stat(target).then(
            () => true,
            (e) => {
              if (e.code === "ENOENT") return false;
              throw e;
            },
          );
          if (!exists) return;
          if (attempt === 3) throw error;
          await delay(100 * (attempt + 1));
        }
      }
    },
  };
}
