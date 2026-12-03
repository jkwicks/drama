import Link from "next/link"
import { ChevronDownIcon } from "lucide-react"
import { byNewest, isOpenStatus, type ViewingStatus } from "@/lib/progress-rules"
import { formatViewingDates } from "@/lib/date"
import { STATUS_LABELS } from "@/lib/labels"
import { cn } from "@/lib/utils"
import { ViewingActions } from "@/components/title/viewing-actions"

export interface HistoryViewing {
  id: string
  seasonNumber: number
  status: ViewingStatus
  createdAt: Date
  isRewatch: boolean
  episodeCount: number | null
  startedAt: Date | null
  finishedAt: Date | null
  datesApproximate: boolean
  episodes: { episodeNumber: number; watchedAt: Date | null }[]
}

const TONE: Record<ViewingStatus, string> = {
  WATCHING: "bg-primary", PLAN_TO_WATCH: "bg-slate-400", COMPLETED: "bg-emerald-500", DROPPED: "bg-slate-600",
}

/** When an episode was watched, in the Mac's time zone (where this renders). */
function watchedLabel(watchedAt: Date | null): string {
  return watchedAt
    ? watchedAt.toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "date unknown"
}

/**
 * The title page's History section (Phase 5.4): every viewing, newest first,
 * e.g. "Season 1 · Rewatch · 3 Jan – 2 Feb 2026 · 16 / 16 eps". Expanding one
 * lists its episodes with their dates. Each has Edit dates, Delete
 * (confirmed) and, for a finished season, Rewatch.
 */
export function History({ dramaId, title, viewings }: { dramaId: string; title: string; viewings: HistoryViewing[] }) {
  if (!viewings.length) {
    return <p className="text-sm text-muted-foreground">Nothing recorded yet. Start a season or mark an episode, and it appears here.</p>
  }
  const sorted = [...viewings].sort(byNewest)
  const openSeasons = new Set(viewings.filter(v => isOpenStatus(v.status)).map(v => v.seasonNumber))
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex max-w-3xl flex-col gap-2">
        {sorted.map(viewing => {
          const watched = viewing.episodes.length
          const dates = formatViewingDates(viewing.startedAt, viewing.finishedAt, viewing.datesApproximate)
          const episodes = watched || isOpenStatus(viewing.status)
            ? `${watched}${viewing.episodeCount ? ` / ${viewing.episodeCount}` : ""} ep${watched === 1 && !viewing.episodeCount ? "" : "s"}`
            : null
          const facts = [viewing.isRewatch ? "Rewatch" : null, dates ?? "Dates unknown", episodes].filter(Boolean)
          return (
            <li key={viewing.id} className="flex items-start gap-2 rounded-xl bg-surface-1 ring-1 ring-white/8">
              <details className="group min-w-0 flex-1">
                <summary className={cn("flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-xl px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden", !watched && "cursor-default")}>
                  <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", TONE[viewing.status])} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-semibold">Season {viewing.seasonNumber} <span className="font-normal text-muted-foreground">· {STATUS_LABELS[viewing.status]}</span></span>
                    <span className="text-xs text-muted-foreground tabular-nums">{facts.join(" · ")}</span>
                  </span>
                  {watched > 0 && <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />}
                </summary>
                {watched > 0 && (
                  <ol aria-label={`Season ${viewing.seasonNumber} episodes`} className="flex flex-col gap-1 px-3 pt-1 pb-3 pl-8 text-xs">
                    {[...viewing.episodes].sort((a, b) => b.episodeNumber - a.episodeNumber).map(e => (
                      <li key={e.episodeNumber} className="flex gap-3 tabular-nums">
                        <span className="w-10 shrink-0 font-medium">E{e.episodeNumber}</span>
                        <span className={e.watchedAt ? "text-foreground/85" : "text-muted-foreground italic"}>{watchedLabel(e.watchedAt)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </details>
              <ViewingActions dramaId={dramaId} title={title} canRewatch={viewing.status === "COMPLETED" && !openSeasons.has(viewing.seasonNumber)}
                viewing={{
                  id: viewing.id, seasonNumber: viewing.seasonNumber, status: viewing.status, episodes: watched,
                  startedAt: viewing.startedAt?.toISOString().slice(0, 10) ?? null,
                  finishedAt: viewing.finishedAt?.toISOString().slice(0, 10) ?? null,
                  approximate: viewing.datesApproximate,
                }} />
            </li>
          )
        })}
      </ol>
      <Link href="/activity" className="flex min-h-11 items-center self-start text-sm font-medium text-primary">Your watching activity</Link>
    </div>
  )
}
