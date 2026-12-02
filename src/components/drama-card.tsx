"use client"

import { EditDramaDialog } from "@/components/edit-drama-dialog"
import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { useOptimistic, useTransition } from "react"
import Image from "next/image"
import { ArrowUpToLineIcon, ClapperboardIcon, GripVerticalIcon, StarIcon } from "lucide-react"
import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core"

import type { LibraryDrama } from "@/lib/library-drama"
import { WatchStatus } from "@/generated/prisma/enums"
import { moveDramaToTopOfQueue, setDramaLiked, setDramaRating } from "@/app/actions"
import { setShowStatus } from "@/app/actions/progress"
import { unwrap, type ActionResult } from "@/lib/action-result"
import { seasonStatusesFromViewings } from "@/lib/progress-rules"
import { STATUS_LABELS } from "@/lib/labels"
import { estimateCompletion } from "@/lib/airing-estimate"
import { formatDateOnly } from "@/lib/date"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"
import { isWatchProvidersStale, parseWatchProviders } from "@/lib/watch-providers"
import { cn } from "@/lib/utils"

import { Badge } from "@/components/ui/badge"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { StarRating } from "@/components/star-rating"
import { LikedToggle } from "@/components/liked-toggle"
import { ShowDetailsDialog } from "@/components/show-details-dialog"

const COUNTRY_ACCENT: Record<string, string> = {
  KR: "before:bg-violet-500",
  CN: "before:bg-rose-500",
  OTHER: "before:bg-slate-500",
}

const STATUS_ORDER = [
  WatchStatus.PLAN_TO_WATCH,
  WatchStatus.WATCHING,
  WatchStatus.COMPLETED,
  WatchStatus.DROPPED,
] as const

interface DragHandle {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  ref: (node: HTMLButtonElement | null) => void
}

