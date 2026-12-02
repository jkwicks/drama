import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}) {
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
    setTimeout, Date, Promise, Math, Number, String, Object, Error, Set,
  }, { filename: file });
  return exports;
}

const { createTmdbRequester, retryAfterMs, isRetryable } = load('src/lib/tmdb-request.ts');

const httpError = (status, headers = {}) => Object.assign(new Error(`HTTP ${status}`), { response: { status, headers } });

/** A requester whose sleeps are recorded instead of waited for. */
function requester(transport, extra = {}) {
  const sleeps = [];
  const logs = [];
  const request = createTmdbRequester(transport, {
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5, // no jitter: delays are exactly 300 ms, 900 ms
    log: (message) => logs.push(message),
    ...extra,
  });
  return { request, sleeps, logs };
}

test('Retries a 503 and returns the later success', async () => {
  let calls = 0;
  const { request, sleeps } = requester(async () => {
    calls++;
    if (calls < 3) throw httpError(503);
    return { data: 'ok' };
  });
  assert.deepEqual(await request({ url: '/tv/1' }), { data: 'ok' });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [300, 900]);
});

test('Retries network errors and timeouts', async () => {
  for (const code of ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ERR_NETWORK', undefined]) {
    let calls = 0;
    const { request } = requester(async () => {
      if (++calls === 1) throw Object.assign(new Error('network'), { code });
      return 'ok';
    });
    assert.equal(await request({ url: '/tv/1' }), 'ok', String(code));
    assert.equal(calls, 2);
  }
});

test('Gives up after 3 attempts and rethrows the last error', async () => {
  let calls = 0;
  const { request, sleeps } = requester(async () => { calls++; throw httpError(500); });
  await assert.rejects(() => request({ url: '/tv/1' }), /HTTP 500/);
  assert.equal(calls, 3);
  assert.equal(sleeps.length, 2);
});

test('Honours Retry-After on 429, capped at 10 s', async () => {
  for (const [retryAfter, expected] of [['2', 2000], ['120', 10000], [undefined, 300]]) {
    let calls = 0;
    const { request, sleeps } = requester(async () => {
      if (++calls === 1) throw httpError(429, retryAfter === undefined ? {} : { 'Retry-After': retryAfter });
      return 'ok';
    });
    assert.equal(await request({ url: '/discover/tv' }), 'ok');
    assert.deepEqual(sleeps, [expected], `Retry-After ${retryAfter}`);
  }
});

test('Reads Retry-After as seconds or an HTTP date', () => {
  const now = Date.parse('2026-12-02T00:00:00Z');
  assert.equal(retryAfterMs(httpError(429, { 'retry-after': '3' }), now), 3000);
  assert.equal(retryAfterMs(httpError(429, { 'retry-after': 'Wed, 02 Dec 2026 00:00:05 GMT' }), now), 5000);
  assert.equal(retryAfterMs(httpError(429, { get: (name) => (name === 'retry-after' ? '1' : undefined) }), now), 1000);
  assert.equal(retryAfterMs(httpError(429, { 'retry-after': 'soon' }), now), null);
});

test('Never retries 404 or 401, and logs a 401 once', async () => {
  for (const status of [404, 401, 400]) {
    let calls = 0;
    const { request } = requester(async () => { calls++; throw httpError(status); });
    await assert.rejects(() => request({ url: '/tv/1' }));
    assert.equal(calls, 1, `HTTP ${status}`);
  }
  const { request, logs } = requester(async () => { throw httpError(401); });
  await assert.rejects(() => request({ url: '/tv/1' }));
  await assert.rejects(() => request({ url: '/tv/2' }));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /TMDB_API_KEY/);
  assert.equal(isRetryable(Object.assign(new Error('cancel'), { code: 'ERR_CANCELED' })), false);
});

test('Never has more than 8 requests in flight', async () => {
  let active = 0;
  let peak = 0;
  const pending = [];
  const { request } = requester(() => new Promise((resolve) => {
    active++;
    peak = Math.max(peak, active);
    pending.push(() => { active--; resolve('ok'); });
  }));
  const results = Array.from({ length: 20 }, (_, i) => request({ url: `/tv/${i}` }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(active, 8);
  while (pending.length) {
    pending.shift()();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(active <= 8);
  }
  assert.equal((await Promise.all(results)).length, 20);
  assert.equal(peak, 8);
  assert.equal(active, 0);
});

test('A retry waiting on backoff does not hold a slot', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let failing = 0;
  const started = [];
  const request = createTmdbRequester(async (config) => {
    started.push(config.url);
    if (config.url === '/fail' && failing++ === 0) throw httpError(503);
    return 'ok';
  }, { maxConcurrent: 1, sleep: () => gate, random: () => 0.5 });
  const slow = request({ url: '/fail' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await request({ url: '/other' }), 'ok'); // ran while /fail was backing off
  release();
  assert.equal(await slow, 'ok');
  assert.deepEqual(started, ['/fail', '/other', '/fail']);
});

test('TMDB_FAULT_RATE fails only per-title provider lookups', async () => {
  const calls = [];
  const { request } = requester(async (config) => { calls.push(config.url); return 'ok'; }, { faultRate: 1, random: () => 0 });
  assert.equal(await request({ url: '/tv/1' }), 'ok');
  assert.equal(await request({ url: '/watch/providers/tv' }), 'ok');
  await assert.rejects(() => request({ url: '/tv/1/watch/providers' }), (error) => error.response.status === 503);
  assert.deepEqual(calls, ['/tv/1', '/watch/providers/tv']);
});

test('TMDB_FAULT_PATH points fault injection at other requests', async () => {
  const { request } = requester(async () => 'ok', { faultRate: 1, faultPath: /^\/discover\/tv/, random: () => 0 });
  assert.equal(await request({ url: '/tv/1/watch/providers' }), 'ok');
  await assert.rejects(() => request({ url: '/discover/tv' }), (error) => error.response.status === 503);
});

test('tmdb.ts sends every request through the requester', async () => {
  let created;
  const tmdb = load('src/lib/tmdb.ts', {
    '@/lib/env': load('src/lib/env.ts', {}),
    '@/lib/tmdb-request': { createTmdbRequester: (transport) => ({ wraps: transport }) }, '@/lib/tmdb-seasons': {}, '@/lib/titles': {}, '@/lib/stand-ins': {},
    '@/lib/streaming-preferences': {},
    axios: {
      defaults: { adapter: ['http'] },
      getAdapter: (names) => ({ adapterFor: names }),
      create(options) { created = options; return { get() {} }; },
    },
  });
  assert.ok(tmdb.tmdb);
  assert.deepEqual(created.adapter, { wraps: { adapterFor: ['http'] } });
  assert.equal(created.timeout, 10000);
});
