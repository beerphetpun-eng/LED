import { auctionISO } from "../domain/catalog.mjs";
import {
  facebookPropertyMatch,
  similarFacebookCase,
} from "../domain/facebook-property-match.mjs";

export function createFacebookMapper({ caseIndex, contexts }) {
  const abort = new AbortController();
  async function map({
    albums,
    properties,
    allProperties = properties,
    allAlbums = albums,
  }) {
    const indexes = await caseIndex.snapshot(albums);
    let reviewedImages = 0;
    const days = [...new Set(albums.map((album) => album.match.date))];
    for (const day of days) {
      const selected = albums.filter((album) => album.match.date === day),
        urls = [
          ...new Set(
            selected.flatMap((album) => album.images.map((image) => image.url)),
          ),
        ];
      const targets = properties.filter((property) =>
        (property.auctionDates || []).some((raw) => auctionISO(raw) === day),
      );
      const missing = targets.filter(
        (property) =>
          !urls.some((url) =>
            facebookPropertyMatch(indexes.get(url), property),
          ),
      );
      for (const url of urls) {
        if (abort.signal.aborted) return;
        const index = indexes.get(url);
        const rows = (index?.rowReview?.rows || []).filter(
          (row) =>
            row.caseNumber &&
            missing.some((property) =>
              similarFacebookCase(property.caseNumber, row.caseNumber),
            ),
        );
        if (!rows.length) continue;
        await contexts.ensure(
          url,
          rows,
          allProperties.filter((property) =>
            (property.auctionDates || []).some((raw) =>
              allAlbums.some(
                (album) =>
                  album.images.some((image) => image.url === url) &&
                  album.match?.date === auctionISO(raw),
              ),
            ),
          ),
          abort.signal,
        );
        reviewedImages++;
      }
    }
    return { reviewedImages };
  }
  return {
    map,
    stop() {
      abort.abort();
    },
  };
}
