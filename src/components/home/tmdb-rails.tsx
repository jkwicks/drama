import { discoverTitles, upcomingPremieres, cachedRecommendations } from "@/lib/home"
import { libraryMarks } from "@/lib/library-lookup"
import { formatEstimatedDate } from "@/lib/date"
import type { ServiceBadge } from "@/lib/my-services"
import { PosterCard } from "@/components/media/poster-card"
import { Rail, RailError } from "@/components/media/rail"

function warn(rail: string, error: unknown) {
  console.warn(`Home rail "${rail}" failed:`, error instanceof Error ? error.message : error)
}

/**
 * A rail of TMDB discover results (cached an hour). Hidden when empty; on
 * failure it says "Couldn't load this row" with Retry and the rest of the
 * page still renders.
 */
export async function DiscoverRail({ title, params, seeAllHref, services = [] }: {
  title: string
  params: Record<string, string | number>
  seeAllHref?: string
  /** Services every title in this rail is on, e.g. the rail's own service. */
  services?: ServiceBadge[]
}) {
  let titles
  try { titles = await discoverTitles(params) } catch (error) { warn(title, error); return <RailError title={title} /> }
  if (!titles.length) return null
  const marks = await libraryMarks(titles.map(t => t.tmdbId))
  return (
    <Rail title={title} seeAllHref={seeAllHref}>
      {titles.map(t => (
        <PosterCard key={t.tmdbId} href={`/title/${t.tmdbId}`} title={t.title} year={t.releaseYear} posterPath={t.posterPath}
          country={t.country} services={services} status={marks.get(t.tmdbId)?.status} liked={marks.get(t.tmdbId)?.liked} />
      ))}
    </Rail>
  )
}

/** "Premiering soon": the existing upcoming data (first page). */
export async function PremieringSoonRail() {
  let items
  try { items = await upcomingPremieres() } catch (error) { warn("Premiering soon", error); return <RailError title="Premiering soon" /> }
  if (!items.length) return null
  const marks = await libraryMarks(items.map(i => i.tmdbId))
  return (
    <Rail title="Premiering soon" seeAllHref="/upcoming">
      {items.map(item => (
        <PosterCard key={item.tmdbId} href={`/title/${item.tmdbId}`} title={item.title} year={item.releaseYear} posterPath={item.posterPath}
          country={item.country} status={marks.get(item.tmdbId)?.status} liked={marks.get(item.tmdbId)?.liked}
          meta={formatEstimatedDate(item.estimatedFirstAirDate) ?? undefined} />
      ))}
    </Rail>
  )
}

/**
 * "Because you liked [title]" from the existing recommender: the titles that
 * share the most common source title, or every pick under "Picked for you"
 * when no source title has at least three.
 */
export async function BecauseYouLikedRail() {
  let recommendations
  try { recommendations = await cachedRecommendations() } catch (error) { warn("Because you liked", error); return <RailError title="Picked for you" /> }
  if (!recommendations.length) return null
  const counts = new Map<string, number>()
  for (const r of recommendations) if (r.because) counts.set(r.because, (counts.get(r.because) ?? 0) + 1)
  const [source, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
  const picks = source && count >= 3 ? recommendations.filter(r => r.because === source) : recommendations
  const marks = await libraryMarks(picks.map(p => p.tmdbId))
  return (
    <Rail title={source && count >= 3 ? `Because you liked ${source}` : "Picked for you"}>
      {picks.map(p => (
        <PosterCard key={p.tmdbId} href={`/title/${p.tmdbId}`} title={p.title} year={p.releaseYear} posterPath={p.posterPath}
          country={p.country} status={marks.get(p.tmdbId)?.status} liked={marks.get(p.tmdbId)?.liked} />
      ))}
    </Rail>
  )
}
