import { chromium } from "playwright";
import {
  bangkokDay,
  auctionISO,
  facebookPublishedDay,
  isFacebookAuctionCaption,
  selectFacebookPosts,
  facebookPostDetails,
} from "../domain/catalog.mjs";
import {
  facebookLibraryGroups,
  facebookAlbumComplete,
} from "../domain/facebook-library.mjs";
import {
  facebookKind,
  facebookStageKey,
  missingFacebookStages,
  prioritizeFacebookStages,
  facebookPropertyGroups,
  requiredFacebookKinds,
} from "../domain/facebook-stages.mjs";
import {
  downloadFacebookAlbum,
  existingFacebookImages,
} from "./facebook-album.mjs";

const PAGE = "https://web.facebook.com/ledcm2";
const postUrl =
  /^https:\/\/(?:web\.|www\.)?facebook\.com\/ledcm2\/posts\/(?:[A-Za-z0-9]+|[\p{L}\p{N}%._-]+\/\d+)\/?$/u;
const truncatedCaption = /(?:…|\.\.\.)\s*(?:See more|ดูเพิ่มเติม)/i;

async function dismiss(page) {
  const close = page.getByRole("button", { name: /^(Close|ปิด)$/ }).last();
  if (await close.isVisible())
    await close.click({ timeout: 4000 }).catch(() => {});
}

export async function navigateFacebookPhoto(page, current, direction = "next") {
  const photoId = current.searchParams.get("fbid");
  const album = current.searchParams.get("set");
  const login = page
    .getByRole("dialog")
    .filter({
      hasText: /See more on Facebook|Log in to Facebook|เข้าสู่ระบบ/,
    })
    .first();
  const name =
    direction === "next"
      ? /^(Next photo|รูปภาพถัดไป)$/
      : /^(Previous photo|รูปภาพก่อนหน้า)$/;
  let loginRequired = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) {
      // Reload the current public photo to reset the viewer before using its controls again.
      const options = { waitUntil: "domcontentloaded", timeout: 20000 };
      if (page.url() === current.href) await page.reload(options);
      else await page.goto(current.href, options);
    }
    await dismiss(page);
    try {
      await page.getByRole("button", { name }).click({ timeout: 5500 });
      await page.waitForURL(
        (url) => {
          const nextId = url.searchParams.get("fbid");
          return (
            /^\d+$/.test(nextId || "") &&
            nextId !== photoId &&
            url.searchParams.get("set") === album
          );
        },
        { timeout: 5500 },
      );
      return { advanced: true, loginRequired: false };
    } catch {
      loginRequired ||= await login.isVisible();
    }
  }
  return { advanced: false, loginRequired };
}

export async function readFacebookMetadata(page) {
  return page
    .locator('script[type="application/json"]')
    .evaluateAll((scripts) => {
      const posts = new Map();
      const attachments = (value, result) => {
        if (!value || typeof value !== "object") return;
        const gallery = value.all_subattachments;
        if (gallery) {
          if (Number.isSafeInteger(gallery.count) && gallery.count > 0)
            result.counts.add(gallery.count);
          for (const item of gallery.nodes || []) {
            if (
              /^\d+$/.test(item.media?.id || "") &&
              (!item.media.__typename || item.media.__typename === "Photo")
            )
              result.photos.add(item.media.id);
          }
        }
        for (const child of Object.values(value))
          if (child && typeof child === "object") attachments(child, result);
      };
      const walk = (value) => {
        if (!value || typeof value !== "object") return;
        if (/^\d+$/.test(value.post_id || "")) {
          const id = value.post_id;
          const post = posts.get(id) || {
            id,
            text: "",
            created: null,
            counts: new Set(),
            photos: new Set(),
          };
          if (
            typeof value.message?.text === "string" &&
            value.message.text.length > post.text.length
          )
            post.text = value.message.text;
          if (Number.isFinite(value.creation_time) && value.creation_time > 0)
            post.created = value.creation_time;
          if (value.attachments) attachments(value.attachments, post);
          posts.set(id, post);
        }
        for (const child of Object.values(value))
          if (child && typeof child === "object") walk(child);
      };
      for (const script of scripts) {
        try {
          walk(JSON.parse(script.textContent));
        } catch {
          /* Other embedded data may be incomplete. */
        }
      }
      return [...posts.values()].map((post) => ({
        id: post.id,
        text: post.text,
        publishedOn: post.created
          ? new Date(post.created * 1000 + 7 * 3600000)
              .toISOString()
              .slice(0, 10)
          : null,
        ...(post.created && {
          publishedAt: new Date(post.created * 1000).toISOString(),
        }),
        expectedPhotos: post.counts.size === 1 ? [...post.counts][0] : null,
        photos: [...post.photos],
      }));
    });
}

