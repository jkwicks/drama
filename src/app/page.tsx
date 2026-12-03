import { Suspense } from "react"
import { after } from "next/server"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { startBackgroundRefresh } from "@/lib/background-refresh"
import { getMyServices, yourServicesFor, type MyService } from "@/lib/my-services"
import { getHomeLibrary, lastActivity, dueForRewatch, recentOnServicesParams, popularOnServiceParams, upcomingPremieres, type HomeDrama } from "@/lib/home"
import { episodeTrackers } from "@/lib/progress"
import type { EpisodeTracker } from "@/lib/progress-rules"
import { formatAirDay, formatEstimatedDate, todayDateOnly } from "@/lib/date"
import { BackdropCard } from "@/components/media/backdrop-card"
import { PosterCard } from "@/components/media/poster-card"
import { Rail, RailSkeleton } from "@/components/media/rail"
import { HomeHero, type HomeHeroData } from "@/components/home/home-hero"
import { DiscoverRail, PremieringSoonRail, BecauseYouLikedRail } from "@/components/home/tmdb-rails"
import { WatchAgainButton } from "@/components/home/watch-again-button"
import { EpisodeTracker as EpisodeTrackerControl } from "@/components/tracking/episode-tracker"

const DAY = 24 * 60 * 60 * 1000

function progressLabel(tracker: EpisodeTracker | undefined): string {
  if (!tracker) return "Watching"
  if (!tracker.lastEpisode) return `Season ${tracker.seasonNumber}: not started`
  return tracker.episodeCount
    ? `Season ${tracker.seasonNumber}: ${tracker.lastEpisode} of ${tracker.episodeCount} episodes`
    : `Season ${tracker.seasonNumber}: ${tracker.lastEpisode} episode${tracker.lastEpisode === 1 ? "" : "s"} watched`
}

function nextEpisodeLabel(drama: HomeDrama): string | null {
  if (!drama.nextEpisodeAirDate) return null
  return `${drama.nextEpisodeNumber ? `Episode ${drama.nextEpisodeNumber}` : "Next episode"} on ${formatAirDay(drama.nextEpisodeAirDate)}`
}

/** Your most recent in-progress show; else a planned show premiering soon; else the top of your queue. */
async function HeroSlot({ watching, queue, trackers }: { watching: HomeDrama[]; queue: HomeDrama[]; trackers: Map<string, EpisodeTracker> }) {
  let hero: HomeHeroData | null = null
  const current = watching[0]
  if (current) {
    hero = { tmdbId: current.tmdbId, title: current.title, backdropPath: current.backdropPath, posterPath: current.posterPath,
      reason: `Continue watching. ${progressLabel(trackers.get(current.id))}`, overview: current.overview, action: "Open" }
  } else if (queue.length) {
    const queued = new Map(queue.filter(d => d.tmdbId).map(d => [d.tmdbId as number, d]))
    const premiere = await upcomingPremieres().then(items => items.find(i => queued.has(i.tmdbId)), () => undefined)
    const drama = premiere ? queued.get(premiere.tmdbId)! : queue[0]
    hero = { tmdbId: drama.tmdbId, title: drama.title, backdropPath: drama.backdropPath, posterPath: drama.posterPath,
      reason: premiere ? `On your watchlist. Premieres ${formatEstimatedDate(premiere.estimatedFirstAirDate)}` : "Next in your queue",
      overview: drama.overview, action: "Open" }
  }
  return hero ? <HomeHero hero={hero} /> : null
}

/** Your top two services: the ones carrying the most of your library. */
async function topServices(services: MyService[], region: string, providerIds: number[]): Promise<MyService[]> {
  const rows = await prisma.drama.findMany({ where: { removedAt: null }, select: { watchProviders: true } })
  const counts = new Map<number, number>()
  for (const row of rows) for (const s of yourServicesFor(row.watchProviders, region, providerIds)) counts.set(s.id, (counts.get(s.id) ?? 0) + 1)
  return [...services].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)).slice(0, 2)
}

/**
 * Home (Phase 4.4): a hero, then rails in this order, each hidden when empty:
 * Continue watching, New episodes this week, Up next in your queue, Recent on
 * your services, Popular on your top two services, Premiering soon, Because
 * you liked, Due for a rewatch. TMDB rails stream in behind their own
 * Suspense boundaries; the library rails come from the database.
 */
