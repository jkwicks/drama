"use client"

import { usePathname } from "next/navigation"
import { TAB_NAV, isActive } from "@/components/shell/nav-items"
import { RememberedLink } from "@/components/shell/remembered-link"

/** Fixed bottom tabs on phones: Home, Library, Search, Upcoming (Phase 4.2). */
export function TabBar() {
  const pathname = usePathname()
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-white/8 bg-surface-0/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
      <ul className="grid h-(--tab-bar) grid-cols-4">
        {TAB_NAV.map(({ href, label, icon: Icon }) => (
          <li key={href} className="flex">
            <RememberedLink href={href} aria-current={isActive(pathname, href) ? "page" : undefined}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-2xs font-medium text-muted-foreground aria-[current=page]:text-primary">
              <Icon className="size-5" aria-hidden="true" />
              {label}
            </RememberedLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
