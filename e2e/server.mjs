// Started by Playwright (playwright.config.ts, webServer). Prepares a fresh
// temporary database, starts the fake TMDB, then serves the production build
// in .next-e2e (built by `npm run e2e`) against them. Never opens dev.db.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startFakeTmdb } from './fake-tmdb.mjs';
import { seedDatabase } from './fixtures.mjs';
import { E2E_DB, E2E_DIR, E2E_PORT, FAKE_TMDB_PORT, safeDatabaseFile } from './paths.mjs';

const root = path.resolve(import.meta.dirname, '..');
const file = safeDatabaseFile(E2E_DB);

rmSync(E2E_DIR, { recursive: true, force: true });
mkdirSync(E2E_DIR, { recursive: true });
const env = {
  ...process.env,
  NODE_ENV: 'production',
  DATABASE_URL: `file:${file}`,
  TMDB_API_KEY: 'e2e-fake-key',
  TMDB_API_BASE_URL: `http://127.0.0.1:${FAKE_TMDB_PORT}/3`,
  WIKIDATA_DISABLED: '1',
  NEXT_DIST_DIR: '.next-e2e',
  NEXT_TELEMETRY_DISABLED: '1',
};
execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });
const db = new Database(file);
seedDatabase(db);
db.close();

if (!existsSync(path.join(root, '.next-e2e', 'BUILD_ID'))) {
  console.error('No end-to-end build in .next-e2e. Run `npm run e2e`, which builds first.');
  process.exit(1);
}

const tmdb = await startFakeTmdb(FAKE_TMDB_PORT);
const next = spawn('npx', ['next', 'start', '-p', String(E2E_PORT), '-H', '127.0.0.1'], { cwd: root, env, stdio: 'inherit' });
const stop = () => { next.kill('SIGTERM'); tmdb.close(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
next.on('exit', (code) => { tmdb.close(); process.exit(code ?? 0); });
