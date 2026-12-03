import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const lruCache = await import('../src/lib/lru-cache.ts');

// Phase 2: TMDB failures stay local to one item.
function load(file, dependencies, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, {
    exports, require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    }, process: { env: { NODE_ENV: 'test' } }, console: { warn() {}, error() {} }, Date,
    setTimeout, clearTimeout, ...globals,
  }, { filename: file });
  return exports;
}

const services = load('src/lib/services.ts', {});
const browseFilters = load('src/lib/browse-filters.ts', {}, { URLSearchParams });
const streaming = { getStreamingPreferences: async () => ({ region: 'AU', providerIds: [8] }) };

function catalogWith(failingIds) {
  return load('src/lib/catalog.ts', { '@/lib/lru-cache': lruCache,
    '@/lib/streaming-preferences': streaming, '@/lib/services': services, '@/generated/prisma/enums': {},
    'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': browseFilters, '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/date': { localDateString: () => '2026-12-03' },
    '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      tmdb: { get: async () => ({ data: { total_pages: 1, results: [1, 2, 3].map(id => ({ id, name: `Show ${id}`, vote_average: 5, origin_country: ['KR'] })) } }) },
      inferCountry: () => 'KR',
      getWatchProviders: async (id) => {
        if (failingIds.includes(id)) throw new Error('Timeout');
        return id === 1 ? [{ id: 8, name: 'Netflix', logoPath: null }] : [];
      },
    },
  });
}

test('Catalog: one failed provider lookup leaves the rest of the page intact', async () => {
  const page = await catalogWith([2]).getCatalogPage({});
  assert.deepEqual(page.items.map(item => item.providers === null), [false, true, false]);
  assert.equal(page.items[0].services.length, 1);
  assert.equal(page.items[2].services.length, 0);
});

test('Catalog: the availability filter keeps titles whose availability is unknown', async () => {
  // Phase 4.5: "on my services" is now choosing services; "not available" is availability: 'missing'.
  for (const availability of ['mine', 'missing']) {
    const page = await catalogWith([2]).getCatalogPage(availability === 'mine' ? { q: 'Show', services: ['8'] } : { q: 'Show', availability });
    const ids = page.items.map(item => item.tmdbId);
    assert.ok(ids.includes(2), `${availability} keeps the unknown title`);
    assert.deepEqual(ids, availability === 'mine' ? [1, 2] : [2, 3]);
  }
});

function tmdbWith(failing) {
  return load('src/lib/tmdb.ts', {
    '@/lib/env': load('src/lib/env.ts', {}),
    '@/lib/tmdb-request': { createTmdbRequester: () => undefined }, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
    '@/lib/streaming-preferences': streaming,
    axios: { defaults: {}, getAdapter: () => undefined, create: () => ({ async get(path) {
      if (failing.some(pattern => path.endsWith(pattern))) throw new Error('Timeout');
      if (path.endsWith('/watch/providers')) return { data: { results: {
        AU: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: null }] },
        US: { flatrate: [{ provider_id: 344, provider_name: 'Rakuten Viki', logo_path: null }, { provider_id: 8, provider_name: 'Netflix', logo_path: null }] },
      } } };
      return { data: { name: 'Show', overview: 'Synopsis', genres: [], seasons: [{ season_number: 1, episode_count: 16 }], status: 'Ended',
        aggregate_credits: { cast: [{ id: 1, name: 'Actor', order: 0 }] } } };
    } }) },
  });
}

test('Phase 4.10: availability lookups add Viki from the US listing, marked US, and nothing else from the US', async () => {
  const providers = JSON.parse(JSON.stringify(await tmdbWith([]).getWatchProviders(1, { strict: true, region: 'AU' })));
  assert.deepEqual(providers, [{ id: 8, name: 'Netflix', logoPath: null }, { id: 344, name: 'Rakuten Viki', logoPath: null, region: 'US' }]);
  const us = JSON.parse(JSON.stringify(await tmdbWith([]).getWatchProviders(1, { strict: true, region: 'US' })));
  assert.equal(us.find(p => p.id === 344).region, undefined, 'in the US it is a normal listing');
});

