"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import {
  BookmarkPlusIcon,
  CheckIcon,
  ClapperboardIcon,
  HeartIcon,
  Loader2Icon,
} from "lucide-react"

import { addDramaFromTmdb, setDramaLiked } from "@/app/actions"
import { setShowStatus } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import type { CatalogItem } from "@/lib/catalog"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"
import { cn } from "@/lib/utils"
import { STATUS_LABELS, alreadyInLibraryLabel } from "@/lib/labels"

import { Button } from "@/components/ui/button"
import { ShowDetailsDialog } from "@/components/show-details-dialog"

const COUNTRY_ACCENT: Record<string, string> = {
  KR: "before:bg-violet-500",
  CN: "before:bg-rose-500",
  OTHER: "before:bg-slate-500",
}

type AddAction = "plan" | "watched" | "watchedLiked"

// `liked` is omitted for "Plan to Watch" so planning a rewatch keeps your like.
const ACTION_STATE: Record<
  AddAction,
  { status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.COMPLETED; liked?: boolean }
> = {
  plan: { status: WatchStatus.PLAN_TO_WATCH },
  watched: { status: WatchStatus.COMPLETED, liked: false },
  watchedLiked: { status: WatchStatus.COMPLETED, liked: true },
}

const ACTION_LABEL: Record<AddAction, string> = {
  plan: "Plan to Watch",
  watched: "Watched",
  watchedLiked: "Watched & liked",
}

/** Statuses these add buttons can't represent: the card shows a badge instead. */
const BADGE_STATUSES = new Set<WatchStatus>([WatchStatus.WATCHING, WatchStatus.DROPPED])

function actionFromLibrary(library: CatalogItem["library"]): AddAction | null {
  if (!library) return null
  if (library.status === WatchStatus.COMPLETED) return library.liked ? "watchedLiked" : "watched"
  if (library.status === WatchStatus.PLAN_TO_WATCH) return "plan"
  return null
}

export function CatalogCard({ item }: { item: CatalogItem }) {
  const feedback = useMutationFeedback()
  const [dramaId, setDramaId] = React.useState<string | null>(item.library?.id ?? null)
  const [activeAction, setActiveAction] = React.useState<AddAction | null>(
    actionFromLibrary(item.library),
  )
  const [pendingAction, setPendingAction] = React.useState<AddAction | null>(null)
  const [imageFailed, setImageFailed] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [libraryStatus, setLibraryStatus] = React.useState<WatchStatus | null>(item.library?.status ?? null)

  async function handleToggle(action: AddAction) {
    if (pendingAction || activeAction === action) return
    setPendingAction(action)
    const { status, liked } = ACTION_STATE[action]
    feedback.clear()
    try {
      if (dramaId) {
        unwrap(await setShowStatus(dramaId, status))
        if (liked !== undefined) unwrap(await setDramaLiked(dramaId, liked))
      } else {
        const result = unwrap(await addDramaFromTmdb(
          {
            tmdbId: item.tmdbId,
            title: item.title,
            originalTitle: item.originalTitle,
            posterPath: item.posterPath,
            releaseYear: item.releaseYear,
            country: item.country,
          },
          status,
          liked,
        ))
        setDramaId(result.id)
        if (result.alreadyInLibrary) {
          // Added elsewhere since this page loaded; nothing was changed.
          setLibraryStatus(result.status)
          if (!BADGE_STATUSES.has(result.status)) setNotice(alreadyInLibraryLabel(result.status))
          return
        }
      }
      setActiveAction(action)
      setLibraryStatus(status)
    } catch (error) {
      feedback.fail(() => handleToggle(action), error)
    } finally {
      setPendingAction(null)
    }
  }

  const posterSrc =
    !imageFailed && item.posterPath
      ? `${TMDB_IMAGE_BASE_URL}/w342${item.posterPath}`
      : null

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
        {notice && <p role="status" className="text-xs font-medium text-muted-foreground">{notice}</p>}

        <div>
          <h3 className="line-clamp-2 min-h-[2.5em] text-sm leading-tight font-semibold tracking-tight text-foreground">
            {item.title}
          </h3>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">
            {item.releaseYear ?? "—"}
          </p>
        </div>

        {item.providers === null ? (
          <p className="text-xs font-medium text-muted-foreground">
            Availability unknown
          </p>
        ) : item.services.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-1"
            title={item.services.map((s) => s.label).join(", ")}
          >
            {item.services.map((service) => {
              const provider = item.providers?.find((p) =>
                service.providerIds.includes(p.id),
              )
              return (
                <div
                  key={service.key}
                  className="relative size-5 shrink-0 overflow-hidden rounded ring-1 ring-white/10"
                >
                  {provider?.logoPath ? (
                    <Image
                      src={`${TMDB_IMAGE_BASE_URL}/w45${provider.logoPath}`}
                      alt={service.label}
                      fill
                      sizes="20px"
                      className="object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-muted text-[8px] text-muted-foreground">
                      {service.label.slice(0, 1)}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="text-xs font-medium text-amber-400/90">
            Not on your services
          </p>
        )}

        {libraryStatus && BADGE_STATUSES.has(libraryStatus) ? (
          <div className="mt-auto pt-1">
            <span
              className={cn(
                "flex h-8 items-center justify-center rounded-md border text-xs font-medium",
                libraryStatus === WatchStatus.WATCHING
                  ? "border-sky-400/60 bg-sky-500/10 text-sky-300"
                  : "border-white/15 bg-muted/40 text-muted-foreground",
              )}
              title="Change this title's status from your Library"
            >
              {STATUS_LABELS[libraryStatus]}
            </span>
          </div>
        ) : (
          <div className="mt-auto flex gap-1.5 pt-1">
            <Button
              size="icon-sm"
              variant="outline"
              className={cn(
                "flex-1",
                activeAction === "plan" && "border-violet-400 bg-violet-500/15 text-violet-300",
              )}
              disabled={pendingAction !== null}
              aria-pressed={activeAction === "plan"}
              aria-label={ACTION_LABEL.plan}
              title={ACTION_LABEL.plan}
              onClick={() => handleToggle("plan")}
            >
              {pendingAction === "plan" ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <BookmarkPlusIcon className="size-3.5" />
              )}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              className={cn(
                "flex-1 text-emerald-400",
                activeAction === "watched" && "border-emerald-400 bg-emerald-500/15",
              )}
              disabled={pendingAction !== null}
              aria-pressed={activeAction === "watched"}
              aria-label={ACTION_LABEL.watched}
              title={ACTION_LABEL.watched}
              onClick={() => handleToggle("watched")}
            >
              {pendingAction === "watched" ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <CheckIcon className="size-3.5" />
              )}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              className={cn(
                "flex-1 text-rose-400",
                activeAction === "watchedLiked" && "border-rose-400 bg-rose-500/15",
              )}
              disabled={pendingAction !== null}
              aria-pressed={activeAction === "watchedLiked"}
              aria-label={ACTION_LABEL.watchedLiked}
              title={ACTION_LABEL.watchedLiked}
              onClick={() => handleToggle("watchedLiked")}
            >
              {pendingAction === "watchedLiked" ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <HeartIcon
                  className="size-3.5"
                  fill={activeAction === "watchedLiked" ? "currentColor" : "none"}
                  strokeWidth={activeAction === "watchedLiked" ? 0 : 1.75}
                />
              )}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
