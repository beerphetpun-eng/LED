import type { FacebookCoverage, FacebookKind } from "./catalog-types";
export const facebookKindLabel = (kind: FacebookKind) =>
  kind === "announcement" ? "ประกาศก่อนประมูล" : "ผลประมูล";
export const facebookDay = (date: string | null) =>
  date
    ? new Intl.DateTimeFormat("th-TH", {
        dateStyle: "long",
        timeZone: "Asia/Bangkok",
      }).format(new Date(date + "T12:00:00+07:00"))
    : "ไม่ทราบวันที่";
export const facebookStageText = (stage: FacebookCoverage) =>
  !stage.required
    ? "รอถึงวันประมูล"
    : stage.photoComplete
      ? "รูปครบ"
      : stage.state === "partial"
        ? "รูปยังไม่ครบ"
        : "ยังไม่พบโพสต์";
