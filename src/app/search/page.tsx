import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { matchesTitleSearch } from "@/lib/titles"
import { libraryMarks } from "@/lib/library-lookup"
import { firstLine, searchTmdb } from "@/lib/search"
import { SearchBox, MoreResults } from "@/components/search/search-box"
import { ResultRow } from "@/components/search/result-row"
import { QuickAdd } from "@/components/media/quick-add"
import { RetryButton } from "@/components/retry-button"

export const metadata: Metadata = { title: "Search · My Dramas" }

const LIBRARY_LIMIT = 6
const MAX_PAGES = 20

/** "In your library": matches on title, original title and alternative titles. */
async function LibraryMatches({ query }: { query: string }) {
  const rows = await prisma.drama.findMany({
    where: { removedAt: null },
    select: { id: true, tmdbId: true, title: true, originalTitle: true, altTitles: true, posterPath: true, releaseYear: true, country: true, originCountry: true, overview: true, status: true },
    orderBy: { title: "asc" },
  })
  const matches = rows.filter(d => matchesTitleSearch(d, query))
  if (!matches.length) return null
  return (
    <section aria-labelledby="library-results" className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3">
        <h2 id="library-results" className="font-display text-display-sm font-semibold">In your library <span className="text-muted-foreground tabular-nums">{matches.length}</span></h2>
        {matches.length > LIBRARY_LIMIT && <Link href={`/library?q=${encodeURIComponent(query)}`} className="flex min-h-11 items-center px-2 text-sm font-medium whitespace-nowrap text-primary">See all</Link>}
      </div>
      <ul className="grid gap-1 md:grid-cols-2">
        {matches.slice(0, LIBRARY_LIMIT).map(d => (
          <li key={d.id}>
            <ResultRow href={d.tmdbId ? `/title/${d.tmdbId}` : `/library?q=${encodeURIComponent(d.title)}`} title={d.title}
              originalTitle={d.originalTitle && d.originalTitle !== d.title ? d.originalTitle : null} posterPath={d.posterPath}
              releaseYear={d.releaseYear} country={d.country} originCountry={d.originCountry} synopsis={firstLine(d.overview)} status={d.status} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** "On TMDB": pages 1 to `page`, with quick Watchlist / Watched buttons and the in-library badge. */
async function TmdbMatches({ query, page }: { query: string; page: number }) {
  const pages = await Promise.allSettled(Array.from({ length: page }, (_, i) => searchTmdb(query, i + 1)))
  const loaded = []
  for (const result of pages) { if (result.status === "fulfilled") loaded.push(result.value); else break }
  if (!loaded.length) {
    console.warn("TMDB search failed:", pages[0].status === "rejected" && pages[0].reason instanceof Error ? pages[0].reason.message : "")
    return <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t search TMDB. <RetryButton /></p>
  }
  const seen = new Set<number>()
  const results = loaded.flatMap(p => p.results).filter(r => !seen.has(r.tmdbId) && seen.add(r.tmdbId))
  const marks = await libraryMarks(results.map(r => r.tmdbId))
  const totalPages = loaded[0].totalPages
  return (
    <section aria-labelledby="tmdb-results" className="flex flex-col gap-2">
      <h2 id="tmdb-results" className="font-display text-display-sm font-semibold">On TMDB</h2>
      {results.length ? (
        <ul className="grid gap-1 md:grid-cols-2">
          {results.map(r => (
            <li key={r.tmdbId}>
              <ResultRow href={`/title/${r.tmdbId}`} title={r.title} originalTitle={r.originalTitle} posterPath={r.posterPath}
                releaseYear={r.releaseYear} country={r.country} originCountry={r.originCountry} synopsis={firstLine(r.overview)} status={marks.get(r.tmdbId)?.status}>
                <QuickAdd library={marks.get(r.tmdbId) ?? null}
                  title={{ tmdbId: r.tmdbId, title: r.title, originalTitle: r.originalTitle, posterPath: r.posterPath, releaseYear: r.releaseYear, country: r.country }} />
              </ResultRow>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">TMDB has no shows matching &ldquo;{query}&rdquo;. Try the original title, or fewer words.</p>}
      {loaded.length < page
        ? <p role="alert" className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t load more results. <RetryButton /></p>
        : loaded.length < Math.min(totalPages, MAX_PAGES) && <MoreResults query={query} page={loaded.length + 1} />}
    </section>
  )
}

/**
 * Search (Phase 4.7), replacing Quick Add: your library first, then TMDB.
 * Rendered on the server from ?q= and ?page=, so Back returns to the results.
 */
export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const params = await searchParams
  const query = (typeof params.q === "string" ? params.q : "").trim().slice(0, 200)
  const rawPage = Number(typeof params.page === "string" ? params.page : 1)
  const page = Number.isInteger(rawPage) && rawPage > 1 ? Math.min(rawPage, MAX_PAGES) : 1
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-(--gutter) pt-6 pb-10">
      <h1 className="sr-only">Search</h1>
      <SearchBox initial={query} />
      {query ? (
        <Suspense key={query} fallback={<p role="status" className="text-sm text-muted-foreground">Searching…</p>}>
          <LibraryMatches query={query} />
          <TmdbMatches query={query} page={page} />
        </Suspense>
      ) : (
        <p className="text-sm text-muted-foreground">Find a show in your library or on TMDB by its English or original title. Add it from here, or open its page.</p>
      )}
    </div>
  )
}
