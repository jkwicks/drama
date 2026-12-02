/**
 * Phase 3 data migration: turns the old season columns (`watchedSeasons`,
 * `seasonStatuses`) and each show's status into Viewing rows, then checks
 * that every show's status and completion date came out the same.
 *
 * Run AFTER `prisma migrate deploy` (deploy-local.sh does both):
 *
 *   node scripts/migrate-history.ts --dry-run   # preview, writes nothing
 *   node scripts/migrate-history.ts             # convert (needs today's backup)
 *
 * - The whole run is one transaction. If any check fails, nothing is written
 *   and the differing titles are listed.
 * - Safe to re-run: a successful run records `Setting` "migration.history",
 *   and later runs do nothing. (Re-converting would rebuild history you had
 *   since deleted from the old columns, which stay until Phase 6.) Within a
 *   run, titles that already have viewings are skipped.
 * - A real run needs a backup from today in DRAMA_BACKUP_DIR (default: the
 *   iCloud Drive DramaBackups folder used by `npm run db:backup`).
 * - Expected change (owner's decision, 2 Dec 2026): a Dropped show's date
 *   moves onto its Dropped viewing, and its `lastWatched` is cleared, because
 *   only Completed viewings set it. These are listed, not treated as failures.
 */
import "dotenv/config";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { localDateString } from "../src/lib/date.ts";
import { convertLegacyProgress } from "../src/lib/progress.ts";
import { deriveShowStatus } from "../src/lib/progress-rules.ts";
import { parseSeasonStatuses } from "../src/lib/watched-seasons.ts";

const DEFAULT_BACKUP_DIR = path.join(homedir(), "Library/Mobile Documents/com~apple~CloudDocs/DramaBackups");

export const MARKER_KEY = "migration.history";

class DryRunRollback extends Error {}
class ComparisonFailed extends Error {}

function databaseFile(): string {
  const url = process.env.DATABASE_URL;
  if (!url?.startsWith("file:")) throw new Error("DATABASE_URL must be set to file:/absolute/path.db");
  const file = url.slice("file:".length);
  return path.isAbsolute(file) ? file : path.resolve(import.meta.dirname, "..", file);
}

/** True if the backup folder has a `drama-YYYY-MM-DD_…db` from today (local date). */
export function hasBackupFromToday(dir: string, today = localDateString()): boolean {
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((name) => name.startsWith(`drama-${today}_`) && name.endsWith(".db"));
}

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "none";

export interface MigrationReport {
  /** Titles that got viewings. */
  converted: number;
  /** Plan to Watch titles with no season choices: nothing to record. */
  nothingToRecord: number;
  /** Titles that already had viewings (an earlier run). */
  skipped: number;
  /** When an earlier run finished; nothing was done this time. */
  alreadyMigratedAt: string | null;
  viewings: Record<string, number>;
  rewatches: number;
  /** Titles whose season choices disagreed with their status; status kept. */
  reconciled: { title: string; status: string; history: string[] }[];
  /** Dropped shows whose date moved onto the Dropped viewing. */
  expectedChanges: { title: string; lastWatched: string }[];
}

