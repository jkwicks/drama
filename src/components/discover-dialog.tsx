"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  CompassIcon,
  Loader2Icon,
  XIcon,
} from "lucide-react"

import { addDramaFromTmdb } from "@/app/actions"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import type { DiscoverItem } from "@/lib/discover"
import { getDismissedIds, addDismissedId, resetDismissedIds } from "@/lib/discover-dismissed"
import { formatEstimatedDate } from "@/lib/date"
import { COUNTRY_LABELS, alreadyInLibraryLabel } from "@/lib/labels"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export function DiscoverDialog() {
  const feedback = useMutationFeedback()
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState(false)
  const [items, setItems] = React.useState<DiscoverItem[]>([])
  const [index, setIndex] = React.useState(0)
  // What happened to each title added here: the label to show in place of the buttons.
  const [addedIds, setAddedIds] = React.useState<Map<number, string>>(new Map())
  const [pendingId, setPendingId] = React.useState<number | null>(null)

  function handleOpen() {
    setOpen(true)
    setIndex(0)
    setAddedIds(new Map())
    setLoading(true)
    setError(false)

    fetch("/api/discover")
      .then((res) => {
        if (!res.ok) throw new Error("Request failed")
        return res.json()
      })
      .then((data: { discoveries: DiscoverItem[] }) => {
        const dismissed = getDismissedIds()
        setItems(data.discoveries.filter((d) => !dismissed.has(d.tmdbId)))
      })
      .catch(() => {
        setError(true)
        setItems([])
      })
      .finally(() => {
        setLoading(false)
      })
  }

  const current = items[index] ?? null

  function goTo(next: number) {
    setIndex(Math.max(0, Math.min(items.length - 1, next)))
  }

  function handleDismiss() {
    if (!current) return
    addDismissedId(current.tmdbId)
    setItems((prev) => prev.filter((d) => d.tmdbId !== current.tmdbId))
    setIndex((i) => Math.max(0, Math.min(i, items.length - 2)))
  }

  async function handleAdd() {
    if (!current) return
    setPendingId(current.tmdbId)
    feedback.clear()
    try {
      const result = unwrap(await addDramaFromTmdb(current, WatchStatus.PLAN_TO_WATCH))
      const label = result.alreadyInLibrary ? alreadyInLibraryLabel(result.status) : "Added to Plan to Watch"
      setAddedIds((prev) => new Map(prev).set(current.tmdbId, label))
    } catch (error) {
      feedback.fail(() => handleAdd(), error)
    } finally {
      setPendingId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="lg" variant="secondary" className="gap-1.5" onClick={handleOpen}>
        <CompassIcon data-icon="inline-start" />
        Discover
      </Button>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-sm" showCloseButton>
        <DialogHeader>
          <DialogTitle>New & Upcoming</DialogTitle>
          <DialogDescription>
            {items.length > 0
              ? `${index + 1} of ${items.length} newly announced K/C-dramas.`
              : "Newly announced K-dramas and C-dramas."}
          </DialogDescription>
        </DialogHeader>
        {feedback.message}
        <Button variant="outline" disabled={loading} onClick={() => { try { resetDismissedIds(); handleOpen() } catch { feedback.fail(() => { resetDismissedIds(); handleOpen() }) } }}>Restore dismissed discoveries</Button>


        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Looking for new shows…
          </div>
        )}

        {!loading && error && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Couldn&rsquo;t load upcoming shows. <Button onClick={handleOpen} variant="outline" size="sm">Retry</Button>
          </p>
        )}

        {!loading && !error && items.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Nothing new right now — check back later.
          </p>
        )}

        {!loading && !error && current && (
          <>
            <div className="flex gap-3">
              <div className="relative h-40 w-28 shrink-0 overflow-hidden rounded-lg bg-muted">
                {current.posterPath ? (
                  <Image
                    src={`${TMDB_IMAGE_BASE_URL}/w185${current.posterPath}`}
                    alt={current.title}
                    fill
                    sizes="112px"
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-500">
                    <ClapperboardIcon className="size-6" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{current.title}</p>
                <p className="text-xs text-muted-foreground">
                  {current.releaseYear ?? "Unknown year"} ·{" "}
                  {COUNTRY_LABELS[current.country]} · ★{" "}
                  {current.voteAverage.toFixed(1)}
                </p>
                {formatEstimatedDate(current.estimatedFirstAirDate) && (
                  <p className="mt-1 text-xs font-medium text-violet-300">
                    Est. premiere: {formatEstimatedDate(current.estimatedFirstAirDate)}
                  </p>
                )}
                {current.overview && (
                  <p className="mt-1.5 line-clamp-5 text-xs text-muted-foreground">
                    {current.overview}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => goTo(index - 1)}
                disabled={index === 0}
                aria-label="Previous"
              >
                <ChevronLeftIcon />
              </Button>

              {addedIds.has(current.tmdbId) ? (
                <span className="flex flex-1 items-center justify-center gap-1 text-xs font-medium text-emerald-400">
                  <CheckIcon className="size-3.5" />
                  {addedIds.get(current.tmdbId)}
                </span>
              ) : (
                <div className="flex flex-1 gap-2">
                  <Button
                    variant="outline"
                    className="flex-1 gap-1.5"
                    onClick={handleDismiss}
                    disabled={pendingId === current.tmdbId}
                  >
                    <XIcon />
                    Dismiss
                  </Button>
                  <Button
                    className="flex-1"
                    onClick={handleAdd}
                    disabled={pendingId === current.tmdbId}
                  >
                    {pendingId === current.tmdbId ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      "Add to Plan to Watch"
                    )}
                  </Button>
                </div>
              )}

              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => goTo(index + 1)}
                disabled={index >= items.length - 1}
                aria-label="Next"
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
