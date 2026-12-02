import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function setup(path) {
  let url = new URL(path, 'http://localhost');
  const stored = new Map();
  const effects = [];
  const exports = {};
  const window = { location: { get search() { return url.search; } }, history: { replaceState(_state, _title, next) { url = new URL(next, url); } } };
  const dependencies = {
    react: { useEffect: callback => effects.push(callback), useCallback: callback => callback },
    'next/navigation': { useSearchParams: () => url.searchParams, usePathname: () => url.pathname },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/use-url-state.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, require: name => dependencies[name], window, URLSearchParams,
    sessionStorage: { setItem: (key, value) => stored.set(key, value) },
  });
  return { hooks: exports, url: () => url, stored, effects };
}

test('URL state initializes from bookmarks, preserves other filters during batched changes and clears defaults', () => {
  const { hooks, url } = setup('/browse?q=healer&country=KR&page=3');
  const [query, setQuery] = hooks.useUrlState('q', '');
  assert.equal(query, 'healer');
  const [, setCountry] = hooks.useUrlState('country', 'ALL', ['ALL', 'KR', 'CN']);
  const [, setPage] = hooks.useUrlPage();
  setQuery('Love & Time'); setCountry('CN'); setPage(1);
  assert.equal(url().searchParams.get('q'), 'Love & Time');
  assert.equal(url().searchParams.get('country'), 'CN');
  assert.equal(url().searchParams.has('page'), false);
  setQuery('');
  assert.equal(url().searchParams.has('q'), false);
});
test('URL pagination clamps invalid values and updates against the latest URL', () => {
  for (const raw of ['-1', 'garbage', '0', '99999']) {
    const { hooks } = setup(`/upcoming?page=${raw}`);
    assert.equal(hooks.useUrlPage()[0], raw === '99999' ? 500 : 1);
  }
  const { hooks, url } = setup('/browse?page=2');
  const [, setPage] = hooks.useUrlPage();
  setPage(previous => previous + 1); setPage(previous => previous + 1);
  assert.equal(url().searchParams.get('page'), '4');
});
test('Invalid filter values fall back and route state is remembered for navigation', () => {
  const { hooks, stored, effects } = setup('/?status=INVALID&q=healer');
  assert.equal(hooks.useUrlState('status', 'ALL', ['ALL', 'WATCHING'])[0], 'ALL');
  for (const effect of effects) effect();
  assert.equal(stored.get('drama-url:/'), '/?status=INVALID&q=healer');
});
