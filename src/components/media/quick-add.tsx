"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookmarkIcon, CheckIcon, Loader2Icon, PlayIcon } from "lucide-react"
import { addDramaFromTmdb, type AddOptions } from "@/app/actions/library"
import { setShowStatus, startViewing } from "@/app/actions/progress"
import { getWatchingSeasons, type SeasonChoice } from "@/app/actions/seasons"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { STATUS_LABELS } from "@/lib/labels"
import type { DramaSuggestion } from "@/lib/tmdb"
import { cn } from "@/lib/utils"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { FinishedPicker, SeasonPicker } from "@/components/tracking/status-pickers"

type QuickStatus = typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.WATCHING | typeof WatchStatus.COMPLETED

const ACTIONS: { status: QuickStatus; label: string; short: string; icon: typeof BookmarkIcon }[] = [
  { status: WatchStatus.PLAN_TO_WATCH, label: "Add to watchlist", short: "Watchlist", icon: BookmarkIcon },
  { status: WatchStatus.WATCHING, label: "Watching", short: "Watching", icon: PlayIcon },
  { status: WatchStatus.COMPLETED, label: "Mark watched", short: "Watched", icon: CheckIcon },
]

/**
 * Quick Watchlist / Watching / Watched buttons for TMDB results (Search and
 * Browse, Phase 5.5). Watching on a show with two or more aired seasons asks
 * which season; Watched asks when you finished. A title someone else added
 * meanwhile opens its title page instead of being added again (Phase 1 rule).
 * A Dropped title links to its page.
 */
export function QuickAdd({ title, library: saved, compact = false }: {
  title: DramaSuggestion
  library: { id: string; status: WatchStatus; liked: boolean } | null
  compact?: boolean
}) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [library, setLibrary] = React.useState(saved)
  const [pending, setPending] = React.useState<QuickStatus | null>(null)
  const [picker, setPicker] = React.useState<{ kind: "season"; choice: SeasonChoice } | { kind: "finished" } | null>(null)

  async function save(status: QuickStatus, options: AddOptions = {}) {
    setPicker(null); setPending(status); feedback.clear()
    try {
      if (library) {
        if (options.seasonNumber !== undefined) unwrap(await startViewing(library.id, options.seasonNumber))
        else unwrap(await setShowStatus(library.id, status, options.finished))
        setLibrary({ ...library, status })
      } else {
        const result = unwrap(await addDramaFromTmdb(title, status as typeof WatchStatus.PLAN_TO_WATCH, undefined, false, options))
        if (result.alreadyInLibrary) { router.push(`/title/${title.tmdbId}`); return }
        setLibrary({ id: result.id, status, liked: false })
      }
      router.refresh()
    } catch (error) {
      feedback.fail(() => void save(status, options), error)
    } finally {
      setPending(null)
    }
  }

  async function choose(status: QuickStatus) {
    if (pending || library?.status === status) return
    if (status === WatchStatus.COMPLETED) { setPicker({ kind: "finished" }); return }
    if (status === WatchStatus.WATCHING) {
      setPending(status)
      // If the seasons can't be loaded, start the default season rather than block.
      const choice = await getWatchingSeasons(title.tmdbId).then(r => (r.ok ? r.data : null), () => null)
      setPending(null)
      if (choice && choice.seasons.length > 1) { setPicker({ kind: "season", choice }); return }
    }
    await save(status)
  }

  if (library?.status === WatchStatus.DROPPED) {
    return (
      <Link href={`/title/${title.tmdbId}`} className="flex min-h-11 items-center justify-center rounded-lg text-xs font-medium ring-1 ring-white/12 hover:bg-muted">
        {STATUS_LABELS[library.status]}: change on its page
      </Link>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label={`Add ${title.title}`} className="flex gap-1.5">
        {ACTIONS.map(({ status, label, short, icon: Icon }) => {
          const on = library?.status === status
          const kind = status === WatchStatus.WATCHING ? "season" : status === WatchStatus.COMPLETED ? "finished" : null
          const button = (
            <button type="button" aria-pressed={on} aria-label={compact ? label : undefined} title={compact ? label : undefined} disabled={pending !== null}
              onClick={() => void choose(status)}
              className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-1 text-xs font-medium ring-1 transition-colors duration-(--dur-fast) disabled:opacity-60",
                on ? "bg-primary/18 text-foreground ring-primary" : "text-muted-foreground ring-white/12 hover:bg-muted hover:text-foreground")}>
              {pending === status ? <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
                : <Icon className="size-4" fill={on && status === WatchStatus.PLAN_TO_WATCH ? "currentColor" : "none"} aria-hidden="true" />}
              {!compact && <span>{short}</span>}
            </button>
          )
          if (!kind) return <React.Fragment key={status}>{button}</React.Fragment>
          return (
            <Popover key={status} open={picker?.kind === kind} onOpenChange={open => { if (!open) setPicker(null) }}>
              <PopoverTrigger render={button} />
              <PopoverContent align="end" className="w-72 bg-surface-2 p-3 ring-white/10">
                {picker?.kind === "season" && <SeasonPicker choice={picker.choice} onPick={seasonNumber => void save(status, { seasonNumber })} />}
                {picker?.kind === "finished" && <FinishedPicker onPick={finished => void save(status, { finished })} />}
              </PopoverContent>
            </Popover>
          )
        })}
      </div>
      {feedback.message}
    </div>
  )
}