export async function readFacebookPosts(page, includeReferences = false) {
  const posts = await page
    .locator('a[href*="/ledcm2/posts/"]')
    .evaluateAll((links, includeReferences) => {
      const result = [];
      for (const link of links) {
        const reference = {
          url: link.href.split("?")[0],
          publicationLabel: link.title + " " + link.parentElement.innerText,
        };
        let post;
        let parent = link.parentElement;
        for (
          let depth = 0;
          parent && depth < 18;
          depth++, parent = parent.parentElement
        ) {
          const photos = [...parent.querySelectorAll('a[href*="/photo"]')];
          const postLinks = new Set(
            [...parent.querySelectorAll('a[href*="/ledcm2/posts/"]')].map(
              (a) => a.href.split("?")[0],
            ),
          );
          if (postLinks.size > 1) break;
          const caption = parent
            .querySelector(
              '[data-ad-preview="message"], [data-ad-comet-preview="message"]',
            )
            ?.innerText.trim();
          const text = caption || parent.innerText;
          if (photos.length && /ขาย\s*ทอดตลาด/.test(text)) {
            const extraPhotos = (anchor) =>
              Number(
                /^\+\s*(\d+)$/.exec(anchor.innerText.trim())?.[1] ||
                  /\b(\d+) remaining items?\b/i.exec(
                    anchor.getAttribute("aria-label") || "",
                  )?.[1] ||
                  0,
              );
            const more = photos.find((anchor) => extraPhotos(anchor) > 0);
            const photoUrls = [
              ...new Map(
                photos.flatMap((a) => {
                  const url = new URL(a.href);
                  const id = url.searchParams.get("fbid");
                  return /^\d+$/.test(id || "") &&
                    /^\/photo\/?$/.test(url.pathname) &&
                    [
                      "www.facebook.com",
                      "web.facebook.com",
                      "facebook.com",
                    ].includes(url.hostname)
                    ? [[id, a.href]]
                    : [];
                }),
              ).values(),
            ];
            if (!photoUrls.length) break;
            post = {
              ...reference,
              text,
              photoUrls,
              albumStart: more?.href,
              expectedPhotos: photoUrls.length + (more ? extraPhotos(more) : 0),
            };
            break;
          }
        }
        if (post || includeReferences)
          result.push(post || { ...reference, text: "", photoUrls: [] });
      }
      return result;
    }, includeReferences);
  const metadata = new Map(
    (await readFacebookMetadata(page)).map((post) => [post.id, post]),
  );
  const found = new Map();
  rememberPosts(
    found,
    posts.map(({ publicationLabel, ...post }) => {
      const album =
        post.photoUrls[0] && new URL(post.photoUrls[0]).searchParams.get("set");
      const data = metadata.get(album?.replace(/^pcb\./, ""));
      return {
        ...post,
        ...(album && { albumKey: album }),
        text: data?.text || post.text,
        publishedOn:
          data?.publishedOn || facebookPublishedDay(publicationLabel),
        ...(data?.publishedAt && { publishedAt: data.publishedAt }),
        ...(data?.expectedPhotos && {
          expectedPhotos: data.expectedPhotos,
          photoCountVerified: true,
        }),
        photoUrls: [
          ...new Set([
            ...post.photoUrls.map((url) => {
              const link = new URL(url);
              return `https://web.facebook.com/photo/?fbid=${link.searchParams.get("fbid")}&set=${link.searchParams.get("set")}`;
            }),
            ...(data?.photos || []).map(
              (id) => `https://web.facebook.com/photo/?fbid=${id}&set=${album}`,
            ),
          ]),
        ],
      };
    }),
  );
  return [...found.values()];
}

