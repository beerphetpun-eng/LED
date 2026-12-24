import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "../server/node_modules/playwright/index.mjs";
import {
  createFacebookSource,
  readFacebookPreviewPhotos,
  readFacebookPhotoParent,
} from "../server/infrastructure/facebook-source.mjs";

const host = "https://web.facebook.com";
const preview = (id) => `${host}/photo/?fbid=${id}&set=pb.500.-2207520000`;
const post = (id) => `${host}/ledcm2/posts/p${id}`;
const script = (value) =>
  `<script type="application/json">${JSON.stringify(value)}</script>`;

test("preview discovery uses observed public photo links and their exact containing post, never the photo's creation story or another owner", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(`${host}/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "fixture" }),
    );
    await page.goto(preview("77"));
    await page.setContent(
      `<a href="${preview("77")}">one</a><a href="${preview("77")}&tracking=extra">same</a><a href="https://evil.example/photo/?fbid=88&set=pb.500.-2207520000">foreign</a><a href="${host}/photo/?fbid=99&set=a.123">profile artwork</a>`,
    );
    assert.deepEqual(await readFacebookPreviewPhotos(page), [preview("77")]);
    const media = {
      id: "77",
      owner: { id: "500" },
      container_story: { post_id: "900", url: post("900") },
      creation_story: { post_id: "77", url: post("77") },
    };
    await page.setContent(script(media));
    assert.equal(
      await readFacebookPhotoParent(page, preview("77")),
      post("900"),
    );
    assert.equal(await readFacebookPhotoParent(page, preview("88")), null);
    for (const invalid of [
      { ...media, id: "88" },
      { ...media, owner: { id: "999" } },
      { ...media, container_story: null },
      {
        ...media,
        container_story: {
          post_id: "900",
          url: "https://web.facebook.com/other/posts/900",
        },
      },
      {
        ...media,
        container_story: {
          post_id: "900",
          url: "https://evil.example/ledcm2/posts/900",
        },
      },
    ]) {
      await page.setContent(script(invalid));
      assert.equal(await readFacebookPhotoParent(page, preview("77")), null);
    }
  } finally {
    await browser.close();
  }
});

async function discoveryFixture(previews, priorKind = null) {
  const directory = await mkdtemp(
    path.join(tmpdir(), "land-radar-future-discovery-"),
  );
  let index = {
    posts: [{ url: post("900"), publishedOn: "2026-12-22", text: "" }],
    albums: [],
  };
  const downloads = [],
    visits = [];
  const surfacedKind = priorKind === "announcement" ? "result" : "announcement";
  const title = (kind) =>
    kind === "result"
      ? "ผลการขายทอดตลาดทรัพย์ ประจำวันที่"
      : "บัญชีขายทอดตลาดทรัพย์ วันที่";
  if (priorKind) {
    const existing = {
      url: post("800"),
      albumKey: "pcb.800",
      text: `${title(priorKind)} 24 ธันวาคม 2569`,
      publishedOn: priorKind === "result" ? "2026-12-25" : "2026-12-23",
      photoCountVerified: true,
      expectedPhotos: 1,
      images: [{ photoId: "8001", url: "/evidence/fb-8001-shared.jpg" }],
    };
    await writeFile(
      path.join(directory, "fb-8001-shared.jpg"),
      "saved fixture",
    );
    index.albums.push(existing);
    index.posts.push(existing);
    index.discovery = {
      "2026-12-24": {
        visited: [post("900")],
        checkedAt: "2026-12-24T12:00:00Z",
      },
    };
  }
  const card = (id, day) => {
    const kind = priorKind && id === "900" ? surfacedKind : "announcement";
    const published = kind === "result" ? "25" : "23",
      text = `${title(kind)} ${day} ธันวาคม 2569`;
    return `<article><div>Wednesday ${published} December 2026 at 18:35 <a href="${post(id)}">post</a></div><p data-ad-preview="message">${text}</p><a href="${host}/photo/?fbid=${id}1&set=pcb.${id}">photo</a></article>${script({ post_id: id, creation_time: Date.parse(`2026-12-${published}T11:35:00Z`) / 1000, message: { text }, attachments: [{ all_subattachments: { count: 1, nodes: [{ media: { id: id + "1", __typename: "Photo" } }] } }] })}`;
  };
  const source = createFacebookSource(directory, {
    maxScrolls: 0,
    clock: () =>
      new Date(priorKind ? "2026-12-25T12:00:00Z" : "2026-12-23T12:00:00Z"),
    readCatalog: async () => ({
      dates: ["24/12/2569", "25/12/2569", "22/12/2569"],
      legacy: [],
    }),
    postIndex: {
      read: async () => index,
      write: async (value) => {
        index = value;
      },
    },
    downloadAlbum: async ({ candidate, expectedPhotos }) => {
      assert.equal(candidate.photoCountVerified, true);
      assert.equal(expectedPhotos, 1);
      downloads.push(candidate.url);
      const photoId = new URL(candidate.photoUrls[0]).searchParams.get("fbid");
      const url = `/evidence/fb-${photoId}-shared.jpg`;
      await writeFile(path.join(directory, path.basename(url)), "fixture");
      return { images: [{ photoId, url, sourceUrl: candidate.photoUrls[0] }] };
    },
    launchBrowser: async () => {
      const browser = await chromium.launch();
      return {
        close: () => browser.close(),
        newContext: async (options) => {
          const context = await browser.newContext(options);
          await context.route(`${host}/**`, async (route) => {
            const url = new URL(route.request().url());
            visits.push(url.href);
            let body;
            if (url.pathname.startsWith("/photo")) {
              const id = url.searchParams.get("fbid");
              const parent = id === "77" ? "900" : "920";
              body = script({
                id,
                owner: { id: "500" },
                container_story: { post_id: parent, url: post(parent) },
                creation_story: { post_id: id, url: post(id) },
              });
            } else if (url.pathname.includes("/posts/"))
              body = card("900", 24) + card("920", 25) + card("930", 22);
            else
              body =
                `<article><div>Wednesday 23 December 2026 at 18:35 <a href="${post("900")}">Recent public reference</a></div></article>` +
                (previews
                  ? `<script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<a href="${preview("77")}">Photo</a><a href="${preview("78")}">Photo</a>'), 400)</script>`
                  : "");
            await route.fulfill({
              contentType: "text/html; charset=utf-8",
              body,
            });
          });
          return context;
        },
      };
    },
  });
  return {
    source,
    downloads,
    visits,
    read: () => index,
    close: async () => {
      await source.stopIndex();
      assert(
        path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep),
      );
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("a stale feed discovers upcoming announcements from photo previews and one session covers multiple requested days", async () => {
  const f = await discoveryFixture(true);
  try {
    await f.source.refresh(true, ["2026-12-24", "2026-12-25"]);
    assert.deepEqual(new Set(f.downloads), new Set([post("900"), post("920")]));
    assert.equal(f.read().albums.length, 2);
    assert.equal((await f.source.status()).complete, 2);
    assert.ok(f.read().discovery["2026-12-24"].checkedAt);
    assert.ok(f.read().discovery["2026-12-25"].checkedAt);
    assert.equal(f.read().discovery["2026-12-22"], undefined);
    assert.match(
      f.read().posts.find((p) => p.url === post("900")).text,
      /24 ธันวาคม/,
    );
    assert.equal(
      f.visits.filter((url) => new URL(url).pathname === "/ledcm2").length,
      1,
    );
  } finally {
    await f.close();
  }
});

test("archive discovery also explores today's and future auction dates when the preview is absent", async () => {
  const f = await discoveryFixture(false);
  try {
    await f.source.refresh(true, "2026-12-24");
    assert.deepEqual(f.downloads, [post("900")]);
    assert.ok(f.visits.includes(post("900")));
    assert.ok(f.read().discovery["2026-12-24"].visited.includes(post("900")));
    assert.equal(f.read().albums[0].expectedPhotos, 1);
  } finally {
    await f.close();
  }
});

test("a saved complete set and legacy visited links never suppress discovery/download of the other set", async () => {
  for (const priorKind of ["announcement", "result"]) {
    const f = await discoveryFixture(false, priorKind);
    try {
      await f.source.refresh(true, "2026-12-24");
      assert.deepEqual(f.downloads, [post("900")]);
      assert.equal(f.read().albums.length, 2);
      assert.equal((await f.source.status()).complete, 2);
      const missingKind =
        priorKind === "announcement" ? "result" : "announcement";
      assert.ok(
        f
          .read()
          .discovery[
            "2026-12-24"
          ].stages[missingKind].visited.includes(post("900")),
      );
      const details = await f.source.forProperty({
        caseNumber: "one",
        auctionDates: ["24/12/2569"],
      });
      assert.equal(details.posts.length, 2);
      assert.equal(details.dateGroups[0].stages[0].photoComplete, true);
      assert.equal(details.dateGroups[0].stages[1].photoComplete, true);
    } finally {
      await f.close();
    }
  }
});
