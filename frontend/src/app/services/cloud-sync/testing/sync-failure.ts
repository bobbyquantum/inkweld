import { type SyncFailure, type SyncPart } from '../cloud-sync-failures';
import { RemoteFileError } from '../remote-store.interface';

/** Something that a full storage didn't take */
export function syncFailure(
  kind: SyncPart['kind'],
  overrides: Partial<SyncFailure> = {}
): SyncFailure {
  const error = new RemoteFileError('/x', 'storageFull');
  return { path: '/x', kind, error, isUpload: true, ...overrides };
}
