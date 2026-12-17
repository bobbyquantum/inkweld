import { createDecoder, readVarUint, readVarUint8Array } from 'lib0/decoding';
import * as Y from 'yjs';
import { Y_MESSAGE_SYNC, Y_SYNC_STEP_1, Y_SYNC_UPDATE } from './yjs-document-utils';

/** Sync sub-type of a state reply (`y-protocols/sync` messageYjsSyncStep2). */
const Y_SYNC_STEP_2 = 1;

/**
 * Replay one persisted update row (a Yjs wire frame) onto `doc`.
 *
 * Rows hold the frames the shared doc's notify stream produced: a varuint
 * message type (`0` = sync), a sync sub-type and the update. Only sync step 2
 * and update frames change the document. A step 1 (a state-vector request) or
 * a non-sync frame has nothing to apply and is ignored.
 *
 * Throws when the frame itself cannot be decoded, which `loadAndReplay`
 * treats as a corrupted row and purges.
 *
 * When the frame decodes but Yjs refuses the update, the error goes to
 * `onApplyError` and nothing is thrown, so the row stays in storage. That is
 * how rows replayed through y-durableobjects 1.x behaved (`readSyncMessage`
 * caught and logged the error). y-durableobjects 2.x `WSSharedDoc.update()`
 * throws instead, which would have purged such rows on load.
 */
export function applyPersistedFrame(
  doc: Y.Doc,
  frame: Uint8Array,
  onApplyError: (error: unknown) => void
): void {
  const decoder = createDecoder(frame);
  if (readVarUint(decoder) !== Y_MESSAGE_SYNC) return;
  const syncType = readVarUint(decoder);
  const payload = readVarUint8Array(decoder);
  switch (syncType) {
    case Y_SYNC_STEP_1:
      return;
    case Y_SYNC_STEP_2:
    case Y_SYNC_UPDATE:
      try {
        Y.applyUpdate(doc, payload);
      } catch (error) {
        onApplyError(error);
      }
      return;
    default:
      throw new Error(`Unknown sync message type: ${syncType}`);
  }
}
