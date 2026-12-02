import Image from "next/image"
import { StarIcon } from "lucide-react"
import { tmdbImage } from "@/lib/tmdb-image"
import { countryName } from "@/lib/regions"
import { PosterArt, COUNTRY_EDGE } from "@/components/media/poster-card"
import { cn } from "@/lib/utils"

export interface HeroData {
  title: string
  originalTitle: string | null
  posterPath: string | null
  backdropPath: string | null
  releaseYear: number | null
  country: string
  originCountry: string | null
  genres: string[]
  voteAverage: number
  status: string | null
  numberOfSeasons: number | null
  numberOfEpisodes: number | null
}

function plural(count: number, word: string) { return `${count} ${word}${count === 1 ? "" : "s"}` }

/** Full-width backdrop with poster, titles and facts (Phase 4.3). `menu` sits top right; `children` goes under the facts. */
export function TitleHero({ data, menu, children }: { data: HeroData; menu?: React.ReactNode; children?: React.ReactNode }) {
  const backdrop = tmdbImage(data.backdropPath, "hero")
  const facts = [
    data.releaseYear ? String(data.releaseYear) : null,
    countryName(data.originCountry) ?? (data.country === "KR" ? "South Korea" : data.country === "CN" ? "China" : null),
    data.numberOfSeasons && data.numberOfSeasons > 1 ? plural(data.numberOfSeasons, "season") : null,
    data.numberOfEpisodes ? plural(data.numberOfEpisodes, "episode") : null,
    data.status,
  ].filter((fact): fact is string => Boolean(fact))

  return (
    <section aria-labelledby="title-heading" className="relative isolate">
      <div className="absolute inset-x-0 top-0 -z-10 h-[min(62vw,34rem)] overflow-hidden md:h-[30rem]">
        {backdrop && <Image src={backdrop} alt="" fill preload sizes="100vw" className="object-cover object-top opacity-70" />}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-0 via-surface-0/70 to-surface-0/10" />
        <div className="absolute inset-0 bg-gradient-to-r from-surface-0/80 via-transparent to-transparent" />
      </div>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-(--gutter) pt-[max(28vw,7rem)] md:flex-row md:items-end md:gap-8 md:pt-40">
        <div className={cn("relative hidden aspect-[2/3] w-52 shrink-0 overflow-hidden rounded-xl bg-surface-1 shadow-2xl ring-1 ring-white/10 md:block before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-[3px]", COUNTRY_EDGE[data.country] ?? COUNTRY_EDGE.OTHER)}>
          <PosterArt posterPath={data.posterPath} title={data.title} sizes="208px" preload />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {menu && <div className="absolute top-4 right-(--gutter)">{menu}</div>}
          <div>
            <h1 id="title-heading" className="font-display text-display-lg leading-[0.95] font-bold text-balance md:text-[3.5rem]">{data.title}</h1>
            {data.originalTitle && <p lang="und" className="mt-1 text-lg text-foreground/80">{data.originalTitle}</p>}
          </div>
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground/85">
            {data.voteAverage > 0 && (
              <li className="flex items-center gap-1 font-semibold text-rating"><StarIcon className="size-4" fill="currentColor" strokeWidth={0} aria-hidden="true" />{data.voteAverage.toFixed(1)}<span className="sr-only"> out of 10 on TMDB</span><span aria-hidden="true" className="font-normal text-muted-foreground">TMDB</span></li>
            )}
            {facts.map(fact => <li key={fact}>{fact}</li>)}
          </ul>
          {data.genres.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Genres">
              {data.genres.map(genre => <li key={genre} className="rounded-full bg-white/8 px-2.5 py-1 text-xs text-foreground/85 ring-1 ring-white/10">{genre}</li>)}
            </ul>
          )}
          {children}
        </div>
      </div>
    </section>
  )
}
