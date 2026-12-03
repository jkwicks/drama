import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import Database from 'better-sqlite3';
import { createTestDatabase, importSource, loadWithDependencies } from './support/real-db.mjs';

// Phase 3: these run against real, migrated SQLite databases through the
// real Prisma client (see scripts/support/real-db.mjs).
const actionResult = await importSource('src/lib/action-result.ts');
// Several tests fail on purpose; runAction logs those failures with console.error.
console.error = () => {};
const progress = await importSource('src/lib/progress.ts');
const backupViewings = await importSource('src/lib/backup-viewings.ts');
const seasonHelpers = await importSource('src/lib/watched-seasons.ts');
const date = await importSource('src/lib/date.ts');
const tmdbSeasons = await importSource('src/lib/tmdb-seasons.ts');
const statuses = { PLAN_TO_WATCH: 'PLAN_TO_WATCH', WATCHING: 'WATCHING', COMPLETED: 'COMPLETED', DROPPED: 'DROPPED' };

async function setup() {
  const { prisma: real, file } = await createTestDatabase();
  let failAfterCreate = false;
  const lookups = { count: 0 };
  // Optionally fails a transaction right after a drama is created, to test rollback.
  const failing = (tx) => new Proxy(tx, { get: (target, key) => key !== 'drama' ? target[key] : new Proxy(target.drama, {
    get: (drama, method) => method !== 'create' ? drama[method] : async (...args) => {
      const created = await drama.create(...args);
      if (failAfterCreate) throw new Error('Simulated failure after write');
      return created;
    },
  }) });
  const prisma = new Proxy(real, { get: (target, key) => key === '$transaction'
    ? (callback, options) => target.$transaction((tx) => callback(failing(tx)), options)
    : target[key] });
  const preferences = loadWithDependencies('src/lib/streaming-preferences.ts', { 'next/headers': {}, '@/lib/prisma': { prisma } });
  const dependencies = {
    'next/headers': {}, 'next/cache': { revalidatePath() {} },
    '@/lib/streaming-preferences': { ...preferences, getStreamingPreferences: async () => ({ region: 'AU' }) },
    '@/lib/queue': {}, '@/lib/prisma': { prisma },
    '@/lib/library-sync': {}, '@/lib/tmdb-seasons': tmdbSeasons,
    '@/lib/tmdb': { getDramaDetailsByTmdbId: async value => { lookups.count++; return { ...value, overview: 'New synopsis', genres: 'Drama', cast: 'Actor', backdropPath: null, watchProviders: [] }; } },
    '@/lib/date': date, '@/lib/watch-providers': { serializeWatchProviders: JSON.stringify },
    '@/lib/watched-seasons': seasonHelpers, '@/generated/prisma/enums': { WatchStatus: statuses },
    '@/lib/action-result': actionResult, '@/lib/progress': progress, '@/lib/backup-viewings': backupViewings,
  };
  const raw = loadWithDependencies('src/app/actions.ts', dependencies, { console: { ...console, error() {}, warn() {} } });
  // Successful calls resolve to their data; failures reject with the user-facing message.
  const actions = Object.fromEntries(Object.entries(raw).map(([name, action]) => [name, async (...args) => {
    const result = await action(...args);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }]));
  const db = new Database(file);
  return { actions, raw, db, prisma: real, lookups, failWrites() { failAfterCreate = true; } };
}

const row = (id, tmdbId) => ({ id, tmdbId, title: `Title ${id}`, country: 'KR', status: 'COMPLETED', liked: true, rating: 9, lastWatched: '2026-01-01T00:00:00.000Z', watchedSeasons: '1,2', sortOrder: 0 });
const backup = dramas => JSON.stringify({ version: 1, dramas });
const normalize = value => JSON.parse(JSON.stringify(value));
const omit = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const iso = value => value === null || value === undefined ? null : new Date(value).toISOString();
const tracking = async (prisma, id) => {
  const d = await prisma.drama.findUniqueOrThrow({ where: { id } });
  return { status: d.status, liked: d.liked, lastWatched: iso(d.lastWatched), rating: d.rating, removedAt: iso(d.removedAt), sortOrder: d.sortOrder };
};
const history = async (prisma, dramaId) => (await prisma.viewing.findMany({ where: { dramaId }, orderBy: { createdAt: 'asc' } }))
  .map(v => `S${v.seasonNumber} ${v.status}${v.isRewatch ? ' rewatch' : ''}${v.finishedAt ? ` ${iso(v.finishedAt).slice(0, 10)}` : ''}`);

