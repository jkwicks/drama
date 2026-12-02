"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { SearchIcon, XIcon } from "lucide-react"

const DEBOUNCE_MS = 400

/** The search field (Phase 4.7). Typing updates ?q= after a pause; results render on the server. Focused when empty. */
export function SearchBox({ initial }: { initial: string }) {
  const router = useRouter()
  const [query, setQuery] = React.useState(initial)
  const [previous, setPrevious] = React.useState(initial)
  if (initial !== previous) { setPrevious(initial); setQuery(initial) }
  const [pending, startTransition] = React.useTransition()
  const latest = React.useRef(initial)
  React.useEffect(() => { latest.current = initial }, [initial])
  React.useEffect(() => {
    try { sessionStorage.setItem("drama-url:/search", initial ? `/search?q=${encodeURIComponent(initial)}` : "/search") } catch { /* Storage may be unavailable. */ }
  }, [initial])
  const navigate = React.useCallback((q: string) => {
    startTransition(() => router.replace(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : "/search", { scroll: false }))
  }, [router])
  React.useEffect(() => {
    if (query.trim() === latest.current.trim()) return
    const timer = setTimeout(() => navigate(query), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, navigate])

  return (
    <form role="search" className="relative" onSubmit={event => { event.preventDefault(); navigate(query) }}>
      <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} autoFocus={!initial}
        placeholder="Search your library and TMDB" aria-label="Search your library and TMDB" enterKeyHint="search"
        className="h-13 w-full rounded-full bg-surface-1 pr-12 pl-12 text-base ring-1 ring-white/10 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
      {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); navigate("") }} className="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"><XIcon className="size-5" /></button>}
      {pending && <span role="status" className="sr-only">Searching…</span>}
    </form>
  )
}

/** "More results": appends the next TMDB page, keeping ?page= for reloads. */
export function MoreResults({ query, page }: { query: string; page: number }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  return (
    <button type="button" disabled={pending}
      onClick={() => startTransition(() => router.replace(`/search?q=${encodeURIComponent(query)}&page=${page}`, { scroll: false }))}
      className="mx-auto flex min-h-11 min-w-40 items-center justify-center rounded-full px-6 text-sm font-semibold ring-1 ring-white/15 hover:bg-muted disabled:opacity-60">
      {pending ? "Loading…" : "More results"}
    </button>
  )
}
