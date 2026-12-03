import type { TitleSeason } from "@/lib/title-details"
import { byNewest, nextEpisodeNumber, type TrackedViewing } from "@/lib/progress-rules"
import { PosterArt } from "@/components/media/poster-card"
import { SeasonStatus, type SeasonProgress } from "@/components/title/season-status"

/** A season's latest viewing (rule 2), as the season card shows it. */
function progressOf(viewings: readonly (TrackedViewing & { isRewatch: boolean })[], seasonNumber: number, episodeCount: number | null): SeasonProgress {
  const latest = viewings.filter(v => v.seasonNumber === seasonNumber).sort(byNewest)[0]
  if (!latest) return { status: null, lastEpisode: 0, episodeCount, isRewatch: false }
  return {
    status: latest.status,
    lastEpisode: nextEpisodeNumber(latest.episodes.map(e => e.episodeNumber)) - 1,
    episodeCount: latest.episodeCount ?? episodeCount,
    isRewatch: latest.isRewatch,
  }
}

/**
 * Season cards: poster, episode count and air year (Phase 4.3). For library
 * titles each shows its status and progress, with season actions (Phase 5.3).
 */
export function SeasonCards({ seasons, fallbackPoster, title, library }: {
  seasons: TitleSeason[]
  fallbackPoster: string | null
  title: string
  library?: { dramaId: string; viewings: (TrackedViewing & { isRewatch: boolean })[] } | null
}) {
  if (!seasons.length) return <p className="text-sm text-muted-foreground">TMDB lists no seasons for this show yet.</p>
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-6">
      {seasons.map(season => (
        <li key={season.seasonNumber} className="flex flex-col gap-2">
          <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-surface-1 ring-1 ring-white/8">
            <PosterArt posterPath={season.posterPath ?? fallbackPoster} title={`${title}: ${season.name}`} sizes="(min-width: 1024px) 180px, 45vw" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold">{season.name}</span>
            <span className="text-xs text-muted-foreground">
              {season.episodeCount ? `${season.episodeCount} episodes` : "Episodes not announced"}{season.airYear ? `, ${season.airYear}` : ""}
            </span>
          </div>
          {library && <SeasonStatus dramaId={library.dramaId} seasonNumber={season.seasonNumber} name={season.name}
            progress={progressOf(library.viewings, season.seasonNumber, season.episodeCount)} />}
        </li>
      ))}
    </ul>
  )
}
