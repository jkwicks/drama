// Phase 3 data migration (scripts/migrate-history.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { addDrama, clientFor, createTestDatabase, importSource, loadWithDependencies } from './support/real-db.mjs';
import { loadActions } from './support/actions.mjs';

const root = path.resolve(import.meta.dirname, '..');
const { migrateHistory, hasBackupFromToday } = await importSource('scripts/migrate-history.ts');
const { localDateString } = await importSource('src/lib/date.ts');
const rules = await importSource('src/lib/progress-rules.ts');

const legacyRows = [
  // [title, status, lastWatched, watchedSeasons, seasonStatuses, tmdbSeasons]
  ['Plan', 'PLAN_TO_WATCH', null, null, null],
  ['Done', 'COMPLETED', '2025-01-01', null, null],
  ['Done undated', 'COMPLETED', null, null, null],
  ['Two seasons', 'COMPLETED', '2025-03-01', '1,2', null],
  ['Next season planned', 'PLAN_TO_WATCH', null, '1', '{"2":"PLAN_TO_WATCH"}'],
  ['Watching S2', 'WATCHING', null, '1', '{"2":"WATCHING"}'],
  ['Shop', 'PLAN_TO_WATCH', null, '1', null],
  ['Mission', 'DROPPED', null, '1', null],
  ['Dropped dated', 'DROPPED', '2024-12-01', null, null],
  ['Rewatching', 'WATCHING', '2024-02-01', null, null],
  ['Card changed later', 'COMPLETED', '2025-06-01', null, '{"1":"COMPLETED","2":"PLAN_TO_WATCH"}'],
];
const day = (iso) => iso && new Date(`${iso}T00:00:00.000Z`);

async function legacyLibrary() {
  const { prisma, file } = await createTestDatabase();
  for (const [index, [title, status, lastWatched, watchedSeasons, seasonStatuses]] of legacyRows.entries()) {
    await addDrama(prisma, { id: `d${index}`, title, status, lastWatched: day(lastWatched), watchedSeasons, seasonStatuses, tmdbId: index + 1 });
  }
  return { prisma, file };
}
const snapshot = async (prisma) => (await prisma.drama.findMany({ orderBy: { id: 'asc' }, include: { viewings: { orderBy: { createdAt: 'asc' } } } }))
  .map((d) => ({ id: d.id, status: d.status, lastWatched: d.lastWatched?.toISOString() ?? null, viewings: d.viewings.map((v) => ({
    seasonNumber: v.seasonNumber, status: v.status, isRewatch: v.isRewatch, startedAt: v.startedAt, finishedAt: v.finishedAt?.toISOString() ?? null, datesApproximate: v.datesApproximate,
  })) }));

test('the migration keeps every status and date, and a re-run is a no-op', async () => {
  const { prisma } = await legacyLibrary();
  const before = await prisma.drama.findMany({ orderBy: { id: 'asc' } });
  const dry = await migrateHistory(prisma, { dryRun: true });
  assert.equal(await prisma.viewing.count(), 0, 'a dry run writes nothing');
  assert.equal(await prisma.setting.count(), 0);
  const report = await migrateHistory(prisma, { dryRun: false });
  assert.deepEqual(report, dry, 'the dry run predicts the real run');
  assert.equal(report.converted, 10);
  assert.equal(report.nothingToRecord, 1);
  assert.deepEqual(report.reconciled.map((r) => r.title), ['Card changed later', 'Mission', 'Shop']);
  assert.deepEqual(report.expectedChanges, [{ title: 'Dropped dated', lastWatched: '2024-12-01' }]);
  const after = await prisma.drama.findMany({ orderBy: { id: 'asc' } });
  for (const [i, drama] of after.entries()) {
    assert.equal(drama.status, before[i].status, drama.title);
    if (drama.title !== 'Dropped dated') assert.equal(drama.lastWatched?.getTime(), before[i].lastWatched?.getTime(), drama.title);
  }
  const state = await snapshot(prisma);
  const again = await migrateHistory(prisma, { dryRun: false });
  assert.ok(again.alreadyMigratedAt);
  assert.equal(again.converted, 0);
  assert.deepEqual(await snapshot(prisma), state);
  // History deleted later is not rebuilt from the old columns.
  await prisma.viewing.deleteMany({ where: { dramaId: 'd3' } });
  await migrateHistory(prisma, { dryRun: false });
  assert.equal(await prisma.viewing.count({ where: { dramaId: 'd3' } }), 0);
});

test('titles that already have viewings are skipped within a run', async () => {
  const { prisma } = await legacyLibrary();
  await prisma.viewing.create({ data: { dramaId: 'd1', seasonNumber: 1, status: 'COMPLETED', finishedAt: day('2025-01-01') } });
  const report = await migrateHistory(prisma, { dryRun: false });
  assert.equal(report.skipped, 1);
  assert.equal(await prisma.viewing.count({ where: { dramaId: 'd1' } }), 1);
});

