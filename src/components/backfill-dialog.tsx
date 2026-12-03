"use client"

import * as React from "react"
import Image from "next/image"
import {
  CheckIcon,
  ClapperboardIcon,
  Loader2Icon,
} from "lucide-react"

import { bulkCommitBackfill } from "@/app/actions/library"
import { errorMessage, unwrap } from "@/lib/action-result"
import { COUNTRY_LABELS } from "@/lib/labels"
import { searchBackfillCandidates, type BackfillCandidate as SearchResult } from "@/app/actions/matches"
import { TMDB_IMAGE_BASE_URL } from "@/lib/tmdb-image"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { MonthYearSelect } from "@/components/month-year-select"

const DEBOUNCE_MS = 350
const PASTE_BATCH_SIZE = 4

const ALREADY_IN_LIBRARY = "Already in library: edit its date from the card"

/** Searches TMDB for several titles in one request; a failed title rejects only its own promise. */
function searchTmdbAll(queries: string[]): Promise<SearchResult[]>[] {
  const all = searchBackfillCandidates(queries).then(unwrap)
  return queries.map((_, i) => all.then(results => results[i] ?? Promise.reject(new Error("TMDB search failed"))))
}

function searchTmdb(query: string): Promise<SearchResult[]> {
  return searchTmdbAll([query])[0]
}

function CandidateRow({
  item,
  selected,
  onSelect,
}: {
  item: SearchResult
  selected: boolean
  onSelect: () => void
}) {
  return (
    <li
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
        <p className="truncate text-sm font-medium text-foreground">
          {item.title}
        </p>
        <p className="text-xs text-muted-foreground">
          {item.releaseYear ?? "Unknown year"} · {COUNTRY_LABELS[item.country]}
        </p>
      </div>

      {item.library ? (
        <span className="max-w-32 shrink-0 text-right text-xs text-muted-foreground">{ALREADY_IN_LIBRARY}</span>
      ) : (
        <Button
          size="sm"
          variant={selected ? "default" : "outline"}
          onClick={onSelect}
          className="shrink-0"
        >
          {selected ? "Selected" : "Select"}
        </Button>
      )}
    </li>
  )
}

