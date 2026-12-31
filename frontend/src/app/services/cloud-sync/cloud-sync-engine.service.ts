import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { firstResultSequential, forEachSequential } from '@inkweld/async';
import { type Project } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import {
  CLOUD_MANIFEST_PATH,
  type CloudManifest,
  type CloudManifestProject,
  createCloudManifest,
  manifestsEquivalent,
  mergeCloudManifests,
  mergeManifestProjects,
  parseCloudManifest,
  sameUsername,
  upsertManifestProject,
  withManifestProfile,
} from '@models/cloud-manifest';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { isAside } from '@services/local/copy-plan';
import { LocalProjectService } from '@services/local/local-project.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import type * as Y from 'yjs';

import { reportSyncVersionMismatch } from '../core/sync-protocol';
import { type CloudCopiesService } from './cloud-copies.service';
import {
  CLOUD_SYNC_ORIGIN,
  CloudProjectMirrorService,
  type ProjectSyncSummary,
} from './cloud-project-mirror.service';
import { CloudSyncAttemptsService } from './cloud-sync-attempts.service';
import { CloudSyncConnectService } from './cloud-sync-connect.service';
import {
  describeFailures,
  explainSyncError,
  isUnsent,
  PROJECT_LIST_KEY,
  type SyncFailure,
  type SyncFailures,
  type SyncPart,
} from './cloud-sync-failures';
import {
  CLOUD_PROJECTS_ROOT,
  mediaPath,
  projectJsonPath,
  projectKeyFromDocId,
  projectKeyOf,
  splitProjectKey,
} from './cloud-sync-layout';
import {
  CloudSyncProtocolError,
  ensureCloudSyncProtocol,
} from './cloud-sync-protocol';
import { GoogleDriveAuthService } from './google-drive/google-drive-auth.service';
import { ADOPTED_ID_PREFIX, OtherProjectError } from './project-origin';
import {
  RemoteAuthError,
  RemoteConflictError,
  RemoteFileError,
  type RemoteFileInfo,
  RemoteFileNotFoundError,
  RemoteRateLimitError,
  RemoteReauthRequiredError,
  type RemoteStore,
} from './remote-store.interface';
import { YDocAccessService } from './ydoc-access.service';

export type CloudSyncStatus =
  | 'disabled' // not in cloud mode
  | 'disconnected' // cloud mode but no usable credentials
  | 'idle' // nothing has run yet
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'paused' // sign-in needs renewing by the user; edits wait locally
  | 'outdated' // a newer sync protocol wrote the folder; update the app
  | 'error'; // of the whole sync, or see `failures`

/** The outcome of one project's sync */
export interface CloudSyncResult {
  /** Whether the storage has the project now, apart from `failures` */
  isDone: boolean;
  /** What it went on without */
  failures: readonly SyncFailure[];
}

/** Quiet period after the last local edit before a project is synced */
const EDIT_DEBOUNCE_MS = 4000;
/** Full pass cadence while the tab is visible */
const PERIODIC_MS = 60_000;
/** Ignore a full-pass request if one finished this recently */
const MIN_FULL_PASS_GAP_MS = 10_000;

/** Another profile became active while this page still syncs the old one */
class ProfileLeftError extends Error {}

/** The project that is being synced was deleted on this device */
class ProjectGoneError extends Error {}

/** A store that checks something before each request and before its answer is used */
function checkedStore(store: RemoteStore, check: () => void): RemoteStore {
  const checked = async <T>(request: () => Promise<T>): Promise<T> => {
    check();
    const answer = await request();
    check();
    return answer;
  };
  return {
    list: (path, options) => checked(() => store.list(path, options)),
    stat: path => checked(() => store.stat(path)),
    get: path => checked(() => store.get(path)),
    put: (path, content, options) =>
      checked(() => store.put(path, content, options)),
    delete: path => checked(() => store.delete(path)),
  };
}

function isStorageFull(error: unknown): boolean {
  return error instanceof RemoteFileError && error.problem === 'storageFull';
}

function noteFailures(
  all: Map<string, readonly SyncFailure[]>,
  key: string,
  failures: readonly SyncFailure[] = []
): void {
  if (failures.length > 0) all.set(key, failures);
  else all.delete(key);
}

/**
 * Of two entries with the same date the one in the cloud stays. A cover that is
 * set while a sync is running gets into the project after its new date did, so
 * its entry needs a later one.
 */
function datedAfter(
  existing: CloudManifestProject | undefined,
  entry: CloudManifestProject
): CloudManifestProject {
  const isSame =
    existing?.title === entry.title &&
    (existing.description ?? '') === (entry.description ?? '') &&
    (existing.coverMediaId ?? '') === (entry.coverMediaId ?? '');
  if (isSame || existing?.updatedAt !== entry.updatedAt) return entry;
  const updatedAt = new Date(Date.parse(entry.updatedAt) + 1).toISOString();
  return { ...entry, updatedAt };
}

/**
 * Whether the tree and the title are known. The project list keeps its entry
 * for a project where one of them couldn't be read.
 */
function isListable({ failures }: ProjectSyncSummary): boolean {
  return !failures.some(
    ({ kind, isUpload }) => !isUpload && (kind === 'tree' || kind === 'details')
  );
}

