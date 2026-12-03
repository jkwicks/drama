import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { activityDays, episodeRanges, streakDays, type ActivityEpisode } from "@/lib/activity"
import { formatDateOnly, localDateString } from "@/lib/date"
import { PosterArt, COUNTRY_EDGE } from "@/components/media/poster-card"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Activity · My Dramas" }

const WINDOW_DAYS = 90

function dayLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today"
  if (day === yesterday) return "Yesterday"
  const date = new Date(`${day}T00:00:00.000Z`)
  const sameYear = day.slice(0, 4) === today.slice(0, 4)
  return formatDateOnly(date, { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })
}

function Stat({ label, value, unit, note, className }: { label: string; value: number; unit: string; note?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-0.5 rounded-xl bg-surface-1 p-3 ring-1 ring-white/8", className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-display text-display-sm font-semibold tabular-nums">{value} <span className="text-sm font-normal text-muted-foreground">{unit}</span></span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  )
}

/**
 * Activity (Phase 5.7): episodes you've watched, by day, newest first, with
 * this month's totals and your streak. Built from EpisodeWatch rows that
 * have a `watchedAt`; episodes filled in without a date aren't counted.
 */
export default async function ActivityPage() {
  const now = new Date()
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - WINDOW_DAYS)
  const rows = await prisma.episodeWatch.findMany({
    where: { watchedAt: { gte: since }, viewing: { drama: { removedAt: null } } },
    orderBy: { watchedAt: "desc" },
    select: {
      episodeNumber: true, watchedAt: true,
      viewing: { select: { seasonNumber: true, drama: { select: { id: true, title: true, tmdbId: true, posterPath: true, country: true } } } },
    },
  })
  const episodes: ActivityEpisode[] = rows.map(r => ({
    watchedAt: r.watchedAt!, episodeNumber: r.episodeNumber, seasonNumber: r.viewing.seasonNumber,
    dramaId: r.viewing.drama.id, title: r.viewing.drama.title, tmdbId: r.viewing.drama.tmdbId,
    posterPath: r.viewing.drama.posterPath, country: r.viewing.drama.country,
  }))
  const days = activityDays(episodes)
  const today = localDateString(now)
  const yesterday = localDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const month = today.slice(0, 7)
  const thisMonth = days.filter(d => d.day.startsWith(month))
  const monthEpisodes = thisMonth.reduce((sum, d) => sum + d.total, 0)
  const monthTitles = new Set(thisMonth.flatMap(d => d.groups.map(g => g.dramaId))).size
  const streak = streakDays(new Set(days.map(d => d.day)), today)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-(--gutter) pt-6 pb-10">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-display-lg font-bold">Activity</h1>
        <p className="text-sm text-muted-foreground">Episodes you&rsquo;ve marked, by day.</p>
      </header>

      <div className="grid grid-cols-3 gap-2">
        <Stat label="This month" value={monthEpisodes} unit={monthEpisodes === 1 ? "episode" : "episodes"} className="col-span-2"
          note={monthTitles ? `across ${monthTitles} ${monthTitles === 1 ? "title" : "titles"}` : undefined} />
        <Stat label="Streak" value={streak} unit={streak === 1 ? "day" : "days"} />
      </div>

      {days.length ? (
        <ol className="flex flex-col gap-6">
          {days.map(day => (
            <li key={day.day} className="flex flex-col gap-2">
              <h2 className="flex items-baseline justify-between gap-3 text-sm font-semibold">
                {dayLabel(day.day, today, yesterday)}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{day.total} {day.total === 1 ? "episode" : "episodes"}</span>
              </h2>
              <ul className="flex flex-col gap-1">
                {day.groups.map(group => (
                  <li key={group.key}>
                    <Link href={group.tmdbId ? `/title/${group.tmdbId}#history` : "/library"}
                      className="flex min-h-14 items-center gap-3 rounded-xl p-2 ring-1 ring-transparent hover:bg-surface-1 hover:ring-white/8">
                      <span className={cn("relative aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-md bg-surface-1 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-[2px]", COUNTRY_EDGE[group.country] ?? COUNTRY_EDGE.OTHER)}>
                        <PosterArt posterPath={group.posterPath} title={group.title} sizes="40px" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">{group.title}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">S{group.seasonNumber} · {episodeRanges(group.episodes)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No episodes in the last {WINDOW_DAYS} days. Tap <strong>+1 Ep</strong> on a show you&rsquo;re watching and it appears here.</p>
      )}
      <p className="text-xs text-muted-foreground">Shows the last {WINDOW_DAYS} days. Episodes filled in with &ldquo;Set episode&rdquo; have no date, so they aren&rsquo;t counted.</p>
    </div>
  )
}
