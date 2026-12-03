/**
 * MyDramaList and AsianWiki IDs from Wikidata (Phase 4.8), for link-outs.
 * Wikidata is CC0. The app never requests anything from mydramalist.com or
 * asianwiki.com: their pages are only linked to. See
 * docs/data-sources-and-terms.md §2.3–2.5.
 *
 * Properties (checked on Wikidata, 3 Dec 2026): TMDB person ID P4985, TMDB
 * TV series ID P4983, MyDramaList people ID P3862, MyDramaList title ID
 * P3868, AsianWiki ID P10275 (a page ID: index.php?curid=…).
 */

export const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";
/** Wikimedia asks automated clients for a descriptive User-Agent. No contact details (owner's choice, 3 Dec 2026). */
export const WIKIDATA_USER_AGENT = "MyDramas/1.0 (personal non-commercial app; drama tracker)";
/** Stored IDs are checked again after 6 months. */
export const LINKS_RECHECK_MS = 182 * 24 * 60 * 60 * 1000;

export type LinkKind = "person" | "tv";

export interface ExternalLinks {
  mdlId: string | null;
  asianWikiId: string | null;
}

export const NO_LINKS: ExternalLinks = { mdlId: null, asianWikiId: null };

const PROPERTIES: Record<LinkKind, { tmdb: string; mdl: string }> = {
  person: { tmdb: "P4985", mdl: "P3862" },
  tv: { tmdb: "P4983", mdl: "P3868" },
};

export function linksQuery(kind: LinkKind, tmdbId: number): string {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new Error("Invalid TMDB ID");
  const { tmdb, mdl } = PROPERTIES[kind];
  return `SELECT ?mdl ?aw WHERE { ?item wdt:${tmdb} "${tmdbId}" . OPTIONAL { ?item wdt:${mdl} ?mdl } OPTIONAL { ?item wdt:P10275 ?aw } } LIMIT 5`;
}

const VALID = { mdl: /^[A-Za-z0-9-]{1,120}$/, aw: /^\d{1,12}$/ };

/** The first valid IDs in a SPARQL JSON response; anything malformed is ignored. */
export function parseLinks(json: unknown): ExternalLinks {
  const bindings = (json as { results?: { bindings?: Record<string, { value?: string }>[] } })?.results?.bindings ?? [];
  const pick = (key: "mdl" | "aw") => bindings.map(b => b[key]?.value).find(v => typeof v === "string" && VALID[key].test(v)) ?? null;
  return { mdlId: pick("mdl"), asianWikiId: pick("aw") };
}

export function mdlUrl(kind: LinkKind, id: string): string {
  return kind === "person" ? `https://mydramalist.com/people/${encodeURIComponent(id)}` : `https://mydramalist.com/${encodeURIComponent(id)}`;
}

export function asianWikiUrl(id: string): string {
  return `https://asianwiki.com/index.php?curid=${encodeURIComponent(id)}`;
}

/** One Wikidata request (8 s timeout). Throws on failure, so callers keep what they have. */
export async function fetchLinks(kind: LinkKind, tmdbId: number, fetchImpl: typeof fetch = fetch): Promise<ExternalLinks> {
  // The end-to-end tests (Phase 6.6) make no requests outside this machine.
  if (process.env.WIKIDATA_DISABLED === "1") return NO_LINKS;
  const url = new URL(WIKIDATA_SPARQL);
  url.searchParams.set("query", linksQuery(kind, tmdbId));
  url.searchParams.set("format", "json");
  if (url.hostname !== "query.wikidata.org") throw new Error("Wikidata only");
  const response = await fetchImpl(url, {
    headers: { "User-Agent": WIKIDATA_USER_AGENT, Accept: "application/sparql-results+json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Wikidata answered ${response.status}`);
  return parseLinks(await response.json());
}

/** Stored IDs are used while under 6 months old. */
export function linksAreFresh(fetchedAt: Date | null, now = new Date()): boolean {
  return Boolean(fetchedAt && now.getTime() - fetchedAt.getTime() < LINKS_RECHECK_MS);
}
