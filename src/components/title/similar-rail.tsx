import { getSimilarTitles } from "@/lib/title-details"
import { libraryMarks } from "@/lib/library-lookup"
import { PosterCard } from "@/components/media/poster-card"
import { Rail, RailError } from "@/components/media/rail"

/** "Similar": TMDB recommendations, or similar titles, as a poster rail (Phase 4.3). */
export async function SimilarRail({ tmdbId }: { tmdbId: number }) {
  let titles
  try { titles = await getSimilarTitles(tmdbId) }
  catch (error) {
    console.warn(`TMDB recommendations failed for tv/${tmdbId}:`, error instanceof Error ? error.message : error)
    return <RailError title="Similar" />
  }
  if (!titles.length) return <p className="text-sm text-muted-foreground">TMDB has no similar titles for this show yet.</p>
  const marks = await libraryMarks(titles.map(t => t.tmdbId))
  return (
    <Rail title="Similar">
      {titles.map(title => (
        <PosterCard key={title.tmdbId} href={`/title/${title.tmdbId}`} title={title.title} year={title.releaseYear}
          posterPath={title.posterPath} country={title.country} status={marks.get(title.tmdbId)?.status} liked={marks.get(title.tmdbId)?.liked} />
      ))}
    </Rail>
  )
}
