"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Menu } from "@base-ui/react/menu"
import { EllipsisIcon } from "lucide-react"
import { completeSeason, dropSeason, planSeason, startViewing, unplanSeason } from "@/app/actions/progress"
import { errorMessage, unwrap, type ActionResult } from "@/lib/action-result"
import type { ViewingStatus } from "@/lib/progress-rules"
import { cn } from "@/lib/utils"
import { showToast } from "@/components/toast"

type SeasonAction = "start" | "plan" | "unplan" | "complete" | "drop" | "rewatch" | "planRewatch"

const LABELS: Record<SeasonAction, string> = {
  start: "Start", plan: "Plan", unplan: "Remove from plan", complete: "Complete", drop: "Drop", rewatch: "Rewatch", planRewatch: "Plan a rewatch",
}

/** The main action, then the menu's, for each state ("none" = never watched or planned). */
const ACTIONS: Record<ViewingStatus | "none", [SeasonAction, SeasonAction[]]> = {
  none: ["start", ["plan", "complete"]],
  PLAN_TO_WATCH: ["start", ["complete", "unplan"]],
  WATCHING: ["complete", ["plan", "drop"]],
  COMPLETED: ["rewatch", ["planRewatch"]],
  DROPPED: ["start", ["complete", "plan"]],
}

const STATE_LABELS: Record<ViewingStatus | "none", string> = {
  none: "Not started", PLAN_TO_WATCH: "Planned", WATCHING: "Watching", COMPLETED: "Completed", DROPPED: "Dropped",
}
const STATE_TONE: Record<ViewingStatus | "none", string> = {
  none: "text-muted-foreground", PLAN_TO_WATCH: "text-foreground", WATCHING: "text-primary", COMPLETED: "text-emerald-400", DROPPED: "text-muted-foreground",
}

export interface SeasonProgress {
  status: ViewingStatus | null
  /** Highest episode watched in the season's latest viewing. */
  lastEpisode: number
  episodeCount: number | null
  isRewatch: boolean
}

/**
 * A season's status, progress ("Watching · E7 / 16") and actions on the
 * title page (Phase 5.3): one main button for the likely next step, the
 * rest in a menu. Start, Plan, Complete, Drop and Rewatch call the Phase 3
 * season actions. Deleting a viewing is in the History section.
 */
export function SeasonStatus({ dramaId, seasonNumber, name, progress }: { dramaId: string; seasonNumber: number; name: string; progress: SeasonProgress }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const state = progress.status ?? "none"
  const [main, more] = ACTIONS[state]

  function run(action: SeasonAction) {
    const call: () => Promise<ActionResult<unknown>> = {
      start: () => startViewing(dramaId, seasonNumber),
      rewatch: () => startViewing(dramaId, seasonNumber),
      plan: () => planSeason(dramaId, seasonNumber),
      planRewatch: () => planSeason(dramaId, seasonNumber),
      unplan: () => unplanSeason(dramaId, seasonNumber),
      complete: () => completeSeason(dramaId, seasonNumber),
      drop: () => dropSeason(dramaId, seasonNumber),
    }[action]
    startTransition(async () => {
      try {
        unwrap(await call())
        router.refresh()
      } catch (error) {
        showToast({ message: `${name}: ${errorMessage(error)}`, action: { label: "Retry", run: () => run(action) } })
      }
    })
  }

  const episodes = progress.lastEpisode > 0 && state !== "COMPLETED"
    ? ` · E${progress.lastEpisode}${progress.episodeCount ? ` / ${progress.episodeCount}` : ""}` : ""
  return (
    <div className="flex flex-col gap-1.5">
      <p className={cn("text-xs font-medium tabular-nums", STATE_TONE[state])}>
        {STATE_LABELS[state]}{progress.isRewatch && state !== "none" ? " (rewatch)" : ""}{episodes}
      </p>
      <div className="flex gap-1">
        <button type="button" disabled={pending} onClick={() => run(main)} aria-label={`${LABELS[main]} ${name}`}
          className={cn("flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-sm font-medium ring-1 transition-colors duration-(--dur-fast) disabled:opacity-60",
            main === "start" || main === "complete" ? "bg-primary/15 text-foreground ring-primary/60 hover:bg-primary/25" : "ring-white/12 hover:bg-muted")}>
          {pending ? "Saving…" : LABELS[main]}
        </button>
        <Menu.Root>
          <Menu.Trigger aria-label={`More actions for ${name}`} disabled={pending}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg ring-1 ring-white/12 hover:bg-muted data-popup-open:bg-muted disabled:opacity-60">
            <EllipsisIcon className="size-4" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner sideOffset={4} align="end" className="z-50 outline-none">
              <Menu.Popup className="min-w-44 origin-(--transform-origin) rounded-xl bg-surface-2 p-1 shadow-lg ring-1 ring-white/10 outline-none transition-[scale,opacity] duration-(--dur-fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
                {more.map(action => (
                  <Menu.Item key={action} onClick={() => run(action)}
                    className={cn("flex min-h-11 cursor-default items-center rounded-lg px-3 text-sm outline-none select-none data-highlighted:bg-surface-3", action === "drop" && "text-destructive")}>
                    {LABELS[action]}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </div>
  )
}
