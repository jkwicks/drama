// Phase 5 tracking: "+1 Ep" trackers, Undo, set progress, history, adding with a status.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDrama, createTestDatabase, importSource, seasonsJson } from './support/real-db.mjs';

const progress = await importSource('src/lib/progress.ts');
const rules = await importSource('src/lib/progress-rules.ts');

async function setup(dramaData = {}) {
  const { prisma } = await createTestDatabase();
  const drama = await addDrama(prisma, dramaData);
  const run = (fn, ...args) => prisma.$transaction((tx) => fn(tx, ...args));
  const episodes = async () => (await prisma.episodeWatch.findMany({ orderBy: { episodeNumber: 'asc' } })).map((e) => e.episodeNumber);
  return { prisma, id: drama.id, run, episodes };
}
const at = (ms) => new Date(1_700_000_000_000 + ms);
const viewing = (id, seasonNumber, status, { episodes = [], episodeCount = 16, created = 0 } = {}) => ({
  id, seasonNumber, status, createdAt: at(created), episodeCount,
  episodes: episodes.map((n) => ({ episodeNumber: n, watchedAt: n ? at(1000 * n) : null })),
});
const SEASONS = [{ n: 1, episodes: 16, airDate: '2024-01-01' }, { n: 2, episodes: 12, airDate: '2026-01-01' }, { n: 3, episodes: null, airDate: '2027-06-01' }];
const TODAY = '2026-12-03';

// ─── Pure rules ─────────────────────────────────────────────────────────────

test('trackerFor: the lowest Watching season, with its progress and the next aired season', () => {
  const t = rules.trackerFor('d', [viewing('a', 1, 'COMPLETED'), viewing('b', 2, 'WATCHING', { episodes: [1, 2, 3], episodeCount: 12 })], SEASONS, TODAY);
  assert.deepEqual(t, { dramaId: 'd', viewingId: 'b', seasonNumber: 2, lastEpisode: 3, episodeCount: 12, nextAiredSeason: null, lastWatchedAt: at(3000).getTime() });
  const s1 = rules.trackerFor('d', [viewing('a', 1, 'WATCHING', { episodes: [1] })], SEASONS, TODAY);
  assert.equal(s1.nextAiredSeason, 2, 'season 2 has aired; season 3 has not');
  assert.equal(rules.trackerFor('d', [viewing('a', 1, 'PLAN_TO_WATCH')], SEASONS, TODAY), null, 'cards track Watching seasons only');
});

test('trackerFor: catch-up episodes count, but only dated ones order Continue watching', () => {
  const t = rules.trackerFor('d', [viewing('a', 1, 'WATCHING', { episodes: [0, 0] })].map((v) => ({ ...v, episodes: [{ episodeNumber: 1, watchedAt: null }, { episodeNumber: 2, watchedAt: null }] })), SEASONS, TODAY);
  assert.equal(t.lastEpisode, 2);
  assert.equal(t.lastWatchedAt, null);
});

test('trackerFor with includeNext (title page): planned season, else the next aired season to watch', () => {
  const next = (viewings) => rules.trackerFor('d', viewings, SEASONS, TODAY, true);
  assert.equal(next([]).seasonNumber, 1, 'not started: season 1');
  assert.equal(next([]).viewingId, null);
  assert.equal(next([]).episodeCount, 16, 'episode count from TMDB');
  assert.equal(next([viewing('a', 1, 'COMPLETED')]).seasonNumber, 2, 'season 2 has aired since');
  assert.equal(next([viewing('a', 1, 'COMPLETED'), viewing('b', 2, 'PLAN_TO_WATCH', { episodes: [1, 2] })]).lastEpisode, 2, 'a paused season keeps its episodes');
  assert.equal(next([viewing('a', 1, 'COMPLETED'), viewing('b', 2, 'COMPLETED')]), null, 'season 3 has not aired');
  assert.equal(next([viewing('a', 1, 'COMPLETED'), viewing('b', 2, 'DROPPED')]), null, 'a dropped season is not suggested');
  assert.equal(next([viewing('a', 1, 'WATCHING', { episodes: [1] }), viewing('b', 2, 'PLAN_TO_WATCH')]).seasonNumber, 1, 'Watching wins');
});

