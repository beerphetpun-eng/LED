import { useEffect, useState, useRef } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { api, time } from "./catalog-api";
import { FacebookCaseReview } from "./FacebookCaseReview";
import { FacebookDateGroup } from "./FacebookDateGroup";
import { facebookDay as day } from "./facebook-view";
import type {
  FacebookLibraryStatus,
  FacebookLibraryData,
  FacebookKind,
} from "./catalog-types";

export function FacebookLibrary({
  status,
  onRefresh,
  onImage,
  onProperty,
}: {
  status: FacebookLibraryStatus;
  onRefresh: (date?: string, kind?: FacebookKind) => Promise<void>;
  onImage: (url: string) => void;
  onProperty: (id: string) => Promise<void>;
}) {
  const [data, setData] = useState<FacebookLibraryData | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  useEffect(() => {
    let disposed = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const value = await api<FacebookLibraryData>("/facebook/library");
        if (!disposed) {
          setData(value);
          setError("");
        }
      } catch (error) {
        if (!disposed) setError((error as Error).message);
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, []);
  const current = data || status;
  const running = starting || current.running || status.running;
  const refresh = async (
    date?: string,
    mapping = false,
    kind?: FacebookKind,
  ) => {
    if (running || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError("");
    try {
      if (mapping) await api("/facebook/library/map", "POST", { date, kind });
      else await onRefresh(date, kind);
      setData(await api<FacebookLibraryData>("/facebook/library"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
      startingRef.current = false;
    }
  };
  const groups =
    data?.groups
      .filter((group) =>
        filter === "missing"
          ? !group.photoComplete || !group.mapping.complete
          : filter === "ann_missing" || filter === "result_missing"
            ? group.stages?.some(
                (stage) =>
                  stage.kind ===
                    (filter === "ann_missing" ? "announcement" : "result") &&
                  stage.required &&
                  !stage.photoComplete,
              )
            : filter === "unmapped"
              ? !group.mapping.complete
              : filter === "saved"
                ? group.posts.length > 0
                : filter === "future"
                  ? group.awaitingAnnouncement && !group.bothPhotoComplete
                  : filter === "other_office"
                    ? !group.awaitingAnnouncement &&
                      !group.bothPhotoComplete &&
                      group.sourceContext?.scope === "other_office"
                    : filter === "due"
                      ? !group.awaitingAnnouncement &&
                        !group.bothPhotoComplete &&
                        group.sourceContext?.scope !== "other_office"
                      : true,
      )
      .sort((a, b) => (b.date || "").localeCompare(a.date || "")) || [];
  return (
    <section
      className="facebook-library"
      aria-labelledby="facebook-library-title"
    >
      <div className="section-head">
        <div>
          <h2 id="facebook-library-title">คลัง Facebook ตามวันประมูล</h2>
          <p>
            แยกประกาศก่อนประมูลและผลประมูลเป็นสองชุด ·
            เติมรูปและจับคู่ส่วนที่ขาดทุกวัน
          </p>
        </div>
        <button
          className="primary"
          disabled={running}
          aria-busy={running}
          onClick={() => void refresh()}
        >
          {running ? (
            <LoaderCircle size={16} className="action-spinner" />
          ) : (
            <RefreshCw size={16} />
          )}
          {running ? "กำลังทำงาน…" : "ซิงค์รูปและจับคู่ทั้งสองชุด"}
        </button>
      </div>
      <p className="small">
        {data?.groups.length ?? "—"} วันประมูล · รูปประกาศครบ{" "}
        {data?.groups.filter(
          (g) =>
            g.stages?.find((s) => s.kind === "announcement")?.photoComplete,
        ).length ?? 0}{" "}
        วัน · รูปผลครบ{" "}
        {data?.groups.filter(
          (g) => g.stages?.find((s) => s.kind === "result")?.photoComplete,
        ).length ?? 0}{" "}
        วัน · รูปครบสองชุด{" "}
        {data?.groups.filter((g) => g.bothPhotoComplete).length ?? 0} วัน ·{" "}
        {current.photos} รูป
      </p>
      <p className="small muted">
        วันที่รูปยังไม่ครบสองชุด: ล่วงหน้า{" "}
        {data?.groups.filter(
          (g) => g.awaitingAnnouncement && !g.bothPhotoComplete,
        ).length ?? "—"}{" "}
        วัน · สำนักงานอื่นย้อนหลัง{" "}
        {data?.groups.filter(
          (g) =>
            !g.awaitingAnnouncement &&
            !g.bothPhotoComplete &&
            g.sourceContext?.scope === "other_office",
        ).length ?? "—"}{" "}
        วัน · ย้อนหลังที่ต้องตรวจ{" "}
        {data?.groups.filter(
          (g) =>
            !g.awaitingAnnouncement &&
            !g.bothPhotoComplete &&
            g.sourceContext?.scope !== "other_office",
        ).length ?? "—"}{" "}
        วัน
      </p>
      <p className="small muted">
        รูปครบตามจำนวนที่ Facebook ยืนยันของโพสต์ที่พบ · จับคู่แยกแต่ละชุด ·
        วันอนาคตแสดงผลประมูลว่า “รอถึงวันประมูล”
      </p>
      <p className="small muted">
        อัตโนมัติล่าสุด {time(current.lastDailyAt || undefined)} · รอบถัดไป{" "}
        {time(current.nextDailyAt || undefined)}
      </p>
      {current.progress && (
        <p role="status">
          {current.progress.message}{" "}
          {current.progress.targetDate && day(current.progress.targetDate)}
        </p>
      )}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {current.lastError && (
        <p className="inline-error" role="alert">
          {current.lastError}
        </p>
      )}
      {current.warnings.map((warning) => (
        <p className="small inline-error" key={warning}>
          {warning}
        </p>
      ))}
      <FacebookCaseReview revision={status.checkedAt} onProperty={onProperty} />
      <label className="facebook-library-filter">
        แสดงวันที่ (วันประมูลล่าสุดก่อน)
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">ทั้งหมด</option>
          <option value="saved">มีโพสต์ในคลัง</option>
          <option value="missing">วันประมูลที่ยังขาดข้อมูล</option>
          <option value="ann_missing">ประกาศก่อนประมูลยังไม่ครบ</option>
          <option value="result_missing">ผลประมูลยังไม่ครบ</option>
          <option value="unmapped">ยังจับคู่ทรัพย์ไม่ครบ</option>
          <option value="future">วันอนาคตที่รูปยังไม่ครบ</option>
          <option value="other_office">
            สำนักงานอื่นย้อนหลังที่รูปยังไม่ครบ
          </option>
          <option value="due">วันย้อนหลังที่รูปยังไม่ครบและต้องตรวจ</option>
        </select>
      </label>
      {!data && <p role="status">กำลังโหลดคลัง Facebook…</p>}
      {data && !groups.length && <p>ไม่พบวันที่ตรงกับตัวเลือก</p>}
      {groups.map((group) => (
        <FacebookDateGroup
          key={group.date || "unknown"}
          group={group}
          running={running}
          current={current}
          onSync={(date, kind) => refresh(date, false, kind)}
          onMap={(date, kind) => refresh(date, true, kind)}
          onImage={onImage}
          onProperty={(id) =>
            void onProperty(id).catch((error) => setError(error.message))
          }
        />
      ))}
    </section>
  );
}
