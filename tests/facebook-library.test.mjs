import test from "node:test";
import assert from "node:assert/strict";
import {
  facebookLibraryGroups,
  facebookAlbumComplete,
  pruneFacebookLibrary,
  pruneLegacyFacebook,
} from "../server/domain/facebook-library.mjs";

test("all property dates include hidden records and photo completeness is independent of property mapping", () => {
  const image = { url: "/evidence/fb-1-shared.jpg", photoId: "1" };
  const album = {
    url: "post",
    text: "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 5 พฤศจิกายน 2569",
    publishedOn: "2026-11-09",
    expectedPhotos: 1,
    photoCountVerified: true,
    images: [image],
  };
  const p = {
    id: "one",
    caseNumber: "ผบE1/66",
    auctionDates: ["05/11/2569", "09/12/2569"],
    user: { hidden: true },
  };
  const [future, past] = facebookLibraryGroups(
    { albums: [album] },
    [p],
    "2026-12-08",
    new Map([[image.url, { column: { "ผบE1/66": [{}] } }]]),
  );
  assert.equal(future.date, "2026-12-09");
  assert.equal(future.photoComplete, false);
  assert.equal(future.expectedPhotos, null);
  assert.equal(future.mapping.complete, false);
  assert.equal(past.photoComplete, false);
  assert.equal(past.mapping.complete, false);
  assert.equal(past.stages[0].photoComplete, false);
  assert.equal(past.stages[1].photoComplete, true);
  assert.equal(past.stages[1].mapping.complete, true);
  assert.equal(past.mapping.matched, 1);
  assert.equal(past.downloadedPhotos, 1);
  const partial = facebookLibraryGroups(
    { albums: [{ ...album, expectedPhotos: 2 }] },
    [p],
    "2026-12-08",
    new Map([[image.url, { column: { "ผบE1/66": [{}] } }]]),
  )[1];
  assert.equal(partial.photoComplete, false);
  assert.equal(partial.mapping.complete, false);
  assert.equal(partial.stages[1].mapping.complete, true);
  assert.equal(
    facebookAlbumComplete({ ...album, photoCountVerified: false }),
    false,
  );
  assert.equal(
    facebookAlbumComplete({
      ...album,
      expectedPhotos: 2,
      images: [image, image],
    }),
    false,
  );
  const unmatched = facebookLibraryGroups(
    { albums: [album] },
    [p],
    "2026-12-08",
    new Map([[image.url, { column: {} }]]),
  )[1];
  assert.equal(unmatched.photoComplete, false);
  assert.equal(unmatched.stages[1].photoComplete, true);
  assert.equal(unmatched.mapping.complete, false);
  assert.equal(unmatched.mapping.unmatchedProperties[0].id, p.id);
});

test("combined mapping reuses independent stage matches while deduplicating pending images and preserving E", () => {
  const pending = { photoId: "3", url: "/evidence/fb-3-shared.jpg" };
  const make = (kind, id) => ({
    albumKey: `pcb.${id}`,
    url: `post${id}`,
    text: `${kind === "announcement" ? "บัญชี" : "ผลการ"}ขายทอดตลาดทรัพย์ วันที่ 24 ธันวาคม 2569`,
    publishedOn: kind === "announcement" ? "2026-12-23" : "2026-12-25",
    images: [{ photoId: id, url: `/evidence/fb-${id}-shared.jpg` }, pending],
  });
  const properties = [1, 2, 3].map((id) => ({
    id: String(id),
    caseNumber: `ผบE.${id} / 2566`,
    auctionDates: ["24/12/2569"],
  }));
  const indexes = new Map(
    [1, 2].map((id) => [
      `/evidence/fb-${id}-shared.jpg`,
      { column: { [`ผบE${id}/66`]: [{ x: 0, y: 0, width: 1, height: 1 }] } },
    ]),
  );
  const group = facebookLibraryGroups(
    { albums: [make("announcement", "1"), make("result", "2")] },
    properties,
    "2026-12-25",
    indexes,
  )[0];
  assert.deepEqual(
    group.stages.map((stage) => stage.mapping.matched),
    [1, 1],
  );
  assert.equal(group.mapping.matched, 2);
  assert.equal(group.mapping.unmatched, 1);
  assert.equal(group.mapping.pendingPhotos, 1);
  assert.equal(group.mapping.complete, false);
  assert.equal(group.mapping.unmatchedProperties[0].caseNumber, "ผบE.3 / 2566");
  const two = facebookLibraryGroups(
    { albums: [make("announcement", "1"), make("result", "2")] },
    properties.slice(0, 2),
    "2026-12-25",
    indexes,
  )[0];
  assert.equal(two.mapping.matched, 2);
  assert.equal(two.mapping.complete, false);
});

