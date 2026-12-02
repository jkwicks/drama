import { existsSync } from "node:fs";
import { assertValidConfig } from "@/lib/env";

/**
 * Node.js-only startup check, imported by instrumentation.ts.
 * Next.js logs a throwing register() but keeps serving 500s, so exit instead:
 * the server refuses to start, and launchd's log shows why.
 */
export function checkConfigAtStartup() {
  try {
    assertValidConfig(process.env, existsSync);
  } catch (error) {
    console.error(`\n[drama] Refusing to start. ${(error as Error).message}\n`);
    process.exit(1);
  }
}
