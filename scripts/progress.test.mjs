// Phase 3 watch-history rules, against real SQLite databases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDrama, createTestDatabase, importSource, seasonsJson } from './support/real-db.mjs';

const progress = await importSource('src/lib/progress.ts');
const rules = await importSource('src/lib/progress-rules.ts');

async function setup(dramaData = {}) {
  const { prisma } = await createTestDatabase();
  const drama = await addDrama(prisma, dramaData);
  const run = (fn, ...args) => prisma.$transaction((tx) => fn(tx, ...args));
  const viewings = () => prisma.viewing.findMany({ where: { dramaId: drama.id }, orderBy: { createdAt: 'asc' }, include: { episodes: { orderBy: { episodeNumber: 'asc' } } } });
  const show = () => prisma.drama.findUniqueOrThrow({ where: { id: drama.id } });
  return { prisma, drama, id: drama.id, run, viewings, show };
}
const brief = (list) => list.map((v) => `S${v.seasonNumber} ${v.status}${v.isRewatch ? ' rewatch' : ''}`);
const day = (iso) => new Date(`${iso}T00:00:00.000Z`);

// ─── Pure rules ─────────────────────────────────────────────────────────────

test('rule 3: show status from season statuses', () => {
  const derive = rules.deriveShowStatus;
  assert.equal(derive({}), 'PLAN_TO_WATCH', 'no viewings');
  assert.equal(derive({ 1: 'COMPLETED', 2: 'WATCHING', 3: 'PLAN_TO_WATCH' }), 'WATCHING');
  assert.equal(derive({ 1: 'COMPLETED', 2: 'PLAN_TO_WATCH' }), 'PLAN_TO_WATCH');
  assert.equal(derive({ 1: 'COMPLETED' }), 'COMPLETED', 'completed seasons followed only by unplanned ones');
  assert.equal(derive({ 1: 'COMPLETED', 2: 'DROPPED' }), 'DROPPED', 'dropped after finishing season 1');
  assert.equal(derive({ 1: 'DROPPED', 2: 'COMPLETED' }), 'COMPLETED', 'the highest closed season decides');
});

test('rule 2: a season takes the status of its most recent viewing', () => {
  const at = (ms) => new Date(1_700_000_000_000 + ms);
  const seasons = rules.seasonStatusesFromViewings([
    { id: 'a', seasonNumber: 1, status: 'COMPLETED', createdAt: at(0) },
    { id: 'b', seasonNumber: 1, status: 'WATCHING', createdAt: at(5) },
    { id: 'c', seasonNumber: 2, status: 'DROPPED', createdAt: at(1) },
  ]);
  assert.deepEqual({ ...seasons }, { 1: 'WATCHING', 2: 'DROPPED' });
});

test('season badges only appear when they add something to the show status', () => {
  const v = (id, seasonNumber, status) => ({ id, seasonNumber, status, createdAt: new Date(1_700_000_000_000 + id.charCodeAt(0)) });
  assert.deepEqual(rules.seasonBadges([], 'PLAN_TO_WATCH'), []);
  assert.deepEqual(rules.seasonBadges([v('a', 1, 'COMPLETED')], 'COMPLETED'), [], 'single season: the status says it all');
  assert.deepEqual(rules.seasonBadges([v('a', 1, 'COMPLETED'), v('b', 2, 'WATCHING')], 'WATCHING'), [[1, 'COMPLETED'], [2, 'WATCHING']]);
  assert.deepEqual(rules.seasonBadges([v('a', 1, 'DROPPED')], 'DROPPED'), []);
  assert.deepEqual(rules.seasonBadges([v('a', 1, 'COMPLETED')], 'WATCHING'), [[1, 'COMPLETED']], 'shown while the card status is changing');
});

test('current season: lowest without a completion, else season 1', () => {
  const v = (seasonNumber, status) => ({ id: `${seasonNumber}${status}`, seasonNumber, status, createdAt: new Date() });
  assert.equal(rules.currentSeason([], []), 1);
  assert.equal(rules.currentSeason([v(1, 'COMPLETED')], [1, 2, 3]), 2);
  assert.equal(rules.currentSeason([v(1, 'COMPLETED'), v(2, 'COMPLETED')], [1, 2]), 1, 'all completed: rewatch season 1');
  assert.equal(rules.currentSeason([v(1, 'COMPLETED'), v(2, 'DROPPED')], []), 2, 'seasons with viewings count without TMDB data');
});

