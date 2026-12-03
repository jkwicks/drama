/**
 * Actor pages' TMDB data (Phase 4.8): /person/{id} with tv_credits and
 * external_ids, cached in PersonCache. Reused for 7 days, then served while
 * a background refresh runs; rows over 6 months old are never served and
 * are deleted (TMDB terms). Relative `.ts` imports so tests load it directly.
 */
import type { PrismaClient } from "../generated/prisma/client.ts";

export const PERSON_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const PERSON_MAX_AGE_MS = 182 * 24 * 60 * 60 * 1000;
/** Talk, reality and news: hidden behind "Show all", like 1–2 episode appearances. */
export const MINOR_GENRES = [10767, 10764, 10763];

export interface PersonTvCredit {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  posterPath: string | null;
  firstAirDate: string | null;
  character: string | null;
  episodeCount: number | null;
  genreIds: number[];
  originCountry: string | null;
  originalLanguage: string | null;
}

export interface PersonData {
  id: number;
  name: string;
  alsoKnownAs: string[];
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  biography: string | null;
  profilePath: string | null;
  credits: PersonTvCredit[];
}

interface TmdbPersonResponse {
  id: number;
  name: string;
  also_known_as?: string[];
  birthday?: string | null;
  deathday?: string | null;
  place_of_birth?: string | null;
  biography?: string | null;
  profile_path?: string | null;
  tv_credits?: { cast?: {
    id: number; name: string; original_name?: string; poster_path?: string | null; first_air_date?: string | null;
    character?: string | null; episode_count?: number | null; genre_ids?: number[]; origin_country?: string[]; original_language?: string;
  }[] };
}

/** Shapes TMDB's response. A person with several roles in one show is one credit, with the roles joined and episodes summed. */
export function personFromTmdb(data: TmdbPersonResponse): PersonData {
  const byShow = new Map<number, PersonTvCredit>();
  for (const c of data.tv_credits?.cast ?? []) {
    if (!Number.isSafeInteger(c.id) || !c.name) continue;
    const character = c.character?.trim() || null;
    const existing = byShow.get(c.id);
    if (existing) {
      if (character && !existing.character?.split(" / ").includes(character)) existing.character = existing.character ? `${existing.character} / ${character}` : character;
      if (c.episode_count) existing.episodeCount = (existing.episodeCount ?? 0) + c.episode_count;
      continue;
    }
    byShow.set(c.id, {
      tmdbId: c.id, title: c.name, originalTitle: c.original_name && c.original_name !== c.name ? c.original_name : null,
      posterPath: c.poster_path ?? null, firstAirDate: c.first_air_date || null, character, episodeCount: c.episode_count ?? null,
      genreIds: c.genre_ids ?? [], originCountry: c.origin_country?.[0] ?? null, originalLanguage: c.original_language ?? null,
    });
  }
  return {
    id: data.id, name: data.name,
    // Names in Korean or Chinese script are often here; keep distinct ones that differ from the name.
    alsoKnownAs: [...new Set((data.also_known_as ?? []).map(n => n.trim()).filter(n => n && n !== data.name))].slice(0, 8),
    birthday: data.birthday || null, deathday: data.deathday || null, placeOfBirth: data.place_of_birth || null,
    biography: data.biography?.trim() || null, profilePath: data.profile_path ?? null,
    credits: [...byShow.values()],
  };
}

/** Talk, reality or news, or one or two episodes: hidden until "Show all". */
export function isMinorCredit(credit: PersonTvCredit): boolean {
  return credit.genreIds.some(id => MINOR_GENRES.includes(id)) || (credit.episodeCount !== null && credit.episodeCount <= 2);
}

/** "Other TV": credits not in your library, newest first, undated last. */
export function otherTv(credits: PersonTvCredit[], libraryTmdbIds: Set<number>): PersonTvCredit[] {
  return credits.filter(c => !libraryTmdbIds.has(c.tmdbId))
    .sort((a, b) => (b.firstAirDate ?? "").localeCompare(a.firstAirDate ?? "") || a.title.localeCompare(b.title));
}

type Db = Pick<PrismaClient, "personCache" | "person">;

export interface PersonLookup {
  data: PersonData;
  /** Over 7 days old: shown, and refreshed in the background. */
  stale: boolean;
}

/** Fetches from TMDB and stores it, also keeping the Person row's name and photo current if there is one. */
export async function refreshPerson(db: Db, id: number, fetchPerson: (id: number) => Promise<TmdbPersonResponse>, now = new Date()): Promise<PersonData> {
  const data = personFromTmdb(await fetchPerson(id));
  await db.personCache.upsert({ where: { personId: id }, create: { personId: id, data: JSON.stringify(data), fetchedAt: now }, update: { data: JSON.stringify(data), fetchedAt: now } });
  await db.person.updateMany({ where: { id }, data: { name: data.name, profilePath: data.profilePath } });
  return data;
}

/**
 * The person's data: from the cache when under 7 days old; from the cache
 * marked stale when under 6 months; otherwise fetched now (null if TMDB has
 * no such person). A cached row past 6 months is deleted, never served.
 */
export async function getPerson(db: Db, id: number, fetchPerson: (id: number) => Promise<TmdbPersonResponse>, now = new Date()): Promise<PersonLookup | null> {
  const row = await db.personCache.findUnique({ where: { personId: id } });
  const age = row ? now.getTime() - row.fetchedAt.getTime() : Infinity;
  if (row && age < PERSON_MAX_AGE_MS) {
    try { return { data: JSON.parse(row.data) as PersonData, stale: age >= PERSON_FRESH_MS } }
    catch { /* Unreadable: fetch again. */ }
  }
  if (row) await db.personCache.delete({ where: { personId: id } });
  try {
    return { data: await refreshPerson(db, id, fetchPerson, now), stale: false };
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status === 404) return null;
    throw error;
  }
}

/**
 * Deletes Person rows that no library title credits any more (Phase 6.8):
 * a title's cast changed on refresh, or the title was replaced. Removed
 * titles keep their credits, so their people stay.
 */
export async function purgeUnusedPeople(db: Db): Promise<number> {
  const { count } = await db.person.deleteMany({ where: { credits: { none: {} } } });
  return count;
}

/** Deletes cached people over 6 months old (TMDB's caching limit). */
export async function purgeOldPeople(db: Db, now = new Date()): Promise<number> {
  const { count } = await db.personCache.deleteMany({ where: { fetchedAt: { lt: new Date(now.getTime() - PERSON_MAX_AGE_MS) } } });
  return count;
}
