import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, env) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, require(name) { throw new Error(`Unexpected dependency: ${name}`); }, process: { env }, URL,
  }, { filename: file });
  return exports;
}

const env = load('src/lib/env.ts', {});
const good = { NODE_ENV: 'production', DATABASE_URL: 'file:/data/dev.db', TMDB_API_KEY: 'key' };

test('valid production configuration passes and yields the file path', () => {
  assert.deepEqual([...env.configProblems(good, () => true)], []);
  assert.equal(env.databaseFilePath(good), '/data/dev.db');
  assert.equal(env.tmdbApiKey(good), 'key');
});

test('missing DATABASE_URL fails with a clear message', () => {
  const config = { ...good, DATABASE_URL: undefined };
  assert.throws(() => env.databaseFilePath(config), /DATABASE_URL is not set/);
  assert.throws(() => env.assertValidConfig(config, () => true), /DATABASE_URL is not set/);
});

test('relative or non-file DATABASE_URL is rejected in production', () => {
  assert.throws(() => env.databaseFilePath({ ...good, DATABASE_URL: 'file:./dev.db' }), /absolute path/);
  assert.throws(() => env.databaseFilePath({ ...good, DATABASE_URL: 'postgres://x' }), /must be a SQLite file URL/);
  assert.equal(env.databaseFilePath({ ...good, NODE_ENV: 'development', DATABASE_URL: 'file:./dev.db' }), './dev.db');
});

test('a database file that does not exist is reported, not created', () => {
  const checked = [];
  const problems = env.configProblems(good, path => { checked.push(path); return false; });
  assert.deepEqual(checked, ['/data/dev.db']);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /does not exist/);
});

test('missing TMDB_API_KEY fails outside tests only', () => {
  assert.throws(() => env.tmdbApiKey({ NODE_ENV: 'production' }), /TMDB_API_KEY is not set/);
  assert.throws(() => env.tmdbApiKey({ NODE_ENV: 'development', TMDB_API_KEY: '  ' }), /TMDB_API_KEY is not set/);
  assert.equal(env.tmdbApiKey({ NODE_ENV: 'test' }), '');
});

test('every problem is reported at once', () => {
  assert.throws(() => env.assertValidConfig({ NODE_ENV: 'production' }), error => {
    assert.equal(error.name, 'ConfigError');
    assert.match(error.message, /DATABASE_URL/);
    assert.match(error.message, /TMDB_API_KEY/);
    return true;
  });
});

test('TMDB_API_BASE_URL: defaults to TMDB; overrides only to https or a local http server (Phase 6.6)', () => {
  assert.equal(env.tmdbApiBaseUrl({}), 'https://api.themoviedb.org/3');
  assert.equal(env.tmdbApiBaseUrl({ TMDB_API_BASE_URL: 'http://127.0.0.1:4010/3/' }), 'http://127.0.0.1:4010/3');
  assert.equal(env.tmdbApiBaseUrl({ TMDB_API_BASE_URL: 'http://localhost:4010/3' }), 'http://localhost:4010/3');
  assert.equal(env.tmdbApiBaseUrl({ TMDB_API_BASE_URL: 'https://tmdb.example/3' }), 'https://tmdb.example/3');
  assert.throws(() => env.tmdbApiBaseUrl({ TMDB_API_BASE_URL: 'http://192.168.1.5/3' }), /https, or http to localhost/);
  assert.throws(() => env.tmdbApiBaseUrl({ TMDB_API_BASE_URL: 'not a url' }), /must be a URL/);
  const problems = env.configProblems({ DATABASE_URL: 'file:/x.db', TMDB_API_KEY: 'k', TMDB_API_BASE_URL: 'ftp://x' });
  assert.equal(problems.length, 1);
});
