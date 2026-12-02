import { Suspense } from "react";
import { LoadingGrid } from "@/components/loading-grid";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { watchProvidersRegion } from "@/lib/watch-providers";
import { prisma } from "@/lib/prisma";
import { DramaBoard } from "@/components/drama-board";

export default async function Home() {
  const dramas = await prisma.drama.findMany({ where: { removedAt: null },
    orderBy: { title: "asc" },
  });

  const { region } = await getStreamingPreferences();
  return <Suspense fallback={<LoadingGrid />}><DramaBoard dramas={dramas.map(drama => watchProvidersRegion(drama.watchProviders) === region
    ? drama : { ...drama, watchProviders: null, watchProvidersSyncedAt: null })} /></Suspense>;
}
