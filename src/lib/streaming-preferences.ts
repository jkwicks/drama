import { cookies } from "next/headers";

export interface StreamingPreferences {
  region: string;
  providerIds: number[];
}
export const STREAMING_COOKIE = "drama-streaming";
export const DEFAULT_STREAMING: StreamingPreferences = { region: "US", providerIds: [8, 337, 9, 344, 581] };

export function validateStreamingPreferences(value: StreamingPreferences): StreamingPreferences {
  if (!value || typeof value.region !== "string" || !/^[A-Z]{2}$/.test(value.region) ||
      !Array.isArray(value.providerIds) || value.providerIds.length > 100 ||
      value.providerIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Invalid streaming preferences");
  return { region: value.region, providerIds: [...new Set(value.providerIds)] };
}

export async function getStreamingPreferences(): Promise<StreamingPreferences> {
  // Seed/maintenance scripts run without a request cookie store.
  let raw: string | undefined;
  try { raw = (await cookies()).get(STREAMING_COOKIE)?.value; }
  catch { return DEFAULT_STREAMING; }
  if (raw) {
    try { return validateStreamingPreferences(JSON.parse(raw)); } catch { /* Use defaults for an invalid or old cookie. */ }
  }
  return DEFAULT_STREAMING;
}
