"use server";

/**
 * Candidates for "Replace match" (Phase 5.6): the same TMDB search and rows
 * as the Search page, with a flag for titles already in your library (a
 * title can only be in the library once).
 */
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import { searchTmdb, type SearchResultRow } from "@/lib/search";
import { libraryMarks } from "@/lib/library-lookup";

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
