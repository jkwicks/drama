"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import { ClapperboardIcon, ShuffleIcon, SparklesIcon } from "lucide-react"

import type { Drama } from "@/generated/prisma/client"
import { WatchStatus } from "@/generated/prisma/enums"
import { setShowStatus } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

function pickRandom(pool: Drama[], excludeId?: string) {
  const candidates = pool.filter((d) => d.id !== excludeId)
  const from = candidates.length > 0 ? candidates : pool
  if (from.length === 0) return null
  return from[Math.floor(Math.random() * from.length)]
}

export function SuggestNextDialog({ dramas }: { dramas: Drama[] }) {
  const feedback = useMutationFeedback()
  const [open, setOpen] = React.useState(false)
  const [pick, setPick] = React.useState<Drama | null>(null)
  const [starting, setStarting] = React.useState(false)

  const planToWatch = React.useMemo(
    () => dramas.filter((d) => d.status === WatchStatus.PLAN_TO_WATCH),
    [dramas]
  )

  function handleOpen() {
    setPick(pickRandom(planToWatch))
    setOpen(true)
  }

  function handleShuffle() {
    setPick((current) => pickRandom(planToWatch, current?.id))
  }

  async function handleStartWatching() {
    if (!pick) return
    setStarting(true)
    feedback.clear()
    try {
      unwrap(await setShowStatus(pick.id, WatchStatus.WATCHING))
      setOpen(false)
    } catch (error) {
      feedback.fail(() => handleStartWatching(), error)
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="lg" variant="secondary" className="gap-1.5" onClick={handleOpen}>
        <SparklesIcon data-icon="inline-start" />
        Suggest Next
      </Button>

      <DialogContent className="sm:max-w-sm" showCloseButton>
        <DialogHeader>
          <DialogTitle>What&rsquo;s next?</DialogTitle>
          <DialogDescription>
            {pick
              ? "Picked from your Plan to Watch list."
              : "Nothing to suggest yet."}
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
                disabled={planToWatch.length < 2}
              >
                <ShuffleIcon />
                Shuffle
              </Button>
              <Button
                className="flex-1"
                onClick={handleStartWatching}
                disabled={starting}
              >
                Start Watching
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Add something to your watchlist first, then come back for a pick.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
