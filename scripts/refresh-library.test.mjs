import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the real TypeScript modules with isolated HTTP/database dependencies.
// No live TMDB calls or writes to the user's database.
function load(file, dependencies) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    process: { env: { NODE_ENV: 'test' } },
    console: { warn() {}, error() {} },
    setTimeout: (callback) => callback(),
    Date,
  }, { filename: file });
  return exports;
}

const bundle = (overrides = {}) => ({
  name: 'Show', overview: 'New overview', poster_path: '/new.jpg', backdrop_path: '/new-bg.jpg', genres: [{ name: 'Drama' }],
  seasons: [{ season_number: 1, episode_count: 16 }], status: 'Returning Series',
  next_episode_to_air: { air_date: '2026-12-10', episode_number: 9, season_number: 1 },
  last_episode_to_air: { air_date: '2026-12-03', episode_number: 8, season_number: 1 },
  aggregate_credits: { cast: [{ id: 7, name: 'Second actor', order: 1, profile_path: null }, { id: 6, name: 'New actor', order: 0, profile_path: null }] },
  alternative_titles: { results: [] },
  'watch/providers': { results: {} },
  ...overrides,
});

async function scenario(failure, status = 'PLAN_TO_WATCH', failDatabase = false, rowOverrides = {}, bundleOverrides = {}) {
  const requests = [];
  const tmdb = load('src/lib/tmdb.ts', {
    '@/lib/env': load('src/lib/env.ts', {}),
    '@/lib/tmdb-request': { createTmdbRequester: () => undefined }, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
    axios: { defaults: {}, getAdapter: () => undefined, create: () => ({ async get(path, config) {
      requests.push([path, config?.params?.append_to_response]);
      if (failure === 'request' && path === '/tv/1') throw new Error('Temporary outage');
      if (failure === 'partial' && path === '/tv/1') return { data: bundle({ 'watch/providers': undefined }) };
      return { data: bundle(bundleOverrides) };
    } }) },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
  });
  const old = { overview: 'Old overview', cast: 'Old actor', genres: 'Old genre', backdropPath: '/old-bg.jpg', watchProviders: '[{"id":8}]', watchProvidersSyncedAt: new Date('2020-01-01'), airingSyncedAt: new Date('2020-01-01') };
  const rows = [1, 2].map(id => ({ ...old, id: String(id), tmdbId: id, title: `Show ${id}`, country: 'KR', status, ...rowOverrides }));
  const before = rows.map(row => ({ ...row }));
  let revalidated = false;
  const people = new Map();
  let credits = [{ dramaId: '1', personId: 99, order: 0 }, { dramaId: '2', personId: 99, order: 0 }];
  const prisma = {
    drama: {
      findMany: async () => rows,
      update: async ({ where, data }) => {
        Object.assign(rows.find(row => row.id === where.id), data);
      },
    },
    person: { upsert: async ({ where, create, update }) => { people.set(where.id, { ...(people.get(where.id) ?? create), ...update }); } },
    dramaCredit: {
      deleteMany: async ({ where }) => { credits = credits.filter(credit => credit.dramaId !== where.dramaId); },
      createMany: async ({ data }) => {
        if (failDatabase && data[0].dramaId === '1') throw new Error('Write failed');
        credits.push(...data);
      },
    },
    // All-or-nothing, like the real transaction.
    async $transaction(callback) {
      const snapshot = { rows: rows.map(row => ({ ...row })), credits: [...credits] };
      try { return await callback(prisma); }
      catch (error) {
        snapshot.rows.forEach((row, index) => { for (const key of Object.keys(rows[index])) delete rows[index][key]; Object.assign(rows[index], row); });
        credits = snapshot.credits;
        throw error;
      }
    },
  };
  const enums = { WatchStatus: { WATCHING: 'WATCHING' } };
  const sync = load('src/lib/library-sync.ts', {
    '@/lib/prisma': { prisma }, '@/lib/tmdb': tmdb, '@/generated/prisma/enums': enums,
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify }, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
  });
  const actions = load('src/app/actions.ts', {
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
    'next/cache': { revalidatePath: () => { revalidated = true; } },
    '@/lib/queue': {}, '@/lib/prisma': { prisma },
    '@/lib/tmdb': tmdb,
    '@/lib/library-sync': sync, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
    '@/lib/date': {},
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/watched-seasons': {},
    '@/generated/prisma/enums': enums,
    '@/lib/action-result': load('src/lib/action-result.ts', {}),
    // Watch history runs against real databases in progress*.test.mjs and library-recovery.test.mjs.
    '@/lib/progress': { setShowStatus: async () => ({ lastWatched: null }), setCompletionDate: async () => ({}) }, '@/lib/backup-viewings': {},
  });
  const { data: result } = await actions.refreshLibrary();
  assert.equal(revalidated, true);
  return { rows, before, result, tmdb, requests, people, credits: () => credits };
}

