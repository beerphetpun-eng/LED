export function isTagId(value: unknown): boolean;
export type TagFilters = { include: string[]; exclude: string[] };
export function tagFilters(
  filters?: Record<string, string | undefined>,
): TagFilters;
export function matchesTag(
  property: { tag?: { id: string } | null },
  filters: TagFilters,
): boolean;
