import test from "node:test";
import assert from "node:assert/strict";
import { createFacebookCaseIndex } from "../server/infrastructure/facebook-case-index.mjs";
import { createFacebookSource } from "../server/infrastructure/facebook-source.mjs";

test("property details keep two complete saved sets but expose only exact-case photos inside each set without opening Facebook", async () => {
  const photos = [1, 2, 3, 4].map((id) => ({
    photoId: String(id),
    url: `/evidence/fb-${id}-shared.jpg`,
  }));
  const albums = [
    {
      url: "ann",
      albumKey: "pcb.1",
      text: "บัญชีขายทอดตลาดทรัพย์ วันที่ 24 ธันวาคม 2569",
      publishedOn: "2026-12-23",
      expectedPhotos: 2,
      downloadedPhotos: 2,
      photoCountVerified: true,
      images: photos.slice(0, 2),
    },
    {
      url: "result",
      albumKey: "pcb.2",
      text: "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 24 ธันวาคม 2569",
      publishedOn: "2026-12-25",
      expectedPhotos: 2,
      downloadedPhotos: 2,
      photoCountVerified: true,
      images: photos.slice(2),
    },
  ];
  const saved = new Map(),
    recognized = [];
  const caseIndex = createFacebookCaseIndex({
    evidencePath: ".",
    read: async (url) => saved.get(url),
    write: async (url, index) => saved.set(url, index),
    recognize: async (files) => {
      recognized.push(...files);
      return files.map((url) => ({
        column: {
          [url.includes("fb-1-") || url.includes("fb-3-")
            ? "ผบE123/66"
            : "ผบ123/66"]: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }],
        },
      }));
    },
  });
  const property = {
    id: "one",
    caseNumber: "ผบE.123 / 2566",
    auctionDates: ["24/12/2569", "14/01/2570"],
    user: { comment: "keep" },
    tag: { id: "tag", name: "keep" },
  };
  const original = structuredClone({ albums, property });
  const source = createFacebookSource(".", {
    clock: () => new Date("2026-12-25T12:00:00Z"),
    postIndex: { read: async () => ({ albums }) },
    caseIndex,
    launchBrowser: async () =>
      assert.fail("A detail read must use saved images"),
  });
  try {
    await caseIndex.rebuild(albums);
    const result = await source.forProperty(property);
    assert.equal(result.caseFilter.total, 4);
    assert.equal(result.caseFilter.matched, 2);
    const [day, future] = result.dateGroups;
    assert.equal(day.date, "2026-12-24");
    assert.deepEqual(
      day.stages.map((stage) =>
        stage.posts.flatMap((post) =>
          post.images.map((image) => image.photoId),
        ),
      ),
      [["1"], ["3"]],
    );
    assert.ok(
      day.stages.every(
        (stage) =>
          stage.photoComplete &&
          stage.downloadedPhotos === 2 &&
          stage.caseFilter.matched === 1,
      ),
    );
    assert.equal(future.stages[1].state, "not_due");
    assert.equal(future.stages[1].posts.length, 0);
    assert.equal(recognized.length, 4);
    assert.deepEqual({ albums, property }, original);
  } finally {
    await source.stopIndex();
    await caseIndex.stop();
  }
});
