// Version 1 backups (before Phase 3): their season fields become viewings
// (src/lib/backup/v1.ts). The database columns were dropped in Phase 6.1, so
// these fields now exist only in old backup files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDrama, createTestDatabase, importSource, loadWithDependencies } from './support/real-db.mjs';
import { loadActions } from './support/actions.mjs';

const v1 = await importSource('src/lib/backup/v1.ts');

const brief = (list) => list.map((v) => `S${v.seasonNumber} ${v.status}${v.isRewatch ? ' rewatch' : ''}`);
const day = (iso) => new Date(`${iso}T00:00:00.000Z`);

test('convertLegacyProgress keeps status and lastWatched', async () => {
  const { prisma } = await createTestDatabase();
  const cases = [
    // [status, lastWatched, watchedSeasons, seasonStatuses, expected viewings, expected lastWatched]
    ['PLAN_TO_WATCH', null, null, null, [], null],
    ['COMPLETED', '2025-01-01', null, null, ['S1 COMPLETED'], '2025-01-01'],
    ['COMPLETED', null, null, null, ['S1 COMPLETED'], null],
    ['WATCHING', null, null, null, ['S1 WATCHING'], null],
    ['DROPPED', null, null, null, ['S1 DROPPED'], null],
    ['COMPLETED', '2025-03-01', '1,2', null, ['S1 COMPLETED', 'S2 COMPLETED'], '2025-03-01'],
    ['WATCHING', '2025-03-01', '1', '{"2":"WATCHING"}', ['S1 COMPLETED', 'S2 WATCHING'], '2025-03-01'],
    // The card dropdown was used after the season dropdowns (A Shop for Killers, Men on a Mission).
    ['PLAN_TO_WATCH', null, '1', null, ['S1 COMPLETED', 'S1 PLAN_TO_WATCH rewatch'], null],
    ['DROPPED', null, '1', null, ['S1 COMPLETED', 'S1 DROPPED rewatch'], null],
    ['COMPLETED', '2025-06-01', null, '{"1":"COMPLETED","2":"PLAN_TO_WATCH"}', ['S1 COMPLETED', 'S2 COMPLETED'], '2025-06-01'],
    // A rewatch in progress: the date is kept on an earlier Completed viewing.
    ['WATCHING', '2024-02-01', null, null, ['S1 COMPLETED', 'S1 WATCHING rewatch'], '2024-02-01'],
  ];
  for (const [index, [status, lastWatched, watchedSeasons, seasonStatuses, expected, expectedDate]] of cases.entries()) {
    const drama = await addDrama(prisma, { title: `Case ${index}`, status, lastWatched: lastWatched && day(lastWatched) });
    const legacy = { id: drama.id, status, lastWatched: drama.lastWatched, watchedSeasons, seasonStatuses };
    const state = await prisma.$transaction((tx) => v1.convertLegacyProgress(tx, legacy));
    const list = await prisma.viewing.findMany({ where: { dramaId: drama.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(brief(list), expected, `case ${index}`);
    assert.equal(state.status, status, `case ${index} status`);
    assert.equal(state.lastWatched?.toISOString().slice(0, 10) ?? null, expectedDate, `case ${index} date`);
    assert.ok(list.every((v) => v.datesApproximate), `case ${index} approximate`);
    if (expected.length) await assert.rejects(prisma.$transaction((tx) => v1.convertLegacyProgress(tx, legacy)), /already has viewings/);
  }
});

test('convertLegacyProgress: a dropped show keeps its date on the Dropped viewing', async () => {
  const { prisma } = await createTestDatabase();
  const drama = await addDrama(prisma, { status: 'DROPPED', lastWatched: day('2024-12-01') });
  const state = await prisma.$transaction((tx) => v1.convertLegacyProgress(tx, { ...drama, watchedSeasons: null, seasonStatuses: null }));
  assert.equal(state.status, 'DROPPED');
  assert.equal(state.lastWatched, null, 'owner’s decision: only Completed viewings set lastWatched');
  const [viewing] = await prisma.viewing.findMany();
  assert.equal(viewing.finishedAt.toISOString(), '2024-12-01T00:00:00.000Z');
});

test('legacySeasonFields checks the fields and names the problem', () => {
  assert.deepEqual(v1.legacySeasonFields({ watchedSeasons: '1,2', seasonStatuses: '{"3":"WATCHING"}' }), { watchedSeasons: '1,2', seasonStatuses: '{"3":"WATCHING"}' });
  assert.deepEqual(v1.legacySeasonFields({ watchedSeasons: '' }), { watchedSeasons: null, seasonStatuses: null });
  assert.deepEqual(v1.legacySeasonFields({}), { watchedSeasons: null, seasonStatuses: null });
  assert.throws(() => v1.legacySeasonFields({ watchedSeasons: '0,1' }), /invalid season progress/);
  assert.throws(() => v1.legacySeasonFields({ watchedSeasons: 3 }), /invalid season progress/);
  assert.throws(() => v1.legacySeasonFields({ seasonStatuses: '{oops' }), /seasonStatuses isn’t valid JSON/);
  assert.throws(() => v1.legacySeasonFields({ seasonStatuses: '{"1":"ON_HOLD"}' }), /invalid season statuses/);
  assert.throws(() => v1.legacySeasonFields({ seasonStatuses: '[]' }), /invalid season statuses/);
});

// A library as v1 exported it: the Drama rows with the old season columns.
const legacyRows = [
  // [title, status, lastWatched, watchedSeasons, seasonStatuses, expected viewings, expected lastWatched]
  ['Plan', 'PLAN_TO_WATCH', null, null, null, [], null],
  ['Done', 'COMPLETED', '2025-01-01', null, null, ['S1 COMPLETED'], '2025-01-01'],
  ['Two seasons', 'COMPLETED', '2025-03-01', '1,2', null, ['S1 COMPLETED', 'S2 COMPLETED'], '2025-03-01'],
  ['Next season planned', 'PLAN_TO_WATCH', null, '1', '{"2":"PLAN_TO_WATCH"}', ['S1 COMPLETED', 'S2 PLAN_TO_WATCH'], null],
  ['Watching S2', 'WATCHING', null, '1', '{"2":"WATCHING"}', ['S1 COMPLETED', 'S2 WATCHING'], null],
  ['Mission', 'DROPPED', null, '1', null, ['S1 COMPLETED', 'S1 DROPPED rewatch'], null],
  ['Dropped dated', 'DROPPED', '2024-12-01', null, null, ['S1 DROPPED'], null],
  ['Rewatching', 'WATCHING', '2024-02-01', null, null, ['S1 COMPLETED', 'S1 WATCHING rewatch'], '2024-02-01'],
];

test('a version 1 backup imports into a fresh database with every status and date', async () => {
  const { prisma } = await createTestDatabase();
  const actions = loadActions(loadWithDependencies, {
    'next/headers': {}, 'next/cache': { revalidatePath() {} }, '@/lib/streaming-preferences': {}, '@/lib/queue': {},
    '@/lib/prisma': { prisma }, '@/lib/library-sync': {}, '@/lib/tmdb': {}, '@/lib/watch-providers': {},
    '@/lib/tmdb-seasons': await importSource('src/lib/tmdb-seasons.ts'), '@/lib/date': await importSource('src/lib/date.ts'),
    '@/lib/backup/v1': v1,
    '@/generated/prisma/enums': await importSource('src/generated/prisma/enums.ts'),
    '@/lib/action-result': await importSource('src/lib/action-result.ts'),
    '@/lib/progress': await importSource('src/lib/progress.ts'), '@/lib/backup-viewings': await importSource('src/lib/backup-viewings.ts'),
  }, { console: { ...console, error() {}, warn() {} } });
  const dramas = legacyRows.map(([title, status, lastWatched, watchedSeasons, seasonStatuses], index) => ({
    id: `d${index}`, tmdbId: index + 1, title, country: 'KR', status, liked: false, sortOrder: index,
    lastWatched: lastWatched && day(lastWatched).toISOString(), watchedSeasons, seasonStatuses,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  const result = await actions.importLibrary(JSON.stringify({ version: 1, exportedAt: '2026-11-01T00:00:00.000Z', dramas }), 'skip');
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { imported: legacyRows.length, skipped: 0 });
  for (const [index, [title, status, , , , expected, expectedDate]] of legacyRows.entries()) {
    const drama = await prisma.drama.findUniqueOrThrow({ where: { id: `d${index}` }, include: { viewings: { orderBy: { createdAt: 'asc' } } } });
    assert.equal(drama.status, status, title);
    assert.equal(drama.lastWatched?.toISOString().slice(0, 10) ?? null, expectedDate, title);
    assert.deepEqual(brief(drama.viewings), expected, title);
  }
  const bad = await actions.importLibrary(JSON.stringify({ version: 1, dramas: [{ ...dramas[0], id: 'x', tmdbId: 99, watchedSeasons: 'one' }] }), 'skip');
  assert.equal(bad.error, 'Backup row 1 (“Plan”): invalid season progress');
});
