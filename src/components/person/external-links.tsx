import { getExternalLinks } from "@/lib/person-data"
import { asianWikiUrl, mdlUrl, type LinkKind } from "@/lib/wikidata"

/**
 * "View on MyDramaList" / "View on AsianWiki" as plain text links, shown only
 * when Wikidata has the IDs (Phase 4.8). Nothing is fetched from either site.
 */
export async function ExternalLinks({ kind, tmdbId }: { kind: LinkKind; tmdbId: number }) {
  const links = await getExternalLinks(kind, tmdbId)
  if (!links.mdlId && !links.asianWikiId) return null
  const className = "inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
  return (
    <p className="flex flex-wrap gap-x-5">
      {links.mdlId && <a href={mdlUrl(kind, links.mdlId)} target="_blank" rel="noopener noreferrer" className={className}>View on MyDramaList</a>}
      {links.asianWikiId && <a href={asianWikiUrl(links.asianWikiId)} target="_blank" rel="noopener noreferrer" className={className}>View on AsianWiki</a>}
    </p>
  )
}