test('Recovery migration preserves pre-existing drama rows', () => {
  const db = new Database(':memory:');
  for (const name of readdirSync('prisma/migrations').filter(name => !name.endsWith('.toml') && !name.startsWith('202610') && !name.startsWith('202612')).sort()) db.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8'));
  db.prepare('INSERT INTO Drama (id, title, country, status, rating, liked, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)').run('original', 'Original title', 'KR', 'COMPLETED', 9, 1, new Date().toISOString());
  const before = db.prepare('SELECT * FROM Drama').get();
  db.exec(readFileSync('prisma/migrations/20261004000000_library_recovery/migration.sql', 'utf8'));
  assert.deepEqual(db.prepare('SELECT * FROM Drama').get(), { ...before, removedAt: null });
  assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name = 'TMDBConfig'").get().count, 0);
  db.close();
});
test('Backup import skips or replaces duplicates by TMDB ID, retaining the existing library ID', async () => {
  const { actions, prisma } = await setup();
  await actions.importLibrary(backup([row('original', 1)]), 'skip');
  const duplicate = { ...row('other-id', 1), title: 'Corrected title', rating: 4, watchedSeasons: '1' };
  assert.deepEqual(normalize(await actions.importLibrary(backup([duplicate]), 'skip')), { imported: 0, skipped: 1 });
  assert.equal((await prisma.drama.findFirstOrThrow()).title, 'Title original');
  assert.deepEqual(await history(prisma, 'original'), ['S1 COMPLETED', 'S2 COMPLETED 2026-01-01']);
  await actions.importLibrary(backup([duplicate]), 'replace');
  const saved = await prisma.drama.findFirstOrThrow();
  assert.deepEqual([saved.id, saved.title, saved.rating], ['original', 'Corrected title', 4]);
  assert.deepEqual(await history(prisma, 'original'), ['S1 COMPLETED 2026-01-01'], '"Replace" replaces the history as a whole');
});
test('Invalid backup records and duplicate identities fail before writes', async () => {
  const { actions, prisma } = await setup();
  for (const invalid of [{ ...row('bad', 2), rating: 11 }, { ...row('bad', 2), lastWatched: 'not-a-date' }, { ...row('bad', 2), liked: 'yes' }, { ...row('bad', 2), tmdbId: -1 }]) {
    await assert.rejects(actions.importLibrary(backup([row('valid', 1), invalid]), 'skip'));
    assert.equal(await prisma.drama.count(), 0);
  }
  await assert.rejects(actions.importLibrary(backup([row('same', 1), row('same', 2)]), 'skip'));
  await assert.rejects(actions.importLibrary(backup([row('first', 1), row('second', 1)]), 'replace'));
  await assert.rejects(actions.importLibrary(JSON.stringify({ version: 999, dramas: [] }), 'skip'));
  assert.equal(await prisma.viewing.count(), 0);
});
test('Failed transaction rolls back writes, including conflicting ID/TMDB identities', async () => {
  const { actions, db, failWrites } = await setup();
  await actions.importLibrary(backup([row('a', 1), row('b', 2)]), 'skip');
  const snapshot = () => [db.prepare('SELECT * FROM Drama ORDER BY id').all(), db.prepare('SELECT * FROM Viewing ORDER BY id').all()];
  const before = snapshot();
  await assert.rejects(actions.importLibrary(backup([row('new', 3), row('a', 2)]), 'replace'));
  assert.deepEqual(snapshot(), before);
  failWrites();
  await assert.rejects(actions.importLibrary(backup([row('new', 3)]), 'skip'));
  assert.deepEqual(snapshot(), before);
});
test('Export/import roundtrip retains tracking, history and removed records; removal is reversible', async () => {
  const source = await setup(); const destination = await setup();
  await source.actions.importLibrary(backup([row('a', 1)]), 'skip');
  await source.actions.removeDrama('a');
  assert.ok(source.db.prepare('SELECT removedAt FROM Drama').get().removedAt);
  await destination.actions.importLibrary(await source.actions.exportLibrary(), 'replace');
  const exported = omit(source.db.prepare('SELECT * FROM Drama').get(), 'watchedSeasons', 'seasonStatuses');
  assert.deepEqual(destination.db.prepare('SELECT * FROM Drama').get(), { ...exported, watchedSeasons: null, seasonStatuses: null });
  assert.deepEqual(await history(destination.prisma, 'a'), await history(source.prisma, 'a'));
  await destination.actions.restoreDrama('a');
  assert.equal(destination.db.prepare('SELECT removedAt FROM Drama').get().removedAt, null);
  assert.equal(destination.db.prepare('SELECT rating FROM Drama').get().rating, 9);
});
test('Date correction edits the latest completion, accepts exact calendar dates and rejects overflow without writes', async () => {
  const { actions, prisma } = await setup(); await actions.importLibrary(backup([row('a', 1)]), 'skip');
  await actions.setCompletionDate('a', '2026-02-28');
  assert.equal((await tracking(prisma, 'a')).lastWatched, '2026-02-28T00:00:00.000Z');
  assert.deepEqual(await history(prisma, 'a'), ['S1 COMPLETED', 'S2 COMPLETED 2026-02-28']);
  await assert.rejects(actions.setCompletionDate('a', '2026-02-30'));
  assert.equal((await tracking(prisma, 'a')).lastWatched, '2026-02-28T00:00:00.000Z');
  await actions.setCompletionDate('a', null);
  assert.equal((await tracking(prisma, 'a')).lastWatched, null);
  await actions.importLibrary(backup([{ ...row('p', 2), status: 'PLAN_TO_WATCH', lastWatched: null, watchedSeasons: null }]), 'skip');
  await assert.rejects(actions.setCompletionDate('p', '2026-02-28'), /Only a completed show/);
});
test('TMDB correction retains user data and history, and rejects collisions atomically', async () => {
  const { actions, prisma } = await setup(); await actions.importLibrary(backup([row('a', 1), row('b', 2)]), 'skip');
  const before = await history(prisma, 'a');
  const suggestion = { tmdbId: 3, title: 'Correct match', originalTitle: null, posterPath: null, releaseYear: 2026, country: 'CN' };
  await actions.replaceDramaMatch('a', suggestion);
  const saved = await prisma.drama.findUniqueOrThrow({ where: { id: 'a' } });
  assert.deepEqual({ title: saved.title, tmdbId: saved.tmdbId, rating: saved.rating, liked: saved.liked, status: saved.status, lastWatched: iso(saved.lastWatched), nextEpisodeNumber: saved.nextEpisodeNumber }, {
    title: 'Correct match', tmdbId: 3, rating: 9, liked: true, status: 'COMPLETED', lastWatched: '2026-01-01T00:00:00.000Z', nextEpisodeNumber: null,
  });
  assert.deepEqual(await history(prisma, 'a'), before, 'viewings are tracking data, not TMDB data');
  await assert.rejects(actions.replaceDramaMatch('a', { ...suggestion, tmdbId: 2 }));
  assert.equal((await prisma.drama.findUniqueOrThrow({ where: { id: 'a' } })).tmdbId, 3);
});

