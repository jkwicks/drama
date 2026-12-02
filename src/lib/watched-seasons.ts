export function parseWatchedSeasons(raw: string | null): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n));
}

export function serializeWatchedSeasons(seasons: number[]): string | null {
  const unique = Array.from(new Set(seasons)).sort((a, b) => a - b);
  return unique.length ? unique.join(",") : null;
}

export const SEASON_STATUSES = ["PLAN_TO_WATCH", "WATCHING", "COMPLETED", "DROPPED"] as const;
export type SeasonStatus = typeof SEASON_STATUSES[number];
export type SeasonStatuses = Record<string, SeasonStatus>;

export function validateSeasonStatuses(value: unknown): asserts value is SeasonStatuses {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.entries(value).some(([number, status]) => !/^[1-9]\d*$/.test(number) ||
        !Number.isSafeInteger(Number(number)) || !SEASON_STATUSES.includes(status as SeasonStatus))) {
    throw new Error("Invalid season statuses");
  }
}

export function parseSeasonStatuses(raw: string | null | undefined, watched: string | null = null): SeasonStatuses {
  const statuses: SeasonStatuses = Object.fromEntries(parseWatchedSeasons(watched).map(n => [n, "COMPLETED"]));
  if (raw) {
    const parsed: unknown = JSON.parse(raw);
    validateSeasonStatuses(parsed);
    Object.assign(statuses, parsed);
  }
  return statuses;
}

export function seasonSummaryStatus(statuses: SeasonStatuses): SeasonStatus {
  const values = Object.values(statuses);
  if (values.includes("WATCHING")) return "WATCHING";
  if (values.includes("PLAN_TO_WATCH")) return "PLAN_TO_WATCH";
  if (values.includes("COMPLETED")) return "COMPLETED";
  if (values.includes("DROPPED")) return "DROPPED";
  return "PLAN_TO_WATCH";
}
