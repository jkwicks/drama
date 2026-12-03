// Phase 5.7: the Activity page's grouping and streak.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importSource } from './support/real-db.mjs';

const activity = await importSource('src/lib/activity.ts');
const dayOf = (date) => date.toISOString().slice(0, 10);
const ep = (iso, dramaId, seasonNumber, episodeNumber) => ({ watchedAt: new Date(iso), dramaId, seasonNumber, episodeNumber, title: `Title ${dramaId}`, tmdbId: 1, posterPath: null, country: 'KR' });

test('activityDays groups by day, newest first, then by title and season', () => {
  const days = activity.activityDays([
    ep('2026-12-01T10:00:00Z', 'a', 1, 1),
    ep('2026-12-03T10:00:00Z', 'a', 1, 3),
    ep('2026-12-03T09:00:00Z', 'a', 1, 2),
    ep('2026-12-03T12:00:00Z', 'b', 2, 7),
  ], dayOf);
  assert.deepEqual(days.map((d) => [d.day, d.total]), [['2026-12-03', 3], ['2026-12-01', 1]]);
  assert.deepEqual(days[0].groups.map((g) => [g.dramaId, g.seasonNumber, g.episodes]), [['b', 2, [7]], ['a', 1, [2, 3]]], 'most recently watched first; episodes in order');
  assert.deepEqual(activity.activityDays([], dayOf), []);
});

test('episodeRanges collapses runs', () => {
  assert.equal(activity.episodeRanges([3, 1, 2, 5, 7, 8]), 'E1–3, E5, E7–8');
  assert.equal(activity.episodeRanges([4]), 'E4');
  assert.equal(activity.episodeRanges([2, 2]), 'E2');
});

test('streakDays counts back from today, or from yesterday when today is empty', () => {
  const days = new Set(['2026-12-03', '2026-12-02', '2026-11-30']);
  assert.equal(activity.streakDays(days, '2026-12-03'), 2);
  assert.equal(activity.streakDays(days, '2026-12-04'), 2, 'not broken until the day is over');
  assert.equal(activity.streakDays(days, '2026-12-05'), 0);
  assert.equal(activity.streakDays(new Set(['2026-02-28', '2026-03-01']), '2026-03-01'), 2, 'across a month end');
});