test('Version 1 season statuses become viewings; malformed statuses are rejected', async () => {
  const { actions, prisma } = await setup();
  const seasonStatuses = JSON.stringify({ 1: 'COMPLETED', 2: 'PLAN_TO_WATCH' });
  await actions.importLibrary(backup([{ ...row('seasons', 88), status: 'PLAN_TO_WATCH', seasonStatuses }]), 'skip');
  assert.deepEqual(await history(prisma, 'seasons'), ['S1 COMPLETED 2026-01-01', 'S2 PLAN_TO_WATCH']);
  const exported = JSON.parse(await actions.exportLibrary());
  assert.equal(exported.version, 2);
  assert.equal(exported.dramas[0].seasonStatuses, undefined, 'the old columns are not exported');
  assert.deepEqual(exported.dramas[0].viewings.map(v => [v.seasonNumber, v.status, v.datesApproximate]), [[1, 'COMPLETED', true], [2, 'PLAN_TO_WATCH', true]]);
  await actions.importLibrary(JSON.stringify(exported), 'replace');
  assert.deepEqual(await history(prisma, 'seasons'), ['S1 COMPLETED 2026-01-01', 'S2 PLAN_TO_WATCH']);
  await assert.rejects(actions.importLibrary(backup([{ ...row('bad-season', 89), seasonStatuses: '{"2":"INVALID"}' }]), 'skip'));
});

