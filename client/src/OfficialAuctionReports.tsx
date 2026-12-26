import { ExternalLink } from "lucide-react";
import type { AuctionReport } from "./catalog-types";
import { facebookDay } from "./facebook-view";
import { time } from "./catalog-api";

export function OfficialAuctionReports({
  reports = [],
  onImage,
  onProperty,
}: {
  reports?: AuctionReport[];
  onImage: (url: string) => void;
  onProperty?: (id: string) => void;
}) {
  if (!reports.length) return null;
  return (
    <section className="official-auction-reports">
      <h3>ผลประมูลจากเว็บกรมบังคับคดี</h3>
      <p className="small muted">
        หลักฐานจากตารางรายงานทางการ แยกจากชุดรูป Facebook
      </p>
      {reports.map((report) => (
        <article
          className="official-auction-report"
          key={`${report.propertyId || ""}:${report.date}`}
        >
          <strong>
            {facebookDay(report.date)} · {report.identity.caseNumber}
          </strong>
          <p
            className={
              report.status === "matched" ? "small" : "small inline-error"
            }
          >
            {report.status === "matched"
              ? "ยืนยันตรงคดี ศาล โฉนด และโจทก์"
              : report.status === "conflict"
                ? "พบผลรายงานต่างกัน ต้องตรวจสอบ"
                : "ยังไม่พบแถวรายงานที่ตรง จึงยังยืนยันผลวันนี้ไม่ได้"}
          </p>
          {report.latestStatus === "not_observed" && (
            <p className="small inline-error">
              ค้นครั้งล่าสุดยังไม่พบแถวเดิม · เก็บหลักฐานที่ยืนยันไว้ก่อนหน้า
            </p>
          )}
          {report.records.map((record) => (
            <div key={record.sha256}>
              <p>{record.outcome}</p>
              <button
                className="official-report-image"
                onClick={() => onImage(record.screenshotUrl)}
              >
                <img
                  src={record.screenshotUrl}
                  loading="lazy"
                  alt={`แถวรายงานต้นฉบับ ${report.identity.caseNumber} ${facebookDay(report.date)}`}
                />
                <span>เปิดภาพแถวรายงานต้นฉบับ</span>
              </button>
            </div>
          ))}
          <details className="small">
            <summary>ข้อมูลที่ใช้ยืนยัน</summary>
            <p>
              ศาล{report.identity.court} · โฉนด {report.identity.deed}
            </p>
            <p>โจทก์ {report.identity.plaintiff}</p>
            <p>ตรวจล่าสุด {time(report.lastCheckedAt || report.checkedAt)}</p>
            <a href={report.sourceUrl} target="_blank" rel="noreferrer">
              เปิดหน้าค้นหาของกรม <ExternalLink size={13} />
            </a>
          </details>
          {onProperty && report.propertyId && (
            <button onClick={() => onProperty(report.propertyId!)}>
              เปิดทรัพย์
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
