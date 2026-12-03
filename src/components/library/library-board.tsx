"use client"

import * as React from "react"
import Link from "next/link"
import { useTransition } from "react"
import { Menu } from "@base-ui/react/menu"
import { EllipsisIcon, SearchIcon, TvIcon, XIcon } from "lucide-react"
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { reorderPlanToWatch } from "@/app/actions/library"
import { unwrap } from "@/lib/action-result"
import { useUrlState } from "@/lib/use-url-state"
import { COUNTRY_FILTERS } from "@/lib/titles"
import { watchingUpdatedLabel } from "@/lib/date"
import { LIBRARY_SORTS, STATUS_TABS, matchesLibraryFilters, reorderBlocked, sortLibrary, type LibraryFilters, type LibrarySort, type StatusTab } from "@/lib/library-filters"
import type { LibraryDrama } from "@/lib/library-drama"
import { cn } from "@/lib/utils"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { ProviderBar, type ProviderToggle } from "@/components/media/provider-bar"
import { FilterChips, ToggleChip, type ActiveFilter } from "@/components/media/filters"
import { Button } from "@/components/ui/button"
import { BackfillDialog } from "@/components/backfill-dialog"
import { LibraryCard } from "@/components/library/library-card"

const GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
const COUNTRY_CHIPS = COUNTRY_FILTERS.filter(c => c.key !== "ALL").map(c => ({ ...c, label: c.label.replace("Chinese · ", "") }))

function SortableCard({ drama }: { drama: LibraryDrama }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: drama.id })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1, zIndex: isDragging ? 10 : undefined }} className="relative">
      <LibraryCard drama={drama} dragHandle={{ attributes, listeners, ref: setActivatorNodeRef }} />
    </li>
  )
}

/** Reorder mode: drag handles on every Plan to Watch title, saved after each move. */
function ReorderGrid({ dramas }: { dramas: LibraryDrama[] }) {
  const sorted = React.useMemo(() => [...dramas].sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)), [dramas])
  const [order, setOrder] = React.useState(() => sorted.map(d => d.id))
  const [previous, setPrevious] = React.useState(dramas)
  if (dramas !== previous) { setPrevious(dramas); setOrder(sorted.map(d => d.id)) }
  const feedback = useMutationFeedback()
  const [pending, startTransition] = useTransition()
  const byId = React.useMemo(() => new Map(dramas.map(d => [d.id, d])), [dramas])
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  function save(next: string[], before: string[]) {
    feedback.clear()
    setOrder(next)
    startTransition(async () => {
      try { unwrap(await reorderPlanToWatch(next)) }
      catch (error) { setOrder(before); feedback.fail(() => save(next, before), error) }
    })
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    if (pending || !over || active.id === over.id) return
    const from = order.indexOf(String(active.id)), to = order.indexOf(String(over.id))
    if (from !== -1 && to !== -1) save(arrayMove(order, from, to), order)
  }
  return (
    <fieldset disabled={pending} className="flex min-w-0 flex-col gap-3">
      {feedback.message}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={order} strategy={rectSortingStrategy}>
          <ul className={GRID}>{order.map(id => byId.get(id)).filter((d): d is LibraryDrama => !!d).map(d => <SortableCard key={d.id} drama={d} />)}</ul>
        </SortableContext>
      </DndContext>
    </fieldset>
  )
}

/**
 * The Library (Phase 4.6): the same filter system as Browse, applied in the
 * browser to your stored titles. Status tabs, a service bar built from
 * stored availability with counts, origin chips, sort, search and an
 * explicit reorder mode for the Plan to Watch queue.
 */
