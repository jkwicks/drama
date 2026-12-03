// Phase 6.8: `npm run data:review` (scripts/data-review.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestDatabase } from './support/real-db.mjs';
import { dataReview, databaseFile, formatReport } from './data-review.mjs';

const NOW = Date.parse('2026-12-03T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW - days * DAY);

async function fixture() {
  const { prisma, file } = await createTestDatabase();
  await prisma.drama.createMany({ data: [
    { id: 'fresh', tmdbId: 1, title: 'Fresh', country: 'KR', watchProvidersSyncedAt: ago(10) },
    { id: 'stale', tmdbId: 2, title: 'Stale', country: 'KR', watchProvidersSyncedAt: ago(160) },
    { id: 'never', tmdbId: 3, title: 'Never', country: 'KR' },
    { id: 'gone', tmdbId: 4, title: 'Removed', country: 'KR', removedAt: ago(5), watchProvidersSyncedAt: ago(200) },
    { id: 'own', title: 'No TMDB match', country: 'KR' },
  ] });
  await prisma.person.createMany({ data: [{ id: 1, name: 'A', fetchedAt: ago(1) }, { id: 2, name: 'B', fetchedAt: ago(1) }] });
  await prisma.dramaCredit.create({ data: { dramaId: 'fresh', personId: 1, order: 0 } });
  await prisma.$disconnect();
  const dir = mkdtempSync(path.join(tmpdir(), 'drama-review-'));
  const backupDir = path.join(dir, 'backups');
  mkdirSync(backupDir);
  for (const [name, days] of [['drama-2026-11-30_033000-daily.db', 3], ['drama-2026-12-02_033000-daily.db', 1]]) {
    const backup = path.join(backupDir, name);
    writeFileSync(backup, 'x');
    utimesSync(backup, ago(days), ago(days));
  }
  const nextDir = path.join(dir, 'next');
  mkdirSync(path.join(nextDir, 'images', 'abc'), { recursive: true });
  const image = path.join(nextDir, 'images', 'abc', 'poster.webp');
  writeFileSync(image, 'x'.repeat(2000));
  utimesSync(image, ago(170), ago(170));
  return { file, backupDir, nextDir, runDir: path.join(dir, 'run') };
}

test('reports data age per kind, counting never-synced rows, and what needs action', async () => {
  const paths = await fixture();
  const report = dataReview({ ...paths, now: NOW });
  const active = report.data.find(d => d.label.startsWith('Active titles'));
  assert.equal(active.rows, 3, 'titles without a TMDB match are not counted');
  assert.equal(active.oldest.toISOString(), ago(160).toISOString());
  assert.equal(active.missing, 1);
  assert.equal(active.overRefresh, 2, 'over 5 months, or never synced');
  assert.equal(active.overLimit, 1);
  const removed = report.data.find(d => d.label.startsWith('Removed titles'));
  assert.equal(removed.overLimit, 1);
  assert.equal(report.unusedPeople, 1);
  assert.equal(report.backup.name, 'drama-2026-12-02_033000-daily.db');
  assert.equal(report.backup.count, 2);
  assert.equal(report.caches[1].files, 1);

  const { text, needsAction } = formatReport(report);
  assert.equal(needsAction, true);
  assert.match(text, /2 row\(s\) of "Active titles.*" are over 5 months old or never synced/);
  assert.match(text, /image cache .* has files over 5 months old/);
  assert.match(text, /Newest of 2: drama-2026-12-02_033000-daily\.db/);
  assert.doesNotMatch(text, /newest backup is/);
});

test('says nothing needs action when everything is recent', async () => {
  const { prisma, file } = await createTestDatabase();
  await prisma.drama.create({ data: { id: 'a', tmdbId: 1, title: 'A', country: 'KR', watchProvidersSyncedAt: ago(1) } });
  await prisma.$disconnect();
  const dir = mkdtempSync(path.join(tmpdir(), 'drama-review-'));
  writeFileSync(path.join(dir, 'drama-2026-12-02_033000-daily.db'), 'x');
  utimesSync(path.join(dir, 'drama-2026-12-02_033000-daily.db'), ago(0.5), ago(0.5));
  const { text, needsAction } = formatReport(dataReview({ file, now: NOW, backupDir: dir, nextDir: path.join(dir, 'none'), runDir: dir }));
  assert.equal(needsAction, false, text);
  assert.match(text, /Nothing needs action: no TMDB-derived data is over 5 months old/);
});

test('an old backup or a missing folder needs action; the database is only read', async () => {
  const paths = await fixture();
  const late = formatReport(dataReview({ ...paths, now: NOW + 5 * DAY }));
  assert.match(late.text, /The newest backup is 6 days old/);
  const missing = formatReport(dataReview({ ...paths, backupDir: path.join(paths.backupDir, 'nope'), now: NOW }));
  assert.match(missing.text, /folder not found/);
  assert.throws(() => dataReview({ ...paths, file: path.join(paths.runDir, 'missing.db') }), /No database/);
});

test('picks the database from --db or DATABASE_URL', () => {
  assert.equal(databaseFile(['--db', '/tmp/x.db'], {}), '/tmp/x.db');
  assert.equal(databaseFile([], { DATABASE_URL: 'file:/abs/dev.db' }), '/abs/dev.db');
  assert.throws(() => databaseFile([], {}), /DATABASE_URL/);
  assert.throws(() => databaseFile(['--db'], {}), /needs a file/);
});
