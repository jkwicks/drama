"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { completeSeason, deleteViewing, dropSeason, planSeason, startViewing, unplanSeason } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { VIEWING_STATUSES, isOpenStatus, type SeasonState, type ViewingStatus } from "@/lib/progress-rules"
import { STATUS_LABELS } from "@/lib/labels"
import { useMutationFeedback } from "@/components/mutation-feedback"

/**
 * A season's status for a library title, recorded in the watch history
 * (moved from the details pop-up; Phase 5.3 replaces it with season
 * actions). Clearing a finished season deletes its latest viewing, so it asks first.
 */
export function SeasonStatus({ dramaId, seasonNumber, name, current }: { dramaId: string; seasonNumber: number; name: string; current: SeasonState | null }) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [pending, startTransition] = React.useTransition()
  const [value, setValue] = React.useState<ViewingStatus | null>(current?.status ?? null)
  const [previous, setPrevious] = React.useState(current)
  if (current !== previous) { setPrevious(current); setValue(current?.status ?? null) }

  function choose(status: ViewingStatus | null) {
    if (status === null && current && !isOpenStatus(current.status) &&
      !window.confirm(`Remove the “${STATUS_LABELS[current.status]}” record for ${name} from your history?`)) return
    const before = value
    setValue(status)
    feedback.clear()
    startTransition(async () => {
      try {
        unwrap(await (status === "PLAN_TO_WATCH" ? planSeason(dramaId, seasonNumber)
          : status === "WATCHING" ? startViewing(dramaId, seasonNumber)
          : status === "COMPLETED" ? completeSeason(dramaId, seasonNumber)
          : status === "DROPPED" ? dropSeason(dramaId, seasonNumber)
          : current && !isOpenStatus(current.status) ? deleteViewing(current.viewingId)
          : unplanSeason(dramaId, seasonNumber)))
        router.refresh()
      } catch (error) {
        setValue(before)
        feedback.fail(() => choose(status), error)
      }
    })
  }

  return (
    <div className="flex flex-col gap-1">
      <select aria-label={`Status for ${name}`} value={value ?? "UNPLANNED"} disabled={pending}
        onChange={event => choose(event.target.value === "UNPLANNED" ? null : event.target.value as ViewingStatus)}
        className="min-h-11 w-full rounded-lg bg-surface-1 px-2 text-sm ring-1 ring-white/12 disabled:opacity-60">
        <option value="UNPLANNED">Unplanned</option>
        {VIEWING_STATUSES.map(status => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
      </select>
      {feedback.message}
    </div>
  )
}