test('trackerLabel and nextAiredSeason', () => {
  assert.equal(rules.trackerLabel({ seasonNumber: 2, lastEpisode: 7, episodeCount: 16 }), 'S2 · E7 / 16');
  assert.equal(rules.trackerLabel({ seasonNumber: 2, lastEpisode: 7, episodeCount: null }), 'S2 · E7');
  assert.equal(rules.trackerLabel({ seasonNumber: 1, lastEpisode: 0, episodeCount: 16 }), 'S1 · not started · 16 eps');
  assert.equal(rules.nextAiredSeason(SEASONS, 1, TODAY), 2);
  assert.equal(rules.nextAiredSeason(SEASONS, 2, TODAY), null);
  assert.equal(rules.nextAiredSeason(SEASONS, 2, '2027-06-01'), 3, 'aired on the day');
});

// ─── Database ───────────────────────────────────────────────────────────────

test('five quick +1 taps record exactly five episodes; Undo removes only the last', async () => {
  const { id, run, episodes } = await setup({ tmdbSeasons: seasonsJson([1, 16]) });
  // The card sends one mark at a time, each naming the episode it expects.
  let result;
  for (let n = 1; n <= 5; n++) result = await run(progress.markEpisode, id, 1, n);
  assert.deepEqual(await episodes(), [1, 2, 3, 4, 5]);
  await run(progress.unmarkLatestEpisode, result.viewing.viewingId, 5);
  assert.deepEqual(await episodes(), [1, 2, 3, 4]);
  await assert.rejects(run(progress.unmarkLatestEpisode, result.viewing.viewingId, 5), /Episode 5 was already undone/, 'a repeated Undo does nothing');
  await run(progress.markEpisode, id, 1, 5);
  await run(progress.markEpisode, id, 1, 6);
  await assert.rejects(run(progress.unmarkLatestEpisode, result.viewing.viewingId, 5), /Episode 6 is now the latest/, 'a late Undo never removes a newer episode');
  assert.deepEqual(await episodes(), [1, 2, 3, 4, 5, 6]);
});

test('episodeTrackers: Watching titles only, from the database', async () => {
  const { prisma, id, run } = await setup({ tmdbSeasons: seasonsJson([1, 3], [2, 4]) });
  const other = await addDrama(prisma, { title: 'Planned', tmdbSeasons: seasonsJson([1, 8]) });
  await run(progress.planSeason, other.id, 1);
  await run(progress.markEpisode, id, 1, 1);
  await run(progress.markEpisode, id, 1, 2);
  let trackers = await progress.episodeTrackers(prisma, [id, other.id], TODAY);
  assert.deepEqual([...trackers.keys()], [id]);
  assert.equal(trackers.get(id).lastEpisode, 2);
  assert.equal(trackers.get(id).episodeCount, 3);
  assert.equal(trackers.get(id).nextAiredSeason, 2);
  assert.ok(trackers.get(id).lastWatchedAt);
  await run(progress.markEpisode, id, 1, 3);
  trackers = await progress.episodeTrackers(prisma, [id], TODAY);
  assert.equal(trackers.size, 0, 'finishing the season leaves Continue watching');
  assert.equal((await progress.episodeTrackers(prisma, [], TODAY)).size, 0);
});

