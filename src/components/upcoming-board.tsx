"use client"

import { useUrlState, useUrlPage } from "@/lib/use-url-state"
import { LoadingGrid } from "@/components/loading-grid"
import * as React from "react"
import Link from "next/link"
import { ArrowLeftIcon, CalendarClockIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { DiscoverItem } from "@/lib/discover"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { UpcomingCard } from "@/components/upcoming-card"

type DateFilter = "dated" | "undated"
const DATE_FILTERS: { key: DateFilter; label: string }[] = [
  { key: "dated", label: "Premieres by Date" },
  { key: "undated", label: "Date TBA" },
]

export function UpcomingBoard() {
  const [dateFilter, setDateFilter] = useUrlState<DateFilter>("dates", "dated", ["dated", "undated"])
  const [page, setPage] = useUrlPage()
  const [totalPages, setTotalPages] = React.useState(1)
  const [attempt, setAttempt] = React.useState(0)
  const [items, setItems] = React.useState<DiscoverItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(false)

  React.useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = setTimeout(() => {
      setLoading(true)
      setError(false)
      setItems([])
      fetch(`/api/discover?includeTracked=true&page=${page}&undated=${dateFilter === "undated"}`, { signal: controller.signal })
        .then(res => { if (!res.ok) throw new Error("Request failed"); return res.json() })
        .then((data: { discoveries: DiscoverItem[]; totalPages: number }) => {
          if (!active) return
          setItems(data.discoveries)
          setTotalPages(data.totalPages)
        })
        .catch(() => { if (active) setError(true) })
        .finally(() => { if (active) setLoading(false) })
    }, 0)
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [dateFilter, page, attempt])

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 pb-10 sm:px-6">
      <header className="-mx-3 flex flex-col gap-3 border-b border-white/5 bg-slate-900/90 px-3 pt-4 pb-3 backdrop-blur-sm sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground"
            aria-label="Back to my list"
          >
            <ArrowLeftIcon className="size-5" />
          </Link>
          <CalendarClockIcon className="size-6 shrink-0 text-violet-400" />
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Upcoming</h1>
        </div>

        <Tabs value={dateFilter} onValueChange={(v) => { setDateFilter(v as DateFilter); setPage(1) }}>
          <TabsList>
            {DATE_FILTERS.map((f) => (
              <TabsTrigger key={f.key} value={f.key} className="px-3">
                {f.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </header>

      <p className="text-xs text-muted-foreground">{dateFilter === "dated"
        ? "Premieres ordered by estimated date; dates may change."
        : "Undated titles are filtered from each page of upcoming TMDB results; some pages may be empty."}</p>
      {loading && (
        <LoadingGrid />
      )}

      {!loading && error && (
        <p className="py-20 text-center text-sm text-muted-foreground">
          Couldn&rsquo;t load upcoming shows. <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Retry</Button>
        </p>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-20 text-center text-muted-foreground">
          <CalendarClockIcon className="size-8 opacity-50" />
          <p className="text-sm">
            {dateFilter === "dated"
              ? "No premieres on this page."
              : "No undated shows on this page. Try another page."}
          </p>
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {items.map((item) => (
            <UpcomingCard key={item.tmdbId} item={item} />
          ))}
        </div>
      )}
      {!error && <nav aria-label="Upcoming pages" className="flex items-center justify-center gap-3">
        <Button variant="outline" disabled={loading || page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
        <span className="text-sm">Page {page} of {totalPages}</span>
        <Button variant="outline" disabled={loading || page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
      </nav>}
    </div>
  )
}
