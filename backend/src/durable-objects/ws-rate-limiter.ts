/**
 * Limit on how often one document is opened over a WebSocket.
 *
 * Server-side immunity against reconnect storms: an old, buggy or malicious
 * client that reconnects every 100 ms makes the Durable Object re-load the
 * document from storage and re-run the auth DB queries each time. Extracted as
 * a pure helper so the logic is unit-testable without a DO runtime.
 *
 * Design: a token bucket. `burst` connections are allowed at once, then one
 * more every `refillMs`. Each account has a budget of its own per document, so
 * that one client can't keep the others out.
 */
export interface WsRateLimit {
  burst: number;
  refillMs: number;
}

/** What is left of a budget at a point in time (ms). */
export interface WsRateBudget {
  left: number;
  at: number;
}

/**
 * For an account. The app opens the tree of a new project three times within a
 * second (to compare, to send and to show it), and the person's other tabs and
 * devices add to that.
 */
export const ACCOUNT_WS_LIMIT: WsRateLimit = { burst: 10, refillMs: 5_000 };

/**
 * For everybody who reads a public project without an account: they share one
 * budget, and a link that is passed on brings many at a time.
 */
export const PUBLIC_WS_LIMIT: WsRateLimit = { burst: 60, refillMs: 250 };

/**
 * Decide whether another connection may open the document that `key` stands
 * for, and take it off the budget if so.
 */
export function checkWsRateLimit(
  budgets: Map<string, WsRateBudget>,
  key: string,
  now: number,
  { burst, refillMs }: WsRateLimit
): { allowed: true } | { allowed: false; retryAfterMs: number } {
  const { left, at } = budgets.get(key) ?? { left: burst, at: now };
  const available = Math.min(burst, left + (now - at) / refillMs);
  if (available < 1) {
    return { allowed: false, retryAfterMs: Math.ceil((1 - available) * refillMs) };
  }
  budgets.set(key, { left: available - 1, at: now });
  return { allowed: true };
}
