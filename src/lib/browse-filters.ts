/**
 * Browse filters and their URL form (Phase 4.5). The URL is the only state:
 * the server renders from it, controls change it, and "See all" links from
 * Home build it. Pure, so the server, the browser and tests share it.
 */

export const ORIGINS = ["KR", "CN", "TW", "HK"] as const;
export type Origin = (typeof ORIGINS)[number];
export const ORIGIN_LABELS: Record<Origin, string> = { KR: "Korean", CN: "Mainland China", TW: "Taiwan", HK: "Hong Kong" };

export const OFFERS = ["subscription", "free", "ads"] as const;
export type Offer = (typeof OFFERS)[number];
export const OFFER_LABELS: Record<Offer, string> = { subscription: "Subscription", free: "Free", ads: "With ads" };

export const SORTS = ["popular", "top", "newest"] as const;
export type BrowseSort = (typeof SORTS)[number];
export const SORT_LABELS: Record<BrowseSort, string> = { popular: "Popular", top: "Top rated", newest: "Newest" };

export const MIN_SCORES = [6, 7, 8] as const;
export const MAX_PAGES = 20;

export interface BrowseFilters {
  q: string;
  /** Service keys (main TMDB provider IDs as text). Empty: all services. */
  services: string[];
  origins: Origin[];
  format: "dramas" | "all";
  offers: Offer[];
  genres: number[];
  yearFrom: number | null;
  yearTo: number | null;
  minScore: number | null;
  hideLibrary: boolean;
  /** "missing": only titles on none of your services. */
  availability: "any" | "missing";
  sort: BrowseSort;
}

export const DEFAULT_FILTERS: BrowseFilters = {
  q: "", services: [], origins: [], format: "dramas", offers: [], genres: [],
  yearFrom: null, yearTo: null, minScore: null, hideLibrary: false, availability: "any", sort: "popular",
};

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

function get(params: Params, key: string): string | null {
  if (params instanceof URLSearchParams) return params.get(key);
  const value = params[key];
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

function list(params: Params, key: string): string[] {
  return (get(params, key) ?? "").split(",").map(v => v.trim()).filter(Boolean);
}

function year(raw: string | null): number | null {
  const value = Number(raw);
  return raw && /^\d{4}$/.test(raw) && value >= 1950 && value <= 2100 ? value : null;
}

/** Reads filters and the page count from the URL; unknown values fall back to the defaults. */
export function parseBrowseParams(params: Params): BrowseFilters & { page: number } {
  // Older links: ?country=KR|CN, ?sort=rating|year, ?availability=mine|missing.
  const legacyCountry = get(params, "country");
  const origins = list(params, "origin").filter((o): o is Origin => (ORIGINS as readonly string[]).includes(o));
  if (!origins.length && legacyCountry === "KR") origins.push("KR");
  if (!origins.length && legacyCountry === "CN") origins.push("CN", "TW", "HK");
  const rawSort = get(params, "sort");
  const sort: BrowseSort = rawSort === "rating" ? "top" : rawSort === "year" ? "newest"
    : (SORTS as readonly string[]).includes(rawSort ?? "") ? rawSort as BrowseSort : "popular";
  let yearFrom = year(get(params, "from"));
  let yearTo = year(get(params, "to"));
  if (yearFrom && yearTo && yearFrom > yearTo) [yearFrom, yearTo] = [yearTo, yearFrom];
  const score = Number(get(params, "score"));
  const page = Number(get(params, "page"));
  return {
    q: (get(params, "q") ?? "").slice(0, 200),
    services: [...new Set(list(params, "services").filter(s => /^\d{1,6}$/.test(s)))],
    origins: [...new Set(origins)],
    format: get(params, "format") === "all" ? "all" : "dramas",
    offers: [...new Set(list(params, "offer").filter((o): o is Offer => (OFFERS as readonly string[]).includes(o)))],
    genres: [...new Set(list(params, "genre").map(Number).filter(g => Number.isSafeInteger(g) && g > 0))],
    yearFrom, yearTo,
    minScore: (MIN_SCORES as readonly number[]).includes(score) ? score : null,
    hideLibrary: get(params, "hide") === "library",
    availability: get(params, "availability") === "missing" ? "missing" : "any",
    sort,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGES) : 1,
  };
}

/** The URL query for these filters; defaults are left out. */
export function browseQuery(filters: BrowseFilters, page = 1): string {
  const query = new URLSearchParams();
  if (filters.q.trim()) query.set("q", filters.q.trim());
  if (filters.services.length) query.set("services", filters.services.join(","));
  if (filters.origins.length) query.set("origin", filters.origins.join(","));
  if (filters.format !== "dramas") query.set("format", filters.format);
  if (filters.offers.length) query.set("offer", filters.offers.join(","));
  if (filters.genres.length) query.set("genre", filters.genres.join(","));
  if (filters.yearFrom) query.set("from", String(filters.yearFrom));
  if (filters.yearTo) query.set("to", String(filters.yearTo));
  if (filters.minScore) query.set("score", String(filters.minScore));
  if (filters.hideLibrary) query.set("hide", "library");
  if (filters.availability === "missing") query.set("availability", "missing");
  if (filters.sort !== "popular") query.set("sort", filters.sort);
  if (page > 1) query.set("page", String(page));
  // Commas stay readable: ?services=8,337 rather than 8%2C337.
  return query.toString().replace(/%2C/gi, ",");
}

/** How many filters are set (not counting search, sort or page), for badges. */
export function activeFilterCount(filters: BrowseFilters): number {
  return filters.services.length + filters.origins.length + filters.offers.length + filters.genres.length
    + Number(filters.format !== "dramas") + Number(Boolean(filters.yearFrom || filters.yearTo))
    + Number(Boolean(filters.minScore)) + Number(filters.hideLibrary) + Number(filters.availability === "missing");
}
