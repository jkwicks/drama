import { Suspense } from "react";
import { after } from "next/server";
import { LoadingGrid } from "@/components/loading-grid";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { watchProvidersRegion } from "@/lib/watch-providers";
import { startBackgroundRefresh } from "@/lib/background-refresh";
import { prisma } from "@/lib/prisma";
import { DramaBoard } from "@/components/drama-board";
import { watchingProgress } from "@/lib/progress";
import type { LibraryDrama } from "@/lib/library-drama";

export default async function Home() {
  // Viewings without episodes, plus an episode count for each (Phase 3):
  // season badges and filters read the viewings, Watching cards the progress.
  const rows = await prisma.drama.findMany({ where: { removedAt: null },
    orderBy: { title: "asc" },
    include: { viewings: { select: {
      id: true, seasonNumber: true, status: true, createdAt: true, finishedAt: true, episodeCount: true,
      _count: { select: { episodes: true } },
    } } },
  });
  const dramas: LibraryDrama[] = rows.map(({ viewings, ...drama }) => ({
    ...drama,
    viewings: viewings.map(({ _count: _episodes, ...viewing }) => { void _episodes; return viewing; }),
    progress: drama.status === "WATCHING" ? watchingProgress(viewings) : null,
  }));

  const { region } = await getStreamingPreferences();
  // After the response is sent: refresh stale Watching titles and catch up
  // availability and cast (see background-refresh.ts). Request data can't be
  // read inside after(), so the region is passed in.
  after(() => startBackgroundRefresh(region));
  return <Suspense fallback={<LoadingGrid />}><DramaBoard dramas={dramas.map(drama => watchProvidersRegion(drama.watchProviders) === region
    ? drama : { ...drama, watchProviders: null, watchProvidersSyncedAt: null })} /></Suspense>;
}