test('Version 2 backups: export then import into an empty database gives the same data', async () => {
  const source = await setup(); const destination = await setup();
  await source.actions.importLibrary(backup([row('a', 1), { ...row('b', 2), status: 'PLAN_TO_WATCH', lastWatched: null, watchedSeasons: null }]), 'skip');
  await source.prisma.$transaction(tx => progress.markEpisode(tx, 'b', 1, 1, new Date('2026-03-01T10:00:00Z')));
  await source.prisma.$transaction(tx => progress.markEpisode(tx, 'b', 1, 2, new Date('2026-03-02T10:00:00Z')));
  await source.prisma.$transaction(async tx => progress.setEpisodeProgress(tx, (await tx.viewing.findFirstOrThrow({ where: { dramaId: 'b' } })).id, 5));
  await source.prisma.$transaction(tx => progress.startViewing(tx, 'a', 1));
  const exported = await source.actions.exportLibrary();
  assert.deepEqual(normalize(await destination.actions.importLibrary(exported, 'skip')), { imported: 2, skipped: 0 });
  const dump = async ({ prisma }) => (await prisma.drama.findMany({ orderBy: { id: 'asc' }, include: { viewings: { orderBy: { createdAt: 'asc' }, include: { episodes: { orderBy: { episodeNumber: 'asc' } } } } } }))
    .map(({ viewings, ...drama }) => ({ ...omit(drama, 'updatedAt', 'watchedSeasons', 'seasonStatuses'), viewings: viewings.map(({ episodes, ...v }) => ({
      ...omit(v, 'id', 'dramaId', 'updatedAt'), episodes: episodes.map(({ episodeNumber, watchedAt }) => ({ episodeNumber, watchedAt })),
    })) }));
  assert.deepEqual(await dump(destination), await dump(source));
  assert.equal((await dump(destination))[1].viewings[0].episodes.length, 4);
  assert.equal((await dump(destination))[0].status, 'WATCHING');
});

test('Version 2 backup viewings are validated, reported by row and viewing, with nothing written', async () => {
  const { raw, prisma } = await setup();
  const v2 = viewings => JSON.stringify({ version: 2, dramas: [{ ...row('a', 1), viewings }] });
  const cases = [
    [[{ seasonNumber: 1, status: 'ON_HOLD' }], 'viewing 1: invalid status'],
    [[{ seasonNumber: 0, status: 'COMPLETED' }], 'viewing 1: invalid season number'],
    [[{ seasonNumber: 1, status: 'COMPLETED', episodes: [{ episodeNumber: 1 }, { episodeNumber: 1 }] }], 'viewing 1: episode 1 appears twice'],
    [[{ seasonNumber: 1, status: 'COMPLETED', episodes: [{ episodeNumber: -2 }] }], 'viewing 1: invalid episode number'],
    [[{ seasonNumber: 1, status: 'COMPLETED', startedAt: '2026-02-01', finishedAt: '2026-01-01' }], 'viewing 1: finishedAt is before startedAt'],
    [[{ seasonNumber: 1, status: 'WATCHING' }, { seasonNumber: 1, status: 'PLAN_TO_WATCH' }], 'viewing 2: season 1 has more than one open viewing'],
    ['x', 'viewings must be a list'],
  ];
  for (const [viewings, problem] of cases) {
    assert.deepEqual(normalize(await raw.importLibrary(v2(viewings), 'skip')), { ok: false, error: `Backup row 1 (“Title a”): ${problem}` });
  }
  assert.equal(await prisma.drama.count(), 0);
  const ok = await raw.importLibrary(v2([{ seasonNumber: 1, status: 'COMPLETED', finishedAt: '2026-01-05T00:00:00.000Z' }, { seasonNumber: 1, status: 'WATCHING', isRewatch: true }]), 'skip');
  assert.equal(ok.ok, true);
  assert.deepEqual(await tracking(prisma, 'a'), { status: 'WATCHING', liked: true, lastWatched: '2026-01-05T00:00:00.000Z', rating: 9, removedAt: null, sortOrder: 0 }, 'status and lastWatched are derived again');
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
  const { raw, prisma } = await setup();
  const result = await raw.importLibrary(backup([row('a', 1), { ...row('b', 2), lastWatched: 'yesterday' }]), 'skip');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Backup row 2 (“Title b”): invalid date in lastWatched');
  assert.equal(await prisma.drama.count(), 0);
  assert.deepEqual(normalize(await raw.importLibrary('{not json', 'skip')), { ok: false, error: 'The backup file isn’t valid JSON.' });
  const seasons = await raw.importLibrary(backup([{ ...row('c', 3), seasonStatuses: '{oops' }]), 'skip');
  assert.equal(seasons.error, 'Backup row 1 (“Title c”): seasonStatuses isn’t valid JSON');
});

