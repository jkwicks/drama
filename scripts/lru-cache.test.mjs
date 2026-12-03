// Phase 6.4: the bounded in-memory cache used for Browse's provider lookups.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { LruCache } = await import('../src/lib/lru-cache.ts');

test('evicts the least recently used entry when full', () => {
  const cache = new LruCache(3, 1000, () => 0);
  cache.set('a', 1); cache.set('b', 2); cache.set('c', 3);
  assert.equal(cache.get('a'), 1); // a is now the most recent
  cache.set('d', 4);
  assert.equal(cache.size, 3);
  assert.equal(cache.get('b'), undefined, 'b was least recently used');
  assert.deepEqual(['a', 'c', 'd'].map(k => cache.get(k)), [1, 3, 4]);
});

test('expired entries are not returned and are pruned before evicting', () => {
  let now = 0;
  const cache = new LruCache(2, 100, () => now);
  cache.set('old', 1);
  now = 50; cache.set('fresh', 2);
  now = 120;
  assert.equal(cache.get('old'), undefined);
  assert.equal(cache.size, 1, 'reading an expired entry removes it');
  cache.set('x', 3);
  now = 160; // fresh expires at 150
  cache.set('y', 4);
  assert.equal(cache.get('x'), 3, 'the expired entry went first, not the live one');
  assert.equal(cache.get('y'), 4);
});

test('re-setting a key replaces it without growing, and the cap is validated', () => {
  const cache = new LruCache(2, 1000, () => 0);
  cache.set('a', 1); cache.set('a', 2);
  assert.equal(cache.size, 1);
  assert.equal(cache.get('a'), 2);
  assert.throws(() => new LruCache(0, 1000), /positive integer/);
});

test('2,000 titles stay capped at 2,000 entries', () => {
  const cache = new LruCache(2000, 6 * 60 * 60 * 1000);
  for (let id = 0; id < 5000; id++) cache.set(`AU:${id}`, []);
  assert.equal(cache.size, 2000);
  assert.equal(cache.get('AU:2999'), undefined);
  assert.deepEqual(cache.get('AU:4999'), []);
});
