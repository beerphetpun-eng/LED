import { ExternalLink } from "lucide-react";
import type { AuctionReport } from "./catalog-types";
import type { OfficialReportScheduleStatus } from "./catalog-types";
import { facebookDay } from "./facebook-view";
import { time } from "./catalog-api";

export function OfficialReportSchedule({
  status,
}: {
  status?: OfficialReportScheduleStatus | null;
}) {
  if (!status) return null;
  return (
    <section className="sync-panel" aria-label="ดึงผลจากเว็บกรมอัตโนมัติ">
      <h2>ผลประมูลเว็บกรม · อัตโนมัติทุกวัน</h2>
      <p>
        ตรวจวันประมูลที่ถึงกำหนดแล้วของทุกทรัพย์ในคลัง รวมทรัพย์ที่ซ่อน
        ข้ามผลที่ยืนยันแล้ว รายการที่ยังไม่พบหรือขัดแย้งจะลองใหม่ในวันถัดไป
      </p>
      <p className="small">
        รอยืนยัน {status.pendingProperties} ทรัพย์ · {status.pendingDates} นัด ·
        รอตรวจวันนี้ {status.dueProperties} ทรัพย์
      </p>
      {status.unverifiableProperties > 0 && (
        <p className="small muted">
          ข้อมูลคดี/ศาล/โฉนด/โจทก์ยังไม่พอยืนยัน {status.unverifiableProperties}{" "}
          ทรัพย์
        </p>
      )}
      {status.failedProperties > 0 && (
        <p className="small inline-error">
          ค้นผิดพลาดที่ยังต้องลองใหม่ {status.failedProperties} ทรัพย์
        </p>
      )}
      {status.running && (
        <p role="status">
          กำลังดึงชุดเล็ก {status.progress?.done || 0}/
          {status.progress?.total || 0} คดี ·{" "}
          {status.progress?.caseNumber || "กำลังเปิดเว็บกรม"}
        </p>
      )}
      {status.waitingForSources && (
        <p role="status">รอซิงค์ทรัพย์หรือ Facebook จบ แล้วระบบจะดึงต่อเอง</p>
      )}
      {status.lastError && (
        <p role="alert" className="inline-error">
          {status.lastError}
        </p>
      )}
      <p className="small muted">
        ตรวจล่าสุด {time(status.lastBatchAt || undefined)} · ตรวจคิวถัดไป{" "}
        {time(status.nextCheckAt || undefined)}
      </p>
      <p className="small muted">
        รอบรายวันถัดไป {time(status.nextDailyAt)} · ตรวจสะสม{" "}
        {status.checkedProperties} ครั้ง · ได้ผลยืนยันใหม่{" "}
        {status.confirmedDates} นัด
      </p>
    </section>
  );
}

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
                  width={1280}
                  height={80}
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
            <p>ค้นแล้ว {report.attempts || 1} ครั้ง</p>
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
