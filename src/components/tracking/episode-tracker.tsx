"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { CheckIcon, PlusIcon } from "lucide-react"
import { completeViewing, markEpisode, startViewing, unmarkLatestEpisode } from "@/app/actions/progress"
import { errorMessage, unwrap } from "@/lib/action-result"
import type { ViewingProgress } from "@/lib/progress"
import { trackerLabel, type EpisodeTracker as Tracker, type ViewingStatus } from "@/lib/progress-rules"
import { cn } from "@/lib/utils"
import { showToast, type ToastAction } from "@/components/toast"

interface Shown {
  viewingId: string | null
  seasonNumber: number
  lastEpisode: number
  episodeCount: number | null
  status: ViewingStatus | null
}

const fromTracker = (t: Tracker): Shown => ({ viewingId: t.viewingId, seasonNumber: t.seasonNumber, lastEpisode: t.lastEpisode, episodeCount: t.episodeCount, status: null })
const fromViewing = (v: ViewingProgress): Shown => ({ viewingId: v.viewingId, seasonNumber: v.seasonNumber, lastEpisode: v.lastEpisode, episodeCount: v.episodeCount, status: v.status })

/**
 * Progress ("S2 · E7 / 16", with a bar) and a one-tap "+1 Ep" button
 * (Phase 5.1). The card updates at once; taps are sent one at a time in
 * order, each naming the episode it expects to mark, so five quick taps
 * record exactly five episodes. A failure cancels the taps still queued and
 * the card goes back to what the server has. Each mark shows a toast with
 * Undo, which removes only that episode.
 *
 * `layout="row"` puts the button beside the progress (backdrop cards, the
 * title page); `"stack"` puts it underneath (poster cards).
 */
export function EpisodeTracker({ tracker, title, layout = "row", className }: {
  tracker: Tracker
  title: string
  layout?: "row" | "stack"
  className?: string
}) {
  const router = useRouter()
  const [shown, setShown] = React.useState<Shown>(() => fromTracker(tracker))
  /** Jobs in flight (marks, Undo, Complete), and how many of them are +1 taps shown ahead of the server. */
  const [queued, setQueued] = React.useState(0)
  const [marks, setMarks] = React.useState(0)
  const [previous, setPrevious] = React.useState(tracker)
  // Server data replaces the local state only when nothing is in flight.
  if (tracker !== previous && queued === 0) { setPrevious(tracker); setShown(fromTracker(tracker)) }

  const chain = React.useRef<Promise<unknown>>(Promise.resolve())
  const inFlight = React.useRef(0)
  const generation = React.useRef(0)
  // Taps can arrive faster than React renders, so the episode each tap sends
  // is counted in refs: the server's last episode, plus the marks queued.
  const confirmedLast = React.useRef(tracker.lastEpisode)
  const queuedMarks = React.useRef(0)
  const requested = React.useRef(tracker.lastEpisode)
  React.useEffect(() => { if (inFlight.current === 0) confirmedLast.current = tracker.lastEpisode }, [tracker])
  const { dramaId, nextAiredSeason } = tracker

  function confirm(next: Shown) {
    confirmedLast.current = next.lastEpisode
    setShown(next)
  }

  /** Runs `job` after every earlier one. The returned promise settles with the job; the queue carries on either way. */
  function enqueue<T>(job: () => Promise<T>, mark = false): Promise<T> {
    inFlight.current++
    setQueued(q => q + 1)
    if (mark) { queuedMarks.current++; setMarks(m => m + 1) }
    const run = chain.current.then(job).finally(() => {
      inFlight.current--
      setQueued(q => q - 1)
      if (mark) { queuedMarks.current--; setMarks(m => m - 1) }
      // Once the queue is empty, fetch fresh server data for the rest of the page.
      if (inFlight.current === 0) router.refresh()
    })
    chain.current = run.catch(() => {})
    return run
  }

  const count = shown.episodeCount
  const last = shown.lastEpisode + marks
  const finished = shown.status === "COMPLETED"
  const atEnd = count !== null && last >= count

  function plusOne() {
    if (finished) return
    if (queuedMarks.current === 0) requested.current = confirmedLast.current
    const episode = requested.current + 1
    if (count !== null && episode > count) return
    requested.current = episode
    const season = shown.seasonNumber
    const ticket = generation.current
    void enqueue(async () => {
      if (ticket !== generation.current) return // cancelled by an earlier failure
      try {
        const result = unwrap(await markEpisode(dramaId, season, episode))
        confirm(fromViewing(result.viewing))
        announce(result.viewing, episode)
      } catch (error) {
        // Cancel the taps queued behind this one; new taps start from the server's state.
        generation.current++
        requested.current = confirmedLast.current
        showToast({ message: `Couldn’t mark S${season} E${episode}: ${errorMessage(error)}` })
      }
    }, true).catch(() => {})
  }

  function announce(viewing: ViewingProgress, episode: number) {
    const undo: ToastAction = {
      label: "Undo",
      run: () => enqueue(async () => { confirm(fromViewing(unwrap(await unmarkLatestEpisode(viewing.viewingId, episode)).viewing)) }),
    }
    if (viewing.status !== "COMPLETED") {
      showToast({ message: `Marked S${viewing.seasonNumber} E${episode} · ${title}`, action: undo })
      return
    }
    const start: ToastAction[] = nextAiredSeason ? [{
      label: `Start Season ${nextAiredSeason}`,
      run: async () => { unwrap(await startViewing(dramaId, nextAiredSeason)); router.refresh() },
    }] : []
    showToast({ message: `Season ${viewing.seasonNumber} complete · ${title}`, actions: [undo, ...start], duration: 8000 })
  }

  function complete() {
    const viewingId = shown.viewingId
    if (!viewingId) return
    void enqueue(async () => {
      try { unwrap(await completeViewing(viewingId)); setShown(s => ({ ...s, status: "COMPLETED" })) }
      catch (error) { showToast({ message: `Couldn’t complete the season: ${errorMessage(error)}` }) }
    })
  }

  const label = finished ? `S${shown.seasonNumber} · complete` : trackerLabel({ ...shown, lastEpisode: last })
  const percent = count ? Math.min(100, Math.round((Math.min(last, count) / count) * 100)) : null
  const button = finished ? null : atEnd && shown.viewingId ? (
    <button type="button" onClick={complete} disabled={queued > 0}
      className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold ring-1 ring-white/15 hover:bg-muted disabled:opacity-60">
      <CheckIcon className="size-4" aria-hidden="true" />Complete
    </button>
  ) : (
    <button type="button" onClick={plusOne} disabled={atEnd}
      aria-label={`Mark ${title} season ${shown.seasonNumber} episode ${last + 1} watched`}
      className="flex min-h-11 shrink-0 touch-manipulation items-center justify-center gap-1 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-colors duration-(--dur-fast) select-none hover:bg-primary/85 active:bg-primary/70 disabled:opacity-60">
      <PlusIcon className="size-4" aria-hidden="true" strokeWidth={2.5} />1 Ep
    </button>
  )

  return (
    <div className={cn(layout === "row" ? "flex items-center gap-3" : "flex flex-col gap-2", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-xs font-medium text-foreground/85 tabular-nums">{label}</span>
        {percent !== null && (
          <div role="progressbar" aria-label={`${title}: season ${shown.seasonNumber} progress`} aria-valuemin={0} aria-valuemax={count!} aria-valuenow={Math.min(last, count!)}
            className="h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-primary transition-[width] duration-(--dur-fast)" style={{ width: `${finished ? 100 : percent}%` }} />
          </div>
        )}
      </div>
      {button}
    </div>
  )
}
