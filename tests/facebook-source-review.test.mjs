import test from "node:test";
import assert from "node:assert/strict";
import {
  facebookSourceContext,
  facebookSearchCheckedAt,
  facebookStageReview,
} from "../server/domain/facebook-source-review.mjs";
import { facebookLibraryGroups } from "../server/domain/facebook-library.mjs";
const local = {
  id: "cm",
  rawText:
    "ติดต่อ สำนักงานบังคับคดี/กอง\nเชียงใหม่\nสถานที่จำหน่าย\nจังหวัดเชียงใหม่",
};
const foreign = {
  id: "other",
  rawText:
    "ติดต่อ สำนักงานบังคับคดี/กอง\nล้มละลาย 1\nสถานที่จำหน่าย\nกรุงเทพมหานคร",
};
const missing = { required: true, photoComplete: false, eligibleAlbums: 0 };
test("source context requires explicit office and Bangkok sale evidence and retains mixed/unknown cases", () => {
  assert.equal(facebookSourceContext([foreign]).scope, "other_office");
  assert.equal(facebookSourceContext([local, foreign]).scope, "mixed");
  assert.equal(
    facebookSourceContext([local, foreign]).otherOfficeProperties,
    1,
  );
  assert.equal(
    facebookSourceContext([
      { rawText: "ติดต่อ สำนักงานบังคับคดี/กอง\nหน่วยงานอื่น" },
    ]).scope,
    "local_or_unknown",
  );
  assert.equal(facebookSourceContext([{}]).otherOfficeProperties, 0);
  assert.equal(facebookSourceContext([]).scope, "local_or_unknown");
});
test("an unobserved post is never declared absent and future results remain not due", () => {
  const context = facebookSourceContext([local]),
    time = "2026-12-25T01:00:00Z";
  const review = facebookStageReview(
    missing,
    "2026-12-24",
    "2026-12-25",
    context,
    time,
  );
  assert.equal(review.status, "not_observed");
  assert.match(review.message, /ยังยืนยันไม่ได้ว่าไม่มีโพสต์/);
  assert.equal(
    facebookStageReview(missing, "2026-12-24", "2026-12-25", context, null)
      .status,
    "not_checked",
  );
  assert.equal(
    facebookStageReview(missing, "2027-01-14", "2026-12-25", context, time)
      .status,
    "awaiting_announcement",
  );
  assert.equal(
    facebookStageReview(
      { ...missing, required: false },
      "2027-01-14",
      "2026-12-25",
      facebookSourceContext([foreign]),
      time,
    ).status,
    "not_due",
  );
  assert.equal(
    facebookStageReview(
      missing,
      "2026-12-24",
      "2026-12-25",
      facebookSourceContext([foreign]),
      time,
    ).status,
    "other_office",
  );
  assert.equal(
    facebookStageReview(
      { ...missing, photoComplete: true },
      "2026-12-24",
      "2026-12-25",
      context,
      time,
    ).status,
    "complete",
  );
  assert.equal(
    facebookStageReview(
      { ...missing, eligibleAlbums: 1 },
      "2026-12-24",
      "2026-12-25",
      context,
      time,
    ).status,
    "incomplete_album",
  );
});
test("search timestamps are kind scoped and never borrowed from another kind or mapping job", () => {
  const index = {
    checkedAt: "2026-12-24T20:00:00Z",
    discovery: {
      "2026-12-24": {
        checkedAt: "2026-12-25T09:00:00Z",
        stages: { result: { checkedAt: "2026-12-25T09:00:00Z" } },
      },
    },
  };
  assert.equal(
    facebookSearchCheckedAt(index, "2026-12-24", "announcement"),
    index.checkedAt,
  );
  assert.equal(
    facebookSearchCheckedAt(index, "2026-12-24", "result"),
    "2026-12-25T09:00:00Z",
  );
  assert.equal(
    facebookSearchCheckedAt(
      {
        discovery: {
          "2026-12-24": { stages: { result: { checkedAt: "invalid" } } },
        },
      },
      "2026-12-24",
      "result",
    ),
    null,
  );
  const groups = facebookLibraryGroups(
    index,
    [{ ...foreign, auctionDates: ["24/12/2569", "14/01/2570"] }],
    "2026-12-25",
  );
  assert.equal(groups[1].sourceContext.scope, "other_office");
  assert.equal(groups[1].stages[0].review.status, "other_office");
  assert.equal(groups[0].stages[1].checkedAt, null);
  assert.equal(groups[0].stages[1].review.status, "not_due");
});
