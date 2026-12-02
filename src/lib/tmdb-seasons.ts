/**
 * The season list cached on `Drama.tmdbSeasons` (Phase 2.4), taken from the
 * same /tv/{id} response as the rest of a refresh. Stored as JSON:
 *
 *   [{ "n": 1, "episodes": 16, "airDate": "2026-01-03", "name": "Season 1" }]
 *
 * Season 0 (TMDB's "Specials") is excluded. `episodes` is null when unknown:
 * announced seasons often report 0 episodes, which must never be read as
 * "a season with nothing left to watch".
 */
export interface TmdbSeasonEntry {
  n: number;
  episodes: number | null;
  airDate: string | null;
  name: string;
}

interface RawTmdbSeason {
  season_number: number;
  episode_count?: number | null;
  air_date?: string | null;
  name?: string | null;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Numbered seasons in order, with 0 or missing episode counts as unknown. */
export function seasonsFromTmdb(seasons: RawTmdbSeason[] | undefined | null): TmdbSeasonEntry[] {
  return (seasons ?? [])
    .filter((s) => Number.isSafeInteger(s.season_number) && s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number)
    .map((s) => ({
      n: s.season_number,
      episodes: Number.isSafeInteger(s.episode_count) && (s.episode_count as number) > 0 ? (s.episode_count as number) : null,
      airDate: s.air_date && DATE_ONLY.test(s.air_date) ? s.air_date : null,
      name: s.name?.trim() || `Season ${s.season_number}`,
    }));
}

/** Throws unless `value` is a valid stored season list. Used by backup import. */
export function validateTmdbSeasons(value: unknown): TmdbSeasonEntry[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error("Season list must be an array");
  const seen = new Set<number>();
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid season entry");
    const { n, episodes, airDate, name } = entry as Record<string, unknown>;
    if (!Number.isSafeInteger(n) || (n as number) <= 0 || seen.has(n as number)) throw new Error("Invalid season number");
    if (episodes !== null && (!Number.isSafeInteger(episodes) || (episodes as number) <= 0)) throw new Error("Invalid episode count");
    if (airDate !== null && (typeof airDate !== "string" || !DATE_ONLY.test(airDate))) throw new Error("Invalid season air date");
    if (typeof name !== "string" || name.length > 500) throw new Error("Invalid season name");
    seen.add(n as number);
    return { n: n as number, episodes: episodes as number | null, airDate: airDate as string | null, name };
  });
}

/** The stored season list, or [] when it is missing or unreadable. Never throws. */
export function parseTmdbSeasons(raw: string | null | undefined): TmdbSeasonEntry[] {
  if (!raw) return [];
  try {
    return validateTmdbSeasons(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** JSON for `Drama.tmdbSeasons`; null when TMDB wasn't reached (keep it unknown). */
export function serializeTmdbSeasons(seasons: TmdbSeasonEntry[] | null | undefined): string | null {
  return seasons ? JSON.stringify(seasons) : null;
}
