"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import { CalendarIcon, CheckIcon, ClapperboardIcon, Loader2Icon } from "lucide-react"

import { addDramaFromTmdb } from "@/app/actions"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import type { DiscoverItem } from "@/lib/discover"
import { formatEstimatedDate } from "@/lib/date"
import { COUNTRY_LABELS, alreadyInLibraryLabel } from "@/lib/labels"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"
import { cn } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import { ShowDetailsDialog } from "@/components/show-details-dialog"

const COUNTRY_ACCENT: Record<string, string> = {
  KR: "before:bg-violet-500",
  CN: "before:bg-rose-500",
  OTHER: "before:bg-slate-500",
}

export function UpcomingCard({ item }: { item: DiscoverItem }) {
  const feedback = useMutationFeedback()
  const [added, setAdded] = React.useState(false)
  const [existing, setExisting] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const [imageFailed, setImageFailed] = React.useState(false)

  async function handleAdd() {
    setPending(true)
    feedback.clear()
    try {
      const result = unwrap(await addDramaFromTmdb(item, WatchStatus.PLAN_TO_WATCH))
      if (result.alreadyInLibrary) setExisting(alreadyInLibraryLabel(result.status))
      else setAdded(true)
    } catch (error) {
      feedback.fail(() => handleAdd(), error)
    } finally {
      setPending(false)
    }
  }

  const posterSrc =
    !imageFailed && item.posterPath
      ? `${TMDB_IMAGE_BASE_URL}/w342${item.posterPath}`
      : null
  const releaseDate = formatEstimatedDate(item.estimatedFirstAirDate)

  return (
    <div
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-white/10 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-1",
        COUNTRY_ACCENT[item.country] ?? COUNTRY_ACCENT.OTHER,
      )}
    >
      <ShowDetailsDialog
        tmdbId={item.tmdbId}
        fallback={{
          title: item.title,
          posterPath: item.posterPath,
          releaseYear: item.releaseYear,
          country: item.country,
        }}
        trigger={
          <button
            type="button"
            className="relative aspect-[2/3] w-full bg-muted"
            aria-label={`View details for ${item.title}`}
          >
            {posterSrc ? (
              <Image
                src={posterSrc}
                alt={item.title}
                fill
                sizes="(min-width: 1024px) 200px, (min-width: 640px) 33vw, 50vw"
                className="object-cover"
                onError={() => setImageFailed(true)}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-900 text-slate-500">
                <ClapperboardIcon className="size-8" />
                <span className="px-3 text-center text-xs leading-tight text-slate-400">
                  {item.title}
                </span>
              </div>
            )}
          </button>
        }
      />

      <div className="flex flex-1 flex-col gap-2 p-3">
        {feedback.message}

        <div>
          <h3 className="line-clamp-2 min-h-[2.5em] text-sm leading-tight font-semibold tracking-tight text-foreground">
            {item.title}
          </h3>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">
            {COUNTRY_LABELS[item.country]} · ★ {item.voteAverage.toFixed(1)}
          </p>
        </div>

        <p
          className={cn(
            "flex items-center gap-1 text-xs font-medium",
            releaseDate ? "text-violet-300" : "text-muted-foreground",
          )}
        >
          <CalendarIcon className="size-3.5 shrink-0" />
          {releaseDate ?? "Release date TBA"}
        </p>

        <div className="mt-auto pt-1">
          {item.inLibrary || existing ? (
            <span className="flex h-11 items-center justify-center gap-1 text-center text-xs font-medium text-muted-foreground">
              {existing ?? "Already in your library"}
            </span>
          ) : added ? (
            <span className="flex h-11 items-center justify-center gap-1 text-xs font-medium text-emerald-400">
              <CheckIcon className="size-3.5" />
              Added to plan
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              disabled={pending}
              onClick={handleAdd}
            >
              {pending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                "Add to Plan to Watch"
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
