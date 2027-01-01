export type ChoiceSelection = { include: string[]; exclude: string[] };
export type ChoiceFilters = Record<
  "types" | "statuses" | "stars",
  ChoiceSelection
>;
export function choiceFilters(filters?: Record<string, unknown>): ChoiceFilters;
export function matchesChoices(
  property: {
    propertyType?: string;
    user?: { auctionStatus?: string; stars?: number };
  },
  filters: ChoiceFilters,
): boolean;
export function initialViewFilters(
  raw: string | null,
  initialized?: boolean,
): Record<string, string>;