/** An entry that was changed after its deletion here stays as it is */
function withDeletions(
  manifest: CloudManifest,
  deletions: readonly CloudManifestProject[]
): CloudManifest {
  return deletions.reduce(
    (next, entry) => upsertManifestProject(next, entry),
    manifest
  );
}

/** Whether a pass has to leave a project out, and has noted why */
function isLeftOut(
  failures: ReadonlyMap<string, readonly SyncFailure[]>,
  key: string
): boolean {
  return !!failures.get(key)?.some(({ kind }) => kind === 'wholeProject');
}

/** Whether a deletion in the cloud also counts for the copy on this device */
function isDeletedElsewhere(
  local: { updatedDate: string },
  entry: CloudManifestProject | undefined
): boolean {
  return !!entry?.deletedAt && local.updatedDate <= entry.deletedAt;
}

/**
 * Drives Cloud Sync mode: decides *when* to sync and keeps the manifest
 * coherent, delegating the per-project work to {@link CloudProjectMirrorService}.
 *
 * Triggers: app start, project open, a few seconds after the last local edit
 * (documents, worldbuilding, elements doc of the open project) or a deletion,
 * window focus, coming back online, a periodic timer, and an explicit "sync
 * now".
 *
 * A full pass: go on with moves that were cut short, carry out deletions made
 * here, pull the manifest, adopt projects created elsewhere (as deactivated
 * cards with covers), apply deletions made elsewhere, then mirror every
 * activated project, then push the merged manifest with optimistic concurrency
 * on its version tag.
 *
 * Two projects are never mixed: a copy that isn't of the project at its address
 * in the cloud makes way for that one ({@link CloudCopiesService}).
 *
 * A single file that fails doesn't end a pass. The pass goes on without it, and
 * `failures` says what is missing.
 */
