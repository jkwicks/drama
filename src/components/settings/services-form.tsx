"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CheckIcon, SearchIcon } from "lucide-react"
import { saveStreamingPreferences } from "@/app/actions/preferences"
import { errorMessage, unwrap } from "@/lib/action-result"
import { subscriptionProviderIds } from "@/lib/services"
import type { ServiceOption } from "@/lib/streaming-options"
import { STAND_IN_NOTE } from "@/lib/stand-ins"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ProviderLogo } from "@/components/media/provider-logo"
import { showToast } from "@/components/toast"

/**
 * My services (Phase 4.2): the service picker that used to be in the
 * Streaming preferences dialog. Saved once, on the server, for every device.
 * When Advanced › Watch region picks another region, the list shows that
 * region's services and Save switches the region.
 */
const COLLAPSED = 12

export function ServicesForm({ region, regionName, savedRegion, savedIds, services }: {
  region: string
  regionName: string
  savedRegion: string
  savedIds: number[]
  services: ServiceOption[]
}) {
  const router = useRouter()
  const switching = region !== savedRegion
  const [ids, setIds] = React.useState(switching ? [] : savedIds)
  const [filter, setFilter] = React.useState("")
  const [showAll, setShowAll] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const selected = new Set(subscriptionProviderIds(ids))
  const isOn = (service: ServiceOption) => service.providerIds.some(id => selected.has(id))
  const toggle = (service: ServiceOption) => setIds(current => isOn(service)
    ? current.filter(id => !subscriptionProviderIds([id]).some(variant => service.providerIds.includes(variant)))
    : [...new Set([...current, ...service.providerIds])])
  const query = filter.trim().toLowerCase()
  const yours = services.filter(isOn)
  const others = services.filter(service => !isOn(service) && (!query || service.name.toLowerCase().includes(query)))
  const savedSet = new Set(subscriptionProviderIds(savedIds))
  const dirty = switching || services.some(service => isOn(service) !== service.providerIds.some(id => savedSet.has(id)))

  async function save() {
    setSaving(true); setError(null)
    try {
      unwrap(await saveStreamingPreferences({ region, providerIds: ids }))
      showToast({ message: switching ? `Saved. Your region is now ${regionName}.` : "Saved your services." })
      router.replace("/settings")
      router.refresh()
    } catch (err) { setError(`${errorMessage(err)} Your selections are kept; try Save again.`) }
    finally { setSaving(false) }
  }

  const tile = (service: ServiceOption) => {
    const on = isOn(service)
    return (
      <li key={service.id}>
        <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(service)} disabled={saving}
          className={cn("flex min-h-14 w-full items-center gap-3 rounded-xl p-2 pr-3 text-left text-sm ring-1 transition-colors duration-(--dur-fast)",
            on ? "bg-primary/14 ring-primary" : "bg-surface-1 ring-white/8 hover:bg-surface-2")}>
          <ProviderLogo provider={service} size="md" />
          <span className="flex flex-1 flex-col">
            <span className="font-medium">{service.name}</span>
            {service.region && <span className="text-xs text-muted-foreground">{STAND_IN_NOTE}</span>}
          </span>
          <span className={cn("flex size-6 items-center justify-center rounded-full ring-1", on ? "bg-primary text-primary-foreground ring-primary" : "ring-white/25")}>
            {on && <CheckIcon className="size-4" aria-hidden="true" />}
          </span>
        </button>
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {switching && (
        <p role="status" className="rounded-xl bg-amber-400/10 p-3 text-sm ring-1 ring-amber-400/30">
          Choosing services for <strong>{regionName}</strong>. Saving switches your region from {savedRegion}. <Link href="/settings" className="inline-flex min-h-11 items-center underline underline-offset-2">Keep {savedRegion}</Link>
        </p>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Your services {yours.length > 0 && <span className="font-normal text-muted-foreground">({yours.length})</span>}</h3>
        {yours.length
          ? <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{yours.map(tile)}</ul>
          : <p className="text-sm text-muted-foreground">None yet. Pick the services you subscribe to below; Browse and your cards then show what&rsquo;s on them.</p>}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">More services in {regionName}</h3>
        <div className="relative max-w-sm">
          <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Find a service" aria-label="Find a service" className="pl-9" />
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{(showAll || query ? others : others.slice(0, COLLAPSED)).map(tile)}</ul>
        {!others.length && <p className="text-sm text-muted-foreground">No services match &ldquo;{filter}&rdquo;.</p>}
        {!showAll && !query && others.length > COLLAPSED && <Button variant="outline" className="self-start" onClick={() => setShowAll(true)}>Show all {others.length} services</Button>}
      </div>
      <div className={cn(dirty && "sticky bottom-[calc(var(--tab-bar)+env(safe-area-inset-bottom)+0.5rem)] md:bottom-4", "z-10 flex flex-wrap items-center gap-3 rounded-xl bg-surface-2/95 p-2 ring-1 ring-white/10 backdrop-blur-md")}>
        <Button disabled={saving || !dirty} onClick={save} className="min-w-28">{saving ? "Saving…" : "Save"}</Button>
        <span role="status" className="text-sm text-muted-foreground">{error ?? (dirty ? "Unsaved changes" : "Saved for all your devices")}</span>
      </div>
    </div>
  )
}