function recommender({ failCredits = [], now = { value: Date.parse('2026-12-02T00:00:00Z') }, genreCalls = { count: 0 } } = {}) {
  class FakeDate extends Date { static now() { return now.value; } }
  return load('src/lib/recommender.ts', {
    '@/lib/prisma': { prisma: {
      drama: { findMany: async () => [
        { id: 'liked', title: 'Liked', status: 'COMPLETED', rating: 9, genres: 'Drama', country: 'KR', tmdbId: 99 },
      ] },
      // The stored cast (DramaCredit), ordered by title then billing order.
      dramaCredit: { findMany: async () => [
        { dramaId: 'liked', personId: 7, person: { name: 'Actor A' } },
        { dramaId: 'liked', personId: 8, person: { name: 'Actor B' } },
      ] },
    } },
    '@/generated/prisma/enums': { WatchStatus: { COMPLETED: 'COMPLETED' }, Country: { KR: 'KR', CN: 'CN' } },
    '@/lib/tmdb': {
      inferCountry: () => 'KR',
      tmdb: { get: async (path) => {
        if (path === '/genre/tv/list') { genreCalls.count++; return { data: { genres: [{ id: 18, name: 'Drama' }] } }; }
        if (path === '/discover/tv') return { data: { results: [1, 2].map(id => ({ id, name: `Rec ${id}`, genre_ids: [18], vote_average: 8 })) } };
        const id = Number(path.split('/')[2]);
        if (failCredits.includes(id)) throw new Error('Timeout');
        // Rec 2 spells the actor differently: the match is by person ID.
        return { data: { cast: [{ id: 99, name: 'Someone else', order: 1 }, { id: 7, name: id === 2 ? 'Actor A.' : 'Actor A', order: 0 }] } };
      } },
    },
  }, { Date: FakeDate });
}


test('Recommendations: a failed cast lookup drops only the "Features" reason', async () => {
  const recs = await recommender({ failCredits: [1] }).getRecommendations();
  assert.equal(recs.length, 2);
  assert.deepEqual(Array.from(recs[0].cast), []);
  assert.ok(!recs[0].reasons.some(reason => reason.startsWith('Features')));
  assert.ok(recs[1].reasons.includes('Features Actor A'), 'matched by ID, named as stored');
  assert.deepEqual(Array.from(recs[1].cast), ['Actor A.', 'Someone else']);
});

test('Recommendations: the genre list is cached for a week, then fetched again', async () => {
  const now = { value: Date.parse('2026-12-02T00:00:00Z') };
  const genreCalls = { count: 0 };
  const api = recommender({ now, genreCalls });
  await api.getRecommendations();
  now.value += 6 * 24 * 60 * 60 * 1000;
  await api.getRecommendations();
  assert.equal(genreCalls.count, 1);
  now.value += 2 * 24 * 60 * 60 * 1000;
  await api.getRecommendations();
  assert.equal(genreCalls.count, 2);
});

const tmdbSeasons = load('src/lib/tmdb-seasons.ts', {});

test('Season cache: numbered seasons only, in order, with 0 episodes treated as unknown', () => {
  const seasons = tmdbSeasons.seasonsFromTmdb([
    { season_number: 2, episode_count: 0, air_date: '', name: 'Season 2' },
    { season_number: 0, episode_count: 5, air_date: '2025-01-01', name: 'Specials' },
    { season_number: 1, episode_count: 16, air_date: '2026-01-03', name: '' },
    { season_number: 3, episode_count: null },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(seasons)), [
    { n: 1, episodes: 16, airDate: '2026-01-03', name: 'Season 1' },
    { n: 2, episodes: null, airDate: null, name: 'Season 2' },
    { n: 3, episodes: null, airDate: null, name: 'Season 3' },
  ]);
  assert.equal(tmdbSeasons.serializeTmdbSeasons(null), null);
  assert.deepEqual(tmdbSeasons.parseTmdbSeasons(tmdbSeasons.serializeTmdbSeasons(seasons)).length, 3);
});

test('Season cache: unreadable stored values parse as empty, and the validator rejects bad entries', () => {
  for (const raw of [null, '', '{', '"x"', '[{"n":1}]']) assert.equal(tmdbSeasons.parseTmdbSeasons(raw).length, 0, String(raw));
  for (const bad of [
    [{ n: 1, episodes: 1, airDate: null, name: 'A' }, { n: 1, episodes: 1, airDate: null, name: 'B' }],
    [{ n: 1, episodes: 1, airDate: '3 Jan', name: 'A' }],
    [{ n: 1.5, episodes: 1, airDate: null, name: 'A' }],
  ]) assert.throws(() => tmdbSeasons.validateTmdbSeasons(bad));
});

