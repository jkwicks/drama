import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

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
const seasons = load('src/lib/watched-seasons.ts', {});
const services = load('src/lib/services.ts', {});
const actionResult = load('src/lib/action-result.ts', {});
const date = load('src/lib/date.ts', {});
const rejected = async call => { const result = await call(); assert.equal(result.ok, false, 'expected { ok: false }'); return result.error; };
function actions(drama, enrichment = async s => ({ ...s, watchProviders: [] })) {
  return load('src/app/actions.ts', {
    'next/cache': { revalidatePath() {} }, 'next/headers': {},
    '@/lib/streaming-preferences': streaming,
    '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama } },
    '@/lib/library-sync': {}, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}), '@/lib/tmdb': { getDramaDetailsByTmdbId: enrichment }, '@/lib/date': date,
    '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/watched-seasons': seasons, '@/generated/prisma/enums': { WatchStatus: status },
    '@/lib/action-result': actionResult,
    // Watch history runs against real databases in progress*.test.mjs and library-recovery.test.mjs.
    '@/lib/progress': { setShowStatus: async () => ({ lastWatched: null }), setCompletionDate: async () => ({}) }, '@/lib/backup-viewings': {},
  });
}

test('Concurrent season additions and removals preserve every successful change', async () => {
  let watchedSeasons = '1';
  let seasonStatuses = null;
  let conflicts = 0;
  const api = actions({
    async findUniqueOrThrow() { return { watchedSeasons, seasonStatuses }; },
    async updateMany({ where, data }) {
      if (where.watchedSeasons !== watchedSeasons || where.seasonStatuses !== seasonStatuses) { conflicts++; return { count: 0 }; }
      watchedSeasons = data.watchedSeasons;
      seasonStatuses = data.seasonStatuses;
      return { count: 1 };
    },
  });
  await Promise.all([api.setSeasonWatched('show', 2, true), api.setSeasonWatched('show', 3, true), api.setSeasonWatched('show', 1, false)]);
  assert.deepEqual(Array.from(seasons.parseWatchedSeasons(watchedSeasons)), [2, 3]);
  assert.ok(conflicts >= 2, 'force stale reads to exercise compare-and-swap retries');
});