// ─── Rule 1 ─────────────────────────────────────────────────────────────────

test('rule 1: one open viewing per season, checked in the transaction and by the index', async () => {
  const { prisma, id, run, viewings } = await setup();
  await run(progress.planSeason, id, 1);
  await run(progress.planSeason, id, 1);
  await run(progress.startViewing, id, 1);
  await run(progress.startViewing, id, 1);
  assert.deepEqual(brief(await viewings()), ['S1 WATCHING']);
  await assert.rejects(run((tx) => progress.createViewing(tx, { dramaId: id, seasonNumber: 1, status: 'PLAN_TO_WATCH' })), /already in progress/);
  await assert.rejects(prisma.viewing.create({ data: { dramaId: id, seasonNumber: 1, status: 'PLAN_TO_WATCH' } }), (e) => e.code === 'P2002');
  await prisma.viewing.create({ data: { dramaId: id, seasonNumber: 1, status: 'DROPPED' } });
});

// ─── Rule 4 ─────────────────────────────────────────────────────────────────

test('rule 4: lastWatched is the latest completion, recalculated on every write', async () => {
  const { id, run, viewings, show } = await setup({ tmdbSeasons: seasonsJson([1, 2]) });
  await run(progress.completeSeason, id, 1);
  const [first] = await viewings();
  await run(progress.completeViewing, (await run(progress.startViewing, id, 1)).seasons[1].viewingId, day('2030-05-01'));
  assert.equal((await show()).lastWatched.toISOString(), '2030-05-01T00:00:00.000Z');
  await run(progress.editViewing, first.id, { finishedAt: day('2031-01-02') });
  assert.equal((await show()).lastWatched.toISOString(), '2031-01-02T00:00:00.000Z');
  await run(progress.deleteViewing, first.id);
  assert.equal((await show()).lastWatched.toISOString(), '2030-05-01T00:00:00.000Z');
});

// ─── Rules 5 and 6: episodes ────────────────────────────────────────────────

test('rule 5: marking the last episode completes the viewing; undo reopens it', async () => {
  const { id, run, viewings, show } = await setup({ tmdbSeasons: seasonsJson([1, 3]) });
  let result = await run(progress.markEpisode, id, 1, 1);
  assert.equal(result.viewing.status, 'WATCHING');
  assert.equal(result.viewing.nextEpisode, 2);
  assert.equal(result.viewing.episodeCount, 3);
  assert.equal(result.show.status, 'WATCHING');
  await run(progress.markEpisode, id, 1, 2);
  result = await run(progress.markEpisode, id, 1, 3);
  assert.equal(result.viewing.status, 'COMPLETED');
  assert.equal(result.show.status, 'COMPLETED');
  const [viewing] = await viewings();
  assert.equal(viewing.finishedAt.toISOString().slice(11), '00:00:00.000Z', 'finish dates are date-only');
  assert.ok((await show()).lastWatched);

  result = await run(progress.unmarkLatestEpisode, viewing.id);
  assert.equal(result.viewing.status, 'WATCHING');
  assert.equal(result.viewing.nextEpisode, 3);
  assert.equal((await viewings())[0].finishedAt, null);
  assert.equal((await show()).status, 'WATCHING');
  assert.equal((await show()).lastWatched, null);
  await run(progress.unmarkLatestEpisode, viewing.id);
  await run(progress.unmarkLatestEpisode, viewing.id);
  await assert.rejects(run(progress.unmarkLatestEpisode, viewing.id), /no episode to undo/);
});

test('rule 5: an unknown episode count never completes', async () => {
  const { id, run } = await setup();
  for (let n = 1; n <= 30; n++) await run(progress.markEpisode, id, 1, n);
  const result = await run(progress.markEpisode, id, 1, 31);
  assert.equal(result.viewing.status, 'WATCHING');
  assert.equal(result.viewing.lastEpisode, 31);
});

