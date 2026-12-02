import { NextRequest, NextResponse } from "next/server";
import { searchTvShows, type DramaSuggestion } from "@/lib/tmdb";
import { prisma } from "@/lib/prisma";
import type { WatchStatus } from "@/generated/prisma/enums";

/** A search result with its active library record, if you already track it. */
export type SearchResult = DramaSuggestion & { library: { id: string; status: WatchStatus } | null };

export async function GET(request: NextRequest) {
  let results: DramaSuggestion[];
  try {
    const query = request.nextUrl.searchParams.get("q") ?? "";
    results = await searchTvShows(query);
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
  const library = new Map<number, { id: string; status: WatchStatus }>();
  try {
    const tracked = await prisma.drama.findMany({
      where: { tmdbId: { in: results.map(result => result.tmdbId) }, removedAt: null },
      select: { id: true, tmdbId: true, status: true },
    });
    for (const drama of tracked) if (drama.tmdbId !== null) library.set(drama.tmdbId, { id: drama.id, status: drama.status });
  } catch (error) {
    // Still useful without the badges: adding re-checks the library on the server.
    console.error("Search library lookup failed:", error);
  }
  return NextResponse.json({ results: results.map((result): SearchResult => ({ ...result, library: library.get(result.tmdbId) ?? null })) });
}