test('a failed comparison rolls everything back and names the titles', async () => {
  const { prisma } = await legacyLibrary();
  // Make one title come out with a different status.
  const broken = new Proxy(prisma, { get: (target, key) => key !== '$transaction' ? target[key]
    : (callback, options) => target.$transaction((tx) => callback(new Proxy(tx, { get: (t, k) => k !== 'viewing' ? t[k] : new Proxy(t.viewing, {
      get: (viewing, method) => method !== 'create' ? viewing[method]
        : (args) => viewing.create(args.data.dramaId === 'd1' ? { ...args, data: { ...args.data, status: 'DROPPED' } } : args),
    }) })), options) });
  await assert.rejects(migrateHistory(broken, { dryRun: false }), /Done: status COMPLETED → DROPPED/);
  assert.equal(await prisma.viewing.count(), 0);
  assert.equal(await prisma.setting.count(), 0, 'no marker after a failure');
  assert.equal((await prisma.drama.findUniqueOrThrow({ where: { id: 'd1' } })).status, 'COMPLETED');
});

test('a version 1 backup imports to the same result as the migration', async () => {
  const migrated = await legacyLibrary();
  const rows = await migrated.prisma.drama.findMany();
  await migrateHistory(migrated.prisma, { dryRun: false });

  const { prisma } = await createTestDatabase();
  const actions = loadActions(loadWithDependencies, {
    'next/headers': {}, 'next/cache': { revalidatePath() {} }, '@/lib/streaming-preferences': {}, '@/lib/queue': {},
    '@/lib/prisma': { prisma }, '@/lib/library-sync': {}, '@/lib/tmdb': {}, '@/lib/watch-providers': {},
    '@/lib/tmdb-seasons': await importSource('src/lib/tmdb-seasons.ts'), '@/lib/date': await importSource('src/lib/date.ts'),
    '@/lib/watched-seasons': await importSource('src/lib/watched-seasons.ts'),
    '@/generated/prisma/enums': await importSource('src/generated/prisma/enums.ts'),
    '@/lib/action-result': await importSource('src/lib/action-result.ts'),
    '@/lib/progress': await importSource('src/lib/progress.ts'), '@/lib/backup-viewings': await importSource('src/lib/backup-viewings.ts'),
  });
  const result = await actions.importLibrary(JSON.stringify({ version: 1, dramas: rows }), 'skip');
  assert.equal(result.ok, true, result.error);
  const strip = (list) => list.map(({ viewings, ...d }) => ({ ...d, viewings }));
  assert.deepEqual(strip(await snapshot(prisma)), strip(await snapshot(migrated.prisma)));
});

test('a real run needs a backup from today', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'drama-backups-'));
  assert.equal(hasBackupFromToday(dir), false);
  writeFileSync(path.join(dir, `drama-2001-01-01_120000.db`), '');
  assert.equal(hasBackupFromToday(dir), false);
  writeFileSync(path.join(dir, `drama-${localDateString()}_120000-predeploy.db`), '');
  assert.equal(hasBackupFromToday(dir), true);
  assert.equal(hasBackupFromToday(path.join(dir, 'missing')), false);
});

// The plan's check on a copy of the real library: --dry-run, then for real,
// then a re-run. Skipped where there is no library (the copy is read-only).
const liveFile = (() => {
  const env = existsSync(path.join(root, '.env')) ? readFileSync(path.join(root, '.env'), 'utf8') : '';
  const url = /^\s*DATABASE_URL\s*=\s*"?file:([^"\n]+)"?/m.exec(env)?.[1];
  return url && existsSync(url) ? url : null;
})();
test('the migration on a copy of the real library', { skip: !liveFile && 'no library database' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'drama-live-copy-'));
  const copy = path.join(dir, 'library.db');
  const live = new Database(liveFile, { readonly: true, fileMustExist: true });
  await live.backup(copy);
  live.close();
  const env = { ...process.env, DATABASE_URL: `file:${copy}`, DRAMA_BACKUP_DIR: path.join(dir, 'backups') };
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });
  const run = (...args) => spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/migrate-history.ts', ...args], { cwd: root, env, encoding: 'utf8' });

  // Once the live library has been converted (deployed 3 Dec 2026), check the
  // live result, then remove the history from the copy and rehearse the
  // conversion again from the legacy season columns, which are still there.
  const before = await clientFor(copy);
  if (await before.setting.findUnique({ where: { key: 'migration.history' } })) {
    assert.match(run('--dry-run').stdout, /already converted .* Nothing to do/);
    const dramas = await before.drama.findMany({ include: { viewings: true } });
    for (const drama of dramas) {
      if (drama.viewings.length) assert.equal(rules.deriveShowStatus(rules.seasonStatusesFromViewings(drama.viewings)), drama.status, drama.title);
      if (drama.lastWatched) assert.equal(rules.latestCompletion(drama.viewings)?.getTime(), drama.lastWatched.getTime(), drama.title);
    }
    await before.viewing.deleteMany();
    await before.setting.delete({ where: { key: 'migration.history' } });
  }
  await before.$disconnect();

  const dry = run('--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run \(nothing written\)/);
  assert.match(dry.stdout, /every status and every other completion date match/);
  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /No backup from today/);
  mkdirSync(env.DRAMA_BACKUP_DIR);
  writeFileSync(path.join(env.DRAMA_BACKUP_DIR, `drama-${localDateString()}_000000-test.db`), '');
  const real = run();
  assert.equal(real.status, 0, real.stderr);
  assert.equal(real.stdout.replace('Migrated', 'Dry run (nothing written)'), dry.stdout, 'the dry run predicted the real run');
  const prisma = await clientFor(copy);
  const viewings = await prisma.viewing.count();
  assert.ok(viewings > 0);
  const again = run();
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already converted .* Nothing to do/);
  assert.equal(await prisma.viewing.count(), viewings);
  await prisma.$disconnect();
});
