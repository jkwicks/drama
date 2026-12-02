"use client"

import * as React from "react"
import { Drawer } from "@base-ui/react/drawer"
import { SlidersHorizontalIcon, XIcon } from "lucide-react"
import { useMediaQuery } from "@/lib/use-media-query"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/** One option chip: a toggle that is part of a single- or multi-select group. */
export function ToggleChip({ pressed, onClick, children, className }: { pressed: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn("min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ring-1 ring-white/12 transition-colors duration-(--dur-fast) hover:bg-muted aria-pressed:bg-primary/18 aria-pressed:text-foreground aria-pressed:ring-primary", className)}>
      {children}
    </button>
  )
}

/** A labelled row of chips where exactly one option is chosen. */
export function ChipChoice<T extends string>({ label, options, value, onChange, className }: {
  label: string
  options: readonly { value: T; label: React.ReactNode }[]
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map(option => <ToggleChip key={option.value} pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</ToggleChip>)}
    </div>
  )
}

export interface ActiveFilter { key: string; label: string; onRemove: () => void }

/** The active filters as removable chips, plus Reset (Phase 4.1). Hidden when nothing is active. */
export function FilterChips({ filters, onReset, className }: { filters: ActiveFilter[]; onReset: () => void; className?: string }) {
  if (!filters.length) return null
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} aria-label="Active filters">
      {filters.map(filter => (
        <button key={filter.key} type="button" onClick={filter.onRemove} aria-label={`Remove filter: ${filter.label}`}
          className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface-2 pr-3 pl-4 text-sm hover:bg-surface-3">
          {filter.label}<XIcon className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      ))}
      <Button variant="ghost" onClick={onReset}>Reset</Button>
    </div>
  )
}

/**
 * Extra filters in a drawer: a bottom sheet on phones, a panel from the
 * right on wider screens (Phase 4.1). Changes apply as they're made; Done closes it.
 */
export function FilterDrawer({ title = "Filters", activeCount = 0, onReset, children }: {
  title?: string
  activeCount?: number
  onReset?: () => void
  children: React.ReactNode
}) {
  const wide = useMediaQuery("(min-width: 768px)")
  return (
    <Drawer.Root swipeDirection={wide ? "right" : "down"}>
      <Drawer.Trigger data-slot="filter-trigger" render={<Button variant="outline" className="gap-2 rounded-full px-4" />}>
        <SlidersHorizontalIcon aria-hidden="true" />{title}{activeCount > 0 && <span className="rounded-full bg-primary px-1.5 text-2xs font-semibold text-primary-foreground tabular-nums">{activeCount}</span>}
      </Drawer.Trigger>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 bg-black opacity-[calc(0.6*(1-var(--drawer-swipe-progress)))] transition-opacity duration-(--dur-slow) data-starting-style:opacity-0 data-ending-style:opacity-0 data-swiping:duration-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end">
          <Drawer.Popup className={cn(
            "flex max-h-[85dvh] w-full flex-col overflow-hidden bg-surface-2 text-foreground outline-none transition-transform duration-(--dur-slow) ease-(--ease-out) data-swiping:select-none data-swiping:duration-0",
            "rounded-t-2xl [transform:translateY(var(--drawer-swipe-movement-y))] data-starting-style:[transform:translateY(100%)] data-ending-style:[transform:translateY(100%)]",
            "md:max-h-none md:w-[24rem] md:rounded-t-none md:rounded-l-2xl md:[transform:translateX(var(--drawer-swipe-movement-x))] md:data-starting-style:[transform:translateX(100%)] md:data-ending-style:[transform:translateX(100%)]",
          )}>
            <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25 md:hidden" />
            <Drawer.Content className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 px-(--gutter) pt-3 pb-2">
                <Drawer.Title className="font-display text-display-sm font-semibold">{title}</Drawer.Title>
                <Drawer.Close render={<Button variant="ghost" size="icon" aria-label="Close filters" />}><XIcon /></Drawer.Close>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-(--gutter) pb-4">{children}</div>
              <div className="flex gap-2 border-t border-border px-(--gutter) pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                {onReset && <Button variant="outline" className="flex-1" onClick={onReset}>Reset</Button>}
                <Drawer.Close render={<Button className="flex-1" />}>Done</Drawer.Close>
              </div>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

/** A titled section inside the filter drawer. */
export function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}