test('setWatchedThrough (Set episode…): fills in undated episodes, completes on the last, never lowers', async () => {
  const { prisma, id, run, episodes } = await setup({ tmdbSeasons: seasonsJson([1, 6]) });
  await run(progress.planSeason, id, 1);
  const planned = await prisma.viewing.findFirstOrThrow();
  let result = await run(progress.setWatchedThrough, planned.id, 3);
  assert.equal(result.viewing.status, 'WATCHING', 'a planned season starts');
  assert.equal(result.viewing.lastEpisode, 3);
  assert.deepEqual(await episodes(), [1, 2, 3]);
  assert.equal(await prisma.episodeWatch.count({ where: { watchedAt: { not: null } } }), 0, 'no invented dates');
  assert.ok((await prisma.viewing.findFirstOrThrow()).startedAt);
  await run(progress.markEpisode, id, 1, 4);
  await assert.rejects(run(progress.setWatchedThrough, planned.id, 2), /already watched episode 4/);
  await assert.rejects(run(progress.setWatchedThrough, planned.id, 7), /has 6 episodes/);
  result = await run(progress.setWatchedThrough, planned.id, 4);
  assert.equal(result.viewing.lastEpisode, 4, 'the same number changes nothing');
  result = await run(progress.setWatchedThrough, planned.id, 6);
  assert.equal(result.viewing.status, 'COMPLETED');
  assert.equal(result.show.status, 'COMPLETED');
  assert.ok(result.show.lastWatched);
  assert.equal((await prisma.episodeWatch.findFirstOrThrow({ where: { episodeNumber: 4 } })).watchedAt !== null, true, 'the dated episode keeps its date');
  await assert.rejects(run(progress.setWatchedThrough, planned.id, 6), /already completed/);
});

test('watchingSeasonChoice: aired seasons, defaulting to the season you would resume', () => {
  const v = (id, seasonNumber, status) => ({ id, seasonNumber, status, createdAt: at(id.charCodeAt(0)) });
  const choose = (viewings) => rules.watchingSeasonChoice(viewings, SEASONS, TODAY);
  assert.deepEqual(choose([]), { seasons: [1, 2], defaultSeason: 1 }, 'a new show starts at season 1; season 3 has not aired');
  assert.deepEqual(choose([v('a', 1, 'COMPLETED')]).defaultSeason, 2);
  assert.deepEqual(choose([v('a', 1, 'COMPLETED'), v('b', 2, 'COMPLETED')]).defaultSeason, 1, 'all aired seasons done: a rewatch of season 1');
  assert.deepEqual(choose([v('a', 2, 'PLAN_TO_WATCH')]).defaultSeason, 2, 'a planned season first');
  assert.deepEqual(rules.watchingSeasonChoice([], [{ n: 1, episodes: 8, airDate: '2030-01-01' }], TODAY), { seasons: [], defaultSeason: 1 });
});

test('finishChoiceOptions: today is exact, a month is approximate, unknown has no date', () => {
  const now = new Date(2026, 11, 3, 21, 0);
  assert.deepEqual(progress.finishChoiceOptions({ kind: 'today' }, now), { finishedAt: new Date('2026-12-03T00:00:00.000Z'), approximate: false });
  assert.deepEqual(progress.finishChoiceOptions({ kind: 'month', month: 12, year: 2026 }, now), { finishedAt: new Date('2026-12-01T00:00:00.000Z'), approximate: true });
  assert.deepEqual(progress.finishChoiceOptions({ kind: 'unknown' }, now), { finishedAt: null, approximate: true });
  assert.throws(() => progress.finishChoiceOptions({ kind: 'month', month: 1, year: 2027 }, now), /in the future/);
  assert.throws(() => progress.finishChoiceOptions({ kind: 'month', month: 0, year: 2020 }, now), /Invalid finish month/);
  assert.throws(() => progress.finishChoiceOptions(null, now), /Invalid finish date/);
});

test('setShowStatus Watched with Just finished: the open viewing closes today, exactly', async () => {
  const { prisma, id, run } = await setup({ tmdbSeasons: seasonsJson([1, 8]) });
  await run(progress.startViewing, id, 1);
  await run(progress.setShowStatus, id, 'COMPLETED', progress.finishChoiceOptions({ kind: 'today' }));
  const viewing = await prisma.viewing.findFirstOrThrow();
  assert.equal(viewing.status, 'COMPLETED');
  assert.equal(viewing.datesApproximate, false);
  assert.ok(viewing.finishedAt);
});
