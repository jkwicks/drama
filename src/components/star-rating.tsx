"use client"

import * as React from "react"
import { StarIcon } from "lucide-react"
import { cn } from "@/lib/utils"

function Star({
  filled,
  className,
  ...props
}: React.ComponentProps<"button"> & { filled: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground/40 transition-colors active:scale-90",
        filled && "text-amber-400",
        className
      )}
      {...props}
    >
      <StarIcon
        className="size-6"
        fill={filled ? "currentColor" : "none"}
        strokeWidth={filled ? 0 : 1.75}
      />
    </button>
  )
}

export function StarRating({
  value,
  onChange,
  disabled = false,
}: {
  value: number | null
  onChange: (rating: number | null) => void
  disabled?: boolean
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label="Rating"
    >
      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
        <Star
          key={n}
          filled={value !== null && n <= value}
          disabled={disabled}
          aria-pressed={value === n}
          aria-label={`${n} star${n === 1 ? "" : "s"}`}
          onClick={() => onChange(value === n ? null : n)}
        />
      ))}
    </div>
  )
}
