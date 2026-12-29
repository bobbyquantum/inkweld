import { afterEach, describe, expect, it, vi } from 'vitest';

import { isStorageBlocked } from './storage-access';

describe('isStorageBlocked', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is false in a browser that stores', () => {
    expect(isStorageBlocked()).toBe(false);
  });

  it('is true once reading alone is refused', () => {
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError');
    });
    expect(isStorageBlocked()).toBe(true);
  });

  it('is true where there is no storage at all', () => {
    vi.spyOn(globalThis, 'localStorage', 'get').mockReturnValue(
      null as unknown as Storage
    );
    expect(isStorageBlocked()).toBe(true);
  });
});
