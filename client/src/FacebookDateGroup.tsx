import { useState } from "react";
import { OfficialAuctionReports } from "./OfficialAuctionReports";
import {
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  Link2,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import type {
  FacebookKind,
  FacebookLibraryData,
  FacebookLibraryStatus,
  FacebookMapping,
} from "./catalog-types";
import { time } from "./catalog-api";
import {
  facebookDay,
  facebookKindLabel,
  facebookStageText,
} from "./facebook-view";

function Unmatched({
  mapping,
  onProperty,
}: {
  mapping: FacebookMapping;
  onProperty: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="facebook-unmatched"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>ยังจับคู่ชุดนี้ไม่ได้ {mapping.unmatched} รายการ</summary>
      {open &&
        mapping.unmatchedProperties.map((property) => (
          <div key={property.id}>
            <span>
              {property.assetSequence} · {property.caseNumber}
            </span>
            <button onClick={() => onProperty(property.id)}>เปิดทรัพย์</button>
          </div>
        ))}
    </details>
  );
}
export function FacebookDateGroup({
  group,
  running,
  current,
  onSync,
  onMap,
  onImage,
  onProperty,
}: {
  group: FacebookLibraryData["groups"][number];
  running: boolean;
  current: FacebookLibraryStatus;
  onSync: (date: string, kind?: FacebookKind) => Promise<void>;
  onMap: (date: string, kind?: FacebookKind) => Promise<void>;
  onImage: (url: string) => void;
  onProperty: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="facebook-date-group"
      data-auction-date={group.date || "unknown"}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <strong>{facebookDay(group.date)}</strong>
        <span>
          {group.properties} ทรัพย์ · {group.posts.length} โพสต์
        </span>
        {Boolean(group.sourceContext?.otherOfficeProperties) && (
          <span className="facebook-stage pending">
            สำนักงานอื่น {group.sourceContext?.otherOfficeProperties} ทรัพย์
          </span>
        )}
        {Boolean(group.officialReports?.length) && (
          <span className="facebook-stage">
            เว็บกรม: ยืนยัน{" "}
            {
              group.officialReports!.filter(
                (report) => report.status === "matched",
              ).length
            }
            /{group.officialReports!.length} ทรัพย์
          </span>
        )}
        {group.stages?.map((stage) => (
          <span
            key={stage.kind}
            className={`facebook-stage ${stage.photoComplete ? "complete" : "pending"}`}
          >
            {stage.photoComplete ? (
              <CheckCircle2 size={15} />
            ) : (
              <CircleDashed size={15} />
            )}
            {facebookKindLabel(stage.kind)}: {facebookStageText(stage)}
            {stage.required && stage.eligibleAlbums > 0
              ? ` ${stage.downloadedPhotos}/${stage.expectedPhotos ?? "?"}`
              : ""}
          </span>
        ))}
      </summary>
      {open && (
        <div className="facebook-date-content">
          <OfficialAuctionReports
            reports={group.officialReports}
            onImage={onImage}
            onProperty={onProperty}
          />
          {!group.stages && (
            <p role="status">รอ backend รุ่นที่แยกชุดประกาศและผลประมูล</p>
          )}
          {group.checkedAt && (
            <p className="small muted">ค้นล่าสุด {time(group.checkedAt)}</p>
          )}
          {group.sourceContext?.message && (
            <p className="small inline-error">
              {group.sourceContext.offices.join(" · ")} ·{" "}
              {group.sourceContext.message}
            </p>
          )}
          <div className="facebook-day-actions">
            <button
              disabled={running || !group.date}
              onClick={() => void onSync(group.date!)}
            >
              <RefreshCw size={15} />
              ซิงค์ทั้งสองชุดของวันนี้
            </button>
            <button
              disabled={running || !group.date || !group.downloadedPhotos}
              onClick={() => void onMap(group.date!)}
            >
              <Link2 size={15} />
              จับคู่ทั้งสองชุด
            </button>
          </div>
          <div className="facebook-stage-grid">
            {group.stages?.map((stage) => {
              const busy =
                running &&
                (!current.activeDate || current.activeDate === group.date) &&
                (!current.activeKind || current.activeKind === stage.kind);
              return (
                <section
                  className={`facebook-kind-card ${stage.state}`}
                  key={stage.kind}
                  data-facebook-kind={stage.kind}
                >
                  <h3>{facebookKindLabel(stage.kind)}</h3>
                  <p
                    className={`facebook-stage ${stage.photoComplete ? "complete" : "pending"}`}
                  >
                    {stage.photoComplete ? (
                      <CheckCircle2 size={16} />
                    ) : (
                      <CircleDashed size={16} />
                    )}{" "}
                    {facebookStageText(stage)}
                  </p>
                  {stage.review && !stage.photoComplete && stage.required && (
                    <p
                      className="small muted"
                      data-facebook-review={stage.review.status}
                    >
                      {stage.review.message}
                    </p>
                  )}
                  {stage.required ? (
                    <>
                      <p className="small">
                        เก็บ {stage.downloadedPhotos}/
                        {stage.expectedPhotos ?? "?"} รูป ·{" "}
                        {stage.completedAlbums}/{stage.eligibleAlbums} โพสต์ครบ
                      </p>
                      <p className="small">
                        จับคู่ {stage.mapping.matched}/{stage.mapping.total}{" "}
                        ทรัพย์{" "}
                        {stage.mapping.complete ? "· ครบแล้ว" : "· ยังไม่ครบ"}
                        {stage.mapping.pendingPhotos
                          ? ` · รออ่าน/ตรวจ ${stage.mapping.pendingPhotos} รูป`
                          : ""}
                      </p>
                      <p className="small muted">
                        ค้นรูปล่าสุด {time(stage.checkedAt || undefined)}
                      </p>
                      <p className="small muted">
                        จับคู่ล่าสุด{" "}
                        {time(stage.mapping.checkedAt || undefined)}
                      </p>
                    </>
                  ) : (
                    <p className="small muted">
                      ยังไม่ถึงวันประมูล จะแยกเก็บผลเมื่อมีโพสต์ระบุวันประมูลนี้
                    </p>
                  )}
                  <div className="facebook-day-actions">
                    <button
                      disabled={running || !stage.required || !group.date}
                      aria-label={`ซิงค์${facebookKindLabel(stage.kind)} ${group.date}`}
                      onClick={() => void onSync(group.date!, stage.kind)}
                    >
                      {busy && current.activePhase === "photos" ? (
                        <LoaderCircle size={15} className="action-spinner" />
                      ) : (
                        <RefreshCw size={15} />
                      )}
                      ซิงค์ชุดนี้
                    </button>
                    <button
                      disabled={
                        running || !group.date || !stage.downloadedPhotos
                      }
                      aria-label={`จับคู่${facebookKindLabel(stage.kind)} ${group.date}`}
                      onClick={() => void onMap(group.date!, stage.kind)}
                    >
                      {busy && current.activePhase === "mapping" ? (
                        <LoaderCircle size={15} className="action-spinner" />
                      ) : (
                        <Link2 size={15} />
                      )}
                      จับคู่ชุดนี้
                    </button>
                  </div>
                  {stage.required && !stage.posts.length && (
                    <p className="muted">
                      ยังไม่มีโพสต์{facebookKindLabel(stage.kind)}
                      วันที่ตรงในคลัง
                    </p>
                  )}
                  {stage.posts.length > 0 && stage.mapping.unmatched > 0 && (
                    <Unmatched
                      mapping={stage.mapping}
                      onProperty={onProperty}
                    />
                  )}
                  {stage.posts.map((post) => (
                    <article
                      className="facebook-post"
                      key={post.albumKey || post.url}
                    >
                      <a href={post.url} target="_blank" rel="noreferrer">
                        เผยแพร่{" "}
                        {post.publishedAt
                          ? time(post.publishedAt)
                          : facebookDay(post.publishedOn)}{" "}
                        <ExternalLink size={13} />
                      </a>
                      <p className="small muted">
                        {post.images.length}/
                        {post.photoCountVerified ? post.expectedPhotos : "?"}{" "}
                        รูป ·{" "}
                        {post.complete
                          ? "ครบตามจำนวนที่ยืนยัน"
                          : "ยังไม่ครบ/ยังไม่ยืนยันจำนวน"}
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
                              alt={`${facebookKindLabel(stage.kind)} ${facebookDay(group.date)}`}
                            />
                          </button>
                        ))}
                      </div>
                    </article>
                  ))}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </details>
  );
}
