#!/usr/bin/env node
// `npm run data:review` (Phase 6.8): what docs/data-sources-and-terms.md
// §4.3 and §5 ask for at each review, in one read-only report.
//
//   npm run data:review                     # the database in DATABASE_URL (.env)
//   npm run data:review -- --db /path.db    # another file, e.g. a copy
//
// - Oldest and newest sync for each kind of stored TMDB data, and how many
//   rows are over 5 months old (refresh them) or 6 months (TMDB's limit).
// - Sizes of the stored and on-disk caches (actor pages, Next.js data and
//   image caches), with their oldest entry.
// - Age of the newest SQLite backup.
//
// The database is opened read-only. Exit code 1 when something needs action
// (TMDB data over 5 months old, or no backup in the last 2 days).
import 'dotenv/config';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const DAY = 24 * 60 * 60 * 1000;
export const REFRESH_AFTER_DAYS = 152; // about 5 months: refresh before this
export const LIMIT_DAYS = 182; // about 6 months: TMDB's caching limit
const BACKUP_MAX_AGE_DAYS = 2;
const RECOVERY_COPY_DEADLINE = Date.parse('2027-02-25T00:00:00Z');
const root = path.resolve(import.meta.dirname, '..');
export const DEFAULT_BACKUP_DIR = path.join(homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/DramaBackups');

/** Prisma stores DateTime as ISO text (or, in older rows, epoch milliseconds). */
function toTime(value) {
  if (value === null || value === undefined) return null;
  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** Oldest/newest and age counts of one timestamp column. Rows with no timestamp count as over the limit. */
function ageOf(db, { label, table, column, where = '1=1', tmdb = true }, now) {
  const rows = db.prepare(`SELECT ${column} AS t FROM ${table} WHERE ${where}`).all();
  const times = rows.map(r => toTime(r.t));
  const known = times.filter(t => t !== null);
  return {
    label, tmdb, rows: rows.length,
    oldest: known.length ? new Date(Math.min(...known)) : null,
    newest: known.length ? new Date(Math.max(...known)) : null,
    missing: times.length - known.length,
    overRefresh: times.filter(t => t === null || now - t > REFRESH_AFTER_DAYS * DAY).length,
    overLimit: times.filter(t => t === null || now - t > LIMIT_DAYS * DAY).length,
  };
}

/** File count, total size and oldest modification time under a folder. */
function folderStats(dir) {
  if (!existsSync(dir)) return null;
  let files = 0; let bytes = 0; let oldest = null;
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      const stat = statSync(full);
      files++; bytes += stat.size;
      if (oldest === null || stat.mtimeMs < oldest) oldest = stat.mtimeMs;
    }
  };
  walk(dir);
  return { files, bytes, oldest: oldest === null ? null : new Date(oldest) };
}

/** The newest `drama-…db` backup in `dir`, or why there is none. */
function latestBackup(dir) {
  if (!existsSync(dir)) return { dir, error: 'folder not found' };
  let names;
  try { names = readdirSync(dir).filter(name => name.startsWith('drama-') && name.endsWith('.db')); }
  catch (error) { return { dir, error: `can't list it (${error.code ?? error.message})` }; }
  if (!names.length) return { dir, error: 'no backups' };
  const newest = names.map(name => ({ name, ...statSync(path.join(dir, name)) })).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  return { dir, name: newest.name, at: new Date(newest.mtimeMs), bytes: newest.size, count: names.length };
}

export function databaseFile(argv = process.argv.slice(2), env = process.env) {
  const flag = argv.indexOf('--db');
  if (flag !== -1) {
    if (!argv[flag + 1]) throw new Error('--db needs a file');
    return path.resolve(argv[flag + 1]);
  }
  const url = env.DATABASE_URL;
  if (!url?.startsWith('file:')) throw new Error('DATABASE_URL must be set to file:/absolute/path.db (or pass --db)');
  const file = url.slice('file:'.length);
  return path.isAbsolute(file) ? file : path.resolve(root, file);
}

