/** How the names of the snapshots begin that the app takes by itself. */
export const AUTO_SNAPSHOT_NAME_PREFIX = 'Auto-save —';

/** Whether a snapshot is named like those. Anyone can type such a name. */
export function isAutoSnapshotName(name: string): boolean {
  return name.startsWith(AUTO_SNAPSHOT_NAME_PREFIX);
}