export async function migrateHistory(prisma: PrismaClient, { dryRun }: { dryRun: boolean }): Promise<MigrationReport> {
  const report: MigrationReport = { alreadyMigratedAt: null, converted: 0, nothingToRecord: 0, skipped: 0, viewings: {}, rewatches: 0, reconciled: [], expectedChanges: [] };
  try {
    await prisma.$transaction(async (tx) => {
      const marker = await tx.setting.findUnique({ where: { key: MARKER_KEY } });
      if (marker) { report.alreadyMigratedAt = (JSON.parse(marker.value) as { migratedAt: string }).migratedAt; return; }
      const dramas = await tx.drama.findMany({ include: { _count: { select: { viewings: true } } }, orderBy: { title: "asc" } });
      const before = new Map(dramas.map((d) => [d.id, { status: d.status, lastWatched: d.lastWatched?.getTime() ?? null }]));
      const countsBefore = countStatuses(dramas);

      for (const drama of dramas) {
        if (drama._count.viewings) { report.skipped++; continue; }
        const state = await convertLegacyProgress(tx, drama);
        const viewings = await tx.viewing.findMany({ where: { dramaId: drama.id }, orderBy: { createdAt: "asc" } });
        if (viewings.length) report.converted++; else report.nothingToRecord++;
        for (const v of viewings) {
          report.viewings[v.status] = (report.viewings[v.status] ?? 0) + 1;
          if (v.isRewatch) report.rewatches++;
        }
        const seasons = parseSeasonStatuses(drama.seasonStatuses, drama.watchedSeasons);
        if (Object.keys(seasons).length && deriveShowStatus(seasons) !== drama.status) {
          report.reconciled.push({
            title: drama.title, status: state.status,
            history: viewings.map((v) => `S${v.seasonNumber} ${v.status}${v.isRewatch ? " (rewatch)" : ""}`),
          });
        }
      }

      // Compare: status counts, each status, each lastWatched.
      const after = await tx.drama.findMany();
      const problems: string[] = [];
      for (const drama of after) {
        const was = before.get(drama.id)!;
        if (drama.status !== was.status) problems.push(`${drama.title}: status ${was.status} → ${drama.status}`);
        const now = drama.lastWatched?.getTime() ?? null;
        if (now !== was.lastWatched) {
          const expected = drama.status === "DROPPED" && now === null &&
            (await tx.viewing.count({ where: { dramaId: drama.id, status: "DROPPED", finishedAt: new Date(was.lastWatched!) } })) > 0;
          if (expected) report.expectedChanges.push({ title: drama.title, lastWatched: day(new Date(was.lastWatched!)) });
          else problems.push(`${drama.title}: lastWatched ${day(was.lastWatched === null ? null : new Date(was.lastWatched))} → ${day(drama.lastWatched)}`);
        }
      }
      const countsAfter = countStatuses(after);
      for (const status of new Set([...Object.keys(countsBefore), ...Object.keys(countsAfter)])) {
        if (countsBefore[status] !== countsAfter[status]) problems.push(`${status} titles: ${countsBefore[status] ?? 0} → ${countsAfter[status] ?? 0}`);
      }
      if (problems.length) throw new ComparisonFailed(problems.join("\n"));
      if (dryRun) throw new DryRunRollback();
      await tx.setting.create({ data: { key: MARKER_KEY, value: JSON.stringify({ migratedAt: new Date().toISOString(), converted: report.converted }) } });
    }, { timeout: 10 * 60 * 1000, maxWait: 30_000 });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return report;
}

function countStatuses(dramas: { status: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const d of dramas) counts[d.status] = (counts[d.status] ?? 0) + 1;
  return counts;
}

function printReport(report: MigrationReport, dryRun: boolean) {
  if (report.alreadyMigratedAt) {
    console.log(`Watch history was already converted (${report.alreadyMigratedAt}). Nothing to do.`);
    return;
  }
  console.log(`${dryRun ? "Dry run (nothing written)" : "Migrated"}: ${report.converted} titles converted, ${report.nothingToRecord} planned titles with nothing to record, ${report.skipped} skipped (already have viewings).`);
  console.log(`Viewings: ${Object.entries(report.viewings).map(([s, n]) => `${n} ${s}`).join(", ") || "none"}; ${report.rewatches} marked as rewatches.`);
  if (report.reconciled.length) {
    console.log("\nSeason choices that disagreed with the show's status (status kept):");
    for (const r of report.reconciled) console.log(`  ${r.title} [${r.status}]: ${r.history.join(", ")}`);
  }
  if (report.expectedChanges.length) {
    console.log("\nExpected changes: Dropped shows whose date moved onto the Dropped viewing (lastWatched cleared):");
    for (const c of report.expectedChanges) console.log(`  ${c.title}: ${c.lastWatched}`);
  }
  console.log("\nStatus counts, every status and every other completion date match.");
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--dry-run");
  if (unknown.length) throw new Error(`Unknown option ${unknown[0]}. Usage: node scripts/migrate-history.ts [--dry-run]`);
  const dryRun = args.includes("--dry-run");
  const file = databaseFile();
  if (!dryRun) {
    const backupDir = process.env.DRAMA_BACKUP_DIR || DEFAULT_BACKUP_DIR;
    if (!hasBackupFromToday(backupDir)) {
      throw new Error(`No backup from today in ${backupDir}. Run \`npm run db:backup\` first (or use --dry-run).`);
    }
  }
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file, fileMustExist: true }) });
  try {
    console.log(`Database: ${file}`);
    printReport(await migrateHistory(prisma, { dryRun }), dryRun);
  } catch (error) {
    if (error instanceof ComparisonFailed) {
      console.error(`Migration rolled back: these titles would change.\n${error.message}`);
    } else if (/no such table: (main\.)?Viewing/i.test(String((error as Error)?.message))) {
      console.error("The Viewing table is missing. Run `npx prisma migrate deploy` first.");
    } else throw error;
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

// Run as a script, not when imported by the tests.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
