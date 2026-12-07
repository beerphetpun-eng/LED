import {
  auctionISO,
  bangkokDay,
  facebookPostDetails,
  selectFacebookPosts,
} from "./catalog.mjs";
import { facebookPropertyMatch } from "./facebook-property-match.mjs";

export function facebookAlbumComplete(album) {
  return (
    album.photoCountVerified === true &&
    Number.isSafeInteger(album.expectedPhotos) &&
    album.expectedPhotos > 0 &&
    new Set((album.images || []).map((image) => image.photoId || image.url))
      .size >= album.expectedPhotos
  );
}

export function facebookLibraryGroups(
  index,
  properties,
  today = bangkokDay(),
  indexes = new Map(),
  mapping = {},
) {
  const groups = new Map();
  const albums = index.albums || [];
  const captionDates = albums
    .map(facebookPostDetails)
    .filter(Boolean)
    .map(({ date }) => date.split("-").reverse().join("/"));
  const eligible = new Set(
    selectFacebookPosts(albums, captionDates, today).map(
      (album) => album.albumKey || album.url,
    ),
  );
  const groupFor = (date) => {
    if (!groups.has(date))
      groups.set(date, { date, propertyIds: new Set(), posts: [] });
    return groups.get(date);
  };
  for (const property of properties) {
    for (const raw of property.auctionDates || []) {
      const date = auctionISO(raw);
      if (date) groupFor(date).propertyIds.add(property.id);
    }
  }
  const seen = new Set();
  for (const album of albums) {
    const details = facebookPostDetails(album);
    const key = album.albumKey || album.url;
    if (seen.has(key)) continue;
    seen.add(key);
    const date = details?.date || null;
    if (!groups.has(date)) continue;
    groupFor(date).posts.push({
      ...album,
      kind: details?.kind || null,
      eligible: eligible.has(key),
      complete: facebookAlbumComplete(album),
    });
  }
  return [...groups.values()]
    .map(({ propertyIds, ...group }) => {
      const selected = group.posts.filter((post) => post.eligible);
      const urls = [
        ...new Set(
          selected.flatMap((post) => post.images.map((image) => image.url)),
        ),
      ];
      const targets = properties.filter((property) =>
        propertyIds.has(property.id),
      );
      const matchedIds = new Set(
        targets
          .filter((property) =>
            urls.some((url) =>
              facebookPropertyMatch(indexes.get(url), property),
            ),
          )
          .map((property) => property.id),
      );
      const matched = matchedIds.size;
      const expected =
        selected.length > 0 &&
        selected.every(
          (post) =>
            post.photoCountVerified === true &&
            Number.isSafeInteger(post.expectedPhotos) &&
            post.expectedPhotos > 0,
        )
          ? selected.reduce((n, post) => n + post.expectedPhotos, 0)
          : null;
      const pending = urls.filter(
        (url) => !indexes.has(url) || indexes.get(url)?.status === "unreadable",
      ).length;
      return {
        ...group,
        checkedAt: index.discovery?.[group.date]?.checkedAt || null,
        properties: propertyIds.size,
        available: group.posts.some(
          (post) => post.eligible && post.images.length,
        ),
        awaitingAnnouncement: Boolean(group.date && group.date > today),
        photoComplete:
          selected.length > 0 && selected.every(facebookAlbumComplete),
        downloadedPhotos: selected.reduce(
          (count, post) =>
            count +
            new Set(post.images.map((image) => image.photoId || image.url))
              .size,
          0,
        ),
        expectedPhotos: expected,
        eligibleAlbums: selected.length,
        completedAlbums: selected.filter(facebookAlbumComplete).length,
        mapping: {
          total: targets.length,
          matched,
          unmatched: targets.length - matched,
          pendingPhotos: pending,
          complete: targets.length > 0 && matched === targets.length,
          checkedAt: mapping[group.date]?.checkedAt || null,
          unmatchedProperties: targets
            .filter((property) => !matchedIds.has(property.id))
            .map((property) => ({
              id: property.id,
              caseNumber: property.caseNumber,
              assetSequence: property.assetSequence,
            })),
        },
      };
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

export function pruneFacebookLibrary(index, properties) {
  const usedDates = new Set(
    properties.flatMap((property) =>
      (property.auctionDates || []).map(auctionISO).filter(Boolean),
    ),
  );
  const used = (post) => {
    const date = facebookPostDetails(post)?.date;
    return !date || usedDates.has(date);
  };
  const albums = (index.albums || []).filter(used);
  const retained = new Set(
    albums.flatMap((album) => album.images.map((image) => image.url)),
  );
  const unusedImages = [
    ...new Set(
      (index.albums || [])
        .filter((album) => !used(album))
        .flatMap((album) => album.images.map((image) => image.url)),
    ),
  ].filter((url) => !retained.has(url));
  const discovery = Object.fromEntries(
    Object.entries(index.discovery || {}).filter(([date]) =>
      usedDates.has(date),
    ),
  );
  return {
    index: {
      ...index,
      albums,
      posts: (index.posts || []).filter(used),
      discovery,
    },
    unusedImages,
    removedAlbums: (index.albums || []).length - albums.length,
  };
}

export function pruneLegacyFacebook(property, usedDates) {
  let changed = false;
  let result = property;
  if (property.facebook?.posts) {
    const posts = property.facebook.posts.filter((post) => {
      const date = facebookPostDetails(post)?.date;
      return !date || usedDates.has(date);
    });
    if (posts.length !== property.facebook.posts.length) {
      result = { ...result, facebook: { ...property.facebook, posts } };
      changed = true;
    }
  }
  if (property.assetComponents?.length) {
    const parts = property.assetComponents.map((part) =>
      pruneLegacyFacebook(part, usedDates),
    );
    if (parts.some((part) => part.changed)) {
      result = {
        ...result,
        assetComponents: parts.map((part) => part.property),
      };
      changed = true;
    }
  }
  return { property: result, changed };
}

export function legacyFacebookImages(property) {
  return [
    ...(property.facebook?.posts || []).flatMap((post) =>
      (post.images || []).map((image) => image.url),
    ),
    ...(property.assetComponents || []).flatMap(legacyFacebookImages),
  ];
}
