import {
  auctionISO,
  bangkokDay,
  facebookPostDetails,
  selectFacebookPosts,
} from "./catalog.mjs";
import { facebookPropertyMatch } from "./facebook-property-match.mjs";
import {
  facebookSourceContext,
  facebookSearchCheckedAt,
  facebookStageReview,
} from "./facebook-source-review.mjs";
import { retainedAuctionReports } from "./auction-reports.mjs";
import {
  facebookAlbumComplete,
  facebookPhotoCoverage,
  facebookStageBuckets,
} from "./facebook-stages.mjs";
export { facebookAlbumComplete } from "./facebook-stages.mjs";

function mappingFor(posts, targets, indexes, checkedAt, knownMatches) {
  const urls = [
    ...new Set(posts.flatMap((post) => post.images.map((image) => image.url))),
  ];
  const matched =
    knownMatches ??
    new Set(
      targets
        .filter((property) =>
          urls.some((url) => facebookPropertyMatch(indexes.get(url), property)),
        )
        .map((property) => property.id),
    );
  return {
    total: targets.length,
    matched: matched.size,
    unmatched: targets.length - matched.size,
    pendingPhotos: urls.filter(
      (url) => !indexes.has(url) || indexes.get(url)?.status === "unreadable",
    ).length,
    complete: targets.length > 0 && matched.size === targets.length,
    checkedAt: checkedAt || null,
    unmatchedProperties: targets
      .filter((property) => !matched.has(property.id))
      .map(({ id, caseNumber, assetSequence }) => ({
        id,
        caseNumber,
        assetSequence,
      })),
  };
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
      const targets = properties.filter((property) =>
        propertyIds.has(property.id),
      );
      const sourceContext = facebookSourceContext(targets);
      const stages = facebookStageBuckets(selected, group.date, today).map(
        (stage) => {
          const checkedAt = stage.required
            ? facebookSearchCheckedAt(index, group.date, stage.kind)
            : null;
          return {
            ...stage,
            checkedAt,
            review: facebookStageReview(
              stage,
              group.date,
              today,
              sourceContext,
              checkedAt,
            ),
            mapping: mappingFor(
              stage.posts,
              targets,
              indexes,
              mapping[group.date]?.stages?.[stage.kind]?.checkedAt,
            ),
          };
        },
      );
      const required = stages.filter((stage) => stage.required);
      const unmatchedByStage = stages.map(
        (stage) =>
          new Set(
            stage.mapping.unmatchedProperties.map((property) => property.id),
          ),
      );
      const combinedMatches = new Set(
        targets
          .filter((property) =>
            unmatchedByStage.some((unmatched) => !unmatched.has(property.id)),
          )
          .map((property) => property.id),
      );
      const combined = mappingFor(
        selected,
        targets,
        indexes,
        mapping[group.date]?.checkedAt,
        combinedMatches,
      );
      return {
        ...group,
        sourceContext,
        officialReports: targets.flatMap((property) =>
          retainedAuctionReports(property.auctionReports, property)
            .filter((report) => report.date === group.date)
            .map((report) => ({ ...report, propertyId: property.id })),
        ),
        checkedAt: index.discovery?.[group.date]?.checkedAt || null,
        properties: propertyIds.size,
        available: group.posts.some(
          (post) => post.eligible && post.images.length,
        ),
        awaitingAnnouncement: Boolean(group.date && group.date > today),
        ...facebookPhotoCoverage(selected),
        photoComplete: required.every((stage) => stage.photoComplete),
        bothPhotoComplete: stages.every((stage) => stage.photoComplete),
        stages,
        mapping: {
          ...combined,
          complete: required.every((stage) => stage.mapping.complete),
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