test("orphan pruning retains shared originals and unknown caption dates and includes hidden properties", () => {
  const album = (date, url) => ({
    url: date,
    text: date
      ? `ผลการขายทอดตลาดทรัพย์ ประจำวันที่ ${date} พฤศจิกายน 2569`
      : "unknown caption",
    images: [{ url }],
  });
  const retained = album("5", "/evidence/fb-shared.jpg"),
    orphan = {
      ...album("6", "/evidence/fb-orphan.jpg"),
      images: [
        { url: "/evidence/fb-shared.jpg" },
        { url: "/evidence/fb-orphan.jpg" },
      ],
    },
    unknown = album("", "/evidence/fb-unknown.jpg");
  const result = pruneFacebookLibrary(
    {
      albums: [retained, orphan, unknown],
      posts: [retained, orphan, unknown],
      discovery: { "2026-11-05": {}, "2026-11-06": {} },
    },
    [{ auctionDates: ["05/11/2569"], user: { hidden: true } }],
  );
  assert.equal(result.removedAlbums, 1);
  assert.deepEqual(result.index.albums, [retained, unknown]);
  assert.deepEqual(result.index.posts, [retained, unknown]);
  assert.deepEqual(result.unusedImages, ["/evidence/fb-orphan.jpg"]);
  assert.deepEqual(Object.keys(result.index.discovery), ["2026-11-05"]);
  const source = {
    caseNumber: "raw",
    facebook: { posts: [orphan, unknown] },
    assetComponents: [{ facebook: { posts: [retained, orphan] } }],
  };
  const pruned = pruneLegacyFacebook(source, new Set(["2026-11-05"]));
  assert.equal(pruned.changed, true);
  assert.equal(pruned.property.caseNumber, "raw");
  assert.deepEqual(pruned.property.facebook.posts, [unknown]);
  assert.deepEqual(pruned.property.assetComponents[0].facebook.posts, [
    retained,
  ]);
  assert.equal(source.facebook.posts.length, 2);
});

test("library groups use the caption date, include delayed results and expose missing auction days", () => {
  const result = {
    albumKey: "pcb.1",
    url: "result",
    text: "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 5 พฤศจิกายน 2569",
    publishedOn: "2026-11-09",
    expectedPhotos: 1,
    images: [{ photoId: "1", url: "/evidence/fb-1-shared.jpg" }],
  };
  const groups = facebookLibraryGroups(
    {
      albums: [
        result,
        result,
        {
          ...result,
          albumKey: "pcb.2",
          url: "announcement",
          text: "บัญชีขายทอดตลาดทรัพย์ วันที่ 5 พฤศจิกายน 2569",
          publishedOn: "2026-11-04",
        },
      ],
    },
    [
      {
        id: "a",
        auctionDates: ["05/11/2569", "05/11/2569", "19/11/2569", "03/12/2569"],
      },
      { id: "b", auctionDates: ["05/11/2569"] },
    ],
    "2026-11-23",
  );
  assert.deepEqual(
    groups.map(({ date }) => date),
    ["2026-12-03", "2026-11-19", "2026-11-05"],
  );
  assert.equal(groups[0].awaitingAnnouncement, true);
  assert.equal(groups[1].available, false);
  assert.equal(groups[1].properties, 1);
  assert.equal(groups[2].available, true);
  assert.equal(groups[2].properties, 2);
  assert.equal(groups[2].posts.length, 2);
  assert.equal(groups[2].posts[0].eligible, true);
  assert.equal(groups[2].posts[1].eligible, true);
  assert.deepEqual(groups[2].posts[0].images, result.images);
});
