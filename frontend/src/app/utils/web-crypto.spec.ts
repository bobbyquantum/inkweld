import { describe, expect, it } from 'vitest';

import { ensureRandomUuid, formatUuid, toHex } from './web-crypto';

const VERSION_4 =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

/** What `crypto` is on a page opened over plain http. */
function insecureCrypto(): Crypto {
  return {
    getRandomValues: (array: Uint8Array<ArrayBuffer>) =>
      crypto.getRandomValues(array),
  } as unknown as Crypto;
}

describe('web-crypto', () => {
  describe('ensureRandomUuid', () => {
    it('makes version 4 UUIDs where the browser has no randomUUID', () => {
      const target = insecureCrypto();
      ensureRandomUuid(target);

      const ids = Array.from({ length: 50 }, () => target.randomUUID());

      for (const id of ids) expect(id).toMatch(VERSION_4);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("keeps the browser's own", () => {
      const target = insecureCrypto();
      const own = () => '0-0-0-0-0' as const;
      target.randomUUID = own;
      ensureRandomUuid(target);
      expect(target.randomUUID).toBe(own);
    });
  });

  it('writes bytes as a UUID and as hex digits', () => {
    const bytes = Uint8Array.from({ length: 16 }, (_, i) => i);
    expect(toHex(bytes)).toBe('000102030405060708090a0b0c0d0e0f');
    expect(formatUuid(bytes)).toBe('00010203-0405-0607-0809-0a0b0c0d0e0f');
  });
});