export async function readFacebookPermalink(page, url) {
  const posts = await readFacebookPosts(page);
  const exact = posts.find(
    (entry) => entry.url.replace(/\/$/, "") === url.replace(/\/$/, ""),
  );
  if (exact) return exact;

  // The timestamp link can use another opaque identifier for the same post.
  const canonical = await page
    .locator('link[rel="canonical"]')
    .evaluateAll((links) => links[0]?.href ?? "");
  const id = /\/ledcm2\/posts\/(?:[^/]+\/)?(\d+)\/?$/.exec(canonical)?.[1];
  return (
    id &&
    posts.find((entry) =>
      entry.photoUrls.some(
        (photo) => new URL(photo).searchParams.get("set") === `pcb.${id}`,
      ),
    )
  );
}

export async function readFacebookPreviewPhotos(page) {
  const links = await page
    .locator('a[href*="/photo"]')
    .evaluateAll((anchors) => anchors.map((anchor) => anchor.href));
  return [
    ...new Set(
      links.flatMap((link) => {
        const url = new URL(link);
        return /^https:\/\/(?:web\.|www\.)?facebook\.com$/.test(url.origin) &&
          /^\/photo\/?$/.test(url.pathname) &&
          /^\d+$/.test(url.searchParams.get("fbid") || "") &&
          /^pb\.\d+\.-2207520000$/.test(url.searchParams.get("set") || "")
          ? [
              `${url.origin}/photo/?fbid=${url.searchParams.get("fbid")}&set=${url.searchParams.get("set")}`,
            ]
          : [];
      }),
    ),
  ];
}

export async function readFacebookPhotoParent(page, preview) {
  if (!URL.canParse(preview)) return null;
  const seed = new URL(preview),
    current = new URL(page.url());
  const photoId = seed.searchParams.get("fbid"),
    owner = /^pb\.(\d+)\.-2207520000$/.exec(
      seed.searchParams.get("set") || "",
    )?.[1];
  if (
    !owner ||
    !/^https:\/\/(?:web\.|www\.)?facebook\.com$/.test(seed.origin) ||
    !/^\/photo\/?$/.test(seed.pathname) ||
    !/^\d+$/.test(photoId || "") ||
    !/^https:\/\/(?:web\.|www\.)?facebook\.com$/.test(current.origin) ||
    !/^\/photo\/?$/.test(current.pathname) ||
    current.searchParams.get("fbid") !== photoId
  )
    return null;
  const links = await page
    .locator('script[type="application/json"]')
    .evaluateAll(
      (scripts, { photoId, owner }) => {
        const links = new Set();
        const walk = (value) => {
          if (!value || typeof value !== "object") return;
          // Bind the parent to this exact observed photo and its public owner.
          // creation_story is the individual photo, not the containing album.
          if (
            value.id === photoId &&
            value.owner?.id === owner &&
            /^\d+$/.test(value.container_story?.post_id || "") &&
            typeof value.container_story?.url === "string"
          )
            links.add(value.container_story.url);
          for (const child of Object.values(value))
            if (child && typeof child === "object") walk(child);
        };
        for (const script of scripts) {
          try {
            walk(JSON.parse(script.textContent));
          } catch {
            /* Unrelated/incomplete public data. */
          }
        }
        return [...links];
      },
      { photoId, owner },
    );
  return links.find((link) => postUrl.test(link)) || null;
}

async function settledFacebookPermalink(page, url) {
  let post;
  for (let attempt = 0; attempt < 4; attempt++) {
    post = await readFacebookPermalink(page, url);
    if (post?.photoCountVerified && !truncatedCaption.test(post.text)) break;
    if (attempt < 3) await page.waitForTimeout(500);
  }
  return post;
}

