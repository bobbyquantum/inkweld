import { describe, it, expect } from 'bun:test';
import {
  ACCOUNT_WS_LIMIT,
  checkWsRateLimit,
  PUBLIC_WS_LIMIT,
  type WsRateBudget,
} from '../src/durable-objects/ws-rate-limiter';

describe('checkWsRateLimit', () => {
  const { burst, refillMs } = ACCOUNT_WS_LIMIT;

  /** Opens `key` every `everyMs` and returns how many of them are allowed. */
  const open = (
    budgets: Map<string, WsRateBudget>,
    key: string,
    count: number,
    everyMs = 100,
    limit = ACCOUNT_WS_LIMIT
  ) =>
    Array.from({ length: count }, (_, i) =>
      checkWsRateLimit(budgets, key, i * everyMs, limit)
    ).filter(({ allowed }) => allowed).length;

  it('allows what two devices need for a new project', () => {
    // One creates it (three connections), the other downloads and opens it.
    expect(open(new Map(), 'elements|anna', 5)).toBe(5);
  });

  it('throttles a reconnect storm to one connection per cooldown', () => {
    const budgets = new Map<string, WsRateBudget>();

    // A minute of reconnects, every 100 ms
    const allowed = open(budgets, 'doc|anna', 600);

    expect(allowed).toBeGreaterThanOrEqual(burst);
    expect(allowed).toBeLessThanOrEqual(burst + 60_000 / refillMs);
  });

  it('says how long to wait, and allows one connection after that', () => {
    const budgets = new Map<string, WsRateBudget>();
    expect(open(budgets, 'doc|anna', burst, 0)).toBe(burst);

    const refused = checkWsRateLimit(budgets, 'doc|anna', 1_000, ACCOUNT_WS_LIMIT);

    expect(refused).toEqual({ allowed: false, retryAfterMs: refillMs - 1_000 });
    expect(checkWsRateLimit(budgets, 'doc|anna', refillMs, ACCOUNT_WS_LIMIT).allowed).toBe(true);
    expect(checkWsRateLimit(budgets, 'doc|anna', refillMs + 1, ACCOUNT_WS_LIMIT).allowed).toBe(
      false
    );
  });

  it('gives the whole budget back after a pause, and not more', () => {
    const budgets = new Map<string, WsRateBudget>();
    open(budgets, 'doc|anna', burst, 0);

    const later = Array.from({ length: burst + 1 }, () =>
      checkWsRateLimit(budgets, 'doc|anna', 3_600_000, ACCOUNT_WS_LIMIT)
    );

    expect(later.filter(({ allowed }) => allowed)).toHaveLength(burst);
  });

  it('counts each account and each document apart', () => {
    const budgets = new Map<string, WsRateBudget>();
    open(budgets, 'doc-a|anna', 100);

    expect(open(budgets, 'doc-a|beth', burst)).toBe(burst);
    expect(open(budgets, 'doc-b|anna', burst)).toBe(burst);
  });

  it('lets a crowd of readers into a public project', () => {
    expect(open(new Map(), 'doc|public', 50, 40, PUBLIC_WS_LIMIT)).toBe(50);
  });
});