test('Invalid action payloads fail before any write or enrichment', async () => {
  let writes = 0;
  const api = actions({ update: async () => { writes++; }, count: async () => 0 }, async () => { writes++; });
  for (const call of [
    () => api.setDramaRating('show', 0), () => api.setDramaRating('show', 11),
    () => api.setDramaRating('show', 1.5), () => api.setDramaRating('show', NaN),
    () => api.setDramaStatus('show', 'INVALID'), () => api.setDramaLiked('show', 'true'),
    () => api.setSeasonWatched('show', -1, true), () => api.setSeasonWatched('', 1, true),
    () => api.reorderPlanToWatch(['show', 'show']), () => api.reorderPlanToWatch(['absent']),
    () => api.addDramaFromTmdb({ ...suggestion, tmdbId: -1 }, status.COMPLETED),
    () => api.addDramaFromTmdb({ ...suggestion, country: 'invalid' }, status.COMPLETED),
    () => api.addDramaFromTmdb({ ...suggestion, title: '' }, status.COMPLETED),
    () => api.addDramaFromTmdb(suggestion, status.WATCHING),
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
    '@/lib/tmdb-request': { createTmdbRequester: () => undefined }, '@/lib/tmdb-seasons': load('src/lib/tmdb-seasons.ts', {}), '@/lib/titles': load('src/lib/titles.ts', {}),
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
  const api = load('src/lib/catalog.ts', {
    '@/lib/streaming-preferences': streaming, '@/lib/services': services,
    '@/generated/prisma/enums': {}, '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      tmdb: { get: async () => ({ data: { results: [{ id: 1, name: 'Show', vote_average: 5 }] } }) },
      inferCountry: () => 'KR', getWatchProviders: async (_id, options) => {
        lookups.push(options.region);
        assert.equal(options.strict, true);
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

test('No subscriptions means the mine filter is empty and missing retains titles', async () => {
  const api = load('src/lib/catalog.ts', {
    '@/lib/streaming-preferences': { getStreamingPreferences: async () => ({ region: 'AU', providerIds: [] }) },
    '@/lib/services': services, '@/generated/prisma/enums': {},
    '@/lib/queue': {}, '@/lib/prisma': { prisma: { drama: { findMany: async () => [] } } },
    '@/lib/tmdb': {
      tmdb: { get: async () => ({ data: { results: [{ id: 1, name: 'Show', vote_average: 5 }], total_pages: 3 } }) },
      inferCountry: () => 'KR', getWatchProviders: async () => [{ id: 8, name: 'Netflix' }],
    },
  });
  assert.equal((await api.getCatalogPage({ availability: 'mine' })).items.length, 0);
  assert.equal((await api.getCatalogPage({ availability: 'missing' })).items.length, 1);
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
  const stored = load('src/lib/watch-providers.ts', { '@/lib/services': services });
  assert.equal(stored.parseWatchProviders(JSON.stringify({ region: 'AU', providers })).length, 4);
  assert.equal(stored.parseWatchProviders(JSON.stringify(providers)).length, 4);
});

test('Stored provider data retains its region and supports legacy US arrays', () => {
  const api = load('src/lib/watch-providers.ts', { '@/lib/services': services });
  const raw = api.serializeWatchProviders([{ id: 8, name: 'Netflix' }], 'AU');
  assert.equal(api.watchProvidersRegion(raw), 'AU');
  assert.equal(api.parseWatchProviders(raw)[0].id, 8);
  assert.equal(api.watchProvidersRegion('[{"id":8}]'), 'US');
  assert.equal(api.watchProvidersRegion(api.serializeWatchProviders([], 'AU')), 'AU');
});

test('Quick Add ignores out-of-order and closed-dialog search responses, including stale loading changes', async () => {
  // Run the real component effect lifecycle with controlled network promises.
  const state = [], effects = [], timers = new Map(), requests = [];
  let cursor = 0, timerId = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = { current: initial };
      return state[index];
    },
    useEffect(callback, deps) {
      const index = cursor++;
      const old = effects[index];
      if (!old || deps.some((dep, i) => dep !== old.deps[i])) {
        old?.cleanup?.();
        effects[index] = { deps, callback };
      }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const elements = names => Object.fromEntries(names.map(name => [name, name]));
  const api = load('src/components/quick-add-modal.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/image': { default: 'Image' },
    'lucide-react': elements(['CheckIcon', 'ClapperboardIcon', 'Loader2Icon', 'PlusIcon']),
    '@/components/mutation-feedback': { useMutationFeedback: () => ({ clear() {}, fail() {}, message: null }) },
    '@/app/actions': {}, '@/generated/prisma/enums': { WatchStatus: status },
    '@/lib/labels': { COUNTRY_LABELS: { KR: 'Korean' } }, '@/lib/tmdb-image': {}, '@/lib/action-result': actionResult,
    '@/components/ui/button': elements(['Button']), '@/components/ui/input': elements(['Input']),
    '@/components/ui/dialog': elements(['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogTrigger']),
  }, {
    AbortController,
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, options) {
      return new Promise(resolve => requests.push({ url, signal: options.signal, resolve }));
    },
  });
  function render() {
    cursor = 0;
    const tree = api.QuickAddModal();
    for (const effect of effects) {
      if (effect?.callback) {
        effect.cleanup = effect.callback();
        delete effect.callback;
      }
    }
    return tree;
  }
  function find(tree, type) {
    if (!tree || typeof tree !== 'object') return null;
    if (tree.type === type) return tree;
    for (const child of [tree.props?.children].flat(Infinity)) {
      const found = find(child, type);
      if (found) return found;
    }
    return null;
  }
  function flushTimers() {
    for (const [id, callback] of timers) { timers.delete(id); callback(); }
  }
  async function respond(index, title) {
    requests[index].resolve({ ok: true, json: async () => ({ results: [{ ...suggestion, title }] }) });
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }
  let tree = render();
  tree.props.onOpenChange(true);
  tree = render();
  find(tree, 'Input').props.onChange({ target: { value: 'old' } });
  tree = render(); flushTimers();
  find(tree, 'Input').props.onChange({ target: { value: 'new' } });
  tree = render(); flushTimers();
  assert.equal(requests[0].signal.aborted, true);
  await respond(0, 'Old result');
  assert.equal(state[2].length, 0);
  assert.equal(state[3], true, 'stale response must not end the newer loading state');
  await respond(1, 'New result');
  assert.equal(state[2][0].title, 'New result');
  tree = render();
  find(tree, 'Input').props.onChange({ target: { value: 'closing' } });
  tree = render(); flushTimers();
  tree.props.onOpenChange(false);
  tree = render(); flushTimers();
  assert.equal(requests[2].signal.aborted, true);
  await respond(2, 'Closed result');
  assert.equal(state[2].length, 0);
  assert.equal(state[3], false);
});


test('Season planning retains watched history and completion date; unplanning and dropping are explicit', async () => {
  let record = { watchedSeasons: '1', seasonStatuses: null, status: 'COMPLETED', lastWatched: new Date('2025-01-01') };
  const api = actions({
    async findUniqueOrThrow() { return { ...record }; },
    async updateMany({ data }) {
      for (const [key, value] of Object.entries(data)) if (value !== undefined) record[key] = value;
      return { count: 1 };
    },
  });
  await api.setSeasonStatus('show', 2, 'PLAN_TO_WATCH');
  assert.equal(record.status, 'PLAN_TO_WATCH');
  assert.equal(record.watchedSeasons, '1');
  assert.equal(record.lastWatched.toISOString(), '2025-01-01T00:00:00.000Z');
  assert.deepEqual(JSON.parse(record.seasonStatuses), { 1: 'COMPLETED', 2: 'PLAN_TO_WATCH' });
  await api.setSeasonStatus('show', 2, 'WATCHING');
  assert.equal(record.status, 'WATCHING');
  await api.setSeasonStatus('show', 2, null);
  assert.equal(record.status, 'COMPLETED');
  assert.deepEqual(JSON.parse(record.seasonStatuses), { 1: 'COMPLETED' });
  await api.setSeasonStatus('show', 2, 'DROPPED');
  assert.equal(JSON.parse(record.seasonStatuses)[2], 'DROPPED');
  await rejected(() => api.setSeasonStatus('show', 0, 'COMPLETED'));
  await rejected(() => api.setSeasonStatus('show', 2, 'INVALID'));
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
