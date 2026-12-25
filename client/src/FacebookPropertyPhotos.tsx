import { ExternalLink } from "lucide-react";
import type { CaseBox, FacebookResult } from "./catalog-types";
import { EvidenceImage } from "./EvidenceImage";
import { time } from "./catalog-api";
import {
  facebookDay,
  facebookKindLabel,
  facebookStageText,
} from "./facebook-view";

function Post({
  post,
  onImage,
}: {
  post: FacebookResult["posts"][number];
  onImage: (url: string, boxes?: CaseBox[]) => void;
}) {
  return (
    <article className="facebook-post">
      <a href={post.url} target="_blank" rel="noreferrer">
        โพสต์{facebookKindLabel(post.match.kind)} · เผยแพร่{" "}
        {post.publishedAt
          ? time(post.publishedAt)
          : facebookDay(post.publishedOn)}{" "}
        <ExternalLink size={13} />
      </a>
      <details>
        <summary>อ่านข้อความโพสต์</summary>
        <p>{post.text}</p>
      </details>
      <div className="facebook-images">
        {post.images.map((image) => (
          <button
            key={image.photoId}
            onClick={() => onImage(image.url, image.caseBoxes)}
          >
            <EvidenceImage
              lazy
              url={image.url}
              boxes={image.caseBoxes}
              alt={`ตาราง${facebookKindLabel(post.match.kind)}ที่ตรงเลขคดี`}
            />
            {image.matchProof && (
              <span className="facebook-match-proof">
                ในภาพ: {image.matchProof.observedCaseNumber} · ลำดับ{" "}
                {image.matchProof.sequence} · โจทก์ {image.matchProof.plaintiff}
                <br />
                {image.matchProof.reason}
              </span>
            )}
          </button>
        ))}
      </div>
    </article>
  );
}
export function FacebookPropertyPhotos({
  groups,
  fallbackPosts,
  caseNumber,
  onImage,
}: {
  groups: FacebookResult["dateGroups"];
  fallbackPosts: FacebookResult["posts"];
  caseNumber: string;
  onImage: (url: string, boxes?: CaseBox[]) => void;
}) {
  if (!groups)
    return (
      <div className="facebook-stage-grid">
        {(["announcement", "result"] as const).map((kind) => (
          <section className="facebook-kind-card" key={kind}>
            <h4>{facebookKindLabel(kind)}</h4>
            {fallbackPosts
              .filter((post) => post.match.kind === kind)
              .map((post) => (
                <Post key={post.url} post={post} onImage={onImage} />
              ))}
          </section>
        ))}
      </div>
    );
  return (
    <div className="facebook-property-dates">
      {groups.map((group, index) => (
        <details
          className="facebook-property-date"
          key={group.date}
          open={index === 0}
          data-auction-date={group.date}
        >
          <summary>
            <strong>{facebookDay(group.date)}</strong>
            <span>
              ประกาศตรงคดี{" "}
              {group.stages.find((stage) => stage.kind === "announcement")
                ?.caseFilter?.matched || 0}{" "}
              รูป · ผลตรงคดี{" "}
              {group.stages.find((stage) => stage.kind === "result")?.caseFilter
                ?.matched || 0}{" "}
              รูป
            </span>
          </summary>
          <div className="facebook-stage-grid">
            {group.stages.map((stage) => (
              <section
                className={`facebook-kind-card ${stage.state}`}
                key={stage.kind}
                data-facebook-kind={stage.kind}
              >
                <h4>{facebookKindLabel(stage.kind)}</h4>
                <p
                  className={`small ${stage.photoComplete ? "facebook-photo-complete" : "muted"}`}
                >
                  {facebookStageText(stage)}
                  {stage.required
                    ? ` · คลังเก็บ ${stage.downloadedPhotos}/${stage.expectedPhotos ?? "?"} รูป`
                    : ""}
                </p>
                {stage.caseFilter && (
                  <p className="small">
                    ตรวจ {stage.caseFilter.checked}/{stage.caseFilter.total} รูป
                    · ตรงคดี {stage.caseFilter.matched} รูป
                  </p>
                )}
                {stage.caseFilter?.status === "scanning" && (
                  <p className="small" role="status">
                    กำลังคัดเลขคดีจากชุดนี้…
                  </p>
                )}
                {stage.caseFilter?.status === "no_match" && (
                  <p className="small muted">
                    ยังไม่พบเลขคดี {caseNumber} ตรงในชุดนี้
                  </p>
                )}
                {Boolean(stage.caseFilter?.unreadable) && (
                  <p className="small muted">
                    อ่านไม่ได้ {stage.caseFilter?.unreadable} รูป รอตรวจซ้ำ
                  </p>
                )}
                {stage.required && !stage.downloadedPhotos && (
                  <p className="small muted">
                    ยังไม่มีรูป{facebookKindLabel(stage.kind)}
                    ที่ระบุวันประมูลนี้ในคลัง
                  </p>
                )}
                {stage.posts.map((post) => (
                  <Post key={post.url} post={post} onImage={onImage} />
                ))}
              </section>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}
