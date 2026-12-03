"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { BookmarkIcon, CheckIcon, HeartIcon, PlayIcon } from "lucide-react"
import { addDramaFromTmdb, setDramaLiked, setDramaRating, type AddOptions } from "@/app/actions/library"
import { setShowStatus, startViewing } from "@/app/actions/progress"
import type { SeasonChoice } from "@/app/actions/seasons"
import { unwrap, type ActionResult } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { alreadyInLibraryLabel } from "@/lib/labels"
import type { DramaSuggestion } from "@/lib/tmdb"
import { cn } from "@/lib/utils"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { RatingControl } from "@/components/media/rating-control"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { FinishedPicker, SeasonPicker } from "@/components/tracking/status-pickers"

export interface ActionBarLibrary { id: string; status: WatchStatus; liked: boolean; rating: number | null }

const STATUS_BUTTONS = [
  { status: WatchStatus.PLAN_TO_WATCH, label: "Watchlist", icon: BookmarkIcon },
  { status: WatchStatus.WATCHING, label: "Watching", icon: PlayIcon },
  { status: WatchStatus.COMPLETED, label: "Watched", icon: CheckIcon },
] as const

/**
 * One row of tracking buttons (Phase 4.1): Watchlist / Watching / Watched,
 * Like and Rating. Works for titles not yet in the library: adding uses the
 * Phase 1 rule, so a title already tracked is never changed ("Already in
 * your library"). Phase 5.5: Watching asks which season when two or more
 * have aired (`watchingChoice`), and Watched asks when you finished. Like
 * and Rating need the title in your library.
 */
export function ActionBar({ title, library: saved, watchingChoice, className }: {
  title: DramaSuggestion
  library: ActionBarLibrary | null
  watchingChoice?: SeasonChoice | null
  className?: string
}) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [pending, startTransition] = React.useTransition()
  const [library, setLibrary] = React.useState(saved)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [picker, setPicker] = React.useState<"season" | "finished" | null>(null)
  const [previous, setPrevious] = React.useState(saved)
  if (saved !== previous) { setPrevious(saved); setLibrary(saved) }

  function run(patch: Partial<ActionBarLibrary>, action: (current: ActionBarLibrary | null) => Promise<ActionBarLibrary | null>) {
    feedback.clear()
    setNotice(null)
    setPicker(null)
    const before = library
    if (library) setLibrary({ ...library, ...patch })
    startTransition(async () => {
      try {
        const after = await action(before)
        if (after) setLibrary(after)
        router.refresh()
      } catch (error) {
        setLibrary(before)
        feedback.fail(() => run(patch, action), error)
      }
    })
  }

  /** Changes a library title's status, or adds the title with that status. */
  function setStatus(status: WatchStatus, options: AddOptions = {}) {
    run({ status }, async current => {
      if (current) {
        if (options.seasonNumber !== undefined) unwrap(await startViewing(current.id, options.seasonNumber))
        else unwrap(await setShowStatus(current.id, status, options.finished))
        return { ...current, status }
      }
      const added = unwrap(await addDramaFromTmdb(title, status as typeof WatchStatus.PLAN_TO_WATCH, undefined, false, options))
      if (added.alreadyInLibrary) {
        setNotice(alreadyInLibraryLabel(added.status))
        return { id: added.id, status: added.status, liked: false, rating: null }
      }
      return { id: added.id, status, liked: false, rating: null }
    })
  }

  function choose(status: WatchStatus) {
    if (library?.status === status) return
    if (status === WatchStatus.WATCHING && watchingChoice && watchingChoice.seasons.length > 1) { setPicker("season"); return }
    if (status === WatchStatus.COMPLETED) { setPicker("finished"); return }
    setStatus(status)
  }

  function update(patch: Partial<ActionBarLibrary>, action: (id: string) => Promise<ActionResult<unknown>>) {
    run(patch, async current => {
      if (!current) return null
      unwrap(await action(current.id))
      return { ...current, ...patch }
    })
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Library status" className="flex flex-1 gap-1 rounded-xl bg-surface-1 p-1 ring-1 ring-white/8 sm:flex-none">
          {STATUS_BUTTONS.map(({ status, label, icon: Icon }) => {
            const on = library?.status === status
            const kind = status === WatchStatus.WATCHING ? "season" : status === WatchStatus.COMPLETED ? "finished" : null
            const button = (
              <button type="button" aria-pressed={on} disabled={pending} onClick={() => choose(status)}
                className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors duration-(--dur-fast) disabled:opacity-60 sm:flex-none",
                  on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground")}>
                <Icon className="size-4" aria-hidden="true" fill={on && status === WatchStatus.PLAN_TO_WATCH ? "currentColor" : "none"} />
                {label}
              </button>
            )
            if (!kind) return <React.Fragment key={status}>{button}</React.Fragment>
            return (
              <Popover key={status} open={picker === kind} onOpenChange={open => { if (!open) setPicker(null) }}>
                <PopoverTrigger render={button} />
                <PopoverContent align="start" className="w-72 bg-surface-2 p-3 ring-white/10">
                  {kind === "season" && watchingChoice
                    ? <SeasonPicker choice={watchingChoice} onPick={seasonNumber => setStatus(status, { seasonNumber })} />
                    : <FinishedPicker onPick={finished => setStatus(status, { finished })} />}
                </PopoverContent>
              </Popover>
            )
          })}
        </div>
        <button type="button" role="switch" aria-checked={library?.liked ?? false} aria-label="Like"
          disabled={pending || !library} title={library ? undefined : "Add to your library to like it"}
          onClick={() => library && update({ liked: !library.liked }, id => setDramaLiked(id, !library.liked))}
          className="flex size-11 items-center justify-center rounded-lg ring-1 ring-white/12 hover:bg-muted disabled:opacity-50">
          <HeartIcon className="size-5 text-rose-400" fill={library?.liked ? "currentColor" : "none"} strokeWidth={library?.liked ? 0 : 1.75} aria-hidden="true" />
        </button>
        <RatingControl value={library?.rating ?? null} disabled={pending || !library} disabledReason="Add to your library to rate it"
          onChange={rating => update({ rating }, id => setDramaRating(id, rating))} />
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {feedback.message}
    </div>
  )
}
