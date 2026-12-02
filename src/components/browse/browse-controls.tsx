"use client"

import * as React from "react"
import { SearchIcon, XIcon } from "lucide-react"
import {
  DEFAULT_FILTERS, MIN_SCORES, OFFERS, OFFER_LABELS, ORIGINS, ORIGIN_LABELS, SORTS, SORT_LABELS,
  type BrowseFilters, type BrowseSort,
} from "@/lib/browse-filters"
import { ProviderBar, type ProviderToggle } from "@/components/media/provider-bar"
import { ChipChoice, FilterChips, FilterDrawer, FilterSection, ToggleChip, type ActiveFilter } from "@/components/media/filters"
import { useBrowse } from "@/components/browse/browse-shell"

const DEBOUNCE_MS = 400
const THIS_YEAR = new Date().getFullYear()
const YEARS = Array.from({ length: THIS_YEAR + 2 - 1990 }, (_, i) => THIS_YEAR + 1 - i)

function toggle<T>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter(v => v !== value) : [...values, value]
}

/**
 * Browse controls (Phase 4.5): search, a bar of your services, origin /
 * format / offer chips, sort, and a drawer with genre, years, minimum score,
 * availability and "Hide titles in my library". Active filters show as
 * removable chips with Reset.
 */
export function BrowseControls({ services, genres }: { services: ProviderToggle[]; genres: { id: number; name: string }[] }) {
  const { filters, go } = useBrowse()
  const set = (patch: Partial<BrowseFilters>) => go({ ...filters, ...patch })

  const [query, setQuery] = React.useState(filters.q)
  const [previous, setPrevious] = React.useState(filters.q)
  if (filters.q !== previous) { setPrevious(filters.q); setQuery(filters.q) }
  const latest = React.useRef(filters)
  React.useEffect(() => { latest.current = filters }, [filters])
  React.useEffect(() => {
    if (query.trim() === latest.current.q.trim()) return
    const timer = setTimeout(() => go({ ...latest.current, q: query }), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, go])

  const serviceName = (key: string) => services.find(s => s.key === key)?.name ?? `Service ${key}`
  const genreName = (id: number) => genres.find(g => g.id === id)?.name ?? `Genre ${id}`
  const active: ActiveFilter[] = [
    ...filters.services.map(key => ({ key: `s${key}`, label: serviceName(key), onRemove: () => set({ services: filters.services.filter(s => s !== key) }) })),
    ...filters.origins.map(o => ({ key: `o${o}`, label: ORIGIN_LABELS[o], onRemove: () => set({ origins: filters.origins.filter(x => x !== o) }) })),
    ...(filters.format === "all" ? [{ key: "format", label: "All formats", onRemove: () => set({ format: "dramas" }) }] : []),
    ...filters.offers.map(o => ({ key: `f${o}`, label: OFFER_LABELS[o], onRemove: () => set({ offers: filters.offers.filter(x => x !== o) }) })),
    ...filters.genres.map(g => ({ key: `g${g}`, label: genreName(g), onRemove: () => set({ genres: filters.genres.filter(x => x !== g) }) })),
    ...(filters.yearFrom || filters.yearTo ? [{ key: "years", label: `${filters.yearFrom ?? "Any"}–${filters.yearTo ?? "now"}`, onRemove: () => set({ yearFrom: null, yearTo: null }) }] : []),
    ...(filters.minScore ? [{ key: "score", label: `Score ${filters.minScore}+`, onRemove: () => set({ minScore: null }) }] : []),
    ...(filters.availability === "missing" ? [{ key: "missing", label: "Not on my services", onRemove: () => set({ availability: "any" }) }] : []),
    ...(filters.hideLibrary ? [{ key: "hide", label: "Hiding my library", onRemove: () => set({ hideLibrary: false }) }] : []),
  ]
  const reset = () => { setQuery(""); go({ ...DEFAULT_FILTERS, sort: filters.sort }) }
  const drawerCount = filters.genres.length + Number(Boolean(filters.yearFrom || filters.yearTo)) + Number(Boolean(filters.minScore)) + Number(filters.hideLibrary) + Number(filters.availability === "missing")

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search TMDB"
          aria-label="Search TMDB" className="h-11 w-full rounded-full bg-surface-1 pr-11 pl-9 text-base ring-1 ring-white/10 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm" />
        {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); set({ q: "" }) }} className="absolute top-0 right-0 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground"><XIcon className="size-4" /></button>}
      </div>

      {services.length > 0 && <ProviderBar providers={services} selected={filters.services} onChange={selected => set({ services: selected, availability: selected.length ? "any" : filters.availability })} />}

      <div className="rail-scroll -mx-(--gutter) flex items-center gap-2 overflow-x-auto px-(--gutter) py-1">
        {ORIGINS.map(o => <ToggleChip key={o} pressed={filters.origins.includes(o)} onClick={() => set({ origins: toggle(filters.origins, o) })}>{ORIGIN_LABELS[o]}</ToggleChip>)}
        <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-white/12" />
        <ToggleChip pressed={filters.format === "all"} onClick={() => set({ format: filters.format === "all" ? "dramas" : "all" })}>All formats</ToggleChip>
        {OFFERS.map(o => <ToggleChip key={o} pressed={filters.offers.includes(o)} onClick={() => set({ offers: toggle(filters.offers, o) })}>{OFFER_LABELS[o]}</ToggleChip>)}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterDrawer activeCount={drawerCount} onReset={() => set({ genres: [], yearFrom: null, yearTo: null, minScore: null, hideLibrary: false, availability: "any" })}>
          {genres.length > 0 && (
            <FilterSection title="Genre">
              <div className="flex flex-wrap gap-2">
                {genres.map(g => <ToggleChip key={g.id} pressed={filters.genres.includes(g.id)} onClick={() => set({ genres: toggle(filters.genres, g.id) })}>{g.name}</ToggleChip>)}
              </div>
            </FilterSection>
          )}
          <FilterSection title="First aired">
            <div className="flex items-center gap-2">
              {(["yearFrom", "yearTo"] as const).map(key => (
                <label key={key} className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
                  {key === "yearFrom" ? "From" : "To"}
                  <select value={filters[key] ?? ""} onChange={event => set({ [key]: event.target.value ? Number(event.target.value) : null })}
                    className="min-h-11 rounded-lg bg-surface-3 px-3 text-sm text-foreground ring-1 ring-white/10">
                    <option value="">Any</option>
                    {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </FilterSection>
          <FilterSection title="Minimum TMDB score">
            <ChipChoice label="Minimum TMDB score" value={String(filters.minScore ?? "any")}
              options={[{ value: "any", label: "Any" }, ...MIN_SCORES.map(s => ({ value: String(s), label: `${s}+` }))]}
              onChange={value => set({ minScore: value === "any" ? null : Number(value) })} />
          </FilterSection>
          <FilterSection title="Availability">
            <ChipChoice label="Availability" value={filters.availability}
              options={[{ value: "any", label: "Anywhere" }, { value: "missing", label: "Not on my services" }]}
              onChange={value => set({ availability: value, services: value === "missing" ? [] : filters.services })} />
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" checked={filters.hideLibrary} onChange={event => set({ hideLibrary: event.target.checked })} className="size-5 accent-violet-400" />
              Hide titles in my library
            </label>
          </FilterSection>
        </FilterDrawer>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          Sort
          <select value={filters.sort} onChange={event => set({ sort: event.target.value as BrowseSort })}
            className="min-h-11 rounded-full bg-surface-1 px-3 text-sm text-foreground ring-1 ring-white/12">
            {SORTS.map(s => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
          </select>
        </label>
      </div>

      <FilterChips filters={active} onReset={reset} />
    </div>
  )
}
