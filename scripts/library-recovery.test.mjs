import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Database from 'better-sqlite3';

const statuses = { PLAN_TO_WATCH: 'PLAN_TO_WATCH', WATCHING: 'WATCHING', COMPLETED: 'COMPLETED', DROPPED: 'DROPPED' };
function setup() {
  const db = new Database(':memory:');
  const migrations = readdirSync('prisma/migrations').filter(name => !name.endsWith('.toml')).sort();
  for (const name of migrations) db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  let failAfterCreate = false;
  const lookups = { count: 0 };
  let generated = 0;
  const encode = value => value instanceof Date ? value.toISOString() : typeof value === 'boolean' ? Number(value) : value;
  const drama = {
    async create({ data }) {
      const row = { id: `generated-${++generated}`, createdAt: new Date(), updatedAt: new Date(), ...data };
      const keys = Object.keys(row);
      db.prepare(`INSERT INTO Drama (${keys.map(key => `"${key}"`)}) VALUES (${keys.map(() => '?')})`).run(...Object.values(row).map(encode));
      if (failAfterCreate) throw new Error('Simulated failure after write');
      return row;
    },
    async findFirst({ where }) {
      for (const condition of where.OR) {
        const key = Object.keys(condition)[0];
        const row = db.prepare(`SELECT * FROM Drama WHERE "${key}" = ?`).get(condition[key]);
        if (row) return row;
      }
      return null;
    },
    async findMany() { return db.prepare('SELECT * FROM Drama').all().map(row => ({ ...row, liked: Boolean(row.liked) })); },
    async findUnique({ where }) {
      const key = Object.keys(where)[0];
      const row = db.prepare(`SELECT * FROM Drama WHERE "${key}" = ?`).get(where[key]);
      return row ? { ...row, liked: Boolean(row.liked) } : null;
    },
    async findUniqueOrThrow(query) {
      const found = await drama.findUnique(query);
      if (!found) throw new Error('Missing title');
      return found;
    },
    async updateMany({ where, data }) {
      const conditions = Object.entries(where).map(([key, value]) => value === null ? [`"${key}" IS NULL`] : [`"${key}" = ?`, encode(value)]);
      const entries = Object.entries(data).filter(([, value]) => value !== undefined);
      const { changes } = db.prepare(`UPDATE Drama SET ${entries.map(([key]) => `"${key}" = ?`)} WHERE ${conditions.map(([sql]) => sql).join(' AND ')}`)
        .run(...entries.map(([, value]) => encode(value)), ...conditions.filter(c => c.length === 2).map(([, value]) => value));
      return { count: changes };
    },
    async aggregate() { return { _max: { sortOrder: db.prepare('SELECT max(sortOrder) AS value FROM Drama').get().value } }; },
    async update({ where, data }) {
      if (!db.prepare('SELECT id FROM Drama WHERE id = ?').get(where.id)) throw new Error('Missing title');
      const keys = Object.keys(data);
      db.prepare(`UPDATE Drama SET ${keys.map(key => `"${key}" = ?`)} WHERE id = ?`).run(...Object.values(data).map(encode), where.id);
    },
  };
  const setting = {
    async findMany() { return db.prepare('SELECT * FROM Setting').all(); },
    async findUnique({ where }) { return db.prepare('SELECT * FROM Setting WHERE key = ?').get(where.key) ?? null; },
    async upsert({ where, create, update }) {
      const now = new Date().toISOString();
      if (db.prepare('SELECT key FROM Setting WHERE key = ?').get(where.key)) {
        if (update.value !== undefined) db.prepare('UPDATE Setting SET value = ?, updatedAt = ? WHERE key = ?').run(update.value, now, where.key);
      } else db.prepare('INSERT INTO Setting (key, value, updatedAt) VALUES (?, ?, ?)').run(create.key, create.value, now);
      return db.prepare('SELECT * FROM Setting WHERE key = ?').get(where.key);
    },
  };
  const prisma = { drama, setting, async $transaction(callback) {
    db.exec('BEGIN');
    try { const result = await callback({ drama, setting }); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
  const seasonHelpers = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/watched-seasons.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: seasonHelpers });
  const date = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/date.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: date, Date });
  const actionResult = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/action-result.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: actionResult, console: { error() {} } });
  const streamingPreferences = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/streaming-preferences.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: streamingPreferences, require: name => ({ 'next/headers': {}, '@/lib/prisma': { prisma } })[name],
  });
  const tmdbSeasons = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/tmdb-seasons.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: tmdbSeasons });
  const dependencies = {
    'next/headers': {}, 'next/cache': { revalidatePath() {} },
    '@/lib/streaming-preferences': { ...streamingPreferences, getStreamingPreferences: async () => ({ region: 'AU' }) },
    '@/lib/queue': {}, '@/lib/prisma': { prisma },
    '@/lib/library-sync': {}, '@/lib/tmdb-seasons': tmdbSeasons, '@/lib/tmdb': { getDramaDetailsByTmdbId: async value => { lookups.count++; return { ...value, overview: 'New synopsis', genres: 'Drama', cast: 'Actor', backdropPath: null, watchProviders: [] }; } },
    '@/lib/date': date, '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/watched-seasons': seasonHelpers, '@/generated/prisma/enums': { WatchStatus: statuses },
    '@/lib/action-result': actionResult,
  };
  const raw = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/app/actions.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: raw, require: name => { if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`); return dependencies[name]; },
    Date, console, setTimeout, Buffer,
  });
  // Successful calls resolve to their data; failures reject with the user-facing message.
  const actions = Object.fromEntries(Object.entries(raw).map(([name, action]) => [name, async (...args) => {
    const result = await action(...args);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }]));
  return { actions, raw, db, lookups, failWrites() { failAfterCreate = true; } };
}
const row = (id, tmdbId) => ({ id, tmdbId, title: `Title ${id}`, country: 'KR', status: 'COMPLETED', liked: true, rating: 9, lastWatched: '2026-01-01T00:00:00.000Z', watchedSeasons: '1,2', sortOrder: 0 });
const backup = dramas => JSON.stringify({ version: 1, dramas });
const normalize = value => JSON.parse(JSON.stringify(value));

test('Recovery migration preserves pre-existing drama rows', () => {
  const db = new Database(':memory:');
  for (const name of readdirSync('prisma/migrations').filter(name => !name.endsWith('.toml') && !name.startsWith('202610')).sort()) db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  db.prepare('INSERT INTO Drama (id, title, country, status, rating, liked, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)').run('original', 'Original title', 'KR', 'COMPLETED', 9, 1, new Date().toISOString());
  const before = db.prepare('SELECT * FROM Drama').get();
  db.exec(readFileSync('prisma/migrations/20261004000000_library_recovery/migration.sql', 'utf8'));
  assert.deepEqual(db.prepare('SELECT * FROM Drama').get(), { ...before, removedAt: null });
  assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name = 'TMDBConfig'").get().count, 0);
  db.close();
});
test('Backup import skips or replaces duplicates by TMDB ID, retaining the existing library ID', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([row('original', 1)]), 'skip');
  const duplicate = { ...row('other-id', 1), title: 'Corrected title', rating: 4 };
  assert.deepEqual(normalize(await actions.importLibrary(backup([duplicate]), 'skip')), { imported: 0, skipped: 1 });
  assert.equal(db.prepare('SELECT title FROM Drama').get().title, 'Title original');
  await actions.importLibrary(backup([duplicate]), 'replace');
  assert.deepEqual(db.prepare('SELECT id, title, rating FROM Drama').get(), { id: 'original', title: 'Corrected title', rating: 4 });
  db.close();
});
test('Invalid backup records and duplicate identities fail before writes', async () => {
  const { actions, db } = setup();
  for (const invalid of [{ ...row('bad', 2), rating: 11 }, { ...row('bad', 2), lastWatched: 'not-a-date' }, { ...row('bad', 2), liked: 'yes' }, { ...row('bad', 2), tmdbId: -1 }]) {
    await assert.rejects(actions.importLibrary(backup([row('valid', 1), invalid]), 'skip'));
    assert.equal(db.prepare('SELECT count(*) AS count FROM Drama').get().count, 0);
  }
  await assert.rejects(actions.importLibrary(backup([row('same', 1), row('same', 2)]), 'skip'));
  await assert.rejects(actions.importLibrary(backup([row('first', 1), row('second', 1)]), 'replace'));
  await assert.rejects(actions.importLibrary(JSON.stringify({ version: 999, dramas: [] }), 'skip'));
  db.close();
});
test('Failed transaction rolls back writes, including conflicting ID/TMDB identities', async () => {
  const { actions, db, failWrites } = setup();
  await actions.importLibrary(backup([row('a', 1), row('b', 2)]), 'skip');
  const before = db.prepare('SELECT * FROM Drama ORDER BY id').all();
  await assert.rejects(actions.importLibrary(backup([row('new', 3), row('a', 2)]), 'replace'));
  assert.deepEqual(db.prepare('SELECT * FROM Drama ORDER BY id').all(), before);
  failWrites();
  await assert.rejects(actions.importLibrary(backup([row('new', 3)]), 'skip'));
  assert.deepEqual(db.prepare('SELECT * FROM Drama ORDER BY id').all(), before);
  db.close();
});
test('Export/import roundtrip retains tracking and removed records; removal is reversible', async () => {
  const source = setup(); const destination = setup();
  await source.actions.importLibrary(backup([row('a', 1)]), 'skip');
  await source.actions.removeDrama('a');
  assert.ok(source.db.prepare('SELECT removedAt FROM Drama').get().removedAt);
  await destination.actions.importLibrary(await source.actions.exportLibrary(), 'replace');
  assert.deepEqual(destination.db.prepare('SELECT * FROM Drama').get(), source.db.prepare('SELECT * FROM Drama').get());
  await destination.actions.restoreDrama('a');
  assert.equal(destination.db.prepare('SELECT removedAt FROM Drama').get().removedAt, null);
  assert.equal(destination.db.prepare('SELECT rating, watchedSeasons FROM Drama').get().rating, 9);
  source.db.close(); destination.db.close();
});
test('Date correction accepts exact calendar dates and rejects overflow without writes', async () => {
  const { actions, db } = setup(); await actions.importLibrary(backup([row('a', 1)]), 'skip');
  await actions.setCompletionDate('a', '2026-02-28');
  assert.equal(db.prepare('SELECT lastWatched FROM Drama').get().lastWatched, '2026-02-28T00:00:00.000Z');
  await assert.rejects(actions.setCompletionDate('a', '2026-02-30'));
  assert.equal(db.prepare('SELECT lastWatched FROM Drama').get().lastWatched, '2026-02-28T00:00:00.000Z');
  await actions.setCompletionDate('a', null);
  assert.equal(db.prepare('SELECT lastWatched FROM Drama').get().lastWatched, null);
  db.close();
});
test('TMDB correction retains user data, clears old progress, and rejects collisions atomically', async () => {
  const { actions, db } = setup(); await actions.importLibrary(backup([row('a', 1), row('b', 2)]), 'skip');
  const suggestion = { tmdbId: 3, title: 'Correct match', originalTitle: null, posterPath: null, releaseYear: 2026, country: 'CN' };
  await actions.replaceDramaMatch('a', suggestion);
  assert.deepEqual(db.prepare('SELECT title, tmdbId, rating, liked, status, lastWatched, watchedSeasons, nextEpisodeNumber FROM Drama WHERE id = ?').get('a'), {
    title: 'Correct match', tmdbId: 3, rating: 9, liked: 1, status: 'COMPLETED', lastWatched: '2026-01-01T00:00:00.000Z', watchedSeasons: null, nextEpisodeNumber: null,
  });
  await assert.rejects(actions.replaceDramaMatch('a', { ...suggestion, tmdbId: 2 }));
  assert.equal(db.prepare('SELECT tmdbId FROM Drama WHERE id = ?').get('a').tmdbId, 3);
  db.close();
});


test('Season statuses survive backup export/import and malformed statuses are rejected', async () => {
  const { actions, db } = setup();
  const seasonStatuses = JSON.stringify({ 1: 'COMPLETED', 2: 'PLAN_TO_WATCH' });
  await actions.importLibrary(backup([{ ...row('seasons', 88), seasonStatuses }]), 'skip');
  const exported = JSON.parse(await actions.exportLibrary());
  assert.equal(exported.dramas[0].seasonStatuses, seasonStatuses);
  await actions.importLibrary(JSON.stringify(exported), 'replace');
  assert.equal(db.prepare('SELECT seasonStatuses FROM Drama').get().seasonStatuses, seasonStatuses);
  await assert.rejects(actions.importLibrary(backup([{ ...row('bad-season', 89), seasonStatuses: '{"2":"INVALID"}' }]), 'skip'));
  db.close();
});


test('Season status migration preserves existing completed seasons and show tracking', () => {
  const db = new Database(':memory:');
  for (const name of readdirSync('prisma/migrations').filter(name => !name.endsWith('.toml') && name !== '20261006000000_add_season_statuses').sort()) db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  db.prepare('INSERT INTO Drama (id, title, country, status, watchedSeasons, updatedAt) VALUES (?, ?, ?, ?, ?, ?)').run('legacy', 'Legacy', 'KR', 'COMPLETED', '1,3', new Date().toISOString());
  const before = db.prepare('SELECT * FROM Drama').get();
  db.exec(readFileSync('prisma/migrations/20261006000000_add_season_statuses/migration.sql', 'utf8'));
  assert.deepEqual(db.prepare('SELECT * FROM Drama').get(), { ...before, seasonStatuses: null });
  db.close();
});

test('A bad backup row is reported by number and title, with nothing written', async () => {
  const { raw, db } = setup();
  const result = await raw.importLibrary(backup([row('a', 1), { ...row('b', 2), lastWatched: 'yesterday' }]), 'skip');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Backup row 2 (“Title b”): invalid date in lastWatched');
  assert.equal(db.prepare('SELECT count(*) AS count FROM Drama').get().count, 0);
  assert.deepEqual(normalize(await raw.importLibrary('{not json', 'skip')), { ok: false, error: 'The backup file isn’t valid JSON.' });
  const seasons = await raw.importLibrary(backup([{ ...row('c', 3), seasonStatuses: '{oops' }]), 'skip');
  assert.equal(seasons.error, 'Backup row 1 (“Title c”): seasonStatuses isn’t valid JSON');
  db.close();
});

const show = (tmdbId, title = `Show ${tmdbId}`) => ({ tmdbId, title, originalTitle: null, posterPath: null, releaseYear: 2020, country: 'KR' });
const tracking = 'SELECT status, liked, lastWatched, rating, removedAt, sortOrder FROM Drama WHERE id = ?';

test('Re-adding an active Completed title as Watchlist changes nothing and says it is already in the library', async () => {
  const { actions, db, lookups } = setup();
  await actions.importLibrary(backup([row('done', 1)]), 'skip');
  const before = db.prepare(tracking).get('done');
  for (const call of [
    () => actions.addDramaFromTmdb(show(1), 'PLAN_TO_WATCH'),
    () => actions.addDramaFromTmdb(show(1), 'PLAN_TO_WATCH', false),
    () => actions.addDramaFromTmdb(show(1), 'COMPLETED', false),
  ]) assert.deepEqual(normalize(await call()), { alreadyInLibrary: true, id: 'done', status: 'COMPLETED' });
  assert.deepEqual(db.prepare(tracking).get('done'), before);
  assert.equal(lookups.count, 0, 'no TMDB request is needed to answer');
  db.close();
});

test('Re-adding a removed title restores it at the end of the queue with the requested status', async () => {
  const { actions, db, lookups } = setup();
  await actions.importLibrary(backup([
    { ...row('first', 1), status: 'PLAN_TO_WATCH', sortOrder: 0 },
    { ...row('last', 2), status: 'PLAN_TO_WATCH', sortOrder: 5 },
    { ...row('gone', 3), sortOrder: 1, removedAt: '2026-06-01T00:00:00.000Z' },
  ]), 'skip');
  assert.deepEqual(normalize(await actions.addDramaFromTmdb(show(3), 'PLAN_TO_WATCH')), { alreadyInLibrary: false, id: 'gone', restored: true });
  const restored = db.prepare(tracking).get('gone');
  assert.equal(restored.removedAt, null);
  assert.equal(restored.status, 'PLAN_TO_WATCH');
  assert.equal(restored.sortOrder, 6);
  assert.equal(restored.liked, 1, 'likes are kept unless the add sets them');
  assert.equal(restored.lastWatched, '2026-01-01T00:00:00.000Z');
  assert.equal(lookups.count, 0, 'restoring keeps the stored metadata');
  db.close();
});

test('Adding a new title as Watched stores today as a date-only completion date', async () => {
  const { actions, db } = setup();
  const { id, alreadyInLibrary } = await actions.addDramaFromTmdb(show(7), 'COMPLETED', true);
  assert.equal(alreadyInLibrary, false);
  const saved = db.prepare(tracking).get(id);
  assert.match(saved.lastWatched, /T00:00:00\.000Z$/);
  assert.equal(saved.status, 'COMPLETED');
  assert.equal(saved.liked, 1);
  db.close();
});

test('Backfill skips titles already in the library and restores removed ones without losing dates', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([
    { ...row('active', 1), liked: false },
    { ...row('undated', 2), lastWatched: null, status: 'WATCHING' },
    { ...row('removed', 3), removedAt: '2026-06-01T00:00:00.000Z', status: 'DROPPED' },
    { ...row('removed-dated', 4), removedAt: '2026-06-01T00:00:00.000Z', sortOrder: 2 },
  ]), 'skip');
  const before = ['active', 'undated'].map(id => db.prepare(tracking).get(id));
  const entry = (id, tmdbId, month = null, year = null) => ({ id, suggestion: show(tmdbId), month, year });
  const result = await actions.bulkCommitBackfill([
    entry('e1', 1, 5, 2024), entry('e2', 2), entry('e3', 3), entry('e4', 4, 3, 2025), entry('e5', 5, 7, 2023),
  ]);
  assert.deepEqual(normalize(result), {
    committed: 3, failed: 0, skipped: 2,
    successfulIds: ['e3', 'e4', 'e5'], failedIds: [], skippedIds: ['e1', 'e2'],
  });
  assert.deepEqual(['active', 'undated'].map(id => db.prepare(tracking).get(id)), before, 'active titles are untouched');
  const removed = db.prepare(tracking).get('removed');
  assert.equal(removed.status, 'COMPLETED');
  assert.equal(removed.removedAt, null);
  assert.equal(removed.lastWatched, '2026-01-01T00:00:00.000Z', 'no date entered keeps the old date');
  assert.equal(removed.sortOrder, 3, 'restored at the end of the queue');
  assert.equal(db.prepare(tracking).get('removed-dated').lastWatched, '2025-03-01T00:00:00.000Z');
  assert.equal(db.prepare('SELECT lastWatched FROM Drama WHERE tmdbId = 5').get().lastWatched, '2023-07-01T00:00:00.000Z');
  db.close();
});

test('Completed → Watching → Completed keeps the first completion date, in every status action', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([row('a', 1), row('b', 2), { ...row('c', 3), watchedSeasons: null }]), 'skip');
  await actions.setDramaStatus('a', 'WATCHING');
  await actions.setDramaStatus('a', 'COMPLETED');
  await actions.setDramaStatusAndLiked('b', 'WATCHING', true);
  await actions.setDramaStatusAndLiked('b', 'COMPLETED', true);
  await actions.setSeasonStatus('c', 1, 'WATCHING');
  await actions.setSeasonStatus('c', 1, 'COMPLETED');
  for (const id of ['a', 'b', 'c']) {
    const saved = db.prepare(tracking).get(id);
    assert.equal(saved.status, 'COMPLETED', id);
    assert.equal(saved.lastWatched, '2026-01-01T00:00:00.000Z', id);
  }
  db.close();
});

test('Completing a title with no completion date records today as a date-only value', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([{ ...row('a', 1), status: 'WATCHING', lastWatched: null }, { ...row('b', 2), status: 'WATCHING', lastWatched: null, watchedSeasons: null }]), 'skip');
  await actions.setDramaStatus('a', 'COMPLETED');
  await actions.setSeasonStatus('b', 1, 'COMPLETED');
  for (const id of ['a', 'b']) assert.match(db.prepare(tracking).get(id).lastWatched, /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
  db.close();
});

test('Clearing the only season of a Completed show keeps it Completed', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([{ ...row('a', 1), watchedSeasons: null }, { ...row('b', 2), status: 'DROPPED', watchedSeasons: null }]), 'skip');
  await actions.setSeasonStatus('a', 1, 'COMPLETED');
  assert.deepEqual(normalize(await actions.setSeasonStatus('a', 1, null)), {});
  assert.deepEqual(db.prepare('SELECT status, watchedSeasons, seasonStatuses, lastWatched FROM Drama WHERE id = ?').get('a'),
    { status: 'COMPLETED', watchedSeasons: null, seasonStatuses: '{}', lastWatched: '2026-01-01T00:00:00.000Z' });
  await actions.setSeasonWatched('b', 1, true);
  await actions.setSeasonWatched('b', 1, false);
  assert.equal(db.prepare('SELECT status FROM Drama WHERE id = ?').get('b').status, 'COMPLETED', 'setting a season is an explicit change; clearing it changes nothing more');
  db.close();
});

test('Browse "Plan to Watch" on a liked, completed title keeps the like', async () => {
  const { actions, db } = setup();
  await actions.importLibrary(backup([row('a', 1)]), 'skip');
  await actions.setDramaStatusAndLiked('a', 'PLAN_TO_WATCH');
  assert.deepEqual(db.prepare('SELECT status, liked, lastWatched FROM Drama').get(), { status: 'PLAN_TO_WATCH', liked: 1, lastWatched: '2026-01-01T00:00:00.000Z' });
  await actions.setDramaStatusAndLiked('a', 'COMPLETED', false);
  assert.equal(db.prepare('SELECT liked FROM Drama').get().liked, 0, 'an explicit value still applies');
  db.close();
});

test('TMDB seasons, alternative titles and origin survive backup export/import; old backups without them still import', async () => {
  const { actions, db } = setup();
  const tmdbSeasons = JSON.stringify([{ n: 1, episodes: 16, airDate: '2026-01-03', name: 'Season 1' }, { n: 2, episodes: null, airDate: null, name: 'Season 2' }]);
  await actions.importLibrary(backup([{ ...row('cached', 90), tmdbSeasons, altTitles: 'Love Story|爱情故事', originCountry: 'TW' }, row('old', 91)]), 'skip');
  const exported = JSON.parse(await actions.exportLibrary());
  const cached = exported.dramas.find(drama => drama.id === 'cached');
  assert.equal(cached.tmdbSeasons, tmdbSeasons);
  assert.equal(cached.altTitles, 'Love Story|爱情故事');
  assert.equal(cached.originCountry, 'TW');
  assert.equal(exported.dramas.find(drama => drama.id === 'old').tmdbSeasons, null);
  await actions.importLibrary(JSON.stringify(exported), 'replace');
  assert.equal(db.prepare("SELECT tmdbSeasons FROM Drama WHERE id = 'cached'").get().tmdbSeasons, tmdbSeasons);
  for (const bad of [{ tmdbSeasons: '[{"n":0,"episodes":1,"airDate":null,"name":"S0"}]' }, { tmdbSeasons: '[{"n":1,"episodes":0,"airDate":null,"name":"S1"}]' }, { tmdbSeasons: '{' }, { originCountry: 'Taiwan' }]) {
    await assert.rejects(actions.importLibrary(backup([{ ...row('bad', 92), ...bad }]), 'skip'), /Backup row 1/);
  }
  db.close();
});

test('Streaming settings survive backup export/import; skip keeps the saved value; bad settings fail before writes', async () => {
  const { actions, db } = setup();
  const au = JSON.stringify({ region: 'AU', providerIds: [8, 119] });
  const kr = JSON.stringify({ region: 'KR', providerIds: [8] });
  await actions.importLibrary(JSON.stringify({ version: 1, dramas: [row('a', 1)], settings: [{ key: 'streaming', value: au }] }), 'skip');
  const exported = JSON.parse(await actions.exportLibrary());
  assert.deepEqual(exported.settings.map(({ key, value }) => ({ key, value })), [{ key: 'streaming', value: au }]);
  await actions.importLibrary(JSON.stringify({ ...exported, settings: [{ key: 'streaming', value: kr }] }), 'skip');
  assert.equal(db.prepare('SELECT value FROM Setting').get().value, au);
  await actions.importLibrary(JSON.stringify({ ...exported, settings: [{ key: 'streaming', value: kr }] }), 'replace');
  assert.equal(db.prepare('SELECT value FROM Setting').get().value, kr);
  for (const settings of [[{ key: 'theme', value: '"dark"' }], [{ key: 'streaming', value: '{"region":"Australia"}' }], 'x']) {
    await assert.rejects(actions.importLibrary(JSON.stringify({ version: 1, dramas: [row('b', 2)], settings }), 'replace'), /setting/i);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM Drama WHERE id = 'b'").get().n, 0);
  db.close();
});
