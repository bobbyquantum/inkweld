import { BreakpointObserver } from '@angular/cdk/layout';
import { Location, NgTemplateOutlet } from '@angular/common';
import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  HostListener,
  inject,
  Injector,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
  ViewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSidenav, MatSidenavModule } from '@angular/material/sidenav';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
  RouterModule,
  RouterOutlet,
} from '@angular/router';
import { ConnectionStatusComponent } from '@components/connection-status/connection-status.component';
import { ElementTreeMenuComponent } from '@components/element-tree-menu/element-tree-menu.component';
import { PresenceIndicatorComponent } from '@components/presence-indicator/presence-indicator.component';
import { ProjectTreeComponent } from '@components/project-tree/project-tree.component';
import { UnreadableNoticeComponent } from '@components/unreadable-notice/unreadable-notice.component';
import { UserMenuComponent } from '@components/user-menu/user-menu.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type Element, ElementType, type ProjectAccess } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LoggerService } from '@services/core/logger.service';
import { PopoutService } from '@services/core/popout.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { SettingsService } from '@services/core/settings.service';
import { TutorialService } from '@services/core/tutorial.service';
import { addressOf, isAside } from '@services/local/copy-plan';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  type CopyMoving,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { DocumentService } from '@services/project/document.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { HomePageDraftService } from '@services/project/home-page-draft.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ZenModeService } from '@services/project/zen-mode.service';
import { appUrl } from '@utils/app-base';
import {
  isUrlOfProject,
  type ProjectPageState,
  projectRouteCommands,
  projectUrlSegments,
  tabRouteCommands,
  urlAtAddress,
} from '@utils/tab-route';
import { filter, Subject, type Subscription, takeUntil } from 'rxjs';

import { DocumentElementEditorComponent } from '../../components/document-element-editor/document-element-editor.component';
import { DocumentSyncState } from '../../models/document-sync-state';
import {
  createDefaultPublishPlan,
  defaultAuthorName,
  type PublishPlan,
} from '../../models/publish-plan';
import { CloudSyncEngineService } from '../../services/cloud-sync/cloud-sync-engine.service';
import { PROJECT_LIST_KEY } from '../../services/cloud-sync/cloud-sync-failures';
import { projectKeyOf } from '../../services/cloud-sync/cloud-sync-layout';
import { CommandRegistryService } from '../../services/core/command-registry.service';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { FindInDocumentService } from '../../services/core/find-in-document.service';
import { ProjectSearchService } from '../../services/core/project-search.service';
import { PROJECT_COMMAND_CONTEXT } from '../../services/core/quick-open.service';
import { StorageContextService } from '../../services/core/storage-context.service';
import { RecentFilesService } from '../../services/project/recent-files.service';
import { MediaAutoSyncService } from '../../services/sync/media-auto-sync.service';
import { StorageUsageService } from '../../services/user/storage-usage.service';
import { UnifiedUserService } from '../../services/user/unified-user.service';
import {
  buildProjectCommands,
  type ProjectCommandHost,
} from './project-commands';
import { TabInterfaceComponent } from './tabs/tab-interface.component';

/** sessionStorage: the new address of a project, until its page has said so */
const NEW_ADDRESS_KEY = 'inkweld-new-address';

/** How long the browser may take to store what was open at the old address. */
const STORING_LIMIT_MS = 5_000;

/** URL segments of the tabs that show one element of the project. */
const ELEMENT_TAB_PATHS = new Set([
  'document',
  'folder',
  'worldbuilding',
  'canvas',
  'timeline',
  'relationship-chart',
]);

