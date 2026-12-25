export function facebookSourceOffice(property) {
  const raw = property.rawText || "";
  return {
    name:
      raw.match(/ติดต่อ\s*สำนักงานบังคับคดี\/กอง\s*\n([^\n]+)/)?.[1]?.trim() ||
      "",
    saleLocation: raw.match(/สถานที่จำหน่าย\s*\n([^\n]+)/)?.[1]?.trim() || "",
  };
}
export function facebookSourceContext(properties) {
  const offices = properties.map(facebookSourceOffice);
  const foreign = offices.filter(
    (office) =>
      office.name &&
      !office.name.includes("เชียงใหม่") &&
      office.saleLocation.includes("กรุงเทพมหานคร"),
  ).length;
  return {
    offices: [
      ...new Set(offices.map((office) => office.name).filter(Boolean)),
    ].sort(),
    otherOfficeProperties: foreign,
    total: properties.length,
    scope:
      foreign === properties.length && foreign > 0
        ? "other_office"
        : foreign > 0
          ? "mixed"
          : "local_or_unknown",
    message: foreign
      ? `${foreign}/${properties.length} ทรัพย์ระบุสำนักงานอื่นและสถานที่ขายในกรุงเทพฯ ระบบนี้ค้นเพจเชียงใหม่ (ledcm2) จึงต้องตรวจเพจของสำนักงานเจ้าของเรื่องด้วย`
      : "",
  };
}
export function facebookSearchCheckedAt(index, date, kind) {
  const dates = [
    index.discovery?.[date]?.stages?.[kind]?.checkedAt,
    index.checkedAt,
  ].filter(
    (value) => typeof value === "string" && Number.isFinite(Date.parse(value)),
  );
  return dates.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
}
export function facebookStageReview(stage, date, today, context, checkedAt) {
  if (!stage.required)
    return {
      status: "not_due",
      message: "ยังไม่ถึงวันประมูล ชุดผลยังไม่ถึงกำหนด",
    };
  if (stage.photoComplete)
    return {
      status: "complete",
      message: "เก็บรูปครบตามจำนวนที่โพสต์ที่พบยืนยัน",
    };
  if (stage.eligibleAlbums)
    return {
      status: "incomplete_album",
      message:
        "พบโพสต์ที่วันที่และประเภทตรงแล้ว แต่รูปยังไม่ครบหรือยังยืนยันจำนวนไม่ได้",
    };
  if (context.scope === "other_office")
    return {
      status: "other_office",
      message:
        "สำนักงานเจ้าของเรื่องต่างจากเพจเชียงใหม่ที่ระบบค้นอยู่ ยังยืนยันไม่ได้ว่าไม่มีโพสต์จากสำนักงานนั้น",
    };
  if (date > today)
    return {
      status: "awaiting_announcement",
      message:
        "เป็นวันประมูลล่วงหน้า ยังไม่พบประกาศวันที่ตรงจากหน้าสาธารณะที่ตรวจได้ จึงยังยืนยันไม่ได้ว่าไม่มีโพสต์",
    };
  return checkedAt
    ? {
        status: "not_observed",
        message:
          "ตรวจแล้วแต่ยังไม่พบโพสต์วันที่ตรงจากหน้าสาธารณะที่อ่านได้ ยังยืนยันไม่ได้ว่าไม่มีโพสต์",
      }
    : {
        status: "not_checked",
        message: "ยังไม่มีเวลาตรวจค้นที่บันทึกไว้ กดซิงค์เพื่อตรวจต้นทาง",
      };
}
