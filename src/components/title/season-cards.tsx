import type { TitleSeason } from "@/lib/title-details"
import { PosterArt } from "@/components/media/poster-card"

/** Season cards: poster, episode count and air year (Phase 4.3). Phase 5 adds status and progress. */
export function SeasonCards({ seasons, fallbackPoster, title }: { seasons: TitleSeason[]; fallbackPoster: string | null; title: string }) {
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
        </li>
      ))}
    </ul>
  )
}
