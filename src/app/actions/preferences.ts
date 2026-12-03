"use server";

// Preference server actions (Phase 2.7; split out in Phase 6.2).
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { saveStreamingPreferencesToDatabase, validateStreamingPreferences, STREAMING_COOKIE, type StreamingPreferences } from "@/lib/streaming-preferences";
import { ActionError, runAction } from "@/lib/action-result";

export async function saveStreamingPreferences(value: StreamingPreferences) {
  return runAction("saveStreamingPreferences", async () => {
    let preferences: StreamingPreferences;
    try { preferences = validateStreamingPreferences(value); } catch { throw new ActionError("Invalid streaming preferences"); }
    // Stored once for every device. The old per-browser cookie is no longer used.
    await saveStreamingPreferencesToDatabase(preferences);
    (await cookies()).delete(STREAMING_COOKIE);
    revalidatePath("/", "layout");
  });
}
