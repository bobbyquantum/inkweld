import { HttpClient } from '@angular/common/http';
import {
  computed,
  inject,
  Injectable,
  NgZone,
  type OnDestroy,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { trashedElementIds } from '@inkweld/project-library';
import {
  type CanvasFrame,
  createDefaultLayer,
  createFrame,
  FRAME_PRESETS,
  isLinkableObject,
  LIGHT_PAGE,
} from '@models/canvas.model';
import {
  type CanvasContents,
  type CanvasEdit,
  parseCanvasId,
} from '@models/canvas-edit';
import type { CoverSource } from '@models/cover-source';
import type { HomePage } from '@models/home-page';
import { type ProjectElement } from '@models/project-element';
import {
  type DocumentFormat,
  type DocumentRole,
  formatMetadata,
  getDocumentFormat,
  getDocumentRole,
  roleMetadata,
} from '@models/scene-metadata';
import { type TrashEntry } from '@models/trash';
import { GeneratorLibraryService } from '@services/generator/generator-library.service';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { nanoid } from 'nanoid';
import {
  BehaviorSubject,
  EMPTY,
  firstValueFrom,
  type Observable,
  type Subscription,
  switchMap,
} from 'rxjs';

import {
  type CanvasSetupDialogData,
  type CanvasSetupDialogResult,
} from '../../dialogs/canvas-setup-dialog/canvas-setup-dialog.component';
import {
  type ElementPreset,
  type NewElementDialogData,
} from '../../dialogs/new-element-dialog/new-element-dialog.component';
import { DocumentSyncState } from '../../models/document-sync-state';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { DialogGatewayService } from '../core/dialog-gateway.service';
import { LoggerService } from '../core/logger.service';
import { PopoutService } from '../core/popout.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import {
  isLocalOrCloudMode,
  projectTreeStateKey,
  StorageContextService,
} from '../core/storage-context.service';
import { StoragePersistenceService } from '../core/storage-persistence.service';
import { BackgroundSyncService } from '../local/background-sync.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import { ProjectRenameMigrationService } from '../local/project-rename-migration.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { StorageService } from '../local/storage.service';
import { UnifiedProjectService } from '../local/unified-project.service';
import { ensureSceneRelationshipTypes } from '../relationship/scene-relationship-types';
import {
  type ApplyCanvasEditOptions,
  ElementSyncProviderFactory,
  type IElementSyncProvider,
  type ProjectMeta,
} from '../sync/index';
import { UnsentEditsService } from '../sync/unsent-edits.service';
import { UnifiedUserService } from '../user/unified-user.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import {
  ElementTreeService,
  type ValidDropLevels,
} from './element-tree.service';
import {
  type ProjectAccessUpdate,
  ProjectRenamedError,
  ProjectService,
} from './project.service';
import { RecentFilesService } from './recent-files.service';
import { type AppTab, TabManagerService } from './tab-manager.service';
import {
  planMoveToTrash,
  planRestore,
  type RestorePlan,
} from './trash-planner';

/** What {@link ProjectStateService.moveToTrash} did. */
export type MoveToTrashOutcome =
  | { status: 'moved'; entry: TrashEntry }
  | { status: 'failed' }
  | { status: 'nothing' };

/** What {@link ProjectStateService.restoreFromTrash} did. */
export type RestoreOutcome =
  | { status: 'restored'; plan: RestorePlan }
  | { status: 'failed' }
  | { status: 'nothing' };

// Constants for document cache configuration
const DOCUMENT_CACHE_DB_BASE_NAME = 'documentCache';

/** Delay before a tree scroll position is written to storage */
const TREE_SCROLL_SAVE_DELAY_MS = 250;

/** A project tree's UI state as saved on this device */
interface SavedTreeState {
  expanded: string[];
  scrollTop: number;
}

export type { ValidDropLevels } from './element-tree.service';
export type { AppTab } from './tab-manager.service';

/**
 * Central service for managing project state.
 *
 * Responsibilities:
 * - Project loading and switching
 * - Element tree state management
 * - Tab/document management coordination
 * - Tree expansion state
 *
 * Delegates to:
 * - IElementSyncProvider: Element sync (Yjs or offline)
 * - TabManagerService: Tab lifecycle
 * - ElementTreeService: Tree operations
 * - WorldbuildingService: Custom element types
 */
