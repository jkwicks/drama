"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { setWatchedThrough } from "@/app/actions/progress"
import { errorMessage, unwrap } from "@/lib/action-result"
import type { EpisodeTracker } from "@/lib/progress-rules"
import { showToast } from "@/components/toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

/**
 * "Set episode…" (Phase 5.2): catch up a season you've been watching
 * elsewhere. Episodes filled in this way have no date. The last episode
 * completes the season. It only moves forward: Undo and History remove episodes.
 */
export function SetEpisodeDialog({ tracker, title, open, onOpenChange }: {
  tracker: EpisodeTracker
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [value, setValue] = React.useState(String(tracker.lastEpisode || ""))
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [opened, setOpened] = React.useState(open)
  if (open !== opened) { setOpened(open); if (open) { setValue(String(tracker.lastEpisode || "")); setError("") } }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const watched = Number(value)
    if (!tracker.viewingId || !Number.isInteger(watched) || watched < 1) { setError("Enter an episode number."); return }
    setBusy(true); setError("")
    try {
      const result = unwrap(await setWatchedThrough(tracker.viewingId, watched))
      onOpenChange(false)
      router.refresh()
      showToast({ message: result.viewing.status === "COMPLETED"
        ? `Season ${tracker.seasonNumber} complete · ${title}`
        : `Watched up to S${tracker.seasonNumber} E${watched} · ${title}` })
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Set episode</DialogTitle>
          <DialogDescription>{title}, season {tracker.seasonNumber}. Episodes you fill in here are recorded without a date.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Watched up to episode
            <Input type="number" inputMode="numeric" min={Math.max(1, tracker.lastEpisode)} max={tracker.episodeCount ?? undefined} required autoFocus
              value={value} onChange={event => setValue(event.target.value)} aria-describedby="set-episode-hint" />
          </label>
          <p id="set-episode-hint" className="text-xs text-muted-foreground">
            {tracker.episodeCount ? `Of ${tracker.episodeCount}. Episode ${tracker.episodeCount} completes the season.` : "TMDB hasn’t announced how many episodes there are."}
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
