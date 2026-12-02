"use client"

import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import Image from "next/image"
import { CheckIcon, ClapperboardIcon, Loader2Icon, PlusIcon } from "lucide-react"

import { addDramaFromTmdb } from "@/app/actions"
import { unwrap } from "@/lib/action-result"
import { WatchStatus } from "@/generated/prisma/enums"
import { COUNTRY_LABELS, STATUS_LABELS } from "@/lib/labels"
import type { SearchResult } from "@/app/api/tmdb/search/route"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

const DEBOUNCE_MS = 350

export function QuickAddModal() {
  const feedback = useMutationFeedback()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [results, setResults] = React.useState<SearchResult[]>([])
  const [loading, setLoading] = React.useState(false)
  const [pendingId, setPendingId] = React.useState<number | null>(null)
  // Outcome of each add in this session: added, or found already in the library.
  const [outcomes, setOutcomes] = React.useState<Map<number, { added: true } | { added: false; status: WatchStatus }>>(new Map())

  const [searchError, setSearchError] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const generation = React.useRef(0)
  const request = React.useRef<AbortController | null>(null)
  const [topOfQueue, setTopOfQueue] = React.useState(false)

  React.useEffect(() => {
    const id = ++generation.current
    const controller = new AbortController()
    request.current = controller
    const trimmed = query.trim()
    let active = true
    const timer = setTimeout(() => {
      setResults([])
      setSearchError(false)
      if (!open || !trimmed) { setLoading(false); return }
      setLoading(true)
      fetch(`/api/tmdb/search?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then(res => { if (!res.ok) throw new Error("Search failed"); return res.json() })
        .then((data: { results: SearchResult[] }) => {
          if (active && generation.current === id) setResults(data.results)
        })
        .catch(() => {
          if (active && generation.current === id) setSearchError(true)
        })
        .finally(() => {
          if (active && generation.current === id) setLoading(false)
        })
    }, trimmed ? DEBOUNCE_MS : 0)
    return () => { active = false; controller.abort(); clearTimeout(timer) }
  }, [query, open, attempt])

  async function handleAdd(
    suggestion: SearchResult,
    status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.COMPLETED
  ) {
    setPendingId(suggestion.tmdbId)
    feedback.clear()
    try {
      const result = unwrap(await addDramaFromTmdb(suggestion, status, undefined, status === WatchStatus.PLAN_TO_WATCH && topOfQueue))
      setOutcomes((prev) => new Map(prev).set(suggestion.tmdbId, result.alreadyInLibrary ? { added: false, status: result.status } : { added: true }))
    } catch (error) {
      feedback.fail(() => handleAdd(suggestion, status), error)
    } finally {
      setPendingId(null)
    }
  }

  function handleOpenChange(next: boolean) {
    ++generation.current
    request.current?.abort()
    setOpen(next)
    if (!next) {
      setTopOfQueue(false)
      setLoading(false)
      setSearchError(false)
      feedback.clear()
      setQuery("")
      setResults([])
      setOutcomes(new Map())
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={
          <Button size="lg" className="gap-1.5">
            <PlusIcon data-icon="inline-start" />
            Add Drama
          </Button>
        }
      />
      <DialogContent className="max-h-[85vh] sm:max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle>Add a Drama</DialogTitle>
        </DialogHeader>
        {feedback.message}


        <Input
          autoFocus
          placeholder="Search TMDB by title…"
          value={query}
          onChange={(e) => { ++generation.current; request.current?.abort(); setResults([]); setQuery(e.target.value) }}
        />

        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={topOfQueue} disabled={pendingId !== null} onChange={e => setTopOfQueue(e.target.checked)} className="size-4 accent-violet-500" />
          Add to top of ‘Plan to Watch’ queue
        </label>
        {searchError && <div role="alert" className="text-sm text-destructive">Couldn’t search TMDB. <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Retry search</Button></div>}
        <div className="-mx-4 max-h-[55vh] overflow-y-auto px-4">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              Searching…
            </div>
          )}

          {!loading && !searchError && query.trim() && results.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No matches for &ldquo;{query.trim()}&rdquo;
            </p>
          )}

          <ul className="flex flex-col gap-2 py-2">
            {results.map((item) => {
              const outcome = outcomes.get(item.tmdbId)
              const libraryStatus = outcome && !outcome.added ? outcome.status : !outcome ? item.library?.status : undefined
              const isPending = pendingId === item.tmdbId

              return (
                <li
                  key={item.tmdbId}
                  className="flex items-center gap-3 rounded-lg bg-muted/40 p-2"
                >
                  <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded bg-muted">
                    {item.posterPath ? (
                      <Image
                        src={`${TMDB_IMAGE_BASE_URL}/w92${item.posterPath}`}
                        alt={item.title}
                        fill
                        sizes="44px"
                        className="object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-500">
                        <ClapperboardIcon className="size-4" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-semibold tracking-tight text-foreground">
                      {item.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.releaseYear ?? "Unknown year"} ·{" "}
                      {COUNTRY_LABELS[item.country]}
                    </p>
                  </div>

                  {libraryStatus ? (
                    <span className="shrink-0 pr-1 text-right text-xs font-medium text-muted-foreground">
                      In library · {STATUS_LABELS[libraryStatus]}
                    </span>
                  ) : outcome?.added ? (
                    <span className="flex items-center gap-1 pr-1 text-xs font-medium text-emerald-400">
                      <CheckIcon className="size-3.5" />
                      Added
                    </span>
                  ) : (
                    <div className="flex shrink-0 gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pendingId !== null}
                        onClick={() =>
                          handleAdd(item, WatchStatus.PLAN_TO_WATCH)
                        }
                      >
                        {isPending ? (
                          <Loader2Icon className="size-3.5 animate-spin" />
                        ) : (
                          "Watchlist"
                        )}
                      </Button>
                      <Button
                        size="sm"
                        disabled={pendingId !== null}
                        onClick={() => handleAdd(item, WatchStatus.COMPLETED)}
                      >
                        Watched
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}