@Component({
  selector: 'app-project',
  templateUrl: './project.component.html',
  styleUrls: ['./project.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    NgTemplateOutlet,
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatSidenavModule,
    MatTabsModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatToolbarModule,
    MatTooltipModule,
    TranslocoModule,
    ConnectionStatusComponent,
    PresenceIndicatorComponent,
    ProjectTreeComponent,
    DocumentElementEditorComponent,
    RouterModule,
    UserMenuComponent,
    RouterOutlet,
    TabInterfaceComponent,
    ElementTreeMenuComponent,
    UnreadableNoticeComponent,
  ],
})
export class ProjectComponent implements OnInit, OnDestroy, AfterViewInit {
  protected readonly projectState = inject(ProjectStateService);
  protected readonly documentService = inject(DocumentService);
  protected readonly recentFilesService = inject(RecentFilesService);
  protected readonly storageUsage = inject(StorageUsageService);
  private readonly userService = inject(UnifiedUserService);
  protected readonly breakpointObserver = inject(BreakpointObserver);
  protected readonly snackBar = inject(MatSnackBar);
  protected readonly route = inject(ActivatedRoute);
  protected readonly router = inject(Router);
  private readonly location = inject(Location);
  protected readonly projectService = inject(UnifiedProjectService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);
  private readonly settingsService = inject(SettingsService);
  private readonly projectSearchService = inject(ProjectSearchService);
  private readonly commandRegistry = inject(CommandRegistryService);
  private readonly findInDocument = inject(FindInDocumentService);
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private readonly autoSnapshotService = inject(AutoSnapshotService);
  private readonly mediaAutoSync = inject(MediaAutoSyncService);
  private readonly activationService = inject(ProjectActivationService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly logger = inject(LoggerService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly tutorialService = inject(TutorialService);
  private readonly popoutService = inject(PopoutService);
  private readonly zenModeService = inject(ZenModeService);
  private readonly homePageDraft = inject(HomePageDraftService);
  protected readonly publicContext = inject(PublicProjectContextService);
  private readonly browserTitle = inject(Title);
  private readonly injector = inject(Injector);

  @ViewChild(MatSidenav) sidenav!: MatSidenav;

  /**
   * True when this window is a popped-out single document. The project shell
   * (sidebar, tab bar, toolbar) is suppressed and only the editor is shown.
   */
  protected readonly isPopout = this.popoutService.isPopout;

  /** Document element id in the current URL, else null. */
  private readonly urlDocumentId = signal<string | null>(null);

  /** Element id named by the URL, whichever kind of tab it opens. */
  private readonly urlElementId = signal<string | null>(null);

  /**
   * Whether the URL names an element that isn't in the project: a link to one
   * that was deleted or moved to the Trash. Without a notice its tab would
   * open an editor on nothing. Only decided on an up-to-date element list; a
   * device that is still catching up may just not know the element yet. A
   * server project counts as synced a moment before its elements arrive, so
   * an empty list says nothing there; a local project's list is complete as
   * soon as it has loaded.
   */
  protected readonly urlElementMissing = computed(() => {
    const elementId = this.urlElementId();
    if (!elementId || this.projectState.isLoading()) return false;
    const elements = this.projectState.elements();
    const upToDate = this.isLocalMode()
      ? !!this.projectState.project() && !this.projectState.error()
      : this.projectSyncState() === DocumentSyncState.Synced &&
        elements.length > 0;
    return upToDate && !elements.some(element => element.id === elementId);
  });

  /** Document id the URL has already been turned into an open tab for. */
  private urlDocumentOpenedFor: string | null = null;

  public readonly isMobile = signal(false);
  public readonly isZenMode = signal(false);
  /** Zen mode's editor has taken over: nothing behind it can be reached. */
  protected readonly isBehindZenMode = this.zenModeService.editorOpen;
  public readonly showSidebar = signal(true);
  public readonly sidebarCollapsed = signal(false);

  /** Current project sync state - exposed for connection status display */
  protected readonly projectSyncState = this.projectState.getSyncState;
  /** Last connection error - shown in tooltip when sync fails */
  protected readonly lastConnectionError =
    this.projectState.getLastConnectionError;
  /** Whether we're in local-only mode (no server configured) */
  protected readonly isLocalMode = this.storageContext.isLocalMode;

  /**
   * Per-user "dense sidebar" preference. Opt-in only (defaults to false) so
   * the tightened tree rows are never forced on users who haven't chosen it.
   */
  protected readonly denseLayout = this.settingsService.denseLayout;

  /**
   * What the sync strap shows. In cloud sync mode it follows the cloud
   * engine: a problem (offline, error, credentials lost, sign-in to renew,
   * files of this project that couldn't be synced) renders as the offline
   * strip with a retry; otherwise the strap stays hidden.
   */
  protected readonly stripSyncState = computed<DocumentSyncState>(() => {
    if (!this.storageContext.isCloudMode()) return this.projectSyncState();
    const isOffline = this.isCloudSyncDown() || this.stripIncomplete();
    return isOffline ? DocumentSyncState.Local : DocumentSyncState.Synced;
  });

  private readonly isCloudSyncDown = computed(() => {
    switch (this.cloudSync.status()) {
      case 'offline':
      case 'disconnected':
      case 'paused':
      case 'outdated':
        return true;
      case 'error':
        // Otherwise only some files failed, perhaps of another project
        return this.cloudSync.failures().size === 0;
      default:
        return false;
    }
  });

  /** Cloud Sync works, but not for every file of this project */
  protected readonly stripIncomplete = computed(() => {
    const project = this.projectState.project();
    if (!project || !this.storageContext.isCloudMode()) return false;
    const failures = this.cloudSync.failures();
    return (
      !this.isCloudSyncDown() &&
      (failures.has(projectKeyOf(project.username, project.slug)) ||
        failures.has(PROJECT_LIST_KEY))
    );
  });

  /** The strap hides itself in local mode; cloud mode wants it visible */
  protected readonly stripIsLocalMode = computed(
    () => !this.storageContext.isCloudMode() && this.isLocalMode()
  );

  protected readonly stripLastError = computed(() => {
    if (!this.storageContext.isCloudMode()) return this.lastConnectionError();
    // The engine logs this one instead of storing it. The flag outlives the
    // status, which going offline or online replaces.
    if (this.cloudSync.folderOutdated()) {
      return this.transloco.translate('app.cloudSyncOutdatedDetail');
    }
    const project = this.projectState.project();
    return project && this.stripIncomplete()
      ? this.cloudSync.problemsOf(projectKeyOf(project.username, project.slug))
      : this.cloudSync.lastError();
  });

  /**
   * Last-known over-capacity state, surfaced on the sync strap. Only true on a
   * server that enforces sync capacity. Loaded once per account (see
   * `loadProjectIfActivated`), then kept fresh by quota refusals and meters.
   */
  protected readonly overQuota = this.storageUsage.overQuota;

  /** Elements document ID for storage stats hover. Only a server has them. */
  protected readonly elementsDocId = computed(() => {
    const project = this.projectState.project();
    if (!project || this.storageContext.isCloudMode()) return null;
    return `${project.username}:${project.slug}:elements`;
  });

  /** Pinned elements resolved from the current element list, in pin order. */
  protected readonly pinnedElements = computed(() => {
    const ids = this.projectState.pinnedElementIds();
    const elements = this.projectState.elements();
    return ids
      .map(id => elements.find(e => e.id === id))
      .filter((e): e is NonNullable<typeof e> => e !== undefined);
  });

  // Define a consistent breakpoint value for the application
  private readonly MOBILE_BREAKPOINT = '(max-width: 759px)';

  protected readonly destroy$ = new Subject<void>();
  protected readonly errorEffect = effect(() => {
    const error = this.projectState.error();
    if (error) {
      this.snackBar.open(error, this.transloco.translate('close'), {
        duration: 5000,
      });
    }
  });
  protected readonly DocumentSyncState = DocumentSyncState;
  private paramsSubscription?: Subscription;
  /** Removes this page's palette commands and leaves the project context. */
  private readonly commandCleanups: (() => void)[] = [];
  private hasUnsavedChanges = false;

  /** The server is asked where the copy is that isn't at this address. */
  protected readonly isLocating = signal(false);

  /** The copy of this project is getting another address, and the page too. */
  protected readonly isMoving = signal(false);
  private fullscreenListener?: () => void;

  // Sidebar width in pixels for the expanded desktop sidebar (single-outlet layout)
  protected readonly sidebarWidth = signal(300);
  private resizing = false;

  /** Latch so the workspace tour is offered at most once per visit. */
  private tutorialOffered = false;

  /** Project key whose restored tab has already been reopened. */
  private restoredTabRoutedFor: string | null = null;

  constructor() {
    // Offer the workspace tour once a project is loaded on a desktop
    // viewport. Reactive rather than a one-shot check because the project
    // and the breakpoint both settle asynchronously.
    effect(() => {
      if (
        this.publicContext.active() ||
        this.tutorialOffered ||
        !this.projectState.project() ||
        this.isMobile() ||
        this.isPopout()
      ) {
        return;
      }
      // The signal can lag the real viewport briefly at startup; skip without
      // latching so the effect retries when the breakpoint signal updates.
      if (this.breakpointObserver.isMatched(this.MOBILE_BREAKPOINT)) {
        return;
      }
      this.tutorialOffered = true;
      this.tutorialService.maybeAutoStart('project', { isMobile: false });
    });

    // Load saved sidebar collapsed state and width early in initialization
    if (!this.isMobile()) {
      const storedCollapsed = localStorage.getItem('sidebarCollapsed');
      if (storedCollapsed === 'true') {
        this.sidebarCollapsed.set(true);
      }
      const storedWidth = localStorage.getItem('sidebarWidth');
      if (storedWidth) {
        const parsed = Number.parseFloat(storedWidth);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.sidebarWidth.set(parsed);
        }
      }
    }

    effect(() => {
      const tabs = this.projectState.openTabs();
      const currentTabIndex = this.projectState.selectedTabIndex();
      let currentDocId: string | null = null;

      // Get the current document ID if we're looking at a document tab.
      // The home tab is an ordinary entry in openTabs, so the selected index
      // maps straight onto it.
      const currentTab = tabs[currentTabIndex];
      if (currentTab?.type === 'document' && currentTab.element) {
        currentDocId = currentTab.element.id;
      }

      if (currentDocId) {
        const status = this.documentService.getSyncStatusSignal(currentDocId)();
        this.hasUnsavedChanges =
          status === DocumentSyncState.Local &&
          this.documentService.hasUnsyncedChanges(currentDocId);
      } else {
        this.hasUnsavedChanges = false;
      }
    });

    // The tab bar turns a document URL into an open tab
    // (TabInterfaceComponent.updateSelectedTabFromUrl). A pop-out window, a
    // phone, or a desktop with tabs turned off has no tab bar, so nothing
    // else would: a deep link to a document that was not already open sat on
    // "Loading document..." forever. Wait for the project to finish loading,
    // then open the document the URL names. Re-runs on navigation so following a
    // breadcrumb (or the browser's Back button) lands on the right document.
    effect(() => {
      const elementId = this.urlDocumentId();
      if (!elementId) {
        this.urlDocumentOpenedFor = null;
        return;
      }
      if (
        !this.isPopout() &&
        !this.isMobile() &&
        untracked(() => this.useTabsDesktop())
      ) {
        return;
      }

      // The elements arrive before loading ends, and the end of the load
      // replaces the open tabs with the cached ones, so a tab opened earlier
      // would be dropped again.
      if (this.projectState.isLoading()) return;
      const elements = this.projectState.elements();
      // Opened once per arrival at the URL: later element edits (renames,
      // moves) must not reopen a tab the user has since closed.
      if (elementId === this.urlDocumentOpenedFor || elements.length === 0) {
        return;
      }

      const element = elements.find(e => e.id === elementId);
      if (!element) return;

      this.urlDocumentOpenedFor = elementId;
      // Untracked, and it must stay that way: openDocument reaches into the
      // recent-files list, which reads its own signal and then writes a fresh
      // array stamped with the current time. Tracked, that read becomes a
      // dependency of this effect and the write re-triggers it, spinning the
      // window forever. Only the signals read above should wake it.
      // Idempotent: selects the tab when the document is already open.
      untracked(() => this.projectState.openDocument(element));
    });

    // Reopen the tab that was active when the user left. The tab bar does
    // this itself (TabInterfaceComponent.syncInitialTab); without it — on
    // phones, or with desktop tabs turned off — nothing else would, and the
    // restored tab would sit unseen behind Home.
    effect(() => {
      const key = this.projectState.restoredTabsProjectKey();
      if (
        !key ||
        key === this.restoredTabRoutedFor ||
        this.isPopout() ||
        (!this.isMobile() && this.useTabsDesktop())
      ) {
        return;
      }
      this.restoredTabRoutedFor = key;
      untracked(() => this.openRestoredTab(key));
    });

    // A live cover can be out of date when its project opens. In a pop-out
    // window the main one takes care of it.
    effect(() => {
      if (
        this.projectState.coverSource() &&
        this.projectState.isOwner() &&
        !this.isPopout()
      ) {
        void this.startLiveCover();
      }
    });

    // Disable zen mode when switching tabs or closing tabs
    effect(() => {
      // Check if current tab can support zen mode
      if (this.isZenMode() && !this.canEnableZenMode()) {
        this.isZenMode.set(false);
      }

      // Trigger on tab changes - access to watch for changes
      this.projectState.selectedTabIndex();
      // Trigger on tab count changes - access to watch for changes
      this.projectState.openTabs();
    });
  }

  /**
   * Start the service that keeps a live cover up to date. Loaded only when it's
   * needed: it brings the canvas renderer into the page.
   */
  private async startLiveCover(): Promise<void> {
    try {
      const { CoverSourceService } =
        await import('@services/project/cover-source.service');
      this.injector.get(CoverSourceService);
    } catch (error) {
      this.logger.warn(
        'ProjectComponent',
        'The live cover could not be checked',
        error
      );
    }
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent) {
    if (this.hasUnsavedChanges && !this.isMoving()) {
      event.preventDefault();
      return '';
    }
    return true;
  }

  async canDeactivate(): Promise<boolean> {
    // Create auto-snapshots for any edited documents before leaving the project.
    // This runs in the CanDeactivate guard (not ngOnDestroy) because it must
    // complete *before* navigation commits and can still cancel the navigation
    // (unsaved-changes confirmation). The connection teardown itself lives in
    // ngOnDestroy, which fires on exit because no page is kept after leaving
    // it (see CustomRouteReuseStrategy).
    await this.autoSnapshotService.createAutoSnapshots();

    if (!this.hasUnsavedChanges) {
      return true;
    }

    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('project.exitConfirm.title'),
      message: this.transloco.translate('project.exitConfirm.message'),
      confirmText: this.transloco.translate('project.exitConfirm.leave'),
      cancelText: this.transloco.translate('project.exitConfirm.stay'),
    });

