"use server";

// Backup server actions (Phase 6.2): JSON export and import.
import { revalidatePath } from "next/cache";
import { validateStreamingPreferences, STREAMING_SETTING_KEY } from "@/lib/streaming-preferences";
import { prisma } from "@/lib/prisma";
import { validateTmdbSeasons } from "@/lib/tmdb-seasons";
import { validateSeasonStatuses } from "@/lib/watched-seasons";
import { WatchStatus } from "@/generated/prisma/enums";
import * as progress from "@/lib/progress";
import { parseBackupViewings, viewingsForBackup, type BackupViewing } from "@/lib/backup-viewings";
import type { Prisma } from "@/generated/prisma/client";
import { ActionError, runAction } from "@/lib/action-result";

export async function exportLibrary() {
  return runAction("exportLibrary", async () => {
    // Version 2 (Phase 3): each drama carries its viewings and episodes. The
    // old season columns are left out; `status` and `lastWatched` are derived
    // again on import. `settings` is optional (Phase 2.7). Cast credits are
    // TMDB data rebuilt by refresh, so they aren't included.
    const [rows, settings] = await Promise.all([
      prisma.drama.findMany({ include: { viewings: { include: { episodes: true } } } }),
      // Only preferences: internal markers (e.g. "migration.history") stay out.
      prisma.setting.findMany({ where: { key: STREAMING_SETTING_KEY } }),
    ]);
    const dramas = rows.map(({ watchedSeasons: _w, seasonStatuses: _s, viewings, ...drama }) => {
      void _w; void _s;
      return { ...drama, viewings: viewingsForBackup(viewings) };
    });
    return JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), dramas, settings }, null, 2);
  });
}

