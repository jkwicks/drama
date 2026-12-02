"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { PosterCardSkeleton } from "@/components/media/poster-card"
import { BackdropCardSkeleton } from "@/components/media/backdrop-card"

const ITEM_WIDTH = {
  poster: "w-[8.5rem] sm:w-[10rem]",
  backdrop: "w-[17.5rem] sm:w-[21rem]",
} as const

function RailHeader({ title, seeAllHref, id, children }: { title: string; seeAllHref?: string; id: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <h2 id={id} className="min-w-0 font-display text-display-sm leading-tight font-semibold text-balance">{title}</h2>
      <div className="flex shrink-0 items-center gap-1">
        {children}
        {seeAllHref && <Link href={seeAllHref} className="flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-sm font-medium whitespace-nowrap text-primary hover:bg-muted">See all</Link>}
      </div>
    </div>
  )
}

/**
 * A titled horizontal row of cards that snaps to each card (Phase 4.1).
 * Desktop gets previous/next buttons; arrow keys move focus between cards
 * (Home/End jump to the ends). The row bleeds to the screen edges on phones.
 */
export function Rail({ title, seeAllHref, kind = "poster", children, className }: {
  title: string
  seeAllHref?: string
  kind?: keyof typeof ITEM_WIDTH
  children: React.ReactNode
  className?: string
}) {
  const id = React.useId()
  const scroller = React.useRef<HTMLUListElement>(null)
  const [edges, setEdges] = React.useState({ start: true, end: false })

  const updateEdges = React.useCallback(() => {
    const el = scroller.current
    if (!el) return
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 })
  }, [])
  React.useEffect(() => {
    updateEdges()
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(updateEdges)
    observer.observe(el)
    return () => observer.disconnect()
  }, [updateEdges])

  function page(direction: 1 | -1) {
    const el = scroller.current
    if (!el) return
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollBy({ left: direction * el.clientWidth * 0.85, behavior: smooth ? "smooth" : "auto" })
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLUListElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
    const items = [...(scroller.current?.children ?? [])] as HTMLElement[]
    const current = items.findIndex(item => item.contains(document.activeElement))
    if (current === -1) return
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : current + (event.key === "ArrowRight" ? 1 : -1)
    const target = items[Math.max(0, Math.min(items.length - 1, next))]?.querySelector<HTMLElement>("a, button")
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  const items = React.Children.toArray(children)
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-3", className)}>
      <RailHeader title={title} seeAllHref={seeAllHref} id={id}>
        <span className={cn("hidden gap-1", !(edges.start && edges.end) && "md:flex")}>
          <Button variant="ghost" size="icon" aria-label={`Scroll ${title} back`} disabled={edges.start} onClick={() => page(-1)}><ChevronLeftIcon /></Button>
          <Button variant="ghost" size="icon" aria-label={`Scroll ${title} forward`} disabled={edges.end} onClick={() => page(1)}><ChevronRightIcon /></Button>
        </span>
      </RailHeader>
      <ul ref={scroller} onScroll={updateEdges} onKeyDown={onKeyDown}
        className="rail-scroll -mx-(--gutter) flex gap-3 overflow-x-auto px-(--gutter) pb-1 sm:gap-4">
        {items.map((child, index) => <li key={React.isValidElement(child) && child.key != null ? child.key : index} className={cn("shrink-0", ITEM_WIDTH[kind])}>{child}</li>)}
      </ul>
    </section>
  )
}

/** Shown while a rail's data streams in. */
export function RailSkeleton({ title, kind = "poster", count = 6 }: { title?: string; kind?: keyof typeof ITEM_WIDTH; count?: number }) {
  return (
    <section aria-busy="true" aria-label={title ? `Loading ${title}` : "Loading"} className="flex flex-col gap-3">
      {title ? <h2 className="font-display text-display-sm font-semibold text-muted-foreground">{title}</h2> : <div className="skeleton h-7 w-48 rounded" />}
      <div className="-mx-(--gutter) flex gap-3 overflow-hidden px-(--gutter) sm:gap-4">
        {Array.from({ length: count }, (_, i) => kind === "poster"
          ? <PosterCardSkeleton key={i} className={cn("shrink-0", ITEM_WIDTH.poster)} />
          : <BackdropCardSkeleton key={i} className={cn("shrink-0", ITEM_WIDTH.backdrop)} />)}
      </div>
    </section>
  )
}

/** A rail whose data failed: the rest of the page still renders. Retry re-renders the page on the server. */
export function RailError({ title }: { title: string }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <RailHeader title={title} id={id} />
      <p role="status" className="flex min-h-24 items-center gap-3 rounded-lg bg-surface-1 px-4 text-sm text-muted-foreground">
        Couldn&rsquo;t load this row.
        <Button variant="outline" size="sm" disabled={pending} onClick={() => startTransition(() => router.refresh())}>{pending ? "Retrying…" : "Retry"}</Button>
      </p>
    </section>
  )
}
