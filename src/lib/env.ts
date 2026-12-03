// Configuration checks. Misconfiguration must fail loudly at startup rather than
// silently opening a new, empty library or failing every TMDB call.
//
// Kept free of imports so it is safe anywhere and easy to load in tests.

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function databaseUrlProblem(env: Env): string | null {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    return 'DATABASE_URL is not set. Set it in .env, e.g. DATABASE_URL="file:/absolute/path/to/dev.db".';
  }
  if (!url.startsWith("file:")) {
    return `DATABASE_URL must be a SQLite file URL starting with "file:" (got "${url}").`;
  }
  if (env.NODE_ENV === "production" && !url.startsWith("file:/")) {
    return `DATABASE_URL must be an absolute path ("file:/…") in production, so the server cannot open a different library when started from another directory (got "${url}").`;
  }
  return null;
}

/** The SQLite file path from DATABASE_URL, without the `file:` prefix. Throws if misconfigured. */
export function databaseFilePath(env: Env = process.env): string {
  const problem = databaseUrlProblem(env);
  if (problem) throw new ConfigError(problem);
  return env.DATABASE_URL!.trim().replace(/^file:/, "");
}

/** The TMDB API key. Throws if it is missing, except under NODE_ENV=test. */
export function tmdbApiKey(env: Env = process.env): string {
  const key = env.TMDB_API_KEY?.trim() ?? "";
  if (!key && env.NODE_ENV !== "test") {
    throw new ConfigError("TMDB_API_KEY is not set. Set it in .env (get a key at https://www.themoviedb.org/settings/api).");
  }
  return key;
}

export const TMDB_API_BASE_URL = "https://api.themoviedb.org/3";

/**
 * TMDB's API base URL. `TMDB_API_BASE_URL` overrides it for the end-to-end
 * tests' fake TMDB (Phase 6.6). Only https, or http to this machine, is
 * accepted, so a typo can't send the API key somewhere in the clear.
 */
export function tmdbApiBaseUrl(env: Env = process.env): string {
  const raw = env.TMDB_API_BASE_URL?.trim();
  if (!raw) return TMDB_API_BASE_URL;
  let url: URL;
  try { url = new URL(raw); } catch { throw new ConfigError(`TMDB_API_BASE_URL must be a URL (got "${raw}").`); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new ConfigError(`TMDB_API_BASE_URL must use https, or http to localhost (got "${raw}").`);
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Every configuration problem at once, for the startup check.
 * `fileExists` is passed in by the caller (server only) to confirm the database file exists.
 */
export function configProblems(env: Env = process.env, fileExists?: (path: string) => boolean): string[] {
  const problems: string[] = [];
  const dbProblem = databaseUrlProblem(env);
  if (dbProblem) {
    problems.push(dbProblem);
  } else if (fileExists) {
    const file = databaseFilePath(env);
    if (!fileExists(file)) {
      problems.push(`The database file ${file} does not exist. Check DATABASE_URL, or restore a backup (see README). A new empty library is never created automatically.`);
    }
  }
  for (const check of [tmdbApiKey, tmdbApiBaseUrl]) {
    try {
      check(env);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  return problems;
}

/** Throws one ConfigError listing every problem. */
export function assertValidConfig(env: Env = process.env, fileExists?: (path: string) => boolean): void {
  const problems = configProblems(env, fileExists);
  if (problems.length) {
    throw new ConfigError(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
  }
}