@Injectable({
  providedIn: 'root',
})
export class ProjectStateService implements OnDestroy {
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly http = inject(HttpClient);
  // Injected services
  private readonly unifiedProjectService = inject(UnifiedProjectService);
  private readonly unifiedUserService = inject(UnifiedUserService);
  private readonly setupService = inject(SetupService);
  private readonly localElementsService = inject(LocalProjectElementsService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly recentFilesService = inject(RecentFilesService);
  private readonly storageService = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private readonly storagePersistence = inject(StoragePersistenceService);
  private readonly logger = inject(LoggerService);
  private readonly popout = inject(PopoutService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly timeSystemLibrary = inject(TimeSystemLibraryService);
  private readonly generatorLibrary = inject(GeneratorLibraryService);
  private readonly elementTreeService = inject(ElementTreeService);
  private readonly tabManager = inject(TabManagerService);
  private readonly syncProviderFactory = inject(ElementSyncProviderFactory);
  private readonly ngZone = inject(NgZone);
  private readonly projectSyncService = inject(ProjectSyncService);
  private readonly backgroundSyncService = inject(BackgroundSyncService);
  private readonly unsentEdits = inject(UnsentEditsService);
  private readonly router = inject(Router);
  private readonly projectService = inject(ProjectService);
  private readonly renameMigration = inject(ProjectRenameMigrationService);
  private readonly snackBar = inject(MatSnackBar);

  // Current sync provider (set when project is loaded)
  private syncProviderValue: IElementSyncProvider | null = null;

  /**
   * The active provider, published so streams can pick it up when it arrives.
   * A canvas tab can be created before the project finishes connecting, and a
   * stream bound to a not-yet-existent provider would never emit again.
   */
  private readonly syncProviderSubject =
    new BehaviorSubject<IElementSyncProvider | null>(null);

  private get syncProvider(): IElementSyncProvider | null {
    return this.syncProviderValue;
  }

  private set syncProvider(provider: IElementSyncProvider | null) {
    this.syncProviderValue = provider;
    this.syncProviderSubject.next(provider);
    this.hasSyncProvider.set(provider !== null);
    this.connectionSessionValue.update(n => n + 1);
  }

  /** Whether a project is connected: false once it is left or closed. */
  private readonly hasSyncProvider = signal(false);

  private readonly connectionSessionValue = signal(0);

  /**
   * Changes on every connect and disconnect. Async work that must stay in
   * the session it started in (the Trash Undo) compares it, since closing
   * and reopening the same project gives the same {@link openProjectKey}.
   */
  readonly connectionSession = this.connectionSessionValue.asReadonly();
  private providerSubscriptions: Subscription[] = [];

  // Monotonic counter bumped by disconnectSync() and captured per loadProject
  // so an in-flight load that resumes after teardown can detect it was
  // superseded/abandoned and stop instead of connecting an orphaned provider.
  private loadGeneration = 0;
  /** The newest loadProject() run; an older one must not end its loading state. */
  private currentLoad: symbol | null = null;

  // Document cache
  private documentCacheDb: Promise<IDBDatabase> | null = null;

  /**
   * `username/slug` of the project whose tabs have been restored and may now
   * be saved. Null while a project is loading: the tab list is empty then, and
   * `project()` still names the project being left, so a save in that window
   * would write an empty tab list over the cache we're about to restore.
   */
  private readonly tabCacheProjectKey = signal<string | null>(null);

  /**
   * `username/slug` of the project whose saved tabs have been restored, or
   * null while a project is loading. Lets the project page wait for the
   * restore without mistaking the previous project's state for it.
   */
  readonly restoredTabsProjectKey = this.tabCacheProjectKey.asReadonly();

  /**
   * Tracks element IDs created locally during this session.
   * Used to distinguish "genuinely new document" from "unsynced remote document"
   * when opening a document with empty IndexedDB.
   *
   * Cleared when the project is unloaded.
   */
  private readonly locallyCreatedElementIds = new Set<string>();

  // Core state signals
  readonly project = signal<Project | undefined>(undefined);
  readonly elements = signal<Element[]>([]);
  readonly publishPlans = signal<PublishPlan[]>([]);

  /**
   * Every entry in the project Trash, newest first. Trashed elements are not
   * in {@link elements}, so nothing that lists the project shows them.
   */
  readonly trash = signal<TrashEntry[]>([]);

  /** Ids of every element in the Trash (roots and their descendants). */
  readonly trashedElementIds = computed(() => trashedElementIds(this.trash()));

  /**
   * The Trash as the Trash page lists it: the entries that still hold
   * something missing from the tree. An entry whose elements are all back
   * (a collaborator on an older build wrote the tree back) is left out; one
   * whose root came back without some of its contents stays, so they can
   * still be restored.
   */
  readonly trashEntries = computed(() => {
    const liveIds = new Set(this.elements().map(e => e.id));
    return this.trash().filter(entry =>
      entry.elements.some(e => !liveIds.has(e.id))
    );
  });

  /**
   * `username/slug` of the loaded project, or null. Async work (a dialog, a
   * write, an Undo) compares it before and after, so it never acts on a
   * project the user switched to meanwhile.
   */
  readonly projectKey = computed(() => {
    const project = this.project();
    return project ? `${project.username}/${project.slug}` : null;
  });

  /**
   * {@link projectKey} while the project is open, null once it is left or
   * closed. Leaving a project disconnects it ({@link disconnectSync}) but
   * keeps `project()` until the next one loads, so UI that must not outlive
   * the project (the Trash Undo) watches this instead.
   */
  readonly openProjectKey = computed(() =>
    this.hasSyncProvider() ? this.projectKey() : null
  );

  readonly isLoading = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly error = signal<string | undefined>(undefined);

  /**
   * Check if the current user is the project owner by comparing usernames.
   * This is a fallback when access info isn't loaded yet.
   */
  private isCurrentUserProjectOwner(): boolean {
    const proj = this.project();
    const currentUser = this.unifiedUserService.currentUser();
    if (!proj || !currentUser) return false;
    return proj.username === currentUser.username;
  }

  /**
   * Whether the current user can write (edit) the project.
   * Returns true for owners and collaborators with editor/admin role.
   * Returns false for viewers.
   */
  readonly canWrite = computed(() => {
    if (this.publicContext.active()) return false;
    const proj = this.project();
    if (!proj) return false;
    // In offline mode, user owns all their projects - grant full access
    if (isLocalOrCloudMode(this.setupService.getMode())) return true;
    // Owner always has write access
    if (this.isCurrentUserProjectOwner()) return true;
    // If access info is loaded, use it
    if (proj.access) return proj.access.canWrite;
    return false;
  });

  /**
   * Whether the project's comments are shown: always to its members, and to
   * a public link's readers only when the owner shares them.
   */
  readonly showComments = computed(
    () => !this.publicContext.active() || !!this.project()?.publicComments
  );

  /**
   * Whether the project's activity feed is shown: always to its members, and
   * to a public link's readers only when the owner shares it.
   */
  readonly showActivity = computed(
    () => !this.publicContext.active() || !!this.project()?.publicActivity
  );

  /**
   * Whether the current user is the project owner.
   */
  readonly isOwner = computed(() => {
    if (this.publicContext.active()) return false;
    const proj = this.project();
    if (!proj) return false;
    // In offline mode, user owns all their projects
    if (isLocalOrCloudMode(this.setupService.getMode())) return true;
    // If access info is loaded, use it
    if (proj.access) return proj.access.isOwner;
    // Fallback: Check if current user is owner by username comparison
    return this.isCurrentUserProjectOwner();
  });

  /**
   * Whether the current user has admin access (owner or admin collaborator).
   */
  readonly isAdmin = computed(() => {
    if (this.publicContext.active()) return false;
    const proj = this.project();
    if (!proj) return false;
    // In offline mode, user owns all their projects - grant full admin
    if (isLocalOrCloudMode(this.setupService.getMode())) return true;
    // If access info is available, use it
    if (proj.access) return proj.access.canAdmin;
    // Local-first fallback: if we're the owner, we're the admin
    // This allows UI to work while offline in server mode
    return this.isCurrentUserProjectOwner();
  });

  /**
   * Whether access information has been loaded for the current project.
   * Returns true in offline mode (always have full access) or when server mode
   * project has access info populated. Also returns true if we can verify
   * local ownership (username match) which enables local-first operation
   * when the server is unreachable.
   */
  readonly accessLoaded = computed(() => {
    if (this.publicContext.active()) return !!this.project();
    const proj = this.project();
    if (!proj) return false;
    // In offline mode, access is always known (full access)
    if (isLocalOrCloudMode(this.setupService.getMode())) return true;
    // In server mode, access is loaded when the access property is present
    if (proj.access !== undefined) return true;
    // Local-first fallback: if we can verify local ownership, consider access known
    // This allows UI to work while offline in server mode
    return this.isCurrentUserProjectOwner();
  });

  /**
   * Cover image media ID (stored in local IndexedDB media library).
   * This is separate from the API Project.coverImage URL because it enables
   * offline-first editing via Yjs sync.
   */
  readonly coverMediaId = signal<string | undefined>(undefined);

  /**
   * Canvas frame the cover is rendered from, when the cover is a live canvas
   * design. Mirrors `projectMeta.coverSource`; see {@link CoverSourceService}
   * for the render pipeline that keeps `coverMediaId` in step with it.
   */
  readonly coverSource = signal<CoverSource | undefined>(undefined);

  /**
   * Ordered list of pinned element IDs for this project.
   * Stored in Yjs projectMeta and synced in real-time to all clients.
   * Only the project owner may add or remove pins.
   */
  readonly pinnedElementIds = signal<string[]>([]);

  /**
   * The project's own home page, or undefined for the default one. Stored in
   * Yjs projectMeta; anyone who can edit the project may change it.
   */
  readonly homePage = signal<HomePage | undefined>(undefined);

  // Flag to prevent feedback loop when we're the source of metadata changes
  private isUpdatingMeta = false;

  // Sync state from provider
  private readonly docSyncState = signal<DocumentSyncState>(
    DocumentSyncState.Unavailable
  );
  readonly getSyncState = computed(() => this.docSyncState());

  // Last connection error for tooltip display
  private readonly lastConnectionError = signal<string | null>(null);
  readonly getLastConnectionError = computed(() => this.lastConnectionError());

  // Local-only tree UI state. Saved per device (profile-scoped localStorage)
  // so the tree looks the same when the user comes back to the project.
  private readonly expandedNodeIds = signal<Set<string>>(new Set());
  private treeScrollTop = 0;
  private treeScrollSaveTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Profile-scoped storage key of the project whose tree state was restored
   * and may now be saved. Null between projects, so leaving one can't write
   * its (cleared) state over what the next visit will restore.
   */
  private treeStateStorageKey: string | null = null;

  // Tab state - delegate to TabManagerService
  readonly openDocuments = computed(() => this.tabManager.openDocuments());
  readonly openTabs = computed(() => this.tabManager.openTabs());
  readonly selectedTabIndex = computed(() =>
    this.tabManager.selectedTabIndex()
  );

  // Computed state for tree visibility with local expansion state
  readonly visibleElements = computed(() => {
    const elements = this.elements();
    const expanded = this.expandedNodeIds();
    const result: ProjectElement[] = [];
    const stack: { id: string; level: number }[] = [];

    for (const element of elements) {
      // Pop ancestors that are not in the current branch
      while (
        stack.length > 0 &&
        (stack.at(-1)?.level ?? Number.NEGATIVE_INFINITY) >= element.level
      ) {
        stack.pop();
      }

      let visible = true;
      for (const ancestor of stack) {
        if (!expanded.has(ancestor.id)) {
          visible = false;
          break;
        }
      }

      if (visible) {
        result.push({
          ...element,
          expanded: expanded.has(element.id),
        });
        if (element.expandable) {
          stack.push({ id: element.id, level: element.level });
        }
      }
    }
    return result;
  });

  constructor() {
    void this.initializeDocumentCache();
    this.projectService.accessUpdates$
      .pipe(takeUntilDestroyed())
      .subscribe(update => this.applyAccessUpdate(update));
  }

  ngOnDestroy(): void {
    this.cleanupProviderSubscriptions();
    this.syncProvider?.disconnect();
  }

  /**
   * Put the server's access level on the open project, which may have come
   * from the cache or been open since before a role change. Only `access` is
   * taken: the other fields can hold newer local or Yjs changes.
   */
  private applyAccessUpdate({
    username,
    slug,
    access,
  }: ProjectAccessUpdate): void {
    const current = this.project();
    if (
      this.publicContext.active() ||
      current?.username !== username ||
      current.slug !== slug
    ) {
      return;
    }
    // Owners keep their own project even when the server has lost it.
    if (!access.isOwner && this.isCurrentUserProjectOwner()) return;
    this.project.set({ ...current, access });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Loading
  // ─────────────────────────────────────────────────────────────────────────────

  async loadProject(username: string, slug: string): Promise<void> {
    // Skip if already loaded and connected to the same project
    const currentProject = this.project();
    if (
      currentProject?.username === username &&
      currentProject?.slug === slug &&
      this.syncProvider?.isConnected()
    ) {
      this.logger.debug(
        'ProjectState',
        `Skipping reload - already connected to ${username}/${slug}`
      );
      return;
    }

    const load = Symbol(slug);
    this.currentLoad = load;
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      // Clear previous project state
      this.clearProjectState();
      this.restoreTreeState(username, slug);

      // Capture a load generation AFTER clearing (clearProjectState bumps it
      // via disconnectSync). Any disconnectSync() that runs during the awaits
      // below bumps it again, so comparing against this value tells an
      // in-flight load whether it was superseded/abandoned and must stop
      // instead of connecting a provider nobody will tear down.
      const loadId = ++this.loadGeneration;

      // Load project metadata and elements
      const mode = this.setupService.getMode();

      if (this.publicContext.active()) {
        await this.loadPublicProject(username, slug, loadId);
      } else if (isLocalOrCloudMode(mode)) {
        await this.loadOfflineProject(username, slug, loadId);
      } else {
        await this.loadServerProject(username, slug, loadId);
      }

      // Abandon if torn down or superseded while loading.
      if (loadId !== this.loadGeneration) return;

      // Restore opened documents from cache
      if (!this.publicContext.active()) {
        await this.restoreOpenedDocumentsFromCache();
        if (loadId !== this.loadGeneration) return;
      }
      this.tabCacheProjectKey.set(`${username}/${slug}`);
    } catch (err) {
      if (this.currentLoad === load) this.handleLoadError(err);
    } finally {
      if (this.currentLoad === load) this.isLoading.set(false);
    }
  }

  /** Never use a visitor's cached project, pending writes, or saved editor tab. */
  private async loadPublicProject(
    username: string,
    slug: string,
    loadId: number
  ): Promise<void> {
    const project = await firstValueFrom(
      this.http.get<Project>(
        `${this.publicContext.serverUrl()}/api/v1/projects/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`
      )
    );
    if (loadId !== this.loadGeneration) return;
    this.project.set(project);
    if (
      !(await this.connectSyncProvider(username, slug, loadId)) &&
      loadId === this.loadGeneration
    ) {
      throw new Error('Failed to connect to public project');
    }
  }

  private async loadOfflineProject(
    username: string,
    slug: string,
    loadId: number
  ): Promise<void> {
    // Get project metadata
    const project = await this.unifiedProjectService.getProject(username, slug);
    if (loadId !== this.loadGeneration) return;
    if (!project) {
      throw new Error('Project not found');
    }

    this.project.set(project);

    // Connect sync provider
    const connected = await this.connectSyncProvider(username, slug, loadId);
    if (loadId !== this.loadGeneration) return;
    if (!connected) {
      throw new Error('Failed to connect to sync provider');
    }
    void this.storagePersistence.projectOpened();
  }

  private async loadServerProject(
    username: string,
    slug: string,
    loadId: number
  ): Promise<void> {
    const projectKey = `${username}/${slug}`;

    // Sync pending creation if needed
    await this.syncPendingCreation(projectKey);
    if (loadId !== this.loadGeneration) return;

    // Local-first: Try to get project metadata using UnifiedProjectService
    let project: Project | null = null;
    let serverError: Error | null = null;

    try {
      project = await this.unifiedProjectService.getProject(username, slug);
    } catch (err) {
      if (loadId !== this.loadGeneration) return;
      if (err instanceof ProjectRenamedError) {
        await this.handleProjectRenamed(err, loadId);
        return;
      }
      serverError = err instanceof Error ? err : new Error('Unknown error');
      this.logger.warn(
        'ProjectState',
        `Server unavailable, will try local-first sync: ${serverError.message}`
      );
    }
    if (loadId !== this.loadGeneration) return;

    if (!project && !serverError) {
      throw new Error('Project not found');
    }

    // Set before connecting, also without the project's details: the project
    // being left must not stand beside the elements of this one.
    this.project.set(project ?? this.placeholderProject(username, slug));

    const connected = await this.connectSyncProvider(username, slug, loadId);
    if (loadId !== this.loadGeneration || project) return;

    // Handle offline/degraded mode
    if (!connected) {
      this.project.set(undefined);
      throw serverError || new Error('Failed to load project');
    }
    this.logger.info(
      'ProjectState',
      'Operating in offline mode - server unavailable but local data loaded'
    );
    if (this.syncProvider?.isConnected()) {
      this.docSyncState.set(DocumentSyncState.Local);
    }
  }

  private async syncPendingCreation(projectKey: string): Promise<void> {
    if (!this.projectSyncService.hasPendingCreation(projectKey)) return;

    this.logger.info(
      'ProjectState',
      `Project ${projectKey} has pending creation - syncing to server first`
    );

    try {
      const syncSuccess = await this.backgroundSyncService.syncPendingItems();
      if (syncSuccess) {
        this.logger.info(
          'ProjectState',
          `Successfully synced pending creation for ${projectKey}`
        );
      } else {
        this.logger.warn(
          'ProjectState',
          `Sync may have partially failed for ${projectKey}, continuing anyway`
        );
      }
    } catch (syncError) {
      this.logger.error(
        'ProjectState',
        `Failed to sync pending creation for ${projectKey}`,
        syncError
      );
    }
  }

  /**
   * Stands in for a project whose details neither the server nor this device
   * can give. The title comes from the project's own document, if it has one.
   */
  private placeholderProject(username: string, slug: string): Project {
    return {
      id: `local-${username}-${slug}`,
      username,
      slug,
      title: slug,
      description: '',
      createdDate: new Date().toISOString(),
      updatedDate: new Date().toISOString(),
    };
  }

  /**
   * Handle a project that has been renamed on the server.
   *
   * This method:
   * 1. Migrates local IndexedDB data from old slug to new slug
   * 2. Navigates to the new project URL
   * 3. The new URL will trigger a fresh load with the new slug
   */
  private async handleProjectRenamed(
    error: ProjectRenamedError,
    loadId: number
  ): Promise<void> {
    const { username, oldSlug, newSlug } = error;

    this.logger.info(
      'ProjectState',
      `Project renamed: ${username}/${oldSlug} -> ${username}/${newSlug}`
    );

    // Show a brief notification to the user
    this.snackBar.open(
      `Project was renamed to "${newSlug}". Migrating local data...`,
      'Close',
      { duration: 5000 }
    );

    // Migrate local IndexedDB data to new slug
    try {
      const result = await this.renameMigration.migrateProject(
        username,
        oldSlug,
        newSlug
      );

      if (result.success) {
        this.logger.info(
          'ProjectState',
          `Migration complete: ${result.documentsMigrated} documents migrated`
        );
      } else {
        this.logger.warn(
          'ProjectState',
          `Migration had errors: ${result.errors.join(', ')}`
        );
        // Continue anyway - sync will rebuild from server
      }
    } catch (migrationError) {
      this.logger.error(
        'ProjectState',
        'Migration failed, continuing with redirect',
        migrationError
      );
      // Continue anyway - sync will rebuild from server
    }

    // The user may have left or opened another project meanwhile.
    if (loadId !== this.loadGeneration) return;

    // Navigate to the new project URL
    // This will trigger a fresh loadProject with the new slug
    await this.router.navigate(['/', username, newSlug], { replaceUrl: true });
  }

  /**
   * Connect the appropriate sync provider and subscribe to its observables.
   * Returns true if connection succeeded (even in degraded offline mode).
   */
  private async connectSyncProvider(
    username: string,
    slug: string,
    loadId: number
  ): Promise<boolean> {
    // Get the appropriate provider (Yjs or Offline). Hold a local handle so
    // that, if this load is abandoned during the connect() await below, we can
    // disconnect exactly this orphaned provider without disturbing a
    // concurrent new load that may have already taken over the shared
    // `syncProvider` field and the worldbuilding/time-system references.
    const provider = this.syncProviderFactory.getProvider();
    this.syncProvider = provider;

    // Set WorldbuildingService sync provider BEFORE subscribing to observables
    // This ensures schemasCache is populated when elements$ triggers component effects
    this.worldbuildingService.setSyncProvider(provider);
    this.timeSystemLibrary.setSyncProvider(provider);
    this.generatorLibrary.setSyncProvider(provider);

    // Subscribe to provider observables
    this.setupProviderSubscriptions();
    if (!this.syncProviderFactory.isLocalMode()) {
      this.providerSubscriptions.push(
        this.unsentEdits.follow(`${username}/${slug}`, provider.syncState$)
      );
    }

    // Connect - Yjs provider is local-first and will load from IndexedDB
    // even if WebSocket fails
    const result = await provider.connect({
      username,
      slug,
      webSocketUrl: this.setupService.getWebSocketUrl() ?? undefined,
    });

    // Abandoned while connecting: the teardown that bumped the generation has
    // already cleared the shared references (and, for a plain disconnect,
    // already disconnected this provider); a concurrent new load has replaced
    // them. Either way this provider is now an orphan — close it defensively
    // (idempotent) and report failure so the caller stops. Unless the new load
    // was handed the same provider, which each mode has only one of: closing
    // it now would close the project that is open.
    if (loadId !== this.loadGeneration) {
      if (this.syncProvider === provider) return false;
      try {
        provider.disconnect();
      } catch (error) {
        this.logger.warn(
          'ProjectState',
          'Error disconnecting abandoned sync provider',
          error
        );
      }
      return false;
    }

    if (!result.success) {
      // Critical failure (e.g., IndexedDB unavailable)
      this.logger.error(
        'ProjectState',
        `Sync provider failed: ${result.error}`
      );
      return false;
    }

    this.logger.info(
      'ProjectState',
      `Connected to ${this.syncProviderFactory.getCurrentMode()} sync provider`
    );

    return true;
  }

  /**
   * Subscribe to sync provider observables.
   * Wraps callbacks in NgZone.run() to ensure Angular change detection runs.
   */
  private setupProviderSubscriptions(): void {
    if (!this.syncProvider) return;

    // Clean up any existing subscriptions
    this.cleanupProviderSubscriptions();

    this.providerSubscriptions.push(
      // Elements changes - wrap in NgZone for proper change detection
      this.syncProvider.elements$.subscribe(elements => {
        this.ngZone.run(() => {
          this.elements.set(elements);
          this.pruneExpandedNodeIds(elements);
          // Enrich custom type elements with icons
          void this.enrichElementsWithIcons(elements);
          // Update any open tabs whose element names may have changed
          this.syncTabsWithElements(elements);
          // Also here, not only on the Trash emission: the Trash goes out
          // first, while the trashed element is still in the list.
          this.closeTabsForTrashed();
        });
      }),
      // Trash changes: an element moved to the Trash here or by a
      // collaborator loses its open tab
      this.syncProvider.trash$.subscribe(trash => {
        this.ngZone.run(() => {
          this.trash.set(trash);
          this.closeTabsForTrashed();
        });
      }),
      // Publish plans changes
      this.syncProvider.publishPlans$.subscribe(plans => {
        this.ngZone.run(() => {
          this.publishPlans.set(plans);
        });
      }),
      // Sync state changes
      this.syncProvider.syncState$.subscribe(state => {
        this.ngZone.run(() => {
          this.docSyncState.set(state);
        });
      }),
      // The user's role may have changed, or they were removed
      this.syncProvider.recheckAccess$.subscribe(() => {
        const project = this.project();
        if (!project || this.publicContext.active()) return;
        void this.projectService.refreshProject(project.username, project.slug);
      }),
      // Last connection error for tooltip display
      this.syncProvider.lastConnectionError$.subscribe(error => {
        this.ngZone.run(() => {
          this.lastConnectionError.set(error);
        });
      }),
      // Project metadata changes (name, description, cover)
      // This receives updates from Yjs (both local and remote changes)
      this.syncProvider.projectMeta$.subscribe(meta => {
        // Skip if we're the source of this change (prevents feedback loop)
        // We already updated signals directly in updateProject()
        if (this.isUpdatingMeta) {
          return;
        }

        // For remote changes, update signals
        // Defer to next microtask to avoid ExpressionChangedAfterItHasBeenCheckedError
        queueMicrotask(() => {
          // Double-check flag in case another update started
          if (this.isUpdatingMeta) {
            return;
          }
          this.ngZone.run(() => {
            if (meta) {
              // coverMediaId and pinnedElementIds are stored independently of the
              // API Project model — update them regardless of whether the project
              // has loaded yet (they live only in Yjs / IndexedDB).
              this.coverMediaId.set(meta.coverMediaId);
              this.coverSource.set(meta.coverSource);
              this.pinnedElementIds.set(meta.pinnedElementIds ?? []);
              this.homePage.set(meta.homePage);

              // Merge Yjs metadata (name/description) into the project model only
              // when the API project is already loaded, and only when the values
              // are non-empty (avoids blanking the title in local mode where the
              // Y.Map may not have a name yet).
              const current = this.project();
              if (current) {
                this.project.set({
                  ...current,
                  ...(meta.name ? { title: meta.name } : {}),
                  ...(meta.description
                    ? { description: meta.description }
                    : {}),
                });
              }
            }
          });
        });
      }),
      // Errors - only set error if it's a critical error, not transient connection issues
      this.syncProvider.errors$.subscribe(errorMsg => {
        this.ngZone.run(() => {
          this.logger.error('ProjectState', 'Sync provider error', errorMsg);
          // Don't set a fatal error for transient connection issues
          // These are logged but the app can continue with local data
          if (this.publicContext.active() || this.isCriticalError(errorMsg)) {
            this.error.set(errorMsg);
          }
        });
      })
    );
  }

  /**
   * Determine if an error message represents a critical error that should
   * block the UI, vs a transient connection issue that can be recovered from.
   */
  private isCriticalError(errorMsg: string): boolean {
    // Session expiry is critical - user needs to re-authenticate
    if (
      errorMsg.includes('Session expired') ||
      errorMsg.includes('401') ||
      errorMsg.includes('Unauthorized')
    ) {
      return true;
    }

    // These are transient and the app can continue with local data:
    // - WebSocket sync timeout
    // - Connection errors
    // - Network errors
    if (
      errorMsg.includes('WebSocket sync timeout') ||
      errorMsg.includes('Unable to connect') ||
      errorMsg.includes('connection')
    ) {
      return false;
    }

    // For unknown errors, be cautious and don't block the UI
    return false;
  }

  private cleanupProviderSubscriptions(): void {
    this.providerSubscriptions.forEach(sub => sub.unsubscribe());
    this.providerSubscriptions = [];
  }

  /**
   * Tear down the live collaboration connection for the current project
   * without wiping UI state. Closes the elements WebSocket, drops the sync
   * provider reference, and unsubscribes its observables so no reconnect loop
   * or subscription keeps the project alive after the component is gone.
   *
   * Public (unlike {@link clearProjectState}) so the project component can
   * call it from ngOnDestroy to guarantee connections close on exit — no
   * page is kept after leaving it (see CustomRouteReuseStrategy), so
   * ngOnDestroy runs when leaving a project.
   */
  disconnectSync(): void {
    this.worldbuildingService.disconnectPublicConnections();
    // Invalidate any in-flight loadProject so a slow metadata/provider await
    // that resumes after teardown can't connect a fresh, orphaned provider.
    this.loadGeneration++;
    // Leaving the project: stop saving its tabs until a load restores them.
    this.tabCacheProjectKey.set(null);
    this.flushTreeScrollSave();
    this.treeStateStorageKey = null;
    this.worldbuildingService.setSyncProvider(null);
    this.timeSystemLibrary.setSyncProvider(null);
    this.generatorLibrary.setSyncProvider(null);
    this.cleanupProviderSubscriptions();
    this.syncProvider?.disconnect();
    this.syncProvider = null;
  }

  /**
   * Force a fresh connection to the current project's sync provider.
   *
   * Unlike a plain {@link loadProject}, this tears the existing provider down
   * first. That matters because `loadProject` short-circuits when the current
   * provider reports `isConnected()` — and `isConnected()` only checks that a
   * provider object exists, not that its socket is alive. A dead-but-present
   * provider therefore made the retry button a no-op: no reconnect was
   * attempted and the stale sync state was re-read. Disconnecting first makes
   * the reload actually re-establish the WebSocket.
   */
  async retrySyncConnection(): Promise<void> {
    const project = this.project();
    if (!project?.username || !project?.slug) return;
    this.disconnectSync();
    await this.loadProject(project.username, project.slug);
  }

  /**
   * Clear all project-specific state when switching projects.
   */
  private clearProjectState(): void {
    const currentProject = this.project();
    this.logger.info('ProjectState', '🧹 Clearing project state', {
      currentProjectId: currentProject?.id,
      currentProjectSlug: currentProject?.slug,
    });

    this.disconnectSync();

    // Close all tabs (disconnectSync already stopped saving them until the
    // next project's are restored)
    this.tabManager.clearAllTabs();

    // Clear elements, publish plans, and expansion state
    this.elements.set([]);
    this.publishPlans.set([]);
    this.trash.set([]);
    this.expandedNodeIds.set(new Set());
    this.treeScrollTop = 0;
    this.pinnedElementIds.set([]);
    this.coverMediaId.set(undefined);
    this.coverSource.set(undefined);
    this.homePage.set(undefined);

    // Clear locally-created element tracking
    this.locallyCreatedElementIds.clear();

    // Clear error state
    this.error.set(undefined);
  }

  private handleLoadError(err: unknown): void {
    this.logger.error('ProjectState', 'Failed to load project', err);

    let errorMessage = 'Failed to load project';

    if (err instanceof Error) {
      if (err.message.includes('401') || err.message.includes('Unauthorized')) {
        errorMessage = 'Session expired. Please log in again.';
      } else if (
        err.message.includes('404') ||
        err.message.includes('not found')
      ) {
        errorMessage = 'Project not found';
      } else if (
        err.message.includes('Network') ||
        err.message.includes('Failed to fetch')
      ) {
        errorMessage =
          'Network error. Please check your connection and try again.';
      } else if (err.message) {
        errorMessage = `Failed to load project: ${err.message}`;
      }
    }

    this.error.set(errorMessage);
    this.docSyncState.set(DocumentSyncState.Unavailable);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Canvas Operations
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Read a canvas's synced contents, or `null` when the provider has none yet.
   * A canvas is stored per object rather than as a blob on its element, so
   * concurrent drawing merges instead of overwriting.
   */
  getCanvasContents(canvasId: string): CanvasContents | null {
    return this.syncProvider?.getCanvasContents(canvasId) ?? null;
  }

  /** Ids of every canvas that has synced contents, those in tabs included. */
  listCanvasIds(): string[] {
    return this.syncProvider?.listCanvasIds() ?? [];
  }

  /**
   * Stream of remote changes to a single canvas. Follows the provider, so a
   * canvas opened while the project is still connecting starts receiving
   * updates as soon as it does.
   */
  canvasContents$(canvasId: string): Observable<CanvasContents> {
    return this.syncProviderSubject.pipe(
      switchMap(provider => provider?.canvasContents$(canvasId) ?? EMPTY)
    );
  }

  /** Apply a granular canvas change (added, changed and removed objects). */
  applyCanvasEdit(
    canvasId: string,
    edit: CanvasEdit,
    options?: ApplyCanvasEditOptions
  ): void {
    if (this.publicContext.active()) {
      this.logger.warn('ProjectState', 'Cannot edit a read-only canvas');
      return;
    }
    if (!this.syncProvider) {
      this.logger.warn('ProjectState', 'Cannot edit canvas - no sync provider');
      return;
    }
    this.syncProvider.applyCanvasEdit(canvasId, edit, options);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Element Operations
  // ─────────────────────────────────────────────────────────────────────────────

  updateElements(elements: Element[]): void {
    if (!this.syncProvider) {
      this.logger.warn(
        'ProjectState',
        'Cannot update elements - no sync provider'
      );
      return;
    }

    this.syncProvider.updateElements(elements);
  }

  addElement(
    type: Element['type'],
    name: string,
    parentId?: string,
    schemaId?: string,
    afterElementId?: string
  ): string | undefined {
    const project = this.project();
    if (!project) return undefined;

    // Fetch icon for custom templates
    const icon = this.worldbuildingService.getIconForType(
      type,
      project.username,
      project.slug
    );

    // Calculate position
    const elements = this.elements();
    // With `afterElementId` the new element becomes that element's next
    // sibling (after its subtree) and shares its parent; otherwise it becomes
    // the first child of `parentId`, or the first root element.
    const afterIndex = afterElementId
      ? elements.findIndex(e => e.id === afterElementId)
      : -1;
    const after = afterIndex >= 0 ? elements[afterIndex] : undefined;
    const effectiveParentId = after ? after.parentId : parentId;
    const parentIndex = effectiveParentId
      ? elements.findIndex(e => e.id === effectiveParentId)
      : -1;
    const parentLevel = parentIndex >= 0 ? elements[parentIndex].level : -1;
    const insertIndex = after
      ? afterIndex +
        this.elementTreeService.getSubtree(elements, afterIndex).length
      : parentIndex + 1;

    const newElement: Element = {
      id: nanoid(),
      name,
      type,
      schemaId: schemaId || undefined,
      parentId: effectiveParentId || null,
      level: after ? after.level : parentLevel + 1,
      expandable: type === ElementType.Folder,
      order: elements.length,
      version: 0,
      metadata: icon ? { icon } : {},
    };

    // Track locally-created elements so we can distinguish them from
    // unsynced remote elements when checking document availability
    this.locallyCreatedElementIds.add(newElement.id);

    const updatedElements = [...elements];
    updatedElements.splice(insertIndex, 0, newElement);

    const recomputedElements =
      this.elementTreeService.recomputeOrder(updatedElements);
    this.elements.set(recomputedElements);
    this.updateElements(recomputedElements);

    // Auto-expand parent
    if (effectiveParentId) {
      this.setExpanded(effectiveParentId, true);
    }

    // Initialize worldbuilding data
    void this.worldbuildingService.initializeWorldbuildingElement(
      newElement,
      project.username,
      project.slug,
      true
    );

    return newElement.id;
  }

  deleteElement(elementId: string): void {
    const elements = this.elements();
    const index = elements.findIndex(e => e.id === elementId);
    if (index === -1) return;

    const subtree = this.elementTreeService.getSubtree(elements, index);
    const newElements = elements.filter(e => !subtree.includes(e));

    // An element a Trash entry still holds (put back in the tree by a stale
    // write) keeps its links and expanded state, so restoring that entry
    // brings it all back; only what nothing holds any more is cleaned up.
    const held = this.trashedElementIds();
    const deleted = subtree.filter(e => !held.has(e.id));

    // Remove deleted elements from expanded set
    const expanded = this.expandedNodeIds();
    const newExpanded = new Set(expanded);
    deleted.forEach(e => newExpanded.delete(e.id));
    this.setExpandedNodeIds(newExpanded);

    const recomputedElements =
      this.elementTreeService.recomputeOrder(newElements);
    this.elements.set(recomputedElements);
    this.updateElements(recomputedElements);

    this.cleanupReferencesToDeleted(deleted);
  }

  /**
   * Move an element and its subtree to the Trash. Nothing else changes:
   * documents, relationships, canvas links, tags and pins stay as they are,
   * hidden with the element, so {@link restoreFromTrash} brings it all back.
   *
   * Applied at once in one write; resolves once the write is stored. When
   * it can't be, the element is put back in the tree.
   *
   * @returns `moved` with the Trash entry, `failed` when the write was not
   * stored, or `nothing` when the element is not in the tree.
   */
  async moveToTrash(elementId: string): Promise<MoveToTrashOutcome> {
    const provider = this.syncProvider;
    if (!provider) {
      this.logger.warn('ProjectState', 'Cannot trash - no sync provider');
      return { status: 'failed' };
    }
    const previous = this.elements();
    const plan = planMoveToTrash(
      previous,
      elementId,
      {
        trashedAt: new Date().toISOString(),
        trashedBy: this.unifiedUserService.currentUser()?.username,
      },
      this.trash().find(e => e.id === elementId)
    );
    if (!plan) return { status: 'nothing' };

    this.elements.set(plan.elements);
    const stored = await provider.updateTrash({
      elements: plan.elements,
      put: [plan.entry],
    });
    if (!stored) {
      // Undo the optimistic hide, unless something newer replaced it (the
      // provider's own rollback, or a later change).
      if (this.elements() === plan.elements) this.elements.set(previous);
      return { status: 'failed' };
    }
    return { status: 'moved', entry: plan.entry };
  }

  /**
   * Put a Trash entry back in the tree where it was, or at the end of the
   * project root when its parent is gone. Applied at once; resolves once the
   * write is stored. When it can't be stored the provider puts the previous
   * state back and the entry stays in the Trash, to try again.
   *
   * @returns `restored` with the plan, `failed` when the write was not
   * stored (or the project changed meanwhile), or `nothing` when there was
   * nothing to restore.
   */
  async restoreFromTrash(entryId: string): Promise<RestoreOutcome> {
    const provider = this.syncProvider;
    const entry = this.trash().find(e => e.id === entryId);
    if (!provider) return { status: 'failed' };
    if (!entry) return { status: 'nothing' };
    const projectKey = this.currentProjectKey();
    const previous = this.elements();

    const plan = planRestore(previous, entry);
    if (!plan) {
      // Already back in the tree: just drop the stale entry.
      void provider.updateTrash({ remove: [entryId] });
      return { status: 'nothing' };
    }

    this.elements.set(plan.elements);
    const stored = await provider.updateTrash({
      elements: plan.elements,
      remove: [entryId],
    });
    if (!stored) {
      // Hide it again, unless something newer replaced the list (the
      // provider's own rollback, or a later change).
      if (this.elements() === plan.elements) this.elements.set(previous);
      return { status: 'failed' };
    }
    if (
      provider !== this.syncProvider ||
      this.currentProjectKey() !== projectKey
    ) {
      return { status: 'failed' };
    }
    if (plan.root.parentId) this.setExpanded(plan.root.parentId, true);
    return { status: 'restored', plan };
  }

  /** `username/slug` of the loaded project, or null. */
  private currentProjectKey(): string | null {
    return this.projectKey();
  }

  /**
   * Delete Trash entries for good, with the same cleanup as
   * {@link deleteElement}: their relationships, canvas links and pins go.
   * The cleanup can't be undone, so it runs only once the entries are
   * really gone from the Trash.
   *
   * @returns False when the Trash could not be written (nothing was deleted).
   */
  async deleteFromTrash(entryIds: readonly string[]): Promise<boolean> {
    const provider = this.syncProvider;
    if (!provider) return false;
    const ids = new Set(entryIds);
    const entries = this.trash().filter(e => ids.has(e.id));
    if (entries.length === 0) return true;
    const projectKey = this.currentProjectKey();

    const removed = await provider.updateTrash({
      remove: entries.map(e => e.id),
    });
    if (
      !removed ||
      provider !== this.syncProvider ||
      this.currentProjectKey() !== projectKey
    ) {
      this.logger.warn(
        'ProjectState',
        'Trash entries not deleted - the Trash could not be written'
      );
      return false;
    }

    // An element a collaborator put back in the tree stays, as does one
    // another entry still holds (left by a stale write): its links go only
    // when nothing holds it any more.
    const keptIds = new Set([
      ...this.elements().map(e => e.id),
      ...trashedElementIds(this.trash().filter(e => !ids.has(e.id))),
    ]);
    const deleted = entries
      .flatMap(e => e.elements)
      .filter(e => !keptIds.has(e.id));
    this.cleanupReferencesToDeleted(deleted);

    const deletedIds = new Set(deleted.map(e => e.id));
    const pins = this.pinnedElementIds();
    if (pins.some(id => deletedIds.has(id))) {
      const kept = pins.filter(id => !deletedIds.has(id));
      this.pinnedElementIds.set(kept);
      provider.updateProjectMeta({ pinnedElementIds: kept });
    }
    const expanded = this.expandedNodeIds();
    if ([...expanded].some(id => deletedIds.has(id))) {
      this.setExpandedNodeIds(
        new Set([...expanded].filter(id => !deletedIds.has(id)))
      );
    }
    return true;
  }

  /** Delete everything in the Trash for good. */
  emptyTrash(): Promise<boolean> {
    return this.deleteFromTrash(this.trash().map(e => e.id));
  }

  /** Close the tabs of elements that are in the Trash. */
  private closeTabsForTrashed(): void {
    const trashed = this.trashedElementIds();
    if (trashed.size === 0) return;
    const liveIds = new Set(this.elements().map(e => e.id));
    let closed = false;
    for (const tab of this.tabManager.openTabs()) {
      const id = tab.element?.id;
      if (id && trashed.has(id) && !liveIds.has(id)) {
        closed = this.tabManager.closeTabByElementId(id) || closed;
      }
    }
    if (closed) void this.saveOpenedDocumentsToCache();
  }

  /**
   * After a delete: drop relationships involving the removed elements, unlink
   * canvas pins that pointed at them, and drop the synced contents of removed
   * canvases so they do not linger in the project document.
   */
  private cleanupReferencesToDeleted(deleted: Element[]): void {
    const provider = this.syncProvider;
    if (!provider || deleted.length === 0) return;
    const deletedIds = new Set(deleted.map(e => e.id));

    const relationships = provider.getRelationships();
    const kept = relationships.filter(
      r =>
        !deletedIds.has(r.sourceElementId) && !deletedIds.has(r.targetElementId)
    );
    if (kept.length !== relationships.length) {
      provider.updateRelationships(kept);
    }

    // A deleted canvas can no longer be the cover's source; the last raster
    // stays as a plain cover.
    const source = this.coverSource();
    if (source && deletedIds.has(parseCanvasId(source.elementId).elementId)) {
      this.setCoverSource(undefined);
    }

    for (const canvasId of provider.listCanvasIds()) {
      if (deletedIds.has(parseCanvasId(canvasId).elementId)) {
        provider.deleteCanvas(canvasId);
        continue;
      }
      const contents = provider.getCanvasContents(canvasId);
      if (!contents) continue;
      const unlinked = contents.objects
        .filter(
          o =>
            isLinkableObject(o) &&
            o.linkedElementId !== undefined &&
            deletedIds.has(o.linkedElementId)
        )
        .map(o => ({
          ...o,
          linkedElementId: undefined,
          relationshipId: undefined,
        }));
      if (unlinked.length > 0) {
        // External, so a canvas open in a tab picks the unlink up instead of
        // writing the old links back with its next edit.
        provider.applyCanvasEdit(
          canvasId,
          { upserts: unlinked },
          { external: true }
        );
      }
    }
  }

  renameNode(node: Element, newName: string): void {
    const elements = this.elements();
    const index = elements.findIndex(e => e.id === node.id);
    if (index === -1) return;

    const newElements = [...elements];
    const updatedNode = { ...newElements[index], name: newName };
    newElements[index] = updatedNode;
    const recomputedElements =
      this.elementTreeService.recomputeOrder(newElements);
    this.elements.set(recomputedElements);
    this.updateElements(recomputedElements);

    // Update the tab name if this element is open in a tab
    this.tabManager.updateTabElement(node.id, updatedNode);
  }

  moveElement(elementId: string, targetIndex: number, newLevel: number): void {
    const elements = this.elements();
    const newElements = this.elementTreeService.moveElement(
      elements,
      elementId,
      targetIndex,
      newLevel
    );
    if (newElements !== elements) {
      this.elements.set(newElements);
      this.updateElements(newElements);
    }
  }

  /**
   * Update metadata on a specific element by ID.
   * Merges the provided metadata keys into the element's existing metadata.
   */
  updateElementMetadata(
    elementId: string,
    metadata: Record<string, string>
  ): void {
    if (!this.canWrite()) {
      this.logger.warn(
        'ProjectState',
        'Cannot edit read-only element metadata'
      );
      return;
    }
    const elements = this.elements();
    const index = elements.findIndex(e => e.id === elementId);
    if (index === -1) {
      this.logger.warn(
        'ProjectState',
        `updateElementMetadata: element ${elementId} not found (${elements.length} elements loaded)`
      );
      return;
    }

    const newElements = [...elements];
    newElements[index] = {
      ...newElements[index],
      metadata: { ...newElements[index].metadata, ...metadata },
    };
    this.elements.set(newElements);
    this.updateElements(newElements);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Publish Plan Operations
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get all publish plans for the current project.
   */
  getPublishPlans(): PublishPlan[] {
    return this.publishPlans();
  }

  /**
   * Get a specific publish plan by ID.
   */
  getPublishPlan(planId: string): PublishPlan | undefined {
    return this.publishPlans().find(p => p.id === planId);
  }

  /**
   * Update all publish plans (used internally by sync).
   */
  updatePublishPlans(plans: PublishPlan[]): void {
    if (!this.syncProvider) {
      this.logger.warn(
        'ProjectState',
        'Cannot update publish plans - no sync provider'
      );
      return;
    }

    this.syncProvider.updatePublishPlans(plans);
  }

  /**
   * Create a new publish plan.
   */
  createPublishPlan(plan: PublishPlan): void {
    const plans = [...this.publishPlans(), plan];
    this.publishPlans.set(plans);
    this.updatePublishPlans(plans);
    this.logger.info('ProjectState', `Created publish plan: ${plan.name}`);
  }

  /**
   * Update an existing publish plan.
   */
  updatePublishPlan(plan: PublishPlan): void {
    const plans = this.publishPlans();
    const index = plans.findIndex(p => p.id === plan.id);

    if (index === -1) {
      this.logger.warn('ProjectState', `Plan not found: ${plan.id}`);
      return;
    }

    const updatedPlan = { ...plan, updatedAt: new Date().toISOString() };
    const updatedPlans = [...plans];
    updatedPlans[index] = updatedPlan;
    this.publishPlans.set(updatedPlans);
    this.updatePublishPlans(updatedPlans);

    // Update any open tab for this plan
    this.tabManager.updatePublishPlanTab(updatedPlan);

    this.logger.info('ProjectState', `Updated publish plan: ${plan.name}`);
  }

  /**
   * Delete a publish plan.
   */
  deletePublishPlan(planId: string): void {
    const plans = this.publishPlans();
    const plan = plans.find(p => p.id === planId);

    if (!plan) {
      this.logger.warn('ProjectState', `Plan not found: ${planId}`);
      return;
    }

    const updatedPlans = plans.filter(p => p.id !== planId);
    this.publishPlans.set(updatedPlans);
    this.updatePublishPlans(updatedPlans);

    // Close any open tab for this plan
    this.tabManager.closeTabById(`publish-plan-${planId}`);

    this.logger.info('ProjectState', `Deleted publish plan: ${plan.name}`);
  }

  /**
   * Open a publish plan in a tab.
   */
  openPublishPlan(plan: PublishPlan): void {
    this.tabManager.openPublishPlanTab(plan);
    // Save even when the tab already existed: opening it selected it.
    void this.saveOpenedDocumentsToCache();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Tree Navigation
  // ─────────────────────────────────────────────────────────────────────────────

  isValidDrop(nodeAbove: Element | null, targetLevel: number): boolean {
    return this.elementTreeService.isValidDrop(nodeAbove, targetLevel);
  }

  getValidDropLevels(
    nodeAbove: Element | null,
    nodeBelow: Element | null
  ): ValidDropLevels {
    return this.elementTreeService.getValidDropLevels(nodeAbove, nodeBelow);
  }

  getDropInsertIndex(nodeAbove: Element | null, targetLevel: number): number {
    return this.elementTreeService.getDropInsertIndex(
      this.elements(),
      nodeAbove,
      targetLevel
    );
  }

  toggleExpanded(elementId: string): void {
    const expanded = this.expandedNodeIds();
    const newExpanded = new Set(expanded);

    if (expanded.has(elementId)) {
      newExpanded.delete(elementId);
    } else {
      newExpanded.add(elementId);
    }

    this.setExpandedNodeIds(newExpanded);
  }

  setExpanded(elementId: string, expanded: boolean): void {
    const currentExpanded = this.expandedNodeIds();
    const newExpanded = new Set(currentExpanded);

    if (expanded) {
      newExpanded.add(elementId);
    } else {
      newExpanded.delete(elementId);
    }

    this.setExpandedNodeIds(newExpanded);
  }

  isExpanded(elementId: string): boolean {
    return this.expandedNodeIds().has(elementId);
  }

  /** The project tree's last scroll position on this device */
  getTreeScrollTop(): number {
    return this.treeScrollTop;
  }

  /**
   * Record the project tree's scroll position. Written to storage after a
   * short pause, since scroll events arrive every frame.
   */
  setTreeScrollTop(scrollTop: number): void {
    this.treeScrollTop = Math.max(0, Math.round(scrollTop));
    if (!this.treeStateStorageKey || this.treeScrollSaveTimer) return;
    this.treeScrollSaveTimer = setTimeout(() => {
      this.treeScrollSaveTimer = null;
      this.saveTreeState();
    }, TREE_SCROLL_SAVE_DELAY_MS);
  }

  private setExpandedNodeIds(expanded: Set<string>): void {
    this.expandedNodeIds.set(expanded);
    this.saveTreeState();
  }

  /**
   * Drop expanded ids whose element no longer exists (e.g. a folder a
   * collaborator deleted), so the saved state doesn't collect dead ids. An
   * empty list is skipped: it's what a provider emits before it has loaded.
   */
  private pruneExpandedNodeIds(elements: Element[]): void {
    if (elements.length === 0) return;
    const expanded = this.expandedNodeIds();
    // A folder in the Trash keeps its state for when it is restored.
    const ids = new Set([
      ...elements.map(e => e.id),
      ...this.trashedElementIds(),
    ]);
    const kept = new Set([...expanded].filter(id => ids.has(id)));
    if (kept.size !== expanded.size) this.setExpandedNodeIds(kept);
  }

  private restoreTreeState(username: string, slug: string): void {
    if (this.publicContext.active()) return;
    const key = this.storageContext.prefixKey(
      projectTreeStateKey(username, slug)
    );
    this.treeStateStorageKey = key;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<SavedTreeState> | null;
      if (Array.isArray(saved?.expanded)) {
        this.expandedNodeIds.set(
          new Set(saved.expanded.filter(id => typeof id === 'string'))
        );
      }
      if (typeof saved?.scrollTop === 'number' && saved.scrollTop > 0) {
        this.treeScrollTop = saved.scrollTop;
      }
    } catch (error) {
      this.logger.warn('ProjectState', 'Failed to restore tree state', error);
    }
  }

  private saveTreeState(): void {
    const key = this.treeStateStorageKey;
    if (!key) return;
    const state: SavedTreeState = {
      expanded: [...this.expandedNodeIds()],
      scrollTop: this.treeScrollTop,
    };
    try {
      if (state.expanded.length === 0 && state.scrollTop === 0) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(state));
      }
    } catch (error) {
      this.logger.warn('ProjectState', 'Failed to save tree state', error);
    }
  }

  private flushTreeScrollSave(): void {
    if (!this.treeScrollSaveTimer) return;
    clearTimeout(this.treeScrollSaveTimer);
    this.treeScrollSaveTimer = null;
    this.saveTreeState();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Tab Operations
  // ─────────────────────────────────────────────────────────────────────────────

  openDocument(element: Element): void {
    const project = this.project();
    if (!project) return;

    this.recentFilesService.addRecentFile(
      element,
      project.username,
      project.slug
    );

    const result = this.tabManager.openDocument(element);

    // Cache icon for custom types
    if (
      result.wasCreated &&
      result.tab.type === 'worldbuilding' &&
      element.type.startsWith('CUSTOM_')
    ) {
      try {
        const icon = this.worldbuildingService.getIconForType(
          element.type,
          project.username,
          project.slug
        );
        const updatedElement = { ...element };
        updatedElement.metadata = { ...element.metadata, icon };
        this.tabManager.updateTabElement(element.id, updatedElement);
      } catch (err) {
        console.warn(`Failed to load icon for ${element.type}:`, err);
      }
    }

    // Save even when the tab already existed: opening it selected it.
    void this.saveOpenedDocumentsToCache();
  }

  openSystemTab(
    type:
      | 'media'
      | 'templates-list'
      | 'relationships-list'
      | 'tags-list'
      | 'settings'
      | 'home'
      | 'publish-plans'
      | 'activity'
      | 'trash'
  ): { index: number; wasCreated: boolean } {
    const result = this.tabManager.openSystemTab(type);
    // Save even when the tab already existed: opening it selected it.
    void this.saveOpenedDocumentsToCache();
    return { index: result.index, wasCreated: result.wasCreated };
  }

  /**
   * Open (or select) a schema-editor tab for editing a template schema.
   * The editor is a first-class top-level tab like an open document.
   */
  openSchemaEditor(schema: ElementTypeSchema): {
    index: number;
    wasCreated: boolean;
  } {
    const result = this.tabManager.openSchemaEditor(schema);
    // Save even when the tab already existed: opening it selected it.
    void this.saveOpenedDocumentsToCache();
    return { index: result.index, wasCreated: result.wasCreated };
  }

  /** Keep an open schema editor tab's title in step with its template. */
  renameSchemaEditorTab(schemaId: string, name: string): void {
    if (this.tabManager.renameSchemaEditorTab(schemaId, name)) {
      void this.saveOpenedDocumentsToCache();
    }
  }

  /** Opens the home tab */
  openHomeTab(): void {
    this.openSystemTab('home');
  }

  closeTab(index: number): void {
    const closed = this.tabManager.closeTab(index);
    if (closed) {
      void this.saveOpenedDocumentsToCache();
    }
  }

  closeTabByElementId(elementId: string): void {
    const closed = this.tabManager.closeTabByElementId(elementId);
    if (closed) {
      void this.saveOpenedDocumentsToCache();
    }
  }

  /**
   * Close the schema-editor tab for a template, if one is open. Called when a
   * template is deleted so the editor tab doesn't resurrect it via autosave.
   */
  closeSchemaEditor(schemaId: string): void {
    const closed = this.tabManager.closeTabById(`schema-${schemaId}`);
    if (closed) {
      void this.saveOpenedDocumentsToCache();
    }
  }

  closeDocument(index: number): void {
    this.closeTab(index);
  }

  selectTab(index: number): void {
    this.tabManager.selectTab(index);
    void this.saveOpenedDocumentsToCache();
  }

  reorderTabs(fromIndex: number, toIndex: number): void {
    this.tabManager.reorderTabs(fromIndex, toIndex);
    void this.saveOpenedDocumentsToCache();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Operations
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Update project state and sync metadata via Yjs.
   * This enables offline-first editing of project name, description, and cover.
   * Does nothing when another project is open: callers get here after an
   * upload or a request, and by then the user may have moved on.
   *
   * @param project The updated project
   * @param coverMediaId Optional cover media ID (stored separately in Yjs)
   * @returns Whether the project was still open
   */
  updateProject(project: Project, coverMediaId?: string): boolean {
    const previousProject = this.project();
    // Not `projectKey()`: that is still the old project's while the next one loads.
    if (
      previousProject &&
      this.openProjectKey() !== `${project.username}/${project.slug}`
    ) {
      return false;
    }
    const previousCoverMediaId = this.coverMediaId();
    this.project.set(project);

    const coverChanged =
      coverMediaId !== undefined && previousCoverMediaId !== coverMediaId;

    // Update cover media ID if provided
    if (coverMediaId !== undefined) {
      this.coverMediaId.set(coverMediaId);
    }

    // A cover set through this path is a manual image (upload, library pick,
    // AI generation, removal). It replaces any live canvas cover, so the link
    // is dropped — otherwise the next canvas edit would overwrite it.
    const unlinkSource = coverChanged && this.coverSource() !== undefined;
    if (unlinkSource) {
      this.coverSource.set(undefined);
    }

    // Sync metadata changes to Yjs if provider is connected
    if (this.syncProvider?.isConnected()) {
      // Only update Yjs if metadata actually changed
      const metaChanged =
        previousProject?.title !== project.title ||
        previousProject?.description !== project.description ||
        coverChanged;

      if (metaChanged) {
        const meta: Partial<ProjectMeta> = {
          name: project.title,
          description: project.description || '',
        };
        if (coverMediaId !== undefined) {
          meta.coverMediaId = coverMediaId;
        }
        if (unlinkSource) {
          meta.coverSource = undefined;
        }
        this.writeProjectMeta(meta);
      }
    }
    return true;
  }

  /**
   * Link or unlink the canvas frame the cover renders from. Linking does not
   * render anything by itself; {@link CoverSourceService} notices the change
   * and produces the raster.
   */
  setCoverSource(source: CoverSource | undefined): void {
    this.coverSource.set(source);
    if (!this.syncProvider?.isConnected()) return;
    this.writeProjectMeta({ coverSource: source });
  }

  /**
   * Record a freshly rendered cover raster together with the source state it
   * was rendered from, in one metadata write so collaborators never observe a
   * new image without its hash (or vice versa). Without a source the raster
   * stays as a plain image.
   */
  setRenderedCover(
    coverMediaId: string,
    source: CoverSource | undefined
  ): void {
    this.coverMediaId.set(coverMediaId);
    this.coverSource.set(source);
    if (!this.syncProvider?.isConnected()) return;
    this.writeProjectMeta({ coverMediaId, coverSource: source });
  }

  /** Replace the project's home page; undefined goes back to the default. */
  setHomePage(page: HomePage | undefined): void {
    this.homePage.set(page);
    this.writeProjectMeta({ homePage: page });
  }

  /** Write metadata without the subscription echoing it back into signals. */
  private writeProjectMeta(meta: Partial<ProjectMeta>): void {
    if (!this.syncProvider) return;
    // Set flag to prevent feedback loop from subscription
    this.isUpdatingMeta = true;
    this.syncProvider.updateProjectMeta(meta);
    this.logger.debug('ProjectState', 'Updated project metadata via sync');
    // Clear flag after microtask to ensure subscription callback is fully skipped
    queueMicrotask(() => {
      this.isUpdatingMeta = false;
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Pinning
  // ─────────────────────────────────────────────────────────────────────────────

  /** Returns true when the given element ID is in the pinned list. */
  isPinned(elementId: string): boolean {
    return this.pinnedElementIds().includes(elementId);
  }

  /** Pin an element (no-op if already pinned or if no sync provider). */
  pinElement(elementId: string): void {
    if (this.isPinned(elementId)) return;
    const updated = [...this.pinnedElementIds(), elementId];
    this.pinnedElementIds.set(updated);
    this.syncProvider?.updateProjectMeta({ pinnedElementIds: updated });
  }

  /** Unpin an element (no-op if not pinned or if no sync provider). */
  unpinElement(elementId: string): void {
    if (!this.isPinned(elementId)) return;
    const updated = this.pinnedElementIds().filter(id => id !== elementId);
    this.pinnedElementIds.set(updated);
    this.syncProvider?.updateProjectMeta({ pinnedElementIds: updated });
  }

  /** Toggle pin state for an element. */
  togglePin(elementId: string): void {
    if (this.isPinned(elementId)) {
      this.unpinElement(elementId);
    } else {
      this.pinElement(elementId);
    }
  }

  /**
   * Check whether an element was created locally during the current session.
   * Used to distinguish genuinely new documents (safe to open even without
   * IndexedDB content) from remotely-added documents that haven't synced yet.
   */
  isLocallyCreatedElement(elementId: string): boolean {
    return this.locallyCreatedElementIds.has(elementId);
  }

  /**
   * Check if a document should show an unavailable warning.
   * Returns true if the document is a remote element that hasn't been synced yet
   * (i.e. it's in server mode, wasn't created locally, and has no IndexedDB data).
   * A worldbuilding element is also checked in cloud mode, and by its content: a
   * look at its form must not turn it into a blank one.
   *
   * @param elementType - 'worldbuilding' for worldbuilding elements (which use
   *   a different IndexedDB key format), or 'document' (default) for regular documents.
   */
  async isDocumentUnavailable(
    elementId: string,
    elementType: 'document' | 'worldbuilding' = 'document'
  ): Promise<boolean> {
    if (this.publicContext.active()) return false;
    // In local mode, all documents are available locally
    const mode = this.setupService.getMode();
    const isWorldbuilding = elementType === 'worldbuilding';
    if (mode !== 'server' && !(mode === 'cloud' && isWorldbuilding)) {
      return false;
    }

    // Locally created documents are always available (they're genuinely new)
    if (this.locallyCreatedElementIds.has(elementId)) return false;

    const project = this.project();
    if (!project) return false;
    const { username, slug } = project;

    if (isWorldbuilding) {
      return !(await this.worldbuildingService.isContentKnown(
        elementId,
        username,
        slug
      ));
    }

    // Check if the document has content in IndexedDB, where it is stored under
    // a profile-scoped name
    const dbName = this.storageContext.prefixDocumentId(
      `${username}:${slug}:${elementId}`
    );
    const hasContent = await this.checkDocumentInIndexedDB(dbName);
    return !hasContent;
  }

  /**
   * Check if a Yjs document has been persisted to IndexedDB.
   * A document with object stores has been synced at least once.
   *
   * IMPORTANT: We must NOT allow IndexedDB to commit a version-1 database with
   * zero object stores. If we do, y-indexeddb will later open the same database,
   * see that it is already at version 1, skip the `onupgradeneeded` handler, and
   * then crash with "NotFoundError: … object store was not found" when it tries to
   * access the 'updates' store that was never created.
   *
   * To prevent this we intercept `onupgradeneeded` (which fires only when the
   * database does not yet exist) and immediately abort the version-change
   * transaction.  The abort causes `request.onerror` to fire (with an
   * AbortError), so we resolve `false` — the document has not been synced.
   * Because the transaction was aborted, no database is written to disk and
   * y-indexeddb can safely create it (with its own stores) the first time the
   * editor opens the document.
   */
  private checkDocumentInIndexedDB(documentId: string): Promise<boolean> {
    return new Promise(resolve => {
      try {
        const request = indexedDB.open(documentId);

        // `onupgradeneeded` fires when the DB does not yet exist (version 0 → 1).
        // Aborting here prevents an empty shell DB from being committed, which
        // would block y-indexeddb from running its own upgrade later.
        request.onupgradeneeded = event => {
          (event.target as IDBOpenDBRequest).transaction?.abort();
        };

        request.onsuccess = () => {
          const db = request.result;
          const hasData = db.objectStoreNames.length > 0;
          db.close();
          resolve(hasData);
        };
        // Covers both real errors and the AbortError from onupgradeneeded above.
        request.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Dialog Handlers
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Opens the new-element dialog. `parentElement` makes the result its first
   * child; `afterElement` instead places it right after that element, as a
   * sibling in the same parent. `dialogData` preselects a type (the command
   * palette's "New scene", "New worldbuilding element", …).
   */
  showNewElementDialog(
    parentElement?: Element,
    afterElement?: Element,
    dialogData?: NewElementDialogData
  ): void {
    void this.dialogGateway
      .openNewElementDialog(dialogData)
      .then(async result => {
        if (!result) return;

        // A canvas is set up before it exists: its page colours are document
        // state shared by every collaborator, and its size fixes the export
        // bounds, so ask now instead of handing out a white sheet by default.
        let canvasSetup: CanvasSetupDialogResult | undefined;
        if (result.type === ElementType.Canvas) {
          canvasSetup = await this.dialogGateway.openCanvasSetupDialog(
            canvasSetupDataFor(result.preset)
          );
          if (!canvasSetup) return;
        }

        const newElement = this.createElement(result.type, result.name, {
          parentId: parentElement?.id,
          afterElementId: afterElement?.id,
          schemaId: result.schemaId,
          preset: result.preset,
          canvasSetup,
        });
        if (newElement) {
          this.openDocument(newElement);
        }
      });
  }

  /**
   * Create an element the way the new-element dialog does: insert it, then
   * apply the creation preset (scene/note/conversation role, map or cover
   * canvas). A canvas is seeded from `canvasSetup`, or a light page when
   * none is given. Returns the new element, or undefined when no project is
   * loaded.
   */
  createElement(
    type: Element['type'],
    name: string,
    options: {
      parentId?: string;
      afterElementId?: string;
      schemaId?: string;
      preset?: ElementPreset;
      canvasSetup?: CanvasSetupDialogResult;
    } = {}
  ): Element | undefined {
    const newElementId = this.addElement(
      type,
      name,
      options.parentId,
      options.schemaId,
      options.afterElementId
    );
    if (!newElementId) return undefined;

    if (type === ElementType.Canvas) {
      this.applyCanvasSetup(
        newElementId,
        options.preset,
        options.canvasSetup ?? { page: LIGHT_PAGE }
      );
    } else {
      this.applyPreset(newElementId, options.preset);
    }
    return this.elements().find(e => e.id === newElementId);
  }

  /** Apply the creation preset chosen in the new-element dialog, if any. */
  private applyPreset(
    elementId: string,
    preset: ElementPreset | undefined
  ): void {
    switch (preset) {
      case 'map':
        this.applyMapPreset(elementId);
        break;
      case 'cover':
        this.applyCoverPreset(elementId);
        break;
      case 'scene':
      case 'note':
        this.setDocumentRole(elementId, preset);
        break;
      case 'conversation':
        // A conversation is part of the manuscript, so it starts as a scene.
        this.setDocumentRole(elementId, 'scene');
        this.setDocumentFormat(elementId, 'conversation');
        break;
      default:
        break;
    }
  }

  /**
   * Mark a prose document as a scene or a note. Scenes also make sure the
   * POV / location relationship types exist so the scene strip can offer
   * them immediately, including in projects created before this feature.
   */
  setDocumentRole(elementId: string, role: DocumentRole): void {
    const element = this.elements().find(e => e.id === elementId);
    this.updateElementMetadata(
      elementId,
      roleMetadata(role, getDocumentFormat(element?.metadata))
    );
    if (role === 'scene' && this.syncProvider) {
      ensureSceneRelationshipTypes(this.syncProvider);
    }
  }

  /**
   * Switch a prose document between prose and conversation. Only the format
   * flag and tree icon change: the editor renders whatever nodes the document
   * holds, so switching back and forth never loses content.
   */
  setDocumentFormat(elementId: string, format: DocumentFormat): void {
    const element = this.elements().find(e => e.id === elementId);
    this.updateElementMetadata(
      elementId,
      formatMetadata(format, getDocumentRole(element?.metadata))
    );
  }

  /**
   * Pre-configure a freshly created canvas as an interactive map: map icon in
   * the tree, and a "Base map" starting layer for the background image.
   */
  private applyMapPreset(elementId: string): void {
    this.applyCanvasSetup(elementId, 'map', { page: LIGHT_PAGE });
  }

  /**
   * Pre-configure a freshly created canvas as the project cover: a book icon,
   * a canvas-size frame at the cover preset (1:1.6 portrait), and the frame
   * linked as the live cover source so edits regenerate the cover image.
   */
  private applyCoverPreset(elementId: string): void {
    this.applyCanvasSetup(elementId, 'cover', { page: LIGHT_PAGE });
  }

  /**
   * Seed a freshly created canvas from the setup dialog's answers plus the
   * chosen preset. A cover is always cover-sized whatever size was picked;
   * any other canvas gets the chosen canvas-size frame, or none.
   */
  private applyCanvasSetup(
    elementId: string,
    preset: ElementPreset | undefined,
    setup: CanvasSetupDialogResult
  ): void {
    const isCover = preset === 'cover';
    const isMap = preset === 'map';

    let frame: CanvasFrame | undefined;
    if (isCover) {
      const cover = FRAME_PRESETS.find(p => p.key === 'cover');
      if (cover) {
        frame = createFrame('canvas', 'Cover', 0, 0, cover.width, cover.height);
      }
    } else if (setup.frame) {
      frame = createFrame(
        'canvas',
        'Canvas',
        0,
        0,
        setup.frame.width,
        setup.frame.height
      );
    }

    let layerName = 'Layer 1';
    if (isMap) layerName = 'Base map';
    if (isCover) layerName = 'Artwork';
    const contents: CanvasContents = {
      layers: [createDefaultLayer(layerName, 0)],
      objects: [],
      background: setup.page.background,
      inkColor: setup.page.inkColor,
    };
    if (frame) contents.frames = [frame];

    if (isMap) this.updateElementMetadata(elementId, { icon: 'map' });
    if (isCover) this.updateElementMetadata(elementId, { icon: 'book' });
    this.syncProvider?.seedCanvasContents(elementId, contents);
    if (isCover && frame) {
      this.setCoverSource({ type: 'canvas', elementId, frameId: frame.id });
    }
  }

  /**
   * Create a "Cover" canvas at the project root, linked as the live cover.
   * Returns the new element (callers open/navigate to it), or undefined when
   * nothing could be created (no project loaded).
   */
  createCoverCanvas(): Element | undefined {
    const elementId = this.addElement(ElementType.Canvas, 'Cover');
    if (!elementId) return undefined;
    this.applyCoverPreset(elementId);
    return this.elements().find(e => e.id === elementId);
  }

  showNewFolderDialog(parentElement?: Element): void {
    void this.dialogGateway.openNewFolderDialog().then(result => {
      if (result) {
        const newElementId = this.addElement(
          ElementType.Folder,
          result.name,
          parentElement?.id
        );

        if (newElementId) {
          const elements = this.elements();
          const newElement = elements.find(e => e.id === newElementId);
          if (newElement) {
            this.openDocument(newElement);
          }
        }
      }
    });
  }

  showEditProjectDialog(): void {
    void this.dialogGateway
      .openEditProjectDialog(this.project()!)
      .then(result => {
        if (result) {
          this.updateProject(result);
        }
      });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Document Cache (Tab Persistence)
  // ─────────────────────────────────────────────────────────────────────────────

  private initializeDocumentCache(): void {
    if (this.publicContext.active()) return;
    if (this.storageService.isAvailable()) {
      try {
        this.documentCacheDb = this.storageService.initializeDatabase({
          dbName: this.storageContext.prefixDbName(DOCUMENT_CACHE_DB_BASE_NAME),
          version: 1,
          stores: { openedDocuments: null },
        });
        this.logger.info('ProjectState', 'Document cache initialized');
      } catch (error) {
        this.logger.error(
          'ProjectState',
          'Failed to initialize document cache',
          error
        );
      }
    }
  }

  async saveOpenedDocumentsToCache(): Promise<void> {
    if (this.publicContext.active()) return;
    if (!this.documentCacheDb || !this.storageService.isAvailable()) return;

    // A popped-out window holds one document, not the user's working set.
    // Saving from here would replace the main window's tabs with that pair.
    if (this.popout.isPopout()) return;

    const project = this.project();
    if (!project?.username || !project?.slug) return;
    if (
      untracked(this.tabCacheProjectKey) !==
      `${project.username}/${project.slug}`
    ) {
      return;
    }

    const cacheKey = `${project.username}/${project.slug}/documents`;
    const tabsCacheKey = `${cacheKey}/tabs`;

    const tabsToSave = this.openTabs();
    const selectedTabId = tabsToSave[this.selectedTabIndex()]?.id ?? null;
    this.logger.debug(
      'ProjectState',
      `💾 Saving ${tabsToSave.length} tabs to cache`
    );

    try {
      const db = await this.documentCacheDb;

      await this.storageService.put(
        db,
        'openedDocuments',
        tabsToSave,
        tabsCacheKey
      );

      await this.storageService.put(
        db,
        'openedDocuments',
        selectedTabId,
        `${cacheKey}/selected`
      );
    } catch (error) {
      this.logger.error(
        'ProjectState',
        'Failed to save opened documents to cache',
        error
      );
    }
  }

  private static readonly URL_TO_SYSTEM_TAB: Record<string, string> = {
    media: 'media',
    templates: 'templates-list',
    activity: 'activity',
    trash: 'trash',
  };

  /**
   * Pick the tab to select after a restore. A URL naming a tab (a deep link)
   * wins; at the project root, reopen the tab that was active when the user
   * left, falling back to Home.
   */
  private resolveTabIndexFromUrl(
    tabs: AppTab[],
    projectSlug: string,
    savedSelectedTabId: string | null
  ): number {
    const urlParams = globalThis.location.pathname.split('/');
    const lastSegment = urlParams.at(-1);

    if (!lastSegment || lastSegment === projectSlug) {
      if (!savedSelectedTabId) return 0;
      const idx = tabs.findIndex(t => t.id === savedSelectedTabId);
      return idx === -1 ? 0 : idx;
    }

    const systemType = ProjectStateService.URL_TO_SYSTEM_TAB[lastSegment];
    if (systemType) {
      const idx = tabs.findIndex(t => t.systemType === systemType);
      return idx === -1 ? 0 : idx;
    }

    const idx = tabs.findIndex(t => t.id === lastSegment);
    return idx === -1 ? 0 : idx;
  }

  async restoreOpenedDocumentsFromCache(): Promise<void> {
    if (!this.documentCacheDb || !this.storageService.isAvailable()) return;

    const project = this.project();
    if (!project?.username || !project?.slug) return;

    // A popped-out window shows only the document in its URL, so it starts
    // from the same bare home tab every other index in this service assumes
    // at position 0. ProjectComponent opens the document itself once the
    // elements have loaded.
    if (this.popout.isPopout()) {
      this.tabManager.openSystemTab('home');
      return;
    }

    const cacheKey = `${project.username}/${project.slug}/documents`;
    const tabsCacheKey = `${cacheKey}/tabs`;

    try {
      const db = await this.documentCacheDb;

      const tabs = await this.storageService.get<AppTab[]>(
        db,
        'openedDocuments',
        tabsCacheKey
      );

      if (tabs && tabs.length > 0) {
        const currentElements = this.elements();
        // Filter valid tabs and update element data with fresh data from elements()
        // This ensures properties like schemaId are up-to-date
        const validTabs = tabs
          .filter(tab => {
            if (tab.type === 'system') {
              return true;
            }
            if (tab.type === 'publishPlan') {
              return this.publishPlans().some(
                p => p.id === tab.publishPlan?.id
              );
            }
            if (tab.type === 'schema-editor') {
              // Preserve an unsaved new-template tab; otherwise only restore
              // the editor when its schema still exists in the library (a
              // deleted template must not resurrect its editor tab).
              if (tab.schema?.isNew) {
                return true;
              }
              const schemaId = tab.id.startsWith('schema-')
                ? tab.id.slice('schema-'.length)
                : tab.id;
              return this.worldbuildingService
                .schemas()
                .some(s => s.id === schemaId);
            }
            return (
              tab.element &&
              currentElements.some(element => element.id === tab.id)
            );
          })
          .map(tab => {
            if (tab.type === 'system') return tab;
            // The cached tab may predate a rename, so take the element or plan
            // and its name from the project
            const freshElement = currentElements.find(el => el.id === tab.id);
            if (freshElement) {
              return { ...tab, element: freshElement, name: freshElement.name };
            }
            const freshPlan = this.publishPlans().find(
              p => tab.type === 'publishPlan' && p.id === tab.publishPlan?.id
            );
            if (freshPlan) {
              return { ...tab, publishPlan: freshPlan, name: freshPlan.name };
            }
            return tab;
          });

        if (validTabs.length > 0) {
          const savedSelectedTabId = await this.storageService.get<string>(
            db,
            'openedDocuments',
            `${cacheKey}/selected`
          );
          const selectedIndex = this.resolveTabIndexFromUrl(
            validTabs,
            project.slug,
            savedSelectedTabId ?? null
          );
          this.tabManager.setTabs(validTabs, selectedIndex);

          this.logger.info('ProjectState', 'Tabs restored from cache', {
            tabsCount: validTabs.length,
            selectedIndex,
          });
          return;
        }
      }

      // No cached tabs - open home tab by default
      this.tabManager.openSystemTab('home');
    } catch (error) {
      this.logger.error(
        'ProjectState',
        'Failed to restore opened documents from cache',
        error
      );
      // On error, still open home tab
      this.tabManager.openSystemTab('home');
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Worldbuilding
  // ─────────────────────────────────────────────────────────────────────────────

  private enrichElementsWithIcons(elements: Element[]): void {
    const project = this.project();
    if (!project) return;

    const customElements = elements.filter(
      el => el.type.startsWith('CUSTOM_') && !el.metadata?.['icon']
    );

    if (customElements.length === 0) return;

    for (const element of customElements) {
      try {
        const icon = this.worldbuildingService.getIconForType(
          element.type,
          project.username,
          project.slug
        );
        element.metadata = { ...element.metadata, icon };
      } catch (err) {
        console.warn(`Failed to load icon for ${element.type}:`, err);
      }
    }

    this.elements.set([...elements]);
  }

  /**
   * Sync open tabs with updated elements from Yjs.
   * Updates tab names when elements are renamed externally (e.g., via MCP).
   */
  private syncTabsWithElements(elements: Element[]): void {
    const openTabs = this.tabManager.openTabs();
    let anyUpdated = false;

    for (const tab of openTabs) {
      if (tab.element) {
        const updatedElement = elements.find(e => e.id === tab.element!.id);
        if (updatedElement && updatedElement.name !== tab.name) {
          this.tabManager.updateTabElement(tab.element.id, updatedElement);
          anyUpdated = true;
        }
      }
    }

    if (anyUpdated) {
      this.logger.debug(
        'ProjectState',
        'Synced tab names with updated elements'
      );
    }
  }
}

/** Setup dialog options for a canvas created with `preset`. */
function canvasSetupDataFor(
  preset: ElementPreset | undefined
): CanvasSetupDialogData {
  const isCover = preset === 'cover';
  return {
    mode: 'create',
    size: isCover ? 'cover' : 'none',
    sizeLocked: isCover,
  };
}