test('rule 6: two quick taps on the same episode insert it once', async () => {
  const { prisma, id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  const first = await run(progress.markEpisode, id, 1, 1);
  const second = await run(progress.markEpisode, id, 1, 1);
  assert.deepEqual(second, first);
  const [a, b] = await Promise.all([run(progress.markEpisode, id, 1, 2), run(progress.markEpisode, id, 1, 2)]);
  assert.deepEqual(a.viewing, b.viewing);
  assert.deepEqual((await viewings())[0].episodes.map((e) => e.episodeNumber), [1, 2]);
  assert.equal(await prisma.episodeWatch.count(), 2);
  await assert.rejects(run(progress.markEpisode, id, 1, 5), /Episode 3 is next/);
});

test('rule 6: a repeated tap on the last episode does not start a rewatch', async () => {
  const { id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 1]) });
  const first = await run(progress.markEpisode, id, 1, 1);
  assert.equal(first.viewing.status, 'COMPLETED');
  const again = await run(progress.markEpisode, id, 1, 1);
  assert.deepEqual(again.viewing, first.viewing);
  assert.equal((await viewings()).length, 1);
  // Long after, the same tap is a rewatch.
  const later = await run(progress.markEpisode, id, 1, 1, new Date(Date.now() + 60 * 60 * 1000));
  assert.equal(later.viewing.isRewatch, true);
  assert.equal((await viewings()).length, 2);
});

test('two concurrent markEpisode calls for consecutive episodes both land', async () => {
  const { id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  await run(progress.markEpisode, id, 1, 1);
  await run(progress.markEpisode, id, 1, 2);
  const results = await Promise.allSettled([run(progress.markEpisode, id, 1, 3), run(progress.markEpisode, id, 1, 4)]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  assert.deepEqual((await viewings())[0].episodes.map((e) => e.episodeNumber), [1, 2, 3, 4]);
  // Out of order: the later episode is refused, and nothing is half-written.
  const swapped = await Promise.allSettled([run(progress.markEpisode, id, 1, 6), run(progress.markEpisode, id, 1, 5)]);
  assert.equal(swapped[0].status, 'rejected');
  assert.equal(swapped[1].status, 'fulfilled');
  assert.deepEqual((await viewings())[0].episodes.map((e) => e.episodeNumber), [1, 2, 3, 4, 5]);
});

test('undo is refused when a newer viewing of the season is open', async () => {
  const { id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 1]) });
  await run(progress.markEpisode, id, 1, 1);
  await run(progress.startViewing, id, 1);
  const [first] = await viewings();
  await assert.rejects(run(progress.unmarkLatestEpisode, first.id), /newer viewing/);
  assert.equal((await viewings())[0].episodes.length, 1);
});

test('setEpisodeProgress fills in missing episodes without dates', async () => {
  const { id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  const { seasons } = await run(progress.planSeason, id, 1);
  await run(progress.markEpisode, id, 1, 1);
  const result = await run(progress.setEpisodeProgress, seasons[1].viewingId, 9);
  assert.equal(result.viewing.nextEpisode, 9);
  assert.equal(result.viewing.status, 'WATCHING');
  const episodes = (await viewings())[0].episodes;
  assert.deepEqual(episodes.map((e) => e.episodeNumber), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(episodes[0].watchedAt, 'the tapped episode keeps its time');
  assert.ok(episodes.slice(1).every((e) => e.watchedAt === null));
  await assert.rejects(run(progress.setEpisodeProgress, seasons[1].viewingId, 17), /has 16 episodes/);
});

// ─── Rule 7: rewatches ──────────────────────────────────────────────────────

test('rule 7: a rewatch is a second viewing and the first stays unchanged', async () => {
  const { id, run, viewings, show } = await setup({ tmdbSeasons: seasonsJson([1, 2]) });
  await run(progress.markEpisode, id, 1, 1);
  await run(progress.markEpisode, id, 1, 2);
  const [before] = await viewings();
  await run(progress.startViewing, id, 1);
  const [after, rewatch] = await viewings();
  assert.deepEqual(after, before);
  assert.equal(rewatch.isRewatch, true);
  assert.equal(rewatch.status, 'WATCHING');
  assert.equal((await show()).status, 'WATCHING');
  assert.equal((await show()).lastWatched.getTime(), before.finishedAt.getTime(), 'the first completion still counts');
});

// ─── setShowStatus: every row of the plan's table ──────────────────────────

test('setShowStatus Watching: starts the current season, or a rewatch of season 1', async () => {
  let s = await setup({ tmdbSeasons: seasonsJson([1], [2], [3]) });
  await s.run(progress.completeSeason, s.id, 1);
  await s.run(progress.setShowStatus, s.id, 'WATCHING');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED', 'S2 WATCHING']);

  s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.completeSeason, s.id, 1);
  await s.run(progress.completeSeason, s.id, 2);
  await s.run(progress.setShowStatus, s.id, 'WATCHING');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED', 'S2 COMPLETED', 'S1 WATCHING rewatch']);

  s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.planSeason, s.id, 2);
  await s.run(progress.setShowStatus, s.id, 'WATCHING');
  assert.deepEqual(brief(await s.viewings()), ['S2 WATCHING'], 'a planned season is started');
});

