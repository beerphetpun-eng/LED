import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import {
  navigateFacebookPhoto,
  createFacebookSource,
  nextFacebookArchiveLink,
  readFacebookPermalink,
  readFacebookPosts,
} from "../server/infrastructure/facebook-source.mjs";

test("archive discovery follows the nearest unvisited public post around the auction date", () => {
  const url = (id) => `https://web.facebook.com/ledcm2/posts/${id}`;
  const posts = [
    { url: url("first"), publishedOn: "2026-11-05" },
    { url: url("nearer"), publishedOn: "2026-10-30" },
    {
      url: "https://example.com/ledcm2/posts/foreign",
      publishedOn: "2026-10-29",
    },
  ];
  assert.equal(
    nextFacebookArchiveLink(posts, ["2026-10-29"], new Set()),
    url("nearer"),
  );
  assert.equal(
    nextFacebookArchiveLink(posts, ["2026-10-29"], new Set([url("nearer")])),
    url("first"),
  );
});

test("shared sync fills an album once and two properties read the same files without opening Facebook", async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "led-shared-album-test-"),
  );
  let index = { posts: [] };
  let visits = 0;
  let downloads = 0;
  const indexed = [];
  const source = createFacebookSource(directory, {
    maxScrolls: 0,
    readCatalog: async () => ({
      dates: ["29/10/2563"],
      legacy: [],
      properties: [{ id: "one", auctionDates: ["29/10/2563"] }],
    }),
    caseIndex: {
      rebuild: async (albums) =>
        indexed.push(
          albums.flatMap((album) => album.images.map((image) => image.url)),
        ),
      forAlbums: async (posts) => ({ posts }),
    },
    postIndex: {
      read: async () => index,
      write: async (data) => {
        index = data;
      },
    },
    async downloadAlbum({ priorImages }) {
      downloads++;
      assert.equal(priorImages.length, downloads - 1);
      const photoId = String(downloads);
      const filename = `fb-${photoId}-shared.jpg`;
      await writeFile(path.join(directory, filename), "fixture");
      return {
        images: [...priorImages, { photoId, url: "/evidence/" + filename }],
      };
    },
    async launchBrowser() {
      const browser = await chromium.launch();
      return {
        close: () => browser.close(),
        async newContext(options) {
          const context = await browser.newContext(options);
          await context.route("https://web.facebook.com/**", async (route) => {
            visits++;
            const card = (slug) =>
              `<article><div>Thursday 29 October 2020 at 16:40 <a href="https://web.facebook.com/ledcm2/posts/${slug}">post</a></div><p data-ad-preview="message">ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 29 ตุลาคม 2563</p><a href="https://web.facebook.com/photo/?fbid=1&amp;set=pcb.900">+1</a></article>`;
            await route.fulfill({
              contentType: "text/html; charset=utf-8",
              body:
                card("first") +
                card("alias") +
                `<script type="application/json">${JSON.stringify({ post_id: "900", creation_time: Date.parse("2020-10-29T09:40:00Z") / 1000, message: { text: "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 29 ตุลาคม 2563" }, attachments: [{ all_subattachments: { count: 2, nodes: [{ media: { __typename: "Photo", id: "1" } }, { media: { __typename: "Photo", id: "2" } }] } }] })}</script>`,
            });
          });
          return context;
        },
      };
    },
  });
  try {
    const started = await source.start();
    assert.equal(started.running, true);
    const first = await source.refresh();
    assert.equal(first.total, 1);
    assert.equal(first.partial, 1);
    assert.equal(first.photos, 1);
    const complete = await source.refresh();
    assert.equal(complete.complete, 1);
    assert.equal(complete.photos, 2);
    assert(indexed.some((photos) => photos.length === 1));
    assert(
      indexed.some((photos) => photos.length === 2),
      "new shared images are indexed without opening a property",
    );
    await source.refresh();
    assert.equal(downloads, 2);
    const checkedAt = index.checkedAt;
    await source.refresh(true, "2020-10-29");
    assert.equal(index.checkedAt, checkedAt);
    assert.ok(index.discovery["2020-10-29"].checkedAt);
    assert.ok(index.discovery["2020-10-29"].stages.announcement.checkedAt);
    assert.ok(index.discovery["2020-10-29"].stages.result.checkedAt);
    assert.ok(index.albums[0].publishedAt);
    const before = visits;
    const propertyA = await source.forProperty({
      auctionDates: ["29/10/2563"],
      caseNumber: "A",
    });
    const propertyB = await source.forProperty({
      auctionDates: ["29/10/2563"],
      caseNumber: "B",
    });
    const other = await source.forProperty({ auctionDates: ["30/10/2563"] });
    assert.equal(propertyA.posts[0].match.kind, "result");
    assert.deepEqual(propertyA.posts[0].images, propertyB.posts[0].images);
    assert.equal(propertyA.posts[0].images.length, 2);
    assert.deepEqual(other.posts, []);
    assert.equal(visits, before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an unverified preview cannot overwrite a saved verified album count while new verified metadata can update it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "led-verified-count-"));
  const url = "https://web.facebook.com/ledcm2/posts/first";
  const text = "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 29 ตุลาคม 2563";
  try {
    for (const [authoritative, existingCount] of [
      [false, 1],
      [true, 1],
      [true, 2],
    ]) {
      await writeFile(path.join(directory, "fb-1-count.jpg"), "fixture");
      if (existingCount === 2)
        await writeFile(path.join(directory, "fb-2-count.jpg"), "fixture");
      let index = {
        posts: [],
        discovery: {
          "2020-10-29": {
            stages: {
              result: {
                checkedAt: "2020-10-01T00:00:00Z",
                visited: ["observed-post"],
              },
            },
          },
        },
        albums: [
          {
            albumKey: "pcb.900",
            url,
            text,
            publishedOn: "2020-10-29",
            expectedPhotos: existingCount,
            photoCountVerified: true,
            images: Array.from({ length: existingCount }, (_, i) => ({
              photoId: String(i + 1),
              url: `/evidence/fb-${i + 1}-count.jpg`,
            })),
          },
        ],
      };
      let downloads = 0;
      const source = createFacebookSource(directory, {
        maxScrolls: 0,
        clock: () => new Date("2020-10-30T05:00:00Z"),
        readCatalog: async () => ({
          dates: ["29/10/2563"],
          legacy: [],
          properties: [],
        }),
        postIndex: {
          read: async () => index,
          write: async (value) => {
            index = value;
          },
        },
        downloadAlbum: async ({ priorImages, expectedPhotos }) => {
          downloads++;
          assert.equal(authoritative, true);
          assert.equal(expectedPhotos, 2);
          await writeFile(path.join(directory, "fb-2-count.jpg"), "fixture");
          return {
            images: [
              ...priorImages,
              { photoId: "2", url: "/evidence/fb-2-count.jpg" },
            ],
          };
        },
        launchBrowser: async () => {
          const browser = await chromium.launch();
          return {
            close: () => browser.close(),
            newContext: async (options) => {
              const context = await browser.newContext(options);
              await context.route("https://web.facebook.com/**", (route) =>
                route.fulfill({
                  contentType: "text/html; charset=utf-8",
                  body: `<article><div>Thursday 29 October 2020 at 16:40 <a href="${url}">post</a></div><p data-ad-preview="message">${text}</p><a href="https://web.facebook.com/photo/?fbid=1&amp;set=pcb.900">+1</a></article>${authoritative ? `<script type="application/json">${JSON.stringify({ post_id: "900", creation_time: 1603964400, message: { text }, attachments: [{ all_subattachments: { count: 2 } }] })}</script>` : ""}`,
                }),
              );
              return context;
            },
          };
        },
      });
      await source.refresh(true, "2020-10-29", "result");
      assert.equal(index.albums.length, 1);
      assert.equal(index.albums[0].photoCountVerified, true);
      assert.equal(index.albums[0].expectedPhotos, authoritative ? 2 : 1);
      assert.equal(index.albums[0].images.length, authoritative ? 2 : 1);
      assert.equal(downloads, authoritative && existingCount === 1 ? 1 : 0);
      if (authoritative) assert.ok(index.albums[0].publishedAt);
      assert.ok(index.discovery["2020-10-29"].stages.result.checkedAt);
      assert.equal(
        index.discovery["2020-10-29"].stages.result.archiveCheckedAt,
        "2020-10-01T00:00:00Z",
      );
      assert.equal(
        index.discovery["2020-10-29"].stages.announcement,
        undefined,
      );
      assert.equal(
        index.posts.find((post) => post.url === url).photoCountVerified,
        true,
      );
      assert.equal(
        index.posts.find((post) => post.url === url).expectedPhotos,
        authoritative ? 2 : 1,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("public feed extraction keeps post text and observed photo links together", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main>
   <article><div><div>Wednesday 11 November 2026 at 17:47</div><a href="https://web.facebook.com/ledcm2/posts/one?ref=feed">1d</a></div><p>ขายทอดตลาดทรัพย์ วันที่ 5 พฤศจิกายน 2569</p><p data-ad-comet-preview="message">ขายทอดตลาดทรัพย์ วันที่ 12 พฤศจิกายน 2569</p><div><a href="https://web.facebook.com/ledcm2/posts/one">duplicate</a></div><a href="https://web.facebook.com/photo?fbid=123&set=pcb.1">photo one</a></article>
   <article><a href="https://web.facebook.com/ledcm2/posts/two">yesterday</a><p>ขายทอดตลาดทรัพย์ วันที่ 5 พฤศจิกายน 2569</p><a href="https://web.facebook.com/photo/?fbid=456&set=pcb.2">photo two</a><a href="https://web.facebook.com/photo/?fbid=457&set=pcb.2" aria-label="15 remaining items">more</a><a href="https://web.facebook.com/photo/?fbid=456&set=pcb.2&ref=extra">duplicate</a></article>
   <article><div><div>Monday 16 November 2026 at 09:00</div><a href="https://web.facebook.com/ledcm2/posts/other">today</a></div><p>ข่าวประชาสัมพันธ์… See more</p></article>
  </main>`);
    const posts = await readFacebookPosts(page);
    assert.equal(posts.length, 2);
    assert.equal(posts[0].url, "https://web.facebook.com/ledcm2/posts/one");
    assert.match(posts[0].text, /12 พฤศจิกายน/);
    assert.equal(posts[0].publishedOn, "2026-11-11");
    assert.doesNotMatch(posts[0].text, /5 พฤศจิกายน/);
    assert.equal(posts[0].photoUrls.length, 1);
    assert.match(posts[0].photoUrls[0], /fbid=123/);
    assert.match(posts[1].photoUrls[0], /fbid=456/);
    assert.equal(posts[1].photoUrls.length, 2);
    assert.match(posts[1].albumStart, /fbid=457/);
    assert.equal(posts[1].expectedPhotos, 17);
    const references = await readFacebookPosts(page, true);
    assert.deepEqual(references[2], {
      url: "https://web.facebook.com/ledcm2/posts/other",
      text: "",
      photoUrls: [],
      publishedOn: "2026-11-16",
    });
  } finally {
    await browser.close();
  }
});

test("a permalink revealing a different caption day never downloads into the requested auction day", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "land-radar-caption-test-"));
  let index = { posts: [] },
    downloads = 0;
  const source = createFacebookSource(dir, {
    maxScrolls: 0,
    maxArchivePages: 0,
    readCatalog: async () => ({
      dates: ["29/10/2563", "30/10/2563"],
      legacy: [],
      properties: [],
    }),
    postIndex: {
      read: async () => index,
      write: async (value) => {
        index = value;
      },
    },
    downloadAlbum: async () => {
      downloads++;
      return { images: [] };
    },
    launchBrowser: async () => {
      const browser = await chromium.launch();
      return {
        close: () => browser.close(),
        newContext: async (options) => {
          const context = await browser.newContext(options);
          await context.route("https://web.facebook.com/**", async (route) => {
            const date = route.request().url().includes("/posts/")
              ? "30"
              : "29";
            await route.fulfill({
              contentType: "text/html; charset=utf-8",
              body: `<article><div>Saturday 31 October 2020 at 16:40 <a href="https://web.facebook.com/ledcm2/posts/first">post</a></div><p data-ad-preview="message">ผลการขายทอดตลาดทรัพย์ ประจำวันที่ ${date} ตุลาคม 2563</p><a href="https://web.facebook.com/photo/?fbid=1&amp;set=pcb.900">photo</a></article>`,
            });
          });
          return context;
        },
      };
    },
  });
  try {
    await source.refresh(true, "2020-10-29");
    assert.equal(downloads, 0);
    assert.equal(index.albums.length, 0);
  } finally {
    await source.stopIndex();
    assert(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(dir, { recursive: true, force: true });
  }
});

test("deleted or empty original files invalidate album completeness before automatic repair", async () => {
  const dir = await mkdtemp(
    path.join(tmpdir(), "land-radar-missing-photo-test-"),
  );
  await writeFile(path.join(dir, "fb-1.jpg"), "saved");
  await writeFile(path.join(dir, "fb-2.jpg"), "");
  let index = {
    albums: [
      {
        expectedPhotos: 3,
        photoCountVerified: true,
        images: [
          { photoId: "1", url: "/evidence/fb-1.jpg" },
          { photoId: "2", url: "/evidence/fb-2.jpg" },
          { photoId: "3", url: "/evidence/fb-3.jpg" },
        ],
      },
    ],
  };
  const source = createFacebookSource(dir, {
    postIndex: {
      read: async () => index,
      write: async (value) => {
        index = value;
      },
    },
  });
  try {
    assert.equal((await source.status()).complete, 1);
    await source.validateLibrary();
    assert.equal((await source.status()).partial, 1);
    assert.equal(index.albums[0].images.length, 1);
  } finally {
    assert(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(dir, { recursive: true, force: true });
  }
});

test("identifies the requested public album when Facebook changes its timestamp link", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <link rel="canonical" href="https://web.facebook.com/ledcm2/posts/sale-results/789/">
      <article><a href="https://web.facebook.com/ledcm2/posts/unrelated">today</a><p>ขายทอดตลาดทรัพย์ วันที่ 12 พฤศจิกายน 2569</p><a href="https://web.facebook.com/photo/?fbid=111&set=pcb.1">photo</a></article>
      <article><a href="https://web.facebook.com/ledcm2/posts/differentId">today</a><p>ขายทอดตลาดทรัพย์ วันที่ 5 พฤศจิกายน 2569</p><a href="https://web.facebook.com/photo/?fbid=222&set=pcb.789">photo</a></article>`);
    const album = await readFacebookPermalink(
      page,
      "https://web.facebook.com/ledcm2/posts/originalId",
    );
    assert.match(album.text, /5 พฤศจิกายน/);
    assert.match(album.photoUrls[0], /fbid=222/);
  } finally {
    await browser.close();
  }
});

