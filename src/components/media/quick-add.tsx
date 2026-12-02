"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookmarkIcon, CheckIcon, HeartIcon, Loader2Icon } from "lucide-react"
import { addDramaFromTmdb, setDramaLiked } from "@/app/actions"
import { setShowStatus } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { STATUS_LABELS, alreadyInLibraryLabel } from "@/lib/labels"
import type { DramaSuggestion } from "@/lib/tmdb"
import { cn } from "@/lib/utils"
import { useMutationFeedback } from "@/components/mutation-feedback"

type QuickAction = "plan" | "watched" | "watchedLiked"

// `liked` is left out for Watchlist, so planning a rewatch keeps your like (Phase 1.5).
const ACTIONS: Record<QuickAction, { status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.COMPLETED; liked?: boolean; label: string; icon: typeof BookmarkIcon }> = {
  plan: { status: WatchStatus.PLAN_TO_WATCH, label: "Add to watchlist", icon: BookmarkIcon },
  watched: { status: WatchStatus.COMPLETED, liked: false, label: "Mark watched", icon: CheckIcon },
  watchedLiked: { status: WatchStatus.COMPLETED, liked: true, label: "Mark watched and liked", icon: HeartIcon },
}

function actionFor(library: { status: WatchStatus; liked: boolean } | null): QuickAction | null {
  if (!library) return null
  if (library.status === WatchStatus.COMPLETED) return library.liked ? "watchedLiked" : "watched"
  if (library.status === WatchStatus.PLAN_TO_WATCH) return "plan"
  return null
}

/**
 * Quick Watchlist / Watched / Watched-and-liked buttons for TMDB results
 * (Browse and Search). Adding never changes a title already in your library
 * (Phase 1 rule). Watching and Dropped titles show their status instead,
 * linking to the title page. Phase 5 adds Watching.
 */
export function QuickAdd({ title, library: saved, compact = false }: {
  title: DramaSuggestion
  library: { id: string; status: WatchStatus; liked: boolean } | null
  compact?: boolean
}) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [library, setLibrary] = React.useState(saved)
  const [pending, setPending] = React.useState<QuickAction | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const active = actionFor(library)

  async function choose(action: QuickAction) {
    if (pending || active === action) return
    const { status, liked } = ACTIONS[action]
    setPending(action); feedback.clear(); setNotice(null)
    try {
      if (library) {
        unwrap(await setShowStatus(library.id, status))
        if (liked !== undefined) unwrap(await setDramaLiked(library.id, liked))
        setLibrary({ ...library, status, liked: liked ?? library.liked })
      } else {
        const result = unwrap(await addDramaFromTmdb(title, status, liked))
        if (result.alreadyInLibrary) {
          setLibrary({ id: result.id, status: result.status, liked: false })
          setNotice(alreadyInLibraryLabel(result.status))
          return
        }
        setLibrary({ id: result.id, status, liked: liked ?? false })
      }
      router.refresh()
    } catch (error) {
      feedback.fail(() => void choose(action), error)
    } finally {
      setPending(null)
    }
  }

  if (library && (library.status === WatchStatus.WATCHING || library.status === WatchStatus.DROPPED)) {
    return (
      <Link href={`/title/${title.tmdbId}`} className="flex min-h-11 items-center justify-center rounded-lg text-xs font-medium ring-1 ring-white/12 hover:bg-muted">
        {STATUS_LABELS[library.status]}: change on its page
      </Link>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label={`Add ${title.title}`} className="flex gap-1.5">
        {(Object.keys(ACTIONS) as QuickAction[]).map(action => {
          const { label, icon: Icon } = ACTIONS[action]
          const on = active === action
          return (
            <button key={action} type="button" aria-pressed={on} aria-label={label} title={label} disabled={pending !== null}
              onClick={() => void choose(action)}
              className={cn("flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium ring-1 transition-colors duration-(--dur-fast) disabled:opacity-60",
                on ? "bg-primary/18 text-foreground ring-primary" : "text-muted-foreground ring-white/12 hover:bg-muted hover:text-foreground")}>
              {pending === action ? <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
                : <Icon className={cn("size-4", action === "watchedLiked" && "text-rose-400")} fill={on && action !== "watched" ? "currentColor" : "none"} aria-hidden="true" />}
              {!compact && action === "plan" && <span>Watchlist</span>}
              {!compact && action === "watched" && <span>Watched</span>}
            </button>
          )
        })}
      </div>
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
      {feedback.message}
    </div>
  )
}
