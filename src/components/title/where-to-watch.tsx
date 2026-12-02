import { ExternalLinkIcon } from "lucide-react"
import { getTitleAvailability } from "@/lib/title-details"
import { countryName } from "@/lib/regions"
import { ProviderLogo } from "@/components/media/provider-logo"
import { RetryButton } from "@/components/retry-button"
import type { AvailableService } from "@/lib/availability"
import { STAND_IN_NOTE } from "@/lib/stand-ins"

function OfferNote({ service }: { service: AvailableService }) {
  if (!service.offers.length) return null
  return <span className="text-xs text-muted-foreground">{service.offers.map(o => o === "rent" ? "Rent" : "Buy").join(" or ")}</span>
}

/**
 * Where to watch in your region (Phase 4.3): Subscription / Free / With ads /
 * Rent or buy, your services first with a "Yours" badge. "Watch" opens
 * TMDB's watch page for the title: TMDB gives no direct links into apps.
 */
export async function WhereToWatch({ tmdbId, region, providerIds }: { tmdbId: number; region: string; providerIds: number[] }) {
  let availability
  try {
    availability = await getTitleAvailability(tmdbId, region, providerIds)
  } catch (error) {
    console.warn(`TMDB watch-providers lookup failed for tv/${tmdbId}:`, error instanceof Error ? error.message : error)
    return <p role="status" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Availability unknown: TMDB didn&rsquo;t answer. <RetryButton /></p>
  }
  const place = countryName(region) ?? region
  if (!availability.groups.length) {
    return <p className="text-sm text-muted-foreground">No streaming, rental or purchase options are listed in {place}.</p>
  }
  return (
    <div className="flex flex-col gap-5">
      {availability.groups.map(group => (
        <div key={group.key} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{group.label}</h3>
          {group.key === "standin" && <p className="-mt-1 text-xs text-muted-foreground">{STAND_IN_NOTE}. Viki licenses shows region by region.</p>}
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {group.services.map(service => (
              <li key={service.id} className={`flex min-h-16 items-center gap-3 rounded-xl p-2 pr-2 ring-1 ${service.yours ? "bg-rating/8 ring-rating/40" : "bg-surface-1 ring-white/8"}`}>
                <ProviderLogo provider={service} size="lg" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{service.name}</span>
                  <span className="flex items-center gap-2">
                    {service.yours && <span className="rounded bg-rating/20 px-1.5 text-2xs font-semibold text-rating">Yours</span>}
                    <OfferNote service={service} />
                  </span>
                </div>
                {availability.link && (
                  <a href={availability.link} target="_blank" rel="noopener noreferrer" aria-label={`Watch on ${service.name} (opens TMDB's watch page)`}
                    className={`flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${service.yours ? "bg-primary text-primary-foreground hover:bg-primary/85" : "ring-1 ring-white/15 hover:bg-muted"}`}>
                    Watch<ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Availability in {place} from JustWatch, via TMDB. &ldquo;Watch&rdquo; opens TMDB&rsquo;s watch page for this title, which links on to each service. No prices are available.</p>
    </div>
  )
}

export function WhereToWatchSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading availability" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
    </div>
  )
}
