import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadActions } from './support/actions.mjs';
const lruCache = await import('../src/lib/lru-cache.ts');

function load(file, dependencies, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    }, process: { env: { NODE_ENV: 'test' } }, console: { warn() {}, error() {} }, Date,
    setTimeout, clearTimeout, ...globals,
  }, { filename: file });
  return exports;
}
const preferences = { region: 'US', providerIds: [8] };
const streaming = { getStreamingPreferences: async () => ({ ...preferences }) };
const status = { PLAN_TO_WATCH: 'PLAN_TO_WATCH', COMPLETED: 'COMPLETED', WATCHING: 'WATCHING', DROPPED: 'DROPPED' };
const suggestion = { tmdbId: 1, title: 'Show', originalTitle: null, posterPath: null, releaseYear: null, country: 'KR' };
const services = load('src/lib/services.ts', {});
const actionResult = load('src/lib/action-result.ts', {});
const date = load('src/lib/date.ts', {});
const rejected = async call => { const result = await call(); assert.equal(result.ok, false, 'expected { ok: false }'); return result.error; };
function actions(drama, enrichment = async s => ({ ...s, watchProviders: [] })) {
  return loadActions(load, {
    'next/cache': { revalidatePath() {} }, 'next/headers': {},
    '@/lib/streaming-preferences': streaming,
    '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama } },
    '@/lib/library-sync': {}, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}), '@/lib/tmdb': { getDramaDetailsByTmdbId: enrichment }, '@/lib/date': date,
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/backup/v1': {}, '@/generated/prisma/enums': { WatchStatus: status },
    '@/lib/action-result': actionResult,
    // Watch history runs against real databases in progress*.test.mjs and library-recovery.test.mjs.
    '@/lib/progress': { setShowStatus: async () => ({ lastWatched: null }), setCompletionDate: async () => ({}) }, '@/lib/backup-viewings': {},
  });
}

// Season and status changes (Phase 3) are tested against real databases in
// progress.test.mjs and progress-actions.test.mjs.

test('Invalid action payloads fail before any write or enrichment', async () => {
  let writes = 0;
  const api = actions({ update: async () => { writes++; }, count: async () => 0 }, async () => { writes++; });
  for (const call of [
    () => api.setDramaRating('show', 0), () => api.setDramaRating('show', 11),
    () => api.setDramaRating('show', 1.5), () => api.setDramaRating('show', NaN),
    () => api.setDramaLiked('show', 'true'), () => api.setDramaLiked('', true),
    () => api.reorderPlanToWatch(['show', 'show']), () => api.reorderPlanToWatch(['absent']),
    () => api.addDramaFromTmdb({ ...suggestion, tmdbId: -1 }, status.COMPLETED),
    () => api.addDramaFromTmdb({ ...suggestion, country: 'invalid' }, status.COMPLETED),
    () => api.addDramaFromTmdb({ ...suggestion, title: '' }, status.COMPLETED),
    () => api.addDramaFromTmdb(suggestion, status.DROPPED),
    () => api.addDramaFromTmdb(suggestion, status.COMPLETED, undefined, false, { seasonNumber: 2 }),
    () => api.addDramaFromTmdb(suggestion, status.PLAN_TO_WATCH, undefined, false, { finished: { kind: 'today' } }),
  ]) await rejected(call);
  assert.equal(writes, 0);
});

test('Add requires successful enrichment and leaves the database untouched on outage', async () => {
  let writes = 0;
  const api = actions({ findUnique: async () => null, create() { writes++; } }, async (_suggestion, options) => {
    assert.equal(options.strict, true);
    throw new Error('Outage');
  });
  assert.match(await rejected(() => api.addDramaFromTmdb(suggestion, status.PLAN_TO_WATCH)), /TMDB/);
  assert.equal(writes, 0);
});

