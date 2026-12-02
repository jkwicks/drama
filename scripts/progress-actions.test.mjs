// Phase 3 server actions (src/app/actions/progress.ts), against real databases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDrama, createTestDatabase, importSource, loadWithDependencies, seasonsJson } from './support/real-db.mjs';

const actionResult = await importSource('src/lib/action-result.ts');
// Several tests fail on purpose; runAction logs those failures with console.error.
console.error = () => {};
const progress = await importSource('src/lib/progress.ts');
const rules = await importSource('src/lib/progress-rules.ts');

async function setup(dramaData = {}) {
  const { prisma } = await createTestDatabase();
  const drama = await addDrama(prisma, dramaData);
  const revalidated = [];
  const actions = loadWithDependencies('src/app/actions/progress.ts', {
    'next/cache': { revalidatePath: (...args) => revalidated.push(args) },
    '@/lib/prisma': { prisma },
    '@/lib/action-result': { ...actionResult, runAction: (name, body) => actionResult.runAction(name, body) },
    '@/lib/progress': progress,
    '@/lib/progress-rules': rules,
  }, { console: { ...console, error() {} } });
  return { prisma, id: drama.id, actions, revalidated };
}
const ok = (result) => { assert.equal(result.ok, true, result.error); return result.data; };

test('markEpisode, Undo and completion through the actions', async () => {
  const { id, actions, revalidated, prisma } = await setup({ tmdbSeasons: seasonsJson([1, 2]) });
  ok(await actions.markEpisode(id, 1, 1));
  const twice = await Promise.all([actions.markEpisode(id, 1, 2), actions.markEpisode(id, 1, 2)]);
  assert.deepEqual(ok(twice[0]), ok(twice[1]));
  const done = ok(twice[0]);
  assert.equal(done.viewing.status, 'COMPLETED');
  assert.equal(done.show.status, 'COMPLETED');
  assert.equal(await prisma.episodeWatch.count(), 2);
  const undone = ok(await actions.unmarkLatestEpisode(done.viewing.viewingId));
  assert.equal(undone.viewing.status, 'WATCHING');
  assert.deepEqual(revalidated.at(-1), ['/', 'layout']);
});

test('every action returns readable errors instead of throwing', async () => {
  const { id, actions } = await setup();
  const failures = [
    [actions.markEpisode('', 1, 1), 'Invalid drama ID'],
    [actions.markEpisode(id, 0, 1), 'Invalid season number'],
    [actions.markEpisode(id, 1, 1.5), 'Invalid episode number'],
    [actions.markEpisode('missing', 1, 1), 'This title is no longer in your library. Refresh the page.'],
    [actions.unmarkLatestEpisode('missing'), 'That viewing no longer exists. Refresh the page.'],
    [actions.setEpisodeProgress('x'.repeat(201), 3), 'Invalid viewing ID'],
    [actions.setShowStatus(id, 'ON_HOLD'), 'Invalid status'],
    [actions.unplanSeason(id, 1), 'Season 1 isn’t planned.'],
    [actions.editViewing('missing', { startedAt: '2026-02-30' }), 'Invalid start date'],
    [actions.completeViewing('missing', 'yesterday'), 'Invalid finish date'],
  ];
  for (const [promise, error] of failures) assert.deepEqual(await promise, { ok: false, error });
});

test('season dropdown actions and setShowStatus keep the card and badges in agreement', async () => {
  const { id, actions, prisma } = await setup({ tmdbSeasons: seasonsJson([1, 8], [2, 8]) });
  const check = async (state, status) => {
    assert.equal(state.status, status);
    const drama = await prisma.drama.findUniqueOrThrow({ where: { id }, include: { viewings: true } });
    assert.equal(drama.status, status);
    assert.equal(rules.deriveShowStatus(rules.seasonStatusesFromViewings(drama.viewings)), status);
  };
  await check(ok(await actions.planSeason(id, 1)), 'PLAN_TO_WATCH');
  await check(ok(await actions.startViewing(id, 1)), 'WATCHING');
  await check(ok(await actions.completeSeason(id, 1)), 'COMPLETED');
  await check(ok(await actions.dropSeason(id, 2)), 'DROPPED');
  await check(ok(await actions.setShowStatus(id, 'WATCHING')), 'WATCHING');
  const state = ok(await actions.setShowStatus(id, 'COMPLETED'));
  await check(state, 'COMPLETED');
  // Deleting season 2's completion leaves its earlier Dropped viewing on top.
  await check(ok(await actions.deleteViewing(state.seasons[2].viewingId)), 'DROPPED');
  const viewingId = ok(await actions.setShowStatus(id, 'DROPPED')).seasons[2].viewingId;
  await check(ok(await actions.editViewing(viewingId, { finishedAt: '2030-01-01' })), 'DROPPED');
  assert.equal((await prisma.viewing.findUniqueOrThrow({ where: { id: viewingId } })).finishedAt.toISOString(), '2030-01-01T00:00:00.000Z');
});