test('setShowStatus Completed: completes the open viewing, or every aired season', async () => {
  let s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.markEpisode, s.id, 1, 1);
  await s.run(progress.setShowStatus, s.id, 'COMPLETED');
  let list = await s.viewings();
  assert.deepEqual(brief(list), ['S1 COMPLETED']);
  assert.equal(list[0].episodes.length, 1, 'missing episodes are not created');

  s = await setup({ tmdbSeasons: seasonsJson([1, 16, '2020-01-01'], [2, 16, '2021-01-01'], [3, null, null], [4, 16, '2999-01-01']) });
  await s.run(progress.setShowStatus, s.id, 'COMPLETED');
  list = await s.viewings();
  assert.deepEqual(brief(list), ['S1 COMPLETED', 'S2 COMPLETED'], 'unaired seasons are left alone');
  assert.ok(list.every((v) => v.datesApproximate && v.finishedAt));
  assert.equal((await s.show()).status, 'COMPLETED');

  s = await setup();
  await s.run(progress.setShowStatus, s.id, 'COMPLETED');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED'], 'no TMDB seasons: season 1');

  s = await setup();
  await s.run(progress.completeSeason, s.id, 1);
  await s.run(progress.dropSeason, s.id, 2);
  await s.run(progress.setShowStatus, s.id, 'COMPLETED');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED', 'S2 DROPPED', 'S2 COMPLETED'], 'the dropped season on top is the one completed');
});

test('setShowStatus Dropped: drops the open viewing, or records the current season', async () => {
  let s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.startViewing, s.id, 1);
  await s.run(progress.setShowStatus, s.id, 'DROPPED');
  assert.deepEqual(brief(await s.viewings()), ['S1 DROPPED']);
  assert.ok((await s.viewings())[0].finishedAt);

  s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.completeSeason, s.id, 1);
  await s.run(progress.setShowStatus, s.id, 'DROPPED');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED', 'S2 DROPPED']);
  assert.equal((await s.show()).status, 'DROPPED', 'the card agrees with the badges');
});

test('setShowStatus Plan to Watch: plans the current season and keeps history', async () => {
  let s = await setup({ tmdbSeasons: seasonsJson([1], [2]) });
  await s.run(progress.completeSeason, s.id, 1);
  const [completed] = await s.viewings();
  await s.run(progress.setShowStatus, s.id, 'PLAN_TO_WATCH');
  assert.deepEqual(brief(await s.viewings()), ['S1 COMPLETED', 'S2 PLAN_TO_WATCH']);
  assert.deepEqual((await s.viewings())[0], completed);

  s = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  await s.run(progress.markEpisode, s.id, 1, 1);
  await s.run(progress.setShowStatus, s.id, 'PLAN_TO_WATCH');
  const list = await s.viewings();
  assert.deepEqual(brief(list), ['S1 PLAN_TO_WATCH'], 'a season in progress goes back to planned');
  assert.equal(list[0].episodes.length, 1, 'its episodes are kept');
});

test('setShowStatus always leaves the chosen status, from any history (randomised)', async () => {
  const { prisma } = await createTestDatabase();
  const statuses = ['PLAN_TO_WATCH', 'WATCHING', 'COMPLETED', 'DROPPED'];
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  for (let round = 0; round < 120; round++) {
    const seasonCount = random(4);
    const drama = await addDrama(prisma, { title: `Random ${round}`, tmdbSeasons: seasonCount ? seasonsJson(...Array.from({ length: seasonCount }, (_, i) => [i + 1, 8])) : null });
    const steps = random(5);
    for (let i = 0; i < steps; i++) {
      const season = random(4) + 1;
      const op = [progress.planSeason, progress.startViewing, progress.completeSeason, progress.dropSeason][random(4)];
      await prisma.$transaction((tx) => op(tx, drama.id, season)).catch(() => {});
    }
    for (const target of [statuses[random(4)], statuses[random(4)]]) {
      const state = await prisma.$transaction((tx) => progress.setShowStatus(tx, drama.id, target));
      assert.equal(state.status, target, `round ${round} → ${target}`);
      const open = await prisma.viewing.groupBy({ by: ['seasonNumber'], where: { dramaId: drama.id, status: { in: ['PLAN_TO_WATCH', 'WATCHING'] } }, _count: true });
      assert.ok(open.every((g) => g._count === 1), 'rule 1 holds');
    }
  }
});

