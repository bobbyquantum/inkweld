import { type TranslocoService } from '@jsverse/transloco';

import { describeMissing } from '../sync/describe-missing';
import { NoFreeAddressError } from './project-origin';
import { RemoteConflictError, RemoteFileError } from './remote-store.interface';

/** What a sync tries on its own, and goes on without if it fails */
export interface SyncPart {
  /** The remote file it is about, or any other name that stays the same */
  path: string;
  kind:
    | 'wholeProject'
    | 'tree'
    | 'text'
    | 'details'
    | 'cover'
    | 'file'
    | 'allFiles'
    | 'snapshot'
    | 'allSnapshots'
    /** The manifest, which is about all projects */
    | 'projectList';
  /** The title of a text, or the name of a file */
  name?: string;
  /** It only fetches what this device doesn't have */
  isDownload?: boolean;
}

export interface SyncFailure extends SyncPart {
  error: unknown;
  /** Only the upload failed: this device has everything that the storage has */
  isUpload: boolean;
}

/** The key under which {@link SyncFailures} holds what is about all projects */
export const PROJECT_LIST_KEY = '';

/** Failures by project key */
export type SyncFailures = ReadonlyMap<string, readonly SyncFailure[]>;

/** How many projects a message names */
const MAX_PROJECTS = 3;

/** How many reasons a message names */
const MAX_REASONS = 3;

const PROBLEM_TEXTS = 'settings.connectionTab.cloudProblems';

/** Whether something that this device holds may be missing in the storage */
export function isUnsent(failure: SyncFailure): boolean {
  return !failure.isDownload;
}

/** The names of what failed. Files without a name are counted. */
export function nameFailures(
  transloco: TranslocoService,
  failures: readonly SyncFailure[]
): string[] {
  const text = (key: string, count?: number): string =>
    transloco.translate(`dialogs.projectUpload.${key}`, { count });
  const count = (kind: SyncPart['kind']): number =>
    failures.filter(failure => failure.kind === kind && !failure.name).length;

  const names = failures.flatMap(({ kind, name }) => {
    if (name) return [name];
    return ['file', 'snapshot', 'projectList'].includes(kind)
      ? []
      : [text(kind)];
  });
  const files = count('file');
  const snapshots = count('snapshot');
  return [
    ...names,
    ...(files > 0 ? [text('files', files)] : []),
    ...(snapshots > 0 ? [text('snapshots', snapshots)] : []),
  ];
}

/** Why one file or a whole sync failed */
export function explainSyncError(
  transloco: TranslocoService,
  error: unknown
): string {
  if (error instanceof RemoteFileError) {
    return transloco.translate(`${PROBLEM_TEXTS}.${error.problem}`);
  }
  if (error instanceof RemoteConflictError) {
    return transloco.translate(`${PROBLEM_TEXTS}.keepsChanging`);
  }
  if (error instanceof NoFreeAddressError) {
    return transloco.translate(`${PROBLEM_TEXTS}.noFreeAddress`);
  }
  return error instanceof Error ? error.message : String(error);
}

/** What a sync went on without, by reason. Null if it was nothing. */
export function describeFailures(
  transloco: TranslocoService,
  failures: SyncFailures,
  titleOf: (projectKey: string) => string
): string | null {
  const byReason = new Map<string, Map<string, SyncFailure[]>>();
  for (const [key, ofProject] of failures) {
    for (const failure of ofProject) {
      const reason = explainSyncError(transloco, failure.error);
      const alike = byReason.get(reason) ?? new Map<string, SyncFailure[]>();
      alike.set(key, [...(alike.get(key) ?? []), failure]);
      byReason.set(reason, alike);
    }
  }
  if (byReason.size === 0) return null;
  return [...byReason]
    .slice(0, MAX_REASONS)
    .map(([reason, alike]) => describeAlike(transloco, reason, alike, titleOf))
    .concat(byReason.size > MAX_REASONS ? ['…'] : [])
    .join(' ');
}

/** What failed for the same reason, and the reason */
function describeAlike(
  transloco: TranslocoService,
  reason: string,
  failures: SyncFailures,
  titleOf: (projectKey: string) => string
): string {
  const projects = [...failures.keys()].filter(key => key !== PROJECT_LIST_KEY);
  return [
    ...projects.slice(0, MAX_PROJECTS).map(key => {
      const names = nameFailures(transloco, failures.get(key) ?? []);
      return `${describeMissing(transloco, titleOf(key), names)}.`;
    }),
    ...(projects.length > MAX_PROJECTS ? ['…'] : []),
    reason,
  ].join(' ');
}
