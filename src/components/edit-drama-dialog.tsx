"use client"
import * as React from "react"
import type { Drama } from "@/generated/prisma/client"
import { moveDramaToTopOfQueue, removeDrama, restoreDrama } from "@/app/actions/library"
import { replaceDramaMatch } from "@/app/actions/sync"
import { searchMatches, type MatchCandidate } from "@/app/actions/matches"
import { errorMessage, unwrap } from "@/lib/action-result"
import { firstLine } from "@/lib/text"
import { showToast } from "@/components/toast"
import { ResultRow } from "@/components/search/result-row"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type EditableDrama = Pick<Drama, "id" | "title" | "status"> &
  Partial<Pick<Drama, "tmdbId" | "originalTitle" | "posterPath" | "releaseYear" | "country" | "originCountry" | "overview">>

/**
 * Queue priority, replace match and Remove. Dates are edited in the title
 * page's History section (Phase 5.4). Renders its own "Edit / remove"
 * button unless `open` is controlled (the title page's hero menu).
 * `onReplaced` gets the new TMDB ID after Replace match.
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
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl" showCloseButton>
      <DialogHeader><DialogTitle>Edit {drama.title}</DialogTitle></DialogHeader>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        {drama.status === "PLAN_TO_WATCH" && <>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={topOfQueue} onChange={e => setTopOfQueue(e.target.checked)} className="size-4 accent-violet-500" />
            Add to top of ‘Plan to Watch’ queue
          </label>
          <Button disabled={!topOfQueue} onClick={() => void run(async () => { unwrap(await moveDramaToTopOfQueue(drama.id)); setTopOfQueue(false); setMessage("Moved to top of queue.") })}>Save queue priority</Button>
        </>}
        <ReplaceMatch drama={drama} run={run} onReplaced={tmdbId => { setMessage("TMDB match replaced."); onReplaced?.(tmdbId) }} />
        {showRemove && (removed ? <Button onClick={() => void run(async () => { unwrap(await restoreDrama(drama.id)); setRemoved(false); setMessage("Restored.") })}>Undo removal</Button> : <Button variant="destructive" onClick={() => void run(async () => { unwrap(await removeDrama(drama.id)); showToast({ message: `Removed “${drama.title}”.`, action: { label: "Undo", run: async () => { unwrap(await restoreDrama(drama.id)) } } }); setRemoved(true); setMessage("Removed. Restore anytime from Backup & recovery.") })}>Remove from library</Button>)}
      </fieldset>
      <p role="status" className="text-sm">{busy ? "Working…" : message}</p>
    </DialogContent>
  </Dialog>
}

/**
 * Replace match (Phase 5.6): your current match at the top, then TMDB
 * candidates in the same rows as Search (poster, year, country, original
 * title, a line of synopsis), so similar titles can be told apart.
 */
function ReplaceMatch({ drama, run, onReplaced }: { drama: EditableDrama; run: (action: () => Promise<void>) => Promise<void>; onReplaced: (tmdbId: number) => void }) {
  const [query, setQuery] = React.useState(drama.title)
  const [results, setResults] = React.useState<MatchCandidate[] | null>(null)
  const search = (event?: React.FormEvent) => {
    event?.preventDefault()
    void run(async () => { setResults(unwrap(await searchMatches(query))) })
  }
  return (
    <section aria-labelledby="replace-match" className="flex min-w-0 flex-col gap-2 border-t border-white/8 pt-3">
      <h3 id="replace-match" className="text-sm font-semibold">Replace TMDB match</h3>
      <p className="text-sm text-muted-foreground">Replacing the match keeps your rating, like, status and watch history. Airing data resets for the new show.</p>
      <ResultRow label="Current match" title={drama.title} originalTitle={drama.originalTitle && drama.originalTitle !== drama.title ? drama.originalTitle : null}
        posterPath={drama.posterPath ?? null} releaseYear={drama.releaseYear ?? null} country={drama.country ?? "OTHER"}
        originCountry={drama.originCountry ?? null} synopsis={drama.tmdbId ? firstLine(drama.overview ?? null) : "No TMDB match"} />
      <form onSubmit={search} className="flex gap-2">
        <Input aria-label="Search TMDB for the correct match" value={query} onChange={e => setQuery(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!query.trim()}>Search</Button>
      </form>
      {results && (results.length ? (
        <ul aria-label="Candidates" className="flex flex-col gap-1">
          {results.map(r => {
            const current = r.tmdbId === drama.tmdbId
            return (
              <li key={r.tmdbId}>
                <ResultRow title={r.title} originalTitle={r.originalTitle} posterPath={r.posterPath} releaseYear={r.releaseYear}
                  country={r.country} originCountry={r.originCountry} synopsis={firstLine(r.overview)}>
                  {current ? <p className="text-xs text-muted-foreground">This is the current match.</p>
                    : r.inLibrary ? <p className="text-xs text-muted-foreground">Already in your library as another title.</p>
                    : <Button size="sm" variant="outline" onClick={() => void run(async () => {
                        unwrap(await replaceDramaMatch(drama.id, { tmdbId: r.tmdbId, title: r.title, originalTitle: r.originalTitle, posterPath: r.posterPath, releaseYear: r.releaseYear, country: r.country }))
                        setResults(null)
                        onReplaced(r.tmdbId)
                      })}>Use this match</Button>}
                </ResultRow>
              </li>
            )
          })}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No TMDB shows match &ldquo;{query}&rdquo;. Try the original title.</p>)}
    </section>
  )
}
