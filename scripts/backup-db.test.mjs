import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs scripts/backup-db.sh against throwaway databases only; never the real library.
const script = new URL('./backup-db.sh', import.meta.url).pathname;

function sqlite(file, sql) {
  const result = spawnSync('sqlite3', [file, sql], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(rows = 2) {
  const dir = mkdtempSync(join(tmpdir(), 'drama backup '));
  const db = join(dir, 'library.db');
  const values = Array.from({ length: rows }, (_, i) => `('${i}')`).join(',');
  sqlite(db, `CREATE TABLE Drama (id TEXT); ${rows ? `INSERT INTO Drama VALUES ${values};` : ''}`);
  return { dir, db, out: join(dir, 'backups') };
}

function run(env, ...args) {
  return spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
}

const backups = out => (existsSync(out) ? readdirSync(out).filter(f => /^drama-.*\.db$/.test(f)).sort() : []);

test('backs up a database into a timestamped, verified file', () => {
  const { db, out } = fixture(3);
  const result = run({ DATABASE_URL: `file:${db}`, DRAMA_BACKUP_DIR: out }, 'predeploy');
  assert.equal(result.status, 0, result.stderr);
  const files = backups(out);
  assert.equal(files.length, 1);
  assert.match(files[0], /^drama-\d{4}-\d{2}-\d{2}_\d{6}-predeploy\.db$/);
  assert.equal(sqlite(join(out, files[0]), 'SELECT count(*) FROM Drama'), '3');
  assert.deepEqual(readdirSync(out).filter(f => f.endsWith('.partial')), []);
});

test('refuses a missing database and does not create it', () => {
  const { dir, out } = fixture();
  const missing = join(dir, 'missing.db');
  const result = run({ DATABASE_URL: `file:${missing}`, DRAMA_BACKUP_DIR: out });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not found/);
  assert.equal(existsSync(missing), false);
  assert.deepEqual(backups(out), []);
});

test('refuses a 0-byte database and a library with no titles', () => {
  const { dir, out } = fixture();
  const empty = join(dir, 'empty.db');
  writeFileSync(empty, '');
  let result = run({ DATABASE_URL: `file:${empty}`, DRAMA_BACKUP_DIR: out });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /empty/);

  const blank = fixture(0);
  result = run({ DATABASE_URL: `file:${blank.db}`, DRAMA_BACKUP_DIR: blank.out });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no Drama rows/);
  assert.deepEqual(backups(blank.out), []);
});

test('refuses a corrupt database', () => {
  const { dir, out } = fixture();
  const corrupt = join(dir, 'corrupt.db');
  writeFileSync(corrupt, 'not a sqlite database at all');
  const result = run({ DATABASE_URL: `file:${corrupt}`, DRAMA_BACKUP_DIR: out });
  assert.notEqual(result.status, 0);
  assert.deepEqual(backups(out), []);
});

test('keeps only the newest backups', () => {
  const { db, out } = fixture();
  run({ DATABASE_URL: `file:${db}`, DRAMA_BACKUP_DIR: out });
  for (let day = 1; day <= 5; day++) writeFileSync(join(out, `drama-2020-01-0${day}_000000.db`), 'old');
  writeFileSync(join(out, 'unrelated.txt'), 'keep me');
  const result = run({ DATABASE_URL: `file:${db}`, DRAMA_BACKUP_DIR: out, DRAMA_BACKUP_KEEP: '3' });
  assert.equal(result.status, 0, result.stderr);
  const files = backups(out);
  assert.equal(files.length, 3);
  assert.ok(files.every(f => !f.startsWith('drama-2020-01-01') && !f.startsWith('drama-2020-01-02')));
  assert.ok(existsSync(join(out, 'unrelated.txt')));
});

test('still succeeds, with a warning, when the backup folder cannot be listed', () => {
  // Mirrors launchd + iCloud Drive: new files can be created but the folder cannot be read.
  const { db, out } = fixture();
  run({ DATABASE_URL: `file:${db}`, DRAMA_BACKUP_DIR: out });
  chmodSync(out, 0o300);
  try {
    const result = run({ DATABASE_URL: `file:${db}`, DRAMA_BACKUP_DIR: out, DRAMA_BACKUP_KEEP: '1' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\(2 titles\)/);
    assert.match(result.stderr, /could not list/);
  } finally {
    chmodSync(out, 0o700);
  }
  assert.equal(backups(out).length, 2);
});