/** Collects the report. `nextDir` is the Next.js cache folder; `backupDir` the backup folder. */
export function dataReview({ file, now = Date.now(), backupDir = process.env.DRAMA_BACKUP_DIR || DEFAULT_BACKUP_DIR, nextDir = path.join(root, '.next/cache'), runDir = path.join(root, '.run') }) {
  if (!existsSync(file)) throw new Error(`No database at ${file}`);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const data = [
      { label: 'Active titles: metadata, availability, seasons (watchProvidersSyncedAt)', table: 'Drama', column: 'watchProvidersSyncedAt', where: 'tmdbId IS NOT NULL AND removedAt IS NULL' },
      { label: 'Removed titles: same data (watchProvidersSyncedAt)', table: 'Drama', column: 'watchProvidersSyncedAt', where: 'tmdbId IS NOT NULL AND removedAt IS NOT NULL' },
      { label: 'Watching titles: airing data (airingSyncedAt)', table: 'Drama', column: 'airingSyncedAt', where: "tmdbId IS NOT NULL AND removedAt IS NULL AND status = 'WATCHING'" },
      { label: 'Cast members (Person.fetchedAt)', table: 'Person', column: 'fetchedAt' },
      { label: 'Cached actor pages (PersonCache.fetchedAt)', table: 'PersonCache', column: 'fetchedAt' },
      { label: 'MyDramaList/AsianWiki IDs, Wikidata (linksFetchedAt; CC0, not TMDB)', table: 'Drama', column: 'linksFetchedAt', where: 'linksFetchedAt IS NOT NULL', tmdb: false },
    ].map(kind => ageOf(db, kind, now));
    const counts = Object.fromEntries(['Drama', 'DramaCredit', 'Person', 'PersonCache', 'Viewing', 'EpisodeWatch'].map(table => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));
    const unusedPeople = db.prepare('SELECT count(*) AS n FROM Person p WHERE NOT EXISTS (SELECT 1 FROM DramaCredit c WHERE c.personId = p.id)').get().n;
    const caches = [
      { label: 'Next.js data cache (rails, Browse, Upcoming)', ...folderStats(path.join(nextDir, 'fetch-cache')) },
      { label: 'Next.js image cache (TMDB artwork)', ...folderStats(path.join(nextDir, 'images')) },
    ];
    const recoveryCopy = path.join(runDir, 'drama-before-recovery-2026-10-05.db');
    return {
      file, now: new Date(now), data, counts, unusedPeople, caches,
      backup: latestBackup(backupDir),
      leftovers: existsSync(recoveryCopy) ? [recoveryCopy] : [],
    };
  } finally {
    db.close();
  }
}

const day = (date) => date ? date.toISOString().slice(0, 10) : '—';
const ageDays = (date, now) => date ? Math.floor((now - date) / DAY) : null;
const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const size = (bytes) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`;

/** Plain-text report plus whether anything needs action. */
export function formatReport(report) {
  const now = report.now.getTime();
  const lines = [`Data review, ${day(report.now)} (${report.file}, read-only)`, ''];
  const actions = [];
  lines.push('Stored data');
  for (const d of report.data) {
    lines.push(`- ${d.label}: ${d.rows} ${d.rows === 1 ? 'row' : 'rows'}, oldest ${day(d.oldest)}, newest ${day(d.newest)}; ${d.overRefresh} over 5 months, ${d.overLimit} over 6${d.missing ? ` (${d.missing} never synced)` : ''}`);
    if (d.tmdb && d.overRefresh) actions.push(`${d.overRefresh} row(s) of "${d.label}" are over 5 months old or never synced: refresh them (Settings › Refresh library, or let the background refresh catch up).`);
  }
  lines.push('', `Rows: ${Object.entries(report.counts).map(([t, n]) => `${t} ${n}`).join(', ')}. Person rows with no credits: ${report.unusedPeople}.`);
  lines.push('', 'Caches on disk');
  for (const c of report.caches) {
    lines.push(c.files === undefined ? `- ${c.label}: none` : `- ${c.label}: ${c.files} files, ${size(c.bytes)}, oldest ${day(c.oldest)}${c.oldest ? ` (${ageDays(c.oldest, now)} days)` : ''}`);
    if (c.oldest && now - c.oldest.getTime() > REFRESH_AFTER_DAYS * DAY) actions.push(`${c.label} has files over 5 months old: delete that folder (the app rebuilds it).`);
  }
  lines.push('', 'Backups');
  const b = report.backup;
  if (b.error) {
    lines.push(`- ${b.dir}: ${b.error}`);
    actions.push(`Check the backups folder (${b.error}). From Terminal, iCloud Drive can be listed; a background agent can't.`);
  } else {
    const age = (now - b.at.getTime()) / DAY;
    lines.push(`- Newest of ${b.count}: ${b.name}, ${size(b.bytes)}, ${age < 1 ? plural(Math.round(age * 24), 'hour') : plural(Math.floor(age), 'day')} old`);
    if (age > BACKUP_MAX_AGE_DAYS) actions.push(`The newest backup is ${Math.floor(age)} days old: check the com.drama.backup agent (.run/backup.log).`);
  }
  const reminders = [];
  for (const file of report.leftovers) {
    lines.push('', `Leftover copy with TMDB data: ${file}`);
    (now >= RECOVERY_COPY_DEADLINE ? actions : reminders).push(`Delete ${path.basename(file)} by 25 Feb 2027 (data-sources §4.2).`);
  }
  lines.push('', actions.length ? 'Needs action:' : 'Nothing needs action: no TMDB-derived data is over 5 months old.');
  for (const action of actions) lines.push(`- ${action}`);
  if (reminders.length) lines.push('', 'Reminders:', ...reminders.map(r => `- ${r}`));
  return { text: lines.join('\n'), needsAction: actions.length > 0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const { text, needsAction } = formatReport(dataReview({ file: databaseFile() }));
    console.log(text);
    process.exitCode = needsAction ? 1 : 0;
  } catch (error) {
    console.error(`data:review: ${error.message}`);
    process.exitCode = 2;
  }
}