function rememberPosts(found, posts) {
  for (const post of posts) {
    if (!postUrl.test(post.url)) continue;
    const previous = found.get(post.url);
    const verified = post.photoCountVerified ?? previous?.photoCountVerified;
    const expected = post.photoCountVerified
      ? post.expectedPhotos
      : previous?.photoCountVerified
        ? previous.expectedPhotos
        : (post.expectedPhotos ?? previous?.expectedPhotos);
    found.set(post.url, {
      ...previous,
      ...post,
      text:
        (previous?.text?.length || 0) > (post.text?.length || 0)
          ? previous.text
          : post.text,
      publishedOn: post.publishedOn || previous?.publishedOn || null,
      ...((post.publishedAt || previous?.publishedAt) && {
        publishedAt: post.publishedAt || previous.publishedAt,
      }),
      ...(verified !== undefined && { photoCountVerified: verified }),
      ...(expected !== undefined && { expectedPhotos: expected }),
      photoUrls: [
        ...new Set([...(previous?.photoUrls || []), ...(post.photoUrls || [])]),
      ],
    });
  }
}

async function collectPublicPosts(page, found, maxScrolls, stableLimit = 5) {
  let unchanged = 0;
  let limited = false;
  for (let scroll = 0; scroll <= maxScrolls; scroll++) {
    const more = page.getByRole("button", { name: /^(See more|ดูเพิ่มเติม)$/ });
    for (const button of await more.all())
      if (await button.isVisible())
        await button.click({ timeout: 1500 }).catch(() => {});
    const before = found.size;
    rememberPosts(found, await readFacebookPosts(page, true));
    const gate = page
      .getByRole("dialog")
      .filter({
        hasText: /See more on Facebook|Log in to Facebook|เข้าสู่ระบบ/,
      })
      .first();
    if (await gate.isVisible()) limited = true;
    unchanged = before === found.size ? unchanged + 1 : 0;
    if ((scroll >= 3 && unchanged >= stableLimit) || scroll === maxScrolls)
      break;
    await page.mouse.move(700, 840);
    await page.mouse.wheel(0, 1800);
    await page.waitForTimeout(1000);
    await dismiss(page);
  }
  return limited;
}

export function nextFacebookArchiveLink(posts, auctionDates, checked) {
  const days = auctionDates.map(Date.parse);
  const distance = (day) =>
    Math.min(...days.map((date) => Math.abs(date - Date.parse(day))));
  const unique = new Map(
    posts.map((post) => [post.albumKey || post.url, post]),
  );
  return [...unique.values()]
    .filter(
      (p) =>
        postUrl.test(p.url) &&
        !checked.has(p.url) &&
        !checked.has(p.albumKey) &&
        p.publishedOn,
    )
    .sort((a, b) => distance(a.publishedOn) - distance(b.publishedOn))[0]?.url;
}

function albumIdentity(post) {
  if (post.albumKey) return post.albumKey;
  const link =
    post.photoUrls?.[0] ||
    post.images?.find((image) =>
      /^https:\/\/(?:web\.|www\.)?facebook\.com\/photo\/?\?/.test(
        image.sourceUrl || "",
      ),
    )?.sourceUrl;
  const album = link && new URL(link).searchParams.get("set");
  return /^pcb\.\d+$/.test(album || "") ? album : post.url;
}

function completeAlbum(album) {
  return facebookAlbumComplete(album);
}