for (const failure of ['request', 'partial']) {
  test(`Preserves existing data on a ${failure} TMDB failure and continues the batch`, async () => {
    const { rows, before, result } = await scenario(failure);
    assert.deepEqual(rows[0], before[0]);
    assert.equal(rows[1].overview, 'New overview');
    assert.equal(rows[1].watchProviders, '[]');
    assert.ok(rows[1].watchProvidersSyncedAt > before[1].watchProvidersSyncedAt);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 1, failed: 1, total: 2, failures: [{ id: "1", title: "Show 1" }] });
  });
}

test('Refresh makes one TMDB request per title, Watching titles included', async () => {
  const { requests, rows } = await scenario(null, 'WATCHING');
  assert.deepEqual(requests, [
    ['/tv/1', 'aggregate_credits,alternative_titles,watch/providers'],
    ['/tv/2', 'aggregate_credits,alternative_titles,watch/providers'],
  ]);
  assert.equal(rows[0].nextEpisodeNumber, 9);
  assert.equal(rows[0].seasonEpisodeCount, 16);
  assert.equal(rows[0].tmdbShowStatus, 'Returning Series');
  assert.equal(rows[0].nextEpisodeAirDate.toISOString(), '2026-12-10T00:00:00.000Z');  assert.deepEqual(JSON.parse(rows[0].tmdbSeasons), [{ n: 1, episodes: 16, airDate: null, name: 'Season 1' }]);
});

test('Airing data is written only for Watching titles', async () => {
  const { rows, before } = await scenario(null, 'PLAN_TO_WATCH');
  assert.equal(rows[0].nextEpisodeNumber, undefined);
  assert.equal(rows[0].airingSyncedAt, before[0].airingSyncedAt);
});

test('Successful empty availability clears old providers', async () => {
  const { rows, result } = await scenario(null, 'WATCHING');
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 2, failed: 0, total: 2, failures: [] });
  assert.equal(rows[0].watchProviders, '[]');
  assert.equal(rows[0].cast, 'New actor, Second actor');
  assert.equal(rows[0].airingSyncedAt, rows[0].watchProvidersSyncedAt);
});

test('A failed database update is counted and later records still refresh', async () => {
  const { rows, before, result } = await scenario(null, 'PLAN_TO_WATCH', true);
  assert.deepEqual(rows[0], before[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 1, failed: 1, total: 2, failures: [{ id: "1", title: "Show 1" }] });
});

test('Adding a show retains the non-strict fallback behavior', async () => {
  const { tmdb } = await scenario('request');
  const data = await tmdb.getDramaDetailsByTmdbId({ tmdbId: 1, title: 'Show 1', country: 'KR', originalTitle: null, posterPath: null, releaseYear: null });
  assert.equal(data.title, 'Show 1');
  assert.equal(data.overview, null);
  assert.equal(data.watchProviders.length, 0);
});

test('Refresh stores alternative titles and origin, and swaps a non-Latin title for the English name', async () => {
  const titles = {
    name: 'Love in Spring', original_name: '春日恋曲', origin_country: ['TW'],
    alternative_titles: { results: [{ title: 'Spring Love' }, { title: 'spring love' }, { title: '春日恋曲' }, { title: 'A|B' }] },
  };
  const { rows } = await scenario(null, 'PLAN_TO_WATCH', false, { title: '春日恋曲' }, titles);
  assert.equal(rows[0].title, 'Love in Spring');
  assert.equal(rows[0].altTitles, 'Spring Love|A B');
  assert.equal(rows[0].originCountry, 'TW');
  const kept = await scenario(null, 'PLAN_TO_WATCH', false, { title: 'My Own Title' }, titles);
  assert.equal(kept.rows[0].title, 'My Own Title');
  const stillChinese = await scenario(null, 'PLAN_TO_WATCH', false, { title: '春日恋曲' }, { ...titles, name: '春日恋曲' });
  assert.equal(stillChinese.rows[0].title, '春日恋曲');
});

test('Refresh replaces the cast with TMDB person IDs, in billing order', async () => {
  const { credits, people } = await scenario(null);
  const show1 = credits().filter(credit => credit.dramaId === '1');
  assert.deepEqual(show1.map(credit => [credit.personId, credit.order]), [[6, 0], [7, 1]]);
  assert.equal(people.get(6).name, 'New actor');
  assert.ok(people.get(6).fetchedAt instanceof Date);
});

test('A failed cast write rolls back the whole title, including its old cast', async () => {
  const { rows, before, credits } = await scenario(null, 'PLAN_TO_WATCH', true);
  assert.deepEqual(rows[0], before[0]);
  assert.deepEqual(credits().filter(credit => credit.dramaId === '1').map(credit => credit.personId), [99]);
  assert.deepEqual(credits().filter(credit => credit.dramaId === '2').map(credit => credit.personId), [6, 7]);
});
