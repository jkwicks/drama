import { Suspense } from "react";
import { after } from "next/server";
import { LoadingGrid } from "@/components/loading-grid";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { watchProvidersRegion } from "@/lib/watch-providers";
import { startBackgroundRefresh } from "@/lib/background-refresh";
import { prisma } from "@/lib/prisma";
import { DramaBoard } from "@/components/drama-board";

export default async function Home() {
  const dramas = await prisma.drama.findMany({ where: { removedAt: null },
    orderBy: { title: "asc" },
  });

  const { region } = await getStreamingPreferences();
  // After the response is sent: refresh stale Watching titles and catch up
  // availability and cast (see background-refresh.ts). Request data can't be
  // read inside after(), so the region is passed in.
  after(() => startBackgroundRefresh(region));
  return <Suspense fallback={<LoadingGrid />}><DramaBoard dramas={dramas.map(drama => watchProvidersRegion(drama.watchProviders) === region
    ? drama : { ...drama, watchProviders: null, watchProvidersSyncedAt: null })} /></Suspense>;
}
