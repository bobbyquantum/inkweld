import {
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '@models/project-archive';
import { describe, expect, it } from 'vitest';

import { isStorageFull } from './storage-full';

describe('isStorageFull', () => {
  const full = new DOMException('No room', 'QuotaExceededError');

  it('knows the error of the browser, and those that were made of it', () => {
    expect(isStorageFull(full)).toBe(true);
    expect(isStorageFull(new Error('Copy failed', { cause: full }))).toBe(true);
    expect(
      isStorageFull(
        new ProjectArchiveError(
          ProjectArchiveErrorType.StorageError,
          'Import failed',
          new Error('Copy failed', { cause: full })
        )
      )
    ).toBe(true);
  });

  it.each([undefined, null, 'QuotaExceededError', {}, new Error('Offline')])(
    'says no to %s',
    error => {
      expect(isStorageFull(error)).toBe(false);
    }
  );
});
