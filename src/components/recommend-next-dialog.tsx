"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  Loader2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import { addDramaFromTmdb } from "@/app/actions"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { alreadyInLibraryLabel } from "@/lib/labels"
import type { Recommendation } from "@/lib/recommender"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export function RecommendNextDialog() {
  const feedback = useMutationFeedback()
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState(false)
  const [recommendations, setRecommendations] = React.useState<Recommendation[]>([])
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

    fetch("/api/recommendations")
      .then((res) => {
        if (!res.ok) throw new Error("Request failed")
        return res.json()
      })
      .then((data: { recommendations: Recommendation[] }) => {
        setRecommendations(data.recommendations)
      })
      .catch(() => {
        setError(true)
        setRecommendations([])
      })
      .finally(() => {
        setLoading(false)
      })
  }

  const current = recommendations[index] ?? null

  function goTo(next: number) {
    setIndex(Math.max(0, Math.min(recommendations.length - 1, next)))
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
        <SparklesIcon data-icon="inline-start" />
        Recommend Next
      </Button>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-sm" showCloseButton>
        <DialogHeader>
          <DialogTitle>Recommended for you</DialogTitle>
          <DialogDescription>
            {recommendations.length > 0
              ? `Pick ${index + 1} of ${recommendations.length}, based on your watch history.`
              : "Based on your watch history."}
          </DialogDescription>
        </DialogHeader>
        {feedback.message}


        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Finding picks…
          </div>
        )}

        {!loading && error && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Couldn&rsquo;t load recommendations. <Button onClick={handleOpen} variant="outline" size="sm">Retry</Button>
          </p>
        )}

        {!loading && !error && recommendations.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Complete and rate a few dramas first — we&rsquo;ll use them to find your
            next watch.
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
                  {current.releaseYear ?? "Unknown year"} · ★{" "}
                  {current.voteAverage.toFixed(1)}
                </p>
                {current.overview && (
                  <p className="mt-1.5 line-clamp-5 text-xs text-muted-foreground">
                    {current.overview}
                  </p>
                )}
              </div>
            </div>

            {current.reasons.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {current.reasons.map((reason) => (
                  <Badge key={reason} variant="secondary">
                    {reason}
                  </Badge>
                ))}
              </div>
            )}

            {current.cast.length > 0 && (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Cast: </span>
                {current.cast.join(", ")}
              </p>
            )}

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
                    onClick={() => goTo(index + 1)}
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
                disabled={index >= recommendations.length - 1}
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