const titles = load('src/lib/titles.ts', {});

test('Library search matches title, original title and alternative titles', () => {
  const drama = { title: '春日恋曲', originalTitle: '春日恋曲', altTitles: 'Spring Love|Love in Spring' };
  assert.equal(titles.matchesTitleSearch(drama, 'love in'), true);
  assert.equal(titles.matchesTitleSearch(drama, '春日'), true);
  assert.equal(titles.matchesTitleSearch(drama, 'winter'), false);
  assert.equal(titles.matchesTitleSearch({ title: 'A', originalTitle: null, altTitles: null }, '  '), true);
  assert.deepEqual(Array.from(titles.parseAltTitles('Spring Love|Love in Spring')), ['Spring Love', 'Love in Spring']);
});

test('The English title replaces only a title with no Latin letters', () => {
  assert.equal(titles.titleAfterRefresh('春日恋曲', 'Love in Spring'), 'Love in Spring');
  assert.equal(titles.titleAfterRefresh('사랑의 불시착', 'Crash Landing on You'), 'Crash Landing on You');
  assert.equal(titles.titleAfterRefresh('Crash Landing', 'Crash Landing on You'), 'Crash Landing');
  assert.equal(titles.titleAfterRefresh('春日恋曲', '春日恋曲'), '春日恋曲');
  assert.equal(titles.titleAfterRefresh('春日恋曲', null), '春日恋曲');
  assert.equal(titles.hasLatinLetters('Café'), true);
});

test('Country filter splits Chinese titles by origin, and unrefreshed ones stay under Chinese', () => {
  const tw = { country: 'CN', originCountry: 'TW' };
  const unknown = { country: 'CN', originCountry: null };
  const mainland = { country: 'CN', originCountry: 'CN' };
  assert.deepEqual(['CN', 'TW', 'HK', 'CN-MAINLAND', 'KR', 'ALL'].map(key => titles.matchesCountryFilter(tw, key)), [true, true, false, false, false, true]);
  assert.deepEqual(['CN', 'TW', 'CN-MAINLAND'].map(key => titles.matchesCountryFilter(unknown, key)), [true, false, false]);
  assert.equal(titles.matchesCountryFilter(mainland, 'CN-MAINLAND'), true);
  assert.equal(titles.originCountryFrom(['HK', 'CN']), 'HK');
  assert.equal(titles.originCountryFrom([]), null);
});

test('Cast: the top 20 by billing order, one entry per person, with the main role', () => {
  const api = tmdbWith([]);
  const cast = Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, name: `Actor ${i}`, order: 24 - i, profile_path: i === 0 ? '/a.jpg' : null, total_episode_count: 16, roles: [] }));
  cast.push({ id: 124, name: 'Duplicate', order: -1, roles: [] });
  cast.push({ id: 7, name: 'Lead', order: -2, profile_path: null, total_episode_count: 0,
    roles: [{ character: 'Cameo', episode_count: 1 }, { character: ' Kim Do-hyun ', episode_count: 15 }] });
  const credits = api.creditsFromTmdb(cast);
  assert.equal(credits.length, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(credits[0])), { personId: 7, name: 'Lead', profilePath: null, character: 'Kim Do-hyun', order: -2, episodeCount: 16 });
  assert.equal(credits[1].personId, 124); // the duplicate's first (best-billed) entry wins
  assert.equal(new Set(credits.map(credit => credit.personId)).size, 20);
  assert.ok(credits.every((credit, i) => i === 0 || credit.order >= credits[i - 1].order));
  assert.equal(api.creditsFromTmdb(undefined).length, 0);
});

function preferencesWith({ row = null, cookie, cookieStore = true } = {}) {
  const store = { row, writes: 0 };
  const prisma = { setting: {
    findUnique: async () => store.row,
    upsert: async ({ create, update }) => {
      store.writes++;
      store.row = store.row ? { ...store.row, ...update } : create;
      return store.row;
    },
  } };
  const api = load('src/lib/streaming-preferences.ts', {
    '@/lib/prisma': { prisma },
    'next/headers': { cookies: async () => {
      if (!cookieStore) throw new Error('No request');
      return { get: () => (cookie === undefined ? undefined : { value: cookie }) };
    } },
  });
  return { api, store };
}

