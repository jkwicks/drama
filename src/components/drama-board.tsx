"use client"

import { useUrlState } from "@/lib/use-url-state"
import { LibraryTools } from "@/components/library-tools"
import { Button } from "@/components/ui/button"
import * as React from "react"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { useTransition } from "react"
import { SearchIcon, TvIcon } from "lucide-react"
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import type { LibraryDrama } from "@/lib/library-drama"

import { reorderPlanToWatch } from "@/app/actions"
import { COUNTRY_FILTERS, matchesCountryFilter, matchesTitleSearch } from "@/lib/titles"
import { watchingUpdatedLabel } from "@/lib/date"
import { unwrap } from "@/lib/action-result"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DramaCard } from "@/components/drama-card"
import { QuickAddModal } from "@/components/quick-add-modal"
import { SuggestNextDialog } from "@/components/suggest-next-dialog"
import { RecommendNextDialog } from "@/components/recommend-next-dialog"
import { RewatchDialog } from "@/components/rewatch-dialog"
import { BackfillDialog } from "@/components/backfill-dialog"
import { RefreshLibraryDialog } from "@/components/refresh-library-dialog"
import { DiscoverDialog } from "@/components/discover-dialog"

import { seasonStatusesFromViewings } from "@/lib/progress-rules"

type FilterKey = "ALL" | "COMPLETED" | "PLAN_TO_WATCH" | "WATCHING" | "DROPPED" | "LIKED"
const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "ALL", label: "All statuses" }, { key: "WATCHING", label: "Watching" },
  { key: "PLAN_TO_WATCH", label: "Plan to Watch" }, { key: "COMPLETED", label: "Completed" },
  { key: "DROPPED", label: "Dropped" }, { key: "LIKED", label: "Liked" },
]
function matchesFilter(drama: LibraryDrama, filter: FilterKey) {
  return filter === "ALL" || (filter === "LIKED" ? drama.liked : drama.status === filter || Object.values(seasonStatusesFromViewings(drama.viewings)).includes(filter))
}

function SortableDramaCard({ drama }: { drama: LibraryDrama }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: drama.id })

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
        zIndex: isDragging ? 10 : undefined,
      }}
      className="relative"
    >
      <DramaCard drama={drama} dragHandle={{ attributes, listeners, ref: setActivatorNodeRef }} />
    </div>
  )
}

