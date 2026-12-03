"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Section links that stay below the top bar while scrolling (Phase 4.3),
 * marking the section currently in view. Phase 5 adds History.
 */
export function SectionTabs({ sections }: { sections: { id: string; label: string }[] }) {
  const [active, setActive] = React.useState(sections[0]?.id)
  // A link such as /title/1#history (the card menu's History) arrives before
  // the page has streamed in, so the browser's own jump misses: scroll once mounted.
  React.useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (!sections.some(s => s.id === id)) return
    const frame = requestAnimationFrame(() => { document.getElementById(id)?.scrollIntoView(); setActive(id) })
    return () => cancelAnimationFrame(frame)
  }, [sections])
  React.useEffect(() => {
    const visible = new Map<string, number>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) visible.set(entry.target.id, entry.isIntersecting ? entry.boundingClientRect.top : Infinity)
      const top = [...visible.entries()].filter(([, y]) => y !== Infinity).sort((a, b) => a[1] - b[1])[0]
      if (top) setActive(top[0])
    }, { rootMargin: "-120px 0px -55% 0px" })
    for (const { id } of sections) { const el = document.getElementById(id); if (el) observer.observe(el) }
    return () => observer.disconnect()
  }, [sections])

  return (
    <nav aria-label="Sections" className="sticky top-(--top-bar) z-30 -mx-(--gutter) border-b border-white/6 bg-surface-0/92 backdrop-blur-md">
      <ul className="rail-scroll flex gap-1 overflow-x-auto px-(--gutter)">
        {sections.map(({ id, label }) => (
          <li key={id} className="shrink-0">
            <a href={`#${id}`} aria-current={active === id ? "location" : undefined}
              onClick={() => setActive(id)}
              className={cn("relative flex min-h-12 items-center px-3 text-sm font-medium text-muted-foreground hover:text-foreground",
                "aria-[current=location]:text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:opacity-0 aria-[current=location]:after:opacity-100")}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
