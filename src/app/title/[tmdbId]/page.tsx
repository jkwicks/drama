import { Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { getTitleDetails, type TitleDetails } from "@/lib/title-details"
import { parseTmdbSeasons } from "@/lib/tmdb-seasons"
import type { CreditEntry } from "@/lib/tmdb"
import { ActionBar } from "@/components/media/action-bar"
import { RailSkeleton } from "@/components/media/rail"
import { RetryButton } from "@/components/retry-button"
import { TitleHero, type HeroData } from "@/components/title/title-hero"
import { TitleMenu } from "@/components/title/title-menu"
import { SectionTabs } from "@/components/title/section-tabs"
import { WhereToWatch, WhereToWatchSkeleton } from "@/components/title/where-to-watch"
import { SeasonCards } from "@/components/title/season-cards"
import { History } from "@/components/title/history"
import { CastRow } from "@/components/title/cast-row"
import { SimilarRail } from "@/components/title/similar-rail"
import { countryName } from "@/lib/regions"
import { trackerFor, watchingSeasonChoice } from "@/lib/progress-rules"
import { localDateString } from "@/lib/date"
import { EpisodeTracker } from "@/components/tracking/episode-tracker"
import { ExternalLinks } from "@/components/person/external-links"

function parseId(raw: string): number | null {
  const id = Number(raw)
  return /^\d+$/.test(raw) && Number.isSafeInteger(id) && id > 0 ? id : null
}

/** TMDB details, or undefined when TMDB failed (null means TMDB has no such show). */
async function loadDetails(tmdbId: number): Promise<TitleDetails | null | undefined> {
  try { return await getTitleDetails(tmdbId) }
  catch (error) {
    console.warn(`TMDB title details failed for tv/${tmdbId}:`, error instanceof Error ? error.message : error)
    return undefined
  }
}

function loadLibrary(tmdbId: number) {
  return prisma.drama.findFirst({
    where: { tmdbId, removedAt: null },
    include: {
      credits: { include: { person: true }, orderBy: { order: "asc" } },
      viewings: {
        select: {
          id: true, seasonNumber: true, status: true, createdAt: true, isRewatch: true, episodeCount: true,
          startedAt: true, finishedAt: true, datesApproximate: true,
          episodes: { select: { episodeNumber: true, watchedAt: true }, orderBy: { episodeNumber: "asc" } },
        },
      },
    },
  })
}

export async function generateMetadata({ params }: PageProps<"/title/[tmdbId]">): Promise<Metadata> {
  const tmdbId = parseId((await params).tmdbId)
  if (!tmdbId) return { title: "Not found · My Dramas" }
  const details = await loadDetails(tmdbId)
  const title = details?.title ?? (await prisma.drama.findFirst({ where: { tmdbId }, select: { title: true } }))?.title
  return { title: title ? `${title} · My Dramas` : "My Dramas" }
}

function Section({ id, title, children, hideTitle = false }: { id: string; title: string; children: React.ReactNode; hideTitle?: boolean }) {
  return (
    <section id={id} aria-labelledby={hideTitle ? undefined : `${id}-title`} aria-label={hideTitle ? title : undefined} className="flex scroll-mt-32 flex-col gap-4">
      {!hideTitle && <h2 id={`${id}-title`} className="font-display text-display-sm font-semibold">{title}</h2>}
      {children}
    </section>
  )
}

/**
 * A title's own page (Phase 4.3), replacing the details pop-up: hero,
 * tracking buttons, then Overview, Where to watch, Seasons, History (library
 * titles, Phase 5.4), Cast and Similar.
 * Availability and Similar stream in behind their own Suspense boundaries;
 * if TMDB's details fail, a library title still shows what is stored.
 */
export default async function TitlePage({ params }: PageProps<"/title/[tmdbId]">) {
  const tmdbId = parseId((await params).tmdbId)
  if (!tmdbId) notFound()
  const [details, library, preferences] = await Promise.all([loadDetails(tmdbId), loadLibrary(tmdbId), getStreamingPreferences()])
  if (details === null && !library) notFound()

  if (!details && !library) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 px-(--gutter) py-16">
        <h1 className="font-display text-display font-bold">Couldn&rsquo;t load this title</h1>
        <p className="text-sm text-muted-foreground">TMDB didn&rsquo;t answer. It&rsquo;s not in your library, so there&rsquo;s nothing stored to show instead.</p>
        <RetryButton />
      </div>
    )
  }

  const stored = library && {
    title: library.title,
    originalTitle: library.originalTitle && library.originalTitle !== library.title ? library.originalTitle : null,
    posterPath: library.posterPath,
    backdropPath: library.backdropPath,
    releaseYear: library.releaseYear,
    country: library.country,
    originCountry: library.originCountry,
    genres: (library.genres ?? "").split(",").map(g => g.trim()).filter(Boolean),
    overview: library.overview,
  }
  // Your stored title wins (it may be an English name you kept); TMDB fills the rest.
  const hero: HeroData = {
    title: stored?.title ?? details!.title,
    originalTitle: stored ? stored.originalTitle ?? details?.originalTitle ?? null : details!.originalTitle,
    posterPath: details?.posterPath ?? stored?.posterPath ?? null,
    backdropPath: details?.backdropPath ?? stored?.backdropPath ?? null,
    releaseYear: details?.releaseYear ?? stored?.releaseYear ?? null,
    country: details?.country ?? stored!.country,
    originCountry: details?.originCountry ?? stored?.originCountry ?? null,
    genres: details?.genres ?? stored?.genres ?? [],
    voteAverage: details?.voteAverage ?? 0,
    status: details?.status ?? library?.tmdbShowStatus ?? null,
    numberOfSeasons: details?.numberOfSeasons ?? null,
    numberOfEpisodes: details?.numberOfEpisodes ?? null,
  }
  const overview = details?.overview ?? stored?.overview ?? null
  const seasons = details?.seasons ?? parseTmdbSeasons(library?.tmdbSeasons).map(s => ({
    seasonNumber: s.n, name: s.name ?? `Season ${s.n}`, episodeCount: s.episodes, airYear: s.airDate ? Number(s.airDate.slice(0, 4)) : null, airDate: s.airDate, posterPath: null,
  }))
  // Library titles use the stored cast (DramaCredit); others the live TMDB credits.
  const libraryCast: CreditEntry[] = (library?.credits ?? []).map(credit => ({
    personId: credit.personId, name: credit.person.name, profilePath: credit.person.profilePath,
    character: credit.character, order: credit.order, episodeCount: credit.episodeCount,
  }))
  const cast = libraryCast.length ? libraryCast : details?.cast ?? []
  // Watching asks which aired season (Phase 5.5); TMDB's live list, else the stored one.
  const seasonInfo = details?.seasons.length
    ? details.seasons.map(s => ({ n: s.seasonNumber, episodes: s.episodeCount, airDate: s.airDate, name: s.name }))
    : parseTmdbSeasons(library?.tmdbSeasons)
  const choice = watchingSeasonChoice(library?.viewings ?? [], seasonInfo, localDateString())
  const watchingChoice = {
    seasons: choice.seasons.map(n => ({ n, name: seasonInfo.find(s => s.n === n)?.name ?? `Season ${n}` })),
    defaultSeason: choice.defaultSeason,
  }
  // The season in progress, or the next one to watch (Phase 5.3). None for a dropped show.
  const tracker = library && library.status !== "DROPPED"
    ? trackerFor(library.id, library.viewings, parseTmdbSeasons(library.tmdbSeasons), localDateString(), true)
    : null

  const sections = [
    { id: "overview", label: "Overview" },
    { id: "watch", label: "Where to watch" },
    { id: "seasons", label: "Seasons" },
    ...(library ? [{ id: "history", label: "History" }] : []),
    { id: "cast", label: "Cast" },
    { id: "similar", label: "Similar" },
  ]

  return (
    <article className="flex flex-col">
      <TitleHero data={hero} menu={library ? <TitleMenu drama={{ id: library.id, title: library.title, status: library.status, tmdbId: library.tmdbId, originalTitle: library.originalTitle, posterPath: library.posterPath, releaseYear: library.releaseYear, country: library.country, originCountry: library.originCountry, overview: library.overview }} /> : undefined}>
        <ActionBar className="mt-2" watchingChoice={watchingChoice}
          title={{ tmdbId, title: hero.title, originalTitle: hero.originalTitle, posterPath: hero.posterPath, releaseYear: hero.releaseYear, country: hero.country as "KR" | "CN" | "OTHER" }}
          library={library ? { id: library.id, status: library.status, liked: library.liked, rating: library.rating } : null} />
        {tracker && (
          <div className="flex max-w-md flex-col gap-1 rounded-xl bg-surface-1/80 p-3 ring-1 ring-white/8 backdrop-blur-md">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{library?.status === "WATCHING" ? "Watching" : "Up next"}</p>
            <EpisodeTracker tracker={tracker} title={hero.title} />
          </div>
        )}
      </TitleHero>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-(--gutter) pt-6 pb-10">
        {!details && (
          <p role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-1 p-3 text-sm text-muted-foreground ring-1 ring-white/8">
            TMDB didn&rsquo;t answer, so this shows what&rsquo;s stored in your library. <RetryButton />
          </p>
        )}
        <SectionTabs sections={sections} />

        <Section id="overview" title="Overview">
          {overview ? <p className="max-w-[68ch] text-base leading-relaxed text-foreground/90">{overview}</p> : <p className="text-sm text-muted-foreground">No synopsis on TMDB yet.</p>}
          <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            {hero.originalTitle && <><dt className="text-muted-foreground">Original title</dt><dd lang="und">{hero.originalTitle}</dd></>}
            {hero.originCountry && <><dt className="text-muted-foreground">Country</dt><dd>{countryName(hero.originCountry)}</dd></>}
            {hero.status && <><dt className="text-muted-foreground">Status</dt><dd>{hero.status}</dd></>}
            {details && details.voteCount > 0 && <><dt className="text-muted-foreground">TMDB score</dt><dd>{details.voteAverage.toFixed(1)} / 10 from {details.voteCount.toLocaleString("en-AU")} votes</dd></>}
          </dl>
          <Suspense fallback={null}><ExternalLinks kind="tv" tmdbId={tmdbId} /></Suspense>
        </Section>

        <Section id="watch" title={`Where to watch in ${countryName(preferences.region) ?? preferences.region}`}>
          <Suspense fallback={<WhereToWatchSkeleton />}>
            <WhereToWatch tmdbId={tmdbId} region={preferences.region} providerIds={preferences.providerIds} />
          </Suspense>
        </Section>

        <Section id="seasons" title="Seasons">
          <SeasonCards seasons={seasons} fallbackPoster={hero.posterPath} title={hero.title}
            library={library ? { dramaId: library.id, viewings: library.viewings } : null} />
        </Section>

        {library && (
          <Section id="history" title="History">
            <History dramaId={library.id} title={hero.title} viewings={library.viewings} />
          </Section>
        )}

        <Section id="cast" title="Cast" hideTitle>
          <CastRow cast={cast} />
        </Section>

        <Section id="similar" title="Similar" hideTitle>
          <Suspense fallback={<RailSkeleton title="Similar" />}>
            <SimilarRail tmdbId={tmdbId} />
          </Suspense>
        </Section>
      </div>
    </article>
  )
}
