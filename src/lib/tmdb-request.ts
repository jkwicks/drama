/**
 * Retry, backoff and a concurrency limit for every TMDB request.
 *
 * `createTmdbRequester` wraps a transport (axios's own adapter in production,
 * a fake in tests) so the shared `tmdb` client in tmdb.ts gets this behaviour
 * without any call site changing:
 *
 * - Network errors, timeouts, 5xx and 429 are retried, up to 3 attempts in all.
 * - Backoff is exponential with jitter (about 300 ms, then 900 ms). A 429's
 *   `Retry-After` is honoured, capped at 10 s.
 * - At most 8 requests are in flight at once, across the whole server. A slot
 *   is held only while a request is on the wire, not while waiting to retry.
 * - 401 and 404 (and every other 4xx) are never retried. A 401 means the API
 *   key is wrong, which is logged once, clearly.
 */

export interface TmdbRequestOptions {
  maxAttempts?: number;
  maxConcurrent?: number;
  baseDelayMs?: number;
  maxRetryAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  log?: (message: string) => void;
  /**
   * Development aid for testing failure handling (TMDB_FAULT_RATE): the share,
   * 0 to 1, of per-title watch-provider requests that fail with a fake 503.
   * Injected failures go through the normal retry path.
   */
  faultRate?: number;
  /** Which request paths TMDB_FAULT_RATE fails (TMDB_FAULT_PATH, a regular expression). Default: per-title watch providers. */
  faultPath?: RegExp;
}

interface RequestConfigLike {
  url?: string;
  signal?: unknown;
}

interface HttpErrorLike {
  code?: string;
  response?: { status?: number; headers?: unknown };
}

const RETRYABLE_CODES = new Set([
  "ECONNABORTED", "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND",
  "EPIPE", "ERR_NETWORK", "ERR_SOCKET_CONNECTION_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT",
]);

/** The per-title availability endpoint, e.g. /tv/123/watch/providers. */
const PROVIDER_PATH = /^\/?tv\/\d+\/watch\/providers$/;

function statusOf(error: unknown): number | undefined {
  return (error as HttpErrorLike | null)?.response?.status;
}

export function isRetryable(error: unknown): boolean {
  const status = statusOf(error);
  if (status !== undefined) return status === 429 || status >= 500;
  const code = (error as HttpErrorLike | null)?.code;
  if (code === "ERR_CANCELED") return false;
  // No response at all: a network failure or timeout.
  return code === undefined || RETRYABLE_CODES.has(code);
}

function header(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const get = (headers as { get?: (key: string) => unknown }).get;
  const value = typeof get === "function"
    ? get.call(headers, name)
    : Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return value == null ? undefined : String(value);
}

/** `Retry-After` in milliseconds (seconds or an HTTP date), or null when absent or unreadable. */
export function retryAfterMs(error: unknown, now = Date.now()): number | null {
  const raw = header((error as HttpErrorLike | null)?.response?.headers, "retry-after")?.trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw) * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

export function createTmdbRequester<C extends RequestConfigLike, R>(
  transport: (config: C) => Promise<R>,
  options: TmdbRequestOptions = {},
): (config: C) => Promise<R> {
  const maxAttempts = options.maxAttempts ?? 3;
  const maxConcurrent = options.maxConcurrent ?? 8;
  const baseDelayMs = options.baseDelayMs ?? 300;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 10_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const log = options.log ?? ((message: string) => console.error(message));
  const faultRate = Math.min(Math.max(options.faultRate ?? 0, 0), 1);
  const faultPath = options.faultPath ?? PROVIDER_PATH;

  let active = 0;
  const waiting: (() => void)[] = [];
  let loggedUnauthorized = false;

  async function withSlot<T>(run: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await run();
    } finally {
      // Hand the slot straight to the next waiter, or free it.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }

  function send(config: C): Promise<R> {
    if (faultRate > 0 && faultPath.test(config.url ?? "") && random() < faultRate) {
      return Promise.reject(Object.assign(new Error("Injected TMDB failure (TMDB_FAULT_RATE)"), {
        response: { status: 503, headers: {} },
      }));
    }
    return transport(config);
  }

  return async function request(config: C): Promise<R> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await withSlot(() => send(config));
      } catch (error) {
        if (statusOf(error) === 401 && !loggedUnauthorized) {
          loggedUnauthorized = true;
          log("TMDB rejected the API key (HTTP 401). Check TMDB_API_KEY in .env, then restart the server.");
        }
        if (attempt >= maxAttempts || !isRetryable(error)) throw error;
        const backoff = baseDelayMs * 3 ** (attempt - 1) * (0.75 + random() * 0.5);
        const retryAfter = statusOf(error) === 429 ? retryAfterMs(error) : null;
        await sleep(retryAfter === null ? backoff : Math.min(retryAfter, maxRetryAfterMs));
      }
    }
  };
}
