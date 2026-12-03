// Where the end-to-end tests keep their database, and the ports they use.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const E2E_DIR = path.join(realpathSync(tmpdir()), 'drama-e2e');
export const E2E_DB = path.join(E2E_DIR, 'library.db');
export const E2E_PORT = 3210;
export const FAKE_TMDB_PORT = 4010;
export const E2E_URL = `http://127.0.0.1:${E2E_PORT}`;

/** The test database, refusing anything outside the temporary folder (so never the real library). */
export function safeDatabaseFile(file) {
  const resolved = path.resolve(file);
  if (path.dirname(resolved) !== E2E_DIR || path.basename(resolved) !== 'library.db') {
    throw new Error(`Refusing to use ${resolved} as the end-to-end database`);
  }
  return resolved;
}
