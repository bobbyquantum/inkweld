import { Tab, TabList, Tabs } from '@angular/aria/tabs';
import { CdkDrag, type CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  EventEmitter,
  inject,
  type OnDestroy,
  type OnInit,
  Output,
  signal,
  ViewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  ActivatedRoute,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  type NavigationExtras,
  NavigationStart,
  PRIMARY_OUTLET,
  Router,
  RouterModule,
} from '@angular/router';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { getDocumentRole } from '@models/scene-metadata';
import { LoggerService } from '@services/core/logger.service';
import { PopoutService } from '@services/core/popout.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { DocumentService } from '@services/project/document.service';
import {
  type AppTab,
  ProjectStateService,
} from '@services/project/project-state.service';
import { projectUrlSegments, tabRouteCommands } from '@utils/tab-route';
import { filter, Subject, type Subscription, takeUntil } from 'rxjs';

import { DialogGatewayService } from '../../../services/core/dialog-gateway.service';
import { WorldbuildingService } from '../../../services/worldbuilding/worldbuilding.service';

type SystemRoute =
  | 'media'
  | 'templates-list'
  | 'relationships-list'
  | 'tags-list'
  | 'settings'
  | 'publish-plans'
  | 'activity'
  | 'trash';

/** The pieces of the current URL that map onto a project tab. */
interface ParsedRouteInfo {
  systemRoute: SystemRoute | null;
  publishPlanId: string | null;
  schemaId: string | null;
  tabId: string | null;
}

const EMPTY_ROUTE_INFO: ParsedRouteInfo = {
  systemRoute: null,
  publishPlanId: null,
  schemaId: null,
  tabId: null,
};

const SYSTEM_TAB_ICONS: Partial<
  Record<Exclude<AppTab['systemType'], undefined>, string>
> = {
  home: 'home',
  media: 'perm_media',
  'templates-list': 'description',
  settings: 'settings',
  'publish-plans': 'auto_stories',
  activity: 'history',
  trash: 'delete',
};

const TAB_TYPE_ICONS: Partial<Record<AppTab['type'], string>> = {
  publishPlan: 'publish',
  folder: 'folder',
  'relationship-chart': 'hub',
  canvas: 'dashboard',
  timeline: 'timeline',
  'visual-novel': 'theater_comedy',
  'schema-editor': 'edit_note',
};

/** Width of a scroll arrow button, as set in the stylesheet. */
const SCROLL_ARROW_WIDTH = 32;

@Component({
  selector: 'app-tab-interface',
  templateUrl: './tab-interface.component.html',
  styleUrls: ['./tab-interface.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tabs,
    TabList,
    Tab,
    MatIconModule,
    MatButtonModule,
    RouterModule,
    MatMenuModule,
    CdkContextMenuTrigger,
    CdkMenu,
    CdkMenuItem,
    CdkDropList,
    CdkDrag,
    TranslocoModule,
  ],
})
export class TabInterfaceComponent implements OnInit, OnDestroy, AfterViewInit {
  @Output() importRequested = new EventEmitter<void>();
  @ViewChild('tabNavBar') tabNavBar!: ElementRef<HTMLElement>;

