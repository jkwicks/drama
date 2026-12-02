"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { browseQuery, type BrowseFilters } from "@/lib/browse-filters"
import { cn } from "@/lib/utils"

interface BrowseNavigation {
  filters: BrowseFilters
  page: number
  pending: boolean
  /** Changes filters (back to page 1) or loads more pages, without scrolling to the top. */
  go: (filters: BrowseFilters, page?: number) => void
}

const Context = React.createContext<BrowseNavigation | null>(null)

export function useBrowse(): BrowseNavigation {
  const value = React.useContext(Context)
  if (!value) throw new Error("useBrowse outside BrowseShell")
  return value
}

/**
 * Holds Browse's navigation: every change is a URL change rendered on the
 * server, so a reload or Back returns the same view (Phase 4.5). Remembers
 * the URL so the navigation's Browse link returns to it.
 */
export function BrowseShell({ filters, page, children }: { filters: BrowseFilters; page: number; children: React.ReactNode }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const go = React.useCallback((next: BrowseFilters, nextPage = 1) => {
    const query = browseQuery(next, nextPage)
    startTransition(() => router.replace(query ? `/browse?${query}` : "/browse", { scroll: false }))
  }, [router])
  React.useEffect(() => {
    const query = browseQuery(filters, page)
    try { sessionStorage.setItem("drama-url:/browse", query ? `/browse?${query}` : "/browse") } catch { /* Storage may be unavailable. */ }
  }, [filters, page])
  return <Context.Provider value={{ filters, page, pending, go }}>{children}</Context.Provider>
}

/** Dims the results while a filter change loads. */
export function PendingFade({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useBrowse()
  return <div aria-busy={pending} className={cn("transition-opacity duration-(--dur-base)", pending && "opacity-50", className)}>{children}</div>
}

/** "Load more": the next page is appended; `?page=` keeps the place on reload. */
export function LoadMore({ nextPage }: { nextPage: number }) {
  const { filters, pending, go } = useBrowse()
  return (
    <button type="button" disabled={pending} onClick={() => go(filters, nextPage)}
      className="mx-auto flex min-h-11 min-w-40 items-center justify-center rounded-full px-6 text-sm font-semibold ring-1 ring-white/15 hover:bg-muted disabled:opacity-60">
      {pending ? "Loading…" : "Load more"}
    </button>
  )
}
