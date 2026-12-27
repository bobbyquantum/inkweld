import { afterEach, describe, expect, it, vi } from 'vitest';

import { withLock } from './with-lock';

describe('withLock', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks');
  });

  const setLocks = (value: unknown) =>
    Object.defineProperty(navigator, 'locks', { value, configurable: true });

  it('runs under the lock that other windows see', async () => {
    const request = vi.fn((_name: string, run: () => Promise<unknown>) =>
      run()
    );
    setLocks({ request });

    await expect(withLock('a', () => Promise.resolve(1))).resolves.toBe(1);
    expect(request).toHaveBeenCalledWith('a', expect.any(Function));
  });

  it('runs straight away where the browser has no locks', async () => {
    setLocks(undefined);

    await expect(withLock('a', () => Promise.resolve(1))).resolves.toBe(1);
  });
});
