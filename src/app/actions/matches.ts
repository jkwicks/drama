"use server";

/**
 * TMDB search candidates for "Replace match" (Phase 5.6) and Backfill: the
 * same TMDB search, with a flag or badge for titles already in your library
 * (a title can only be in the library once).
 */
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import { searchTmdb, type SearchResultRow } from "@/lib/search";
import { searchTvShows, type DramaSuggestion } from "@/lib/tmdb";
import { libraryMarks } from "@/lib/library-lookup";
import type { WatchStatus } from "@/generated/prisma/enums";

export type MatchCandidate = SearchResultRow & { inLibrary: boolean };

export async function searchMatches(query: string): Promise<ActionResult<MatchCandidate[]>> {
  return runAction("searchMatches", async () => {
    if (typeof query !== "string" || !query.trim() || query.length > 200) throw new ActionError("Enter a title to search for.");
    let results: SearchResultRow[];
    try { ({ results } = await searchTmdb(query.trim(), 1)); }
    catch { throw new ActionError("Couldn’t search TMDB. Please retry."); }
    const marks = await libraryMarks(results.map(r => r.tmdbId));
    return results.map(r => ({ ...r, inLibrary: marks.has(r.tmdbId) }));
  });
}

/** A Backfill candidate with its active library record, if you already track it. */
export type BackfillCandidate = DramaSuggestion & { library: { id: string; status: WatchStatus } | null };

/** One query's candidates, or `null` when TMDB couldn't be searched for it. */
export type BackfillSearch = BackfillCandidate[] | null;

const MAX_BACKFILL_QUERIES = 8;

/**
 * Backfill's search (Phase 6.3; it replaces /api/tmdb/search). Takes several
 * queries at once, because a page runs its server actions one at a time and
 * a pasted list searches four titles in parallel. Each query fails on its own.
 */
export async function searchBackfillCandidates(queries: string[]): Promise<ActionResult<BackfillSearch[]>> {
  return runAction("searchBackfillCandidates", async () => {
    if (!Array.isArray(queries) || queries.length > MAX_BACKFILL_QUERIES || queries.some(q => typeof q !== "string" || q.length > 200)) {
      throw new ActionError("Invalid search.");
    }
    const found = await Promise.all(queries.map(q => searchTvShows(q).catch(() => null)));
    let marks = new Map<number, { id: string; status: WatchStatus }>();
    try { marks = await libraryMarks(found.flatMap(results => results?.map(r => r.tmdbId) ?? [])); }
    // Still useful without the badges: adding re-checks the library on the server.
    catch (error) { console.error("Backfill library lookup failed:", error); }
    return found.map(results => results?.map(r => {
      const mark = marks.get(r.tmdbId);
      return { ...r, library: mark ? { id: mark.id, status: mark.status } : null };
    }) ?? null);
  });
}
