import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadActions } from './support/actions.mjs';
const lruCache = await import('../src/lib/lru-cache.ts');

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

test('Backfill reports entry IDs independently, continues after failure, and retries failed entries', async () => {
  let fail = true;
  const writes = [];
  const actions = loadActions(load, {
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
    'next/cache': { revalidatePath() {} },
    '@/lib/queue': {}, '@/lib/prisma': { prisma: (() => {
      const drama = {
        findUnique: async () => null,
        aggregate: async () => ({ _max: { sortOrder: null } }),
        async create({ data }) {
          if (data.tmdbId === 2 && fail) throw new Error('Write failed');
          writes.push(data.tmdbId);
          return { id: `id-${data.tmdbId}` };
        },
      };
      return { drama, $transaction: callback => callback({ drama }) };
    })() },
    '@/lib/library-sync': {}, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}), '@/lib/tmdb': { getDramaDetailsByTmdbId: async suggestion => ({ ...suggestion, watchProviders: [] }) },
    '@/lib/date': { monthYearToDate: () => new Date('2020-01-01') },
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/backup/v1': {},
    '@/generated/prisma/enums': { WatchStatus: { COMPLETED: 'COMPLETED' } },
    '@/lib/action-result': load('src/lib/action-result.ts', {}),
    // Watch history runs against real databases in progress*.test.mjs and library-recovery.test.mjs.
    '@/lib/progress': { setShowStatus: async () => ({ lastWatched: null }), setCompletionDate: async () => ({}) }, '@/lib/backup-viewings': {},
  });
  const entries = [1, 2, 3].map(tmdbId => ({ id: `row-${tmdbId}`, suggestion: { tmdbId, title: `Show ${tmdbId}`, originalTitle: null, posterPath: null, releaseYear: null, country: 'KR' }, month: 1, year: 2020 }));
  const { data: result } = await actions.bulkCommitBackfill(entries);
  assert.deepEqual(Array.from(result.successfulIds), ['row-1', 'row-3']);
  assert.deepEqual(Array.from(result.failedIds), ['row-2']);
  assert.equal(result.committed, 2);
  assert.equal(result.failed, 1);
  fail = false;
  const { data: retry } = await actions.bulkCommitBackfill(entries.filter(e => result.failedIds.includes(e.id)));
  assert.deepEqual(Array.from(retry.successfulIds), ['row-2']);
  assert.deepEqual(writes, [1, 3, 2]);
});

// Phase 4.5: search filters apply to one page; a page they empty keeps its place in the paging.
for (const availability of ['all', 'mine']) {
  test(`Empty filtered search page retains later TMDB pages (${availability})`, async () => {
    const browseFilters = load('src/lib/browse-filters.ts', {});
    const catalog = load('src/lib/catalog.ts', { '@/lib/lru-cache': lruCache,
      '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
      '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
      '@/lib/tmdb': {
        tmdb: { get: async () => ({ data: { total_pages: 8, results: [{ id: 1, name: 'Show', origin_country: ['KR'], vote_average: 5 }] } }) },
        inferCountry: () => 'KR',
        getWatchProviders: async () => [],
      },
      '@/lib/services': load('src/lib/services.ts', {}),
      '@/generated/prisma/enums': {}, 'next/cache': { unstable_cache: fn => fn }, '@/lib/browse-filters': browseFilters, '@/lib/stand-ins': load('src/lib/stand-ins.ts', {}),
      '@/lib/date': { localDateString: () => '2026-12-03' },
    });
    // "all": an origin filter empties the page; "mine": the title isn't on the chosen service.
    const result = await catalog.getCatalogPage(availability === 'all' ? { q: 'Show', page: 2, origins: ['CN'] } : { q: 'Show', page: 2, services: ['8'] });
    assert.equal(result.items.length, 0);
    assert.equal(result.page, 2);
    assert.equal(result.totalPages, 8);
  });
}
