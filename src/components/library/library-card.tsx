"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Menu } from "@base-ui/react/menu"
import { CheckIcon, EllipsisVerticalIcon, GripVerticalIcon } from "lucide-react"
import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core"
import { moveDramaToTopOfQueue } from "@/app/actions/library"
import { setShowStatus, startViewing } from "@/app/actions/progress"
import { errorMessage, unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { STATUS_LABELS } from "@/lib/labels"
import { estimateCompletion } from "@/lib/airing-estimate"
import { formatDateOnly } from "@/lib/date"
import { seasonBadges } from "@/lib/progress-rules"
import type { LibraryDrama } from "@/lib/library-drama"
import { PosterCard } from "@/components/media/poster-card"
import { EpisodeTracker } from "@/components/tracking/episode-tracker"
import { SetEpisodeDialog } from "@/components/tracking/set-episode-dialog"
import { EditDramaDialog } from "@/components/edit-drama-dialog"
import { showToast } from "@/components/toast"

const STATUS_ORDER = [WatchStatus.PLAN_TO_WATCH, WatchStatus.WATCHING, WatchStatus.COMPLETED, WatchStatus.DROPPED] as const
const itemClass = "flex min-h-11 cursor-default items-center gap-2 rounded-lg px-3 text-sm outline-none select-none data-highlighted:bg-surface-3"

export interface DragHandle {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  ref: (node: HTMLButtonElement | null) => void
}

function ReorderHandle({ title, attributes, listeners, handleRef }: { title: string; attributes: DraggableAttributes; listeners: DraggableSyntheticListeners; handleRef: DragHandle["ref"] }) {
  return (
    <button type="button" ref={handleRef} {...attributes} {...listeners} aria-label={`Reorder ${title}`}
      className="absolute top-2 right-2 z-[2] flex size-11 cursor-grab touch-none items-center justify-center rounded-full bg-surface-0/85 text-foreground ring-1 ring-white/20 focus-visible:ring-2 focus-visible:ring-ring">
      <GripVerticalIcon className="size-5" />
    </button>
  )
}

function meta(drama: LibraryDrama): string | undefined {
  if (drama.status === WatchStatus.WATCHING) {
    const parts: string[] = []
    const estimate = estimateCompletion(drama)
    if (estimate) parts.push(estimate.label)
    return parts.join(". ") || undefined
  }
  const badges = seasonBadges(drama.viewings, drama.status)
    .map(([n, s]) => `S${n} ${s === "COMPLETED" ? "watched" : s === "PLAN_TO_WATCH" ? "planned" : s === "WATCHING" ? "watching" : "dropped"}`)
  if (drama.lastWatched) badges.unshift(`Completed ${formatDateOnly(drama.lastWatched)}`)
  return badges.join(". ") || undefined
}

/**
 * A Library card (Phase 4.6): PosterCard with your services, status and like,
 * plus a "⋯" menu: status, then Set episode… (Watching), Start rewatch
 * (Completed), Move to top of queue (Plan to Watch), History and
 * Edit / remove (Phase 5.2). Watching cards have "+1 Ep" (Phase 5.1).
 * In reorder mode the menu becomes a drag handle.
 */
export function LibraryCard({ drama, dragHandle }: { drama: LibraryDrama; dragHandle?: DragHandle }) {
  const router = useRouter()
  const [editing, setEditing] = React.useState(false)
  const [settingEpisode, setSettingEpisode] = React.useState(false)
  const [pending, startTransition] = React.useTransition()
  const [status, setStatus] = React.useState(drama.status)
  const [previous, setPrevious] = React.useState(drama.status)
  if (drama.status !== previous) { setPrevious(drama.status); setStatus(drama.status) }

  function run(label: string, action: () => Promise<unknown>, optimistic?: WatchStatus) {
    const before = status
    if (optimistic) setStatus(optimistic)
    startTransition(async () => {
      try { await action(); router.refresh() }
      catch (error) {
        setStatus(before)
        showToast({ message: `${label}: ${errorMessage(error)}`, action: { label: "Retry", run: () => run(label, action, optimistic) } })
      }
    })
  }

  const overlay = dragHandle ? (
    <ReorderHandle title={drama.title} attributes={dragHandle.attributes} listeners={dragHandle.listeners} handleRef={dragHandle.ref} />
  ) : (
    <Menu.Root>
      <Menu.Trigger aria-label={`Actions for ${drama.title}`} disabled={pending}
        className="absolute top-1 right-1 z-[2] flex size-11 items-center justify-center rounded-full text-white">
        <span className="flex size-8 items-center justify-center rounded-full bg-surface-0/80 ring-1 ring-white/15 backdrop-blur-sm"><EllipsisVerticalIcon className="size-4" /></span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="end" className="z-50 outline-none">
          <Menu.Popup className="min-w-56 origin-(--transform-origin) rounded-xl bg-surface-2 p-1 shadow-lg ring-1 ring-white/10 outline-none transition-[scale,opacity] duration-(--dur-fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <Menu.Group>
              <Menu.GroupLabel className="px-3 pt-2 pb-1 text-xs text-muted-foreground">Status</Menu.GroupLabel>
              {STATUS_ORDER.map(s => (
                <Menu.Item key={s} className={itemClass} onClick={() => s !== status && run("Couldn’t change the status", async () => unwrap(await setShowStatus(drama.id, s)), s)}>
                  <CheckIcon className={`size-4 ${s === status ? "" : "invisible"}`} aria-hidden="true" />{STATUS_LABELS[s]}
                </Menu.Item>
              ))}
            </Menu.Group>
            <Menu.Separator className="mx-2 my-1 h-px bg-white/10" />
            {status === WatchStatus.WATCHING && drama.tracker?.viewingId && (
              <Menu.Item className={itemClass} onClick={() => setSettingEpisode(true)}>Set episode…</Menu.Item>
            )}
            {status === WatchStatus.COMPLETED && (
              <Menu.Item className={itemClass} onClick={() => run("Couldn’t start a rewatch", async () => {
                unwrap(await startViewing(drama.id, 1))
                showToast({ message: `Started a rewatch of “${drama.title}”.` })
              }, WatchStatus.WATCHING)}>Start rewatch</Menu.Item>
            )}
            {status === WatchStatus.PLAN_TO_WATCH && (
              <Menu.Item className={itemClass} onClick={() => run("Couldn’t move it", async () => unwrap(await moveDramaToTopOfQueue(drama.id)))}>Move to top of queue</Menu.Item>
            )}
            {drama.tmdbId && (
              <Menu.Item className={itemClass} render={<Link href={`/title/${drama.tmdbId}#history`} />}>History</Menu.Item>
            )}
            <Menu.Item className={itemClass} onClick={() => setEditing(true)}>Edit / remove</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )

  // A title with no TMDB match has no title page: tapping it opens Edit (replace match, remove).
  const noMatch = !drama.tmdbId && !dragHandle ? (
    <button type="button" onClick={() => setEditing(true)} aria-label={`${drama.title}: no TMDB match. Edit or replace match`} className="absolute inset-0 z-[2]" />
  ) : null

  return (
    <>
      <PosterCard href={drama.tmdbId ? `/title/${drama.tmdbId}` : "/library"} title={drama.title} year={drama.releaseYear}
        posterPath={drama.posterPath} country={drama.country} services={drama.services} status={status} liked={drama.liked}
        meta={meta(drama)} overlay={<>{noMatch}{overlay}</>}>
        {drama.tracker && status === WatchStatus.WATCHING && !dragHandle && <EpisodeTracker tracker={drama.tracker} title={drama.title} layout="stack" />}
      </PosterCard>
      <EditDramaDialog drama={drama} open={editing} onOpenChange={setEditing} onReplaced={() => router.refresh()} />
      {drama.tracker && <SetEpisodeDialog tracker={drama.tracker} title={drama.title} open={settingEpisode} onOpenChange={setSettingEpisode} />}
    </>
  )
}
