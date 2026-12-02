"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { ClapperboardIcon, HeartIcon } from "lucide-react"
import type { WatchStatus } from "@/generated/prisma/enums"
import { STATUS_LABELS } from "@/lib/labels"
import { tmdbImage } from "@/lib/tmdb-image"
import { cn } from "@/lib/utils"
import { ProviderLogos, type ServiceBadge } from "@/components/media/provider-logo"

/** Thin top edge in the country's colour: the app's long-standing card marker. */
export const COUNTRY_EDGE: Record<string, string> = {
  KR: "before:bg-kr",
  CN: "before:bg-cn",
  OTHER: "before:bg-slate-500",
}

const STATUS_TONE: Record<WatchStatus, string> = {
  WATCHING: "bg-violet-500/90 text-white",
  PLAN_TO_WATCH: "bg-surface-0/85 text-foreground ring-1 ring-white/15",
  COMPLETED: "bg-emerald-600/90 text-white",
  DROPPED: "bg-surface-0/85 text-muted-foreground ring-1 ring-white/15",
}

export function StatusBadge({ status, className }: { status: WatchStatus; className?: string }) {
  return <span className={cn("rounded-md px-1.5 py-0.5 text-2xs font-semibold backdrop-blur-sm", STATUS_TONE[status], className)}>{STATUS_LABELS[status]}</span>
}

export function PosterArt({ posterPath, title, sizes, preload = false }: { posterPath: string | null; title: string; sizes: string; preload?: boolean }) {
  const [failed, setFailed] = React.useState(false)
  const src = failed ? null : tmdbImage(posterPath, "poster")
  return src
    ? <Image src={src} alt="" fill sizes={sizes} preload={preload} className="object-cover" onError={() => setFailed(true)} />
    : (
      <span className="flex size-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-surface-2 to-surface-1 px-3 text-center text-muted-foreground">
        <ClapperboardIcon className="size-7" aria-hidden="true" />
        <span className="text-xs leading-tight">{title}</span>
      </span>
    )
}

export interface PosterCardProps {
  href: string
  title: string
  year?: number | null
  posterPath: string | null
  country?: string
  /** Your services that carry the title, already filtered. */
  services?: ServiceBadge[]
  status?: WatchStatus | null
  liked?: boolean
  /** Extra line under the year, e.g. "Completed 1 Mar 2026" or an air date. */
  meta?: React.ReactNode
  /** Controls under the text (quick add buttons, the Library's status menu). Kept outside the link. */
  children?: React.ReactNode
  /** Overlay controls on the artwork (reorder handle). Give them `z-[2]` so they sit above the card's link. */
  overlay?: React.ReactNode
  sizes?: string
  className?: string
}

/** 2:3 poster with title, year, up to 3 of your services and a library status badge (Phase 4.1). */
export function PosterCard({ href, title, year, posterPath, country = "OTHER", services = [], status, liked, meta, children, overlay, sizes = "(min-width: 1024px) 200px, (min-width: 640px) 30vw, 45vw", className }: PosterCardProps) {
  return (
    <article className={cn("group/card relative flex min-w-0 flex-col gap-2", className)}>
      {/* One link covers the poster and text, so the whole card is one large tap target. */}
      <Link href={href} className="absolute inset-0 z-[1] rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring [&:hover+div]:ring-white/25" aria-label={`${title}${year ? ` (${year})` : ""}`} />
      <div className={cn("relative aspect-[2/3] overflow-hidden rounded-lg bg-surface-1 ring-1 ring-white/8 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-[3px]", COUNTRY_EDGE[country] ?? COUNTRY_EDGE.OTHER)}>
        <PosterArt posterPath={posterPath} title={title} sizes={sizes} />
        {(status || liked) && (
          <span className="pointer-events-none absolute top-2 left-2 z-[2] flex items-center gap-1">
            {status && <StatusBadge status={status} />}
            {liked && <span className="flex size-5 items-center justify-center rounded-md bg-surface-0/85" aria-label="Liked"><HeartIcon className="size-3 text-rose-400" fill="currentColor" strokeWidth={0} /></span>}
          </span>
        )}
        {overlay}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="line-clamp-2 text-sm leading-tight font-semibold group-hover/card:underline">{title}</h3>
        <div className="flex min-h-5 items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{year ?? "—"}</span>
          <ProviderLogos providers={services} />
        </div>
        {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
      </div>
      {children && <div className="relative z-[2]">{children}</div>}
    </article>
  )
}

/** Placeholder with the same footprint as PosterCard. */
export function PosterCardSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-2", className)}>
      <div className="skeleton aspect-[2/3] rounded-lg" />
      <div className="skeleton h-4 w-3/4 rounded" />
      <div className="skeleton h-3 w-1/3 rounded" />
    </div>
  )
}
