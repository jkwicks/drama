import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";

export interface StreamingPreferences {
  region: string;
  providerIds: number[];
}

/** The Setting row holding the streaming preferences, shared by every device. */
export const STREAMING_SETTING_KEY = "streaming";
/** Pre-Phase 2 per-browser cookie. Read once to move it to the database, then ignored. */
export const STREAMING_COOKIE = "drama-streaming";

/**
 * Australia, with Netflix, Amazon Prime Video, Disney+, SBS On Demand and
 * ABC iview: IDs from TMDB's /watch/providers/tv?watch_region=AU list
 * (checked 2 Dec 2026). Prime Video is 119 in Australia, not the US 9.
 * Rakuten Viki (344) and iQIYI (581) have no Australian data in TMDB; they
 * match through their US listings (Phase 4.10, owner's request of 2 Dec 2026).
 * A saved selection isn't changed.
 */
export const DEFAULT_STREAMING: StreamingPreferences = { region: "AU", providerIds: [8, 119, 337, 132, 135, 344, 581] };

export function validateStreamingPreferences(value: StreamingPreferences): StreamingPreferences {
  if (!value || typeof value.region !== "string" || !/^[A-Z]{2}$/.test(value.region) ||
      !Array.isArray(value.providerIds) || value.providerIds.length > 100 ||
      value.providerIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Invalid streaming preferences");
  return { region: value.region, providerIds: [...new Set(value.providerIds)] };
}

function parse(raw: string | null | undefined): StreamingPreferences | null {
  if (!raw) return null;
  try { return validateStreamingPreferences(JSON.parse(raw)); } catch { return null; }
}

/** Reads the old per-browser cookie, if this request has one. */
async function legacyCookiePreferences(): Promise<StreamingPreferences | null> {
  try {
    return parse((await cookies()).get(STREAMING_COOKIE)?.value);
  } catch {
    // Scripts and background work run without a request cookie store.
    return null;
  }
}

/**
 * The saved streaming preferences, or the Australian defaults.
 *
 * Stored once, on the server, so every device sees the same selection. On
 * the first read with nothing saved, an old per-browser cookie is moved into
 * the database, unless it is set to the US: the US was the old default and
 * its service IDs don't apply in Australia, so it is ignored (your choice).
 */
export async function getStreamingPreferences(): Promise<StreamingPreferences> {
  const row = await prisma.setting.findUnique({ where: { key: STREAMING_SETTING_KEY } });
  if (row) return parse(row.value) ?? DEFAULT_STREAMING;

  const legacy = await legacyCookiePreferences();
  if (!legacy || legacy.region === "US") return DEFAULT_STREAMING;
  // `update: {}` keeps whatever another device saved first.
  const saved = await prisma.setting.upsert({
    where: { key: STREAMING_SETTING_KEY },
    create: { key: STREAMING_SETTING_KEY, value: JSON.stringify(legacy) },
    update: {},
  });
  return parse(saved.value) ?? DEFAULT_STREAMING;
}

export async function saveStreamingPreferencesToDatabase(preferences: StreamingPreferences): Promise<void> {
  const value = JSON.stringify(validateStreamingPreferences(preferences));
  await prisma.setting.upsert({
    where: { key: STREAMING_SETTING_KEY },
    create: { key: STREAMING_SETTING_KEY, value },
    update: { value },
  });
}
