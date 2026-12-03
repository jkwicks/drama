// End-to-end fixtures (Phase 6.6): fictional shows served by the fake TMDB
// (e2e/fake-tmdb.mjs), and the library the database starts each test with.
// Every name here is made up. Artwork is null, so no image is ever fetched.

export const NETFLIX = { provider_id: 8, provider_name: 'Netflix', logo_path: null, display_priority: 1 };
export const DISNEY = { provider_id: 337, provider_name: 'Disney Plus', logo_path: null, display_priority: 2 };
export const SERVICES = [NETFLIX, DISNEY, { provider_id: 9, provider_name: 'Amazon Prime Video', logo_path: null, display_priority: 3 }];

const AIRED = '2025-03-01';

/** One show: `seasons` is a list of episode counts. */
function show(id, name, { origin = 'KR', seasons = [16], providers = [NETFLIX], genre = 18, year = 2025, overview } = {}) {
  return {
    id, name, original_name: name, overview: overview ?? `${name} is a made-up drama used by the end-to-end tests.`,
    poster_path: null, backdrop_path: null, first_air_date: `${year}-03-01`, origin_country: [origin],
    original_language: origin === 'KR' ? 'ko' : 'zh', genre_ids: [genre], genres: [{ id: genre, name: 'Drama' }],
    vote_average: 8.1, vote_count: 900, popularity: 100 - (id % 100), status: 'Ended',
    number_of_seasons: seasons.length, number_of_episodes: seasons.reduce((a, b) => a + b, 0),
    seasons: seasons.map((episodes, i) => ({ season_number: i + 1, name: `Season ${i + 1}`, episode_count: episodes, air_date: `${year + i}-03-01`, poster_path: null })),
    last_episode_to_air: { season_number: seasons.length, episode_number: seasons.at(-1), air_date: AIRED },
    next_episode_to_air: null,
    providers,
    cast: [{ id: id * 10 + 1, name: `Lead of ${name}`, order: 0 }, { id: 9001, name: 'Shared Actor', order: 1 }],
  };
}

export const SHOWS = [
  show(901, 'Moonlit Harbor', { seasons: [4] }),
  show(902, 'Lantern Street', { seasons: [3, 3] }),
  show(903, 'Jade Courtyard', { origin: 'CN', seasons: [10], providers: [DISNEY] }),
  show(904, 'Paper Cranes', { seasons: [12] }),
  show(905, 'Winter Ledger', { seasons: [12], providers: [] }),
  show(906, 'Silver Atlas', { seasons: [8] }),
  show(907, 'Copper Bridge', { origin: 'CN', seasons: [8], providers: [DISNEY] }),
  show(908, 'Short Song', { seasons: [4] }),
  show(909, 'Old Garden', { seasons: [6] }),
  show(910, 'Harbor Lights', { seasons: [16], providers: [NETFLIX] }),
  show(911, 'River of Stars', { origin: 'CN', seasons: [30], providers: [NETFLIX] }),
];

export const byId = new Map(SHOWS.map(s => [s.id, s]));

/** How each library title starts. Titles not listed (Moonlit Harbor, Lantern Street, …) aren't in the library. */
export const LIBRARY = [
  { tmdbId: 904, status: 'PLAN_TO_WATCH', sortOrder: 0 },
  { tmdbId: 905, status: 'PLAN_TO_WATCH', sortOrder: 1 },
  { tmdbId: 903, status: 'PLAN_TO_WATCH', sortOrder: 2 },
  { tmdbId: 906, status: 'WATCHING', episodes: 2 },
  { tmdbId: 907, status: 'WATCHING', episodes: 1 },
  { tmdbId: 908, status: 'WATCHING', episodes: 3 },
  { tmdbId: 909, status: 'COMPLETED', finishedAt: '2025-06-01' },
];

export const PREFERENCES = { region: 'AU', providerIds: [8, 337] };

/** The streaming JSON a refreshed title stores (AU, with the US stand-in lookup done). */
export function storedProviders(s) {
  return JSON.stringify({ region: 'AU', providers: s.providers.map(p => ({ id: p.provider_id, name: p.provider_name, logoPath: null })), standIns: 'US' });
}

export function storedSeasons(s) {
  return JSON.stringify(s.seasons.map(x => ({ n: x.season_number, episodes: x.episode_count, airDate: x.air_date, name: x.name })));
}

/**
 * Empties the database and writes the starting library, in one transaction.
 * `db` is a better-sqlite3 connection. Sync times are "now", so the
 * background refresh has nothing to do during a test.
 */
export function seedDatabase(db, { empty = false } = {}) {
  const now = new Date().toISOString();
  const day = (iso) => `${iso}T00:00:00.000+00:00`;
  db.transaction(() => {
    for (const table of ['EpisodeWatch', 'Viewing', 'DramaCredit', 'Person', 'PersonCache', 'Drama', 'Setting']) db.prepare(`DELETE FROM "${table}"`).run();
    if (empty) return;
    db.prepare('INSERT INTO Setting (key, value, updatedAt) VALUES (?, ?, ?)').run('streaming', JSON.stringify(PREFERENCES), now);
    const people = new Map();
    for (const entry of LIBRARY) {
      const s = byId.get(entry.tmdbId);
      const id = `e2e-${s.id}`;
      const lastWatched = entry.status === 'COMPLETED' ? day(entry.finishedAt) : null;
      db.prepare(`INSERT INTO Drama (id, tmdbId, title, originalTitle, country, overview, releaseYear, genres, status, liked, lastWatched, sortOrder,
          watchProviders, watchProvidersSyncedAt, airingSyncedAt, tmdbSeasons, originCountry, seasonEpisodeCount, tmdbShowStatus, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'Drama', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'Ended', ?, ?)`).run(
        id, s.id, s.name, s.original_name, s.origin_country[0] === 'KR' ? 'KR' : 'CN', s.overview, 2025, entry.status, lastWatched, entry.sortOrder ?? 0,
        storedProviders(s), now, now, storedSeasons(s), s.origin_country[0], s.seasons[0].episode_count, now, now);
      for (const member of s.cast) {
        if (!people.has(member.id)) {
          people.set(member.id, true);
          db.prepare('INSERT INTO Person (id, name, fetchedAt) VALUES (?, ?, ?)').run(member.id, member.name, now);
        }
        db.prepare('INSERT INTO DramaCredit (dramaId, personId, "order") VALUES (?, ?, ?)').run(id, member.id, member.order);
      }
      if (entry.status === 'PLAN_TO_WATCH') continue;
      const viewingId = `${id}-s1`;
      db.prepare(`INSERT INTO Viewing (id, dramaId, seasonNumber, status, isRewatch, startedAt, finishedAt, datesApproximate, episodeCount, createdAt, updatedAt)
        VALUES (?, ?, 1, ?, 0, ?, ?, 0, ?, ?, ?)`).run(
        viewingId, id, entry.status, day('2025-05-01'), lastWatched, s.seasons[0].episode_count, day('2025-05-01'), now);
      for (let n = 1; n <= (entry.episodes ?? 0); n++) {
        const watchedAt = `2025-05-0${n}T20:00:00.000+00:00`;
        db.prepare('INSERT INTO EpisodeWatch (id, viewingId, episodeNumber, watchedAt, createdAt) VALUES (?, ?, ?, ?, ?)').run(`${viewingId}-e${n}`, viewingId, n, watchedAt, watchedAt);
      }
    }
  })();
}
