/**
 * Server actions return their outcome instead of throwing: in production,
 * Next.js replaces the message of an error thrown from a server action with a
 * generic one, so the reason would never reach the screen.
 */
export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string };

/** A failure whose message is written for the user and is safe to show. */
export class ActionError extends Error {}

export const GENERIC_ACTION_ERROR = "Couldn’t save the change. Please retry.";
export const UNREACHABLE_ERROR = "Couldn’t reach the app. Check your connection and retry.";

function knownDatabaseError(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "P2025") return "This title is no longer in your library. Refresh the page.";
  if (code === "P2002") return "That TMDB title is already in your library.";
  return null;
}

/**
 * Runs an action body. `ActionError`s become `{ ok: false }` with their
 * message; anything else is logged on the server and reported generically.
 */
export async function runAction<T>(name: string, body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await body() };
  } catch (error) {
    if (error instanceof ActionError) return { ok: false, error: error.message };
    console.error(`Action ${name} failed:`, error);
    return { ok: false, error: knownDatabaseError(error) ?? GENERIC_ACTION_ERROR };
  }
}

/** Unwraps a result on the client, throwing an `ActionError` with its message on failure. */
export function unwrap<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new ActionError(result.error);
  return result.data;
}

/** The message to show for an error caught around a server action call. */
export function errorMessage(error: unknown): string {
  // Anything else is a network or framework failure: the request never got an answer.
  return error instanceof ActionError ? error.message : UNREACHABLE_ERROR;
}
