import { useEffect, useState } from "react";
import {
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  CheckCircle2,
  CircleDashed,
  Link2,
} from "lucide-react";
import { api, time } from "./catalog-api";
import { FacebookCaseReview } from "./FacebookCaseReview";
import type {
  FacebookLibraryStatus,
  FacebookLibraryData,
} from "./catalog-types";

const day = (date: string | null) =>
  date
    ? new Intl.DateTimeFormat("th-TH", {
        dateStyle: "long",
        timeZone: "Asia/Bangkok",
      }).format(new Date(date + "T12:00:00+07:00"))
    : "ไม่ทราบวันที่";

export function FacebookLibrary({
  status,
  onRefresh,
  onImage,
  onProperty,
}: {
  status: FacebookLibraryStatus;
  onRefresh: (date?: string) => Promise<void>;
  onImage: (url: string) => void;
  onProperty: (id: string) => Promise<void>;
}) {
  const [data, setData] = useState<FacebookLibraryData | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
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
  const running = starting || current.running;
  const refresh = async (date?: string, mapping = false) => {
    if (running) return;
    setStarting(true);
    setError("");
    try {
      if (mapping) await api("/facebook/library/map", "POST", { date });
      else await onRefresh(date);
      setData(await api<FacebookLibraryData>("/facebook/library"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const groups =
    data?.groups
      .filter((group) =>
        filter === "missing"
          ? !group.photoComplete || !group.mapping.complete
          : filter === "unmapped"
            ? !group.mapping.complete
            : filter === "saved"
              ? group.posts.length > 0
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
            แสดงวันประมูลทั้งหมดของทรัพย์ในคลัง · แยกรูปครบและจับคู่ครบ ·
            เติมส่วนที่ขาดอัตโนมัติทุกวัน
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
          {running ? "กำลังทำงาน…" : "ซิงค์รูปและจับคู่ทั้งหมด"}
        </button>
      </div>
      <p className="small">
        {data?.groups.length ?? "—"} วันประมูล · รูปครบ{" "}
        {data?.groups.filter((group) => group.photoComplete).length ?? 0} วัน ·
        จับคู่ครบ{" "}
        {data?.groups.filter((group) => group.mapping.complete).length ?? 0} วัน
        · {current.photos} รูป
      </p>
      <p className="small muted">
        รูปครบ = เก็บครบตามจำนวนที่ Facebook ยืนยันของโพสต์ที่พบและใช้ได้ ·
        จับคู่ครบ = ทุกทรัพย์ของวันนั้นมีรูปที่จับคู่ได้ · หากยังไม่พบโพสต์
        จะคงสถานะรอดึงข้อมูล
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
          <option value="unmapped">ยังจับคู่ทรัพย์ไม่ครบ</option>
        </select>
      </label>
      {!data && <p role="status">กำลังโหลดคลัง Facebook…</p>}
      {data && !groups.length && <p>ไม่พบวันที่ตรงกับตัวเลือก</p>}
      {groups.map((group) => (
        <details className="facebook-date-group" key={group.date || "unknown"}>
          <summary>
            <strong>
              {group.date ? day(group.date) : "โพสต์ที่ยังอ่านวันประมูลไม่ได้"}
            </strong>
            <span>
              {group.posts.length} โพสต์ · {group.properties} ทรัพย์
            </span>
            <span
              className={`facebook-stage ${group.photoComplete ? "complete" : "pending"}`}
            >
              {group.photoComplete ? (
                <CheckCircle2 size={16} />
              ) : (
                <CircleDashed size={16} />
              )}
              {group.photoComplete ? "รูปครบ" : "รูปยังไม่ครบ"} ·{" "}
              {group.downloadedPhotos}/{group.expectedPhotos || "?"} รูป
            </span>
            <span
              className={`facebook-stage ${group.mapping.complete ? "complete" : "pending"}`}
            >
              {group.mapping.complete ? (
                <CheckCircle2 size={16} />
              ) : (
                <CircleDashed size={16} />
              )}
              {group.mapping.complete ? "จับคู่ครบ" : "ยังจับคู่ไม่ครบ"} ·{" "}
              {group.mapping.matched}/{group.mapping.total} ทรัพย์
            </span>
          </summary>
          <div className="facebook-date-content">
            {group.checkedAt && (
              <p className="small muted">ค้นล่าสุด {time(group.checkedAt)}</p>
            )}
            <div className="facebook-day-actions">
              {group.date && group.properties > 0 && (
                <button
                  disabled={running}
                  onClick={() => void refresh(group.date!)}
                >
                  {running &&
                  current.activePhase === "photos" &&
                  (!current.activeDate || current.activeDate === group.date) ? (
                    <LoaderCircle size={15} className="action-spinner" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  {group.photoComplete
                    ? "ตรวจรูปวันที่นี้อีกครั้ง"
                    : "ซิงค์รูปเฉพาะวันนี้"}
                </button>
              )}
              <button
                disabled={running || !group.date || !group.downloadedPhotos}
                onClick={() => void refresh(group.date!, true)}
              >
                {running &&
                current.activePhase === "mapping" &&
                current.activeDate === group.date ? (
                  <LoaderCircle size={15} className="action-spinner" />
                ) : (
                  <Link2 size={15} />
                )}
                จับคู่กับทรัพย์ของวันนี้
              </button>
            </div>
            {group.awaitingAnnouncement && !group.available && (
              <p className="small muted">
                วันประมูลในอนาคต · รอประกาศที่ระบุวันนี้ในข้อความ
              </p>
            )}
            <p className="small muted">
              รูปครบ {group.completedAlbums}/{group.eligibleAlbums}{" "}
              โพสต์ที่ใช้กับทรัพย์ · จับคู่ล่าสุด{" "}
              {time(group.mapping.checkedAt || undefined)}
              {group.mapping.pendingPhotos > 0
                ? ` · รออ่าน/ตรวจซ้ำ ${group.mapping.pendingPhotos} รูป`
                : ""}
            </p>
            {group.mapping.unmatched > 0 && (
              <details className="facebook-unmatched">
                <summary>
                  ทรัพย์ที่ยังจับคู่ไม่ได้ {group.mapping.unmatched} รายการ
                </summary>
                {group.mapping.unmatchedProperties.map((property) => (
                  <div key={property.id}>
                    <span>
                      {property.assetSequence} · {property.caseNumber}
                    </span>
                    <button
                      onClick={() =>
                        void onProperty(property.id).catch((error) =>
                          setError(error.message),
                        )
                      }
                    >
                      เปิดทรัพย์
                    </button>
                  </div>
                ))}
              </details>
            )}
            {!group.posts.length && (
              <p className="muted">ยังไม่พบโพสต์ที่ระบุวันประมูลนี้ในข้อความ</p>
            )}
            {group.posts.map((post) => (
              <article
                className="facebook-post"
                key={post.albumKey || post.url}
              >
                <a href={post.url} target="_blank" rel="noreferrer">
                  {post.kind === "result"
                    ? "ผลประมูล"
                    : post.kind === "announcement"
                      ? "ประกาศก่อนประมูล"
                      : "โพสต์"}
                  {" · "}เผยแพร่ {day(post.publishedOn)}{" "}
                  <ExternalLink size={13} />
                </a>
                <p className="small">
                  เก็บแล้ว {post.images.length}{" "}
                  {post.photoCountVerified && post.expectedPhotos
                    ? `จาก ${post.expectedPhotos}`
                    : "(ยังไม่ยืนยันจำนวนทั้งหมด)"}{" "}
                  รูป
                  {" · "}
                  {post.complete
                    ? "รูปครบตามจำนวนที่ทราบ"
                    : "รูปยังไม่ครบหรือยังยืนยันจำนวนไม่ได้"}
                  {" · "}
                  {post.eligible ? "ใช้กับทรัพย์" : "เก็บเป็นประวัติ"}
                </p>
                <details>
                  <summary>อ่านข้อความโพสต์</summary>
                  <p>{post.text}</p>
                </details>
                <div className="facebook-library-images">
                  {post.images.map((image) => (
                    <button
                      key={image.photoId}
                      onClick={() => onImage(image.url)}
                    >
                      <img
                        loading="lazy"
                        src={image.url}
                        alt={`ตารางขายทอดตลาด ${day(group.date)}`}
                      />
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
