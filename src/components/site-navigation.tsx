"use client"
import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { QuickAddModal } from "@/components/quick-add-modal"
import { Button } from "@/components/ui/button"
import { restoreDrama } from "@/app/actions"
import { unwrap } from "@/lib/action-result"

export function SiteNavigation() {
  const pathname = usePathname()
  const router = useRouter()
  const [removed, setRemoved] = React.useState<string | null>(null)
  const [error, setError] = React.useState(false)
  React.useEffect(() => {
    const listener = (event: Event) => { setRemoved((event as CustomEvent<string>).detail); setError(false) }
    window.addEventListener("drama-removed", listener)
    return () => window.removeEventListener("drama-removed", listener)
  }, [])
  return <div className="sticky top-0 z-20 mx-auto w-full max-w-6xl border-b border-white/5 bg-slate-900/95 px-3 py-3 backdrop-blur-sm sm:px-6">
    <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-2">
      {[['/', 'Library'], ['/browse', 'Browse'], ['/upcoming', 'Upcoming']].map(([href, label]) => <Link key={href} href={href} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        try {
          const remembered = sessionStorage.getItem(`drama-url:${href}`)
          if (remembered && (remembered === href || remembered.startsWith(`${href}?`))) { event.preventDefault(); router.push(remembered) }
        } catch { /* Follow the regular link if storage is unavailable. */ }
      }} aria-current={pathname === href ? "page" : undefined} className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-muted aria-[current=page]:bg-muted">{label}</Link>)}
      <div className="ml-auto"><QuickAddModal /></div>
    </nav>
    {removed && <div role="status" className="flex items-center gap-3 text-sm">{error ? "Restore failed. Please retry." : "Title removed."}<Button variant="outline" onClick={async () => { try { unwrap(await restoreDrama(removed)); setRemoved(null) } catch { setError(true) } }}>Undo</Button><Button variant="ghost" onClick={() => setRemoved(null)}>Dismiss</Button></div>}
  </div>
}
