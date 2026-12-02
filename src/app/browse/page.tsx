import { Suspense } from "react"
import type { Metadata } from "next"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { getMyServices } from "@/lib/my-services"
import { getTvGenres } from "@/lib/catalog"
import { browseQuery, parseBrowseParams } from "@/lib/browse-filters"
import { BrowseShell } from "@/components/browse/browse-shell"
import { BrowseControls } from "@/components/browse/browse-controls"
import { BrowseResults, BrowseResultsSkeleton } from "@/components/browse/browse-results"

export const metadata: Metadata = { title: "Browse · My Dramas" }

/** Browse (Phase 4.5): rendered on the server from the URL, so every view can be bookmarked, reloaded and returned to. */
export default async function BrowsePage({ searchParams }: PageProps<"/browse">) {
  const { page, ...filters } = parseBrowseParams(await searchParams)
  const preferences = await getStreamingPreferences()
  const [services, genres] = await Promise.all([
    getMyServices(preferences),
    getTvGenres().catch(error => { console.warn("TMDB genre list failed:", error instanceof Error ? error.message : error); return [] }),
  ])
  return (
    <BrowseShell filters={filters} page={page}>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-(--gutter) pt-6 pb-10">
        <h1 className="font-display text-display-lg font-bold">Browse</h1>
        <BrowseControls services={services.map(s => ({ ...s, key: s.key }))} genres={genres} />
        {/* A new key per filter set shows the skeleton; Load more keeps the list in place. */}
        <Suspense key={browseQuery(filters)} fallback={<BrowseResultsSkeleton />}>
          <BrowseResults filters={filters} page={page} />
        </Suspense>
      </div>
    </BrowseShell>
  )
}