  protected readonly projectState = inject(ProjectStateService);
  protected readonly documentService = inject(DocumentService);
  protected readonly router = inject(Router);
  protected readonly publicContext = inject(PublicProjectContextService);
  protected readonly route = inject(ActivatedRoute);
  protected readonly dialog = inject(MatDialog);
  protected readonly dialogGateway = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly popoutService = inject(PopoutService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly logger = inject(LoggerService);

  private readonly destroy$ = new Subject<void>();
  private routerSubscription: Subscription | null = null;
  private initialSyncDone = false; // Flag to ensure initial sync runs only once
  private lastProjectId: string | undefined; // Track project changes
  private resizeObserver: ResizeObserver | undefined;

  /**
   * Number of router navigations that have started but not committed yet.
   * While > 0, the tab-sync and navigation effects below must not issue
   * competing navigations or reconcile tab selection from the (stale,
   * pre-navigation) committed URL — a lazy route component (e.g. the
   * publish-plans list) can take noticeable time to fetch on a loaded
   * machine, and reconciling against the old URL in that window cancels the
   * user's navigation and leaves the app stranded on the previous tab.
   */
  private readonly pendingNavigationCount = signal(0);

  // Scroll state for arrow visibility
  canScrollLeft = signal(false);
  canScrollRight = signal(false);

  // Context menu tracking
  contextTabIndex: number | null = null;
  contextTab: AppTab | null = null;

  get currentTabIndex(): number {
    return this.projectState.selectedTabIndex();
  }
  constructor() {
    // Watch for tabs changes and update scroll state
    effect(() => {
      // Track openTabs to trigger when tabs change
      this.projectState.openTabs();
      // Use setTimeout to wait for DOM update after tabs render
      setTimeout(() => this.updateScrollState(), 0);
    });

    // Watch for project changes and reset sync flag
    effect(() => {
      const project = this.projectState.project();
      const isLoading = this.projectState.isLoading();

      // Detect project change by comparing IDs
      const currentProjectId = project?.id;
      if (currentProjectId !== this.lastProjectId) {
        this.initialSyncDone = false;
        this.lastProjectId = currentProjectId;
      }

      // Also reset when loading starts
      if (isLoading && this.initialSyncDone) {
        this.initialSyncDone = false;
      }
    });

    // Watch for changes to the selected tab index and navigate accordingly
    effect(() => {
      const tabIndex = this.projectState.selectedTabIndex();
      const project = this.projectState.project();
      const isLoading = this.projectState.isLoading();

      // Skip navigation during initial load, while loading, or while a router
      // navigation is still in flight (its completion will land on the right
      // tab; navigating now from stale state would cancel it).
      if (
        !this.initialSyncDone ||
        !project ||
        isLoading ||
        this.pendingNavigationCount() > 0
      ) {
        return;
      }

      // Get available tabs
      const tabs = this.projectState.openTabs();

      // Validate tab index
      if (tabIndex < 0 || tabIndex >= tabs.length) {
        return;
      }

      this.navigateToTab(tabs[tabIndex], project);

      // Scroll to reveal the newly selected tab
      setTimeout(() => this.scrollToActiveTab(), 0);
    });

    // Effect to handle initial tab synchronization after project state is loaded
    effect(() => {
      const isLoading = this.projectState.isLoading();
      const project = this.projectState.project();
      const elements = this.projectState.elements();
      const pendingNavigations = this.pendingNavigationCount();
      const currentUrl = this.router.url;

      // For document/folder tabs, we need elements to be loaded first
      // Check if the URL contains a document/folder path that needs elements
      const urlParts = projectUrlSegments(currentUrl);
      const tabType = urlParts[2]; // 'document', 'folder', etc.
      const needsElements =
        tabType === 'document' ||
        tabType === 'folder' ||
        tabType === 'relationship-chart' ||
        tabType === 'canvas' ||
        tabType === 'visual-novel';

      // Wait for elements if we need them for this URL
      if (needsElements && elements.length === 0) {
        return; // Elements haven't loaded yet, effect will re-run when they do
      }

      if (
        !isLoading &&
        !this.initialSyncDone &&
        pendingNavigations === 0 &&
        project
      ) {
        // Verify the project matches the current URL before syncing
        const urlUsername = urlParts[0];
        const urlSlug = urlParts[1];

        if (urlUsername === project.username && urlSlug === project.slug) {
          this.syncInitialTab(project);
          this.initialSyncDone = true;
          setTimeout(() => this.scrollToActiveTab(), 0);
        }
      }
    });
  }

  // Reserved paths that are not project routes (first URL segment)
  // Must match RESERVED_USERNAMES in backend/src/schemas/auth.schemas.ts
  private readonly reservedPaths = new Set([
    'admin',
    'setup',
    'reset',
    'create-project',
    'welcome',
    'register',
    'approval-pending',
    'unavailable',
    'forgot-password',
    'reset-password',
    'recover-passkey',
    'about',
    'share',
    'settings',
    'messages',
    'oauth',
    'api',
    'assets',
    'static',
    '_next',
    'health',
    'ws',
    '',
  ]);

  /** Check if a URL path is a project route (not a reserved path) */
  private isProjectRoute(url: string): boolean {
    const firstSegment = projectUrlSegments(url)[0] ?? '';
    return !this.reservedPaths.has(firstSegment);
  }

  ngOnInit(): void {
    // Track in-flight router navigations so the tab effects can wait for them
    // to commit before acting on (potentially stale) state. NavigationStart
    // increments; NavigationEnd/Cancel/Error decrement. NavigationSkipped has
    // no matching NavigationStart for same-URL navigations (see Angular
    // router: IgnoredSameUrlNavigation skips Start entirely), so Skipped must
    // NOT decrement — counting it would drive the counter negative.
    this.router.events
      .pipe(
        filter(
          event =>
            event instanceof NavigationStart ||
            event instanceof NavigationEnd ||
            event instanceof NavigationCancel ||
            event instanceof NavigationError
        ),
        takeUntil(this.destroy$)
      )
      .subscribe(event => {
        if (event instanceof NavigationStart) {
          this.pendingNavigationCount.update(count => count + 1);
          return;
        }
        this.pendingNavigationCount.update(count => Math.max(0, count - 1));
        // The page's code couldn't be loaded, so the address is still that of
        // the tab before. Select it again: the navigation effect above would
        // otherwise ask for the page over and over, hundreds of times a second.
        if (event instanceof NavigationError && this.initialSyncDone) {
          this.updateSelectedTabFromUrl();
        }
      });

    // Subscribe to router events to update the tab selection on subsequent navigations
    this.routerSubscription = this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        // No need to skip initial NavigationEnd, effect handles initial load
        takeUntil(this.destroy$)
      )
      .subscribe(event => {
        // Skip non-project routes (admin, setup, etc.)
        if (!this.isProjectRoute(event.url)) {
          return;
        }

        // Extract project info from URL to detect project changes
        const urlParts = projectUrlSegments(event.url);
        const urlUsername = urlParts[0];
        const urlSlug = urlParts[1];
        const currentProject = this.projectState.project();
        const isLoading = this.projectState.isLoading();

        // Reset sync flag if project is loading OR URL doesn't match current project
        if (isLoading) {
          this.initialSyncDone = false;
        } else if (
          currentProject &&
          urlUsername &&
          urlSlug &&
          (urlUsername !== currentProject.username ||
            urlSlug !== currentProject.slug)
        ) {
          console.warn(
            '[TabInterface] URL/Project mismatch - forcing reload',
            `URL: ${urlUsername}/${urlSlug}`,
            `Project: ${currentProject.username}/${currentProject.slug}`
          );
          this.initialSyncDone = false;

          // Force reload the correct project from the URL
          void this.projectState.loadProject(urlUsername, urlSlug);
        }

        // Avoid redundant sync if initial sync is happening via effect
        if (this.initialSyncDone) {
          this.updateSelectedTabFromUrl();
        }
      });

    // Initial selection is now handled by the effect
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    if (this.routerSubscription) {
      this.routerSubscription.unsubscribe();
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
  }

  ngAfterViewInit(): void {
    // Initial scroll state check and scroll to active tab
    this.updateScrollState();
    setTimeout(() => this.scrollToActiveTab(), 0);

    // Re-evaluate overflow when the tab bar's width changes (e.g. the sidebar
    // is resized/dragged or the window shrinks), so the scroll arrows show and
    // the fixed end actions (user menu) stay visible.
    const el = this.tabNavBar?.nativeElement;
    if (el && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateScrollState());
      this.resizeObserver.observe(el);
    }
  }