    return confirmed;
  }

  private async loadProjectIfActivated(
    username: string,
    slug: string
  ): Promise<void> {
    if (this.publicContext.active()) {
      await this.projectState.loadProject(username, slug);
      return;
    }
    const projectKey = `${username}/${slug}`;
    const isHere = await this.isOnThisDevice(projectKey);
    const address = this.addressOfChosen(projectKey);
    if (address !== projectKey) {
      this.goOnAt(address);
      return;
    }
    const isReady = isHere
      ? await this.finishMove(projectKey)
      : await this.bringHere(projectKey);
    if (!isReady) return;
    this.sayNewAddress(projectKey);

    this.logger.debug(
      'ProjectComponent',
      `Loading project ${username}/${slug}`
    );
    void this.projectState.loadProject(username, slug);

    // Start automated media sync for this project
    void this.mediaAutoSync.startAutoSync(`${username}/${slug}`);

    // Sync-capacity state for the strap — once per account, not per project.
    if (!this.isLocalMode() && !this.storageContext.isCloudMode()) {
      void this.storageUsage.ensureLoaded(this.userService.currentUser()?.id);
    }

    // No selectTab(0) here: loadProject already resets the selection, and
    // selectTab saves the (now empty) tab list over the cached tabs before
    // they can be restored. Tab selection comes from the restore and the URL.
  }

  /**
   * Whether the project was downloaded to this device. When the browser can't
   * tell, the project is opened, and the page says what it finds.
   */
  private async isOnThisDevice(projectKey: string): Promise<boolean> {
    try {
      // After a page load the list has to be read first
      await this.activationService.initialize();
    } catch {
      return true;
    }
    return this.activationService.isActivated(projectKey);
  }

  /**
   * Some of the project may still be at the address that it had before, if its
   * move was cut short. Without that, chapters would seem to be missing.
   * Resolves to whether the page still has to show it.
   */
  private async finishMove(projectKey: string): Promise<boolean> {
    if (!this.activationService.isArriving(projectKey)) return true;
    this.isLocating.set(true);
    let isWhole = false;
    try {
      const unfinished = await this.projectCopies.finishMoves();
      isWhole = !unfinished.has(projectKey);
    } catch (error) {
      this.logger.warn(
        'ProjectComponent',
        `Could not bring along the rest of ${projectKey}`,
        error
      );
    }
    this.isLocating.set(false);
    if (!isUrlOfProject(this.router.url, addressOf(projectKey))) return false;
    if (!isWhole) this.sayUnfinished(projectKey);
    return true;
  }

  /** Say why some of the project, or all of it, isn't shown. */
  private sayUnfinished(projectKey: string): void {
    // One message at a time, and this one matters more than the address
    if (sessionStorage.getItem(NEW_ADDRESS_KEY) === projectKey) {
      sessionStorage.removeItem(NEW_ADDRESS_KEY);
    }
    this.snackBar.open(
      this.transloco.translate('project.snackbar.moveUnfinished'),
      this.transloco.translate('close')
    );
  }

  /**
   * Where the project is by now that somebody has chosen on the bookshelf. Its
   * card has the old address until the copy has moved to a new one, and by then
   * another project can be at the old one.
   */
  private addressOfChosen(projectKey: string): string {
    // Somebody may have gone on to another project meanwhile
    if (!isUrlOfProject(this.router.url, addressOf(projectKey))) {
      return projectKey;
    }
    const state = this.location.getState() as ProjectPageState | null;
    const address = this.projectCopies.addressNow(projectKey, state?.projectId);
    return address && !isAside(address) ? address : projectKey;
  }

  /** Show the same page of the project at the address that it has by now. */
  private goOnAt(address: string): void {
    sessionStorage.setItem(NEW_ADDRESS_KEY, address);
    const url = urlAtAddress(this.router.url, addressOf(address));
    void this.router.navigateByUrl(url, { replaceUrl: true });
  }

  /**
   * The project isn't on this device under its address. That can be an old
   * address, or a new one, of a project that is. Resolves to whether this page
   * can show it now, and leaves it otherwise.
   */
  private async bringHere(projectKey: string): Promise<boolean> {
    this.isLocating.set(true);
    const address = await this.projectCopies.locate(projectKey);
    this.isLocating.set(false);
    // Somebody may have left the page meanwhile
    if (!isUrlOfProject(this.router.url, addressOf(projectKey))) return false;
    if (address === projectKey) return true;
    if (address) {
      this.goOnAt(address);
      return false;
    }
    // Tell the user WHY they were bounced — a silent redirect here reads
    // as the app mysteriously "going back to the main screen" (e.g. after
    // clearing browser data, activations are per-device and gone). A copy that
    // was set aside has a card there, which says more.
    if (!this.projectCopies.isSetAside(projectKey)) {
      this.snackBar.open(
        this.transloco.translate('project.snackbar.notActivated', {
          project: projectKey,
        }),
        this.transloco.translate('close'),
        { duration: 6000 }
      );
    }
    this.router.navigate(['/']).catch(() => undefined);
    return false;
  }

  /**
   * The copy that this page shows goes to another address. So does the page,
   * and it starts over there: whatever is open belongs to the old one.
   */
  private async followMove(move: CopyMoving): Promise<void> {
    const { from, done } = move;
    const isShown = () => isUrlOfProject(this.router.url, addressOf(from));
    if (!isShown() || this.publicContext.active()) return;
    this.isMoving.set(true);
    this.documentService.disconnect();
    this.projectState.disconnectSync();
    // What isn't there after a failure is brought along when the project is
    // opened at its new address. Where the copy was meant to go on to, another
    // project may still be.
    const to = await done.then(
      () => move.goal ?? move.to,
      () => move.to
    );
    // The browser would ask before it closes a page with something unsaved
    const stored = this.documentStorage.storeAll();
    const limit = new Promise(resolve => setTimeout(resolve, STORING_LIMIT_MS));
    await Promise.race([stored, limit]);
    // Somebody may have left the page meanwhile
    if (!isShown()) {
      this.isMoving.set(false);
      return;
    }

    if (isAside(to)) {
      globalThis.location.replace(appUrl('/'));
      return;
    }
    sessionStorage.setItem(NEW_ADDRESS_KEY, to);
    const url = urlAtAddress(this.router.url, addressOf(to));
    globalThis.location.replace(appUrl(url));
  }

  /** Say so when somebody changed the user's role. */
  private sayNewAccess({ canRead, canWrite }: ProjectAccess): void {
    let text = 'project.snackbar.viewOnly';
    if (canWrite) text = 'project.snackbar.canEdit';
    else if (!canRead) text = 'project.snackbar.accessLost';
    this.snackBar.open(
      this.transloco.translate(text),
      this.transloco.translate('close'),
      { duration: 10_000 }
    );
  }

  /** Say why the address isn't the one that was opened. */
  private sayNewAddress(projectKey: string): void {
    if (sessionStorage.getItem(NEW_ADDRESS_KEY) !== projectKey) return;
    sessionStorage.removeItem(NEW_ADDRESS_KEY);
    this.snackBar.open(
      this.transloco.translate('project.snackbar.newAddress', {
        address: projectKey,
      }),
      this.transloco.translate('close'),
      { duration: 6000 }
    );
  }

  ngOnInit() {
    if (this.publicContext.active()) {
      this.transloco
        .selectTranslate<string>('project.publicView.publicProject')
        .pipe(takeUntil(this.destroy$))
        .subscribe(title => this.browserTitle.setTitle(title));
    }
    this.logger.debug('ProjectComponent', 'ProjectComponent init');

    this.trackUrlDocumentId();
    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntil(this.destroy$)
      )
      .subscribe(() => this.trackUrlDocumentId());

    this.paramsSubscription = this.route.params.subscribe(params => {
      const username = params['username'] as string;
      const slug = params['slug'] as string;
      if (username && slug) {
        void this.loadProjectIfActivated(username, slug);
      }
    });

    // Add fullscreenchange event listener to handle when user presses Escape to exit fullscreen
    this.fullscreenListener = () => {
      // If fullscreen was exited and we're in zen mode, also exit zen mode
      if (!document.fullscreenElement && this.isZenMode()) {
        this.isZenMode.set(false);
      }
    };
    document.addEventListener('fullscreenchange', this.fullscreenListener);

    // Project commands for the palette. Entering the project context also
    // turns on quick open (Cmd/Ctrl + P) and project search
    // (Cmd/Ctrl + Shift + F), which are global commands.
    this.commandCleanups.push(
      this.commandRegistry.enterContext(PROJECT_COMMAND_CONTEXT),
      this.commandRegistry.register(
        buildProjectCommands(this.createCommandHost())
      )
    );

    this.projectState.accessChange$
      .pipe(takeUntil(this.destroy$))
      .subscribe(access => this.sayNewAccess(access));

    this.projectCopies.moves$
      .pipe(takeUntil(this.destroy$))
      .subscribe(move => void this.followMove(move));

    // Zen mode requests from inside tabs (e.g. the document status bar)
    this.zenModeService.toggleRequested$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => this.toggleZenMode());
  }

  ngAfterViewInit() {
    this.setupBreakpointObserver();
  }

  setupBreakpointObserver() {
    this.breakpointObserver
      .observe(this.MOBILE_BREAKPOINT)
      .pipe(takeUntil(this.destroy$))
      .subscribe(result => {
        this.isMobile.set(result.matches);
        if (this.sidenav) {
          if (result.matches) {
            this.sidenav.mode = 'over';
            void this.sidenav.close();
          } else {
            this.sidenav.mode = 'side';
            void this.sidenav.open();
          }
        }
      });
  }

  ngOnDestroy() {
    // Close every live collaboration connection for this project. No page is
    // kept after leaving it (CustomRouteReuseStrategy), so this hook runs
    // when leaving a project — when the route was still cached, the detached
    // component kept its WebSocket providers (and their reconnect loops) alive
    // indefinitely, which is what left connections hammering the server after
    // the user had exited.
    this.documentService.disconnect();
    this.projectState.disconnectSync();

    this.paramsSubscription?.unsubscribe();
    this.errorEffect.destroy();
    this.destroy$.next();
    this.destroy$.complete();

    // Stop media auto-sync
    this.mediaAutoSync.stopAutoSync();

    // Remove fullscreenchange event listener
    if (this.fullscreenListener) {
      document.removeEventListener('fullscreenchange', this.fullscreenListener);
    }

    // Remove the project's palette commands and shortcuts
    for (const cleanup of this.commandCleanups.splice(0)) cleanup();
  }

  /** The page as seen by its palette commands (`project-commands.ts`). */
  private createCommandHost(): ProjectCommandHost {
    const elementById = (id: string | null | undefined) =>
      id ? this.projectState.elements().find(e => e.id === id) : undefined;
    return {
      canWrite: () => this.projectState.canWrite(),
      isPublicView: () => this.publicContext.active(),
      isPopout: () => this.isPopout(),
      canShowActivity: () =>
        !this.isLocalMode() && this.projectState.showActivity(),
      currentElement: () => {
        const tab =
          this.projectState.openTabs()[this.projectState.selectedTabIndex()];
        return tab?.element ?? undefined;
      },
      parentOf: element => elementById(element.parentId),
      currentDocumentId: () => this.getCurrentDocumentId(),
      isZenMode: () => this.isZenMode(),
      canEnableZenMode: () => this.canEnableZenMode(),
      toggleZenMode: () => this.toggleZenMode(),
      toggleSidebar: () => {
        if (this.isMobile()) {
          this.toggleSidebar();
        } else {
          this.toggleSidebarCollapsed();
        }
      },
      goHome: () => this.goHome(),
      customizeHome: () => {
        this.homePageDraft.start();
        this.goHome();
      },
      showMedia: () => this.onShowMediaLibrary(),
      showPublishing: () => this.onShowPublishPlans(),
      showActivity: () => this.onShowActivity(),
      showSettings: () => this.onShowSettings(),
      showNewElementDialog: (parent, after, data) =>
        this.projectState.showNewElementDialog(parent, after, data),
      showNewFolderDialog: parent =>
        this.projectState.showNewFolderDialog(parent),
      openSnapshots: (documentId, startWithCreate) =>
        void this.dialogGateway.openSnapshotsDialog({
          documentId,
          startWithCreate,
        }),
      openFindInDocument: () => this.findInDocument.open(),
    };
  }

  /**
   * Reads the document element id out of the current URL
   * (`/:username/:slug/document/:elementId`), or null when the URL points at
   * anything else.
   */
  private trackUrlDocumentId(): void {
    const segments = projectUrlSegments(this.router.url);
    const isDocumentUrl = segments.length === 4 && segments[2] === 'document';
    this.urlDocumentId.set(
      isDocumentUrl ? decodeURIComponent(segments[3]) : null
    );
    this.urlElementId.set(
      segments.length === 4 && ELEMENT_TAB_PATHS.has(segments[2])
        ? decodeURIComponent(segments[3])
        : null
    );
  }

  isLoading = () => this.projectState.isLoading();

  async toggleSidenav() {
    await this.sidenav.toggle();
  }

  public toggleSidebar(): void {
    if (this.isMobile()) {
      void this.sidenav.toggle();
    } else {
      this.showSidebar.update(v => !v);
    }
  }

  /** Toggle sidebar collapsed state (desktop only) */
  public toggleSidebarCollapsed(): void {
    if (!this.isMobile()) {
      const newValue = !this.sidebarCollapsed();
      this.sidebarCollapsed.set(newValue);
      localStorage.setItem('sidebarCollapsed', String(newValue));
    }
  }

  /** Begin resizing the expanded desktop sidebar width. */
  public onSidebarResizeStart(event: MouseEvent | TouchEvent): void {
    if (this.isMobile()) return;
    event.preventDefault();
    this.resizing = true;
    window.addEventListener('mousemove', this.onSidebarResizeMove);
    window.addEventListener('touchmove', this.onSidebarResizeMove, {
      passive: false,
    });
    window.addEventListener('mouseup', this.onSidebarResizeEnd);
    window.addEventListener('touchend', this.onSidebarResizeEnd);
  }

  /** Resize the sidebar with the arrow keys while its handle has focus. */
  protected onSidebarWidthInput(width: number): void {
    this.setSidebarWidth(width);
    localStorage.setItem('sidebarWidth', String(this.sidebarWidth()));
  }

  private setSidebarWidth(width: number): void {
    this.sidebarWidth.set(Math.min(480, Math.max(200, width)));
  }

  private readonly onSidebarResizeMove = (
    event: MouseEvent | TouchEvent
  ): void => {
    if (!this.resizing) return;
    const touches = (event as TouchEvent).touches;
    const clientX =
      touches && touches.length > 0
        ? touches[0].clientX
        : (event as MouseEvent).clientX;
    this.setSidebarWidth(clientX);
  };

  private readonly onSidebarResizeEnd = (): void => {
    if (!this.resizing) return;
    this.resizing = false;
    window.removeEventListener('mousemove', this.onSidebarResizeMove);
    window.removeEventListener('touchmove', this.onSidebarResizeMove);
    window.removeEventListener('mouseup', this.onSidebarResizeEnd);
    window.removeEventListener('touchend', this.onSidebarResizeEnd);
    localStorage.setItem('sidebarWidth', String(this.sidebarWidth()));
  };

  /** Returns the Material icon name for a pinned element based on its type. */
  public getIconForElement(element: Element): string {
    return element.type === ElementType.Folder ? 'folder' : 'description';
  }

  onDocumentOpened = (element: Element) => {
    this.elementNavigation.openElement(element);
    if (this.isMobile()) {
      void this.sidenav.close();
    }
  };

  closeTab = (index: number, event?: MouseEvent) => {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }

    const tabs = this.projectState.openTabs();
    // Don't allow closing the last tab
    if (tabs.length <= 1) return;

    // If closing the current tab, navigate to an adjacent tab first
    if (this.projectState.selectedTabIndex() === index) {
      const newIndex = index > 0 ? index - 1 : 1;
      this.setSelectedTabIndex(newIndex);
    }
    this.projectState.closeTab(index);
  };

  setSelectedTabIndex(index: number): void {
    this.projectState.selectTab(index);
  }

  onImportClicked = (): void => {
    void this.dialogGateway.openImportProjectDialog().then(result => {
      if (result?.success && result.slug) {
        this.snackBar
          .open(
            this.transloco.translate('project.snackbar.projectImported'),
            this.transloco.translate('project.snackbar.view'),
            { duration: 5000 }
          )
          .onAction()
          .subscribe(() => {
            // Navigate to the imported project
            void this.router.navigate(['/', result.username, result.slug]);
          });
      }
    });
  };

  exitProject() {
    if (this.publicContext.active()) {
      globalThis.location.assign(appUrl('/'));
      return;
    }
    void this.router.navigate(['/']);
  }

  /** Open the project-wide search dialog */
  openProjectSearch(): void {
    this.projectSearchService.open();
  }

  onRecentDocumentClick(documentId: string): void {
    const elements = this.projectState.elements();
    const element = elements.find(e => e.id === documentId);
    if (element) {
      this.projectState.openDocument(element);
    }
  }

  onRecentDocumentKeydown(event: KeyboardEvent, documentId: string): void {
    if (event.key === 'Enter' || event.key === ' ') {
      this.onRecentDocumentClick(documentId);
    }
  }

  public onPublishClick(): void {
    const project = this.projectState.project();
    if (!project) return;

    // Get existing plans or create a default one
    const plans = this.projectState.getPublishPlans();
    let plan: PublishPlan;

    if (plans.length > 0) {
      // Open the first/default plan
      plan = plans[0];
    } else {
      if (!this.projectState.canWrite()) {
        this.onShowPublishPlans();
        return;
      }
      // Create a default publish plan
      plan = createDefaultPublishPlan(
        project.title,
        defaultAuthorName(this.userService.currentUser(), project.username)
      );
      this.projectState.createPublishPlan(plan);
    }

    // Open the publish plan tab
    this.projectState.openPublishPlan(plan);

    // Navigate to the publish plan
    void this.router.navigate([
      ...projectRouteCommands(project, this.publicContext.active()),
      'publish-plan',
      plan.id,
    ]);
  }

  /**
   * Resolve the username/slug for router navigation. Falls back to the
   * route params when the project state hasn't finished loading yet, so
   * sidebar navigation works immediately after entering a project.
   */
  private getProjectRouteIdentity(): { username: string; slug: string } | null {
    const project = this.projectState.project();
    if (project) {
      return { username: project.username, slug: project.slug };
    }
    const params = this.route.snapshot.params;
    const username = params['username'] as string | undefined;
    const slug = params['slug'] as string | undefined;
    return username && slug ? { username, slug } : null;
  }

  private navigateToSystemTab(
    tab: 'media' | 'settings' | 'publish-plans' | 'activity' | 'trash'
  ): void {
    const result = this.projectState.openSystemTab(tab);
    // Ensure the tab is selected
    this.projectState.selectTab(result.index);
    const identity = this.getProjectRouteIdentity();
    if (identity) {
      this.router
        .navigate([
          ...projectRouteCommands(identity, this.publicContext.active()),
          tab,
        ])
        .catch(() => {});
    }
  }

  public onShowMediaLibrary(): void {
    this.navigateToSystemTab('media');
  }

  public onShowSettings(): void {
    this.navigateToSystemTab('settings');
  }

  public onShowPublishPlans(): void {
    this.navigateToSystemTab('publish-plans');
  }

  public onShowActivity(): void {
    this.navigateToSystemTab('activity');
  }

  public onShowTrash(): void {
    this.navigateToSystemTab('trash');
  }

  openEditDialog() {
    void this.dialogGateway.openEditProjectDialog(this.projectState.project()!);
  }

  toggleZenMode(): void {
    const open = !this.isZenMode();
    if (open && !this.canEnableZenMode()) {
      return;
    }
    this.isZenMode.set(open);

    // An iPhone has no full screen; zen mode fills the page there
    const fullscreenEnabled =
      document.fullscreenEnabled &&
      this.settingsService.getSetting<boolean>('zenModeFullscreen', true);

    if (open && fullscreenEnabled) {
      document.documentElement.requestFullscreen().catch(err => {
        console.warn('Error attempting to enable fullscreen:', err);
      });
    } else if (!open && document.fullscreenElement) {
      document.exitFullscreen().catch(err => {
        console.warn('Error attempting to exit fullscreen:', err);
      });
    }
  }

  canEnableZenMode(): boolean {
    const currentTabIndex = this.projectState.selectedTabIndex();
    const tabs = this.projectState.openTabs();

    const currentTab = tabs[currentTabIndex];

    return currentTab?.type === 'document' && currentTab?.element != null;
  }

  getCurrentDocumentId(): string | null {
    const url = this.router.url;
    if (!url.includes('/document/')) {
      return null;
    }

    const currentTabIndex = this.projectState.selectedTabIndex();
    const tabs = this.projectState.openTabs();

    const currentTab = tabs[currentTabIndex];

    if (currentTab?.type === 'document' && currentTab?.element) {
      return `${this.projectState.project()!.username}:${this.projectState.project()!.slug}:${currentTab.id}`;
    }

    return null;
  }

  public useTabsDesktop(): boolean {
    return this.settingsService.getSetting<boolean>('useTabsDesktop', true);
  }

  /**
   * At the bare project URL (e.g. arriving from the project list), route to
   * the restored active tab, replacing the root URL so Back doesn't return
   * to it. Any other URL is a deep link and wins.
   */
  private openRestoredTab(key: string): void {
    const project = this.projectState.project();
    if (!project || `${project.username}/${project.slug}` !== key) return;

    const isProjectRoot =
      isUrlOfProject(this.router.url, project) &&
      projectUrlSegments(this.router.url).length === 2;
    if (!isProjectRoot) return;

    const tab =
      this.projectState.openTabs()[this.projectState.selectedTabIndex()];
    if (!tab || tab.systemType === 'home') return;

    void this.router.navigate(
      tabRouteCommands(tab, project, this.publicContext.active()),
      {
        replaceUrl: true,
      }
    );
  }

  // Navigate to home tab
  goHome(): void {
    const project = this.projectState.project();
    if (project) {
      this.projectState.selectTab(0);
      void this.router.navigate(
        projectRouteCommands(project, this.publicContext.active())
      );
    }
  }

  // Create a new document at the root level (used from collapsed sidebar)
  onCreateNewDocument(): void {
    this.projectState.showNewElementDialog(undefined);
  }

  // Check if a system tab is currently selected
  isSystemTabSelected(systemType: string): boolean {
    const tabs = this.projectState.openTabs();
    const currentTabIndex = this.projectState.selectedTabIndex();
    if (currentTabIndex === 0 || tabs.length === 0) {
      return false;
    }
    const currentTab = tabs[currentTabIndex];
    return currentTab?.systemType === systemType;
  }

  /**
   * Retry connection to the server.
   * Reloads the current project to re-establish sync.
   */
  async onRetrySyncConnection(): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;

    if (this.storageContext.isCloudMode()) {
      await this.cloudSync.syncNow();
      return;
    }

    this.snackBar.open(
      this.transloco.translate('project.snackbar.reconnecting'),
      undefined,
      { duration: 2000 }
    );

    try {
      // Force a fresh provider: a plain loadProject() short-circuits when the
      // existing provider merely exists (isConnected() does not check socket
      // liveness), which made this button a no-op against a dead connection.
      await this.projectState.retrySyncConnection();
      // loadProject resolves successfully even when the provider fell back to
      // local-only mode (no token, version-blocked, WS auth failed) — check
      // the resulting sync state so the snackbar reports what actually
      // happened instead of claiming "reconnected" while the indicator stays
      // offline.
      const state = this.projectState.getSyncState();
      if (state === DocumentSyncState.Synced) {
        this.snackBar.open(
          this.transloco.translate('project.snackbar.reconnected'),
          this.transloco.translate('close'),
          { duration: 3000 }
        );
      } else {
        this.snackBar.open(
          this.transloco.translate(
            this.documentStorage.isNotSaving()
              ? 'project.snackbar.reconnectFailed'
              : 'project.snackbar.stillOffline'
          ),
          this.transloco.translate('close'),
          { duration: 5000 }
        );
      }
    } catch (error) {
      console.error('Failed to reconnect:', error);
      this.snackBar.open(
        this.transloco.translate('project.snackbar.reconnectFailed'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
    }
  }
}
