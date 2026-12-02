import { cache } from "react";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { tmdb } from "@/lib/tmdb";
import { getPerson, purgeOldPeople, refreshPerson } from "@/lib/person";
import { fetchLinks, linksAreFresh, NO_LINKS, type ExternalLinks, type LinkKind } from "@/lib/wikidata";

async function fetchTmdbPerson(id: number) {
  const { data } = await tmdb.get(`/person/${id}`, { params: { append_to_response: "tv_credits,external_ids" } });
  return data;
}

/** The person's TMDB data for this request (Phase 4.8). See src/lib/person.ts for the caching rules. */
export const loadPerson = cache((id: number) => getPerson(prisma, id, fetchTmdbPerson));

/** After the response: refresh a stale cached person, and delete cached people over 6 months old. */
export async function refreshPersonLater(id: number, stale: boolean): Promise<void> {
  try {
    if (stale) await refreshPerson(prisma, id, fetchTmdbPerson);
    await purgeOldPeople(prisma);
  } catch (error) {
    console.warn(`Background refresh of person ${id} failed:`, error instanceof Error ? error.message : error);
  }
}

// Wikidata answers for people and shows that aren't stored (not in your library): kept a week.
const cachedLinks = unstable_cache((kind: LinkKind, id: number) => fetchLinks(kind, id), ["wikidata-links"], { revalidate: 7 * 24 * 60 * 60 });

/**
 * MyDramaList and AsianWiki IDs for a person or show (Phase 4.8). Stored on
 * the Person / Drama row when there is one, and checked again after 6
 * months; otherwise cached for a week. If Wikidata fails, what is stored is used.
 */
export async function getExternalLinks(kind: LinkKind, tmdbId: number): Promise<ExternalLinks> {
  const row = kind === "person"
    ? await prisma.person.findUnique({ where: { id: tmdbId }, select: { mdlId: true, asianWikiId: true, linksFetchedAt: true } })
    : await prisma.drama.findUnique({ where: { tmdbId }, select: { mdlId: true, asianWikiId: true, linksFetchedAt: true } });
  if (row && linksAreFresh(row.linksFetchedAt)) return { mdlId: row.mdlId, asianWikiId: row.asianWikiId };
  try {
    if (!row) return await cachedLinks(kind, tmdbId);
    const links = await fetchLinks(kind, tmdbId);
    const data = { ...links, linksFetchedAt: new Date() };
    if (kind === "person") await prisma.person.update({ where: { id: tmdbId }, data });
    else await prisma.drama.update({ where: { tmdbId }, data });
    return links;
  } catch (error) {
    console.warn(`Wikidata lookup failed for ${kind} ${tmdbId}:`, error instanceof Error ? error.message : error);
    return row ? { mdlId: row.mdlId, asianWikiId: row.asianWikiId } : NO_LINKS;
  }
}