function PlanToWatchGrid({ dramas }: { dramas: LibraryDrama[] }) {
  const sorted = React.useMemo(
    () =>
      [...dramas].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
      ),
    [dramas]
  )
  const [order, setOrder] = React.useState(() => sorted.map((d) => d.id))
  const [prevDramas, setPrevDramas] = React.useState(dramas)
  if (dramas !== prevDramas) {
    setPrevDramas(dramas)
    setOrder(sorted.map((d) => d.id))
  }

  const feedback = useMutationFeedback()
  const [pending, startTransition] = useTransition()

  const byId = React.useMemo(() => new Map(dramas.map((d) => [d.id, d])), [dramas])
  const ordered = order.map((id) => byId.get(id)).filter((d): d is LibraryDrama => !!d)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  function handleDragEnd(event: DragEndEvent) {
    if (pending) return
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = order.indexOf(String(active.id))
    const newIndex = order.indexOf(String(over.id))
    if (oldIndex === -1 || newIndex === -1) return
    const next = arrayMove(order, oldIndex, newIndex)
    saveOrder(next, order)
  }

  function saveOrder(next: string[], previous: string[]) {
    feedback.clear()
    setOrder(next)
    startTransition(async () => {
      try { unwrap(await reorderPlanToWatch(next)) }
      catch (error) { setOrder(previous); feedback.fail(() => saveOrder(next, previous), error) }
    })
  }

  return (
    <fieldset disabled={pending} className="min-w-0">
      {feedback.message}
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={order} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {ordered.map((drama) => (
            <SortableDramaCard key={drama.id} drama={drama} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
    </fieldset>
  )
}

export function DramaBoard({ dramas }: { dramas: LibraryDrama[] }) {
  const [query, setQuery] = useUrlState<string>("q", "")
  const [filter, setFilter] = useUrlState<FilterKey>("status", "ALL", FILTERS.map(f => f.key))
  const [country, setCountry] = useUrlState<string>("country", "ALL", COUNTRY_FILTERS.map(c => c.key))
  const [sort, setSort] = useUrlState<string>("sort", "queue", ["queue", "title", "rating", "recent"])

  const filtered = React.useMemo(() => {
    return dramas.filter((drama) =>
      matchesCountryFilter(drama, country) && matchesFilter(drama, filter) && matchesTitleSearch(drama, query),
    ).sort((a, b) => sort === "queue" ? (a.status === "PLAN_TO_WATCH" ? 0 : 1) - (b.status === "PLAN_TO_WATCH" ? 0 : 1) || (a.status === "PLAN_TO_WATCH" && b.status === "PLAN_TO_WATCH" ? a.sortOrder - b.sortOrder : 0) || a.title.localeCompare(b.title) : sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) || a.title.localeCompare(b.title) : sort === "recent" ? (b.lastWatched?.getTime() ?? 0) - (a.lastWatched?.getTime() ?? 0) || a.title.localeCompare(b.title) : a.title.localeCompare(b.title))
  }, [dramas, query, filter, country, sort])

  const updatedLabel = watchingUpdatedLabel(dramas)
  const canReorder = !dramas.some(d => d.status !== "PLAN_TO_WATCH" && Object.values(seasonStatusesFromViewings(d.viewings)).includes("PLAN_TO_WATCH")) && filter === "PLAN_TO_WATCH" && country === "ALL" && sort === "queue" && query.trim() === ""

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 pb-10 sm:px-6">
      <header className="-mx-3 flex flex-col gap-3 border-b border-white/5 bg-slate-900/90 px-3 pt-4 pb-3 backdrop-blur-sm sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <TvIcon className="size-6 shrink-0 text-violet-400" />
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            My Dramas
          </h1>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your watchlist…"
              className="h-10 pl-8"
            />
          </div>
        </div>
        <details className="rounded-lg border border-white/10 p-2">
          <summary className="cursor-pointer py-2 text-sm">
            Library tools
            {updatedLabel && (
              <span className="ml-2 text-xs text-muted-foreground" suppressHydrationWarning>· {updatedLabel}</span>
            )}
          </summary>
          <div className="flex flex-wrap gap-2 py-2">
            <SuggestNextDialog dramas={dramas} /><RecommendNextDialog /><RewatchDialog dramas={dramas} />
            <BackfillDialog /><RefreshLibraryDialog /><DiscoverDialog /><LibraryTools />
          </div>
        </details>
        <div className="flex flex-wrap gap-3">
          <label className="text-sm">Country <select value={country} onChange={e => setCountry(e.target.value)} className="min-h-11 rounded bg-muted px-2">
            {COUNTRY_FILTERS.map(({ key, label }) => <option key={key} value={key}>{label} ({dramas.filter(d => matchesCountryFilter(d, key)).length})</option>)}
          </select></label>
          <label className="text-sm">Sort <select value={sort} onChange={e => setSort(e.target.value)} className="min-h-11 rounded bg-muted px-2"><option value="queue">Queue Priority</option><option value="title">Title</option><option value="rating">My rating</option><option value="recent">Recently completed</option></select></label>
        </div>

        <Tabs
          value={filter}
          onValueChange={(v) => setFilter(v as FilterKey)}
          className="w-full"
        >
          <div className="-mx-3 overflow-x-auto px-3 sm:-mx-6 sm:px-6">
            <TabsList className="w-max">
              {FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key} className="px-3">
                  {f.label} ({dramas.filter(d => matchesCountryFilter(d, country) && matchesFilter(d, f.key)).length})
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
      </header>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-20 text-center text-muted-foreground">
          <TvIcon className="size-8 opacity-50" />
          <p className="text-sm">
            {dramas.length === 0
              ? "Your watchlist is empty — add your first drama."
              : "No dramas match your search or filter."}
          </p>
          {dramas.length === 0 ? <QuickAddModal /> : <Button variant="outline" onClick={() => { setQuery(""); setFilter("ALL"); setCountry("ALL") }}>Clear filters</Button>}
        </div>
      ) : canReorder ? (
        <>
          <p className="-mt-1 text-xs text-muted-foreground">
            Drag the handle to reorder. With the handle focused, press Space, use arrow keys, then Space to save or Escape to cancel.
          </p>
          <PlanToWatchGrid dramas={filtered} />
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((drama) => (
            <DramaCard key={drama.id} drama={drama} />
          ))}
        </div>
      )}
    </div>
  )
}
