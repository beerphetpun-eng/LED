export function auctionISO(value: unknown): string | null;
export function bangkokDay(now?: Date): string;
export function nextAuction(
  dates?: readonly string[],
  reference?: string,
): { day: string; label: string } | null;
export type NextAuctionBounds = { from: string | null; to: string | null };
export function nextAuctionBounds(
  filters?: Record<string, string | undefined>,
): NextAuctionBounds;
export function matchesNextAuction(
  property: { auctionDates?: readonly string[] },
  bounds: NextAuctionBounds,
  reference?: string,
): boolean;
