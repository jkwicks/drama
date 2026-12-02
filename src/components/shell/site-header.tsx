"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { SearchIcon, SettingsIcon } from "lucide-react"
import { BrowseIcon, DESKTOP_NAV, isActive } from "@/components/shell/nav-items"
import { RememberedLink } from "@/components/shell/remembered-link"
import { cn } from "@/lib/utils"

function SearchField() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const current = pathname === "/search" ? params.get("q") ?? "" : ""
  const [query, setQuery] = React.useState(current)
  const [previous, setPrevious] = React.useState(current)
  if (current !== previous) { setPrevious(current); setQuery(current) }
  return (
    <form role="search" action="/search" className="relative w-full max-w-xs" onSubmit={event => {
      event.preventDefault()
      const q = query.trim()
      router.push(q ? `/search?q=${encodeURIComponent(q)}` : "/search")
    }}>
      <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input name="q" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search titles"
        aria-label="Search your library and TMDB"
        className="h-11 w-full rounded-full bg-surface-2 pr-3 pl-9 text-sm ring-1 ring-white/8 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
    </form>
  )
}

/** Desktop: a top bar with every section, search and Settings. Phone: a compact bar with Browse and Settings (Phase 4.2). */
export function SiteHeader() {
  const pathname = usePathname()
  return (
    <header className="sticky top-0 z-40 border-b border-white/6 bg-surface-0/90 backdrop-blur-md">
      <div className="mx-auto flex h-(--top-bar) w-full max-w-7xl items-center gap-2 px-(--gutter)">
        <Link href="/" className="mr-2 flex min-h-11 items-center font-display text-2xl leading-none font-bold tracking-tight">
          My Dramas
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {DESKTOP_NAV.map(({ href, label }) => (
            <RememberedLink key={href} href={href} aria-current={isActive(pathname, href) ? "page" : undefined}
              className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground aria-[current=page]:text-foreground aria-[current=page]:underline aria-[current=page]:decoration-primary aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8">
              {label}
            </RememberedLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <div className="hidden md:block"><React.Suspense><SearchField /></React.Suspense></div>
          <RememberedLink href="/browse" aria-label="Browse" aria-current={isActive(pathname, "/browse") ? "page" : undefined}
            className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:text-primary md:hidden">
            <BrowseIcon className="size-5" />
          </RememberedLink>
          <Link href="/settings" aria-label="Settings" aria-current={isActive(pathname, "/settings") ? "page" : undefined}
            className={cn("flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:text-primary")}>
            <SettingsIcon className="size-5" />
          </Link>
        </div>
      </div>
    </header>
  )
}