// Phase 4.10 adds Viki (344) and iQIYI (581), matched through US listings.
test('Preferences: Australia with five services plus Viki and iQIYI when nothing is saved', async () => {
  const { api, store } = preferencesWith();
  assert.deepEqual(JSON.parse(JSON.stringify(await api.getStreamingPreferences())), { region: 'AU', providerIds: [8, 119, 337, 132, 135, 344, 581] });
  assert.equal(store.writes, 0);
  const noRequest = preferencesWith({ cookieStore: false });
  assert.equal((await noRequest.api.getStreamingPreferences()).region, 'AU');
});

test('Preferences: the saved row is used on every device, and the cookie is ignored once it exists', async () => {
  const { api, store } = preferencesWith({ row: { value: '{"region":"KR","providerIds":[8]}' }, cookie: '{"region":"GB","providerIds":[9]}' });
  assert.equal((await api.getStreamingPreferences()).region, 'KR');
  assert.equal(store.writes, 0);
});

test('Preferences: an old non-US cookie moves to the database once; a US cookie is ignored', async () => {
  const moved = preferencesWith({ cookie: '{"region":"GB","providerIds":[8,8,9]}' });
  assert.deepEqual(JSON.parse(JSON.stringify(await moved.api.getStreamingPreferences())), { region: 'GB', providerIds: [8, 9] });
  assert.equal(moved.store.writes, 1);
  assert.equal(JSON.parse(moved.store.row.value).region, 'GB');
  const us = preferencesWith({ cookie: '{"region":"US","providerIds":[8,9]}' });
  assert.equal((await us.api.getStreamingPreferences()).region, 'AU');
  assert.equal(us.store.writes, 0);
  const junk = preferencesWith({ cookie: 'not json' });
  assert.equal((await junk.api.getStreamingPreferences()).region, 'AU');
});

test('Preferences: saving validates and replaces the stored row', async () => {
  const { api, store } = preferencesWith({ row: { value: '{"region":"KR","providerIds":[8]}' } });
  await api.saveStreamingPreferencesToDatabase({ region: 'AU', providerIds: [119, 119] });
  assert.deepEqual(JSON.parse(store.row.value), { region: 'AU', providerIds: [119] });
  await assert.rejects(async () => api.saveStreamingPreferencesToDatabase({ region: 'Australia', providerIds: [] }));
});

