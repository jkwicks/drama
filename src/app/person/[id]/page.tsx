import { Suspense } from "react"
import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { after } from "next/server"
import { UserRoundIcon } from "lucide-react"
import { prisma } from "@/lib/prisma"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { loadPerson, refreshPersonLater } from "@/lib/person-data"
import { isMinorCredit, otherTv, type PersonTvCredit } from "@/lib/person"
import { yourServicesFor } from "@/lib/my-services"
import { watchingProgress } from "@/lib/progress"
import { formatEstimatedDate } from "@/lib/date"
import { tmdbImage } from "@/lib/tmdb-image"
import { PosterCard, PosterCardSkeleton } from "@/components/media/poster-card"
import { QuickAdd } from "@/components/media/quick-add"
import { RetryButton } from "@/components/retry-button"
import { ExternalLinks } from "@/components/person/external-links"
import { ShowAll } from "@/components/person/show-all"

const GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"

function parseId(raw: string): number | null {
  const id = Number(raw)
  return /^\d+$/.test(raw) && Number.isSafeInteger(id) && id > 0 ? id : null
}

function countryOf(credit: PersonTvCredit): "KR" | "CN" | "OTHER" {
  const origin = credit.originCountry
  if (origin === "KR" || (!origin && credit.originalLanguage === "ko")) return "KR"
  if (origin === "CN" || origin === "TW" || origin === "HK" || (!origin && credit.originalLanguage === "zh")) return "CN"
  return "OTHER"
}

export async function generateMetadata({ params }: PageProps<"/person/[id]">): Promise<Metadata> {
  const id = parseId((await params).id)
  const name = id ? (await prisma.person.findUnique({ where: { id }, select: { name: true } }))?.name : null
  return { title: name ? `${name} · My Dramas` : "Actor · My Dramas" }
}

function Photo({ path, name }: { path: string | null; name: string }) {
  const src = tmdbImage(path, "profile")
  return (
    <div className="relative aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-xl bg-surface-1 ring-1 ring-white/10 sm:w-40">
      {src ? <Image src={src} alt={name} fill preload sizes="160px" className="object-cover" />
        : <span className="flex size-full items-center justify-center text-muted-foreground"><UserRoundIcon className="size-10" aria-hidden="true" /></span>}
    </div>
  )
}

/** Also known as, birthday, place of birth and biography, from TMDB (streams in on a first visit). */
async function PersonDetails({ id, withHeader }: { id: number; withHeader: boolean }) {
  let lookup
  try { lookup = await loadPerson(id) } catch (error) {
    console.warn(`TMDB person ${id} failed:`, error instanceof Error ? error.message : error)
    if (withHeader) return <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t load this person from TMDB. <RetryButton /></p>
    return <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Details unavailable: TMDB didn&rsquo;t answer. <RetryButton /></p>
  }
  if (!lookup) notFound()
  const person = lookup.data
  const born = [formatEstimatedDate(person.birthday), person.placeOfBirth].filter(Boolean).join(", ")
  const body = (
    <div className="flex min-w-0 flex-col gap-3">
      {person.alsoKnownAs.length > 0 && <p lang="und" className="text-sm text-foreground/80">Also known as {person.alsoKnownAs.join(", ")}</p>}
      {born && <p className="text-sm text-muted-foreground">Born {born}{person.deathday ? `. Died ${formatEstimatedDate(person.deathday)}` : ""}</p>}
      {person.biography && (
        <details className="group max-w-[68ch]">
          <summary className="cursor-pointer list-none text-sm leading-relaxed text-foreground/90 [&::-webkit-details-marker]:hidden">
            <span className="line-clamp-4 group-open:line-clamp-none">{person.biography}</span>
            <span className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary group-open:hidden">Read more</span>
          </summary>
        </details>
      )}
    </div>
  )
  if (!withHeader) return body
  return (
    <div className="flex items-start gap-4 sm:gap-6">
      <Photo path={person.profilePath} name={person.name} />
      <div className="flex min-w-0 flex-col gap-3">
        <h1 className="font-display text-display-lg leading-none font-bold">{person.name}</h1>
        {body}
      </div>
    </div>
  )
}