export function createFacebookSource(
  evidencePath,
  {
    maxScrolls = 20,
    postIndex,
    caseIndex,
    readCatalog = async () => ({ dates: [], legacy: [] }),
    launchBrowser = () => chromium.launch({ headless: true }),
    downloadAlbum = downloadFacebookAlbum,
    clock = () => new Date(),
  },
) {
  let task,
    timer,
    browser,
    stopping = false;
  let progress = null;
  const feedOptions = {
    locale: "en-US",
    timezoneId: "Asia/Bangkok",
    viewport: { width: 1440, height: 1100 },
    acceptDownloads: false,
  };

  async function syncLibrary(
    force,
    requestedDate = null,
    requestedKind = null,
  ) {
    requestedKind = facebookKind(requestedKind);
    const requestedDates =
      requestedDate === null
        ? null
        : new Set(
            Array.isArray(requestedDate) ? requestedDate : [requestedDate],
          );
    const singleDate =
      requestedDates?.size === 1 ? [...requestedDates][0] : null;
    const index = await postIndex.read();
    if (
      !force &&
      index.albums &&
      clock().getTime() - Date.parse(index.checkedAt) < 6 * 3600000
    )
      return;
    const { dates, legacy } = await readCatalog();
    const references = new Map(
      (index.posts || [])
        .filter((post) => postUrl.test(post.url))
        .map((post) => [post.url, post]),
    );
    const albums = new Map(
      (index.albums || []).map((album) => [album.albumKey, album]),
    );
    const found = new Map();
    let previewPhotos = [];
    const warnings = [];
    const discovery = index.discovery || {};
    const save = (checkedAt = index.checkedAt) =>
      postIndex.write({
        checkedAt,
        posts: [...references.values()],
        albums: [...albums.values()],
        warnings: [...new Set(warnings)],
        discovery,
      });
    try {
      progress = {
        message: "กำลังอ่านฟีด Facebook",
        targetDate: singleDate,
      };
      browser = await launchBrowser();
      const context = await browser.newContext(feedOptions);
      const page = await context.newPage();
      try {
        await page.goto(PAGE, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await dismiss(page);
        previewPhotos = await readFacebookPreviewPhotos(page);
        await page
          .locator('a[href*="/ledcm2/posts/"]')
          .first()
          .waitFor({ timeout: 12000 });
        if (await collectPublicPosts(page, found, maxScrolls))
          warnings.push(
            "Facebook จำกัดการเลื่อนฟีดสาธารณะ คลังมีเฉพาะอัลบั้มที่เปิดได้",
          );
      } catch {
        warnings.push(
          "อ่านฟีด Facebook สาธารณะไม่ได้ จะลองเปิดอัลบั้มจากลิงก์ที่เคยพบ",
        );
      }
      // The sidebar is hydrated after the first feed links. Re-read it after
      // collection, with a bounded wait when those previews have not appeared.
      for (let attempt = 0; attempt < 3; attempt++) {
        previewPhotos = [
          ...new Set([
            ...previewPhotos,
            ...(await readFacebookPreviewPhotos(page)),
          ]),
        ];
        if (previewPhotos.length) break;
        if (attempt < 2) await page.waitForTimeout(500);
      }

      const today = bangkokDay(clock());
      const targetDates = [
        ...new Set(
          dates
            .map(auctionISO)
            .filter(
              (date) => date && (!requestedDates || requestedDates.has(date)),
            ),
        ),
      ];
      const missingStages = () =>
        missingFacebookStages(
          [...albums.values(), ...references.values(), ...found.values()],
          targetDates,
          today,
          requestedKind,
        );
      // Public feeds may omit a newly posted album while the Photos preview
      // already contains it. Follow observed preview photos to their own
      // container_story URL, then verify the caption/date on that public post.
      if (missingStages().length) {
        const parents = new Set();
        for (const preview of previewPhotos.slice(0, 8)) {
          if (stopping) break;
          progress = {
            message: "กำลังค้นโพสต์จากรูปตัวอย่างสาธารณะ",
            targetDate: singleDate,
          };
          try {
            await page.goto(preview, {
              waitUntil: "domcontentloaded",
              timeout: 12000,
            });
            await dismiss(page);
            let parent;
            for (let attempt = 0; attempt < 3 && !parent; attempt++) {
              parent = await readFacebookPhotoParent(page, preview);
              if (!parent && attempt < 2) await page.waitForTimeout(500);
            }
            if (!parent || parents.has(parent)) continue;
            parents.add(parent);
            await page.goto(parent, {
              waitUntil: "domcontentloaded",
              timeout: 18000,
            });
            await dismiss(page);
            const post = await settledFacebookPermalink(page, parent);
            if (post) rememberPosts(found, [post]);
            rememberPosts(found, await readFacebookPosts(page, true));
          } catch {
            warnings.push(
              "เปิดโพสต์จากรูปตัวอย่างบางรายการไม่ได้ ระบบจะลองใหม่ในรอบถัดไป",
            );
          }
        }
      }
      const missingTargets = missingStages();
      const visited = new Map(
        missingTargets.map(({ date, kind }) => [
          facebookStageKey(date, kind),
          new Set(discovery[date]?.stages?.[kind]?.visited || []),
        ]),
      );
      const exhausted = new Set(),
        opened = new Set();
      let archiveAttempts = 0;
      for (; archiveAttempts < 12 && !stopping; ) {
        const active = missingStages().filter(
          ({ date, kind }) => !exhausted.has(facebookStageKey(date, kind)),
        );
        if (!active.length) break;
        // Rotate through the least recently checked sets, nearest auction
        // first. A long list of distant future dates must not starve results
        // that are due now, or the remaining dates on subsequent daily runs.
        const [{ date: targetDate, kind }] = prioritizeFacebookStages(
          active,
          discovery,
          today,
        );
        const key = facebookStageKey(targetDate, kind);
        const checked = visited.get(key) || new Set();
        visited.set(key, checked);
        progress = {
          message:
            kind === "result"
              ? "กำลังค้นโพสต์ผลประมูล"
              : "กำลังค้นประกาศก่อนประมูล",
          targetDate,
          targetKind: kind,
        };
        const link = nextFacebookArchiveLink(
          [...references.values(), ...found.values()],
          [targetDate],
          new Set([...checked, ...opened]),
        );
        if (!link) {
          exhausted.add(key);
          continue;
        }
        archiveAttempts++;
        checked.add(link);
        opened.add(link);
        const reference = [...references.values(), ...found.values()].find(
          (post) => post.url === link,
        );
        if (reference?.albumKey) {
          checked.add(reference.albumKey);
          opened.add(reference.albumKey);
        }
        try {
          await page.goto(link, {
            waitUntil: "domcontentloaded",
            timeout: 12000,
          });
          await dismiss(page);
          await collectPublicPosts(page, found, 5, 2);
        } catch {
          warnings.push(
            "เปิดโพสต์ย้อนหลังบางรายการไม่ได้ ระบบจะตรวจลิงก์อื่นต่อ",
          );
        } finally {
          discovery[targetDate] = {
            ...discovery[targetDate],
            visited: [
              ...new Set([
                ...(discovery[targetDate]?.visited || []),
                ...checked,
              ]),
            ].slice(-250),
            stages: {
              ...discovery[targetDate]?.stages,
              [kind]: {
                visited: [...checked].slice(-250),
                checkedAt: clock().toISOString(),
                archiveCheckedAt: clock().toISOString(),
              },
            },
            checkedAt: clock().toISOString(),
          };
          await save();
        }
      }

      // Read each eligible public album once, including incomplete albums from earlier runs.
      const candidates = new Map();
      for (const post of [
        ...references.values(),
        ...legacy,
        ...found.values(),
      ]) {
        if (!postUrl.test(post.url) || !isFacebookAuctionCaption(post.text))
          continue;
        const previous = candidates.get(post.url);
        if (!previous || post.photoUrls?.length || !previous.photoUrls?.length)
          candidates.set(post.url, post);
      }
      const imageOwners = new Map();
      for (const post of legacy) {
        const key = albumIdentity(post);
        imageOwners.set(key, [
          ...(imageOwners.get(key) || []),
          ...(post.images || []),
        ]);
      }

      const attempted = new Set();
      for (const [url, preview] of candidates) {
        if (stopping) break;
        const previewDate = facebookPostDetails(preview)?.date;
        if (
          requestedKind &&
          facebookPostDetails(preview)?.kind &&
          facebookPostDetails(preview).kind !== requestedKind
        )
          continue;
        if (previewDate && !selectFacebookPosts([preview], dates, today).length)
          continue;
        if (requestedDates && previewDate && !requestedDates.has(previewDate))
          continue;
        progress = {
          message: "กำลังเก็บรูปจากโพสต์",
          targetDate: facebookPostDetails(preview)?.date || null,
          targetKind: facebookPostDetails(preview)?.kind || requestedKind,
        };
        let key = albumIdentity(preview);
        let known =
          albums.get(key) || albums.get(references.get(url)?.albumKey);
        let priorImages = await existingFacebookImages(
          known?.images || [],
          evidencePath,
        );
        if (
          known &&
          completeAlbum({ ...known, images: priorImages }) &&
          preview.photoCountVerified &&
          preview.expectedPhotos === known.expectedPhotos
        ) {
          if (
            preview.publishedAt &&
            preview.publishedAt !== known.publishedAt
          ) {
            albums.set(known.albumKey || key, {
              ...known,
              publishedAt: preview.publishedAt,
              publishedOn: preview.publishedOn,
            });
            await save();
          }
          continue;
        }
        let post = preview;
        if (
          !post.photoUrls?.length ||
          !post.publishedOn ||
          !post.photoCountVerified ||
          truncatedCaption.test(post.text)
        ) {
          try {
            await page.goto(url, {
              waitUntil: "domcontentloaded",
              timeout: 18000,
            });
            await page
              .locator('a[href*="/photo"]')
              .first()
              .waitFor({ timeout: 4500 });
            post = (await settledFacebookPermalink(page, url)) || preview;
          } catch {
            warnings.push("เปิดโพสต์บางรายการเพื่อซิงค์รูปไม่ได้");
          }
        }
        if (
          !post.publishedOn ||
          truncatedCaption.test(post.text) ||
          !isFacebookAuctionCaption(post.text)
        )
          continue;
        if (
          !selectFacebookPosts([post], dates, today).length ||
          (requestedKind &&
            facebookPostDetails(post)?.kind !== requestedKind) ||
          (requestedDates &&
            !requestedDates.has(facebookPostDetails(post)?.date))
        )
          continue;
        key = albumIdentity(post);
        known = albums.get(key) || known;
        if (attempted.has(key)) continue;
        attempted.add(key);
        priorImages = await existingFacebookImages(
          [
            ...(known?.images || []),
            ...(imageOwners.get(key) || []),
            ...(imageOwners.get(url) || []),
          ],
          evidencePath,
        );
        const expectedPhotos = post.photoCountVerified
          ? post.expectedPhotos
          : known?.photoCountVerified
            ? known.expectedPhotos
            : Math.max(post.expectedPhotos || 0, known?.expectedPhotos || 0) ||
              null;
        const photoCountVerified = Boolean(
          post.photoCountVerified ||
            (known?.photoCountVerified &&
              expectedPhotos === known.expectedPhotos),
        );
        references.set(url, {
          url,
          text: post.text,
          publishedOn: post.publishedOn,
          ...((post.publishedAt || known?.publishedAt) && {
            publishedAt: post.publishedAt || known.publishedAt,
          }),
          expectedPhotos,
          photoCountVerified,
          albumKey: key,
        });
        if (
          completeAlbum({
            expectedPhotos,
            photoCountVerified,
            images: priorImages,
          })
        ) {
          albums.set(key, {
            albumKey: key,
            url: known?.url || url,
            text: post.text,
            publishedOn: post.publishedOn,
            ...((post.publishedAt || known?.publishedAt) && {
              publishedAt: post.publishedAt || known.publishedAt,
            }),
            expectedPhotos,
            photoCountVerified,
            downloadedPhotos: priorImages.length,
            images: priorImages,
          });
          await save();
          continue;
        }
        const { images, loginRequired } = await downloadAlbum({
          page,
          context,
          candidate: post,
          priorImages,
          expectedPhotos,
          evidencePath,
          warnings,
          navigate: navigateFacebookPhoto,
        });
        const album = {
          albumKey: key,
          url: known?.url || url,
          text: post.text,
          publishedOn: post.publishedOn,
          ...((post.publishedAt || known?.publishedAt) && {
            publishedAt: post.publishedAt || known.publishedAt,
          }),
          expectedPhotos,
          photoCountVerified,
          downloadedPhotos: images.length,
          images,
        };
        albums.set(key, album);
        if (loginRequired && !completeAlbum(album))
          warnings.push(
            "ตัวดูรูปสาธารณะของ Facebook ยังเปิดรูปบางส่วนไม่ได้ ระบบจะลองใหม่ในรอบถัดไป",
          );
        await save();
      }

      for (const post of found.values()) {
        if (!postUrl.test(post.url) || !post.publishedOn) continue;
        rememberPosts(references, [
          {
            url: post.url,
            publishedOn: post.publishedOn,
            ...(post.publishedAt && { publishedAt: post.publishedAt }),
            text: post.text,
            expectedPhotos: post.expectedPhotos,
            photoCountVerified: post.photoCountVerified,
            albumKey: albumIdentity(post),
          },
        ]);
      }
      if (!stopping) {
        const checkedAt = clock().toISOString();
        for (const date of targetDates) {
          discovery[date] = {
            ...discovery[date],
            checkedAt,
            stages: { ...discovery[date]?.stages },
          };
          for (const kind of requiredFacebookKinds(
            date,
            today,
            requestedKind,
          )) {
            const previous = discovery[date].stages[kind] || {};
            const archiveCheckedAt =
              previous.archiveCheckedAt ||
              (previous.visited?.length ? previous.checkedAt : null);
            discovery[date].stages[kind] = {
              ...previous,
              ...(archiveCheckedAt && { archiveCheckedAt }),
              checkedAt,
            };
          }
        }
        await save(requestedDate ? index.checkedAt : checkedAt);
        // Index each new shared photo for every property, without waiting for a details view.
        void caseIndex
          ?.rebuild?.([...albums.values()])
          .catch((error) =>
            console.warn("Facebook case index:", error.message.split("\n")[0]),
          );
      }
    } finally {
      await browser?.close();
      browser = undefined;
      progress = null;
    }
  }

  async function status() {
    const index = await postIndex.read();
    const albums = index.albums || [];
    const complete = albums.filter(completeAlbum).length;
    return {
      running: Boolean(task),
      checkedAt: index.checkedAt,
      total: albums.length,
      complete,
      partial: albums.length - complete,
      photos: new Set(
        albums.flatMap((album) => album.images.map((image) => image.photoId)),
      ).size,
      warnings: index.warnings || [],
      progress,
    };
  }

  async function validateLibrary() {
    const index = await postIndex.read();
    let changed = false;
    const albums = [];
    for (const album of index.albums || []) {
      const images = await existingFacebookImages(
        album.images || [],
        evidencePath,
      );
      changed ||= images.length !== (album.images || []).length;
      albums.push({ ...album, images });
    }
    if (changed) await postIndex.write({ ...index, albums });
  }

  async function refresh(force = true, date = null, kind = null) {
    if (!task && !stopping)
      task = syncLibrary(force, date, kind).finally(() => {
        task = undefined;
      });
    await task;
    return status();
  }

  async function start(date = null, kind = null) {
    void refresh(true, date, kind)
      .catch(async (error) => {
        const index = await postIndex.read();
        await postIndex.write({
          ...index,
          warnings: [
            ...new Set([
              ...(index.warnings || []),
              error.message.split("\n")[0],
            ]),
          ],
        });
      })
      .catch((error) =>
        console.warn("Facebook library:", error.message.split("\n")[0]),
      );
    return status();
  }

  async function library() {
    const index = await postIndex.read();
    const catalog = await readCatalog();
    return {
      ...(await status()),
      groups: facebookLibraryGroups(index, catalog.properties || []),
    };
  }

  async function forProperty(property) {
    const index = await postIndex.read();
    const posts = selectFacebookPosts(
      index.albums || [],
      property.auctionDates || [],
      bangkokDay(clock()),
    );
    const groups = facebookPropertyGroups(
      posts,
      property.auctionDates || [],
      bangkokDay(clock()),
    );
    const nonempty = [];
    const dateGroups = await Promise.all(
      groups.map(async (group) => ({
        ...group,
        stages: await Promise.all(
          group.stages.map(async (stage) => {
            const filtered =
              caseIndex && stage.posts.length
                ? await caseIndex.forAlbums(
                    stage.posts,
                    property.caseNumber,
                    property,
                  )
                : { posts: [] };
            if (stage.posts.length) nonempty.push(filtered);
            return { ...stage, ...filtered };
          }),
        ),
      })),
    );
    const result = caseIndex
      ? nonempty.length === 1
        ? nonempty[0]
        : await caseIndex.forAlbums(posts, property.caseNumber, property)
      : { posts };
    return { checkedAt: index.checkedAt, ...result, dateGroups };
  }

  function scheduleIndex() {
    if (timer || stopping) return;
    const tick = () =>
      void refresh(false).catch((error) =>
        console.warn("Facebook albums:", error.message.split("\n")[0]),
      );
    timer = setInterval(tick, 15 * 60000);
    timer.unref();
    tick();
  }

  async function stopIndex() {
    stopping = true;
    clearInterval(timer);
    await browser?.close().catch(() => {});
    await task?.catch(() => {});
  }

  return {
    status,
    validateLibrary,
    refresh,
    start,
    library,
    forProperty,
    scheduleIndex,
    stopIndex,
  };
}
