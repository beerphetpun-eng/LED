import {
  auctionReportIdentity,
  selectAuctionReports,
} from "../domain/auction-reports.mjs";
import { bangkokDay } from "../domain/catalog.mjs";

export function createAuctionReportRetrieval({
  repository,
  source,
  clock = () => new Date(),
}) {
  return async function retrieve({ ids, dates }) {
    if (
      !Array.isArray(dates) ||
      !dates.length ||
      dates.some(
        (date) =>
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date,
      )
    )
      throw Error("ต้องระบุวันประมูลแบบ YYYY-MM-DD ที่ถูกต้อง");
    const properties = await Promise.all(
      ids.map((id) => repository.getProperty(id)),
    );
    if (
      properties.some(
        (property) => !property || !auctionReportIdentity(property),
      )
    )
      throw Error("ไม่พบทรัพย์หรือข้อมูลยืนยันคดีไม่ครบ");
    const results = [];
    const session = await source.open();
    try {
      const queries = new Map();
      for (const property of properties) {
        const identity = auctionReportIdentity(property);
        const key = JSON.stringify(identity.query);
        if (!queries.has(key))
          queries.set(key, await session.search(identity.query));
        const report = queries.get(key);
        const checkedAt = clock().toISOString();
        const selected = selectAuctionReports(
          report.rows,
          property,
          dates,
          bangkokDay(clock()),
        );
        const saved = [];
        for (const selectedDate of selected) {
          const records = [];
          for (const match of selectedDate.matches)
            records.push({
              ...match.row,
              ...(await report.capture(match.index)),
            });
          saved.push({
            date: selectedDate.date,
            status: selectedDate.status,
            sourceUrl: report.url,
            checkedAt,
            identity,
            records,
          });
        }
        await repository.saveAuctionReports(property.id, identity, saved);
        results.push({
          propertyId: property.id,
          reports: saved.map(({ date, status, records }) => ({
            date,
            status,
            records: records.length,
          })),
        });
      }
      return results;
    } finally {
      await session.close();
    }
  };
}