test("public post metadata restores full captions and exact photo counts without mixing another album", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const story = (post_id, id, text) => ({
      post_id,
      creation_time: Date.parse("2026-11-09T09:39:00Z") / 1000,
      message: { text },
      attachments: [
        {
          all_subattachments: {
            count: 2,
            nodes: [id, String(Number(id) + 1)].map((id) => ({
              media: { __typename: "Photo", id },
            })),
          },
        },
      ],
    });
    await page.setContent(`
      <script type="application/json">${JSON.stringify([
        story(
          "900",
          "123",
          "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 5 พฤศจิกายน 2569",
        ),
        story(
          "901",
          "999",
          "ผลการขายทอดตลาดทรัพย์ ประจำวันที่ 12 พฤศจิกายน 2569",
        ),
      ])}</script>
      <article><a href="https://web.facebook.com/ledcm2/posts/one">today</a>
      <p data-ad-preview="message">ผลการขายทอดตลาดทรัพย์… See more</p>
      <a href="https://web.facebook.com/photo/?fbid=123&amp;set=pcb.900">+3</a></article>
    `);
    const posts = await readFacebookPosts(page);
    assert.equal(posts[0].publishedOn, "2026-11-09");
    assert.equal(
      posts[0].publishedAt,
      new Date(story("900", "123", "x").creation_time * 1000).toISOString(),
    );
    assert.match(posts[0].text, /5 พฤศจิกายน 2569/);
    assert.equal(posts[0].photoCountVerified, true);
    assert.equal(posts[0].expectedPhotos, 2);
    assert.equal(posts[0].photoUrls.length, 2);
    assert.ok(posts[0].photoUrls.every((url) => url.includes("set=pcb.900")));
    assert.ok(posts[0].photoUrls.every((url) => !url.includes("fbid=999")));
  } finally {
    await browser.close();
  }
});

test("refreshes the current public photo and dismisses the prompt before advancing", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const current = new URL(
      "https://web.facebook.com/photo/?fbid=456&set=pcb.2",
    );
    let loads = 0;
    await page.route("https://web.facebook.com/photo/**", async (route) => {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body:
          ++loads === 1
            ? `<button onclick="document.querySelector('dialog').showModal()">Next photo</button><dialog>See more on Facebook</dialog>`
            : `<dialog open>See more on Facebook <button onclick="this.closest('dialog').close()">Close</button></dialog><button onclick="history.pushState({}, '', '?fbid=457&set=pcb.2')">Next photo</button>`,
      });
    });
    await page.goto(current.href);
    assert.deepEqual(await navigateFacebookPhoto(page, current), {
      advanced: true,
      loginRequired: false,
    });
    assert.equal(loads, 2);
    assert.equal(new URL(page.url()).searchParams.get("fbid"), "457");
  } finally {
    await browser.close();
  }
});
