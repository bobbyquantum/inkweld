import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  acceptOlderProtocol,
  checkProtocolMarker,
  PROTOCOL_MARKER_KEY,
  watchProtocolMarker,
} from './protocol-marker';

const marker = () => localStorage.getItem(PROTOCOL_MARKER_KEY);

/** What this window gets when another one changes the storage. */
function storageEvent(key: string | null): void {
  globalThis.dispatchEvent(new StorageEvent('storage', { key }));
}

describe('protocol marker', () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    localStorage.removeItem(PROTOCOL_MARKER_KEY);
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.restoreAllMocks();
    localStorage.removeItem(PROTOCOL_MARKER_KEY);
  });

  it('is raised by a newer build and stops an older one', () => {
    expect(checkProtocolMarker(1)).toBe(false);
    expect(marker()).toBeNull();

    expect(checkProtocolMarker(2)).toBe(false);
    expect(marker()).toBe('2');

    expect(checkProtocolMarker(1)).toBe(true);
    expect(marker()).toBe('2');
    expect(checkProtocolMarker(2)).toBe(false);
  });

  it.each(['', 'abc', '-3', '1.5'])('reads "%s" as protocol 1', value => {
    localStorage.setItem(PROTOCOL_MARKER_KEY, value);
    expect(checkProtocolMarker(1)).toBe(false);
  });

  it('lets the app start when the browser blocks storage', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    try {
      expect(checkProtocolMarker(2)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lets an older build go on once the user accepted it, until a newer one starts', () => {
    checkProtocolMarker(2);
    acceptOlderProtocol(1);
    expect(checkProtocolMarker(1)).toBe(false);

    checkProtocolMarker(2);
    expect(checkProtocolMarker(1)).toBe(true);
  });

  it('tells a running window once when a newer build starts elsewhere', () => {
    const onNewer = vi.fn();
    stop = watchProtocolMarker(onNewer, 1);

    storageEvent(PROTOCOL_MARKER_KEY);
    localStorage.setItem(PROTOCOL_MARKER_KEY, '2');
    storageEvent('something-else');
    expect(onNewer).not.toHaveBeenCalled();

    storageEvent(PROTOCOL_MARKER_KEY);
    storageEvent(PROTOCOL_MARKER_KEY);
    expect(onNewer).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['pageshow', () => globalThis.dispatchEvent(new Event('pageshow'))],
    ['focus', () => globalThis.dispatchEvent(new Event('focus'))],
    [
      'visibilitychange',
      () => document.dispatchEvent(new Event('visibilitychange')),
    ],
  ])('checks again on %s, in case it missed the event', (_name, dispatch) => {
    const onNewer = vi.fn();
    stop = watchProtocolMarker(onNewer, 1);
    localStorage.setItem(PROTOCOL_MARKER_KEY, '2');
    dispatch();
    expect(onNewer).toHaveBeenCalledTimes(1);
  });

  it('is raised again by a newer build that is still open', () => {
    const onNewer = vi.fn();
    checkProtocolMarker(2);
    stop = watchProtocolMarker(onNewer, 2);

    acceptOlderProtocol(1);
    storageEvent(PROTOCOL_MARKER_KEY);
    expect(marker()).toBe('2');

    localStorage.removeItem(PROTOCOL_MARKER_KEY);
    storageEvent(null);
    expect(marker()).toBe('2');
    expect(onNewer).not.toHaveBeenCalled();
  });

  it('stops watching', () => {
    const onNewer = vi.fn();
    watchProtocolMarker(onNewer, 1)();
    localStorage.setItem(PROTOCOL_MARKER_KEY, '2');
    storageEvent(PROTOCOL_MARKER_KEY);
    expect(onNewer).not.toHaveBeenCalled();
  });
});
