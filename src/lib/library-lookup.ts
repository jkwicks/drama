import { prisma } from "@/lib/prisma";
import type { WatchStatus } from "@/generated/prisma/enums";

export interface LibraryMark { id: string; status: WatchStatus; liked: boolean }

/** Your active library records for these TMDB IDs, for status badges on TMDB results. */
export async function libraryMarks(tmdbIds: number[]): Promise<Map<number, LibraryMark>> {
  if (!tmdbIds.length) return new Map();
  const rows = await prisma.drama.findMany({
    where: { tmdbId: { in: [...new Set(tmdbIds)] }, removedAt: null },
    select: { id: true, tmdbId: true, status: true, liked: true },
  });
  return new Map(rows.map(row => [row.tmdbId as number, { id: row.id, status: row.status, liked: row.liked }]));
}