export async function importLibrary(json: string, mode: "skip" | "replace") {
  return runAction("importLibrary", async () => {
    if (typeof json !== "string" || !["skip", "replace"].includes(mode)) throw new ActionError("Invalid backup request");
    if (Buffer.byteLength(json, "utf8") > 10_000_000) throw new ActionError("The backup is larger than 10 MB.");
    let backup;
    try { backup = JSON.parse(json); } catch { throw new ActionError("The backup file isn’t valid JSON."); }
    if (!backup || (backup.version !== 1 && backup.version !== 2) || !Array.isArray(backup.dramas)) throw new ActionError("This isn’t a supported My Dramas backup (version 1 or 2).");
    const version: 1 | 2 = backup.version;
    if (backup.dramas.length > 10000) throw new ActionError("The backup has more than 10,000 titles.");
    const settings = parseBackupSettings(backup.settings);
    const strings = ["title", "originalTitle", "overview", "posterPath", "backdropPath", "genres", "cast", "tmdbShowStatus", "watchProviders", "watchedSeasons", "seasonStatuses", "tmdbSeasons", "altTitles", "originCountry"] as const;
    const dates = ["lastWatched", "nextEpisodeAirDate", "lastEpisodeAirDate", "airingSyncedAt", "watchProvidersSyncedAt", "removedAt", "createdAt", "updatedAt"] as const;
    const numbers = ["tmdbId", "releaseYear", "rating", "sortOrder", "nextEpisodeNumber", "seasonEpisodeCount"] as const;
    const seenIds = new Set<string>(); const seenTmdb = new Set<number>();
    const rows = backup.dramas.map((row: Record<string, unknown>, index: number) => {
      const fail = (problem: string): never => {
        const title = typeof row?.title === "string" && row.title.trim() ? ` (“${row.title.trim().slice(0, 80)}”)` : "";
        throw new ActionError(`Backup row ${index + 1}${title}: ${problem}`);
      };
      const parseField = (key: string) => { try { return JSON.parse(row[key] as string); } catch { return fail(`${key} isn’t valid JSON`); } };
      if (!row || typeof row !== "object") return fail("not a title record");
      if (typeof row.id !== "string" || !row.id.trim() || row.id.length > 200) fail("invalid ID");
      if (!Object.values(WatchStatus).includes(row.status as WatchStatus)) fail("invalid status");
      if (typeof row.liked !== "boolean") fail("invalid liked value");
      if (seenIds.has(row.id as string)) fail("same ID as an earlier row");
      if (row.tmdbId != null && seenTmdb.has(row.tmdbId as number)) fail("same TMDB ID as an earlier row");
      seenIds.add(row.id as string); if (row.tmdbId != null) seenTmdb.add(row.tmdbId as number);
      if (typeof row.title !== "string" || !row.title.trim()) fail("missing title");
      if (!["KR", "CN", "OTHER"].includes(row.country as string)) fail("invalid country");
      const data: Record<string, unknown> = { id: row.id, country: row.country, status: row.status, liked: row.liked };
      for (const key of strings) {
        if (row[key] != null && (typeof row[key] !== "string" || (row[key] as string).length > 100000)) fail(`invalid ${key}`);
        data[key] = row[key] ?? null;
      }
      if (row.watchedSeasons != null && row.watchedSeasons !== "" &&
          !/^[1-9]\d*(,[1-9]\d*)*$/.test(row.watchedSeasons as string)) fail("invalid season progress");
      if (row.seasonStatuses != null) {
        try { validateSeasonStatuses(parseField("seasonStatuses")); } catch (error) { if (error instanceof ActionError) throw error; fail("invalid season statuses"); }
      }
      if (row.tmdbSeasons != null) {
        try { validateTmdbSeasons(parseField("tmdbSeasons")); } catch (error) { if (error instanceof ActionError) throw error; fail("invalid TMDB season list"); }
      }
      if (row.originCountry != null && !/^[A-Z]{2}$/.test(row.originCountry as string)) fail("invalid originCountry");
      if (row.watchProviders != null) {
        const parsed = parseField("watchProviders");
        const providers = Array.isArray(parsed) ? parsed : parsed?.providers;
        if (!Array.isArray(providers) || (!Array.isArray(parsed) && !/^[A-Z]{2}$/.test(parsed.region)) ||
            providers.some(provider => !provider || !Number.isSafeInteger(provider.id) || provider.id <= 0 || typeof provider.name !== "string" ||
              !(provider.logoPath === null || typeof provider.logoPath === "string"))) fail("invalid streaming providers");
      }
      for (const key of numbers) {
        const value = row[key];
        if (value != null && (!Number.isSafeInteger(value) || (value as number) < (key === "sortOrder" ? 0 : 1))) fail(`invalid ${key}`);
        data[key] = value ?? (key === "sortOrder" ? 0 : null);
      }
      if (row.rating != null && (row.rating as number) > 10) fail("invalid rating");
      // Version 1 keeps progress in the old season columns, converted like the
      // Phase 3 migration. They aren't written: nothing reads them any more.
      const legacy = version === 1 ? { watchedSeasons: data.watchedSeasons as string | null, seasonStatuses: data.seasonStatuses as string | null } : null;
      delete data.watchedSeasons; delete data.seasonStatuses;
      let viewings: BackupViewing[] = [];
      if (version === 2) { try { viewings = parseBackupViewings(row.viewings); } catch (error) { fail((error as Error).message); } }
      for (const key of dates) {
        if (row[key] != null && (typeof row[key] !== "string" || !Number.isFinite(Date.parse(row[key] as string)))) fail(`invalid date in ${key}`);
        if (row[key] != null) data[key] = new Date(row[key] as string);
        else if (key !== "createdAt" && key !== "updatedAt") data[key] = null;
      }
      return { row: data as unknown as Prisma.DramaCreateInput, legacy, viewings };
    });
    const result = await prisma.$transaction(async tx => {
      let imported = 0; let skipped = 0;
      for (const { row, legacy, viewings } of rows as { row: Prisma.DramaCreateInput & { id: string }; legacy: { watchedSeasons: string | null; seasonStatuses: string | null } | null; viewings: BackupViewing[] }[]) {
        const existing = await tx.drama.findFirst({ where: { OR: [{ id: row.id }, ...(row.tmdbId ? [{ tmdbId: row.tmdbId }] : [])] } });
        if (existing && mode === "skip") { skipped++; continue; }
        let id = row.id;
        if (existing) {
          const { id: _id, ...data } = row; void _id;
          await tx.drama.update({ where: { id: existing.id }, data });
          id = existing.id;
          // "Replace" replaces the drama's history as a whole.
          await tx.viewing.deleteMany({ where: { dramaId: id } });
        } else await tx.drama.create({ data: row });
        if (legacy) {
          await progress.convertLegacyProgress(tx, {
            id, status: row.status as WatchStatus, lastWatched: (row.lastWatched as Date | null) ?? null, ...legacy,
          });
        } else {
          for (const [index, { episodes, createdAt, ...viewing }] of viewings.entries()) {
            await tx.viewing.create({ data: {
              ...viewing, dramaId: id,
              // Order decides each season's status, so keep it even without dates.
              createdAt: createdAt ?? new Date(Date.UTC(2000, 0, 1) + index),
              episodes: { create: episodes },
            } });
          }
          await progress.recomputeDrama(tx, id);
        }
        imported++;
      }
      // Settings follow the same rule: "skip" keeps what is already saved.
      for (const setting of settings) {
        const existing = await tx.setting.findUnique({ where: { key: setting.key } });
        if (existing && mode === "skip") continue;
        await tx.setting.upsert({ where: { key: setting.key }, create: setting, update: { value: setting.value } });
      }
      return { imported, skipped };
    }, { timeout: 60000 });
    revalidatePath("/", "layout");
    return result;
  });
}

/** Validates a backup's optional `settings` rows. Only known keys are accepted. */
function parseBackupSettings(raw: unknown): { key: string; value: string }[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new ActionError("Backup settings aren’t valid.");
  const seen = new Set<string>();
  return raw.map((setting, index) => {
    const fail = (problem: string): never => { throw new ActionError(`Backup setting ${index + 1}: ${problem}`); };
    if (!setting || typeof setting !== "object" || typeof setting.key !== "string" || typeof setting.value !== "string") return fail("not a setting record");
    if (setting.key !== STREAMING_SETTING_KEY) return fail(`unknown setting “${setting.key.slice(0, 40)}”`);
    if (seen.has(setting.key)) return fail("duplicate setting");
    seen.add(setting.key);
    try { validateStreamingPreferences(JSON.parse(setting.value)); } catch { return fail("invalid streaming preferences"); }
    return { key: setting.key, value: setting.value };
  });
}
