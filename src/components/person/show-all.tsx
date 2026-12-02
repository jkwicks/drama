"use client"

import * as React from "react"

/** Reveals talk, reality and news shows and 1–2 episode appearances on an actor page. */
export function ShowAll({ count, children }: { count: number; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  if (!count) return null
  return open ? <>{children}</> : (
    <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 items-center self-start rounded-full px-5 text-sm font-semibold ring-1 ring-white/15 hover:bg-muted">
      Show all ({count} more: talk and variety shows, short appearances)
    </button>
  )
}