test('Prime Video: the Australian ID (119) and its ad tier match a Prime subscription in either region', () => {
  const ids = Array.from(services.subscriptionProviderIds([119]));
  for (const id of [9, 119, 2100]) assert.ok(ids.includes(id), String(id));
  assert.equal(services.matchedServices([{ id: 2100, name: 'Amazon Prime Video with Ads' }], [119]).length, 1);
  const grouped = services.groupStreamingProviders([{ id: 119, name: 'Amazon Prime Video' }, { id: 2100, name: 'Amazon Prime Video with Ads' }]);
  assert.equal(grouped.length, 1);
  assert.deepEqual(Array.from(grouped[0].providerIds).sort(), [119, 2100]);
});

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-02T12:00:00Z');
// Up to date since Phase 4.10: the Viki/iQIYI US listing was looked up too (standIns).
const au = (credits = 1) => ({ watchProviders: '{"region":"AU","providers":[],"standIns":"US"}', creditCount: credits });
function candidate(id, fields) {
  return { id, tmdbId: Number(id.replace(/\D/g, '')) || 1, title: id, originalTitle: null, posterPath: null, releaseYear: null, country: 'KR',
    status: 'COMPLETED', airingSyncedAt: null, watchProvidersSyncedAt: new Date(NOW - 24 * HOUR), ...au(), ...fields };
}
function backgroundWith(rows, sync = async () => {}, person = { purgeOldPeople: async () => 0, purgeUnusedPeople: async () => 0 }) {
  const synced = [];
  const api = load('src/lib/background-refresh.ts', {
    '@/lib/person': person,
    '@/lib/prisma': { prisma: { drama: { findMany: async () => rows.map(({ creditCount, ...row }) => ({ ...row, _count: { credits: creditCount } })) } } },
    '@/lib/library-sync': { syncDramaFromTmdb: async (drama, region) => { synced.push([drama.id, region]); await sync(drama); } },
    '@/lib/watch-providers': load('src/lib/watch-providers.ts', { '@/lib/services': services, '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}) }),
    '@/generated/prisma/enums': { WatchStatus: { WATCHING: 'WATCHING' } },
  }, { console: { warn() {}, error() {}, info() {} } });
  return { api, synced };
}

test('Background refresh picks stale Watching titles first, then region and cast catch-up, oldest first', () => {
  const rows = [
    candidate('w-fresh', { status: 'WATCHING', airingSyncedAt: new Date(NOW - 2 * HOUR) }),
    candidate('w-stale', { status: 'WATCHING', airingSyncedAt: new Date(NOW - 13 * HOUR) }),
    candidate('w-never', { status: 'WATCHING', airingSyncedAt: null }),
    candidate('legacy-us', { watchProviders: '[{"id":8,"name":"Netflix"}]', watchProvidersSyncedAt: new Date(NOW - 90 * 24 * HOUR) }),
    candidate('no-cast', { creditCount: 0, watchProvidersSyncedAt: new Date(NOW - 5 * 24 * HOUR) }),
    candidate('no-providers', { watchProviders: null, watchProvidersSyncedAt: null }),
    candidate('before-4-10', { watchProviders: '{"region":"AU","providers":[]}', watchProvidersSyncedAt: new Date(NOW - 10 * 24 * HOUR) }),
    candidate('up-to-date', {}),
  ];
  const { api } = backgroundWith(rows);
  const picked = api.pickRefreshTitles(rows, 'AU', NOW);
  assert.deepEqual(picked.watching.map(d => d.id), ['w-never', 'w-stale']);
  assert.deepEqual(picked.catchUp.map(d => d.id), ['no-providers', 'legacy-us', 'before-4-10', 'no-cast']);
});

test('Background refresh caps a run at 10 Watching and 20 catch-up titles', () => {
  const rows = [
    ...Array.from({ length: 15 }, (_, i) => candidate(`w${i}`, { status: 'WATCHING', airingSyncedAt: new Date(NOW - (20 + i) * HOUR) })),
    ...Array.from({ length: 30 }, (_, i) => candidate(`c${i}`, { creditCount: 0 })),
  ];
  const { api } = backgroundWith(rows);
  const picked = api.pickRefreshTitles(rows, 'AU', NOW);
  assert.equal(picked.watching.length, 10);
  assert.equal(picked.watching[0].id, 'w14'); // oldest first
  assert.equal(picked.catchUp.length, 20);
});

// Phase 6.8: TMDB data must not pass 6 months, so old titles are refreshed continuously.
test('Background refresh then takes up to 10 titles synced over 30 days ago, oldest first, removed ones included', () => {
  const DAY = 24 * HOUR;
  const rows = [
    candidate('recent', { watchProvidersSyncedAt: new Date(NOW - 29 * DAY) }),
    candidate('old', { watchProvidersSyncedAt: new Date(NOW - 40 * DAY) }),
    candidate('older-removed', { watchProvidersSyncedAt: new Date(NOW - 150 * DAY), removedAt: new Date(NOW - 100 * DAY) }),
    candidate('removed-watching', { status: 'WATCHING', airingSyncedAt: null, watchProvidersSyncedAt: new Date(NOW - 2 * DAY), removedAt: new Date(NOW - DAY) }),
    candidate('removed-no-cast', { creditCount: 0, watchProvidersSyncedAt: new Date(NOW - 2 * DAY), removedAt: new Date(NOW - DAY) }),
    candidate('catching-up', { creditCount: 0, watchProvidersSyncedAt: new Date(NOW - 200 * DAY) }),
    ...Array.from({ length: 12 }, (_, i) => candidate(`bulk${i}`, { watchProvidersSyncedAt: new Date(NOW - (60 + i) * DAY) })),
  ];
  const { api } = backgroundWith(rows);
  const picked = api.pickRefreshTitles(rows, 'AU', NOW);
  assert.deepEqual(picked.watching.map(d => d.id), [], 'removed titles are not refreshed as Watching');
  assert.deepEqual(picked.catchUp.map(d => d.id), ['catching-up'], 'nor caught up');
  assert.equal(picked.oldest.length, 10);
  assert.deepEqual(picked.oldest.slice(0, 3).map(d => d.id), ['older-removed', 'bulk11', 'bulk10']);
  assert.ok(!picked.oldest.some(d => d.id === 'recent' || d.id === 'catching-up'));
});

test('Background refresh deletes old cached people and unused Person rows, and survives a pruning failure', async () => {
  const calls = [];
  const person = { purgeOldPeople: async (_db, now) => { calls.push(now.toISOString()); return 2; }, purgeUnusedPeople: async () => 3 };
  const { api } = backgroundWith([], async () => {}, person);
  const result = await api.runBackgroundRefresh('AU', { now: NOW, sleep: async () => {} });
  assert.equal(result.purged, 5);
  assert.deepEqual(calls, [new Date(NOW).toISOString()]);
  const failing = backgroundWith([], async () => {}, { purgeOldPeople: async () => { throw new Error('locked'); }, purgeUnusedPeople: async () => 0 });
  assert.equal((await failing.api.runBackgroundRefresh('AU', { now: NOW, sleep: async () => {} })).purged, 0);
});

test('Background refresh continues past a failed title and uses the given region', async () => {
  const rows = [candidate('a', { creditCount: 0 }), candidate('b', { creditCount: 0 })];
  const { api, synced } = backgroundWith(rows, async (drama) => { if (drama.id === 'a') throw new Error('TMDB down'); });
  const result = await api.runBackgroundRefresh('AU', { now: NOW, sleep: async () => {} });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { watching: 0, catchUp: 2, oldest: 0, updated: 1, failed: 1, purged: 0 });
  assert.deepEqual(synced, [['a', 'AU'], ['b', 'AU']]);
});

test('Background refresh runs one at a time, at most every 10 minutes', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { api, synced } = backgroundWith([candidate('a', { creditCount: 0 })], () => gate);
  const first = api.startBackgroundRefresh('AU', NOW);
  assert.ok(first);
  assert.equal(api.startBackgroundRefresh('AU', NOW + 11 * 60 * 1000), null); // still running
  release();
  await first;
  assert.equal(api.startBackgroundRefresh('AU', NOW + 5 * 60 * 1000), null); // too soon
  const second = api.startBackgroundRefresh('AU', NOW + 10 * 60 * 1000);
  assert.ok(second);
  await second;
  assert.equal(synced.length, 2);
});