test('Search distinguishes empty results from failures and configures HTTP timeout', async () => {
  let fail = false;
  const api = load('src/lib/tmdb.ts', {
    '@/lib/env': load('src/lib/env.ts', {}),
    '@/lib/tmdb-request': { createTmdbRequester: () => undefined }, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
    axios: { defaults: {}, getAdapter: () => undefined, create(options) {
      assert.equal(options.timeout, 10000);
      return { get: async () => { if (fail) throw new Error('Outage'); return { data: { results: [] } }; } };
    } }, '@/lib/tmdb-image': {}, '@/lib/streaming-preferences': streaming,
  });
  assert.equal((await api.searchTvShows('no matches')).length, 0);
  fail = true;
  await assert.rejects(() => api.searchTvShows('outage'));
  assert.equal((await api.searchTvShows(' ')).length, 0);
});

test('A failed provider lookup affects one card, is not cached, and regions are separate', async () => {
  let fail = true;
  const lookups = [];
  const api = load('src/lib/catalog.ts', { '@/lib/lru-cache': lruCache,
    'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': load('src/lib/browse-filters.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/date': { localDateString: () => '2026-12-03' },
    '@/lib/streaming-preferences': streaming, '@/lib/services': services,
    '@/generated/prisma/enums': {}, '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      tmdb: { get: async () => ({ data: { results: [{ id: 1, name: 'Show', vote_average: 5 }] } }) },
      inferCountry: () => 'KR', getWatchProviders: async (_id, options) => {
        lookups.push(options.region);
        if (fail) throw new Error('Outage');
        return options.region === 'US' ? [{ id: 8, name: 'Netflix' }] : [];
      },
    },
  });
  const failed = (await api.getCatalogPage({})).items[0];
  assert.equal(failed.providers, null); // shown as "Availability unknown", not "Not on your services"
  assert.equal(failed.services.length, 0);
  fail = false;
  assert.equal((await api.getCatalogPage({})).items[0].services.length, 1);
  await api.getCatalogPage({});
  preferences.region = 'AU';
  assert.equal((await api.getCatalogPage({})).items[0].services.length, 0);
  preferences.region = 'US';
  assert.deepEqual(lookups, ['US', 'US', 'AU']);
});

// Phase 4.5: with no subscriptions there are no service toggles; "not on my services" keeps everything.
test('No subscriptions: "not on my services" keeps every title and sends no provider filter', async () => {
  const calls = [];
  const api = load('src/lib/catalog.ts', { '@/lib/lru-cache': lruCache,
    'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': load('src/lib/browse-filters.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/date': { localDateString: () => '2026-12-03' },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'AU', providerIds: [] }) },
    '@/lib/services': services, '@/generated/prisma/enums': {},
    '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      tmdb: { get: async (_path, { params }) => { calls.push(params); return { data: { results: [{ id: 1, name: 'Show', vote_average: 5 }], total_pages: 3 } }; } },
      inferCountry: () => 'KR', getWatchProviders: async () => [{ id: 8, name: 'Netflix' }],
    },
  });
  assert.equal((await api.getCatalogPage({ availability: 'missing' })).items.length, 1);
  assert.equal(calls[0].without_watch_providers, undefined);
  assert.equal(calls[0].watch_region, undefined);
});

test('Upcoming sends date order and page, separates undated titles, and preserves empty-page pagination', async () => {
  const calls = [];
  let fail = false;
  const api = load('src/lib/discover.ts', {
    '@/lib/date': date, '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: { findMany: async () => [{ tmdbId: 1 }] } } },
    '@/lib/tmdb': { inferCountry: () => 'KR', tmdb: { get: async (_path, { params }) => {
      if (fail) throw new Error('Outage');
      calls.push(params);
      return { data: { total_pages: 7, results: [
        { id: 1, name: 'Dated', first_air_date: '2030-01-01', vote_average: 0 },
        { id: 2, name: 'Undated', first_air_date: '', vote_average: 0 },
      ] } };
    } } },
  });
  const dated = await api.getUpcomingPage({ page: 2 });
  assert.equal(dated.discoveries.length, 0); // tracked entry excluded
  assert.equal(dated.totalPages, 7);
  assert.equal(calls[0].sort_by, 'first_air_date.asc');
  assert.equal(calls[0].page, 2);
  assert.equal(calls[0].include_null_first_air_dates, false);
  assert.equal(calls[0]['first_air_date.gte'], date.localDateString());
  const undated = await api.getUpcomingPage({ undated: true });
  assert.equal(undated.discoveries[0].tmdbId, 2);
  assert.equal(calls[1].include_null_first_air_dates, true);
  fail = true;
  await assert.rejects(() => api.getUpcomingPage());
});

