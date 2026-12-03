// Shared by the journeys: reset the database before each test, and read it.
import Database from "better-sqlite3";
import { test as base, expect, type Page } from "@playwright/test";
import { seedDatabase } from "./fixtures.mjs";
import { E2E_DB, safeDatabaseFile } from "./paths.mjs";

type Row = Record<string, unknown>;

/** Runs `fn` with a connection to the end-to-end database (never the real library). */
export function withDb<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(safeDatabaseFile(E2E_DB), { fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  try { return fn(db); } finally { db.close(); }
}

export function query(sql: string, ...params: unknown[]): Row[] {
  return withDb(db => db.prepare(sql).all(...params) as Row[]);
}

export function resetDatabase(options: { empty?: boolean } = {}) {
  withDb(db => seedDatabase(db, options));
}

/** Every test starts from the fixture library. */
export const test = base.extend<{ fresh: void }>({
  fresh: [async ({}, use) => { resetDatabase(); await use(); }, { auto: true }],
});

export { expect };

/** Waits until a toast containing `text` shows. */
export async function toast(page: Page, text: string | RegExp) {
  const status = page.getByRole("status").filter({ hasText: text });
  await expect(status).toBeVisible();
  return status;
}
