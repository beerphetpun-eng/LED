import { readFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import { createWorker, PSM } from "tesseract.js";
import thai from "@tesseract.js-data/tha";
import english from "@tesseract.js-data/eng";
import { createFacebookRowContextInput } from "./facebook-row-context-input.mjs";
import {
  normalizePlaintiff,
  auctionSequence,
} from "../domain/facebook-property-match.mjs";
const { file, rows, langPath } = JSON.parse(await text(process.stdin));
for (const pkg of [thai, english])
  await copyFile(
    path.join(pkg.langPath, "../4.0.0_best_int", pkg.code + ".traineddata.gz"),
    path.join(langPath, pkg.code + ".traineddata.gz"),
  );
const options = { langPath, cacheMethod: "none", errorHandler: () => {} };
const config = { load_system_dawg: "0", load_freq_dawg: "0" };
const party = await createWorker(["tha", "eng"], 1, options, config),
  digits = await createWorker("eng", 1, options, config);
const input = await createFacebookRowContextInput();
async function read(worker, image, whitelist = "") {
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: whitelist,
  });
  return (await worker.recognize(image)).data.text.trim();
}
const consensus = (values, normalize) => {
  const counts = new Map();
  for (const value of values) {
    const key = normalize(value);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[1] >= 2 && sorted[0][1] > (sorted[1]?.[1] || 0)
    ? values.find((value) => normalize(value) === sorted[0][0])
    : null;
};
try {
  const bytes = await readFile(file),
    results = [];
  for (const row of rows) {
    const cells = await input.cells(bytes, row);
    const readings = { sequence: [], plaintiff: [] };
    if (cells)
      for (const profile of [true, "binary", false]) {
        readings.sequence.push(
          await read(
            digits,
            await input.column(bytes, cells.sequence, profile),
            "0123456789",
          ),
        );
        readings.plaintiff.push(
          await read(
            party,
            await input.column(bytes, cells.plaintiff, profile),
          ),
        );
        if (
          consensus(readings.sequence, auctionSequence) &&
          consensus(readings.plaintiff, normalizePlaintiff)
        )
          break;
      }
    const sequence = consensus(readings.sequence, auctionSequence),
      plaintiff = consensus(readings.plaintiff, normalizePlaintiff);
    results.push({
      top: row.top,
      left: row.left,
      width: row.width,
      height: row.height,
      caseNumber: row.caseNumber,
      sequence,
      plaintiff,
      verified: Boolean(
        sequence && plaintiff && normalizePlaintiff(plaintiff).length >= 4,
      ),
      readings,
      box: cells
        ? {
            x: row.left / cells.imageWidth,
            y: row.top / cells.imageHeight,
            width: row.width / cells.imageWidth,
            height: row.height / cells.imageHeight,
          }
        : null,
      reason: cells ? null : "ไม่ยืนยันโครงสร้างคอลัมน์ลำดับ/โจทก์",
    });
  }
  process.stdout.write(JSON.stringify(results));
} finally {
  await Promise.all([input.close(), party.terminate(), digits.terminate()]);
}