function SearchTab() {
  const [searchError, setSearchError] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const [query, setQuery] = React.useState("")
  const [results, setResults] = React.useState<SearchResult[]>([])
  const [loading, setLoading] = React.useState(false)
  // Titles found already in the library when confirming; nothing was changed.
  const [skippedIds, setSkippedIds] = React.useState<Set<number>>(new Set())
  const [activeId, setActiveId] = React.useState<number | null>(null)
  const [month, setMonth] = React.useState<number | null>(null)
  const [year, setYear] = React.useState<number | null>(null)
  const [pendingId, setPendingId] = React.useState<number | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [addedIds, setAddedIds] = React.useState<Set<number>>(new Set())

  React.useEffect(() => {
    const trimmed = query.trim()
    let active = true
    const timer = setTimeout(() => {
      setResults([])
      setSearchError(false)
      if (!trimmed) { setLoading(false); return }
      setLoading(true)
      searchTmdb(trimmed)
        .then(results => { if (active) setResults(results) })
        .catch(() => { if (active) setSearchError(true) })
        .finally(() => { if (active) setLoading(false) })
    }, trimmed ? DEBOUNCE_MS : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [query, attempt])

  async function handleConfirm(item: SearchResult) {
    setPendingId(item.tmdbId)
    setError(null)
    try {
      const id = String(item.tmdbId)
      const result = unwrap(await bulkCommitBackfill([{ id, suggestion: item, month, year }]))
      if (result.skippedIds.includes(id)) {
        setSkippedIds((prev) => new Set(prev).add(item.tmdbId))
        setActiveId(null)
        return
      }
      if (!result.successfulIds.includes(id)) {
        setError("Couldn’t add this title. Your date is saved; try Confirm again.")
        return
      }
      setAddedIds((prev) => new Set(prev).add(item.tmdbId))
      setActiveId(null)
      setMonth(null)
      setYear(null)
    } catch (error) {
      setError(`${errorMessage(error)} Try Confirm again.`)
    } finally {
      setPendingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Input
        autoFocus
        placeholder="Search TMDB by title…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {searchError && <div role="alert" className="text-sm text-destructive">Couldn’t search TMDB. <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Retry search</Button></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <div className="-mx-4 max-h-[50vh] overflow-y-auto px-4">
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
            const isAdded = addedIds.has(item.tmdbId)
            const inLibrary = !isAdded && (Boolean(item.library) || skippedIds.has(item.tmdbId))
            const isPending = pendingId === item.tmdbId
            const isActive = activeId === item.tmdbId

            return (
              <li
                key={item.tmdbId}
                className="flex flex-col gap-2 rounded-lg bg-muted/40 p-2"
              >
                <div className="flex items-center gap-3">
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
                    <p className="truncate text-sm font-medium text-foreground">
                      {item.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.releaseYear ?? "Unknown year"} ·{" "}
                      {COUNTRY_LABELS[item.country]}
                    </p>
                  </div>

                  {inLibrary ? (
                    <span className="max-w-36 shrink-0 text-right text-xs text-muted-foreground">{ALREADY_IN_LIBRARY}</span>
                  ) : isAdded ? (
                    <span className="flex shrink-0 items-center gap-1 pr-1 text-xs font-medium text-emerald-400">
                      <CheckIcon className="size-3.5" />
                      Added
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      disabled={pendingId !== null}
                      onClick={() => setActiveId(isActive ? null : item.tmdbId)}
                    >
                      Add as Watched
                    </Button>
                  )}
                </div>

                {isActive && !isAdded && !inLibrary && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
                    <MonthYearSelect month={month} year={year} onChange={(m, y) => { setMonth(m); setYear(y) }} />
                    <Button
                      size="sm"
                      disabled={isPending}
                      onClick={() => handleConfirm(item)}
                    >
                      {isPending ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        "Confirm"
                      )}
                    </Button>
                    <span className="text-xs text-muted-foreground">
                      Leave blank if you don&rsquo;t remember
                    </span>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

interface PasteGroup {
  id: string
  rawTitle: string
  status: "loading" | "done" | "error"
  candidates: SearchResult[]
  selectedTmdbId: number | null
  month: number | null
  year: number | null
  committed: boolean
  failed?: boolean
  /** The chosen title was already in the library; nothing was changed. */
  skipped?: boolean
}

function PasteListTab() {
  const [text, setText] = React.useState("")
  const [groups, setGroups] = React.useState<PasteGroup[]>([])
  const [resolving, setResolving] = React.useState(false)
  const [committing, setCommitting] = React.useState(false)
  const [summary, setSummary] = React.useState<string | null>(null)

  async function handleFindMatches() {
    const titles = [...new Set(
      text.split("\n").map((line) => line.trim()).filter(Boolean)
    )]
    if (titles.length === 0) return

    setSummary(null)
    setResolving(true)
    const initial: PasteGroup[] = titles.map((rawTitle, i) => ({
      id: `${i}-${rawTitle}`,
      rawTitle,
      status: "loading",
      candidates: [],
      selectedTmdbId: null,
      month: null,
      year: null,
      committed: false,
    }))
    setGroups(initial)

    for (let i = 0; i < initial.length; i += PASTE_BATCH_SIZE) {
      const batch = initial.slice(i, i + PASTE_BATCH_SIZE)
      const searches = searchTmdbAll(batch.map(group => group.rawTitle))
      const resolved = await Promise.all(
        batch.map(async (group, j) => {
          try { return { id: group.id, candidates: await searches[j], error: false } }
          catch { return { id: group.id, candidates: [], error: true } }
        })
      )
      setGroups((prev) =>
        prev.map((g) => {
          const match = resolved.find((r) => r.id === g.id)
          return match
            ? { ...g, status: match.error ? "error" : "done", candidates: match.candidates }
            : g
        })
      )
    }
    setResolving(false)
  }

  async function retrySearch(group: PasteGroup) {
    updateGroup(group.id, { status: "loading" })
    try { updateGroup(group.id, { status: "done", candidates: await searchTmdb(group.rawTitle) }) }
    catch { updateGroup(group.id, { status: "error" }) }
  }

  function updateGroup(id: string, patch: Partial<PasteGroup>) {
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)))
  }

  async function handleCommit() {
    const entries = groups
      .filter((g) => g.selectedTmdbId !== null && !g.committed)
      .map((g) => ({
        group: g,
        suggestion: g.candidates.find((c) => c.tmdbId === g.selectedTmdbId)!,
      }))
    if (entries.length === 0) return

    setCommitting(true)
    setSummary(null)
    try {
      const result = unwrap(await bulkCommitBackfill(
        entries.map((e) => ({
          id: e.group.id,
          suggestion: e.suggestion,
          month: e.group.month,
          year: e.group.year,
        }))
      ))
      const successfulIds = new Set(result.successfulIds)
      const failedIds = new Set(result.failedIds)
      const skippedIds = new Set(result.skippedIds)
      setGroups((prev) =>
        prev.map((g) =>
          successfulIds.has(g.id) ? { ...g, committed: true, failed: false }
            : skippedIds.has(g.id) ? { ...g, committed: true, skipped: true, failed: false }
            : failedIds.has(g.id) ? { ...g, failed: true } : g
        )
      )
      setSummary(
        `Added ${result.committed} of ${entries.length}` +
          (result.skipped ? `; ${result.skipped} already in your library (edit dates from their cards)` : "") +
          (result.failed ? `; ${result.failed} failed` : "") + "."
      )
    } catch (error) {
      setSummary(`${errorMessage(error)} Your selections and dates are saved; retry the selected entries.`)
    } finally {
      setCommitting(false)
    }
  }

  const selectedCount = groups.filter((g) => g.selectedTmdbId !== null && !g.committed).length

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        placeholder={"One title per line, e.g.\nBusiness Proposal\nLove Scout\nCrash Landing on You"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-24"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={resolving || committing || !text.trim()} onClick={handleFindMatches}>
          {resolving ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            "Find Matches"
          )}
        </Button>
        {summary && <span role="status" className="text-xs text-muted-foreground">{summary}</span>}
      </div>

      {groups.length > 0 && (
        <div className="-mx-4 max-h-[45vh] overflow-y-auto px-4">
          <div className="flex flex-col gap-4 py-2">
            {groups.map((group) => (
              <div key={group.id} className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  &ldquo;{group.rawTitle}&rdquo;
                  {group.committed && !group.skipped && (
                    <span className="ml-2 inline-flex items-center gap-1 text-emerald-400">
                      <CheckIcon className="size-3" /> Added
                    </span>
                  )}
                  {group.skipped && <span className="ml-2">{ALREADY_IN_LIBRARY}</span>}
                </p>

                {group.status === "error" && <div role="alert" className="text-sm text-destructive">Couldn’t search TMDB. <Button size="sm" variant="outline" onClick={() => retrySearch(group)}>Retry search</Button></div>}
                {group.failed && <p role="alert" className="text-xs text-destructive">Couldn’t add this title. Retry with Commit selected.</p>}

                {group.status === "loading" && (
                  <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                    <Loader2Icon className="size-3.5 animate-spin" />
                    Searching…
                  </div>
                )}

                {group.status === "done" && group.candidates.length === 0 && (
                  <p className="py-1 text-xs text-muted-foreground">No TMDB match found.</p>
                )}

                {group.status === "done" && group.candidates.length > 0 && !group.committed && (
                  <>
                    <ul className="flex flex-col gap-1.5">
                      {group.candidates.slice(0, 5).map((c) => (
                        <CandidateRow
                          key={c.tmdbId}
                          item={c}
                          selected={group.selectedTmdbId === c.tmdbId}
                          onSelect={() =>
                            updateGroup(group.id, {
                              selectedTmdbId: group.selectedTmdbId === c.tmdbId ? null : c.tmdbId,
                            })
                          }
                        />
                      ))}
                    </ul>
                    {group.selectedTmdbId !== null && (
                      <MonthYearSelect
                        month={group.month}
                        year={group.year}
                        onChange={(m, y) => updateGroup(group.id, { month: m, year: y })}
                      />
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedCount > 0 && (
        <Button disabled={committing} onClick={handleCommit}>
          {committing ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            `Commit ${selectedCount} selected`
          )}
        </Button>
      )}
    </div>
  )
}

/** Add titles you've already watched, by search or a pasted list. Controlled by the Library's "⋯" menu (Phase 4.6). */
export function BackfillDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] sm:max-w-lg" showCloseButton>
        <DialogHeader>
          <DialogTitle>Add titles you&rsquo;ve watched</DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="search">
          <TabsList>
            <TabsTrigger value="search">Search</TabsTrigger>
            <TabsTrigger value="paste">Paste List</TabsTrigger>
          </TabsList>
          <TabsContent value="search">
            <SearchTab />
          </TabsContent>
          <TabsContent value="paste">
            <PasteListTab />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
