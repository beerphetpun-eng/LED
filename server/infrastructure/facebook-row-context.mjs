import { readFile, mkdtemp, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { qualifyFacebookRows } from "../domain/facebook-property-match.mjs";

export async function recognizeFacebookRowContext(file, rows, signal) {
  const langPath = await mkdtemp(
    path.join(tmpdir(), "land-radar-row-context-"),
  );
  try {
    return await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [
          fileURLToPath(
            new URL("./facebook-row-context-worker.mjs", import.meta.url),
          ),
        ],
        {
          timeout: 240000,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
          signal,
        },
        (error, stdout) => {
          if (error) return reject(error);
          try {
            resolve(JSON.parse(stdout));
          } catch (error) {
            reject(error);
          }
        },
      );
      child.stdin.on("error", reject);
      child.stdin.end(JSON.stringify({ file, rows, langPath }));
    });
  } finally {
    if (!path.resolve(langPath).startsWith(path.resolve(tmpdir()) + path.sep))
      throw Error("Unsafe temporary directory");
    await rm(langPath, { recursive: true, force: true });
  }
}

export function createFacebookRowContexts({
  evidencePath,
  read,
  write,
  report = async () => {},
  candidates,
  recognize = recognizeFacebookRowContext,
  clock = () => Date.now(),
}) {
  const records = new Map();
  const allowed = /^\/evidence\/fb-[a-z0-9-]+\.(jpg|png|webp)$/;
  async function load(url) {
    if (!records.has(url))
      records.set(
        url,
        Promise.resolve()
          .then(() => read(url))
          .catch((error) => {
            records.delete(url);
            throw error;
          }),
      );
    return records.get(url);
  }
  async function verify(url, index) {
    if (!index || !allowed.test(url)) return index;
    const record = await load(url);
    if (!record || record.version !== 1) return index;
    try {
      const hash = createHash("sha256")
        .update(await readFile(path.join(evidencePath, path.basename(url))))
        .digest("hex");
      if (hash !== record.sha256) return index;
      const rows = candidates
        ? qualifyFacebookRows(record.rows, await candidates(url))
        : record.rows;
      return { ...index, rowContext: { verified: true, rows } };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return index;
    }
  }
  async function ensure(url, rows, properties, signal) {
    if (!allowed.test(url)) throw Error("ชื่อภาพ Facebook ไม่ถูกต้อง");
    const file = path.join(evidencePath, path.basename(url)),
      bytes = await readFile(file),
      sha256 = createHash("sha256").update(bytes).digest("hex");
    const previous = await load(url);
    const record =
      previous?.version === 1 && previous.sha256 === sha256
        ? previous
        : { version: 1, sha256, rows: [] };
    const pending = rows.filter((row) => {
      const old = record.rows.find(
        (old) => old.top === row.top && old.caseNumber === row.caseNumber,
      );
      return (
        !old || (!old.verified && (!old.retryAt || old.retryAt <= clock()))
      );
    });
    if (pending.length) {
      let result;
      try {
        result = await recognize(file, pending, signal);
        if (!Array.isArray(result) || result.length !== pending.length)
          throw Error("ผลอ่านลำดับ/โจทก์ไม่ครบตามแถวที่ขอ");
        await report(url, null);
      } catch (error) {
        if (signal?.aborted) throw error;
        const message = String(error.message).split("\n")[0];
        result = pending.map((row) => ({
          ...row,
          verified: false,
          error: message,
        }));
        await report(url, message);
      }
      for (const [i, row] of result.entries()) {
        const old = record.rows.find(
          (old) => old.top === row.top && old.caseNumber === row.caseNumber,
        );
        record.rows = record.rows.filter((old) => old.top !== pending[i].top);
        record.rows.push({
          ...row,
          attempts: (old?.attempts || 0) + 1,
          checkedAt: new Date(clock()).toISOString(),
          retryAt: row.verified ? null : clock() + 15 * 60000,
        });
      }
    }
    record.rows = qualifyFacebookRows(record.rows, properties);
    await write(url, record);
    records.set(url, Promise.resolve(record));
    return record;
  }
  return { verify, ensure };
}
