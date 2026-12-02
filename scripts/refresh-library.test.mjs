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

async function scenario(failingEndpoint, status = 'PLAN_TO_WATCH', failDatabase = false) {
  const tmdb = load('src/lib/tmdb.ts', {
    '@/lib/env': load('src/lib/env.ts', {}),
    '@/lib/tmdb-request': { createTmdbRequester: () => undefined },
    axios: { defaults: {}, getAdapter: () => undefined, create: () => ({ async get(path) {
      if (path === failingEndpoint) throw new Error('Temporary outage');
      if (path.endsWith('/watch/providers')) return { data: { results: {} } };
      if (path.endsWith('/credits')) return { data: { cast: [{ name: 'New actor', order: 0 }] } };
      return { data: { overview: 'New overview', poster_path: '/new.jpg', backdrop_path: '/new-bg.jpg', genres: [{ name: 'Drama' }], seasons: [], status: 'Ended' } };
    } }) },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
      });
  const old = { overview: 'Old overview', cast: 'Old actor', genres: 'Old genre', backdropPath: '/old-bg.jpg', watchProviders: '[{"id":8}]', watchProvidersSyncedAt: new Date('2020-01-01'), airingSyncedAt: new Date('2020-01-01') };
  const rows = [1, 2].map(id => ({ ...old, id: String(id), tmdbId: id, title: `Show ${id}`, country: 'KR', status }));
  const before = rows.map(row => ({ ...row }));
  let revalidated = false;
  const actions = load('src/app/actions.ts', {
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'US', providerIds: [8] }) },
    'next/cache': { revalidatePath: () => { revalidated = true; } },
    '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: {
      findMany: async () => rows,
      update: async ({ where, data }) => {
        if (failDatabase && where.id === '1') throw new Error('Write failed');
        Object.assign(rows.find(row => row.id === where.id), data);
      },
    } } },
    '@/lib/tmdb': tmdb,
    '@/lib/date': {},
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/watched-seasons': {},
    '@/generated/prisma/enums': { WatchStatus: { WATCHING: 'WATCHING' } },
    '@/lib/action-result': load('src/lib/action-result.ts', {}),
  });
  const { data: result } = await actions.refreshLibrary();
  assert.equal(revalidated, true);
  return { rows, before, result, tmdb };
}

for (const endpoint of ['/tv/1', '/tv/1/credits', '/tv/1/watch/providers']) {
  test(`Preserves existing data on ${endpoint} failure and continues the batch`, async () => {
    const { rows, before, result } = await scenario(endpoint);
    assert.deepEqual(rows[0], before[0]);
    assert.equal(rows[1].overview, 'New overview');
    assert.equal(rows[1].watchProviders, '[]');
    assert.ok(rows[1].watchProvidersSyncedAt > before[1].watchProvidersSyncedAt);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 1, failed: 1, total: 2, failures: [{ id: "1", title: "Show 1" }] });
  });
}

test('Successful empty availability clears old providers', async () => {
  const { rows, result } = await scenario(null, 'WATCHING');
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 2, failed: 0, total: 2, failures: [] });
  assert.equal(rows[0].watchProviders, '[]');
  assert.equal(rows[0].cast, 'New actor');
  assert.equal(rows[0].airingSyncedAt, rows[0].watchProvidersSyncedAt);
});

test('A failed database update is counted and later records still refresh', async () => {
  const { rows, before, result } = await scenario(null, 'PLAN_TO_WATCH', true);
  assert.deepEqual(rows[0], before[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: 1, failed: 1, total: 2, failures: [{ id: "1", title: "Show 1" }] });
});

test('Adding a show retains the non-strict fallback behavior', async () => {
  const { tmdb } = await scenario('/tv/1');
  const data = await tmdb.getDramaDetailsByTmdbId({ tmdbId: 1, title: 'Show 1', country: 'KR', originalTitle: null, posterPath: null, releaseYear: null });
  assert.equal(data.title, 'Show 1');
  assert.equal(data.overview, null);
  assert.equal(data.watchProviders.length, 0);
});
