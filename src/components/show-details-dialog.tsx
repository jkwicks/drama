"use client"

import * as React from "react"
import { groupStreamingProviders } from "@/lib/services"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { Button } from "@/components/ui/button"
import { useOptimistic, useTransition } from "react"
import Image from "next/image"
import { ClapperboardIcon, Loader2Icon, StarIcon } from "lucide-react"

import { addDramaFromTmdb } from "@/app/actions"
import { completeSeason, deleteViewing, dropSeason, planSeason, setShowStatus, startViewing, unplanSeason } from "@/app/actions/progress"
import type { ShowState } from "@/lib/progress"
import { unwrap } from "@/lib/action-result"
import type { ShowDetailsResponse } from "@/app/api/tmdb/show/[tmdbId]/route"
import { WatchStatus } from "@/generated/prisma/enums"
import { VIEWING_STATUSES, isOpenStatus, type ViewingStatus } from "@/lib/progress-rules"
import { COUNTRY_LABELS, alreadyInLibraryLabel } from "@/lib/labels"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"
import { STATUS_LABELS } from "@/lib/labels"

import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export function ShowDetailsDialog({
  tmdbId,
  fallback,
  trigger,
}: {
  tmdbId: number
  fallback: {
    title: string
    posterPath: string | null
    releaseYear: number | null
    country: "KR" | "CN" | "OTHER"
  }
  trigger: React.ReactElement<{ onClick?: () => void }>
}) {
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState(false)
  const [data, setData] = React.useState<ShowDetailsResponse | null>(null)
  const feedback = useMutationFeedback()
  const [notice, setNotice] = React.useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const savedSeasons = data?.library?.seasons
  const savedStatuses = React.useMemo(
    () => Object.fromEntries(Object.entries(savedSeasons ?? {}).map(([n, season]) => [n, season.status])) as Record<number, ViewingStatus>,
    [savedSeasons],
  )
  const [seasonStatuses, applyOptimisticSeason] = useOptimistic(
    savedStatuses,
    (state, patch: { seasonNumber: number; status: ViewingStatus | null }) => {
      const next = { ...state }
      if (patch.status === null) delete next[patch.seasonNumber]
      else next[patch.seasonNumber] = patch.status
      return next
    },
  )

  function handleOpen() {
    setNotice(null)
    setOpen(true)
    setLoading(true)
    setError(false)
    setData(null)

    fetch(`/api/tmdb/show/${tmdbId}`)
      .then((res) => {
        if (!res.ok) throw new Error("Request failed")
        return res.json()
      })
      .then((json: ShowDetailsResponse) => setData(json))
      .catch(() => setError(true))
      .finally(() => setLoading(false))
  }

  const [retryingProviders, setRetryingProviders] = React.useState(false)
  // Reloads the details in place, keeping what is shown if the retry fails.
  function retryProviders() {
    setRetryingProviders(true)
    fetch(`/api/tmdb/show/${tmdbId}`)
      .then((res) => {
        if (!res.ok) throw new Error("Request failed")
        return res.json()
      })
      .then((json: ShowDetailsResponse) => setData(json))
      .catch(() => {})
      .finally(() => setRetryingProviders(false))
  }

  function saveSeasons(state: ShowState) {
    setData(prev => prev?.library ? { ...prev, library: { ...prev.library, seasons: state.seasons } } : prev)
  }

  // Each choice is recorded in the watch history (Phase 3). Clearing a
  // finished season deletes its latest viewing, so it asks first.
  function handleSeasonStatus(seasonNumber: number, status: ViewingStatus | null) {
    if (!data?.library) return
    const dramaId = data.library.id
    const current = data.library.seasons[seasonNumber]
    if (status === null && current && !isOpenStatus(current.status) &&
        !window.confirm(`Remove the “${STATUS_LABELS[current.status]}” record for season ${seasonNumber} from your history?`)) return
    feedback.clear()
    startTransition(async () => {
      applyOptimisticSeason({ seasonNumber, status })
      try {
        const action =
          status === "PLAN_TO_WATCH" ? () => planSeason(dramaId, seasonNumber)
          : status === "WATCHING" ? () => startViewing(dramaId, seasonNumber)
          : status === "COMPLETED" ? () => completeSeason(dramaId, seasonNumber)
          : status === "DROPPED" ? () => dropSeason(dramaId, seasonNumber)
          : current && !isOpenStatus(current.status) ? () => deleteViewing(current.viewingId)
          : () => unplanSeason(dramaId, seasonNumber)
        saveSeasons(unwrap(await action()))
      } catch (error) { feedback.fail(() => handleSeasonStatus(seasonNumber, status), error) }
    })
  }

  function handleLibraryAction() {
    const details = data?.details
    if (!details) return
    feedback.clear()
    startTransition(async () => {
      try {
        if (data?.library) {
          const next = details.seasons.find(season => seasonStatuses[season.seasonNumber] === "PLAN_TO_WATCH")
            ?? details.seasons.find(season => !seasonStatuses[season.seasonNumber])
          saveSeasons(unwrap(next
            ? await startViewing(data.library.id, next.seasonNumber)
            : await setShowStatus(data.library.id, WatchStatus.WATCHING)))
        }
        else {
          const result = unwrap(await addDramaFromTmdb({ tmdbId, title: details.title, originalTitle: null, posterPath: details.posterPath, releaseYear: details.releaseYear, country: fallback.country }, WatchStatus.PLAN_TO_WATCH))
          if (result.alreadyInLibrary) setNotice(alreadyInLibraryLabel(result.status))
          // Load the saved record: a restored or already-tracked title keeps its season progress.
          const res = await fetch(`/api/tmdb/show/${tmdbId}`)
          if (res.ok) {
            const json: ShowDetailsResponse = await res.json()
            setData(previous => previous ? { ...previous, library: json.library } : previous)
          } else setData(previous => previous ? { ...previous, library: { id: result.id, seasons: {} } } : previous)
        }
      } catch (error) { feedback.fail(handleLibraryAction, error) }
    })
  }

  const details = data?.details
  const watchingSeason = details?.seasons.find(season => seasonStatuses[season.seasonNumber] === "WATCHING")
  const nextSeason = details?.seasons.find(season => seasonStatuses[season.seasonNumber] === "PLAN_TO_WATCH")
    ?? details?.seasons.find(season => !seasonStatuses[season.seasonNumber])
  const seasonActionUnavailable = Boolean(data?.library && details?.seasons.length && (watchingSeason || !nextSeason))

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {React.cloneElement(trigger, { onClick: handleOpen })}
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-md"
        showCloseButton
      >
        <DialogHeader>
          <DialogTitle>{details?.title ?? fallback.title}</DialogTitle>
          <DialogDescription>
            {(details?.releaseYear ?? fallback.releaseYear) ?? "Unknown year"} ·{" "}
            {COUNTRY_LABELS[fallback.country]}
            {details?.tmdbShowStatus ? ` · ${details.tmdbShowStatus}` : ""}
          </DialogDescription>
        </DialogHeader>
        {feedback.message}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            Loading details…
          </div>
        )}

        {!loading && error && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Couldn&rsquo;t load details. <Button onClick={handleOpen} variant="outline" size="sm">Retry</Button>
          </p>
        )}

        {!loading && !error && details && (
          <div className="flex flex-col gap-4">
            <div className="flex gap-3">
              <div className="relative h-40 w-28 shrink-0 overflow-hidden rounded-lg bg-muted">
                {(details.posterPath ?? fallback.posterPath) ? (
                  <Image
                    src={`${TMDB_IMAGE_BASE_URL}/w185${details.posterPath ?? fallback.posterPath}`}
                    alt={details.title}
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
                {details.voteAverage > 0 && (
                  <p className="flex items-center gap-1 text-xs font-medium text-amber-300">
                    <StarIcon className="size-3.5" fill="currentColor" strokeWidth={0} />
                    TMDB score: {details.voteAverage.toFixed(1)} / 10
                  </p>
                )}
                {details.genres.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {details.genres.map((genre) => (
                      <Badge key={genre} variant="secondary" className="text-xs">
                        {genre}
                      </Badge>
                    ))}
                  </div>
                )}

              </div>
            </div>

            {details.overview && <p className="text-sm leading-relaxed text-muted-foreground">{details.overview}</p>}
            <Button disabled={pending || seasonActionUnavailable} onClick={handleLibraryAction}>
              {!data?.library ? "Add to library" : watchingSeason ? `Watching season ${watchingSeason.seasonNumber}` : nextSeason ? `Start season ${nextSeason.seasonNumber}` : details.seasons.length ? "Choose a season status below" : "Start watching"}
            </Button>
            {details.cast.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-foreground">Cast</h4>
                <p className="mt-1 text-xs text-muted-foreground">
                  {details.cast.join(", ")}
                </p>
              </div>
            )}

            <div>
              <h4 className="text-xs font-semibold text-foreground">Streaming · {details.watchRegion}</h4>
              {details.watchProviders === null ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Couldn&rsquo;t load streaming info ·{" "}
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-foreground disabled:opacity-50"
                    disabled={retryingProviders}
                    onClick={retryProviders}
                  >
                    {retryingProviders ? "Retrying…" : "Retry"}
                  </button>
                </p>
              ) : details.watchProviders.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {groupStreamingProviders(details.watchProviders).map((provider) => (
                    <div
                      key={provider.id}
                      className="flex items-center gap-1.5 rounded-full bg-muted py-0.5 pr-2.5 pl-0.5 text-xs text-foreground"
                    >
                      <div className="relative size-5 shrink-0 overflow-hidden rounded-full ring-1 ring-white/10">
                        {provider.logoPath ? (
                          <Image
                            src={`${TMDB_IMAGE_BASE_URL}/w45${provider.logoPath}`}
                            alt={provider.name}
                            fill
                            sizes="20px"
                            className="object-cover"
                          />
                        ) : null}
                      </div>
                      {provider.name}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-xs text-amber-400/90">
                  No streaming availability reported in {details.watchRegion}.
                </p>
              )}
            </div>

            {details.seasons.length > 0 && (
              <>
                <Separator />
                <div>
                  <h4 className="text-xs font-semibold text-foreground">
                    Seasons ({details.seasons.length})
                  </h4>

                  {!data?.library && (
                    <p className="mt-1 mb-2 text-xs text-muted-foreground">
                      Add this show to your list to track season progress.
                    </p>
                  )}

                  <p className="mt-1 text-xs text-muted-foreground">Choose a status for each season. New seasons stay unplanned.</p>
                  <div className="mt-2 flex flex-col gap-1.5">
                    {details.seasons.map((season) => {
                      return (
                        <div key={season.seasonNumber} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{season.name}</p>
                            <p className="text-xs text-muted-foreground">{season.episodeCount} episodes{season.airYear ? ` · ${season.airYear}` : ""}</p>
                          </div>
                          <select
                            aria-label={`Status for ${season.name}`}
                            value={seasonStatuses[season.seasonNumber] ?? "UNPLANNED"}
                            disabled={!data?.library || pending}
                            onChange={event => handleSeasonStatus(season.seasonNumber, event.target.value === "UNPLANNED" ? null : event.target.value as ViewingStatus)}
                            className="min-h-11 max-w-full rounded-md bg-muted px-2 text-sm"
                          >
                            <option value="UNPLANNED">Unplanned</option>
                            {VIEWING_STATUSES.map(status => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                          </select>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