/** "Other TV": their shows not in your library, newest first; talk/reality/news and 1–2 episode roles behind "Show all". */
async function OtherTv({ id, libraryTmdbIds }: { id: number; libraryTmdbIds: Set<number> }) {
  let lookup
  try { lookup = await loadPerson(id) } catch {
    return <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t load their other shows from TMDB. <RetryButton /></p>
  }
  if (!lookup) return null
  const stale = lookup.stale
  after(() => refreshPersonLater(id, stale))
  const credits = otherTv(lookup.data.credits, libraryTmdbIds)
  const main = credits.filter(c => !isMinorCredit(c))
  const minor = credits.filter(c => isMinorCredit(c))
  const card = (c: PersonTvCredit) => (
    <li key={c.tmdbId}>
      <PosterCard href={`/title/${c.tmdbId}`} title={c.title} year={c.firstAirDate ? Number(c.firstAirDate.slice(0, 4)) : null}
        posterPath={c.posterPath} country={countryOf(c)}
        meta={[c.character && `as ${c.character}`, c.episodeCount && `${c.episodeCount} ep${c.episodeCount === 1 ? "" : "s"}`].filter(Boolean).join(", ") || undefined}>
        <QuickAdd compact library={null}
          title={{ tmdbId: c.tmdbId, title: c.title, originalTitle: c.originalTitle, posterPath: c.posterPath, releaseYear: c.firstAirDate ? Number(c.firstAirDate.slice(0, 4)) : null, country: countryOf(c) }} />
      </PosterCard>
    </li>
  )
  if (!credits.length) return <p className="text-sm text-muted-foreground">TMDB lists no other TV for them.</p>
  return (
    <div className="flex flex-col gap-6">
      {main.length > 0 ? <ul className={GRID}>{main.map(card)}</ul> : <p className="text-sm text-muted-foreground">Only talk and variety shows or short appearances.</p>}
      <ShowAll count={minor.length}><ul className={GRID}>{minor.map(card)}</ul></ShowAll>
    </div>
  )
}

/**
 * An actor's page (Phase 4.8). The header (for anyone in your library's cast)
 * and "In your library" come from the database and render at once; TMDB
 * details, "Other TV" and the MyDramaList / AsianWiki links stream in.
 */
export default async function PersonPage({ params }: PageProps<"/person/[id]">) {
  const id = parseId((await params).id)
  if (!id) notFound()
  const [stored, credits, { region, providerIds }] = await Promise.all([
    prisma.person.findUnique({ where: { id } }),
    prisma.dramaCredit.findMany({
      where: { personId: id, drama: { removedAt: null } },
      include: { drama: { include: { viewings: { select: { seasonNumber: true, status: true, episodeCount: true, _count: { select: { episodes: true } } } } } } },
      orderBy: { drama: { title: "asc" } },
    }),
    getStreamingPreferences(),
  ])
  const libraryTmdbIds = new Set(credits.map(c => c.drama.tmdbId).filter((t): t is number => t !== null))

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-(--gutter) pt-6 pb-10">
      <section aria-label="About" className="flex flex-col gap-4">
        {stored ? (
          <div className="flex items-start gap-4 sm:gap-6">
            <Photo path={stored.profilePath} name={stored.name} />
            <div className="flex min-w-0 flex-col gap-3">
              <h1 className="font-display text-display-lg leading-none font-bold">{stored.name}</h1>
              <Suspense fallback={<div className="flex flex-col gap-2"><div className="skeleton h-4 w-56 rounded" /><div className="skeleton h-16 w-full max-w-xl rounded" /></div>}>
                <PersonDetails id={id} withHeader={false} />
              </Suspense>
            </div>
          </div>
        ) : (
          <Suspense fallback={<div className="flex gap-4"><div className="skeleton aspect-[2/3] w-28 rounded-xl sm:w-40" /><div className="flex flex-1 flex-col gap-3"><div className="skeleton h-10 w-2/3 rounded" /><div className="skeleton h-16 w-full rounded" /></div></div>}>
            <PersonDetails id={id} withHeader />
          </Suspense>
        )}
        <Suspense fallback={null}><ExternalLinks kind="person" tmdbId={id} /></Suspense>
      </section>

      {credits.length > 0 && (
        <section aria-labelledby="in-library" className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-3">
            <h2 id="in-library" className="font-display text-display-sm font-semibold">In your library <span className="text-muted-foreground tabular-nums">{credits.length}</span></h2>
            <Link href={`/library?person=${id}`} className="flex min-h-11 items-center px-2 text-sm font-medium whitespace-nowrap text-primary">Show in my library</Link>
          </div>
          <ul className={GRID}>
            {credits.map(({ drama, character }) => {
              const progress = drama.status === "WATCHING" ? watchingProgress(drama.viewings) : null
              const meta = [
                character && `as ${character}`,
                drama.rating && `Rated ${drama.rating}/10`,
                progress && (progress.total ? `S${progress.seasonNumber}: ${progress.watched} of ${progress.total}` : `S${progress.seasonNumber}: ${progress.watched} watched`),
              ].filter(Boolean).join(". ")
              return (
                <li key={drama.id}>
                  <PosterCard href={drama.tmdbId ? `/title/${drama.tmdbId}` : "/library"} title={drama.title} year={drama.releaseYear}
                    posterPath={drama.posterPath} country={drama.country} status={drama.status} liked={drama.liked}
                    services={yourServicesFor(drama.watchProviders, region, providerIds)} meta={meta || undefined} />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="other-tv" className="flex flex-col gap-4">
        <h2 id="other-tv" className="font-display text-display-sm font-semibold">Other TV</h2>
        <Suspense fallback={<div className={GRID}>{Array.from({ length: 6 }, (_, i) => <PosterCardSkeleton key={i} />)}</div>}>
          <OtherTv id={id} libraryTmdbIds={libraryTmdbIds} />
        </Suspense>
      </section>
    </div>
  )
}