export function DramaCard({
  drama,
  dragHandle,
}: {
  drama: LibraryDrama
  dragHandle?: DragHandle
}) {
  const [optimistic, applyOptimistic] = useOptimistic(
    drama,
    (state, patch: Partial<LibraryDrama>) => ({ ...state, ...patch })
  )
  const feedback = useMutationFeedback()
  const [pending, startTransition] = useTransition()
  const [imageFailed, setImageFailed] = React.useState(false)

  function mutate(patch: Partial<LibraryDrama>, action: () => Promise<ActionResult<unknown>>) {
    feedback.clear()
    startTransition(async () => {
      applyOptimistic(patch)
      try { unwrap(await action()) }
      catch (error) { feedback.fail(() => mutate(patch, action), error) }
    })
  }
  function handleStatusChange(status: WatchStatus | null) {
    // Recorded as viewings; the server derives the show's status from them (Phase 3).
    if (status) mutate({ status }, () => setShowStatus(drama.id, status))
  }
  function handleRatingChange(rating: number | null) {
    mutate({ rating }, () => setDramaRating(drama.id, rating))
  }
  function handleLikedChange(liked: boolean) {
    mutate({ liked }, () => setDramaLiked(drama.id, liked))
  }

  const genres = (optimistic.genres ?? "")
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean)
  const visibleGenres = genres.slice(0, 2)
  const extraGenres = genres.length - visibleGenres.length

  const posterSrc =
    !imageFailed && optimistic.posterPath
      ? `${TMDB_IMAGE_BASE_URL}/w342${optimistic.posterPath}`
      : null

  const airingEstimate =
    optimistic.status === WatchStatus.WATCHING
      ? estimateCompletion(optimistic)
      : null

  const providers = parseWatchProviders(optimistic.watchProviders)
  const providersStale = isWatchProvidersStale(optimistic.watchProvidersSyncedAt)
  const visibleProviders = providers.slice(0, 5)
  const extraProviders = providers.length - visibleProviders.length

  return (
    <fieldset disabled={pending}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-white/10 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-1",
        COUNTRY_ACCENT[optimistic.country] ?? COUNTRY_ACCENT.OTHER
      )}
    >
      <div
        className={cn(
          "relative aspect-[2/3] w-full bg-muted"
        )}
      >
        {posterSrc ? (
          <Image
            src={posterSrc}
            alt={optimistic.title}
            fill
            sizes="(min-width: 1024px) 200px, (min-width: 640px) 33vw, 50vw"
            className="object-cover"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-900 text-slate-500">
            <ClapperboardIcon className="size-8" />
            <span className="px-3 text-center text-xs leading-tight text-slate-400">
              {optimistic.title}
            </span>
          </div>
        )}

        {optimistic.tmdbId && (
          <ShowDetailsDialog
            tmdbId={optimistic.tmdbId}
            fallback={{
              title: optimistic.title,
              posterPath: optimistic.posterPath,
              releaseYear: optimistic.releaseYear,
              country: optimistic.country,
            }}
            trigger={
              <button
                type="button"
                className="absolute inset-0"
                aria-label={`View details for ${optimistic.title}`}
              />
            }
          />
        )}

        {optimistic.status === WatchStatus.PLAN_TO_WATCH && (
          <button
            type="button"
            aria-label={`Move ${optimistic.title} to top of queue`}
            title="Move to top of queue"
            onClick={() => mutate({}, () => moveDramaToTopOfQueue(drama.id))}
            className="absolute top-2 left-2 z-10 flex size-11 items-center justify-center rounded-lg bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <ArrowUpToLineIcon className="size-5" />
          </button>
        )}
        {dragHandle && (
          <button type="button" ref={dragHandle.ref} {...dragHandle.attributes} {...dragHandle.listeners}
            aria-label={`Reorder ${optimistic.title}`}
            className="absolute top-2 right-2 z-10 flex size-11 touch-none items-center justify-center rounded-lg bg-black/70 text-white cursor-grab focus-visible:ring-2 focus-visible:ring-violet-400">
            <GripVerticalIcon className="size-5" />
          </button>
        )}
        <LikedToggle
          value={optimistic.liked}
          onChange={handleLikedChange}
          className="absolute bottom-1.5 left-1.5"
        />

        <Popover>
          <PopoverTrigger
            className="absolute right-1.5 bottom-1.5 flex h-11 items-center gap-1 rounded-full bg-black/70 px-2 text-xs font-medium text-amber-300 backdrop-blur-sm active:scale-95"
            aria-label="Set rating"
          >
            <StarIcon
              className="size-3.5"
              fill={optimistic.rating ? "currentColor" : "none"}
            />
            {optimistic.rating ?? "Rate"}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto max-w-[90vw] p-3">
            <p className="mb-2 text-xs text-muted-foreground">
              Tap a star to rate, tap again to clear
            </p>
            <StarRating value={optimistic.rating} onChange={handleRatingChange} />
          </PopoverContent>
        </Popover>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3">
        {feedback.message}
        <EditDramaDialog drama={drama} />
        <div>
          <h3 className="line-clamp-2 min-h-[2.5em] text-sm leading-tight font-semibold tracking-tight text-foreground">
            {optimistic.title}
          </h3>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">
            {optimistic.releaseYear ?? "—"}
          </p>
          {optimistic.lastWatched && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Completed {formatDateOnly(optimistic.lastWatched)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {Object.entries(seasonStatusesFromViewings(optimistic.viewings))
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([number, status]) => <Badge key={number} variant="outline" className="text-xs">S{number} {status === "COMPLETED" ? "watched" : status === "PLAN_TO_WATCH" ? "planned" : status === "WATCHING" ? "watching" : "dropped"}</Badge>)}
        </div>

        {genres.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {visibleGenres.map((genre) => (
              <Badge key={genre} variant="secondary" className="text-xs font-medium text-muted-foreground">
                {genre}
              </Badge>
            ))}
            {extraGenres > 0 && (
              <Badge variant="outline" className="text-xs font-medium text-muted-foreground">
                +{extraGenres}
              </Badge>
            )}
          </div>
        )}

        {visibleProviders.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1"
            title={
              optimistic.watchProvidersSyncedAt
                ? `Streaming as of ${optimistic.watchProvidersSyncedAt.toLocaleDateString("en-US")}${
                    providersStale
                      ? " — may be outdated, refresh library to confirm"
                      : ""
                  }: ${providers.map((p) => p.name).join(", ")}`
                : undefined
            }
          >
            {visibleProviders.map((provider) => (
              <div
                key={provider.id}
                className={cn(
                  "relative size-5 shrink-0 overflow-hidden rounded ring-1 ring-white/10",
                  providersStale && "opacity-50"
                )}
              >
                {provider.logoPath ? (
                  <Image
                    src={`${TMDB_IMAGE_BASE_URL}/w45${provider.logoPath}`}
                    alt={provider.name}
                    fill
                    sizes="20px"
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-muted text-[8px] text-muted-foreground">
                    {provider.name.slice(0, 1)}
                  </div>
                )}
              </div>
            ))}
            {extraProviders > 0 && (
              <span className="text-xs text-muted-foreground">
                +{extraProviders}
              </span>
            )}
          </div>
        )}

        {airingEstimate && (
          <Badge variant="outline" className="w-fit text-xs">
            {airingEstimate.label}
          </Badge>
        )}

        <div className="mt-auto pt-1">
          <Select value={optimistic.status} onValueChange={handleStatusChange}>
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_ORDER.map((status) => (
                <SelectItem key={status} value={status}>
                  {STATUS_LABELS[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </fieldset>
  )
}
