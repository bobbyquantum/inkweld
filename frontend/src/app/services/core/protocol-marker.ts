import { CLIENT_PROTOCOL_VERSION } from './sync-protocol';

/**
 * The newest sync protocol that has run in this browser, as a plain number.
 * No key means 1. Every profile shares it, as they share the origin's storage.
 *
 * All windows of a browser open the same IndexedDB databases, whatever build
 * they run. A window still on an older build deletes what it doesn't know
 * from a chapter just by showing it, so it has to stop once a build with a
 * newer protocol has started (`start-app.ts`).
 */
export const PROTOCOL_MARKER_KEY = 'inkweld-newest-sync-protocol';

function readMarker(): number {
  try {
    const value = localStorage.getItem(PROTOCOL_MARKER_KEY) ?? '';
    return /^\d+$/.test(value) ? Number.parseInt(value, 10) : 1;
  } catch {
    // Storage is blocked: nothing is shared with other windows either.
    return 1;
  }
}

function writeMarker(protocol: number): void {
  try {
    localStorage.setItem(PROTOCOL_MARKER_KEY, String(protocol));
  } catch (error) {
    console.warn('[ProtocolMarker] Could not store the sync protocol', error);
  }
}

/**
 * Raise the marker to this build's protocol, never lower it. Must run before
 * anything opens a document, so that older windows have stopped by then.
 *
 * @returns Whether a build with a newer protocol has run in this browser.
 */
export function checkProtocolMarker(
  protocol: number = CLIENT_PROTOCOL_VERSION
): boolean {
  const newest = readMarker();
  if (newest < protocol) writeMarker(protocol);
  return newest > protocol;
}

/**
 * Lower the marker to this build's protocol: the user chose to go on with an
 * installation that was put back to an older version. A newer build that is
 * still open, or starts later, raises it again.
 */
export function acceptOlderProtocol(
  protocol: number = CLIENT_PROTOCOL_VERSION
): void {
  writeMarker(protocol);
}

/**
 * Call `onNewer` once, as soon as a build with a newer protocol has started in
 * another window. Returning to the window checks too, because one kept in the
 * back/forward cache gets no storage events.
 *
 * @returns The function that stops watching.
 */
export function watchProtocolMarker(
  onNewer: () => void,
  protocol: number = CLIENT_PROTOCOL_VERSION
): () => void {
  const stop = (): void => {
    globalThis.removeEventListener('storage', onStorage);
    globalThis.removeEventListener('pageshow', check);
    globalThis.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  };
  const check = (): void => {
    if (!checkProtocolMarker(protocol)) return;
    stop();
    onNewer();
  };
  const onStorage = (event: StorageEvent): void => {
    // The key is null when another window cleared the whole storage.
    if (event.key === PROTOCOL_MARKER_KEY || event.key === null) check();
  };
  globalThis.addEventListener('storage', onStorage);
  globalThis.addEventListener('pageshow', check);
  globalThis.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  return stop;
}
