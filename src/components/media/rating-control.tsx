"use client"

import * as React from "react"
import { StarIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/**
 * A compact 1–10 rating (Phase 4.1): a button showing the rating, opening a
 * 5 × 2 grid of numbers that fits a 375px screen. Tapping the current
 * rating, or Clear, removes it.
 */
export function RatingControl({ value, onChange, disabled = false, disabledReason, className }: {
  value: number | null
  onChange: (rating: number | null) => void
  disabled?: boolean
  disabledReason?: string
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const choose = (rating: number | null) => { setOpen(false); onChange(rating) }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} title={disabled ? disabledReason : undefined}
        aria-label={value ? `Your rating: ${value} out of 10. Change rating` : "Rate this title"}
        className={cn("flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium ring-1 ring-white/12 hover:bg-muted disabled:opacity-50", className)}>
        <StarIcon className="size-4 text-rating" fill={value ? "currentColor" : "none"} aria-hidden="true" />
        <span className={cn(value && "font-semibold tabular-nums")}>{value ? `${value}/10` : "Rate"}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div role="radiogroup" aria-label="Rating out of 10" className="grid grid-cols-5 gap-1.5">
          {Array.from({ length: 10 }, (_, i) => i + 1).map(rating => (
            <button key={rating} type="button" role="radio" aria-checked={value === rating}
              onClick={() => choose(value === rating ? null : rating)}
              className={cn("flex size-11 items-center justify-center rounded-lg text-base font-semibold tabular-nums transition-colors duration-(--dur-fast)",
                value !== null && rating <= value ? "bg-rating/20 text-rating" : "bg-surface-3/60 hover:bg-surface-3",
                value === rating && "ring-2 ring-rating")}>
              {rating}
            </button>
          ))}
        </div>
        {value !== null && <button type="button" onClick={() => choose(null)} className="min-h-11 rounded-lg text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Clear rating</button>}
      </PopoverContent>
    </Popover>
  )
}
