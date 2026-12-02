/**
 * Title helpers for Phase 2.6: alternative titles from TMDB, the English
 * title upgrade on refresh, Library search and the origin breakdown.
 */

const MAX_ALT_TITLES = 60;
const MAX_ALT_TITLE_LENGTH = 300;

/**
 * Deduplicated, pipe-separated alternative titles for `Drama.altTitles`, or
 * null when there are none. Titles equal to `exclude` (the show's own title
 * and original title) are left out, compared without case.
 */
export function serializeAltTitles(
  results: { title?: string | null }[] | undefined | null,
  exclude: (string | null | undefined)[] = [],
): string | null {
  const seen = new Set(exclude.filter(Boolean).map((title) => title!.trim().toLowerCase()));
  const titles: string[] = [];
  for (const result of results ?? []) {
    // "|" separates stored titles, so it can't appear inside one.
    const title = (result.title ?? "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
    if (!title || title.length > MAX_ALT_TITLE_LENGTH) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= MAX_ALT_TITLES) break;
  }
  return titles.length ? titles.join("|") : null;
}

export function parseAltTitles(raw: string | null | undefined): string[] {
  return raw ? raw.split("|").filter(Boolean) : [];
}

export function hasLatinLetters(value: string): boolean {
  return /\p{Script=Latin}/u.test(value);
}

/**
 * The title to keep after a refresh. Titles can't be edited by hand, so a
 * stored title with no Latin letters (e.g. one TMDB only had in Chinese
 * script) is replaced when TMDB now has an English name. Any other stored
 * title is kept as it is.
 */
export function titleAfterRefresh(stored: string, tmdbName: string | null | undefined): string {
  const name = tmdbName?.trim();
  if (!name || hasLatinLetters(stored) || !hasLatinLetters(name)) return stored;
  return name;
}

/** Library search: title, original title and alternative titles, ignoring case. */
export function matchesTitleSearch(
  drama: { title: string; originalTitle: string | null; altTitles?: string | null },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [drama.title, drama.originalTitle, drama.altTitles]
    .some((value) => value?.toLowerCase().includes(q));
}

/**
 * Library country filter keys. "CN" covers every Chinese-language title;
 * the three below it use the raw `originCountry`, so titles not yet
 * refreshed since Phase 2.6 appear only under "CN".
 */
export const COUNTRY_FILTERS = [
  { key: "ALL", label: "All countries" },
  { key: "KR", label: "Korean" },
  { key: "CN", label: "Chinese" },
  { key: "CN-MAINLAND", label: "Chinese · Mainland China" },
  { key: "TW", label: "Chinese · Taiwan" },
  { key: "HK", label: "Chinese · Hong Kong" },
  { key: "OTHER", label: "Other" },
] as const;

export type CountryFilterKey = (typeof COUNTRY_FILTERS)[number]["key"];

export function matchesCountryFilter(
  drama: { country: string; originCountry?: string | null },
  key: string,
): boolean {
  switch (key) {
    case "ALL": return true;
    case "CN-MAINLAND": return drama.country === "CN" && drama.originCountry === "CN";
    case "TW":
    case "HK": return drama.country === "CN" && drama.originCountry === key;
    default: return drama.country === key;
  }
}

/** TMDB's first origin country as stored in `Drama.originCountry`. */
export function originCountryFrom(origin: string[] | undefined | null): string | null {
  const code = origin?.[0];
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}
