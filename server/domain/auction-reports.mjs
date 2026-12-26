import { auctionISO, bangkokDay } from "./catalog.mjs";

const normalized = (value) =>
  String(value || "")
    .normalize("NFKC")
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/[\s\u200b-\u200f]/g, "")
    .toUpperCase();
const caseKey = (value) => normalized(value).replace(/\./g, "");
const deedKey = (value) =>
  normalized(value)
    .split(/[,;、]/)
    .filter(Boolean)
    .sort()
    .join(",");

export function auctionReportIdentity(property) {
  const court =
    property.court || property.rawText?.match(/(?:^|\n)ศาล\s*\n([^\n]+)/)?.[1];
  const query = String(property.caseNumber || "")
    .trim()
    .match(/^(.+?)\s*\/\s*(\d{4})$/);
  if (
    !query ||
    !/^[\p{L}.\s\d]+$/u.test(query[1]) ||
    !/\d/.test(query[1]) ||
    !court ||
    !property.plaintiff ||
    !/^\d+(?:[,;、]\d+)*$/.test(deedKey(property.deed))
  )
    return null;
  return {
    caseNumber: property.caseNumber,
    court: court.trim(),
    deed: property.deed,
    plaintiff: property.plaintiff,
    query: { serial: query[1].trim(), year: query[2] },
  };
}

export function sameAuctionReportIdentity(left, right) {
  return Boolean(
    left &&
      right &&
      caseKey(left.caseNumber) === caseKey(right.caseNumber) &&
      normalized(left.court) === normalized(right.court) &&
      deedKey(left.deed) === deedKey(right.deed) &&
      normalized(left.plaintiff) === normalized(right.plaintiff),
  );
}

export function parseAuctionReport(cells) {
  if (cells.length !== 9) return null;
  const date = auctionISO(cells[0].replaceAll("-", "/"));
  if (!date) return null;
  const amount = (text) =>
    /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text) &&
    Number.isFinite(Number(text.replaceAll(",", "")))
      ? Number(text.replaceAll(",", ""))
      : null;
  return {
    date,
    court: cells[1],
    caseNumber: cells[2],
    deed: cells[3],
    plaintiff: cells[4],
    propertyType: cells[5],
    reportedAppraisal: amount(cells[6]),
    outcome: cells[7],
    reportedSalePrice: amount(cells[8]),
  };
}

export function selectAuctionReports(
  rows,
  property,
  dates,
  today = bangkokDay(),
) {
  const identity = auctionReportIdentity(property);
  if (!identity)
    throw Error("ข้อมูลคดี ศาล โฉนด หรือโจทก์ไม่ครบ จึงยืนยันรายงานไม่ได้");
  const schedule = new Set(
    (property.auctionDates || []).map(auctionISO).filter(Boolean),
  );
  return [...new Set(dates)]
    .filter((date) => schedule.has(date) && date <= today)
    .map((date) => {
      const matches = rows
        .map((cells, index) => ({ row: parseAuctionReport(cells), index }))
        .filter(
          ({ row }) =>
            row?.date === date &&
            row.outcome &&
            sameAuctionReportIdentity(identity, row),
        );
      const unique = new Map(
        matches.map((match) => [JSON.stringify(match.row), match]),
      );
      return {
        date,
        status:
          unique.size === 1
            ? "matched"
            : unique.size
              ? "conflict"
              : "not_observed",
        matches: [...unique.values()],
      };
    });
}

export function retainedAuctionReports(reports, property) {
  if (!Array.isArray(reports) || !reports.length) return [];
  const identity = auctionReportIdentity(property);
  const schedule = new Set((property.auctionDates || []).map(auctionISO));
  return (reports || []).filter(
    (report) =>
      schedule.has(report.date) &&
      sameAuctionReportIdentity(report.identity, identity),
  );
}
