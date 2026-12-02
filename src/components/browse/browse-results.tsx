import { TvIcon } from "lucide-react"
import { getCatalogPage, type CatalogItem } from "@/lib/catalog"
import type { BrowseFilters } from "@/lib/browse-filters"
import { PosterCard, PosterCardSkeleton } from "@/components/media/poster-card"
import { QuickAdd } from "@/components/media/quick-add"
import { RetryButton } from "@/components/retry-button"
import { LoadMore, PendingFade } from "@/components/browse/browse-shell"

const GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"

function BrowseCard({ item }: { item: CatalogItem }) {
  return (
    <PosterCard href={`/title/${item.tmdbId}`} title={item.title} year={item.releaseYear} posterPath={item.posterPath}
      country={item.country} services={item.services} status={item.library?.status} liked={item.library?.liked}
      meta={item.providers === null ? "Availability unknown" : undefined}>
      <QuickAdd compact library={item.library}
        title={{ tmdbId: item.tmdbId, title: item.title, originalTitle: item.originalTitle, posterPath: item.posterPath, releaseYear: item.releaseYear, country: item.country }} />
    </PosterCard>
  )
}

/**
 * Pages 1 to `page`, appended in order (Phase 4.5). Loading them together
 * means a reload or Back shows the same list. A failed first page shows Retry;
 * a failed later page keeps what loaded.
 */
export async function BrowseResults({ filters, page }: { filters: BrowseFilters; page: number }) {
  const pages = await Promise.allSettled(Array.from({ length: page }, (_, i) => getCatalogPage({ ...filters, page: i + 1 })))
  const loaded = []
  for (const result of pages) { if (result.status === "fulfilled") loaded.push(result.value); else break }
  if (!loaded.length) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-3 py-16 text-sm text-muted-foreground">
        Couldn&rsquo;t load titles from TMDB. <RetryButton />
      </p>
    )
  }
  const seen = new Set<number>()
  const items = loaded.flatMap(p => p.items).filter(item => !seen.has(item.tmdbId) && seen.add(item.tmdbId))
  const totalPages = loaded[0].totalPages
  const failedLater = loaded.length < page

  return (
    <PendingFade className="flex flex-col gap-8">
      {filters.q.trim() && (
        <p className="text-xs text-muted-foreground">Search results can only be filtered and sorted within each page TMDB returns, so other pages may hold more matches.</p>
      )}
      {items.length > 0 ? (
        <ul className={GRID}>{items.map(item => <li key={item.tmdbId}><BrowseCard item={item} /></li>)}</ul>
      ) : (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
          <TvIcon className="size-8 opacity-50" aria-hidden="true" />
          <p className="text-sm">{loaded.length < totalPages ? "Nothing on this page matches. Load more to check the next one." : "No titles match these filters. Remove a filter or Reset."}</p>
        </div>
      )}
      {failedLater
        ? <p role="alert" className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t load more from TMDB. <RetryButton /></p>
        : loaded.length < totalPages && <LoadMore nextPage={loaded.length + 1} />}
    </PendingFade>
  )
}

export function BrowseResultsSkeleton() {
  return <div aria-busy="true" aria-label="Loading titles" className={GRID}>{Array.from({ length: 12 }, (_, i) => <PosterCardSkeleton key={i} />)}</div>
}
