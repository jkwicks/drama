"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import { ClapperboardIcon, HeartIcon, ShuffleIcon } from "lucide-react"

import type { Drama } from "@/generated/prisma/client"
import { WatchStatus } from "@/generated/prisma/enums"
import { startViewing } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"
import { formatDateOnly } from "@/lib/date"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

const STALE_MONTHS = 6

function isStale(lastWatched: Date | null): boolean {
  if (!lastWatched) return false
  const threshold = new Date()
  threshold.setMonth(threshold.getMonth() - STALE_MONTHS)
  return lastWatched < threshold
}

function pickRandom(pool: Drama[], excludeId?: string) {
  const candidates = pool.filter((d) => d.id !== excludeId)
  const from = candidates.length > 0 ? candidates : pool
  if (from.length === 0) return null
  return from[Math.floor(Math.random() * from.length)]
}

export function RewatchDialog({ dramas }: { dramas: Drama[] }) {
  const feedback = useMutationFeedback()
  const [open, setOpen] = React.useState(false)
  const [pick, setPick] = React.useState<Drama | null>(null)
  const [starting, setStarting] = React.useState(false)

  const candidates = React.useMemo(
    () =>
      dramas.filter(
        (d) =>
          d.status === WatchStatus.COMPLETED &&
          d.liked &&
          isStale(d.lastWatched)
      ),
    [dramas]
  )

  function handleOpen() {
    setPick(pickRandom(candidates))
    setOpen(true)
  }

  function handleShuffle() {
    setPick((current) => pickRandom(candidates, current?.id))
  }

  async function handleWatchAgain() {
    if (!pick) return
    setStarting(true)
    feedback.clear()
    try {
      // A new viewing of season 1, kept alongside the first (Phase 3).
      unwrap(await startViewing(pick.id, 1))
      setOpen(false)
    } catch (error) {
      feedback.fail(() => handleWatchAgain(), error)
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="lg" variant="secondary" className="gap-1.5" onClick={handleOpen}>
        <HeartIcon data-icon="inline-start" />
        Rewatch
      </Button>

      <DialogContent className="sm:max-w-sm" showCloseButton>
        <DialogHeader>
          <DialogTitle>Due for a rewatch?</DialogTitle>
          <DialogDescription>
            {pick
              ? `Liked, and it's been ${STALE_MONTHS}+ months.`
              : "Nothing due for a rewatch yet."}
          </DialogDescription>
        </DialogHeader>
        {feedback.message}


        {pick ? (
          <>
            <div className="flex gap-3">
              <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-lg bg-muted">
                {pick.posterPath ? (
                  <Image
                    src={`${TMDB_IMAGE_BASE_URL}/w185${pick.posterPath}`}
                    alt={pick.title}
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-500">
                    <ClapperboardIcon className="size-6" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <p className="font-medium text-foreground">{pick.title}</p>
                <p className="text-xs text-muted-foreground">
                  {pick.releaseYear ?? "Unknown year"}
                  {pick.lastWatched &&
                    ` · completed ${formatDateOnly(pick.lastWatched)}`}
                </p>
                {pick.overview && (
                  <p className="mt-1.5 line-clamp-4 text-xs text-muted-foreground">
                    {pick.overview}
                  </p>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1 gap-1.5"
                onClick={handleShuffle}
                disabled={candidates.length < 2}
              >
                <ShuffleIcon />
                Shuffle
              </Button>
              <Button
                className="flex-1"
                onClick={handleWatchAgain}
                disabled={starting}
              >
                Watch Again
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Like a completed drama and give it a few months — it&rsquo;ll show
            up here.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
