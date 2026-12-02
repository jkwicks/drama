"use client"

import { useUrlState, useUrlPage } from "@/lib/use-url-state"
import { LoadingGrid } from "@/components/loading-grid"
import * as React from "react"
import Link from "next/link"
import { ArrowLeftIcon, SearchIcon, TvIcon } from "lucide-react"

import type {
  AvailabilityFilter,
  CatalogItem,
  CountryFilter,
  FormatFilter,
  SortFilter,
} from "@/lib/catalog"

import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { CatalogCard } from "@/components/catalog-card"

const DEBOUNCE_MS = 350

const AVAILABILITY_FILTERS: { key: AvailabilityFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mine", label: "On My Services" },
  { key: "missing", label: "Not Available" },
]

const COUNTRY_FILTERS: { key: CountryFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "KR", label: "Korean" },
  { key: "CN", label: "Chinese" },
]

const FORMAT_FILTERS: { key: FormatFilter; label: string }[] = [
  { key: "dramas", label: "Dramas" },
  { key: "all", label: "All Formats" },
]

const SORT_FILTERS: { key: SortFilter; label: string }[] = [
  { key: "popularity", label: "Popular" },
  { key: "rating", label: "Rating" },
  { key: "year", label: "Year" },
]

export function CatalogBoard() {
  const [query, setQuery] = useUrlState<string>("q", "")
  const [availability, setAvailability] = useUrlState<AvailabilityFilter>("availability", "all", ["all", "mine", "missing"])
  const [country, setCountry] = useUrlState<CountryFilter>("country", "ALL", ["ALL", "KR", "CN"])
  const [format, setFormat] = useUrlState<FormatFilter>("format", "dramas", ["dramas", "all"])
  const [sort, setSort] = useUrlState<SortFilter>("sort", "popularity", ["popularity", "rating", "year"])
  const [page, setPage] = useUrlPage()
  const [items, setItems] = React.useState<CatalogItem[]>([])
  const [totalPages, setTotalPages] = React.useState(1)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const latestRequestId = React.useRef(0)

  React.useEffect(() => {
    const refresh = () => { setPage(1); setAttempt(a => a + 1) }
    window.addEventListener("streaming-preferences-changed", refresh)
    return () => window.removeEventListener("streaming-preferences-changed", refresh)
  }, [setPage])

  function handleQueryChange(value: string) {
    setLoading(true)
    setQuery(value)
    setPage(1)
  }

  function handleAvailabilityChange(value: AvailabilityFilter) {
    setLoading(true)
    setAvailability(value)
    setPage(1)
  }

  function handleCountryChange(value: CountryFilter) {
    setLoading(true)
    setCountry(value)
    setPage(1)
  }

  function handleFormatChange(value: FormatFilter) {
    setLoading(true)
    setFormat(value)
    setPage(1)
  }

  function handleSortChange(value: SortFilter) {
    setLoading(true)
    setSort(value)
    setPage(1)
  }

  React.useEffect(() => {
    const requestId = ++latestRequestId.current
    const controller = new AbortController()
    let active = true
    const trimmed = query.trim()
    const timer = setTimeout(
      () => {
        setLoading(true)
        setError(false)

        const params = new URLSearchParams({
          page: String(page),
          availability,
          country,
          format,
          sort,
        })
        if (trimmed) params.set("q", trimmed)

        fetch(`/api/catalog?${params}`, { signal: controller.signal })
          .then((res) => {
            if (!res.ok) throw new Error("Request failed")
            return res.json()
          })
          .then((data: { items: CatalogItem[]; totalPages: number }) => {
            // A slower-resolving request from an earlier filter/tab click can land
            // after a newer one — ignore it so stale results don't overwrite fresh ones.
            if (!active || latestRequestId.current !== requestId) return
            setItems(data.items)
            setTotalPages(Math.max(data.totalPages, 1))
          })
          .catch(() => {
            if (!active || latestRequestId.current !== requestId) return
            setError(true)
            setItems([])
          })
          .finally(() => {
            if (active && latestRequestId.current === requestId) setLoading(false)
          })
      },
      trimmed ? DEBOUNCE_MS : 0,
    )

    return () => { active = false; controller.abort(); clearTimeout(timer) }
  }, [query, availability, country, format, sort, page, attempt])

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
          <TvIcon className="size-6 shrink-0 text-violet-400" />
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            Browse Catalog
          </h1>
        </div>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder="Search K/C-dramas…"
            className="h-10 pl-8"
          />
        </div>

        <div className="-mx-3 flex flex-wrap gap-2 overflow-x-auto px-3 sm:-mx-6 sm:px-6">
          <Tabs
            value={availability}
            onValueChange={(v) => handleAvailabilityChange(v as AvailabilityFilter)}
          >
            <TabsList>
              {AVAILABILITY_FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key} className="px-3">
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs
            value={country}
            onValueChange={(v) => handleCountryChange(v as CountryFilter)}
          >
            <TabsList>
              {COUNTRY_FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key} className="px-3">
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs value={format} onValueChange={(v) => handleFormatChange(v as FormatFilter)}>
            <TabsList>
              {FORMAT_FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key} className="px-3">
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs value={sort} onValueChange={(v) => handleSortChange(v as SortFilter)}>
            <TabsList>
              {SORT_FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key} className="px-3">
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </header>

      {query.trim() && (
        <p className="text-xs text-muted-foreground">
          Search filters and sorting apply only to the current page of TMDB results. Other pages may contain more matches.
        </p>
      )}

      {loading && <p role="status" className="text-sm">Updating results…</p>}
      {loading && items.length === 0 && (
        <LoadingGrid />
      )}

      {!loading && error && (
        <p className="py-20 text-center text-sm text-muted-foreground">
          Couldn&rsquo;t load the catalog. <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Retry</Button>
        </p>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-20 text-center text-muted-foreground">
          <TvIcon className="size-8 opacity-50" />
          <p className="text-sm">No dramas match your search or filters on this page.</p>
          <Button variant="outline" onClick={() => { setQuery(""); setAvailability("all"); setCountry("ALL"); setFormat("dramas"); setPage(1) }}>Reset filters</Button>
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {items.map((item) => (
            <CatalogCard key={item.tmdbId} item={item} />
          ))}
        </div>
      )}

      {!error && (
          <nav aria-label="Catalog pagination" className="flex items-center justify-center gap-3 pt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </nav>
      )}
    </div>
  )
}