export default async function Home() {
  const preferences = await getStreamingPreferences()
  const [library, services] = await Promise.all([getHomeLibrary(), getMyServices(preferences)])
  // After the response: refresh stale Watching titles and catch up availability and cast.
  after(() => startBackgroundRefresh(preferences.region))

  const { region, providerIds } = preferences
  const watchingTitles = library.filter(d => d.status === "WATCHING")
  const trackers = await episodeTrackers(prisma, watchingTitles.map(d => d.id))
  // Most recently watched first (Phase 5.1).
  const watching = watchingTitles.sort((a, b) => lastActivity(b, trackers.get(b.id)) - lastActivity(a, trackers.get(a.id)))
  const queue = library.filter(d => d.status === "PLAN_TO_WATCH").sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
  const today = todayDateOnly().getTime()
  const newEpisodes = watching
    .filter(d => d.nextEpisodeAirDate && d.nextEpisodeAirDate.getTime() >= today && d.nextEpisodeAirDate.getTime() <= today + 7 * DAY)
    .sort((a, b) => a.nextEpisodeAirDate!.getTime() - b.nextEpisodeAirDate!.getTime())
  const rewatch = library.filter(d => dueForRewatch(d)).sort((a, b) => a.lastWatched!.getTime() - b.lastWatched!.getTime()).slice(0, 20)
  const top = await topServices(services, region, providerIds)
  const servicesFor = (d: HomeDrama) => yourServicesFor(d.watchProviders, region, providerIds)
  const allIds = services.flatMap(s => s.providerIds)

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-(--gutter) pt-0 pb-10 md:pt-6">
      <Suspense fallback={<div className="skeleton -mx-(--gutter) aspect-[4/5] max-h-[34rem] sm:aspect-[16/9] md:mx-0 md:aspect-[21/9] md:rounded-2xl" />}>
        <HeroSlot watching={watching} queue={queue} trackers={trackers} />
      </Suspense>

      {watching.length > 0 && (
        <Rail title="Continue watching" kind="backdrop" seeAllHref="/library?status=WATCHING">
          {watching.map(d => {
            const tracker = trackers.get(d.id)
            return (
              <BackdropCard key={d.id} href={d.tmdbId ? `/title/${d.tmdbId}` : "/library?status=WATCHING"} title={d.title}
                backdropPath={d.backdropPath} posterPath={d.posterPath} country={d.country}
                meta={tracker ? nextEpisodeLabel(d) : <>{progressLabel(tracker)}{nextEpisodeLabel(d) && <><br />{nextEpisodeLabel(d)}</>}</>}>
                {tracker && <EpisodeTrackerControl tracker={tracker} title={d.title} />}
              </BackdropCard>
            )
          })}
        </Rail>
      )}

      {newEpisodes.length > 0 && (
        <Rail title="New episodes this week" seeAllHref="/library?status=WATCHING">
          {newEpisodes.map(d => (
            <PosterCard key={d.id} href={d.tmdbId ? `/title/${d.tmdbId}` : "/library"} title={d.title} year={d.releaseYear}
              posterPath={d.posterPath} country={d.country} services={servicesFor(d)} meta={nextEpisodeLabel(d)} />
          ))}
        </Rail>
      )}

      {queue.length > 0 && (
        <Rail title="Up next in your queue" seeAllHref="/library?status=PLAN_TO_WATCH">
          {queue.slice(0, 20).map(d => (
            <PosterCard key={d.id} href={d.tmdbId ? `/title/${d.tmdbId}` : "/library"} title={d.title} year={d.releaseYear}
              posterPath={d.posterPath} country={d.country} services={servicesFor(d)} liked={d.liked} />
          ))}
        </Rail>
      )}

      {allIds.length > 0 && (
        <Suspense fallback={<RailSkeleton title="Recent on your services" />}>
          <DiscoverRail title="Recent on your services" params={recentOnServicesParams(allIds, region)}
            seeAllHref={`/browse?services=${services.map(s => s.key).join(",")}&sort=newest`} />
        </Suspense>
      )}

      {top.map(service => (
        <Suspense key={service.key} fallback={<RailSkeleton title={`Popular on ${service.name}`} />}>
          <DiscoverRail title={`Popular dramas on ${service.name}`} params={popularOnServiceParams(service.providerIds, region)}
            seeAllHref={`/browse?services=${service.key}`} services={[service]} />
        </Suspense>
      ))}

      <Suspense fallback={<RailSkeleton title="Premiering soon" />}><PremieringSoonRail /></Suspense>
      <Suspense fallback={<RailSkeleton title="Picked for you" />}><BecauseYouLikedRail /></Suspense>

      {rewatch.length > 0 && (
        <Rail title="Due for a rewatch">
          {rewatch.map(d => (
            <PosterCard key={d.id} href={d.tmdbId ? `/title/${d.tmdbId}` : "/library"} title={d.title} year={d.releaseYear}
              posterPath={d.posterPath} country={d.country} services={servicesFor(d)} liked
              meta={d.lastWatched ? `Finished ${d.lastWatched.getUTCFullYear()}` : undefined}>
              <WatchAgainButton dramaId={d.id} title={d.title} />
            </PosterCard>
          ))}
        </Rail>
      )}

      {library.length === 0 && (
        <div className="flex flex-col items-start gap-3 py-10">
          <h1 className="font-display text-display font-bold">Start your library</h1>
          <p className="max-w-prose text-sm text-muted-foreground">Search for a drama you&rsquo;re watching or want to watch, then add it from its page.</p>
          <Link href="/search" className="flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">Search titles</Link>
        </div>
      )}
    </div>
  )
}
