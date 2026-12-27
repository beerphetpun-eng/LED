import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { publicTunnelUrl } from "../shared/public-url.mjs";

try {
  const url = publicTunnelUrl(
    await readFile(
      new URL("../server/data/public-url.txt", import.meta.url),
      "utf8",
    ),
  );
  if (!url)
    throw Error(
      "ยังไม่มีลิงก์สาธารณะที่ถูกต้อง เปิด Start.cmd แล้วรอให้บริการพร้อมก่อน",
    );
  console.log(url);
  if (!process.argv.includes("--print"))
    await promisify(execFile)("explorer.exe", [url], { windowsHide: true });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
