import { Suspense } from "react"
import type { Metadata } from "next"
import { after } from "next/server"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { watchProvidersRegion, parseWatchProviders } from "@/lib/watch-providers"
import { startBackgroundRefresh } from "@/lib/background-refresh"
import { groupStreamingProviders, subscriptionProviderIds } from "@/lib/services"
import { prisma } from "@/lib/prisma"
import { watchingProgress } from "@/lib/progress"
import type { LibraryDrama } from "@/lib/library-drama"
import type { ProviderToggle } from "@/components/media/provider-bar"
import { LibraryBoard } from "@/components/library/library-board"
import { PosterCardSkeleton } from "@/components/media/poster-card"

export const metadata: Metadata = { title: "Library · My Dramas" }

export default async function LibraryPage({ searchParams }: PageProps<"/library">) {
  const personParam = (await searchParams).person
  const personId = typeof personParam === "string" && /^\d+$/.test(personParam) ? Number(personParam) : null
  const { region, providerIds } = await getStreamingPreferences()
  const selected = new Set(subscriptionProviderIds(providerIds))
  // Viewings without episodes, plus an episode count for each (Phase 3), and cast IDs (Phase 4.8).
  const rows = await prisma.drama.findMany({
    where: { removedAt: null },
    orderBy: { title: "asc" },
    include: {
      viewings: { select: { id: true, seasonNumber: true, status: true, createdAt: true, finishedAt: true, episodeCount: true, _count: { select: { episodes: true } } } },
      credits: { select: { personId: true } },
    },
  })

  const toggles = new Map<string, ProviderToggle & { yours: boolean }>()
  const dramas: LibraryDrama[] = rows.map(({ viewings, credits, ...drama }) => {
    // Availability stored for another region is hidden until the title is refreshed.
    const current = watchProvidersRegion(drama.watchProviders) === region
    const providers = current ? groupStreamingProviders(parseWatchProviders(drama.watchProviders)) : []
    for (const p of providers) {
      const key = String(p.id)
      const toggle = toggles.get(key) ?? { key, id: p.id, name: p.name, logoPath: p.logoPath, ...(p.region && { region: p.region }), count: 0, yours: p.providerIds.some(id => selected.has(id)) }
      toggle.count = (toggle.count ?? 0) + 1
      toggles.set(key, toggle)
    }
    return {
      ...drama,
      watchProviders: current ? drama.watchProviders : null,
      watchProvidersSyncedAt: current ? drama.watchProvidersSyncedAt : null,
      viewings: viewings.map(({ _count: _episodes, ...viewing }) => { void _episodes; return viewing }),
      progress: drama.status === "WATCHING" ? watchingProgress(viewings) : null,
      serviceKeys: providers.map(p => String(p.id)),
      services: providers.filter(p => p.providerIds.some(id => selected.has(id))).map(p => ({ id: p.id, name: p.name, logoPath: p.logoPath, ...(p.region && { region: p.region }) })),
      personIds: credits.map(c => c.personId),
    }
  })
  // Your services first, then the rest; each by how many of your titles it carries.
  const serviceToggles = [...toggles.values()]
    .sort((a, b) => Number(b.yours) - Number(a.yours) || (b.count ?? 0) - (a.count ?? 0) || a.name.localeCompare(b.name))
    .map(({ yours: _yours, ...toggle }) => { void _yours; return toggle })

  // "Shows with [actor]" (Phase 4.8) names the actor in its filter chip.
  const personName = personId ? (await prisma.person.findUnique({ where: { id: personId }, select: { name: true } }))?.name ?? null : null

  // After the response: refresh stale Watching titles and catch up availability and cast.
  after(() => startBackgroundRefresh(region))
  return (
    <Suspense fallback={<div className="mx-auto grid w-full max-w-7xl grid-cols-2 gap-3 px-(--gutter) pt-6 sm:grid-cols-4 lg:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <PosterCardSkeleton key={i} />)}</div>}>
      <LibraryBoard dramas={dramas} services={serviceToggles} personName={personName} />
    </Suspense>
  )
}
