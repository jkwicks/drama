import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const lruCache = await import('../src/lib/lru-cache.ts');

// Phase 4.5: Browse filters live in the URL.
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/browse-filters.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, URLSearchParams });
const { parseBrowseParams, browseQuery, activeFilterCount, DEFAULT_FILTERS } = exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('Browse: a URL with filters reads back to the same URL (Netflix + Korean reopens the same view)', () => {
  const url = 'services=8,337&origin=KR&offer=subscription&genre=18,10765&from=2015&to=2024&score=7&hide=library&sort=newest&page=3';
  const parsed = parseBrowseParams(new URLSearchParams(url));
  assert.equal(parsed.page, 3);
  assert.deepEqual(plain(parsed.services), ['8', '337']);
  assert.equal(browseQuery(parsed, parsed.page), url);
});

test('Browse: defaults are left out of the URL and unknown values fall back', () => {
  assert.equal(browseQuery(DEFAULT_FILTERS), '');
  const parsed = parseBrowseParams({ origin: 'XX,KR', sort: 'bogus', score: '9', page: '0', from: '20', services: 'abc,8' });
  assert.deepEqual(plain(parsed.origins), ['KR']);
  assert.equal(parsed.sort, 'popular');
  assert.equal(parsed.minScore, null);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.yearFrom, null);
  assert.deepEqual(plain(parsed.services), ['8']);
});

test('Browse: older links keep working', () => {
  const parsed = parseBrowseParams(new URLSearchParams('country=CN&sort=rating&availability=missing'));
  assert.deepEqual(plain(parsed.origins), ['CN', 'TW', 'HK']);
  assert.equal(parsed.sort, 'top');
  assert.equal(parsed.availability, 'missing');
});

test('Browse: a reversed year range is swapped, pages are capped, and filters are counted', () => {
  const parsed = parseBrowseParams(new URLSearchParams('from=2024&to=2010&page=999&services=8&origin=KR,CN'));
  assert.equal(parsed.yearFrom, 2010);
  assert.equal(parsed.yearTo, 2024);
  assert.equal(parsed.page, 20);
  assert.equal(activeFilterCount(parsed), 4);
});

test('Browse: Netflix + Korean asks TMDB for Netflix (with its ad tier) in your region, Korean dramas only', () => {
  const required = { '@/lib/lru-cache': lruCache, 'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': exports, '@/lib/stand-ins': {}, '@/lib/date': { localDateString: () => '2026-12-03' },
    '@/lib/streaming-preferences': {}, '@/lib/prisma': {}, '@/lib/tmdb': {}, '@/generated/prisma/enums': {} };
  const servicesModule = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/services.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: servicesModule });
  const catalog = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/catalog.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, {
    exports: catalog, require: name => name === '@/lib/services' ? servicesModule : required[name],
  });
  const params = plain(catalog.discoverParams(parseBrowseParams(new URLSearchParams('services=8&origin=KR')), 'AU', [8, 119], 2));
  assert.equal(params.with_origin_country, 'KR');
  assert.equal(params.with_watch_providers, '8|1796');
  assert.equal(params.watch_region, 'AU');
  assert.equal(params.without_genres, '10764,10767,10763,99');
  assert.equal(params.page, 2);
  const missing = plain(catalog.discoverParams(parseBrowseParams(new URLSearchParams('availability=missing&sort=newest')), 'AU', [8], 1));
  assert.equal(missing.without_watch_providers, '8|1796');
  assert.equal(missing['first_air_date.lte'], '2026-12-03');
});

test('Browse with Viki and Netflix: an AU query for Netflix and a US query for Viki, merged by popularity', async () => {
  const calls = [];
  const servicesModule = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/services.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: servicesModule });
  const standIns = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/stand-ins.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: standIns });
  const required = { '@/lib/lru-cache': lruCache,
    'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': exports, '@/lib/stand-ins': {}, '@/lib/date': { localDateString: () => '2026-12-03' },
    '@/lib/services': servicesModule, '@/lib/stand-ins': standIns, '@/generated/prisma/enums': {},
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'AU', providerIds: [8, 344] }) },
    '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      inferCountry: () => 'KR', getWatchProviders: async () => [],
      tmdb: { get: async (_path, { params }) => {
        calls.push(params);
        return { data: { total_pages: params.watch_region === 'US' ? 4 : 2, results: params.watch_region === 'US'
          ? [{ id: 2, name: 'Viki show', popularity: 50, vote_average: 7 }, { id: 3, name: 'Both', popularity: 10, vote_average: 7 }]
          : [{ id: 1, name: 'Netflix show', popularity: 90, vote_average: 7 }, { id: 3, name: 'Both', popularity: 10, vote_average: 7 }] } };
      } },
    },
  };
  const catalog = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/catalog.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, {
    exports: catalog, require: name => { if (!(name in required)) throw new Error(`Unexpected dependency: ${name}`); return required[name]; }, console: { warn() {} },
  });
  const page = await catalog.getCatalogPage({ services: ['8', '344'] });
  assert.deepEqual(plain(calls.map(c => [c.watch_region, c.with_watch_providers])), [['AU', '8|1796'], ['US', '344']]);
  assert.deepEqual(plain(page.items.map(i => i.tmdbId)), [1, 2, 3]);
  assert.equal(page.totalPages, 4);
  calls.length = 0;
  await catalog.getCatalogPage({ services: ['344'] });
  assert.deepEqual(plain(calls.map(c => c.watch_region)), ['US'], 'Viki alone: one US query');
});
