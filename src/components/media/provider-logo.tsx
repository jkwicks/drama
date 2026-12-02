import Image from "next/image"
import { tmdbImage } from "@/lib/tmdb-image"
import { cn } from "@/lib/utils"

/** A streaming service as the interface shows it. `region` marks a stand-in listing, e.g. "US" (Phase 4.10). */
export interface ServiceBadge {
  id: number
  name: string
  logoPath: string | null
  region?: string
}

const SIZES = { xs: "size-5 rounded-[5px]", sm: "size-7 rounded-md", md: "size-9 rounded-lg", lg: "size-11 rounded-xl" } as const
const PIXELS = { xs: 20, sm: 28, md: 36, lg: 44 } as const

/** A service logo. A stand-in region (e.g. US) shows as a small marker in the corner. */
export function ProviderLogo({ provider, size = "sm", dim = false, className }: {
  provider: ServiceBadge
  size?: keyof typeof SIZES
  dim?: boolean
  className?: string
}) {
  const src = tmdbImage(provider.logoPath, "logo")
  const label = provider.region ? `${provider.name} (${provider.region} listing)` : provider.name
  return (
    <span title={label} className={cn("relative inline-flex shrink-0", dim && "opacity-50", className)}>
      <span className={cn("relative block overflow-hidden bg-surface-3 ring-1 ring-white/10", SIZES[size])}>
        {src
          ? <Image src={src} alt={label} fill sizes={`${PIXELS[size]}px`} className="object-cover" />
          : <span aria-label={label} className="flex size-full items-center justify-center text-2xs font-semibold text-muted-foreground">{provider.name.slice(0, 1)}</span>}
      </span>
      {provider.region && (
        <span aria-hidden="true" className="absolute -right-1 -bottom-1 rounded-sm bg-surface-0 px-0.5 text-[9px] leading-3 font-semibold text-amber-300 ring-1 ring-white/15">
          {provider.region}
        </span>
      )}
    </span>
  )
}

/** Up to `max` logos plus "+n". */
export function ProviderLogos({ providers, max = 3, size = "xs", dim = false }: {
  providers: ServiceBadge[]
  max?: number
  size?: keyof typeof SIZES
  dim?: boolean
}) {
  if (!providers.length) return null
  const visible = providers.slice(0, max)
  const extra = providers.length - visible.length
  return (
    <span className="flex items-center gap-1.5" aria-label={`On ${providers.map(p => p.region ? `${p.name} (${p.region} listing)` : p.name).join(", ")}`}>
      {visible.map(provider => <ProviderLogo key={`${provider.id}:${provider.region ?? ""}`} provider={provider} size={size} dim={dim} />)}
      {extra > 0 && <span className="text-2xs font-medium text-muted-foreground">+{extra}</span>}
    </span>
  )
}
