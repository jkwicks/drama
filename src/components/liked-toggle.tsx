"use client"

import { HeartIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export function LikedToggle({
  value,
  onChange,
  disabled = false,
  className,
}: {
  value: boolean
  onChange: (liked: boolean) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={value ? "Unlike" : "Like"}
      disabled={disabled}
      onClick={() => onChange(!value)}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full bg-black/70 text-rose-400 backdrop-blur-sm transition-colors active:scale-90 disabled:opacity-50",
        className
      )}
    >
      <HeartIcon
        className="size-3.5"
        fill={value ? "currentColor" : "none"}
        strokeWidth={value ? 0 : 1.75}
      />
    </button>
  )
}