@Injectable({
  providedIn: 'root',
})
export class CloudSyncEngineService {
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly connect = inject(CloudSyncConnectService);
  private readonly mirror = inject(CloudProjectMirrorService);
  private readonly attempts = inject(CloudSyncAttemptsService);
  private readonly docs = inject(YDocAccessService);
  private readonly localProjects = inject(LocalProjectService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly activation = inject(ProjectActivationService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly projectState = inject(ProjectStateService);
  private readonly liveDocs = inject(LiveDocumentRegistryService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly logger = inject(LoggerService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly googleAuth = inject(GoogleDriveAuthService);
  private readonly transloco = inject(TranslocoService);

  readonly status = signal<CloudSyncStatus>('disabled');
  readonly lastSyncAt = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);
  /**
   * What the last sync of each project went on without. The status is 'error'
   * then too; if this is empty, the whole sync failed.
   */
  readonly failures = signal<SyncFailures>(new Map());
  /**
   * The folder was written by a newer sync protocol. Unlike `status`, which
   * network events change, it holds until a protocol check passes, so the UI
   * can keep explaining why nothing syncs.
   */
  readonly folderOutdated = signal(false);
  /** Projects with local edits waiting for the debounce */
  readonly pendingProjects = signal<ReadonlySet<string>>(new Set());

  readonly isActive = computed(
    () => this.status() !== 'disabled' && this.status() !== 'disconnected'
  );

  private store: RemoteStore | null = null;
  private configId: string | null = null;
  private initialized = false;
  private queue: Promise<unknown> = Promise.resolve();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private lastFullPassAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private elementsListener: { doc: Y.Doc; handler: () => void } | null = null;
  private manifestVersion = '';
  /** When the folder's sync protocol was last checked (0 = never). */
  private protocolCheckedAt = 0;

  /**
   * Start the engine. Safe to call more than once; does nothing outside
   * cloud mode. Called from app bootstrap after the user profile is loaded.
   */
  initialize(options: { runStartupPass?: boolean } = {}): void {
    if (this.initialized) return;
    this.initialized = true;

    if (this.setupService.getMode() !== 'cloud') {
      this.status.set('disabled');
      return;
    }
    const config = this.storageContext.getActiveConfig();
    if (!config?.cloudProvider || !this.connect.hasCredentials(config.id)) {
      this.status.set('disconnected');
      this.logger.warn(
        'CloudSync',
        'Cloud mode without credentials; sync is off'
      );
      return;
    }
    this.configId = config.id;
    this.store = checkedStore(
      this.connect.createStore(config.cloudProvider, config.id),
      () => this.stopIfProfileLeft()
    );
    this.status.set(navigator.onLine ? 'idle' : 'offline');

    this.wireTriggers();
    if (options.runStartupPass !== false) {
      void this.syncAll('startup');
    }
  }

  /**
   * Full pass now, ignoring the minimum gap. Used by the UI, always from a
   * click: while paused it opens the sign-in renewal popup instead (which a
   * browser only allows during a click), and the pass follows the renewal.
   */
  syncNow(): Promise<void> {
    if (this.status() === 'paused') {
      return this.googleAuth.renewWithPopup().then(() => undefined);
    }
    this.attempts.retryAll();
    return this.syncAll('manual', { force: true });
  }

  /** Sync one project as soon as the queue allows. Never rejects. */
  syncProject(projectKey: string): Promise<CloudSyncResult> {
    const notDone: CloudSyncResult = { isDone: false, failures: [] };
    return this.enqueue(async () => {
      // Only an app update or "Sync now" moves past an outdated folder.
      if (!this.store || this.status() === 'outdated') return notDone;
      const parts = splitProjectKey(projectKey);
      if (!parts) return notDone;
      this.status.set('syncing');
      try {
        if (Date.now() - this.protocolCheckedAt > PERIODIC_MS) {
          await this.checkProtocol(this.store);
        }
        // The folder may still be that of a deleted project with this address
        const failures = new Map(this.failures());
        failures.delete(projectKey);
        await this.finishMoves(failures);
        const deletions = await this.listLocalDeletions(projectKey);
        await this.applyLocalDeletions(this.store, deletions, failures);
        if (isLeftOut(failures, projectKey)) {
          this.markSynced(failures);
          return { ...notDone, failures: failures.get(projectKey) ?? [] };
        }
        const manifest = withDeletions(
          await this.readRemoteManifest(this.store),
          deletions
        );
        const summary = await this.syncOne(
          this.store,
          parts,
          manifest,
          failures
        );
        if (summary) {
          await this.updateManifest(this.store, manifest, [summary], failures);
          this.logger.info(
            'CloudSync',
            `Project ${projectKey}: ${summary.pushed} pushed, ${summary.pulled} pulled`
          );
        }
        this.markSynced(failures);
        return {
          // Without its entry in the list no other device finds the project
          isDone: !!summary && !failures.has(PROJECT_LIST_KEY),
          failures: summary?.failures ?? [],
        };
      } catch (error) {
        this.handleError(error);
        return notDone;
      }
    });
  }

  /** Record a local change; the project syncs after a quiet period */
  markDirty(projectKey: string): void {
    if (!this.store) return;
    const next = new Set(this.pendingProjects());
    next.add(projectKey);
    this.pendingProjects.set(next);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flushDirty();
    }, EDIT_DEBOUNCE_MS);
  }

  /** Push pending edits immediately (e.g. before the page hides) */
  async flushDirty(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const pending = [...this.pendingProjects()];
    if (pending.length === 0) return;
    this.pendingProjects.set(new Set());
    // Sequential: one remote project sync at a time.
    await forEachSequential(pending, async key => {
      const { isDone, failures } = await this.syncProject(key);
      const { username, slug } = splitProjectKey(key)!;
      const isSent = isDone && !failures.some(isUnsent);
      const isHere =
        !!this.localProjects.getProject(username, slug) &&
        this.activation.isActivated(key);
      // It still has to be sent when the page hides, if not by then
      if (!isSent && isHere) {
        this.pendingProjects.update(edited => new Set([...edited, key]));
      }
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Triggers
  // ───────────────────────────────────────────────────────────────────────────

  private wireTriggers(): void {
    const onOnline = (): void => {
      this.status.set('idle');
      void this.syncAll('online');
    };
    const onOffline = (): void => this.status.set('offline');
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void this.syncAll('focus');
      } else {
        void this.flushDirty();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    this.periodicTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.syncAll('periodic');
    }, PERIODIC_MS);

    const editSub = this.liveDocs.localEdit$.subscribe(docId => {
      const key = projectKeyFromDocId(docId);
      if (key) this.markDirty(key);
    });
    const wbSub = this.worldbuilding.localEdit$.subscribe(connectionKey => {
      const key = projectKeyFromDocId(connectionKey);
      if (key) this.markDirty(key);
    });
    const deletionSub = this.localProjects.deleted$.subscribe(key =>
      this.markDirty(key)
    );

    // Resume once a paused sign-in is renewed
    effect(
      () => {
        if (this.googleAuth.renewals() === 0) return;
        untracked(() => {
          if (this.status() === 'paused') {
            void this.syncAll('sign-in renewed', { force: true });
          }
        });
      },
      { injector: this.injector }
    );

    // Follow the open project: watch its elements doc and sync it on open.
    // initialize() runs outside an injection context, so pass the injector.
    effect(
      () => {
        const project = this.projectState.project();
        void this.followProject(project);
      },
      { injector: this.injector }
    );

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      if (this.periodicTimer) clearInterval(this.periodicTimer);
      if (this.retryTimer) clearTimeout(this.retryTimer);
      editSub.unsubscribe();
      wbSub.unsubscribe();
      deletionSub.unsubscribe();
      this.detachElementsListener();
    });
  }

  private async followProject(project: Project | undefined): Promise<void> {
    this.detachElementsListener();
    if (!project || !this.store) return;
    const key = projectKeyOf(project.username, project.slug);
    try {
      const doc = await this.localElements.getYjsDocument(
        project.username,
        project.slug
      );
      const handler = (_update: Uint8Array, origin: unknown): void => {
        if (origin !== CLOUD_SYNC_ORIGIN) this.markDirty(key);
      };
      doc.on('update', handler);
      this.elementsListener = {
        doc,
        handler: () => doc.off('update', handler),
      };
    } catch (error) {
      this.logger.warn(
        'CloudSync',
        `Could not watch elements doc for ${key}`,
        error
      );
    }
    void this.syncProject(key);
  }

