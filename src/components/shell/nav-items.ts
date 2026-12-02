import { CompassIcon, HomeIcon, LibraryBigIcon, CalendarClockIcon, SearchIcon } from "lucide-react"

export const DESKTOP_NAV = [
  { href: "/", label: "Home" },
  { href: "/library", label: "Library" },
  { href: "/browse", label: "Browse" },
  { href: "/upcoming", label: "Upcoming" },
] as const

export const TAB_NAV = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/library", label: "Library", icon: LibraryBigIcon },
  { href: "/search", label: "Search", icon: SearchIcon },
  { href: "/upcoming", label: "Upcoming", icon: CalendarClockIcon },
] as const

export const BrowseIcon = CompassIcon

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)
}
