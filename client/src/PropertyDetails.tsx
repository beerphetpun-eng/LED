import { useState } from "react";
import {
  Bookmark,
  Eye,
  EyeOff,
  Star,
  X,
  ExternalLink,
  Save,
  RefreshCw,
  LoaderCircle,
  Image as ImageIcon,
} from "lucide-react";
import type {
  CaseBox,
  DetailAction,
  Property,
  UserNotes,
  Tag,
  FacebookLibraryStatus,
} from "./catalog-types";
import { EvidenceImage } from "./EvidenceImage";
import { mapParcels, money, time, today, auctionDay } from "./catalog-api";
import { approximateLocation } from "./approximate-location";

function EvidenceStatus({ property }: { property: Property }) {
  const images = property.evidenceImages;
  if (!images?.photos)
    return (
      <small
        className={property.evidenceReady === false ? "inline-error" : "muted"}
      >
        {property.evidenceReady === false
          ? "ภาพประกาศโหลดไม่ครบ รอเก็บใหม่ในรอบซิงค์"
          : "ภาพเดิม · รอตรวจรูปถ่ายทรัพย์ในรอบซิงค์"}
      </small>
    );
  const { loaded, total } = images.photos;
  const failures = images.photoChecks?.failures || [];
  return (
    <div className="evidence-status">
      <small className={property.evidenceReady ? "muted" : "inline-error"}>
        {total === 0
          ? "ไม่พบรูปถ่ายทรัพย์ในหน้าต้นทาง"
          : `รูปถ่ายทรัพย์ที่โหลดได้ ${loaded}/${total} รูป`}
        {images.previousCaptureKept && " · แสดงภาพประกาศที่เก็บไว้ก่อนหน้า"}
        {!property.evidenceReady && " · ระบบจะตรวจใหม่ในรอบซิงค์"}
      </small>
      {failures.map((failure) => (
        <small className="inline-error" key={failure.url}>
          {failure.kind === "error_page"
            ? "ต้นทางส่ง Error Pages แทนรูป (HTTP 200)"
            : failure.kind === "not_image"
              ? "ต้นทางตอบกลับเป็นข้อมูลที่ไม่ใช่รูปภาพ"
              : failure.kind === "invalid_image"
                ? "ไฟล์รูปจากต้นทางไม่สมบูรณ์"
                : failure.status
                  ? `ต้นทางโหลดรูปไม่ได้ (HTTP ${failure.status})`
                  : "ลองโหลดรูปเดิมซ้ำแล้ว แต่ยังไม่สำเร็จ"}
          {/^https:\/\/asset\.led\.go\.th\/PPKPicture\//i.test(failure.url) && (
            <>
              {" "}
              ·{" "}
              <a href={failure.url} target="_blank" rel="noreferrer">
                เปิดรูปจากต้นทาง
              </a>
            </>
          )}
        </small>
      ))}
      {Boolean(images.photoChecks?.recovered.length) && (
        <small className="muted">
          กู้รูปจาก URL เดิมสำเร็จ {images.photoChecks!.recovered.length} รูป
        </small>
      )}
    </div>
  );
}
export function PropertyDetails({
  property: p,
  onClose,
  onSave,
  detailAction,
  onRefreshDeeds,
  onRefreshPhotos,
  onImage,
  tags,
  tagsReady,
  onTag,
  onManageTags,
  facebookStatus,
  facebookStarting,
  onFacebookSync,
}: {
  property: Property;
  onClose: () => void;
  onSave: (patch: Partial<UserNotes>) => Promise<void>;
  detailAction: DetailAction | null;
  onRefreshDeeds: () => Promise<{ confirmed: number; requested: number }>;
  onRefreshPhotos: () => Promise<{
    checked: number;
    requested: number;
    complete: boolean;
  }>;
  onImage: (url: string, caseBoxes?: CaseBox[]) => void;
  tags: Tag[];
  tagsReady: boolean;
  onTag: (id: string | null) => Promise<void>;
  onManageTags: () => void;
  facebookStatus: FacebookLibraryStatus | null;
  facebookStarting: boolean;
  onFacebookSync: () => Promise<void>;
}) {
  const [pendingPreferences, setPendingPreferences] = useState<Partial<
      Omit<UserNotes, "comment">
    > | null>(null),
    [preferenceMessage, setPreferenceMessage] = useState<{
      text: string;
      error: boolean;
    } | null>(null),
    [commentDraft, setCommentDraft] = useState<string | null>(null),
    [savingComment, setSavingComment] = useState(false),
    [commentError, setCommentError] = useState(""),
    [deedMessage, setDeedMessage] = useState<{
      text: string;
      warning: boolean;
    } | null>(null),
    [photoMessage, setPhotoMessage] = useState<{
      text: string;
      warning: boolean;
    } | null>(null),
    [tagBusy, setTagBusy] = useState(false),
    [tagError, setTagError] = useState(""),
    [facebookError, setFacebookError] = useState("");
  const facebookBusy = facebookStarting || Boolean(facebookStatus?.running);
  async function syncFacebook() {
    if (facebookBusy) return;
    setFacebookError("");
    try {
      await onFacebookSync();
    } catch (error) {
      setFacebookError((error as Error).message);
    }
  }
  async function saveTag(id: string | null) {
    if (tagBusy) return;
    setTagBusy(true);
    setTagError("");
    try {
      await onTag(id);
    } catch (e) {
      setTagError((e as Error).message);
    } finally {
      setTagBusy(false);
    }
  }
  const user = { ...p.user, ...pendingPreferences };
  const comment = commentDraft ?? p.user.comment;
  const photoBusy = detailAction === "photos";
  const deedRefreshing = detailAction === "deeds";
  async function savePreferences(patch: Partial<Omit<UserNotes, "comment">>) {
    if (pendingPreferences) return;
    setPendingPreferences(patch);
    setPreferenceMessage(null);
    try {
      await onSave(patch);
      setPreferenceMessage({ text: "บันทึกแล้ว", error: false });
    } catch (e) {
      setPreferenceMessage({ text: (e as Error).message, error: true });
    } finally {
      setPendingPreferences(null);
    }
  }
  async function saveComment() {
    setSavingComment(true);
    setCommentError("");
    try {
      await onSave({ comment });
      setCommentDraft((draft) => (draft === comment ? null : draft));
    } catch (e) {
      setCommentError((e as Error).message);
    } finally {
      setSavingComment(false);
    }
  }
  const estimate = mapParcels(p).length ? null : approximateLocation(p);
  const auctionDays = p.auctionDates.map(auctionDay);
  const facebookFilter = p.facebook?.caseFilter;
  const facebookPosts = facebookFilter ? (p.facebook?.posts ?? []) : [];
  const next = auctionDays.filter((d) => d >= today()).sort()[0];
  return (
    <aside className="details" aria-label="รายละเอียดทรัพย์">
      <header>
        <span className="eyebrow">PROPERTY DETAILS</span>
        <button aria-label="ปิดรายละเอียด" onClick={onClose}>
          <X size={21} />
        </button>
      </header>
      <div className="details-scroll">
        <div className="detail-overview">
          <div className="detail-title">
            <span className="pill">ลำดับ {p.assetSequence}</span>
            <h2>{p.propertyType}</h2>
            <p>
              {p.subdistrict} · {p.district} · {p.province}
            </p>
          </div>
          <div className="full-price">
            ฿ {money(p.pricing.total)}
            <small>
              {p.pricing.carriesMortgage
                ? "ราคารวมเต็ม · รวมจำนองติดไป"
                : "ราคาประเมินเต็มตามประกาศ"}
            </small>
          </div>
        </div>
        <div className="detail-columns">
          <section className="detail-column" aria-label="ข้อมูลทรัพย์และบันทึก">
            {p.pricing.carriesMortgage && (
              <div className="mortgage-breakdown">
                <div>
                  <span>ราคาประเมิน</span>
                  <strong>฿ {money(p.pricing.appraisal)}</strong>
                </div>
                <div>
                  <span>หนี้จำนองติดไป (ไม่ลด)</span>
                  <strong>+ ฿ {money(p.pricing.mortgageDebt)}</strong>
                </div>
                <details>
                  <summary>เงื่อนไขจำนองจากประกาศ</summary>
                  <p>{p.pricing.mortgageClause}</p>
                </details>
              </div>
            )}
            {p.pricing.warning && (
              <p role="alert" className="inline-error">
                {p.pricing.warning}
              </p>
            )}
            <div className="discounts">
              {p.pricing.options
                .filter((o) => o.discount > 0)
                .map(({ discount, appraisal, total }) => (
                  <div key={discount}>
                    <small>ลด {discount}%</small>
                    <strong>฿ {money(total)}</strong>
                    {p.pricing.carriesMortgage && (
                      <small>
                        {money(appraisal)} + {money(p.pricing.mortgageDebt)}
                      </small>
                    )}
                  </div>
                ))}
            </div>
            <p className="muted small">
              {p.pricing.carriesMortgage &&
                "ลดเฉพาะราคาประเมิน หนี้จำนองติดไปคงเดิมทุกนัด · "}
              ราคาลดเป็นการคำนวณประกอบการพิจารณา
              ไม่ใช่ราคาเริ่มประมูลที่ยืนยันโดยต้นทาง
            </p>
            <h3>วันประมูลตามประกาศ</h3>
            <div className="auction-dates">
              {p.auctionDates.map((d) => (
                <span
                  key={d}
                  className={
                    auctionDay(d) < today()
                      ? "past"
                      : auctionDay(d) === next
                        ? "next"
                        : "future"
                  }
                >
                  {d}
                  {auctionDay(d) === next && <small>นัดถัดไป</small>}
                </span>
              ))}
              {!p.auctionDates.length && (
                <span className="muted">ยังอ่านวันที่ไม่ได้</span>
              )}
            </div>
            <dl className="facts">
              <dt>เลขคดีแดง</dt>
              <dd>{p.caseNumber || "ไม่พบ"}</dd>
              <dt>ทรัพย์ลำดับที่</dt>
              <dd>{p.assetSequence}</dd>
              <dt>ชุดการขาย</dt>
              <dd>{p.saleLot}</dd>
              <dt>โจทก์</dt>
              <dd>{p.plaintiff || "ไม่พบ"}</dd>
              <dt>เลขโฉนด / เอกสารสิทธิ</dt>
              <dd>{p.landDocument || p.deed || "ไม่พบ"}</dd>
              <dt>เนื้อที่</dt>
              <dd>{p.areaText}</dd>
              <dt>ซิงค์ครั้งแรก</dt>
              <dd>{time(p.firstSeen)}</dd>
              <dt>ซิงค์ล่าสุด</dt>
              <dd>
                {time(p.lastSeen)} · {p.syncCount} รอบ
              </dd>
            </dl>
            <section className="personal">
              <h3>บันทึกของคุณ</h3>
              <fieldset
                className="property-preferences"
                aria-label="บันทึกอัตโนมัติ"
                disabled={!!pendingPreferences}
              >
                <div className="property-visibility-actions">
                  <button
                    className={user.bookmarked ? "bookmark active" : "bookmark"}
                    aria-pressed={user.bookmarked}
                    onClick={() =>
                      void savePreferences({ bookmarked: !user.bookmarked })
                    }
                  >
                    <Bookmark
                      size={17}
                      fill={user.bookmarked ? "currentColor" : "none"}
                    />
                    {user.bookmarked ? "บุ๊กมาร์กแล้ว" : "บุ๊กมาร์กทรัพย์"}
                  </button>
                  <button
                    className={user.hidden ? "bookmark active" : "bookmark"}
                    aria-pressed={Boolean(user.hidden)}
                    onClick={() =>
                      void savePreferences({ hidden: !user.hidden })
                    }
                  >
                    {user.hidden ? <Eye size={17} /> : <EyeOff size={17} />}
                    {user.hidden ? "เลิกซ่อนทรัพย์" : "ซ่อนทรัพย์"}
                  </button>
                </div>
                <div className="stars" aria-label="ให้คะแนนทรัพย์">
                  <button
                    className={user.stars === 0 ? "chosen" : ""}
                    aria-label="ให้ 0 ดาว"
                    aria-pressed={user.stars === 0}
                    onClick={() => void savePreferences({ stars: 0 })}
                  >
                    0
                  </button>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      aria-label={`ให้ ${n} ดาว`}
                      aria-pressed={user.stars === n}
                      onClick={() => void savePreferences({ stars: n })}
                    >
                      <Star
                        size={23}
                        fill={user.stars >= n ? "currentColor" : "none"}
                      />
                    </button>
                  ))}
                  <small>{user.stars}/5</small>
                </div>
                <label>
                  สถานะประมูลที่คุณระบุ
                  <select
                    value={user.auctionStatus}
                    onChange={(e) =>
                      void savePreferences({ auctionStatus: e.target.value })
                    }
                  >
                    <option value="">ยังไม่ระบุ</option>
                    <option value="auctioning">ยังอยู่ในสถานะประมูล</option>
                    <option value="ended">จบการประมูลแล้ว</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={user.protected}
                    onChange={(e) =>
                      void savePreferences({ protected: e.target.checked })
                    }
                  />
                  ห้ามลบอัตโนมัติ
                </label>
              </fieldset>
              <small
                role="status"
                className={preferenceMessage?.error ? "inline-error" : "muted"}
              >
                {pendingPreferences
                  ? "กำลังบันทึก…"
                  : preferenceMessage?.text || "บันทึกอัตโนมัติเมื่อเปลี่ยน"}
              </small>
            </section>
            <section className="property-tag" aria-label="แท็กทรัพย์">
              <label>
                แท็กทรัพย์
                <div className="property-tag-select">
                  <select
                    aria-label="เลือกแท็กทรัพย์"
                    value={p.tag?.id || ""}
                    disabled={!tagsReady || tagBusy}
                    onChange={(e) => void saveTag(e.target.value || null)}
                  >
                    <option value="">ไม่ติดแท็ก</option>
                    {p.tag && !tags.some((tag) => tag.id === p.tag?.id) && (
                      <option value={p.tag.id}>{p.tag.name}</option>
                    )}
                    {tags.map((tag) => (
                      <option key={tag.id} value={tag.id}>
                        {tag.name}
                      </option>
                    ))}
                  </select>
                  {p.tag && (
                    <button
                      aria-label="ถอดแท็กทรัพย์"
                      title="ถอดแท็ก"
                      disabled={!tagsReady || tagBusy}
                      onClick={() => void saveTag(null)}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              </label>
              <small className="muted" role="status">
                {tagBusy
                  ? "กำลังบันทึกแท็ก…"
                  : "เลือกได้หนึ่งแท็ก · บันทึกทันที"}
              </small>
              {tagError && (
                <small className="inline-error" role="alert">
                  {tagError}
                </small>
              )}
              {!tagsReady && (
                <small className="inline-error">
                  ระบบแท็กยังไม่พร้อม ต้องเริ่ม Land Radar เวอร์ชันใหม่
                </small>
              )}
              <button className="tag-manage-link" onClick={onManageTags}>
                จัดการแท็ก
              </button>
            </section>
            <section className="property-comment" aria-label="คอมเมนต์">
              <label>
                คอมเมนต์
                <textarea
                  value={comment}
                  maxLength={10000}
                  rows={3}
                  placeholder="จดรายละเอียดที่สนใจ…"
                  onChange={(e) => {
                    setCommentDraft(e.target.value);
                    setCommentError("");
                  }}
                />
              </label>
              {commentError && (
                <small role="alert" className="inline-error">
                  {commentError}
                </small>
              )}
              <button
                className="primary"
                disabled={comment === p.user.comment || savingComment}
                onClick={() => void saveComment()}
              >
                <Save size={15} />
                {savingComment ? "กำลังบันทึก…" : "บันทึกคอมเมนต์"}
              </button>
            </section>
          </section>
          <section
            className="detail-column detail-evidence"
            aria-label="ภาพและหลักฐาน"
          >
            <div className="detail-section-heading">
              <h3>ภาพประกาศกรมบังคับคดี</h3>
              <button
                type="button"
                disabled={detailAction !== null}
                aria-busy={photoBusy}
                onClick={async () => {
                  setPhotoMessage(null);
                  try {
                    const result = await onRefreshPhotos();
                    setPhotoMessage({
                      text: result.complete
                        ? "รีเฟรชแล้ว รูปประกาศครบ"
                        : `ตรวจได้ ${result.checked}/${result.requested} รายการย่อย รูปจากต้นทางยังไม่ครบ`,
                      warning: !result.complete,
                    });
                  } catch (e) {
                    setPhotoMessage({
                      text: (e as Error).message,
                      warning: true,
                    });
                  }
                }}
              >
                {photoBusy ? (
                  <LoaderCircle
                    size={15}
                    className="action-spinner"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw size={15} aria-hidden="true" />
                )}
                {photoBusy ? "กำลังรีเฟรชรูปประกาศ…" : "รีเฟรชรูปประกาศ"}
              </button>
            </div>
            {photoMessage && (
              <p
                role="status"
                className={photoMessage.warning ? "inline-error" : "small"}
              >
                {photoMessage.text}
              </p>
            )}
            {p.error && <p className="inline-error">{p.error}</p>}
            {p.screenshotUrl && (
              <button
                className="evidence"
                onClick={() => onImage(p.screenshotUrl)}
              >
                <img src={p.screenshotUrl} alt="ภาพประกาศกรมบังคับคดี" />
                <span>
                  <ImageIcon size={15} />
                  ขยายภาพประกาศต้นฉบับ
                </span>
              </button>
            )}
            {p.screenshotUrl && (
              <p className="small">
                <EvidenceStatus property={p.assetComponents?.[0] || p} />
              </p>
            )}
            {(p.assetComponents?.length || 0) > 1 && (
              <section>
                <h3>ทรัพย์ย่อยในประกาศขายรวม ({p.assetComponents!.length})</h3>
                <p className="small muted">
                  ราคาเต็มด้านบนเป็นราคาของประกาศขายรวม
                  ตรวจเงื่อนไขจากภาพต้นฉบับของแต่ละรายการ
                </p>
                <div className="evidence-pair">
                  {p.assetComponents!.map((c) => (
                    <button
                      key={c.componentKey}
                      onClick={() => onImage(c.screenshotUrl)}
                    >
                      <img
                        loading="lazy"
                        src={c.screenshotUrl}
                        alt={`ประกาศทรัพย์ย่อย เลขที่ ${c.address || "ไม่ระบุ"}`}
                      />
                      <span>
                        เลขที่ {c.address || "ไม่ระบุ"} · {c.areaText}
                        <EvidenceStatus property={c} />
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            <div className="detail-section-heading">
              <h3>หลักฐาน LandsMaps</h3>
              {p.deed && (
                <button
                  type="button"
                  disabled={detailAction !== null}
                  aria-busy={deedRefreshing}
                  onClick={async () => {
                    setDeedMessage(null);
                    try {
                      const { confirmed, requested } = await onRefreshDeeds();
                      setDeedMessage({
                        text: `ยืนยันพิกัดและหลักฐานได้ ${confirmed}/${requested} โฉนด`,
                        warning: confirmed < requested,
                      });
                    } catch (error) {
                      setDeedMessage({
                        text: (error as Error).message,
                        warning: true,
                      });
                    }
                  }}
                >
                  {deedRefreshing ? (
                    <LoaderCircle
                      size={15}
                      className="action-spinner"
                      aria-hidden="true"
                    />
                  ) : (
                    <RefreshCw size={15} aria-hidden="true" />
                  )}
                  {deedRefreshing ? "กำลังรีเฟรชโฉนด…" : "รีเฟรชโฉนด"}
                </button>
              )}
            </div>
            {deedMessage && (
              <p
                role="status"
                className={deedMessage.warning ? "inline-error" : "small"}
              >
                {deedMessage.text}
              </p>
            )}
            {estimate && (
              <p className="info-note">
                พิกัดโดยประมาณอิงพื้นที่ {estimate.area}{" "}
                ตำแหน่งแปลงยังไม่ได้รับการยืนยัน
              </p>
            )}
            {p.parcels.length === 0 && (
              <p className="muted">ยังไม่มีพิกัดที่ยืนยันได้</p>
            )}
            {p.parcels.map((v) => (
              <div className="parcel" key={v.deed}>
                <strong>โฉนด {v.deed}</strong>
                <p>
                  {v.latitude !== null && v.longitude !== null ? (
                    <a
                      className="text-link"
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.latitude},${v.longitude}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      title="เปิดพิกัดนี้ใน Google Maps"
                    >
                      {v.latitude}, {v.longitude} <ExternalLink size={13} />
                    </a>
                  ) : (
                    "ยังไม่พบพิกัด"
                  )}
                </p>
                <div className="evidence-pair">
                  {[
                    [v.evidenceUrl, "ภาพพร้อมข้อมูลแปลง"],
                    [v.mapEvidenceUrl, "ภาพพื้นหลังหลังปิดหน้าต่าง"],
                  ].map(([url, label]) =>
                    url ? (
                      <button key={url} onClick={() => onImage(url)}>
                        <img src={url} alt={label} />
                        <span>{label}</span>
                      </button>
                    ) : null,
                  )}
                </div>
                <small
                  className={
                    v.backgroundReady === false ? "inline-error" : "muted"
                  }
                >
                  {v.note}
                </small>
                {v.lookupWarning && (
                  <p className="inline-error">
                    ค้นซ้ำล่าสุด: {v.lookupWarning} ·
                    ยังใช้พิกัดที่ยืนยันไว้เดิม
                  </p>
                )}
              </div>
            ))}
            <section className="facebook">
              <div className="facebook-detail-heading">
                <h3>ประกาศและผลการขายจาก Facebook</h3>
                <button
                  disabled={facebookBusy || !p.auctionDates?.length}
                  aria-busy={facebookBusy}
                  onClick={() => void syncFacebook()}
                >
                  {facebookBusy ? (
                    <LoaderCircle size={16} className="action-spinner" />
                  ) : (
                    <RefreshCw size={16} />
                  )}
                  {facebookBusy ? "กำลังซิงค์ Facebook…" : "ดึงข้อมูล Facebook"}
                </button>
              </div>
              <p className="small muted">
                ดึงโพสต์และรูปครบทุกวันประมูลของทรัพย์นี้
                แล้วจับคู่ให้ทรัพย์ทั้งหมดที่ใช้วันเดียวกัน
              </p>
              {facebookBusy && (
                <p className="small" role="status">
                  {facebookStatus?.progress?.message ||
                    "กำลังเริ่มซิงค์โพสต์และจับคู่ทรัพย์ที่เกี่ยวข้อง…"}
                </p>
              )}
              {(facebookError || facebookStatus?.lastError) && (
                <p role="alert" className="inline-error">
                  {facebookError || facebookStatus?.lastError}
                </p>
              )}
              {p.facebook?.checkedAt && (
                <p className="small muted">
                  คลังกลางอัปเดตเมื่อ {time(p.facebook.checkedAt)}
                </p>
              )}
              {!facebookFilter && (
                <p className="muted">
                  {p.facebook?.posts?.length
                    ? "รอผลคัดเลขคดีจากคลังกลาง"
                    : "คลังกลางยังไม่มีอัลบั้มที่ตรงกับวันประมูลของทรัพย์นี้"}
                </p>
              )}
              {facebookFilter && (
                <div className="small" role="status">
                  {facebookFilter.status === "scanning" && (
                    <p>
                      กำลังคัดเลขคดีจากคลังกลาง ({facebookFilter.checked}/
                      {facebookFilter.total} รูป)
                    </p>
                  )}
                  {facebookFilter.matched > 0 && (
                    <p>
                      จับคู่ทรัพย์คดี {p.caseNumber} ได้{" "}
                      {facebookFilter.matched} รูป
                    </p>
                  )}
                  {Boolean(facebookFilter.verified) && (
                    <p className="muted">
                      ตรวจเลขคดีกับภาพต้นฉบับโดยตรงแล้ว{" "}
                      {facebookFilter.verified} รูป ·
                      เก็บผลตรวจผูกกับไฟล์ต้นฉบับ
                    </p>
                  )}
                  {facebookFilter.status === "no_match" && (
                    <p>
                      ยังจับคู่เลขคดี {p.caseNumber} ไม่ได้จาก{" "}
                      {facebookFilter.checked} รูปที่อ่านด้วย OCR
                    </p>
                  )}
                  {Boolean(facebookFilter.corroborated) && (
                    <p className="muted">
                      จับคู่ด้วยลำดับและโจทก์ตรงกัน{" "}
                      {facebookFilter.corroborated} รูป ·
                      เลขคดีในภาพคล้ายพิมพ์ตกหล่น
                    </p>
                  )}
                  {facebookFilter.status === "no_case" && (
                    <p>ทรัพย์นี้ไม่มีเลขคดีในรูปแบบที่ใช้คัดรูปได้</p>
                  )}
                  {facebookFilter.incomplete > 0 && (
                    <p className="muted">
                      คลังยังมี {facebookFilter.incomplete}{" "}
                      อัลบั้มที่ดึงรูปไม่ครบ
                    </p>
                  )}
                  {facebookFilter.unreadable > 0 && (
                    <p className="muted">
                      อ่านเลขคดีไม่ได้ {facebookFilter.unreadable} รูป
                      จะลองตรวจอีกครั้ง
                    </p>
                  )}
                  {facebookFilter.status === "no_match" &&
                    Boolean(facebookFilter.uncertainRows) && (
                      <p className="muted">
                        ภาพที่เกี่ยวข้องยังมีช่องเลขคดีอ่านไม่ชัด
                        จึงยังยืนยันไม่ได้ว่าไม่มีเลขคดีนี้ในตาราง
                        ตรวจรูปต้นฉบับได้ในคลัง Facebook
                      </p>
                    )}
                </div>
              )}
              {facebookPosts.map((post) => (
                <article className="facebook-post" key={post.url}>
                  <a href={post.url} target="_blank" rel="noreferrer">
                    {post.match.kind === "result"
                      ? "ผลประมูล"
                      : "ประกาศก่อนประมูล"}
                    {" · "}วันประมูล {post.match.date}{" "}
                    <ExternalLink size={13} />
                  </a>
                  <p className="small muted">เผยแพร่ {post.publishedOn}</p>
                  {post.photoCountVerified &&
                    post.expectedPhotos != null &&
                    post.downloadedPhotos != null && (
                      <p className="small muted">
                        ดึงได้ {post.downloadedPhotos} จาก {post.expectedPhotos}{" "}
                        รูป
                      </p>
                    )}
                  {!post.photoCountVerified && (
                    <p className="small muted">
                      Facebook ยังไม่แสดงจำนวนรูปทั้งหมดของโพสต์นี้
                    </p>
                  )}
                  <details>
                    <summary>อ่านข้อความโพสต์</summary>
                    <p>{post.text}</p>
                  </details>
                  <div className="facebook-images">
                    {post.images.map((im) => (
                      <button
                        key={im.photoId}
                        onClick={() => onImage(im.url, im.caseBoxes)}
                      >
                        <EvidenceImage
                          lazy
                          url={im.url}
                          boxes={im.caseBoxes}
                          alt={"ตารางประกาศขายทอดตลาดฉบับเต็ม"}
                        />
                        {im.matchProof && (
                          <span className="facebook-match-proof">
                            ในภาพ: {im.matchProof.observedCaseNumber} · ลำดับ{" "}
                            {im.matchProof.sequence} · โจทก์{" "}
                            {im.matchProof.plaintiff}
                            <br />
                            {im.matchProof.reason}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          </section>
        </div>
      </div>
    </aside>
  );
}