  private detachElementsListener(): void {
    this.elementsListener?.handler();
    this.elementsListener = null;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Full pass
  // ───────────────────────────────────────────────────────────────────────────

  private syncAll(
    reason: string,
    options: { force?: boolean } = {}
  ): Promise<void> {
    return this.enqueue(async () => {
      if (!this.store) return;
      if (!navigator.onLine) {
        this.status.set('offline');
        return;
      }
      if (
        !options.force &&
        (this.status() === 'outdated' ||
          Date.now() - this.lastFullPassAt < MIN_FULL_PASS_GAP_MS)
      ) {
        return;
      }
      this.status.set('syncing');
      this.logger.debug('CloudSync', `Full pass (${reason})`);
      // What is edited from now on may come too late for this pass
      const pending = this.pendingProjects();
      this.pendingProjects.set(new Set());
      try {
        const failures = await this.runFullPass();
        this.lastFullPassAt = Date.now();
        this.markSynced(failures);
        const unsent = [...pending].filter(key =>
          failures.get(key)?.some(isUnsent)
        );
        this.pendingProjects.update(edited => new Set([...unsent, ...edited]));
      } catch (error) {
        this.pendingProjects.update(edited => new Set([...pending, ...edited]));
        this.handleError(error);
      }
    });
  }

  /**
   * The deletion records, the project list and the documents a sync works on
   * are those of the active profile, and that changes before the page loads
   * again. Going on then would carry one profile's deletions and texts into
   * another one with books at the same addresses, such as the Browser profile
   * that this Cloud Sync profile was copied from. So every request to the
   * cloud checks this first, and again before its answer is used.
   */
  private stopIfProfileLeft(): void {
    if (this.storageContext.getActiveConfig()?.id !== this.configId) {
      throw new ProfileLeftError();
    }
  }

  /** Returns what it went on without */
  private async runFullPass(): Promise<SyncFailures> {
    const store = this.store!;
    const failures = new Map<string, readonly SyncFailure[]>();
    // Before reading anything: an older build must not pull what a newer
    // protocol wrote (cloud-sync-protocol.ts).
    await this.checkProtocol(store);
    // At the start of the app no project would count as activated otherwise
    await this.activation.initialize();
    await this.finishMoves(failures);
    const known = new Set(
      this.localProjects.projects().map(p => projectKeyOf(p.username, p.slug))
    );
    const deletions = await this.listLocalDeletions();
    await this.applyLocalDeletions(store, deletions, failures);
    const listing = await store.list(CLOUD_PROJECTS_ROOT, { recursive: true });
    const files = this.mirror.indexFiles(listing);

    // After the files, so that it tells which of them were deleted since. It
    // lacks a deletion that couldn't be written yet.
    const manifest = withDeletions(
      await this.readRemoteManifest(store),
      deletions
    );
    await this.adoptRemoteEntries(store, manifest, files, known, failures);
    const reserved = await this.reserveAddresses(store, manifest, failures);
    const summaries = await this.mirrorActivatedProjects(
      store,
      reserved,
      files,
      failures
    );

    await this.updateManifest(store, reserved, summaries, failures);
    const pushed = summaries.reduce((n, s) => n + s.pushed, 0);
    const pulled = summaries.reduce((n, s) => n + s.pulled, 0);
    this.logger.info(
      'CloudSync',
      `Full pass complete: ${summaries.length} project(s), ${pushed} pushed, ${pulled} pulled`
    );
    return failures;
  }

  /**
   * Go on with copies whose move was cut short. Half of a project must not be
   * synced, neither where it was nor where it goes.
   *
   * @param failures - Gets the addresses of those that are still not complete
   */
  private async finishMoves(
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<void> {
    const unfinished = await this.projectCopies.finishMoves();
    this.stopIfProfileLeft();
    for (const [path, error] of unfinished) {
      if (isAside(path)) continue;
      failures.set(path, [
        { path, kind: 'wholeProject', error, isUpload: false },
      ]);
    }
  }

  /**
   * What was deleted on this device, as entries of the manifest.
   *
   * @param onlyKey - Leave the deletions of other projects to a full pass
   */
  private async listLocalDeletions(
    onlyKey?: string
  ): Promise<CloudManifestProject[]> {
    const tombstones = await this.projectSync.getAllTombstones();
    return tombstones.flatMap(({ projectKey, deletedAt }) => {
      const parts = splitProjectKey(projectKey);
      return parts && projectKey === (onlyKey ?? projectKey)
        ? [
            {
              key: projectKey,
              slug: parts.slug,
              title: '',
              createdAt: deletedAt,
              updatedAt: deletedAt,
              deletedAt,
            },
          ]
        : [];
    });
  }

  /**
   * Local deletions become remote tombstones and the remote folders go.
   *
   * The manifest comes first and the local record goes last. However early a
   * sync is cut short, the project then either still counts as deleted here,
   * and the next sync repeats all of it, or it is gone for every device.
   *
   * On a full storage the manifest can't be written before something is
   * deleted. Then the files go first, and the end of the pass writes it.
   *
   * @param failures - Gets the new projects whose folder still has the files of
   *   a deleted one, which would get into the new one
   */
  private async applyLocalDeletions(
    store: RemoteStore,
    deletions: readonly CloudManifestProject[],
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<void> {
    if (deletions.length === 0) return;

    let manifest = withDeletions(
      await this.readRemoteManifest(store),
      deletions
    );
    const refusal = await this.attempts.attempt(
      store,
      { path: CLOUD_MANIFEST_PATH, kind: 'projectList' },
      async () => {
        manifest = await this.writeManifest(store, manifest);
      }
    );
    const mayDelete = !refusal || isStorageFull(refusal.error);
    // Sequential: remote requests are rate limited.
    await forEachSequential(deletions, async ({ key }) => {
      const { username, slug } = splitProjectKey(key)!;
      // Not when it was changed on another device after it was deleted here
      const isDeleted = !!manifest.projects.find(p => p.key === key)?.deletedAt;
      const part: SyncPart = { path: key, kind: 'wholeProject' };
      let failure: SyncFailure | undefined;
      if (isDeleted && mayDelete) {
        failure = await this.attempts.attempt(store, part, () =>
          this.mirror.deleteRemoteProject(store, username, slug)
        );
      } else if (isDeleted && refusal) {
        failure = { ...refusal, ...part };
      }
      this.stopIfProfileLeft();
      // Only now: a new one can have been created while the files were deleted
      if (!this.localProjects.getProject(username, slug)) {
        // A sync that ran while it was deleted may have stored some of it again
        await this.localProjectData.removeDeleted(username, slug);
        this.stopIfProfileLeft();
      } else if (failure) {
        // The old files would get into the new project at this address
        failures.set(key, [failure]);
      }
      // The next sync tries again to do what is left
      if (!failure && !refusal) await this.projectSync.removeTombstone(key);
    });
  }

  /**
   * List this device's new projects in the manifest before their files are
   * uploaded, which can take minutes. A device that connects meanwhile then
   * sees that the addresses are taken, instead of mixing its own project with
   * the same address into this one.
   *
   * @param failures - Gets these projects if they can't be listed. The pass
   *   leaves them out, and goes on with those that are listed already.
   */
  private async reserveAddresses(
    store: RemoteStore,
    manifest: CloudManifest,
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<CloudManifest> {
    const listed = new Set(
      manifest.projects.filter(p => !p.deletedAt).map(p => p.key)
    );
    const reserved = this.localProjects
      .projects()
      .map(project => ({
        project,
        projectKey: projectKeyOf(project.username, project.slug),
      }))
      .filter(
        ({ projectKey }) =>
          !listed.has(projectKey) &&
          !isLeftOut(failures, projectKey) &&
          this.activation.isActivated(projectKey)
      )
      .map(({ project, projectKey }) => ({
        projectKey,
        title: project.title,
        // Just before the project's own date, so that the entry with the
        // cover, written after the upload, counts as the newer one
        updatedAt: new Date(
          (Date.parse(project.updatedDate) || Date.now()) - 1
        ).toISOString(),
        pushed: 0,
        pulled: 0,
        failures: [],
      }));
    if (reserved.length === 0) return manifest;
    const next = this.applySummaries(manifest, reserved);
    const refusal = await this.attempts.attempt(
      store,
      { path: CLOUD_MANIFEST_PATH, kind: 'projectList' },
      () => this.writeManifest(store, next)
    );
    if (!refusal) return next;
    for (const { projectKey } of reserved) {
      failures.set(projectKey, [
        { ...refusal, path: projectKey, kind: 'wholeProject' },
      ]);
    }
    return manifest;
  }

  /**
   * Adopt projects created elsewhere as cards; apply remote deletions.
   *
   * @param known - The projects that this device had when the pass began. One
   *   that is missing now was deleted since, and the next pass says so.
   * @param failures - Gets the covers that couldn't be fetched, and the projects
   *   that couldn't be stored here. Those that it has already are left out.
   */
  private async adoptRemoteEntries(
    store: RemoteStore,
    manifest: CloudManifest,
    files: Map<string, RemoteFileInfo>,
    known: ReadonlySet<string>,
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<void> {
    const me = this.storageContext.getActiveConfig()?.userProfile?.username;
    // Sequential: remote requests are rate limited and local state changes
    // as entries are adopted.
    await forEachSequential(manifest.projects, async entry => {
      // Removing a project makes no request that would check this
      this.stopIfProfileLeft();
      const parts = splitProjectKey(entry.key);
      if (!parts || isLeftOut(failures, entry.key)) return;
      const local = this.localProjects.getProject(parts.username, parts.slug);
      if (!local && known.has(entry.key)) return;
      // Several authors can share one account. New remote projects are only
      // adopted for this profile's own author; projects already on this
      // device keep following remote changes whoever wrote them.
      if (!local && me && !sameUsername(parts.username, me)) return;
      // Its project.json is uploaded last. Without it the address is only
      // reserved, and the device that has the project is still uploading.
      const jsonPath = projectJsonPath(parts.username, parts.slug);
      if (!local && !files.has(jsonPath)) return;
      const covers: (SyncFailure | undefined)[] = [];
      const failure = await this.attempts.attempt(
        store,
        { path: entry.key, kind: 'wholeProject', isDownload: true },
        async () =>
          covers.push(await this.adoptRemoteEntry(store, entry, parts, local))
      );
      const noted = failure ?? covers.at(0);
      if (noted) failures.set(entry.key, [noted]);
    });
  }

  /** One manifest entry: delete, adopt, and/or fetch its cover */
  private async adoptRemoteEntry(
    store: RemoteStore,
    entry: CloudManifestProject,
    parts: { username: string; slug: string },
    local: Project | null
  ): Promise<SyncFailure | undefined> {
    const { username, slug } = parts;
    if (entry.deletedAt) {
      if (local && isDeletedElsewhere(local, entry)) {
        await this.applyDeletion(local, entry.key, entry.deletedAt);
      }
      return undefined;
    }
    // A project that is on this device gets its title and cover from its files
    const isOnlyListed = !this.activation.isActivated(entry.key);
    if (!local || (isOnlyListed && entry.updatedAt > local.updatedDate)) {
      this.adoptRemoteProject(entry, parts, local);
    }
    const coverId = entry.coverMediaId;
    if (!coverId || !isOnlyListed) return undefined;
    const path = mediaPath(username, slug, coverId);
    return this.attempts.attempt(
      store,
      { path, kind: 'cover', isDownload: true },
      () => this.mirror.pullCover(store, username, slug, coverId)
    );
  }

  /**
   * Remove a project that was deleted on another device. One that was started
   * here and never synced can't be meant, only an earlier one at its address
   * that was deleted by a device whose clock is ahead. So it stays, and gets a
   * date with which it wins over the deletion.
   *
   * What never got into the cloud isn't removed without a question
   * ({@link CloudCopiesService.leave}).
   */
  private async applyDeletion(
    project: Project,
    key: string,
    deletedAt: string
  ): Promise<void> {
    const { username, slug } = project;
    const isNew =
      this.activation.isActivated(key) &&
      !project.id.startsWith(ADOPTED_ID_PREFIX) &&
      !(await this.mirror.isKnownToCloud(username, slug));
    // Another project can be at the address by now
    this.stopIfProfileLeft();
    const current = this.localProjects.getProject(username, slug);
    if (current?.id !== project.id || current.updatedDate > deletedAt) return;
    if (!this.activation.isActivated(key)) {
      await this.removeLocalProject(username, slug);
      return;
    }
    if (!isNew) {
      const copies = await this.cloudCopies();
      await copies.leave(current);
      return;
    }
    const updatedDate = new Date(Date.parse(deletedAt) + 1).toISOString();
    this.localProjects.importProjects([{ ...current, updatedDate }]);
  }

  /** List a project as the cloud has it, or bring its entry up to date */
  private adoptRemoteProject(
    entry: CloudManifestProject,
    parts: { username: string; slug: string },
    local: Project | null
  ): void {
    this.localProjects.importProjects([
      {
        id: local?.id ?? `${ADOPTED_ID_PREFIX}${crypto.randomUUID()}`,
        slug: parts.slug,
        username: parts.username,
        title: entry.title,
        description: entry.description ?? null,
        coverImage: entry.coverMediaId || null,
        createdDate: local?.createdDate ?? entry.createdAt,
        updatedDate: entry.updatedAt,
      },
    ]);
    this.logger.info('CloudSync', `Adopted project ${entry.key} from cloud`);
  }

  /** Mirror every activated project (new ones are activated where created) */
  private async mirrorActivatedProjects(
    store: RemoteStore,
    manifest: CloudManifest,
    files: Map<string, RemoteFileInfo>,
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<ProjectSyncSummary[]> {
    const summaries: ProjectSyncSummary[] = [];
    // Sequential: projects share the remote file listing and rate limit.
    await forEachSequential(this.localProjects.projects(), async project => {
      const key = projectKeyOf(project.username, project.slug);
      if (!this.activation.isActivated(key) || isLeftOut(failures, key)) return;
      const summary = await this.syncOne(
        store,
        project,
        manifest,
        failures,
        files
      );
      if (summary) summaries.push(summary);
    });
    return summaries;
  }

  /** Mirror one project, and note in `failures` what that went on without */
  private async syncOne(
    store: RemoteStore,
    { username, slug }: { username: string; slug: string },
    manifest: CloudManifest,
    failures: Map<string, readonly SyncFailure[]>,
    files?: Map<string, RemoteFileInfo>
  ): Promise<ProjectSyncSummary | undefined> {
    const key = projectKeyOf(username, slug);
    const summaries: (ProjectSyncSummary | undefined)[] = [];
    const failure = await this.attempts.attempt(
      store,
      { path: key, kind: 'wholeProject' },
      async () =>
        summaries.push(
          await this.mirrorProject(store, username, slug, manifest, files)
        )
    );
    const summary = summaries.at(0);
    noteFailures(failures, key, failure ? [failure] : summary?.failures);
    return summary;
  }

  /**
   * Mirror one project. Uploads nothing (more) and returns no summary when it
   * was deleted: on another device, or on this one before its turn or while it
   * is being mirrored. Its files and its entry in the manifest would bring it
   * back. Neither when the cloud has another project at its address.
   */
  private async mirrorProject(
    store: RemoteStore,
    username: string,
    slug: string,
    manifest: CloudManifest,
    files?: Map<string, RemoteFileInfo>
  ): Promise<ProjectSyncSummary | undefined> {
    const project = this.localProjects.getProject(username, slug);
    const key = projectKeyOf(username, slug);
    const entry = manifest.projects.find(p => p.key === key);
    if (
      !project ||
      !this.activation.isActivated(key) ||
      isDeletedElsewhere(project, entry) ||
      !(await this.closeRemoved(project))
    ) {
      return undefined;
    }

    const isGone = (): boolean => {
      // First, since another profile has another list
      this.stopIfProfileLeft();
      return this.localProjects.getProject(username, slug)?.id !== project.id;
    };
    try {
      const summary = await this.mirror.syncProject(
        checkedStore(store, () => {
          if (isGone()) throw new ProjectGoneError();
        }),
        username,
        slug,
        files,
        entry?.deletedAt ? undefined : entry?.createdAt
      );
      if (!isGone()) return summary;
    } catch (error) {
      if (error instanceof OtherProjectError && !isGone()) {
        await this.makeWay(store, project, manifest, files);
        return undefined;
      }
      // Its documents are closed when it is deleted, so any step may fail then.
      // A file that has gone since it was listed: deleted on another device.
      if (!isGone() && !(error instanceof RemoteFileNotFoundError)) throw error;
    }
    this.logger.info('CloudSync', `Project ${key} was deleted during a sync`);
    return undefined;
  }

  /**
   * Whether this window can sync a project. It can still have an earlier one
   * open that another window removed from the address: if it shows that one,
   * nothing is synced until the page is loaded again.
   */
  private async closeRemoved({ username, slug }: Project): Promise<boolean> {
    if (!this.docs.isRemoved(username, slug)) return true;
    const key = projectKeyOf(username, slug);
    if (this.projectState.openProjectKey() === key) return false;
    await this.localProjectData.close(username, slug);
    return true;
  }

  /**
   * The cloud has another project at the address of this one, which leaves it,
   * and the other one is listed there at once.
   */
  private async makeWay(
    store: RemoteStore,
    project: Project,
    manifest: CloudManifest,
    files?: Map<string, RemoteFileInfo>
  ): Promise<void> {
    const { username, slug } = project;
    const key = projectKeyOf(username, slug);
    this.logger.info('CloudSync', `The cloud has another project at ${key}`);
    const copies = await this.cloudCopies();
    const taken = new Set(manifest.projects.map(entry => entry.key));
    const newKey = await copies.makeWay(project, taken);
    this.stopIfProfileLeft();
    this.pendingProjects.update(
      pending => new Set([...pending].filter(other => other !== key))
    );
    if (newKey) this.markDirty(newKey);

    const entry = manifest.projects.find(other => other.key === key);
    if (!entry) return;
    // As in adoptRemoteEntries: without this file it's still being uploaded
    const jsonPath = projectJsonPath(username, slug);
    const isThere = files?.has(jsonPath) ?? !!(await store.stat(jsonPath));
    if (!isThere) return;
    // Another window may have made a project there meanwhile
    this.localProjects.reloadProjects();
    if (this.localProjects.getProject(username, slug)) return;
    await this.adoptRemoteEntry(store, entry, project, null);
  }

  /** Not injected: it's only needed when a project goes. */
  private async cloudCopies(): Promise<CloudCopiesService> {
    const { CloudCopiesService } = await import('./cloud-copies.service');
    return this.injector.get(CloudCopiesService);
  }

  private async removeLocalProject(
    username: string,
    slug: string
  ): Promise<void> {
    const key = projectKeyOf(username, slug);
    this.logger.info('CloudSync', `Removing project ${key} deleted elsewhere`);
    this.localProjects.deleteProject(username, slug, {
      createTombstone: false,
    });
    await this.localProjectData.removeDeleted(username, slug);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Manifest
  // ───────────────────────────────────────────────────────────────────────────

  private async readRemoteManifest(store: RemoteStore): Promise<CloudManifest> {
    try {
      const file = await store.get(CLOUD_MANIFEST_PATH);
      this.manifestVersion = file.version;
      const parsed = parseCloudManifest(new TextDecoder().decode(file.content));
      if (parsed) return parsed;
      this.logger.warn('CloudSync', 'Remote manifest unreadable; rebuilding');
    } catch (error) {
      if (!(error instanceof RemoteFileNotFoundError)) throw error;
      this.manifestVersion = '';
    }
    const config = this.storageContext.getActiveConfig();
    const profile = config?.userProfile ?? {
      name: 'Writer',
      username: 'writer',
    };
    return createCloudManifest(
      {
        provider: config?.cloudProvider ?? 'dropbox',
        accountId: config?.cloudAccountId ?? '',
      },
      { name: profile.name, username: profile.username }
    );
  }

  /** The projects are synced even if their list can't be written */
  private async updateManifest(
    store: RemoteStore,
    manifest: CloudManifest,
    summaries: ProjectSyncSummary[],
    failures: Map<string, readonly SyncFailure[]>
  ): Promise<void> {
    const failure = await this.attempts.attempt(
      store,
      { path: CLOUD_MANIFEST_PATH, kind: 'projectList' },
      () => this.writeManifest(store, this.applySummaries(manifest, summaries))
    );
    noteFailures(failures, PROJECT_LIST_KEY, failure && [failure]);
  }

  private applySummaries(
    manifest: CloudManifest,
    summaries: ProjectSyncSummary[]
  ): CloudManifest {
    const listable = summaries.filter(isListable);
    const entries: CloudManifestProject[] = listable.map(s => {
      const parts = splitProjectKey(s.projectKey)!;
      const existing = manifest.projects.find(p => p.key === s.projectKey);
      return datedAfter(existing, {
        key: s.projectKey,
        slug: parts.slug,
        title: s.title,
        description: s.description,
        coverMediaId: s.coverMediaId,
        createdAt: existing?.createdAt ?? s.updatedAt,
        updatedAt: s.updatedAt,
      });
    });
    const projects = mergeManifestProjects(manifest.projects, entries);
    // Make sure this author is listed so other devices can offer the profile
    const profile = this.storageContext.getActiveConfig()?.userProfile;
    const withProfile = profile
      ? withManifestProfile(manifest, {
          name: profile.name,
          username: profile.username,
        })
      : manifest;
    return { ...withProfile, projects };
  }

  /**
   * Push the manifest if it differs from the remote. Uses the version tag so
   * a concurrent writer on another device causes a re-read and merge instead
   * of a lost update.
   *
   * @returns what the remote manifest says now
   */
  private async writeManifest(
    store: RemoteStore,
    manifest: CloudManifest
  ): Promise<CloudManifest> {
    // Sequential: each retry re-reads the manifest after the previous conflict.
    const written = await firstResultSequential([0, 1, 2], async () => {
      const remote = await this.fetchManifestForWrite(store);
      const next = remote ? mergeCloudManifests(manifest, remote) : manifest;
      if (remote && manifestsEquivalent(remote, next)) return remote;
      if (await this.tryPutManifest(store, next)) return next;
      this.logger.debug('CloudSync', 'Manifest changed concurrently; retrying');
      return undefined;
    });
    if (!written) {
      throw new Error('Could not update the cloud manifest after retries');
    }
    return written;
  }

  /** Current remote manifest (null if absent), remembering its version tag */
  private async fetchManifestForWrite(
    store: RemoteStore
  ): Promise<CloudManifest | null> {
    try {
      const file = await store.get(CLOUD_MANIFEST_PATH);
      this.manifestVersion = file.version;
      return parseCloudManifest(new TextDecoder().decode(file.content));
    } catch (error) {
      if (!(error instanceof RemoteFileNotFoundError)) throw error;
      this.manifestVersion = '';
      return null;
    }
  }

  /** Write with optimistic concurrency; false on a version conflict */
  private async tryPutManifest(
    store: RemoteStore,
    manifest: CloudManifest
  ): Promise<boolean> {
    try {
      const info = await store.put(
        CLOUD_MANIFEST_PATH,
        JSON.stringify(manifest, null, 2),
        this.manifestVersion ? { ifVersion: this.manifestVersion } : undefined
      );
      this.manifestVersion = info.version;
      return true;
    } catch (error) {
      if (error instanceof RemoteConflictError) return false;
      throw error;
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Plumbing
  // ───────────────────────────────────────────────────────────────────────────

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async checkProtocol(store: RemoteStore): Promise<void> {
    await ensureCloudSyncProtocol(store);
    this.protocolCheckedAt = Date.now();
    this.folderOutdated.set(false);
  }

  private markSynced(failures: SyncFailures): void {
    this.failures.set(failures);
    this.lastSyncAt.set(new Date().toISOString());
    this.settle('synced');
  }

  /** The end of a sync that didn't fail as a whole */
  private settle(calm: CloudSyncStatus): void {
    const failures = this.failures();
    if (this.status() === 'syncing') {
      this.status.set(failures.size > 0 ? 'error' : calm);
    }
    this.lastError.set(
      describeFailures(this.transloco, failures, key => this.titleOf(key))
    );
  }

  /**
   * What the last sync went on without that matters to one project, in words.
   * Without the list of projects no other device learns of a change to its title.
   */
  problemsOf(projectKey: string): string | null {
    const failures = [...this.failures()].filter(
      ([key]) => key === projectKey || key === PROJECT_LIST_KEY
    );
    return describeFailures(this.transloco, new Map(failures), key =>
      this.titleOf(key)
    );
  }

  private titleOf(projectKey: string): string {
    const { username, slug } = splitProjectKey(projectKey)!;
    return this.localProjects.getProject(username, slug)?.title ?? slug;
  }

  private handleError(error: unknown): void {
    if (error instanceof ProfileLeftError) {
      this.status.set('disabled');
      return;
    }
    if (error instanceof CloudSyncProtocolError) {
      // Edits stay local until the app is updated; look for that update.
      this.status.set('outdated');
      this.folderOutdated.set(true);
      // Network events replace 'outdated' with 'idle' or 'offline', so the
      // next project sync must check the folder again, not trust the cache.
      this.protocolCheckedAt = 0;
      // The message is English and only for the log: the UI explains this
      // from `folderOutdated`, so it never reaches `lastError` to linger.
      this.lastError.set(null);
      this.logger.warn('CloudSync', error.message);
      reportSyncVersionMismatch();
      return;
    }
    if (error instanceof RemoteRateLimitError) {
      // Not a failure: the provider wants a pause. Keep the status calm and
      // try again after the interval it asked for.
      this.settle(this.lastSyncAt() ? 'synced' : 'idle');
      this.logger.debug(
        'CloudSync',
        `Rate limited; retrying in ${Math.round(error.retryAfterMs / 1000)}s`
      );
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.syncAll('rate-limit retry', { force: true });
      }, error.retryAfterMs);
      return;
    }
    if (error instanceof RemoteReauthRequiredError) {
      // Not a disconnect: the credentials stay and sync resumes as soon as
      // the user renews the sign-in.
      this.status.set('paused');
      this.lastError.set(error.message);
      this.logger.info('CloudSync', 'Sign-in expired; sync paused');
      return;
    }
    if (error instanceof RemoteAuthError) {
      this.status.set('disconnected');
      this.lastError.set(error.message);
      if (this.configId) this.connect.disconnect(this.configId);
      this.logger.warn(
        'CloudSync',
        'Cloud credentials rejected; reconnect needed'
      );
      return;
    }
    if (!navigator.onLine) {
      this.status.set('offline');
      return;
    }
    this.failures.set(new Map());
    this.status.set('error');
    this.lastError.set(explainSyncError(this.transloco, error));
    this.logger.error('CloudSync', 'Sync failed', error);
  }
}
