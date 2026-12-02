"use client"
import * as React from "react"
import type { Drama } from "@/generated/prisma/client"
import type { DramaSuggestion } from "@/lib/tmdb"
import { moveDramaToTopOfQueue, removeDrama, restoreDrama, setCompletionDate, replaceDramaMatch } from "@/app/actions"
import { ActionError, errorMessage, unwrap } from "@/lib/action-result"
import { showToast } from "@/components/toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type EditableDrama = Pick<Drama, "id" | "title" | "status" | "lastWatched">

/**
 * Queue priority, completion date, replace match and Remove. Renders its own
 * "Edit / remove" button unless `open` is controlled (the title page's hero
 * menu). `onReplaced` gets the new TMDB ID after Replace match.
 */
export function EditDramaDialog({ drama, open: controlledOpen, onOpenChange, showRemove = true, onReplaced }: {
  drama: EditableDrama
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showRemove?: boolean
  onReplaced?: (tmdbId: number) => void
}) {
  const [topOfQueue, setTopOfQueue] = React.useState(false)
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false)
  const controlled = controlledOpen !== undefined
  const open = controlled ? controlledOpen : uncontrolledOpen
  const setOpen = (next: boolean) => { if (!controlled) setUncontrolledOpen(next); onOpenChange?.(next) }
  const [date, setDate] = React.useState(drama.lastWatched?.toISOString().slice(0, 10) ?? "")
  const [query, setQuery] = React.useState("")
  const [results, setResults] = React.useState<DramaSuggestion[]>([])
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState("")
  const [removed, setRemoved] = React.useState(false)
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage("")
    try { await action() } catch (error) { setMessage(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    {!controlled && <Button variant="ghost" onClick={() => setOpen(true)}>Edit / remove</Button>}
    <DialogContent className="max-h-[85vh] overflow-y-auto" showCloseButton>
      <DialogHeader><DialogTitle>Edit {drama.title}</DialogTitle></DialogHeader>
      <fieldset disabled={busy} className="flex flex-col gap-3">
        {drama.status === "PLAN_TO_WATCH" && <>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={topOfQueue} onChange={e => setTopOfQueue(e.target.checked)} className="size-4 accent-violet-500" />
            Add to top of ‘Plan to Watch’ queue
          </label>
          <Button disabled={!topOfQueue} onClick={() => void run(async () => { unwrap(await moveDramaToTopOfQueue(drama.id)); setTopOfQueue(false); setMessage("Moved to top of queue.") })}>Save queue priority</Button>
        </>}
        <label className="text-sm">Completion date<Input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <Button onClick={() => void run(async () => { unwrap(await setCompletionDate(drama.id, date || null)); setMessage("Completion date saved.") })}>Save date</Button>
        <label className="text-sm">Find the correct TMDB match<Input value={query} onChange={e => setQuery(e.target.value)} /></label>
        <p className="text-sm text-muted-foreground">Replacing the match keeps your rating, like, status and watch history. Airing data resets for the new show.</p>
        <Button disabled={!query.trim()} onClick={() => void run(async () => { const res = await fetch(`/api/tmdb/search?q=${encodeURIComponent(query)}`); if (!res.ok) throw new ActionError("Couldn’t search TMDB. Please retry."); const data = await res.json(); setResults(data.results ?? data.suggestions ?? []); setMessage("Choose a match to replace this title.") })}>Search matches</Button>
        {results.map(result => <Button key={result.tmdbId} variant="outline" onClick={() => void run(async () => { unwrap(await replaceDramaMatch(drama.id, result)); setResults([]); setMessage("TMDB match replaced."); onReplaced?.(result.tmdbId) })}>{result.title} ({result.releaseYear ?? "Unknown year"})</Button>)}
        {showRemove && (removed ? <Button onClick={() => void run(async () => { unwrap(await restoreDrama(drama.id)); setRemoved(false); setMessage("Restored.") })}>Undo removal</Button> : <Button variant="destructive" onClick={() => void run(async () => { unwrap(await removeDrama(drama.id)); showToast({ message: `Removed “${drama.title}”.`, action: { label: "Undo", run: async () => { unwrap(await restoreDrama(drama.id)) } } }); setRemoved(true); setMessage("Removed. Restore anytime from Backup & recovery.") })}>Remove from library</Button>)}
      </fieldset>
      <p role="status" className="text-sm">{busy ? "Working…" : message}</p>
    </DialogContent>
  </Dialog>
}
