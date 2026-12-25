import test from "node:test";
import assert from "node:assert/strict";
import { facebookLibraryGroups } from "../server/domain/facebook-library.mjs";
import {
  facebookKind,
  facebookPropertyGroups,
  missingFacebookStages,
  prioritizeFacebookStages,
} from "../server/domain/facebook-stages.mjs";
import { selectFacebookPosts } from "../server/domain/catalog.mjs";

const album = (kind, number = 1, overrides = {}) => ({
  url: `${kind}${number}`,
  albumKey: `pcb.${kind}${number}`,
  text:
    kind === "announcement"
      ? "บัญชีขายทอดตลาดทรัพย์ วันที่ 24 ธันวาคม 2569"
      : "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 24 ธันวาคม 2569",
  publishedOn: kind === "announcement" ? "2026-12-23" : "2026-12-25",
  photoCountVerified: true,
  expectedPhotos: 1,
  images: [
    { photoId: `${kind}${number}`, url: `/evidence/fb-${kind}${number}.jpg` },
  ],
  ...overrides,
});
const property = {
  id: "one",
  caseNumber: "ผบE123/66",
  auctionDates: ["24/12/2569"],
  user: { hidden: true },
};
const indexes = (posts) =>
  new Map(
    posts.flatMap((post) =>
      post.images.map((image) => [
        image.url,
        { column: { "ผบE123/66": [{ x: 0, y: 0, width: 1, height: 1 }] } },
      ]),
    ),
  );
test("a historical auction needs two independent verified photo sets and per-set property matches", () => {
  const ann = album("announcement"),
    result = album("result");
  const one = facebookLibraryGroups(
    { albums: [ann] },
    [property],
    "2026-12-25",
    indexes([ann]),
  )[0];
  assert.equal(one.stages[0].photoComplete, true);
  assert.equal(one.stages[0].mapping.complete, true);
  assert.equal(one.stages[1].state, "missing");
  assert.equal(one.photoComplete, false);
  assert.equal(one.mapping.complete, false);
  const two = facebookLibraryGroups(
    { albums: [ann, result] },
    [property],
    "2026-12-25",
    indexes([ann, result]),
  )[0];
  assert.equal(two.bothPhotoComplete, true);
  assert.equal(two.mapping.complete, true);
  assert.equal(two.downloadedPhotos, 2);
  assert.equal(two.stages[0].posts[0].url, ann.url);
  assert.equal(two.stages[1].posts[0].url, result.url);
  const separate = facebookLibraryGroups(
    { albums: [ann, result] },
    [property],
    "2026-12-25",
    indexes([ann]),
  )[0];
  assert.equal(separate.photoComplete, true);
  assert.equal(separate.mapping.matched, 1);
  assert.equal(separate.mapping.complete, false);
  assert.equal(separate.stages[1].mapping.matched, 0);
  assert.equal(separate.stages[1].mapping.pendingPhotos, 1);
});
test("future results are not due, never masquerade as completed sets, and do not block an already complete announcement", () => {
  const ann = album("announcement");
  const group = facebookLibraryGroups(
    { albums: [ann, album("result", 1, { publishedOn: "2026-12-23" })] },
    [property],
    "2026-12-23",
    indexes([ann]),
  )[0];
  assert.equal(group.stages[1].required, false);
  assert.equal(group.stages[1].state, "not_due");
  assert.equal(group.stages[1].photoComplete, false);
  assert.equal(group.photoComplete, true);
  assert.equal(group.bothPhotoComplete, false);
  assert.equal(group.mapping.complete, true);
});
test("one covered type cannot suppress discovery of the other and multiple posts/aliases keep their distinct full albums", () => {
  const ann = album("announcement"),
    other = album("announcement", 2),
    result = album("result");
  assert.deepEqual(missingFacebookStages([ann], ["2026-12-24"], "2026-12-25"), [
    { date: "2026-12-24", kind: "result" },
  ]);
  assert.deepEqual(
    missingFacebookStages([result], ["24/12/2569"], "2026-12-25"),
    [{ date: "2026-12-24", kind: "announcement" }],
  );
  assert.deepEqual(missingFacebookStages([], ["24/12/2569"], "2026-12-23"), [
    { date: "2026-12-24", kind: "announcement" },
  ]);
  const group = facebookLibraryGroups(
    { albums: [ann, { ...ann, url: "alias" }, other, result] },
    [property],
    "2026-12-25",
    indexes([ann, other, result]),
  )[0];
  assert.equal(group.stages[0].eligibleAlbums, 2);
  assert.equal(group.stages[0].downloadedPhotos, 2);
  assert.equal(group.bothPhotoComplete, true);
});
test("bounded discovery starts near today and rotates unchecked sets before revisiting one date", () => {
  const stages = [
    { date: "2027-05-27", kind: "announcement" },
    { date: "2026-12-24", kind: "result" },
    { date: "2026-12-21", kind: "announcement" },
  ];
  assert.deepEqual(prioritizeFacebookStages(stages, {}, "2026-12-25"), [
    stages[1],
    stages[2],
    stages[0],
  ]);
  const discovery = {
    "2026-12-24": {
      stages: {
        result: {
          checkedAt: "2026-12-25T01:00:00Z",
          archiveCheckedAt: "2026-12-25T01:00:00Z",
        },
      },
    },
    "2026-12-21": {
      stages: {
        announcement: {
          checkedAt: "2026-12-24T01:00:00Z",
          archiveCheckedAt: "2026-12-24T01:00:00Z",
        },
      },
    },
  };
  assert.deepEqual(prioritizeFacebookStages(stages, discovery, "2026-12-25"), [
    stages[0],
    stages[2],
    stages[1],
  ]);
  assert.equal(stages[0].date, "2027-05-27");
  // Completed feed checks must not reset the independent archive rotation.
  discovery[stages[0].date] = {
    stages: { announcement: { checkedAt: "2026-12-25T02:00:00Z" } },
  };
  assert.equal(
    prioritizeFacebookStages(stages, discovery, "2026-12-25")[0],
    stages[0],
  );
  const legacy = {
    "2026-12-24": {
      stages: {
        result: {
          checkedAt: "2026-12-25T01:00:00Z",
          visited: ["observed-post"],
        },
      },
    },
  };
  assert.equal(
    prioritizeFacebookStages(stages, legacy, "2026-12-25")[0],
    stages[2],
  );
});
test("stage property metadata separates dates/kinds while invalid publication timing and wrong captions remain excluded", () => {
  const ann = album("announcement"),
    result = album("result");
  const selected = selectFacebookPosts(
    [
      ann,
      result,
      album("result", 2, { publishedOn: "2026-12-23" }),
      album("announcement", 3, { publishedOn: "2026-12-25" }),
      album("result", 3, { publishedOn: "2026-12-26" }),
    ],
    property.auctionDates,
    "2026-12-25",
  );
  assert.equal(selected.length, 2);
  const groups = facebookPropertyGroups(
    selected,
    ["14/01/2570", "24/12/2569", "24/12/2569"],
    "2026-12-25",
  );
  assert.deepEqual(
    groups.map((group) => group.date),
    ["2026-12-24", "2027-01-14"],
  );
  assert.equal(groups[0].stages[0].posts[0].match.kind, "announcement");
  assert.equal(groups[0].stages[1].posts[0].match.kind, "result");
  assert.equal(groups[1].stages[1].state, "not_due");
  for (const value of [[], {}, "other", 1])
    assert.throws(() => facebookKind(value));
});
