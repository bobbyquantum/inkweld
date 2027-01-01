import { describe, expect, it } from 'vitest';

import {
  AUTO_SNAPSHOT_NAME_PREFIX,
  isAutoSnapshotName,
} from './auto-snapshot-name';

describe('isAutoSnapshotName', () => {
  it.each([
    // Stored like this in everybody's projects
    ['Auto-save — Chapter 1 — Jan 1, 2025', true],
    ['My manual save', false],
    [`Copy of ${AUTO_SNAPSHOT_NAME_PREFIX} Chapter 1`, false],
  ])('%s: %s', (name, expected) => {
    expect(isAutoSnapshotName(name)).toBe(expected);
  });
});
