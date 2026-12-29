/**
 * Browsers leave `crypto.randomUUID` and `crypto.subtle` out on pages that
 * were opened over plain http under any name but localhost. Many home servers
 * are opened like that: http://192.168.1.20:8333, or Home Assistant at
 * http://homeassistant.local:8123.
 */

type Uuid = ReturnType<Crypto['randomUUID']>;

/** Bytes as lowercase hex digits. */
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 16 bytes in the written form of a UUID. */
export function formatUuid(bytes: Uint8Array): Uuid {
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Give `target` a `randomUUID` if the browser left it out, so that everything
 * that makes ids can go on using it. Called once, before the app starts.
 */
export function ensureRandomUuid(target: Crypto = globalThis.crypto): void {
  if (typeof target.randomUUID === 'function') return;
  Object.defineProperty(target, 'randomUUID', {
    configurable: true,
    writable: true,
    value: (): Uuid => {
      const bytes = target.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
      bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant of RFC 9562
      return formatUuid(bytes);
    },
  });
}
