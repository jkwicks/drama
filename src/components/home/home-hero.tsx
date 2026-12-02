import Image from "next/image"
import Link from "next/link"
import { tmdbImage } from "@/lib/tmdb-image"

export interface HomeHeroData {
  tmdbId: number | null
  title: string
  backdropPath: string | null
  posterPath: string | null
  /** Why it's here, e.g. "Continue watching: season 1, 4 of 16 episodes". */
  reason: string
  overview: string | null
  action: string
}

/** The home page's lead: your most recent in-progress show, or a planned show premiering soon (Phase 4.4). */
export function HomeHero({ hero }: { hero: HomeHeroData }) {
  const art = tmdbImage(hero.backdropPath, "hero") ?? tmdbImage(hero.posterPath, "hero")
  const href = hero.tmdbId ? `/title/${hero.tmdbId}` : "/library"
  return (
    <section aria-labelledby="home-hero-title" className="relative isolate -mx-(--gutter) overflow-hidden md:mx-0 md:rounded-2xl">
      <div className="relative aspect-[4/5] max-h-[34rem] w-full sm:aspect-[16/9] md:aspect-[21/9]">
        {art && <Image src={art} alt="" fill preload sizes="(min-width: 1280px) 1232px, 100vw" className="object-cover object-top" />}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-0 via-surface-0/55 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-surface-0/85 via-surface-0/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-start gap-3 p-(--gutter) md:max-w-2xl md:p-8">
          <p className="text-sm font-medium text-primary">{hero.reason}</p>
          <h1 id="home-hero-title" className="font-display text-display-lg leading-[0.95] font-bold text-balance md:text-[3.25rem]">{hero.title}</h1>
          {hero.overview && <p className="line-clamp-3 max-w-[60ch] text-sm leading-relaxed text-foreground/85 md:text-base">{hero.overview}</p>}
          <Link href={href} className="mt-1 flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/85">{hero.action}</Link>
        </div>
      </div>
    </section>
  )
}
