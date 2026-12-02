import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Phase 4.6: Library filters and reordering.
function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, require(name) { if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`); return dependencies[name]; },
  });
  return exports;
}
const filters = load('src/lib/library-filters.ts', { '@/lib/titles': load('src/lib/titles.ts'), '@/lib/progress-rules': load('src/lib/progress-rules.ts') });
const base = { q: '', status: 'ALL', country: 'ALL', services: [], sort: 'queue', person: null };
const drama = (title, patch = {}) => ({ title, originalTitle: null, country: 'KR', status: 'COMPLETED', liked: false, rating: null, sortOrder: 0, lastWatched: null, viewings: [], serviceKeys: [], ...patch });

test('Library: services match any selected service; status tabs include season statuses', () => {
  const titles = [
    drama('On Netflix', { serviceKeys: ['8'] }),
    drama('On Disney', { serviceKeys: ['337'] }),
    drama('Season 2 planned', { status: 'COMPLETED', viewings: [{ id: 'v1', seasonNumber: 1, status: 'COMPLETED', createdAt: new Date(1) }, { id: 'v2', seasonNumber: 2, status: 'PLAN_TO_WATCH', createdAt: new Date(2) }] }),
  ];
  assert.deepEqual(titles.filter(d => filters.matchesLibraryFilters(d, { ...base, services: ['8', '99'] })).map(d => d.title), ['On Netflix']);
  assert.deepEqual(titles.filter(d => filters.matchesLibraryFilters(d, { ...base, status: 'PLAN_TO_WATCH' })).map(d => d.title), ['Season 2 planned']);
  // Counts: the current filters with one choice swapped in (Netflix while Disney is selected).
  const current = { ...base, services: ['337'] };
  assert.equal(titles.filter(d => filters.matchesLibraryFilters(d, { ...current, services: ['8'] })).length, 1);
});

test('Library: actor filter uses the stored cast', () => {
  assert.equal(filters.matchesLibraryFilters(drama('A', { personIds: [5, 6] }), { ...base, person: 6 }), true);
  assert.equal(filters.matchesLibraryFilters(drama('B', { personIds: [5] }), { ...base, person: 6 }), false);
});

test('Library: reordering needs the whole Plan to Watch queue, and another title with a planned season no longer blocks it', () => {
  assert.equal(filters.reorderBlocked({ ...base, status: 'PLAN_TO_WATCH' }), null);
  assert.match(filters.reorderBlocked({ ...base, status: 'PLAN_TO_WATCH', q: 'x' }), /No search/);
  assert.notEqual(filters.reorderBlocked({ ...base, status: 'PLAN_TO_WATCH', services: ['8'] }), null);
  assert.notEqual(filters.reorderBlocked(base), null);
});

test('Library: queue order puts Plan to Watch first in queue order, then the rest by title', () => {
  const sorted = filters.sortLibrary([
    drama('Zed'), drama('Second', { status: 'PLAN_TO_WATCH', sortOrder: 2 }), drama('Alpha'), drama('First', { status: 'PLAN_TO_WATCH', sortOrder: 1 }),
  ], 'queue');
  assert.deepEqual([...sorted].map(d => d.title), ['First', 'Second', 'Alpha', 'Zed']);
});
