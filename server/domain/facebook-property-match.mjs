import { facebookCaseNumber, findFacebookCaseBoxes } from "./facebook-case.mjs";

export function normalizePlaintiff(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\u0e4d\u0e32/g, "ำ")
    .toUpperCase()
    .trim()
    .replace(/^บมจ\.?\s*/, "บริษัท")
    .replace(/^บ\.\s*/, "บริษัท")
    .replace(/^ธ\.\s*/, "ธนาคาร")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "")
    .replace(/^บริษัท/, "")
    .replace(/จำกัด(?:มหาชน)?$/, "");
}
export const auctionSequence = (value) =>
  String(value || "")
    .match(/^\s*(\d+)/)?.[1]
    ?.replace(/^0+(?=\d)/, "") || null;
function parts(value) {
  const key = facebookCaseNumber(value);
  const match = key?.match(/^([\p{L}]*)(\d{3,})$/u);
  return match
    ? {
        prefix: match[1],
        serial: match[2].slice(0, -2),
        year: match[2].slice(-2),
      }
    : null;
}
export function similarFacebookCase(expected, observed) {
  const a = parts(expected),
    b = parts(observed);
  if (
    !a ||
    !b ||
    a.prefix !== b.prefix ||
    a.year !== b.year ||
    Math.min(a.serial.length, b.serial.length) < 2 ||
    Math.abs(a.serial.length - b.serial.length) > 1 ||
    a.serial === b.serial
  )
    return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < a.serial.length && j < b.serial.length) {
    if (a.serial[i] === b.serial[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.serial.length >= b.serial.length) i++;
    if (b.serial.length >= a.serial.length) j++;
  }
  return edits + (a.serial.length - i) + (b.serial.length - j) === 1;
}

export function facebookPropertyMatch(index, property) {
  const boxes = findFacebookCaseBoxes(index, property.caseNumber);
  if (boxes.length) return { boxes, method: "exact" };
  const sequence = auctionSequence(property.assetSequence),
    plaintiff = normalizePlaintiff(property.plaintiff);
  if (!sequence || plaintiff.length < 4 || !index?.rowContext?.verified)
    return null;
  const rows = index.rowContext.rows.filter(
    (row) =>
      row.propertyIds?.includes(property.id) &&
      corroboratedFacebookRow(row, property),
  );
  if (new Set(rows.map((row) => facebookCaseNumber(row.caseNumber))).size !== 1)
    return null;
  return {
    boxes: rows.map((row) => row.box),
    method: "sequence_plaintiff",
    observedCaseNumber: rows[0].caseNumber,
    sequence,
    plaintiff: rows[0].plaintiff,
    reason: "เลขคดีคล้ายพิมพ์ตกหล่น/คลาดเคลื่อน แต่ลำดับและโจทก์ตรงกัน",
  };
}

export function corroboratedFacebookRow(row, property) {
  const plaintiff = normalizePlaintiff(property.plaintiff);
  const box = row.box;
  return Boolean(
    row.verified &&
      box &&
      [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.width > 0 &&
      box.height > 0 &&
      box.x + box.width <= 1 &&
      box.y + box.height <= 1 &&
      plaintiff.length >= 4 &&
      auctionSequence(property.assetSequence) &&
      auctionSequence(row.sequence) ===
        auctionSequence(property.assetSequence) &&
      normalizePlaintiff(row.plaintiff) === plaintiff &&
      similarFacebookCase(property.caseNumber, row.caseNumber),
  );
}
export function qualifyFacebookRows(rows, properties) {
  return rows.map((row) => {
    const candidates = properties.filter(
      (property) =>
        corroboratedFacebookRow(row, property) ||
        (row.verified &&
          auctionSequence(row.sequence) ===
            auctionSequence(property.assetSequence) &&
          normalizePlaintiff(row.plaintiff) ===
            normalizePlaintiff(property.plaintiff) &&
          facebookCaseNumber(row.caseNumber) ===
            facebookCaseNumber(property.caseNumber)),
    );
    const ambiguous =
      new Set(
        candidates.map((property) => facebookCaseNumber(property.caseNumber)),
      ).size > 1;
    return {
      ...row,
      ambiguous,
      propertyIds: ambiguous ? [] : candidates.map((property) => property.id),
    };
  });
}
