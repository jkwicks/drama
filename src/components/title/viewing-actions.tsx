"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Menu } from "@base-ui/react/menu"
import { EllipsisVerticalIcon } from "lucide-react"
import { deleteViewing, editViewing, startViewing } from "@/app/actions/progress"
import { errorMessage, unwrap } from "@/lib/action-result"
import { isOpenStatus, type ViewingStatus } from "@/lib/progress-rules"
import { localDateString } from "@/lib/date"
import { showToast } from "@/components/toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

interface ViewingRow {
  id: string
  seasonNumber: number
  status: ViewingStatus
  episodes: number
  /** "YYYY-MM-DD" or null. */
  startedAt: string | null
  finishedAt: string | null
  approximate: boolean
}

const itemClass = "flex min-h-11 cursor-default items-center rounded-lg px-3 text-sm outline-none select-none data-highlighted:bg-surface-3"

/** A History row's "⋯" menu: Edit dates, Rewatch this season, Delete (Phase 5.4). */
export function ViewingActions({ dramaId, title, viewing, canRewatch }: { dramaId: string; title: string; viewing: ViewingRow; canRewatch: boolean }) {
  const router = useRouter()
  const [editing, setEditing] = React.useState(false)
  const [pending, startTransition] = React.useTransition()
  const season = `Season ${viewing.seasonNumber}`

  function run(action: () => Promise<void>, failure: string) {
    startTransition(async () => {
      try { await action(); router.refresh() }
      catch (error) { showToast({ message: `${failure}: ${errorMessage(error)}` }) }
    })
  }

  function remove() {
    const what = viewing.episodes ? `${viewing.episodes} episode${viewing.episodes === 1 ? "" : "s"} and their dates` : "this record"
    if (!window.confirm(`Delete this viewing of ${season} of “${title}”? This removes ${what} from your history and can’t be undone.`)) return
    run(async () => { unwrap(await deleteViewing(viewing.id)); showToast({ message: `Deleted a viewing of ${season}.` }) }, "Couldn’t delete it")
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger aria-label={`Actions for this viewing of ${season}`} disabled={pending}
          className="mt-1.5 mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted disabled:opacity-50">
          <EllipsisVerticalIcon className="size-4" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={4} align="end" className="z-50 outline-none">
            <Menu.Popup className="min-w-48 origin-(--transform-origin) rounded-xl bg-surface-2 p-1 shadow-lg ring-1 ring-white/10 outline-none transition-[scale,opacity] duration-(--dur-fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
              <Menu.Item className={itemClass} onClick={() => setEditing(true)}>Edit dates</Menu.Item>
              {canRewatch && (
                <Menu.Item className={itemClass} onClick={() => run(async () => {
                  unwrap(await startViewing(dramaId, viewing.seasonNumber))
                  showToast({ message: `Started a rewatch of ${season}.` })
                }, "Couldn’t start a rewatch")}>Rewatch {season}</Menu.Item>
              )}
              <Menu.Separator className="mx-2 my-1 h-px bg-white/10" />
              <Menu.Item className={`${itemClass} text-destructive`} onClick={remove}>Delete viewing…</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <EditDatesDialog viewing={viewing} season={season} open={editing} onOpenChange={setEditing} />
    </>
  )
}

/** Start and finish dates. Saving makes approximate dates exact. Open viewings have no finish date. */
function EditDatesDialog({ viewing, season, open, onOpenChange }: { viewing: ViewingRow; season: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const [startedAt, setStartedAt] = React.useState(viewing.startedAt ?? "")
  const [finishedAt, setFinishedAt] = React.useState(viewing.finishedAt ?? "")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [opened, setOpened] = React.useState(open)
  if (open !== opened) {
    setOpened(open)
    if (open) { setStartedAt(viewing.startedAt ?? ""); setFinishedAt(viewing.finishedAt ?? ""); setError("") }
  }
  const closed = !isOpenStatus(viewing.status)
  const today = localDateString()

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (startedAt && finishedAt && finishedAt < startedAt) { setError("The finish date is before the start date."); return }
    setBusy(true); setError("")
    try {
      unwrap(await editViewing(viewing.id, { startedAt: startedAt || null, ...(closed && { finishedAt: finishedAt || null }) }))
      onOpenChange(false)
      router.refresh()
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit dates</DialogTitle>
          <DialogDescription>
            {season}.{viewing.approximate ? " These dates were estimated (shown as month and year). Saving makes them exact." : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Started
            <Input type="date" value={startedAt} max={finishedAt || today} onChange={event => setStartedAt(event.target.value)} />
          </label>
          {closed && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {viewing.status === "DROPPED" ? "Dropped" : "Finished"}
              <Input type="date" value={finishedAt} min={startedAt || undefined} max={today} onChange={event => setFinishedAt(event.target.value)} />
            </label>
          )}
          <p className="text-xs text-muted-foreground">Leave a date empty if you don’t know it.</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save dates"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