export function LibraryBoard({ dramas, services, personName }: { dramas: LibraryDrama[]; services: ProviderToggle[]; personName?: string | null }) {
  const [q, setQ] = useUrlState<string>("q", "")
  const [status, setStatus] = useUrlState<StatusTab>("status", "ALL", STATUS_TABS.map(t => t.key))
  const [country, setCountry] = useUrlState<string>("country", "ALL", COUNTRY_FILTERS.map(c => c.key))
  const [servicesParam, setServicesParam] = useUrlState<string>("services", "")
  const [sort, setSort] = useUrlState<LibrarySort>("sort", "queue", LIBRARY_SORTS.map(s => s.key))
  const [personParam, setPersonParam] = useUrlState<string>("person", "")
  const [reordering, setReordering] = React.useState(false)
  const [backfill, setBackfill] = React.useState(false)

  const filters: LibraryFilters = {
    q, status, country, sort,
    services: servicesParam.split(",").filter(Boolean),
    person: /^\d+$/.test(personParam) ? Number(personParam) : null,
  }
  const filtered = sortLibrary(dramas.filter(d => matchesLibraryFilters(d, filters)), sort)
  const blocked = reorderBlocked(filters)
  const reorderMode = reordering && !blocked
  // How many titles a tab or chip would show: the current filters with that one choice swapped in.
  const count = (patch: Partial<LibraryFilters>) => dramas.filter(d => matchesLibraryFilters(d, { ...filters, ...patch })).length
  const updated = watchingUpdatedLabel(dramas)

  const active: ActiveFilter[] = [
    ...(filters.person ? [{ key: "person", label: `With ${personName ?? "this actor"}`, onRemove: () => setPersonParam("") }] : []),
    ...filters.services.map(key => ({ key: `s${key}`, label: services.find(s => s.key === key)?.name ?? `Service ${key}`, onRemove: () => setServicesParam(filters.services.filter(s => s !== key).join(",")) })),
    ...(country !== "ALL" ? [{ key: "country", label: COUNTRY_FILTERS.find(c => c.key === country)?.label ?? country, onRemove: () => setCountry("ALL") }] : []),
  ]
  const reset = () => { setQ(""); setStatus("ALL"); setCountry("ALL"); setServicesParam(""); setPersonParam("") }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-(--gutter) pt-6 pb-10">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-display-lg font-bold">Library</h1>
          <p className="text-sm text-muted-foreground" suppressHydrationWarning>{dramas.length} titles{updated ? `. ${updated}` : ""}</p>
        </div>
        <Menu.Root>
          <Menu.Trigger aria-label="Library actions" className="flex size-11 items-center justify-center rounded-full ring-1 ring-white/12 hover:bg-muted"><EllipsisIcon className="size-5" /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
              <Menu.Popup className="min-w-60 rounded-xl bg-surface-2 p-1 shadow-lg ring-1 ring-white/10 outline-none">
                <Menu.Item className="flex min-h-11 items-center rounded-lg px-3 text-sm outline-none data-highlighted:bg-surface-3" onClick={() => setBackfill(true)}>Add titles you&rsquo;ve watched…</Menu.Item>
                <Menu.Item className="flex min-h-11 items-center rounded-lg px-3 text-sm outline-none data-highlighted:bg-surface-3" render={<Link href="/activity" />}>Watching activity</Menu.Item>
                <Menu.Item className="flex min-h-11 items-center rounded-lg px-3 text-sm outline-none data-highlighted:bg-surface-3" render={<Link href="/settings#advanced" />}>Backup, recovery and refresh</Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <BackfillDialog open={backfill} onOpenChange={setBackfill} />
      </header>

      <div className="relative">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <input type="search" value={q} onChange={event => setQ(event.target.value)} placeholder="Search your library"
          aria-label="Search your library by title, original title or other titles"
          className="h-11 w-full rounded-full bg-surface-1 pr-11 pl-9 text-base ring-1 ring-white/10 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm" />
        {q && <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute top-0 right-0 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground"><XIcon className="size-4" /></button>}
      </div>

      <div role="tablist" aria-label="Status" className="rail-scroll -mx-(--gutter) flex gap-1 overflow-x-auto border-b border-white/8 px-(--gutter)">
        {STATUS_TABS.map(tab => (
          <button key={tab.key} type="button" role="tab" aria-selected={status === tab.key} onClick={() => setStatus(tab.key)}
            className="relative flex min-h-12 shrink-0 items-center gap-1.5 px-3 text-sm font-medium text-muted-foreground hover:text-foreground aria-selected:text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:opacity-0 aria-selected:after:opacity-100">
            {tab.label}<span className="tabular-nums text-muted-foreground">{count({ status: tab.key })}</span>
          </button>
        ))}
      </div>

      {services.length > 0 && (
        <ProviderBar label="Filter by service" selected={filters.services} onChange={keys => setServicesParam(keys.join(","))}
          providers={services.map(s => ({ ...s, count: count({ services: [s.key] }) }))} />
      )}

      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="rail-scroll -mx-(--gutter) flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-(--gutter) py-1 md:mx-0 md:px-0">
          {COUNTRY_CHIPS.map(c => (
            <ToggleChip key={c.key} pressed={country === c.key} onClick={() => setCountry(country === c.key ? "ALL" : c.key)}>
              {c.label} <span className="tabular-nums text-muted-foreground">{count({ country: c.key })}</span>
            </ToggleChip>
          ))}
        </div>
        <label className="flex items-center gap-2 self-end text-sm text-muted-foreground md:self-auto">
          Sort
          <select value={sort} onChange={event => setSort(event.target.value as LibrarySort)} className="min-h-11 rounded-full bg-surface-1 px-3 text-sm text-foreground ring-1 ring-white/12">
            {LIBRARY_SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      </div>

      <FilterChips filters={active} onReset={reset} />

      {status === "PLAN_TO_WATCH" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-1 p-2 pl-4 text-sm ring-1 ring-white/8">
          {blocked
            ? <p className="min-w-0 flex-1 text-muted-foreground">{blocked}</p>
            : reorderMode
              ? <p className="min-w-0 flex-1 text-muted-foreground">Drag a handle to move a title. With a handle focused: Space, arrow keys, then Space to drop or Escape to cancel.</p>
              : <p className="min-w-0 flex-1 text-muted-foreground">Your queue, in the order you plan to watch it.</p>}
          <Button variant={reorderMode ? "default" : "outline"} className="ml-auto shrink-0" disabled={Boolean(blocked)} aria-pressed={reorderMode} onClick={() => setReordering(r => !r)}>
            {reorderMode ? "Done" : "Reorder"}
          </Button>
        </div>
      )}

      {reorderMode ? (
        <ReorderGrid dramas={dramas.filter(d => d.status === "PLAN_TO_WATCH")} />
      ) : filtered.length ? (
        <ul className={GRID}>{filtered.map(d => <li key={d.id}><LibraryCard drama={d} /></li>)}</ul>
      ) : (
        <div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
          <TvIcon className="size-8 opacity-50" aria-hidden="true" />
          <p className="text-sm">{dramas.length ? "No titles match these filters." : "Your library is empty. Search for a drama to add it."}</p>
          {dramas.length
            ? <Button variant="outline" onClick={reset}>Reset filters</Button>
            : <Link href="/search" className={cn("flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground")}>Search titles</Link>}
        </div>
      )}
    </div>
  )
}
