import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getShowDetails } from "@/lib/tmdb";
import { seasonStatesFromViewings, type SeasonState } from "@/lib/progress-rules";

export interface ShowDetailsResponse {
  details: NonNullable<Awaited<ReturnType<typeof getShowDetails>>>;
  library: {
    id: string;
    /** Each season's status and most recent viewing, from the watch history (Phase 3). */
    seasons: Record<number, SeasonState>;
  } | null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tmdbId: string }> },
) {
  try {
    const { tmdbId: tmdbIdParam } = await params;
    const tmdbId = Number(tmdbIdParam);
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      return NextResponse.json({ error: "Invalid show id" }, { status: 400 });
    }

    const [details, drama] = await Promise.all([
      getShowDetails(tmdbId),
      prisma.drama.findUnique({ where: { tmdbId }, include: { viewings: { select: { id: true, seasonNumber: true, status: true, createdAt: true } } } }),
    ]);

    if (!details) {
      return NextResponse.json({ error: "Show not found" }, { status: 404 });
    }

    const response: ShowDetailsResponse = {
      details,
      library: drama && !drama.removedAt
        ? { id: drama.id, seasons: seasonStatesFromViewings(drama.viewings) }
        : null,
    };

    return NextResponse.json(response);
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
}
