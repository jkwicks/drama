import Image from "next/image"

/**
 * Required credits (docs/data-sources-and-terms.md §3): the TMDB logo and
 * notice, and JustWatch as the source of availability. Shown in the footer
 * and on Settings › About.
 */
export function Credits({ detailed = false }: { detailed?: boolean }) {
  return (
    <div className="flex flex-col gap-3 text-xs leading-relaxed text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center" aria-label="TMDB (The Movie Database)">
          <Image src="/tmdb-logo.svg" alt="TMDB" width={detailed ? 120 : 90} height={detailed ? 16 : 12} unoptimized />
        </a>
        <p className="max-w-prose">This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
      </div>
      <p>Streaming availability data provided by <a href="https://www.justwatch.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">JustWatch</a>.</p>
      {detailed && <p>Links to MyDramaList and AsianWiki via <a href="https://www.wikidata.org/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">Wikidata</a>. Nothing is fetched from either site.</p>}
      {detailed && <p>TMDB lists which services carry a title and how (subscription, free, with ads, rent or buy), but not prices, and doesn&rsquo;t link straight into streaming apps: &ldquo;Watch&rdquo; opens TMDB&rsquo;s watch page for the title.</p>}
    </div>
  )
}

export function SiteFooter() {
  return (
    <footer className="mx-auto w-full max-w-7xl border-t border-white/6 px-(--gutter) pt-6 pb-tab-bar">
      <Credits />
    </footer>
  )
}
