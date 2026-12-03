import Link from "next/link"
import type { WatchStatus } from "@/generated/prisma/enums"
import { countryName } from "@/lib/regions"
import { PosterArt, StatusBadge, COUNTRY_EDGE } from "@/components/media/poster-card"
import { cn } from "@/lib/utils"

/**
 * A search result row: poster, titles, year, country and a line of synopsis.
 * With `href` the row opens the title page; without it (Replace match) it is
 * plain. `label` goes above the title; `children` holds quick actions.
 */
export function ResultRow({ href, title, originalTitle, posterPath, releaseYear, country, originCountry, synopsis, status, label, children }: {
  href?: string
  title: string
  originalTitle: string | null
  posterPath: string | null
  releaseYear: number | null
  country: string
  originCountry: string | null
  synopsis: string | null
  status?: WatchStatus | null
  label?: React.ReactNode
  children?: React.ReactNode
}) {
  const facts = [releaseYear, countryName(originCountry)].filter(Boolean)
  return (
    <article className="relative flex gap-3 rounded-xl p-2 ring-1 ring-transparent hover:bg-surface-1 hover:ring-white/8">
      {href && <Link href={href} className="absolute inset-0 z-[1] rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring" aria-label={`${title}${releaseYear ? ` (${releaseYear})` : ""}`} />}
      <div className={cn("relative aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-md bg-surface-1 ring-1 ring-white/8 before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-[2px] sm:w-20", COUNTRY_EDGE[country] ?? COUNTRY_EDGE.OTHER)}>
        <PosterArt posterPath={posterPath} title={title} sizes="80px" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {label && <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-base leading-tight font-semibold">{title}</h3>
          {status && <StatusBadge status={status} />}
        </div>
        {originalTitle && <p lang="und" className="truncate text-sm text-foreground/75">{originalTitle}</p>}
        {facts.length > 0 && <p className="text-xs text-muted-foreground">{facts.join(", ")}</p>}
        {synopsis && <p className="line-clamp-2 text-sm text-muted-foreground">{synopsis}</p>}
        {children && <div className="relative z-[2] mt-1 max-w-sm">{children}</div>}
      </div>
    </article>
  )
}
