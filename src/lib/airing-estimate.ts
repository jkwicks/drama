import { formatDateOnly } from "@/lib/date";

const DEFAULT_CADENCE_DAYS = 7;
const DAY_MS = 86_400_000;
const ACTIVE_TMDB_STATUSES = new Set(["Returning Series", "In Production", "Planned"]);

export interface AiringEstimateInput {
  nextEpisodeAirDate: Date | null;
  nextEpisodeNumber: number | null;
  lastEpisodeAirDate: Date | null;
  seasonEpisodeCount: number | null;
  tmdbShowStatus: string | null;
}

export interface AiringEstimate {
  label: string;
  estimatedFinishDate: Date;
  confidence: "high" | "low";
}

/**
 * Estimates when a currently-WATCHING drama will finish airing, from raw
 * TMDB signal refreshed by the "Refresh my library" action. Directional
 * only — TMDB's episode-count fields often reflect episodes aired so far
 * rather than a confirmed final order for in-progress shows.
 */
export function estimateCompletion(
  info: AiringEstimateInput,
): AiringEstimate | null {
  if (info.tmdbShowStatus && !ACTIVE_TMDB_STATUSES.has(info.tmdbShowStatus)) {
    return null;
  }
  if (
    !info.nextEpisodeAirDate ||
    info.nextEpisodeNumber === null ||
    info.seasonEpisodeCount === null
  ) {
    return null;
  }

  const remaining = info.seasonEpisodeCount - info.nextEpisodeNumber + 1;
  if (remaining <= 0) return null;

  let cadenceDays = DEFAULT_CADENCE_DAYS;
  let confidence: "high" | "low" = "low";
  if (info.lastEpisodeAirDate) {
    const gapDays = Math.round(
      (info.nextEpisodeAirDate.getTime() - info.lastEpisodeAirDate.getTime()) / DAY_MS,
    );
    if (gapDays > 0 && gapDays < 30) {
      cadenceDays = gapDays;
      confidence = "high";
    }
  }

  const estimatedFinishDate = new Date(
    info.nextEpisodeAirDate.getTime() + (remaining - 1) * cadenceDays * DAY_MS,
  );

  return {
    label: `~${remaining} ep${remaining === 1 ? "" : "s"} left · finishes ~${formatDateOnly(estimatedFinishDate, { month: "short", year: "numeric" })}`,
    estimatedFinishDate,
    confidence,
  };
}
