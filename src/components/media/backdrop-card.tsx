"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { tmdbImage } from "@/lib/tmdb-image"
import { cn } from "@/lib/utils"
import { COUNTRY_EDGE } from "@/components/media/poster-card"

export interface BackdropCardProps {
  href: string
  title: string
  backdropPath: string | null
  /** Used when there is no backdrop. */
  posterPath?: string | null
  country?: string
  /** A line under the title, e.g. the next episode's air date. Phase 5 adds progress here. */
  meta?: React.ReactNode
  /** Controls below the artwork (Phase 5's +1 button). Kept outside the link. */
  children?: React.ReactNode
  className?: string
}

/** 16:9 backdrop with the title over a scrim. Used for in-progress shows (Phase 4.1). */
export function BackdropCard({ href, title, backdropPath, posterPath, country = "OTHER", meta, children, className }: BackdropCardProps) {
  const [failed, setFailed] = React.useState(false)
  const src = failed ? null : tmdbImage(backdropPath, "backdrop") ?? tmdbImage(posterPath, "backdrop")
  return (
    <article className={cn("relative flex min-w-0 flex-col gap-2", className)}>
      <div className={cn("relative aspect-video overflow-hidden rounded-lg bg-surface-1 ring-1 ring-white/8 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-[3px]", COUNTRY_EDGE[country] ?? COUNTRY_EDGE.OTHER)}>
        {src && <Image src={src} alt="" fill sizes="(min-width: 640px) 340px, 80vw" className="object-cover" onError={() => setFailed(true)} />}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-0/95 via-surface-0/30 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3">
          <h3 className="line-clamp-2 font-display text-display-sm leading-none font-semibold text-white">{title}</h3>
          {meta && <div className="text-xs text-white/75">{meta}</div>}
        </div>
        <Link href={href} aria-label={title} className="absolute inset-0 z-[1] rounded-lg outline-none transition-colors duration-(--dur-fast) hover:bg-white/5 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset" />
      </div>
      {children}
    </article>
  )
}

export function BackdropCardSkeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("skeleton aspect-video rounded-lg", className)} />
}