const show = (tmdbId, title = `Show ${tmdbId}`) => ({ tmdbId, title, originalTitle: null, posterPath: null, releaseYear: 2020, country: 'KR' });

test('Re-adding an active Completed title as Watchlist changes nothing and says it is already in the library', async () => {
  const { actions, prisma, lookups } = await setup();
  await actions.importLibrary(backup([row('done', 1)]), 'skip');
  const before = [await tracking(prisma, 'done'), await history(prisma, 'done')];
  for (const call of [
    () => actions.addDramaFromTmdb(show(1), 'PLAN_TO_WATCH'),
    () => actions.addDramaFromTmdb(show(1), 'PLAN_TO_WATCH', false),
    () => actions.addDramaFromTmdb(show(1), 'COMPLETED', false),
  ]) assert.deepEqual(normalize(await call()), { alreadyInLibrary: true, id: 'done', status: 'COMPLETED' });
  assert.deepEqual([await tracking(prisma, 'done'), await history(prisma, 'done')], before);
  assert.equal(lookups.count, 0, 'no TMDB request is needed to answer');
});

test('Re-adding a removed title restores it at the end of the queue with the requested status', async () => {
  const { actions, prisma, lookups } = await setup();
  await actions.importLibrary(backup([
    { ...row('first', 1), status: 'PLAN_TO_WATCH', sortOrder: 0, lastWatched: null, watchedSeasons: null },
    { ...row('last', 2), status: 'PLAN_TO_WATCH', sortOrder: 5, lastWatched: null, watchedSeasons: null },
    { ...row('gone', 3), sortOrder: 1, removedAt: '2026-06-01T00:00:00.000Z' },
  ]), 'skip');
  assert.deepEqual(normalize(await actions.addDramaFromTmdb(show(3), 'PLAN_TO_WATCH')), { alreadyInLibrary: false, id: 'gone', restored: true });
  const restored = await tracking(prisma, 'gone');
  assert.equal(restored.removedAt, null);
  assert.equal(restored.status, 'PLAN_TO_WATCH');
  assert.equal(restored.sortOrder, 6);
  assert.equal(restored.liked, true, 'likes are kept unless the add sets them');
  assert.equal(restored.lastWatched, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(await history(prisma, 'gone'), ['S1 COMPLETED', 'S2 COMPLETED 2026-01-01', 'S1 PLAN_TO_WATCH rewatch'], 'history is kept');
  assert.equal(lookups.count, 0, 'restoring keeps the stored metadata');
});

test('Adding a new title as Watched records a Completed viewing with a date-only completion date', async () => {
  const { actions, prisma } = await setup();
  const { id, alreadyInLibrary } = await actions.addDramaFromTmdb(show(7), 'COMPLETED', true);
  assert.equal(alreadyInLibrary, false);
  const saved = await tracking(prisma, id);
  assert.match(saved.lastWatched, /T00:00:00\.000Z$/);
  assert.equal(saved.status, 'COMPLETED');
  assert.equal(saved.liked, true);
  const [viewing] = await prisma.viewing.findMany({ where: { dramaId: id } });
  assert.equal(viewing.status, 'COMPLETED');
  assert.equal(viewing.datesApproximate, true);
  const planned = await actions.addDramaFromTmdb(show(8), 'PLAN_TO_WATCH');
  assert.equal(await prisma.viewing.count({ where: { dramaId: planned.id } }), 0, 'a watchlist add needs no viewing');
});

test('Phase 5.5: add as Watching starts the chosen season; Watched takes when you finished', async () => {
  const { actions, prisma } = await setup();
  const watching = await actions.addDramaFromTmdb(show(20), 'WATCHING', undefined, false, { seasonNumber: 2 });
  const viewings = await prisma.viewing.findMany({ where: { dramaId: watching.id } });
  assert.deepEqual(viewings.map(v => [v.seasonNumber, v.status]), [[2, 'WATCHING']]);
  assert.equal((await tracking(prisma, watching.id)).status, 'WATCHING');
  const plain = await actions.addDramaFromTmdb(show(21), 'WATCHING');
  assert.deepEqual((await prisma.viewing.findMany({ where: { dramaId: plain.id } })).map(v => [v.seasonNumber, v.status]), [[1, 'WATCHING']], 'no season given: season 1');

  const viewingOf = async id => (await prisma.viewing.findMany({ where: { dramaId: id } }))[0];
  const month = await actions.addDramaFromTmdb(show(22), 'COMPLETED', undefined, false, { finished: { kind: 'month', month: 3, year: 2024 } });
  assert.equal((await viewingOf(month.id)).finishedAt.toISOString(), '2024-03-01T00:00:00.000Z');
  assert.equal((await viewingOf(month.id)).datesApproximate, true);
  const today = await actions.addDramaFromTmdb(show(23), 'COMPLETED', undefined, false, { finished: { kind: 'today' } });
  assert.equal((await viewingOf(today.id)).datesApproximate, false, 'just finished is exact');
  const unknown = await actions.addDramaFromTmdb(show(24), 'COMPLETED', undefined, false, { finished: { kind: 'unknown' } });
  assert.equal((await viewingOf(unknown.id)).finishedAt, null);
  assert.equal((await tracking(prisma, unknown.id)).lastWatched, null);
  await assert.rejects(actions.addDramaFromTmdb(show(25), 'COMPLETED', undefined, false, { finished: { kind: 'month', month: 13, year: 2024 } }), /Invalid finish month/);
  await assert.rejects(actions.addDramaFromTmdb(show(25), 'COMPLETED', undefined, false, { finished: { kind: 'month', month: 1, year: 2999 } }), /in the future/);
  assert.equal(await prisma.drama.count({ where: { tmdbId: 25 } }), 0);
});

test('Backfill skips titles already in the library and restores removed ones without losing dates', async () => {
  const { actions, prisma } = await setup();
  await actions.importLibrary(backup([
    { ...row('active', 1), liked: false },
    { ...row('undated', 2), lastWatched: null, status: 'WATCHING' },
    { ...row('removed', 3), removedAt: '2026-06-01T00:00:00.000Z', status: 'DROPPED' },
    { ...row('removed-dated', 4), removedAt: '2026-06-01T00:00:00.000Z', sortOrder: 2 },
  ]), 'skip');
  const before = await Promise.all(['active', 'undated'].map(id => tracking(prisma, id)));
  const entry = (id, tmdbId, month = null, year = null) => ({ id, suggestion: show(tmdbId), month, year });
  const result = await actions.bulkCommitBackfill([
    entry('e1', 1, 5, 2024), entry('e2', 2), entry('e3', 3), entry('e4', 4, 3, 2025), entry('e5', 5, 7, 2023),
  ]);
  assert.deepEqual(normalize(result), {
    committed: 3, failed: 0, skipped: 2,
    successfulIds: ['e3', 'e4', 'e5'], failedIds: [], skippedIds: ['e1', 'e2'],
  });
  assert.deepEqual(await Promise.all(['active', 'undated'].map(id => tracking(prisma, id))), before, 'active titles are untouched');
  const removed = await tracking(prisma, 'removed');
  assert.equal(removed.status, 'COMPLETED');
  assert.equal(removed.removedAt, null);
  assert.equal(removed.lastWatched, '2026-01-01T00:00:00.000Z', 'no date entered keeps the old date');
  assert.equal(removed.sortOrder, 3, 'restored at the end of the queue');
  assert.deepEqual(await history(prisma, 'removed'), ['S1 COMPLETED', 'S2 COMPLETED 2026-01-01', 'S2 DROPPED rewatch', 'S2 COMPLETED rewatch']);
  assert.equal((await tracking(prisma, 'removed-dated')).lastWatched, '2025-03-01T00:00:00.000Z');
  const added = await prisma.drama.findUniqueOrThrow({ where: { tmdbId: 5 }, include: { viewings: true } });
  assert.equal(iso(added.lastWatched), '2023-07-01T00:00:00.000Z');
  assert.ok(added.viewings.every(v => v.datesApproximate), 'month and year dates are approximate');
});

test('TMDB seasons, alternative titles and origin survive backup export/import; old backups without them still import', async () => {
  const { actions, db } = await setup();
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
});

test('Streaming settings survive backup export/import; skip keeps the saved value; bad settings fail before writes', async () => {
  const { actions, db } = await setup();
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
});
