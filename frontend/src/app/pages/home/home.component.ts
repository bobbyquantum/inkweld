import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { debounce, form, FormField } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AnimatedBackdropComponent } from '@components/animated-backdrop/animated-backdrop.component';
import { AnnouncementFeedComponent } from '@components/announcement-feed/announcement-feed.component';
import { InstallAppBannerComponent } from '@components/install-app-banner/install-app-banner.component';
import { LegalLinksComponent } from '@components/legal-links/legal-links.component';
import { MovedProjectsBannerComponent } from '@components/moved-projects-banner/moved-projects-banner.component';
import { ProjectCardComponent } from '@components/project-card/project-card.component';
import { ServerInfoBubbleComponent } from '@components/server-info-bubble/server-info-bubble.component';
import { StorageMeterComponent } from '@components/storage-meter/storage-meter.component';
import { ThemeToggleComponent } from '@components/theme-toggle/theme-toggle.component';
import { UserMenuComponent } from '@components/user-menu/user-menu.component';
import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from '@dialogs/confirmation-dialog/confirmation-dialog.component';
import { LoginDialogComponent } from '@dialogs/login-dialog/login-dialog.component';
import { RegisterDialogComponent } from '@dialogs/register-dialog/register-dialog.component';
import { PullToRefreshDirective } from '@directives/pull-to-refresh.directive';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { CollaborationService as CollaborationApiService } from '@inkweld/api/collaboration.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import { type Project } from '@inkweld/index';
import {
  type CollaboratedProject,
  type PendingInvitation,
} from '@inkweld/model/models';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { NetworkStatusService } from '@services/core/network-status.service';
import { ProjectCoverOpenService } from '@services/core/project-cover-open.service';
import { SetupService } from '@services/core/setup.service';
import {
  isLocalOrCloudMode,
  StorageContextService,
} from '@services/core/storage-context.service';
import { TutorialService } from '@services/core/tutorial.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { LocalSnapshotService } from '@services/local/local-snapshot.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { ProjectServiceError } from '@services/project/project-service-error';
import { CoverSyncService } from '@services/sync/cover-sync.service';
import { LocalCopyCheckService } from '@services/sync/local-copy-check.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { formatBytes } from '@utils/format-bytes';
import { firstValueFrom, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

interface HomeSearchFormValue {
  search: string;
}

/** Orderings available for the home page project grid. */
export type ProjectSortOrder = 'updated' | 'created' | 'title';

const PROJECT_SORT_ORDERS: readonly ProjectSortOrder[] = [
  'updated',
  'created',
  'title',
];

/** localStorage key holding the user's preferred project ordering. */
export const PROJECT_SORT_STORAGE_KEY = 'inkweld-home-project-sort';

/** localStorage key holding the ids of projects pinned to the top of the grid. */
export const PINNED_PROJECTS_STORAGE_KEY = 'inkweld-home-pinned-projects';

/** Minimum gap between project list re-reads triggered by the tab showing. */
const VISIBLE_REFRESH_MIN_INTERVAL_MS = 60_000;

@Component({
  selector: 'app-home',
  imports: [
    AnimatedBackdropComponent,
    TooltipAriaLabelDirective,
    LegalLinksComponent,
    FormField,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatInputModule,
    MatFormFieldModule,
    MatMenuModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    RouterModule,
    TranslocoModule,
    AnnouncementFeedComponent,
    InstallAppBannerComponent,
    MovedProjectsBannerComponent,
    ProjectCardComponent,
    ServerInfoBubbleComponent,
    UserMenuComponent,
    StorageMeterComponent,
    ThemeToggleComponent,
    PullToRefreshDirective,
  ],
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit, OnDestroy {
  dialog = inject(MatDialog);
  protected router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected userService = inject(UnifiedUserService);
  protected projectService = inject(UnifiedProjectService);
  protected breakpointObserver = inject(BreakpointObserver);
  private readonly collaborationApiService = inject(CollaborationApiService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly coverOpen = inject(ProjectCoverOpenService);
  private readonly setupService = inject(SetupService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  readonly syncQueueService = inject(SyncQueueService);
  private readonly coverSyncService = inject(CoverSyncService);
  private readonly storageContext = inject(StorageContextService);
  private readonly projectsService = inject(ProjectsService);
  readonly activationService = inject(ProjectActivationService);
  private readonly projectSyncService = inject(ProjectSyncService);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly localSnapshotService = inject(LocalSnapshotService);
  private readonly localElementsService = inject(LocalProjectElementsService);
  private readonly localCopyCheck = inject(LocalCopyCheckService);
  private readonly tutorialService = inject(TutorialService);
  private readonly network = inject(NetworkStatusService);
  private readonly worldbuilding = inject(WorldbuildingService);

  /** True when the app is running in local-only mode (no backend). */
  protected readonly isLocalMode = this.storageContext.isLocalMode;

  // Component state
  loadError = false;
  isMobile = signal(false);
  mobileSearchActive = signal(false); // Track mobile search mode
  isInitializing = signal(true); // Track if we're still initializing user state

  readonly searchModel = signal<HomeSearchFormValue>({ search: '' });

  /** Sort orders offered in the header menu, in display order. */
  readonly sortOrders = PROJECT_SORT_ORDERS;

  /** Current project ordering, restored from localStorage on creation. */
  readonly sortOrder = signal<ProjectSortOrder>(readStoredSortOrder());

  /** Ids of projects the user has pinned to the top of the grid. */
  readonly pinnedProjectIds = signal<ReadonlySet<string>>(
    readStoredPinnedIds()
  );

  readonly searchForm = form(this.searchModel, schemaPath => {
    debounce(schemaPath.search, 300);
  });

  // Collaboration state
  pendingInvitations = signal<PendingInvitation[]>([]);
  collaboratedProjects = signal<CollaboratedProject[]>([]);
  loadingInvitations = signal(false);

  protected user = this.userService.currentUser;
  /**
   * Show the loading state only while there is nothing to show yet. A refresh
   * of a list already on screen (returning home, the tab coming back into
   * view, Sync All) keeps the grid rather than flashing a spinner over it.
   */
  protected isLoading = computed(
    () =>
      this.projectService.isLoading() &&
      !this.projectService.hasProjects() &&
      this.collaboratedProjects().length === 0
  );

  /** Sync All is re-reading the project list before it starts syncing. */
  private readonly refreshingForSync = signal(false);

  /**
   * Cloud Sync is pulling the project list right now. Shown in place of the
   * empty state so a freshly connected device is not told it has nothing.
   */
  protected readonly cloudSyncing = computed(
    () =>
      this.setupService.getMode() === 'cloud' &&
      this.cloudSync.status() === 'syncing'
  );
  protected isAuthenticated = this.userService.isAuthenticated;
  protected destroy$ = new Subject<void>();

  /** Whether we're in server mode (enables Sync All button) */
  protected isServerMode = computed(
    () => this.setupService.getMode() === 'server'
  );

  /**
   * Whether the Sync All button is enabled. It stays enabled while offline or
   * with nothing activated so a click can say why nothing syncs (a disabled
   * button shows no tooltip); with nothing activated the click still
   * refreshes the project list.
   */
  protected syncAllEnabled = computed(
    () =>
      this.isServerMode() &&
      this.isAuthenticated() &&
      !this.syncQueueService.isSyncing() &&
      !this.refreshingForSync()
  );

  /**
   * Whether a sync can start right now. Unlike {@link syncAllEnabled} this
   * needs an activated project: with none, the button still refreshes the
   * project list and then says there is nothing to sync.
   */
  protected canSyncAll = computed(() => {
    // Read activation version to re-evaluate when activations change
    this.activationService.activationVersion();
    return (
      this.syncAllEnabled() &&
      this.network.online() &&
      this.getActivatedProjects().length > 0
    );
  });

  /** Tooltip for Sync All button */
  protected syncAllTooltip = computed(() => {
    if (!this.isServerMode())
      return this.transloco.translate('home.tooltips.onlineOnly');
    if (!this.network.online())
      return this.transloco.translate('home.tooltips.offline');
    if (this.syncQueueService.isSyncing())
      return this.transloco.translate('home.tooltips.syncInProgress');
    const hasProjects =
      this.projectService.projects().length > 0 ||
      this.collaboratedProjects().length > 0;
    if (!hasProjects)
      return this.transloco.translate('home.tooltips.noProjectsToSync');
    const activatedCount = this.getActivatedProjects().length;
    if (activatedCount === 0)
      return this.transloco.translate('home.tooltips.noActivatedProjects');
    return this.transloco.translate('home.tooltips.syncCount', {
      count: activatedCount,
    });
  });

  // Computed state - unified project list combining owned and shared projects
  protected allProjects = computed(() => {
    const term = this.searchTerm().toLowerCase();
    const ownProjects = this.projectService.projects();
    const sharedProjects = this.collaboratedProjects();

    // Convert shared projects to unified format
    const pinned = this.pinnedProjectIds();

    const unifiedOwn = ownProjects.map(p => ({
      project: p,
      isShared: false as const,
      sharedByUsername: undefined as string | undefined,
      isPinned: pinned.has(p.id),
    }));

    const unifiedShared = sharedProjects.map(cp => ({
      project: {
        id: cp.projectId,
        slug: cp.projectSlug,
        title: cp.projectTitle,
        description: null,
        username: cp.ownerUsername,
        coverImage: null,
        createdDate: new Date(cp.acceptedAt).toISOString(),
        updatedDate: new Date(cp.acceptedAt).toISOString(),
      },
      isShared: true as const,
      sharedByUsername: cp.ownerUsername,
      isPinned: pinned.has(cp.projectId),
    }));

    // Combine both lists, apply the user's preferred ordering, then float
    // pinned projects to the front while preserving that ordering within
    // each group.
    const sorted = sortProjectItems(
      [...unifiedOwn, ...unifiedShared],
      this.sortOrder()
    );
    const combined = [
      ...sorted.filter(item => item.isPinned),
      ...sorted.filter(item => !item.isPinned),
    ];

    // Apply search filter if there's a search term
    if (!term) {
      return combined;
    }

    return combined.filter(item => {
      const p = item.project;
      return (
        p.title.toLowerCase().includes(term) ||
        p.slug.toLowerCase().includes(term) ||
        p.description?.toLowerCase().includes(term) ||
        p.username.toLowerCase().includes(term)
      );
    });
  });

  /** Change the project ordering and remember it for future visits. */
  setSortOrder(order: ProjectSortOrder): void {
    this.sortOrder.set(order);
    try {
      localStorage.setItem(PROJECT_SORT_STORAGE_KEY, order);
    } catch {
      // Storage may be unavailable (private mode, quota); the in-memory
      // signal still applies for this session.
    }
  }

  /** Whether the given project is pinned to the top of the grid. */
  isProjectPinned(project: Project): boolean {
    return this.pinnedProjectIds().has(project.id);
  }

  /** Pin or unpin a project and remember the choice for future visits. */
  toggleProjectPinned(project: Project): void {
    const next = new Set(this.pinnedProjectIds());
    if (next.has(project.id)) {
      next.delete(project.id);
    } else {
      next.add(project.id);
    }
    this.pinnedProjectIds.set(next);
    try {
      localStorage.setItem(
        PINNED_PROJECTS_STORAGE_KEY,
        JSON.stringify([...next])
      );
    } catch {
      // Storage may be unavailable (private mode, quota); the in-memory
      // signal still applies for this session.
    }
  }

  // Private state - debounced search term derived from the signal form field
  private readonly searchTerm = computed(() =>
    this.searchForm.search().value()
  );

  /** Latch so the home tour is offered at most once per visit. */
  private tutorialOffered = false;

  /** When the project list was last re-read on the tab becoming visible. */
  private lastVisibleRefreshAt = 0;

  constructor() {
    // A project list that failed to load (opened offline with nothing
    // cached) loads again by itself once the network is back.
    let wasOnline = this.network.online();
    effect(() => {
      const online = this.network.online();
      if (online && !wasOnline && this.loadError) {
        untracked(() => void this.loadProjects());
      }
      wasOnline = online;
    });

    // Projects created on another device only reach this one when the list is
    // re-read, so re-read it whenever the app comes back into view (switching
    // tabs, or resuming the installed app on a phone).
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        this.refreshListOnVisible();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener('visibilitychange', onVisibilityChange)
    );

    // Offer the home tour once the user state has resolved on a desktop
    // viewport. Reactive rather than a one-shot check because auth state and
    // the breakpoint both settle asynchronously during boot.
    effect(() => {
      if (
        this.tutorialOffered ||
        this.isInitializing() ||
        !this.isAuthenticated() ||
        this.isMobile()
      ) {
        return;
      }
      // The signal can lag the real viewport briefly at startup; skip without
      // latching so the effect retries when the breakpoint signal updates.
      if (
        this.breakpointObserver.isMatched([
          Breakpoints.XSmall,
          Breakpoints.Small,
        ])
      ) {
        return;
      }
      this.tutorialOffered = true;
      this.tutorialService.maybeAutoStart('home', { isMobile: false });
    });
  }

  ngOnInit() {
    void this.loadProjects().then(() => this.openRequestedLogin());
    this.setupBreakpointObserver();
    this.activationService.initialize().catch(() => {});
  }

  /** `/?showLogin=true`, where account recovery sends people to sign in. */
  private openRequestedLogin(): void {
    if (this.route.snapshot.queryParamMap.get('showLogin') !== 'true') return;
    // Taken off the address so that a reload doesn't ask again
    void this.router.navigate([], {
      queryParams: { showLogin: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    if (!this.isAuthenticated()) this.openLoginDialog();
  }

  async loadProjects() {
    // Returning to home with a list already loaded: show it straight away and
    // re-read it alongside the collaboration data, so a project created on
    // another device appears without a page reload.
    if (
      this.projectService.initialized() &&
      this.projectService.projects().length > 0
    ) {
      this.isInitializing.set(false);
      await Promise.all([
        this.reloadProjectListQuietly(),
        this.loadCollaborationData(),
      ]);
      this.triggerCoverSync();
      return;
    }

    // Initialize user state from cache/server first
    // This ensures isAuthenticated() is accurate after a fresh page load
    try {
      await this.userService.initialize();
    } catch {
      // Initialization failed (e.g., session expired) - user will see welcome content
      this.isInitializing.set(false);
      return;
    } finally {
      // User initialization is complete, we can now show the appropriate content
      this.isInitializing.set(false);
    }

    // Only load projects if user is authenticated
    if (!this.isAuthenticated()) {
      return;
    }

    this.loadError = false;
    try {
      await this.projectService.loadProjects();
      // Also load collaboration data
      await this.loadCollaborationData();
      this.triggerCoverSync();
    } catch (error: unknown) {
      // Check if this is a session expired error
      if (
        error instanceof ProjectServiceError &&
        error.code === 'SESSION_EXPIRED'
      ) {
        // Don't set loadError for session expired errors
        // The auth interceptor will handle the redirect to welcome page
        console.warn(
          'Session expired while loading projects, user will be redirected'
        );
        return;
      }

      this.loadError = true;
      console.error('Failed to load projects:', error);
    }
  }

  /**
   * Pull-to-refresh handler for the cover grid.
   *
   * Deliberately goes round `loadProjects()`: that short-circuits once the
   * service already holds projects, so it would never refetch the list -- the
   * one thing the gesture exists to do. `reloadProjects()` always re-reads,
   * which in local mode means picking up projects added in another tab.
   *
   * In server mode it also triggers the same sync as the Sync All button, so
   * the gesture is an alternative to reaching for that button.
   *
   * A failed refresh keeps the grid we already have rather than replacing it
   * with the error state.
   */
  protected readonly refreshProjects = async (): Promise<void> => {
    if (!this.isAuthenticated()) return;

    try {
      if (this.setupService.getMode() === 'cloud') {
        // Pull from the user's own cloud storage first, then read what landed.
        await this.cloudSync.syncNow();
      }
      await this.projectService.reloadProjects();
      // The gesture equivalent of pressing Sync All, so it kicks the same
      // sync. Fire-and-forget like the button: progress belongs to the header
      // sync button, which is where the user already looks for it, not to an
      // indicator pinned over the grid for however long a sync takes.
      //
      // canSyncAll() already covers offline, already-syncing and
      // nothing-activated, so a pull in any of those states quietly refreshes
      // the list instead of scolding the user the way the button does.
      if (this.canSyncAll()) {
        void this.syncQueueService.syncAllProjects(this.getActivatedProjects());
      }
      await this.loadCollaborationData();
      this.triggerCoverSync();
      this.loadError = false;
    } catch (error: unknown) {
      if (
        error instanceof ProjectServiceError &&
        error.code === 'SESSION_EXPIRED'
      ) {
        // The auth interceptor redirects to the welcome page from here.
        return;
      }

      console.error('Failed to refresh projects:', error);
      this.snackBar.open(
        this.transloco.translate('home.snackbar.refreshFailed'),
        this.transloco.translate('dismiss'),
        { duration: 3000 }
      );
    }
  };

  setupBreakpointObserver() {
    this.breakpointObserver
      .observe([Breakpoints.XSmall, Breakpoints.Small])
      .pipe(takeUntil(this.destroy$))
      .subscribe(result => {
        this.isMobile.set(result.matches);
      });
  }

  /** Start the home-screen tour (from the empty state's button). */
  protected startTutorial(): void {
    this.tutorialService.start('home');
  }

  toggleMobileSearch(): void {
    this.mobileSearchActive.set(!this.mobileSearchActive());
    // Clear search when closing
    if (!this.mobileSearchActive()) {
      this.searchForm.search().value.set('');
    }
  }

  /**
   * Trigger background sync of project cover images.
   * Only syncs covers that are not already cached in IndexedDB.
   */
  private triggerCoverSync(): void {
    if (this.isServerMode() && this.isAuthenticated()) {
      this.coverSyncService
        .syncCovers(this.projectService.projects())
        .catch(() => {});
    }
  }

  /**
   * Re-read the project list, keeping what is on screen if that fails (the
   * failure is already logged by the project service).
   */
  private async reloadProjectListQuietly(): Promise<void> {
    try {
      await this.projectService.reloadProjects();
    } catch (error: unknown) {
      console.warn('Failed to refresh the project list:', error);
    }
  }

  /**
   * Re-read the project and collaboration lists when the app comes back into
   * view. At most once a minute, so flicking between windows does not refetch
   * every time, and never while signed out, offline or before the first load.
   */
  private refreshListOnVisible(): void {
    const now = Date.now();
    if (
      now - this.lastVisibleRefreshAt < VISIBLE_REFRESH_MIN_INTERVAL_MS ||
      !this.isAuthenticated() ||
      !this.network.online() ||
      !this.projectService.initialized()
    ) {
      return;
    }
    this.lastVisibleRefreshAt = now;
    void Promise.all([
      this.reloadProjectListQuietly(),
      this.loadCollaborationData(),
    ]);
  }

  /**
   * Sync all activated projects (owned and shared) with the server.
   * Only projects that have been activated on this device are synced.
   *
   * The project list is re-read first, so projects created on another device
   * appear even when there is nothing on this one to sync yet.
   */
  async syncAllProjects(): Promise<void> {
    if (!this.network.online()) {
      this.snackBar.open(
        this.transloco.translate('home.snackbar.syncAllOffline'),
        this.transloco.translate('dismiss'),
        { duration: 5000 }
      );
      return;
    }

    // A second click while the list is still loading would start a second
    // sync once the first finishes.
    if (this.refreshingForSync()) return;
    this.refreshingForSync.set(true);
    try {
      await Promise.all([
        this.reloadProjectListQuietly(),
        this.loadCollaborationData(),
      ]);
    } finally {
      this.refreshingForSync.set(false);
    }

    const activated = this.getActivatedProjects();

    if (activated.length === 0) {
      this.snackBar.open(
        this.transloco.translate('home.snackbar.noActivatedToSync'),
        this.transloco.translate('dismiss'),
        {
          duration: 3000,
        }
      );
      return;
    }

    void this.syncQueueService.syncAllProjects(activated);
  }

  /**
   * Get all projects (owned + shared) that are activated on this device.
   */
  private getActivatedProjects(): Project[] {
    const ownProjects = this.projectService.projects();
    const sharedProjects = this.collaboratedProjects();

    const sharedAsProjects: Project[] = sharedProjects.map(cp => ({
      id: cp.projectId,
      slug: cp.projectSlug,
      title: cp.projectTitle,
      description: null,
      username: cp.ownerUsername,
      coverImage: null,
      createdDate: new Date(cp.acceptedAt).toISOString(),
      updatedDate: new Date(cp.acceptedAt).toISOString(),
    }));

    const all = [...ownProjects, ...sharedAsProjects];

    if (!this.activationService.isActivationRequired()) {
      return all;
    }

    return all.filter(p =>
      this.activationService.isActivated(`${p.username}/${p.slug}`)
    );
  }

  /**
   * Check whether a project is activated on this device.
   */
  isProjectActivated(project: Project): boolean {
    return this.activationService.isActivated(
      `${project.username}/${project.slug}`
    );
  }

  /**
   * Arrow-function version of the activation check, suitable for passing
   * as an input binding to child components (keeps `this` bound).
   */
  readonly isProjectKeyActivated = (projectKey: string): boolean =>
    this.activationService.isActivated(projectKey);

  /**
   * Handle project card click: the cover is lifted out of the grid and put on
   * show, whether or not the project is on this device — a project that is
   * not offers to download itself from there. Suppresses the click if it was
   * triggered by a long-press.
   */
  onProjectClick(
    project: Project,
    event: Event,
    card?: ProjectCardComponent
  ): void {
    if (card?.wasLongPress()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    this.openProject(
      project,
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    );
  }

  /**
   * Handle long-press on an activated project — offer to deactivate.
   */
  onProjectLongPress(project: Project): void {
    if (!this.isProjectActivated(project)) {
      return;
    }
    void this.promptDeactivate(project);
  }

  /**
   * Handle "Download to this device" chosen from a card/tile kebab menu.
   * If the project is already activated, this is a no-op.
   *
   * A card can be lifted, so it gets the same cover the reader would have got
   * by clicking it, with the download offered on the front. The side nav has
   * no cover to lift, so it falls back to the dialog.
   */
  onProjectActivateRequested(
    project: Project,
    card?: ProjectCardComponent
  ): void {
    if (this.isProjectActivated(project)) return;
    if (card) {
      this.openProject(project, card.hostElement);
      return;
    }
    this.promptActivate(project);
  }

  /**
   * Handle "Deactivate on this device" chosen from a card/tile kebab menu.
   * If the project is not activated, this is a no-op.
   */
  onProjectDeactivateRequested(project: Project): void {
    if (!this.isProjectActivated(project)) return;
    void this.promptDeactivate(project);
  }

  /**
   * Open the activation confirmation dialog and sync on confirm.
   */
  private promptActivate(project: Project): void {
    const dialogRef = this.dialog.open(ConfirmationDialogComponent, {
      data: {
        title: this.transloco.translate('home.dialogs.activateTitle'),
        message: this.transloco.translate('home.dialogs.activateMessage', {
          title: project.title,
        }),
        confirmText: this.transloco.translate('home.dialogs.activate'),
        cancelText: this.transloco.translate('cancel'),
      } satisfies ConfirmationDialogData,
    });

    // Show a "Calculating..." indicator immediately while the size is fetched
    // (only in server mode where the fetch actually runs).
    if (!this.isLocalMode()) {
      dialogRef.componentInstance?.setDetails?.([
        this.transloco.translate('home.dialogs.calculatingSize'),
      ]);
    }

    // Load the approximate size the project will occupy in local storage and
    // surface it in the dialog. On failure, show an error message.
    void this.fetchActivationSize(project).then(size => {
      if (size) {
        dialogRef.componentInstance?.setDetails?.([
          this.transloco.translate('home.dialogs.activateSize', {
            sizeText: formatBytes(size.totalBytes),
          }),
        ]);
      } else if (!this.isLocalMode()) {
        dialogRef.componentInstance?.setDetails?.([
          this.transloco.translate('home.dialogs.sizeUnavailable'),
        ]);
      }
    });

    dialogRef.afterClosed().subscribe((confirmed: boolean) => {
      if (confirmed) {
        void this.activateAndSync(project);
      }
    });
  }

  /**
   * Fetch the approximate server-side size (data + media) for a project so the
   * activation dialog can tell the user roughly how much local storage the
   * download will use. Returns null on any failure.
   */
  private async fetchActivationSize(
    project: Project
  ): Promise<{ totalBytes: number } | null> {
    if (this.isLocalMode()) return null;
    try {
      return await firstValueFrom(
        this.projectsService.getProjectStorageSize(
          project.username,
          project.slug
        )
      );
    } catch {
      return null;
    }
  }

  /**
   * Handle "Delete project" chosen from a card/tile kebab menu.

  /**
   * Open the deactivation confirmation dialog and purge on confirm. Resolves
   * once the answer has been acted on, so a lifted cover can show the project
   * as gone from this device the moment it is.
   *
   * Dropping a project only makes sense where something else is holding it,
   * so whatever only this device has is sent before the question is asked.
   * A browser-only profile has no server behind it, so there the purge would
   * take the only copy there is — the menus do not offer it, and neither
   * does this.
   */
  private promptDeactivate(project: Project): Promise<void> {
    if (!this.activationService.isActivationRequired()) {
      return Promise.resolve();
    }

    const dialogRef = this.dialog.open(ConfirmationDialogComponent, {
      data: {
        title: this.transloco.translate('home.dialogs.deactivateTitle'),
        message: this.transloco.translate('home.dialogs.deactivateMessage', {
          title: project.title,
        }),
        confirmText: this.transloco.translate('home.dialogs.deactivate'),
        cancelText: this.transloco.translate('cancel'),
        check: onProgress =>
          this.localCopyCheck.checkProject(project, onProgress),
      } satisfies ConfirmationDialogData,
    });

    return new Promise<void>(resolve => {
      dialogRef.afterClosed().subscribe((confirmed: boolean) => {
        if (!confirmed) {
          resolve();
          return;
        }
        void this.deactivateProject(project).finally(() => resolve());
      });
    });
  }

  /**
   * Activate a project and immediately sync it.
   */
  private async activateAndSync(project: Project): Promise<void> {
    const projectKey = `${project.username}/${project.slug}`;
    try {
      await this.activationService.activate(projectKey);
      if (this.setupService.getMode() === 'cloud') {
        // Pulled before resolving, so the lifted cover's "Downloading" lasts
        // until the documents are actually on this device.
        await this.cloudSync.syncProject(projectKey);
      } else {
        this.syncQueueService.syncAllProjects([project]).catch(() => {});
      }
      this.snackBar.open(
        this.transloco.translate('home.snackbar.activatedSyncing', {
          title: project.title,
        }),
        this.transloco.translate('dismiss'),
        { duration: 3000 }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate('home.snackbar.activateFailed'),
        this.transloco.translate('dismiss'),
        {
          duration: 3000,
        }
      );
    }
  }

  /**
   * Deactivate a project and purge its local data.
   */
  private async deactivateProject(project: Project): Promise<void> {
    const projectKey = `${project.username}/${project.slug}`;
    try {
      await this.activationService.deactivate(projectKey);
      await this.purgeProjectLocalData(project);
      this.snackBar.open(
        this.transloco.translate('home.snackbar.deactivated', {
          title: project.title,
        }),
        this.transloco.translate('dismiss'),
        { duration: 3000 }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate('home.snackbar.deactivateFailed'),
        this.transloco.translate('dismiss'),
        {
          duration: 3000,
        }
      );
    }
  }

  /**
   * Remove all local data for a project: Yjs IndexedDB databases (prefixed
   * elements + unprefixed prose documents + worldbuilding), media blobs, sync
   * state/tombstones, and snapshots. The cover and the project list entry are
   * intentionally left so the tile can still be rendered and re-activated.
   */
  private async purgeProjectLocalData(project: Project): Promise<void> {
    const username = project.username;
    const slug = project.slug;
    const prefix = this.storageContext.getPrefix();
    const projectKey = `${username}/${slug}`;

    // Close the in-memory documents so their IndexedDB connections don't block
    // database deletion, and nobody writes into a document that isn't stored
    // when the project is downloaded or imported again.
    await this.localElementsService
      .closeConnection(username, slug)
      .catch(() => {});
    await this.worldbuilding.closeProject(username, slug);

    // Delete every IndexedDB database that belongs to this project:
    //  - elements/metadata:  {prefix}username:slug:elements
    //  - prose documents:    {prefix}username:slug:{elementId}
    //  - worldbuilding:      {prefix}worldbuilding:username:slug:{id}
    if ('databases' in indexedDB) {
      try {
        const allDbs = await indexedDB.databases();
        const matches = (name: string): boolean =>
          name.startsWith(`${prefix}${username}:${slug}:`) ||
          name.startsWith(`${prefix}worldbuilding:${username}:${slug}:`);

        // Separate databases, so the deletions are independent.
        await Promise.all(
          allDbs
            .filter(db => db.name && matches(db.name))
            .map(
              db =>
                new Promise<void>(resolve => {
                  const req = indexedDB.deleteDatabase(db.name!);
                  req.onsuccess = () => resolve();
                  req.onerror = () => resolve();
                  req.onblocked = () => resolve();
                })
            )
        );
      } catch {
        // Best effort
      }
    }

    // Media blobs (cover, images, published exports).
    await this.localStorageService
      .deleteProjectMedia(projectKey)
      .catch(() => {});

    // Sync state + tombstones.
    await this.projectSyncService.deleteSyncState(projectKey).catch(() => {});
    if (this.setupService.getMode() === 'cloud') {
      await this.cloudSync.forgetProject(username, slug).catch(() => {});
    }
    await this.projectSyncService.removeTombstone(projectKey).catch(() => {});

    // Snapshots.
    await this.localSnapshotService
      .deleteAllForProject(projectKey)
      .catch(() => {});
  }

  /**
   * Handle "Delete project" chosen from a card/tile kebab menu.
   * Opens a typed-confirmation dialog, then deletes the project
   * on the server (and purges local data + deactivates on success).
   */
  onProjectDeleteRequested(project: Project): void {
    void this.promptDeleteProject(project);
  }

  /**
   * Open the delete confirmation dialog and run the full delete on confirm.
   * Requires the user to type the project slug to confirm.
   */
  private async promptDeleteProject(project: Project): Promise<boolean> {
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('home.dialogs.deleteTitle'),
      message: this.transloco.translate('home.dialogs.deleteMessage', {
        title: project.title,
        slug: project.slug,
      }),
      confirmText: this.transloco.translate('home.dialogs.delete'),
      cancelText: this.transloco.translate('cancel'),
      requireConfirmationText: project.slug,
    });

    if (!confirmed) return false;

    const projectKey = `${project.username}/${project.slug}`;
    try {
      await this.projectService.deleteProject(project.username, project.slug);

      // Best-effort: deactivate on this device and purge local data so
      // stale Yjs databases / sync state / media don't linger.
      await this.activationService.deactivate(projectKey).catch(() => {});
      await this.purgeProjectLocalData(project);

      this.snackBar.open(
        this.transloco.translate('home.snackbar.deleted', {
          title: project.title,
        }),
        this.transloco.translate('dismiss'),
        { duration: 3000 }
      );

      // Reload collaboration data to keep the project list consistent.
      await this.loadCollaborationData().catch(() => {});
      return true;
    } catch {
      this.snackBar.open(
        this.transloco.translate('home.snackbar.deleteFailed'),
        this.transloco.translate('dismiss'),
        { duration: 5000 }
      );
      return false;
    }
  }

  /**
   * Cancel the current sync operation
   */
  cancelSync(): void {
    this.syncQueueService.cancelSync();
    this.snackBar.open(
      this.transloco.translate('home.snackbar.syncCancelled'),
      this.transloco.translate('dismiss'),
      { duration: 3000 }
    );
  }

  /**
   * Pick a project up off the grid: its cover is lifted out and shown beside
   * the project's details, and opening it is a second, deliberate step. With
   * no card to lift — nothing to measure — this is a plain navigation.
   *
   * The lifted cover carries the grid's own actions with it, rather than
   * reaching for the services behind them: it is drawn from the app shell,
   * which loads before any page does.
   */
  private openProject(project: Project, card: HTMLElement | null): void {
    if (!card) {
      void this.selectProject(project);
      return;
    }

    const shared =
      this.allProjects().find(item => item.project.id === project.id)
        ?.isShared ?? false;

    this.coverOpen.select(
      card,
      {
        title: project.title,
        username: project.username,
        description: project.description,
        activated: computed(() => this.isProjectActivated(project)),
        pinned: computed(() => this.isProjectPinned(project)),
        activationRequired: this.activationService.isActivationRequired(),
        shared,
        actions: {
          togglePin: () => this.toggleProjectPinned(project),
          // The lifted cover is the reader's confirmation, so this downloads
          // straight away rather than asking again.
          activate: () => this.activateAndSync(project),
          deactivate: () => this.promptDeactivate(project),
          delete: () => this.promptDeleteProject(project),
        },
        size: () =>
          this.fetchActivationSize(project).then(
            size => size?.totalBytes ?? null
          ),
      },
      () => this.selectProject(project)
    );
  }

  /** Navigate to a project. Resolves to whether the project page was reached. */
  selectProject(project: Project): Promise<boolean> {
    return this.router.navigate([project.username || '', project.slug || ''], {
      onSameUrlNavigation: 'reload',
      skipLocationChange: false,
      replaceUrl: false,
    });
  }

  openNewProjectDialog(): void {
    void this.router.navigate(['/create-project']);
  }

  importProject(): void {
    const user = this.userService.currentUser();
    void this.dialogGateway
      .openImportProjectDialog(user?.username)
      .then(result => {
        if (result?.success && result.slug) {
          this.snackBar
            .open(
              this.transloco.translate('home.snackbar.projectImported'),
              this.transloco.translate('home.snackbar.view'),
              {
                duration: 5000,
              }
            )
            .onAction()
            .subscribe(() => {
              const username = user?.username ?? 'offline';
              void this.router.navigate(['/', username, result.slug]);
            });
          // Reload project list
          void this.loadProjects();
        }
      });
  }

  openLoginDialog(): void {
    const dialogRef = this.dialog.open(LoginDialogComponent, {
      autoFocus: true,
      disableClose: false,
      panelClass: 'login-dialog-panel',
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result === 'register') {
        // User wants to switch to register dialog
        this.openRegisterDialog();
      } else if (result === true) {
        // Login successful - reload projects
        void this.loadProjects();
      }
    });
  }

  openRegisterDialog(): void {
    const dialogRef = this.dialog.open(RegisterDialogComponent, {
      autoFocus: true,
      disableClose: false,
      panelClass: 'register-dialog-panel',
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result === 'login') {
        // User wants to switch to login dialog
        this.openLoginDialog();
      } else if (result === true) {
        // Registration successful - reload projects
        void this.loadProjects();
      }
    });
  }

  navigateToLogin(): void {
    this.openLoginDialog();
  }

  navigateToRegister(): void {
    this.openRegisterDialog();
  }

  /**
   * Load pending invitations and collaborated projects.
   * Skipped in offline mode since collaboration requires a server.
   */
  async loadCollaborationData(): Promise<void> {
    // Skip collaboration API calls in offline mode
    if (isLocalOrCloudMode(this.setupService.getMode())) {
      return;
    }

    if (!this.isAuthenticated()) {
      return;
    }

    this.loadingInvitations.set(true);
    try {
      const [invitations, collaborated] = await Promise.all([
        firstValueFrom(this.collaborationApiService.getPendingInvitations()),
        firstValueFrom(this.collaborationApiService.getCollaboratedProjects()),
      ]);
      this.pendingInvitations.set(invitations);
      this.collaboratedProjects.set(collaborated);
    } catch (error) {
      console.error('Failed to load collaboration data:', error);
    } finally {
      this.loadingInvitations.set(false);
    }
  }

  /**
   * Accept a project invitation
   */
  async acceptInvitation(invitation: PendingInvitation): Promise<void> {
    try {
      await firstValueFrom(
        this.collaborationApiService.acceptInvitation(invitation.projectId)
      );
      // Remove from pending invitations
      this.pendingInvitations.update(invitations =>
        invitations.filter(i => i.projectId !== invitation.projectId)
      );
      // Reload collaborated projects
      const collaborated = await firstValueFrom(
        this.collaborationApiService.getCollaboratedProjects()
      );
      this.collaboratedProjects.set(collaborated);
      this.snackBar.open(
        this.transloco.translate('home.snackbar.nowCollaborator', {
          title: invitation.projectTitle,
        }),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } catch (error) {
      console.error('Failed to accept invitation:', error);
      this.snackBar.open(
        this.transloco.translate('home.snackbar.acceptInvitationFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  /**
   * Decline a project invitation
   */
  async declineInvitation(invitation: PendingInvitation): Promise<void> {
    try {
      await firstValueFrom(
        this.collaborationApiService.declineInvitation(invitation.projectId)
      );
      // Remove from pending invitations
      this.pendingInvitations.update(invitations =>
        invitations.filter(i => i.projectId !== invitation.projectId)
      );
      this.snackBar.open(
        this.transloco.translate('home.snackbar.invitationDeclined'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } catch (error) {
      console.error('Failed to decline invitation:', error);
      this.snackBar.open(
        this.transloco.translate('home.snackbar.declineInvitationFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  /**
   * Navigate to a collaborated project
   */
  openCollaboratedProject(project: CollaboratedProject): void {
    void this.router.navigate([project.ownerUsername, project.projectSlug]);
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }
}

function readStoredSortOrder(): ProjectSortOrder {
  try {
    const stored = localStorage.getItem(PROJECT_SORT_STORAGE_KEY);
    if (stored && (PROJECT_SORT_ORDERS as readonly string[]).includes(stored)) {
      return stored as ProjectSortOrder;
    }
  } catch {
    // Fall through to the default when storage is unavailable
  }
  return 'updated';
}

function readStoredPinnedIds(): ReadonlySet<string> {
  try {
    const stored = localStorage.getItem(PINNED_PROJECTS_STORAGE_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return new Set(
          parsed.filter((id): id is string => typeof id === 'string')
        );
      }
    }
  } catch {
    // Fall through to an empty set when storage is unavailable or corrupt
  }
  return new Set();
}

function toTimestamp(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Return a new array of project items ordered per `order`. Ties fall back to
 * title so the result is stable and predictable regardless of input order.
 */
function sortProjectItems<T extends { project: Project }>(
  items: T[],
  order: ProjectSortOrder
): T[] {
  const byTitle = (a: T, b: T) =>
    a.project.title.localeCompare(b.project.title, undefined, {
      sensitivity: 'base',
    });
  return [...items].sort((a, b) => {
    if (order === 'title') return byTitle(a, b);
    const key = order === 'created' ? 'createdDate' : 'updatedDate';
    const diff = toTimestamp(b.project[key]) - toTimestamp(a.project[key]);
    return diff !== 0 ? diff : byTitle(a, b);
  });
}