test('Streaming tiers group into main services while retaining availability IDs and main logos', () => {
  const providers = [
    { id: 1796, name: 'Netflix basic with Ads', logoPath: '/ads.png' },
    { id: 8, name: 'Netflix', logoPath: '/netflix.png' },
    { id: 2100, name: 'Amazon Prime Video with Ads', logoPath: '/amazon.png' },
    { id: 9, name: 'Amazon Prime Video', logoPath: '/prime.png' },
    { id: 101, name: 'Example with Ads', logoPath: '/example-ads.png' },
    { id: 100, name: 'Example', logoPath: '/example.png' },
    { id: 102, name: 'Example Amazon Channel', logoPath: '/channel.png' },
  ];
  const groups = services.groupStreamingProviders(providers);
  assert.deepEqual(Array.from(groups, p => p.name), ['Netflix', 'Amazon Prime Video', 'Example', 'Example Amazon Channel']);
  assert.equal(groups[0].logoPath, '/netflix.png');
  assert.equal(groups[2].id, 100);
  assert.deepEqual(Array.from(groups[0].providerIds), [1796, 8]);
  assert.deepEqual(Array.from(services.matchedServices(providers, [8, 9]), p => p.label), ['Netflix', 'Amazon Prime Video']);
  assert.deepEqual(Array.from(services.matchedServices([providers[0], providers[2]], [8, 9]), p => p.label), ['Netflix', 'Amazon Prime Video']);
  assert.ok(services.subscriptionProviderIds([1796]).includes(8));
  const stored = load('src/lib/watch-providers.ts', { '@/lib/services': services, '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}) });
  assert.equal(stored.parseWatchProviders(JSON.stringify({ region: 'AU', providers })).length, 4);
  assert.equal(stored.parseWatchProviders(JSON.stringify(providers)).length, 4);
});

test('Stored provider data retains its region and supports legacy US arrays', () => {
  const api = load('src/lib/watch-providers.ts', { '@/lib/services': services, '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}) });
  const raw = api.serializeWatchProviders([{ id: 8, name: 'Netflix' }], 'AU');
  assert.equal(api.watchProvidersRegion(raw), 'AU');
  assert.equal(api.parseWatchProviders(raw)[0].id, 8);
  assert.equal(api.watchProvidersRegion('[{"id":8}]'), 'US');
  assert.equal(api.watchProvidersRegion(api.serializeWatchProviders([], 'AU')), 'AU');
});

test('Unexpected action failures are logged and reported generically; known database errors are explained', async () => {
  const logged = [];
  const api = load('src/lib/action-result.ts', {}, { console: { error: (...args) => logged.push(args) } });
  assert.deepEqual({ ...await api.runAction('x', async () => 5) }, { ok: true, data: 5 });
  assert.deepEqual({ ...await api.runAction('x', async () => { throw new api.ActionError('Readable reason'); }) }, { ok: false, error: 'Readable reason' });
  const secret = await api.runAction('x', async () => { throw new Error('SQLITE internal detail'); });
  assert.equal(secret.error, api.GENERIC_ACTION_ERROR);
  assert.equal(logged.length, 1);
  const missing = await api.runAction('x', async () => { throw Object.assign(new Error('gone'), { code: 'P2025' }); });
  assert.match(missing.error, /no longer in your library/);
  assert.throws(() => api.unwrap({ ok: false, error: 'Shown' }), error => api.errorMessage(error) === 'Shown');
  assert.equal(api.errorMessage(new TypeError('Failed to fetch')), api.UNREACHABLE_ERROR);
});
