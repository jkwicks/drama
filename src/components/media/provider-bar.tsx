"use client"

import { cn } from "@/lib/utils"
import { ProviderLogo, type ServiceBadge } from "@/components/media/provider-logo"

export interface ProviderToggle extends ServiceBadge {
  /** Stable key used in the URL, e.g. "8" or "344". */
  key: string
  count?: number
}

/**
 * A row of service logos you can toggle, with "All services" to clear them
 * (Phase 4.1). Selecting nothing means no service filter.
 */
export function ProviderBar({ providers, selected, onChange, label = "Filter by service", className }: {
  providers: ProviderToggle[]
  selected: string[]
  onChange: (selected: string[]) => void
  label?: string
  className?: string
}) {
  const chosen = new Set(selected)
  const toggle = (key: string) => onChange(chosen.has(key) ? selected.filter(k => k !== key) : [...selected, key])
  return (
    <div role="group" aria-label={label} className={cn("rail-scroll -mx-(--gutter) flex items-center gap-2 overflow-x-auto px-(--gutter) py-1", className)}>
      <button type="button" aria-pressed={chosen.size === 0} onClick={() => onChange([])}
        className="min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ring-1 ring-white/12 transition-colors duration-(--dur-fast) aria-pressed:bg-foreground aria-pressed:text-background hover:bg-muted aria-pressed:hover:bg-foreground">
        All services
      </button>
      {providers.map(provider => {
        const on = chosen.has(provider.key)
        return (
          <button key={provider.key} type="button" aria-pressed={on} onClick={() => toggle(provider.key)}
            aria-label={`${provider.name}${provider.region ? ` (${provider.region} listing)` : ""}${provider.count !== undefined ? `, ${provider.count} titles` : ""}`}
            className={cn("flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1 pr-3 pl-1 ring-1 transition-colors duration-(--dur-fast)",
              on ? "bg-primary/18 ring-primary" : "ring-white/12 hover:bg-muted")}>
            <ProviderLogo provider={provider} size="md" dim={!on && chosen.size > 0} className="[&>span:first-child]:rounded-full" />
            {provider.count !== undefined && <span className="text-sm tabular-nums text-muted-foreground">{provider.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