  /** Check if scroll arrows should be visible */
  updateScrollState(): void {
    const el = this.tabNavBar?.nativeElement;
    if (!el) return;

    const canLeft = el.scrollLeft > 0;
    const canRight = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;

    this.canScrollLeft.set(canLeft);
    this.canScrollRight.set(canRight);
  }

  /** Handle scroll event on the tab nav bar */
  onTabsScroll(): void {
    this.updateScrollState();
  }

  /** Scroll tabs left */
  scrollLeft(): void {
    const el = this.tabNavBar?.nativeElement;
    if (!el) return;
    el.scrollBy({ left: -150, behavior: 'smooth' });
  }

  /** Scroll tabs right */
  scrollRight(): void {
    const el = this.tabNavBar?.nativeElement;
    if (!el) return;
    el.scrollBy({ left: 150, behavior: 'smooth' });
  }

  /** Scroll to make the active tab visible */
  scrollToActiveTab(): void {
    const container = this.tabNavBar?.nativeElement;
    if (!container) return;

    const tabs = this.projectState.openTabs();
    const currentIndex = this.currentTabIndex;
    if (currentIndex < 0 || currentIndex >= tabs.length) return;

    // Find the active tab button by index (nth child in the nav)
    const tabButtons = container.querySelectorAll('.tab-button');
    const activeTabButton = tabButtons[currentIndex] as HTMLElement;

    if (!activeTabButton) return;

    // A scroll arrow that is not shown yet narrows the bar when it appears,
    // and would then cover the end of a tab scrolled flush with the edge
    const overflows = container.scrollWidth > container.clientWidth;
    const hiddenArrows =
      Number(!this.canScrollLeft()) + Number(!this.canScrollRight());
    const arrowRoom = overflows ? hiddenArrows * SCROLL_ARROW_WIDTH : 0;

    const containerRect = container.getBoundingClientRect();
    const tabRect = activeTabButton.getBoundingClientRect();

    // Check if tab is out of view on the left
    if (tabRect.left < containerRect.left) {
      const scrollAmount = tabRect.left - containerRect.left - 8; // 8px padding
      container.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
    // Check if tab is out of view on the right
    else if (tabRect.right + arrowRoom > containerRect.right) {
      const scrollAmount = tabRect.right + arrowRoom - containerRect.right + 8; // 8px padding
      container.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }

    // Update scroll state after scrolling
    setTimeout(() => this.updateScrollState(), 150);
  }

  /** Whether the current URL's path is `commands`, whatever its query. */
  private isAtPath(commands: string[]): boolean {
    const current = this.router.url
      .split(/[?#]/)[0]
      .split('/')
      .filter(Boolean)
      .map(segment => decodeURIComponent(segment));
    const target = commands.filter(segment => segment && segment !== '/');
    return (
      current.length === target.length &&
      current.every((segment, i) => segment === target[i])
    );
  }

  /**
   * Route to a tab's URL. Navigation is what selects a tab: the NavigationEnd
   * handler turns the new URL back into a selection.
   */
  private navigateToTab(
    tab: AppTab,
    project: Project,
    extras?: NavigationExtras
  ): void {
    const commands = tabRouteCommands(
      tab,
      project,
      this.publicContext.active()
    );
    // Already there: navigating again would only drop the query string, such
    // as the Settings section a timeline links to (?section=time-systems)
    if (this.isAtPath(commands)) return;
    if (extras) {
      void this.router.navigate(commands, extras);
    } else {
      void this.router.navigate(commands);
    }
  }

  /**
   * First tab selection after a project loads. Arriving at the bare project
   * URL (e.g. from the project list) reopens the tab that was active when the
   * user left, which the restore has already selected; any other URL is a
   * deep link and wins.
   */
  private syncInitialTab(project: Project): void {
    const { systemRoute, publishPlanId, schemaId, tabId } =
      this.parseRouteInfo();
    const atRoot = !tabId && !systemRoute && !publishPlanId && !schemaId;
    const restoredTab =
      this.projectState.openTabs()[this.projectState.selectedTabIndex()];

    if (atRoot && restoredTab && restoredTab.systemType !== 'home') {
      // Replace the root URL so Back doesn't return to it and flip to Home.
      this.navigateToTab(restoredTab, project, { replaceUrl: true });
      return;
    }

    this.updateSelectedTabFromUrl();
  }

  updateSelectedTabFromUrl(): void {
    const { systemRoute, publishPlanId, schemaId, tabId } =
      this.parseRouteInfo();

    // Check if we are at the project root (home tab)
    if (!tabId && !systemRoute && !publishPlanId && !schemaId) {
      this.selectOrOpenHomeTab();
      return;
    }

    const tabIndex = this.findOrCreateTab(
      systemRoute,
      publishPlanId,
      schemaId,
      tabId
    );
    if (tabIndex !== -1) {
      this.projectState.selectTab(tabIndex);
    }
  }

  private parseRouteInfo(): ParsedRouteInfo {
    const project = this.projectState.project();
    const projectInfo = project
      ? this.parseProjectRoute(project)
      : EMPTY_ROUTE_INFO;

    if (projectInfo !== EMPTY_ROUTE_INFO) {
      return projectInfo;
    }

    return { ...EMPTY_ROUTE_INFO, tabId: this.findTabIdFromRoute() };
  }

  /** Parse the URL when a project is loaded, or return EMPTY_ROUTE_INFO. */
  private parseProjectRoute(project: Project): ParsedRouteInfo {
    // A public link puts the same tab routes under /public
    const url = `/${projectUrlSegments(this.router.url).join('/')}`;
    const projectBaseUrl = `/${project.username}/${project.slug}`;

    const systemRoute = this.matchSystemRoute(url, projectBaseUrl);
    if (systemRoute) {
      return { ...EMPTY_ROUTE_INFO, systemRoute };
    }

    if (url.startsWith(`${projectBaseUrl}/publish-plan/`)) {
      return {
        ...EMPTY_ROUTE_INFO,
        publishPlanId: this.lastUrlSegment(url),
      };
    }

    if (url.startsWith(`${projectBaseUrl}/schema/`)) {
      return { ...EMPTY_ROUTE_INFO, schemaId: this.lastUrlSegment(url) };
    }

    return EMPTY_ROUTE_INFO;
  }

  /** Match the URL against the known system routes. */
  private matchSystemRoute(
    url: string,
    projectBaseUrl: string
  ): SystemRoute | null {
    const systemRoutes: SystemRoute[] = [
      'media',
      'templates-list',
      'relationships-list',
      'tags-list',
      'settings',
      'publish-plans',
      'activity',
      'trash',
    ];

    return (
      systemRoutes.find(route => url === `${projectBaseUrl}/${route}`) ?? null
    );
  }

  /** Extract the trailing URL segment, dropping any query string. */
  private lastUrlSegment(url: string): string | null {
    const segment = url.split('/').at(-1) ?? null;
    if (segment?.includes('?')) {
      return segment.split('?')[0];
    }
    return segment;
  }

  /** Walk the route tree looking for a tabId param. */
  private findTabIdFromRoute(): string | null {
    let currentRoute = this.route.root;
    let tabId: string | null = null;
    while (currentRoute.firstChild) {
      currentRoute = currentRoute.firstChild;
      if (
        currentRoute.outlet === PRIMARY_OUTLET &&
        currentRoute.snapshot.paramMap.has('tabId')
      ) {
        tabId = currentRoute.snapshot.paramMap.get('tabId');
      }
    }
    return tabId;
  }

  private selectOrOpenHomeTab(): void {
    const homeIndex = this.projectState
      .openTabs()
      .findIndex(tab => tab.systemType === 'home');
    if (homeIndex === -1) {
      this.projectState.openHomeTab();
    } else {
      this.projectState.selectTab(homeIndex);
    }
  }

  private findOrCreateTab(
    systemRoute: SystemRoute | null,
    publishPlanId: string | null,
    schemaId: string | null,
    tabId: string | null
  ): number {
    if (systemRoute) {
      return this.findOrCreateSystemTab(systemRoute);
    }
    if (publishPlanId) {
      return this.findOrCreatePublishPlanTab(publishPlanId);
    }
    if (schemaId) {
      return this.findOrCreateSchemaEditorTab(schemaId);
    }
    if (tabId) {
      return this.findOrCreateDocumentTab(tabId);
    }
    return -1;
  }

  private findOrCreateSystemTab(systemRoute: SystemRoute): number {
    let tabIndex = this.projectState
      .openTabs()
      .findIndex(
        tab => tab.type === 'system' && tab.systemType === systemRoute
      );

    if (tabIndex === -1) {
      this.projectState.openSystemTab(systemRoute);
      tabIndex = this.projectState
        .openTabs()
        .findIndex(
          tab => tab.type === 'system' && tab.systemType === systemRoute
        );
    }
    return tabIndex;
  }

  private findOrCreatePublishPlanTab(publishPlanId: string): number {
    let tabIndex = this.projectState
      .openTabs()
      .findIndex(
        tab =>
          tab.type === 'publishPlan' &&
          (tab.publishPlan?.id === publishPlanId ||
            tab.id === `publish-plan-${publishPlanId}`)
      );

    if (tabIndex === -1) {
      const plan = this.projectState.getPublishPlan(publishPlanId);
      if (plan) {
        this.projectState.openPublishPlan(plan);
        tabIndex = this.projectState
          .openTabs()
          .findIndex(
            tab =>
              tab.type === 'publishPlan' &&
              (tab.publishPlan?.id === publishPlanId ||
                tab.id === `publish-plan-${publishPlanId}`)
          );
      }
    }
    return tabIndex;
  }

  private findOrCreateSchemaEditorTab(schemaId: string): number {
    let tabIndex = this.projectState
      .openTabs()
      .findIndex(tab => tab.id === `schema-${schemaId}`);

    if (tabIndex === -1) {
      // Look up the schema from the library; only open the editor if it exists.
      const schema = this.worldbuildingService.getSchema(schemaId);
      if (schema) {
        this.projectState.openSchemaEditor(schema);
        tabIndex = this.projectState
          .openTabs()
          .findIndex(tab => tab.id === `schema-${schemaId}`);
      }
    }
    return tabIndex;
  }

  private findOrCreateDocumentTab(tabId: string): number {
    let tabIndex = this.projectState
      .openTabs()
      .findIndex(tab => tab.id === tabId);

    if (tabIndex === -1) {
      const elements = this.projectState.elements();
      const element = elements.find(el => el.id === tabId);
      if (element) {
        this.projectState.openDocument(element);
        tabIndex = this.projectState
          .openTabs()
          .findIndex(tab => tab.id === tabId);
      }
    }
    return tabIndex;
  }

  onTabChange(index: number): void {
    this.projectState.selectTab(index);
  }

  onTabDrop(event: CdkDragDrop<AppTab[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    this.projectState.reorderTabs(event.previousIndex, event.currentIndex);
  }

  closeTab(index: number, event?: MouseEvent): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }

    const tabs = this.projectState.openTabs();

    // Don't allow closing the last tab
    if (tabs.length <= 1) return;

    // If closing the current tab, navigate to an adjacent tab first
    if (this.currentTabIndex === index) {
      const newIndex = index > 0 ? index - 1 : 1;
      this.onTabChange(newIndex);
    }

    // Close the tab in the state service
    this.projectState.closeTab(index);
  }

  /** Close all tabs except the home tab (or first tab if no home) */
  closeAllTabs(): void {
    const tabs = this.projectState.openTabs();
    // Find home tab index
    const homeIndex = tabs.findIndex(t => t.systemType === 'home');

    // Close all tabs from the end to avoid index shifting issues, except home
    for (let i = tabs.length - 1; i >= 0; i--) {
      if (i !== homeIndex) {
        this.projectState.closeTab(i);
      }
    }
    // Navigate to home (which is now index 0 after others are closed)
    this.onTabChange(0);
  }

  /** Close tabs to the right of the context menu tab */
  closeTabsToRight(): void {
    if (this.contextTabIndex === null) return;

    const tabs = this.projectState.openTabs();

    // Close tabs from the end down to (but not including) the context tab
    for (let i = tabs.length - 1; i > this.contextTabIndex; i--) {
      this.projectState.closeTab(i);
    }

    // If current tab was closed, navigate to context tab
    if (this.currentTabIndex > this.contextTabIndex) {
      this.onTabChange(this.contextTabIndex);
    }
  }

  /** Close all tabs except the context menu tab and home */
  closeOtherTabs(): void {
    if (this.contextTabIndex === null) return;

    const tabs = this.projectState.openTabs();
    const contextTab = tabs[this.contextTabIndex];
    const homeIndex = tabs.findIndex(t => t.systemType === 'home');

    // Close all tabs from end to start, skipping the context tab and home
    for (let i = tabs.length - 1; i >= 0; i--) {
      if (i !== this.contextTabIndex && i !== homeIndex) {
        this.projectState.closeTab(i);
      }
    }

    // Navigate to the kept tab (recalculate index after closures)
    const newTabs = this.projectState.openTabs();
    const newIndex = newTabs.findIndex(t => t.id === contextTab.id);
    if (newIndex !== -1) {
      this.onTabChange(newIndex);
    }
  }

  /** Check if there are tabs to the right of context tab */
  hasTabsToRight(): boolean {
    if (this.contextTabIndex === null) return false;
    const tabs = this.projectState.openTabs();
    return this.contextTabIndex < tabs.length - 1;
  }

  /** Check if there are other tabs besides the context tab and home */
  hasOtherTabs(): boolean {
    const tabs = this.projectState.openTabs();
    // More than 2 tabs means there are others besides home and context
    return tabs.length > 2;
  }

  openDocument(document: Element): void {
    const project = this.projectState.project();
    if (!project) return;

    // Initialize sync status for the document to ensure the indicator is displayed
    const fullDocId = `${project.username}:${project.slug}:${document.id}`;
    this.documentService.initializeSyncStatus(fullDocId);

    // Open the document in the state service - this will trigger the effect to handle navigation
    this.projectState.openDocument(document);
  }

  onImportRequested(): void {
    this.importRequested.emit();
  }

  /**
   * Opens a supported system tab.
   * @param type System tab to open: media, templates-list, or settings.
   */
  openSystemTab(type: 'media' | 'templates-list' | 'settings'): void {
    this.logger.debug('TabInterface', `Opening system tab: ${type}`);
    this.projectState.openSystemTab(type);
  }

  /**
   * Opens the tab context menu
   * @param tabIndex The index of the tab that was right-clicked
   * @param tab The tab that was right-clicked
   */
  onTabContextMenu(tabIndex: number, tab: AppTab): void {
    this.contextTabIndex = tabIndex;
    this.contextTab = tab;
  }

  /**
   * Closes the tab context menu
   */
  onContextMenuClose(): void {
    this.contextTabIndex = null;
    this.contextTab = null;
  }

  /**
   * Whether the context-menu tab can be opened in its own window. Only plain
   * documents qualify: they are the one tab type a pop-out window knows how
   * to restore from its URL alone.
   */
  canPopOutContextTab(): boolean {
    const tab = this.contextTab;
    return (
      !!tab &&
      tab.type === 'document' &&
      !!tab.element &&
      !!this.projectState.project()
    );
  }

  /**
   * Opens the context-menu tab in a standalone window. The tab stays open
   * here — two views of one document is usually the point of popping one out,
   * and both stay in sync.
   *
   * A separate window is a second copy of the app with its own Yjs document,
   * so both views can stand and stay in sync.
   */
  onPopOutContextTab(): void {
    const tab = this.contextTab;
    const project = this.projectState.project();
    if (!tab?.element || !project) return;

    const opened = this.popoutService.openDocument(
      project.username,
      project.slug,
      tab.element.id
    );

    if (!opened) {
      this.snackBar.open(
        this.transloco.translate('project.snackbar.popoutBlocked'),
        this.transloco.translate('close'),
        { duration: 6000 }
      );
    }
  }

  /**
   * Toggles pin state for the element-backed tab currently in the context menu.
   * Only available for non-system tabs and owners.
   */
  onTogglePinContextTab(): void {
    const tab = this.contextTab;
    if (!tab || tab.type === 'system' || !tab.element) return;
    this.projectState.togglePin(tab.element.id);
  }

  /**
   * Translation key of a system tab's label, or null for other tabs, which
   * show their element's name. `tab.name` stays the tab's identity (test ids,
   * the cache); only what is shown is translated.
   */
  systemTabLabelKey(tab: AppTab): string | null {
    return tab.type === 'system' && tab.systemType
      ? `project.tabs.system.${tab.systemType}`
      : null;
  }

  /**
   * Get the Material icon name for a tab based on its type
   */
  getTabIcon(tab: AppTab): string {
    if (tab.type === 'system') {
      return this.getSystemTabIcon(tab.systemType);
    }

    // An explicit per-element icon beats the tab-type default (e.g. a
    // canvas created via the Map preset carries icon 'map'). Worldbuilding
    // tabs keep resolving through their schema below.
    if (tab.type !== 'worldbuilding') {
      const metadataIcon = tab.element?.metadata?.['icon'];
      if (metadataIcon) return metadataIcon;
    }

    const staticIcon = TAB_TYPE_ICONS[tab.type];
    if (staticIcon) return staticIcon;

    if (tab.type === 'worldbuilding') {
      return this.getWorldbuildingTabIcon(tab);
    }

    return 'insert_drive_file';
  }

  private getSystemTabIcon(systemType: AppTab['systemType']): string {
    if (!systemType) return 'article';
    return SYSTEM_TAB_ICONS[systemType] ?? 'article';
  }

  private getWorldbuildingTabIcon(tab: AppTab): string {
    const schemaId = tab.element?.schemaId;
    if (schemaId) {
      const schema = this.worldbuildingService.getSchemaById(schemaId);
      if (schema?.icon) return schema.icon;
    }

    const metadataIcon = tab.element?.metadata?.['icon'];
    return metadataIcon || 'category';
  }

  /**
   * Handles the rename action from the context menu
   * @param tab The tab to rename
   */
  async onRenameTabElement(tab: AppTab): Promise<void> {
    // Only proceed if this is a document or folder tab with an element
    if (!tab || tab.type === 'system' || !tab.element) return;

    const newName = await this.dialogGateway.openRenameDialog({
      currentName: tab.element.name,
      title: this.transloco.translate(this.renameTitleKey(tab.element)),
    });

    if (newName) {
      // Use the project state service to rename the element
      void this.projectState.renameNode(tab.element, newName);
    }
  }

  /** Role-aware rename dialog title: Folder, Scene, Note or generic Document. */
  private renameTitleKey(element: Element): string {
    if (element.type === ElementType.Folder) return 'project.tabs.renameFolder';
    if (element.type !== ElementType.Item) return 'project.tabs.renameDocument';
    switch (getDocumentRole(element.metadata)) {
      case 'scene':
        return 'project.tabs.renameScene';
      case 'note':
        return 'project.tabs.renameNote';
      default:
        return 'project.tabs.renameDocument';
    }
  }
}