// ─── Season operations ──────────────────────────────────────────────────────

test('season operations and their refusals', async () => {
  const { id, run, viewings } = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  await assert.rejects(run(progress.unplanSeason, id, 1), /isn’t planned/);
  await run(progress.planSeason, id, 1);
  await run(progress.unplanSeason, id, 1);
  assert.equal((await viewings()).length, 0);
  await run(progress.markEpisode, id, 1, 1);
  await assert.rejects(run(progress.unplanSeason, id, 1), /watched episodes/);
  const [viewing] = await viewings();
  await run(progress.dropViewing, viewing.id);
  await assert.rejects(run(progress.dropViewing, viewing.id), /already dropped/);
  await assert.rejects(run(progress.completeViewing, viewing.id), /already dropped/);
  await assert.rejects(run(progress.editViewing, viewing.id, { startedAt: day('2030-01-02'), finishedAt: day('2030-01-01') }), /before the start/);
  await run(progress.editViewing, viewing.id, { startedAt: day('2030-01-01'), finishedAt: day('2030-01-02') });
  assert.equal((await viewings())[0].datesApproximate, false);
  await assert.rejects(run(progress.startViewing, id, 0), /Invalid season/);
  await assert.rejects(run(progress.markEpisode, id, 1, -1), /Invalid episode/);
});

test('a removed title cannot be changed', async () => {
  const { id, run } = await setup({ removedAt: new Date() });
  await assert.rejects(run(progress.startViewing, id, 1), /removed/);
});

test('setCompletionDate edits the latest Completed viewing', async () => {
  const { id, run, viewings, show } = await setup();
  await assert.rejects(run(progress.setCompletionDate, id, day('2030-01-01')), /Only a completed show/);
  await run(progress.setShowStatus, id, 'COMPLETED', { finishedAt: day('2029-01-01'), approximate: true });
  await run(progress.setCompletionDate, id, day('2030-01-01'));
  assert.equal((await show()).lastWatched.toISOString(), '2030-01-01T00:00:00.000Z');
  assert.equal((await viewings())[0].datesApproximate, false);
  await run(progress.setCompletionDate, id, null);
  assert.equal((await show()).lastWatched, null);
});

// ─── Converting the old season columns ──────────────────────────────────────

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
    const drama = await addDrama(prisma, { title: `Case ${index}`, status, lastWatched: lastWatched && day(lastWatched), watchedSeasons, seasonStatuses });
    const state = await prisma.$transaction((tx) => progress.convertLegacyProgress(tx, drama));
    const list = await prisma.viewing.findMany({ where: { dramaId: drama.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(brief(list), expected, `case ${index}`);
    assert.equal(state.status, status, `case ${index} status`);
    assert.equal(state.lastWatched?.toISOString().slice(0, 10) ?? null, expectedDate, `case ${index} date`);
    assert.ok(list.every((v) => v.datesApproximate), `case ${index} approximate`);
    if (expected.length) await assert.rejects(prisma.$transaction((tx) => progress.convertLegacyProgress(tx, drama)), /already has viewings/);
  }
});

test('convertLegacyProgress: a dropped show keeps its date on the Dropped viewing', async () => {
  const { prisma } = await createTestDatabase();
  const drama = await addDrama(prisma, { status: 'DROPPED', lastWatched: day('2024-12-01') });
  const state = await prisma.$transaction((tx) => progress.convertLegacyProgress(tx, drama));
  assert.equal(state.status, 'DROPPED');
  assert.equal(state.lastWatched, null, 'owner’s decision: only Completed viewings set lastWatched');
  const [viewing] = await prisma.viewing.findMany();
  assert.equal(viewing.finishedAt.toISOString(), '2024-12-01T00:00:00.000Z');
});
