/**
 * Version 1 backups (before Phase 3) keep watch progress in two season fields
 * that the database no longer has (dropped in Phase 6.1):
 *
 * - `watchedSeasons`: completed season numbers, e.g. "1,2";
 * - `seasonStatuses`: JSON of season number → status, e.g. {"2":"WATCHING"}.
 *
 * Importing one converts them into viewings exactly as the Phase 3 migration
 * did (owner's decisions of 2 Dec 2026), so an old backup still restores.
 *
 * Imports are relative with `.ts` extensions so tests can load this file with
 * plain `node`.
 */
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  applyShowStatusRaw, createViewing, recomputeDrama, viewingsOf, type ShowState,
} from "../progress.ts";
import {
  byNewest, deriveShowStatus, isOpenStatus, seasonStatusesFromViewings, VIEWING_STATUSES, type ViewingStatus,
} from "../progress-rules.ts";

type Tx = Prisma.TransactionClient;

type SeasonStatuses = Record<string, ViewingStatus>;

export interface LegacyProgress {
  id: string;
  status: ViewingStatus;
  lastWatched: Date | null;
  watchedSeasons: string | null;
  seasonStatuses: string | null;
}

function validateSeasonStatuses(value: unknown): asserts value is SeasonStatuses {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.entries(value).some(([number, status]) => !/^[1-9]\d*$/.test(number) ||
        !Number.isSafeInteger(Number(number)) || !VIEWING_STATUSES.includes(status as ViewingStatus))) {
    throw new Error("Invalid season statuses");
  }
}

/**
 * Checks a v1 backup row's season fields and returns them. Throws an Error
 * whose message names the problem ("invalid season progress", …), for the
 * importer to report against the row.
 */
export function legacySeasonFields(row: Record<string, unknown>): Pick<LegacyProgress, "watchedSeasons" | "seasonStatuses"> {
  const { watchedSeasons, seasonStatuses } = row;
  if (watchedSeasons != null && (typeof watchedSeasons !== "string" ||
      (watchedSeasons !== "" && !/^[1-9]\d*(,[1-9]\d*)*$/.test(watchedSeasons)))) throw new Error("invalid season progress");
  if (seasonStatuses != null) {
    if (typeof seasonStatuses !== "string" || seasonStatuses.length > 100000) throw new Error("invalid seasonStatuses");
    let parsed: unknown;
    try { parsed = JSON.parse(seasonStatuses); } catch { throw new Error("seasonStatuses isn’t valid JSON"); }
    try { validateSeasonStatuses(parsed); } catch { throw new Error("invalid season statuses"); }
  }
  return { watchedSeasons: (watchedSeasons as string | null | undefined) || null, seasonStatuses: (seasonStatuses as string | null | undefined) ?? null };
}

/** The season → status map: `watchedSeasons` as Completed, then `seasonStatuses` on top. */
function parseSeasonStatuses(seasonStatuses: string | null, watchedSeasons: string | null): SeasonStatuses {
  const statuses: SeasonStatuses = Object.fromEntries(
    (watchedSeasons ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).map((n) => [n, "COMPLETED"]),
  );
  if (seasonStatuses) {
    const parsed: unknown = JSON.parse(seasonStatuses);
    validateSeasonStatuses(parsed);
    Object.assign(statuses, parsed);
  }
  return statuses;
}

/**
 * Creates viewings for a drama from a v1 backup's season fields, then
 * recalculates. The drama must have no viewings yet; removed titles are
 * converted too.
 *
 * - Each season entry becomes one viewing with that status (dates approximate).
 * - No entries: one season-1 viewing with the show's status, or none for Plan to Watch.
 * - If the entries derive a different status than the stored one (the card
 *   dropdown was used after the season dropdowns), `setShowStatus` logic is
 *   applied on top so the status is kept.
 * - `lastWatched` goes on the highest Completed season, or failing that the
 *   highest Dropped one. A Watching or planned show with a date but no
 *   Completed season gets an earlier Completed viewing, so the date is kept and
 *   the open one is a rewatch.
 */
export async function convertLegacyProgress(tx: Tx, legacy: LegacyProgress): Promise<ShowState> {
  const { id: dramaId, status, lastWatched } = legacy;
  if (await tx.viewing.count({ where: { dramaId } })) throw new Error(`Drama ${dramaId} already has viewings`);
  const map = parseSeasonStatuses(legacy.seasonStatuses, legacy.watchedSeasons);
  const entries = Object.entries(map).map(([n, s]) => [Number(n), s] as const).sort((a, b) => a[0] - b[0]);
  if (!entries.length && status !== "PLAN_TO_WATCH") entries.push([1, status]);

  const hasCompletedEntry = entries.some(([, s]) => s === "COMPLETED");
  const rewatchSeason = lastWatched && isOpenStatus(status) && !hasCompletedEntry ? (entries[0]?.[0] ?? 1) : null;
  if (rewatchSeason !== null) {
    await createViewing(tx, { dramaId, seasonNumber: rewatchSeason, status: "COMPLETED", finishedAt: lastWatched, datesApproximate: true });
    if (!entries.length) entries.push([rewatchSeason, status]);
  }
  for (const [seasonNumber, seasonStatus] of entries) {
    await createViewing(tx, {
      dramaId, seasonNumber, status: seasonStatus, datesApproximate: true, isRewatch: seasonNumber === rewatchSeason,
    });
  }
  if (deriveShowStatus(seasonStatusesFromViewings(await viewingsOf(tx, dramaId))) !== status) {
    await applyShowStatusRaw(tx, dramaId, status, { finishedAt: null, approximate: true }, true);
  }

  if (lastWatched && rewatchSeason === null) {
    const viewings = await viewingsOf(tx, dramaId);
    const pick = (s: ViewingStatus) => viewings.filter((v) => v.status === s)
      .sort((a, b) => b.seasonNumber - a.seasonNumber || byNewest(a, b))[0];
    const holder = pick("COMPLETED") ?? pick("DROPPED");
    if (holder) await tx.viewing.update({ where: { id: holder.id }, data: { finishedAt: lastWatched } });
  }
  // Every viewing here was reconstructed, including any the status step added.
  await tx.viewing.updateMany({ where: { dramaId }, data: { datesApproximate: true } });
  return recomputeDrama(tx, dramaId);
}
