import { type WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

/** y-websocket's type for the messages of the sync protocol. */
const MESSAGE_SYNC = 0;

/** Sync protocol: the message that answers a request for content. */
const SYNC_STEP_2 = 1;

/** Sync step 1 with an empty state vector: a request for everything. */
const REQUEST_EVERYTHING = Uint8Array.of(MESSAGE_SYNC, 0, 1, 0);

/** Whether `copy` has all of `doc`: every insertion and every deletion. */
function containsAll(copy: Y.Doc, doc: Y.Doc): boolean {
  const theirs = Y.snapshot(copy);
  const ours = Y.snapshot(doc);
  for (const [client, clock] of ours.sv) {
    if ((theirs.sv.get(client) ?? 0) < clock) return false;
  }
  return Y.equalDeleteSets(theirs.ds, Y.mergeDeleteSets([theirs.ds, ours.ds]));
}

/**
 * Whether the server holds everything that is in a synced provider's document.
 *
 * The finished handshake doesn't say so: the server drops a viewer's changes
 * and messages over its limits without a word, and what was just sent may
 * still be on its way. This asks for the server's whole copy, on the same
 * socket and so behind everything sent on it, and compares: the answer is what
 * another device would get.
 */
export function serverHoldsDocument(
  provider: WebsocketProvider,
  timeoutMs: number
): Promise<boolean> {
  const readSyncMessage = provider.messageHandlers[MESSAGE_SYNC];
  const copy = new Y.Doc();

  return new Promise((resolve, reject) => {
    const settle = (result: boolean | Error) => {
      clearTimeout(timeout);
      provider.off('connection-close', onClose);
      provider.messageHandlers[MESSAGE_SYNC] = readSyncMessage;
      copy.destroy();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const onClose = () =>
      settle(new Error('Connection closed before the server sent its copy'));
    const timeout = setTimeout(
      () => settle(new Error('The server did not send its copy in time')),
      timeoutMs
    );

    provider.messageHandlers[MESSAGE_SYNC] = (
      encoder,
      decoder,
      target,
      fromServer,
      type
    ) => {
      // Other tabs send content as well, but not through the socket.
      if (!fromServer || decoder.arr[decoder.pos] !== SYNC_STEP_2) {
        readSyncMessage(encoder, decoder, target, fromServer, type);
        return;
      }
      const reader = { doc: copy } as WebsocketProvider;
      readSyncMessage(encoder, decoder, reader, false, type);
      settle(containsAll(copy, provider.doc));
    };
    provider.on('connection-close', onClose);

    if (provider.ws) provider.ws.send(REQUEST_EVERYTHING);
    else onClose();
  });
}

/**
 * Whether two copies are of different documents. Copies of the same one always
 * share the edits it began with, so without any in common the server's is from
 * another project that got the same address. An empty copy tells nothing.
 */
export function areUnrelated(one: Y.Doc, other: Y.Doc): boolean {
  const { clients } = one.store;
  const others = [...other.store.clients.keys()];
  return (
    clients.size > 0 &&
    others.length > 0 &&
    !others.some(client => clients.has(client))
  );
}
