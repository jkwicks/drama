"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { BookmarkIcon, CheckIcon, HeartIcon, PlayIcon } from "lucide-react"
import { addDramaFromTmdb, setDramaLiked, setDramaRating } from "@/app/actions"
import { setShowStatus } from "@/app/actions/progress"
import { unwrap, type ActionResult } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { alreadyInLibraryLabel } from "@/lib/labels"
import type { DramaSuggestion } from "@/lib/tmdb"
import { cn } from "@/lib/utils"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { RatingControl } from "@/components/media/rating-control"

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
 * your library"). Watching adds to the watchlist and then starts it; Phase 5
 * adds the season picker. Like and Rating need the title in your library.
 */
export function ActionBar({ title, library: saved, className }: {
  title: DramaSuggestion
  library: ActionBarLibrary | null
  className?: string
}) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [pending, startTransition] = React.useTransition()
  const [library, setLibrary] = React.useState(saved)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [previous, setPrevious] = React.useState(saved)
  if (saved !== previous) { setPrevious(saved); setLibrary(saved) }

  function run(patch: Partial<ActionBarLibrary>, action: (current: ActionBarLibrary | null) => Promise<ActionBarLibrary | null>) {
    feedback.clear()
    setNotice(null)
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

  function setStatus(status: WatchStatus) {
    if (library?.status === status) return
    run({ status }, async current => {
      if (current) { unwrap(await setShowStatus(current.id, status)); return { ...current, status } }
      const added = unwrap(await addDramaFromTmdb(title, status === WatchStatus.COMPLETED ? WatchStatus.COMPLETED : WatchStatus.PLAN_TO_WATCH))
      if (added.alreadyInLibrary) {
        setNotice(alreadyInLibraryLabel(added.status))
        return { id: added.id, status: added.status, liked: false, rating: null }
      }
      if (status === WatchStatus.WATCHING) unwrap(await setShowStatus(added.id, WatchStatus.WATCHING))
      return { id: added.id, status, liked: false, rating: null }
    })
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
            return (
              <button key={status} type="button" aria-pressed={on} disabled={pending} onClick={() => setStatus(status)}
                className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors duration-(--dur-fast) disabled:opacity-60 sm:flex-none",
                  on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground")}>
                <Icon className="size-4" aria-hidden="true" fill={on && status === WatchStatus.PLAN_TO_WATCH ? "currentColor" : "none"} />
                {label}
              </button>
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