test('Background refresh never rejects, even if loading titles fails', async () => {
  const api = load('src/lib/background-refresh.ts', {
    '@/lib/prisma': { prisma: { drama: { findMany: async () => { throw new Error('Database locked'); } } } },
    '@/lib/library-sync': {}, '@/lib/watch-providers': {}, '@/generated/prisma/enums': { WatchStatus: {} }, '@/lib/person': {},
  });
  assert.equal(await api.startBackgroundRefresh('AU', NOW), null);
});

test('"Updated 3h ago" reflects the oldest Watching title', () => {
  const date = load('src/lib/date.ts', {});
  const now = new Date(NOW);
  const watching = (hours) => ({ status: 'WATCHING', tmdbId: 1, airingSyncedAt: hours === null ? null : new Date(NOW - hours * HOUR) });
  assert.equal(date.watchingUpdatedLabel([watching(1), watching(3), { status: 'COMPLETED', tmdbId: 2, airingSyncedAt: null }], now), 'Watching shows updated 3h ago');
  assert.equal(date.watchingUpdatedLabel([watching(null)], now), 'Watching shows not updated yet');
  assert.equal(date.watchingUpdatedLabel([{ status: 'COMPLETED', tmdbId: 1, airingSyncedAt: null }], now), null);
  assert.equal(date.formatTimeAgo(new Date(NOW - 30 * 1000), now), 'just now');
  assert.equal(date.formatTimeAgo(new Date(NOW - 25 * 60 * 1000), now), '25m ago');
  assert.equal(date.formatTimeAgo(new Date(NOW - 50 * HOUR), now), '2d ago');
});
