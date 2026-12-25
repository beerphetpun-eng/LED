import { auctionISO, selectFacebookPosts } from "./catalog.mjs";

export const facebookKinds = ["announcement", "result"];
export function facebookKind(value) {
  if (value === undefined || value === null) return null;
  if (!facebookKinds.includes(value))
    throw Error("ประเภทชุด Facebook ไม่ถูกต้อง");
  return value;
}
export const facebookStageKey = (date, kind) => `${date}:${kind}`;
const normalizedDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? auctionISO(value.split("-").reverse().join("/"))
    : auctionISO(value);
export function requiredFacebookKinds(date, today, kind = null) {
  return (kind ? [kind] : facebookKinds).filter(
    (value) => value !== "result" || date <= today,
  );
}
export function missingFacebookStages(posts, dates, today, kind = null) {
  const unique = [...new Set(dates.map(normalizedDate).filter(Boolean))];
  const covered = new Set(
    selectFacebookPosts(
      posts,
      unique.map((date) => date.split("-").reverse().join("/")),
      today,
    ).map((post) => facebookStageKey(post.match.date, post.match.kind)),
  );
  return unique.flatMap((date) =>
    requiredFacebookKinds(date, today, kind)
      .filter((kind) => !covered.has(facebookStageKey(date, kind)))
      .map((kind) => ({ date, kind })),
  );
}
export function prioritizeFacebookStages(stages, discovery, today) {
  const checked = ({ date, kind }) => {
    const stage = discovery[date]?.stages?.[kind];
    return (
      Date.parse(
        stage?.archiveCheckedAt ||
          (stage?.visited?.length ? stage.checkedAt : null),
      ) || 0
    );
  };
  const distance = ({ date }) => Math.abs(Date.parse(date) - Date.parse(today));
  return [...stages].sort(
    (a, b) => checked(a) - checked(b) || distance(a) - distance(b),
  );
}
export function facebookAlbumComplete(album) {
  return (
    album.photoCountVerified === true &&
    Number.isSafeInteger(album.expectedPhotos) &&
    album.expectedPhotos > 0 &&
    new Set((album.images || []).map((image) => image.photoId || image.url))
      .size >= album.expectedPhotos
  );
}
export function facebookPhotoCoverage(posts) {
  const selected = [
    ...new Map(
      posts.map((post, i) => [post.albumKey || post.url || i, post]),
    ).values(),
  ];
  return {
    photoComplete: selected.length > 0 && selected.every(facebookAlbumComplete),
    downloadedPhotos: new Set(
      selected.flatMap((post) =>
        (post.images || []).map((image) => image.photoId || image.url),
      ),
    ).size,
    expectedPhotos:
      selected.length &&
      selected.every(
        (post) =>
          post.photoCountVerified === true &&
          Number.isSafeInteger(post.expectedPhotos) &&
          post.expectedPhotos > 0,
      )
        ? selected.reduce((sum, post) => sum + post.expectedPhotos, 0)
        : null,
    eligibleAlbums: selected.length,
    completedAlbums: selected.filter(facebookAlbumComplete).length,
  };
}
export function facebookStageBuckets(posts, date, today) {
  return facebookKinds.map((kind) => {
    const selected = posts.filter(
      (post) => (post.match?.kind || post.kind) === kind,
    );
    const required = kind === "announcement" || date <= today;
    const coverage = facebookPhotoCoverage(selected);
    return {
      kind,
      required,
      state: !required
        ? "not_due"
        : coverage.photoComplete
          ? "complete"
          : selected.length
            ? "partial"
            : "missing",
      ...coverage,
      posts: selected,
    };
  });
}
export function facebookPropertyGroups(posts, dates, today) {
  const unique = [...new Set(dates.map(normalizedDate).filter(Boolean))].sort(
    (a, b) => {
      const pastA = a <= today,
        pastB = b <= today;
      return pastA !== pastB
        ? pastA
          ? -1
          : 1
        : pastA
          ? b.localeCompare(a)
          : a.localeCompare(b);
    },
  );
  return unique.map((date) => ({
    date,
    stages: facebookStageBuckets(
      posts.filter((post) => post.match?.date === date),
      date,
      today,
    ),
  }));
}
