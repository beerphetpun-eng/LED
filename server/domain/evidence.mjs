export function evidenceIssue(evidence) {
  if (evidence?.ready) return null;
  const photos = evidence?.photos;
  const prefix = photos
    ? `รูปถ่ายทรัพย์จากต้นทางยังตรวจได้ไม่ครบ (${photos.loaded}/${photos.total} รูป)`
    : `ภาพประกาศยังโหลดไม่ครบ (${evidence?.loaded || 0}/${evidence?.total || 0} รูป)`;
  const failures = evidence?.photoChecks?.failures || [];
  const descriptions = [
    ...new Set(
      failures.map((failure) =>
        failure.kind === "error_page"
          ? "ต้นทางส่ง Error Pages แทนรูป (HTTP 200)"
          : failure.kind === "http_error"
            ? `ต้นทางโหลดรูปไม่ได้ (HTTP ${failure.status})`
            : failure.kind === "not_image"
              ? "ต้นทางตอบกลับเป็นข้อมูลที่ไม่ใช่รูปภาพ"
              : failure.kind === "invalid_image"
                ? "ไฟล์รูปจากต้นทางไม่สมบูรณ์"
                : "ลองโหลดรูปเดิมซ้ำไม่สำเร็จ",
      ),
    ),
  ];
  if (photos?.total === 0)
    descriptions.push("ไม่พบรูปถ่ายทรัพย์ในประกาศต้นทาง");
  return (
    prefix +
    (descriptions.length ? `; ${descriptions.join("; ")}` : "") +
    " ระบบจะลองเก็บใหม่ในรอบถัดไป"
  );
}
export function nonEvidenceWarnings(error) {
  return (error || "")
    .split(" · ")
    .filter(
      (part) =>
        part &&
        !/^(ภาพประกาศยังโหลดไม่ครบ|รูปถ่ายทรัพย์จากต้นทางยังตรวจได้ไม่ครบ)/.test(
          part,
        ),
    );
}
