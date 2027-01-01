import { BreakpointObserver, type BreakpointState } from '@angular/cdk/layout';
import { Location } from '@angular/common';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  type IdleService,
  Injectable,
  Input,
  NO_ERRORS_SCHEMA,
  Output,
  provideIdleServiceWith,
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
  type Element,
  ElementType,
  type Project,
  type ProjectAccess,
} from '@inkweld/index';
import { type CoverSource } from '@models/cover-source';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { type SyncFailures } from '@services/cloud-sync/cloud-sync-failures';
import { syncFailure } from '@services/cloud-sync/testing/sync-failure';
import { CommandRegistryService } from '@services/core/command-registry.service';
import { FindInDocumentService } from '@services/core/find-in-document.service';
import { LoggerService } from '@services/core/logger.service';
import { ProjectSearchService } from '@services/core/project-search.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { PROJECT_COMMAND_CONTEXT } from '@services/core/quick-open.service';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { TutorialService } from '@services/core/tutorial.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  type CopyMoving,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RecentFilesService } from '@services/project/recent-files.service';
import { ZenModeService } from '@services/project/zen-mode.service';
import { MediaAutoSyncService } from '@services/sync/media-auto-sync.service';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { overrideComponentOnce } from '../../../testing/override-component-once';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentElementEditorComponent } from '../../components/document-element-editor/document-element-editor.component';
import { ProjectTreeComponent } from '../../components/project-tree/project-tree.component';
import { UserMenuComponent } from '../../components/user-menu/user-menu.component';
import { DocumentSyncState } from '../../models/document-sync-state';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { PopoutService } from '../../services/core/popout.service';
import { ProjectComponent } from './project.component';
import { TabInterfaceComponent } from './tabs/tab-interface.component';

/** One that has to draw a moving background on a slow computer, for example. */
@Injectable({ providedIn: 'root' })
class NeverIdleBrowser implements IdleService {
  requestOnIdle(run: () => void, options?: IdleRequestOptions): number {
    return options?.timeout ? window.setTimeout(run) : 0;
  }

  cancelOnIdle(id: number): void {
    clearTimeout(id);
  }
}

// Mock child components to avoid their dependencies
@Component({
  selector: 'app-project-tree',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockProjectTreeComponent {
  @Input() showCollapseButton?: boolean;
  @Input() dense?: boolean;
}

@Component({
  selector: 'app-user-menu',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockUserMenuComponent {
  @Input() miniMode?: boolean;
  @Input() tutorialTour?: string | null;
}

@Component({
  selector: 'app-document-element-editor',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockDocumentElementEditorComponent {
  @Input() documentId?: string;
  @Input() tabsDisabled?: boolean;
  @Input() zenMode?: boolean;
}

@Component({
  selector: 'app-tab-interface',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockTabInterfaceComponent {
  @Output() importRequested = new EventEmitter<void>();
}

describe('ProjectComponent', () => {
  overrideComponentOnce(ProjectComponent, {
    remove: {
      imports: [
        ProjectTreeComponent,
        UserMenuComponent,
        DocumentElementEditorComponent,
        TabInterfaceComponent,
      ],
    },
    add: {
      imports: [
        MockProjectTreeComponent,
        MockUserMenuComponent,
        MockDocumentElementEditorComponent,
        MockTabInterfaceComponent,
      ],
    },
  });

  let component: ProjectComponent;
  const cloudMode = signal(false);
  const cloudStatus = signal('disabled');
  const cloudLastError = signal<string | null>(null);
  const cloudFailures = signal<SyncFailures>(new Map());
  const cloudFolderOutdated = signal(false);
  let fixture: ComponentFixture<ProjectComponent>;
  let projectStateService: Partial<ProjectStateService>;
  let documentService: Partial<DocumentService>;
  let recentFilesService: Partial<RecentFilesService>;
  let breakpointObserver: Partial<BreakpointObserver>;
  let snackBar: Partial<MatSnackBar>;
  let accessChange$: Subject<ProjectAccess>;
  let router: Partial<Router>;
  let projectService: Partial<UnifiedProjectService>;
  let dialogGateway: Partial<DialogGatewayService>;
  let settingsService: Partial<SettingsService>;
  let denseLayoutSignal: WritableSignal<boolean>;
  let projectSearchService: {
    open: ReturnType<typeof vi.fn>;
  };
  let paramsSubject: BehaviorSubject<Record<string, string>>;

  const mockProject: Project = {
    id: '1',
    title: 'Test Project',
    slug: 'test-project',
    description: 'Test Description',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  const mockElement: Element = {
    id: 'elem-1',
    name: 'Test Document',
    type: ElementType.Item,
    parentId: null,
    level: 0,
    order: 0,
    expandable: false,
    version: 0,
    metadata: {},
  };

  const mockFolderElement: Element = {
    id: 'folder-1',
    name: 'Test Folder',
    type: ElementType.Folder,
    parentId: null,
    level: 0,
    order: 0,
    expandable: true,
    version: 0,
    metadata: {},
  };

  // Signals for tracking state
  const projectSignal = signal<Project | undefined>(mockProject);
  const elementsSignal = signal<Element[]>([]);
  const pinnedElementIdsSignal = signal<string[]>([]);
  const openTabsSignal = signal<any[]>([]);
  const selectedTabIndexSignal = signal(0);
  const isLoadingSignal = signal(false);
  const localMode = signal(false);
  const restoredTabsProjectKeySignal = signal<string | null>(null);
  const errorSignal = signal<string | undefined>(undefined);
  const openDocumentsSignal = signal<Element[]>([]);
  const visibleElementsSignal = signal<any[]>([]);
  const syncStateSignal = signal<DocumentSyncState>(DocumentSyncState.Synced);
  const coverSourceSignal = signal<CoverSource | undefined>(undefined);
  const isOwnerSignal = signal(true);
  const isUnreadableSignal = signal(false);
  const startLiveCover = vi.fn();
  let routerUrl = '/testuser/test-project';
  let routerEvents: Subject<NavigationEnd>;
  let copyMoves$: Subject<CopyMoving>;
  const locate = vi.fn<ProjectCopiesService['locate']>();
  const finishMoves = vi.fn<ProjectCopiesService['finishMoves']>();
  const isArriving = vi.fn<ProjectActivationService['isArriving']>();
  const isSetAside = vi.fn<ProjectCopiesService['isSetAside']>();
  const addressNow = vi.fn<ProjectCopiesService['addressNow']>();

  beforeEach(async () => {
    // Reset signals
    projectSignal.set(mockProject);
    elementsSignal.set([]);
    pinnedElementIdsSignal.set([]);
    openTabsSignal.set([]);
    selectedTabIndexSignal.set(0);
    isLoadingSignal.set(false);
    localMode.set(false);
    restoredTabsProjectKeySignal.set(null);
    errorSignal.set(undefined);
    openDocumentsSignal.set([]);
    visibleElementsSignal.set([]);
    syncStateSignal.set(DocumentSyncState.Synced);
    coverSourceSignal.set(undefined);
    isUnreadableSignal.set(false);
    isOwnerSignal.set(true);
    startLiveCover.mockClear();
    routerUrl = '/testuser/test-project';
    copyMoves$ = new Subject();
    locate.mockReset().mockResolvedValue(null);
    finishMoves.mockReset().mockResolvedValue(new Map());
    isArriving.mockReset().mockReturnValue(false);
    isSetAside.mockReset().mockReturnValue(false);
    addressNow.mockReset().mockImplementation(key => key);
    sessionStorage.clear();

    paramsSubject = new BehaviorSubject<Record<string, string>>({
      username: 'testuser',
      slug: 'test-project',
    });

    accessChange$ = new Subject();
    projectStateService = {
      accessChange$,
      project: projectSignal,
      canWrite: signal(true),
      isOwner: isOwnerSignal,
      coverSource: coverSourceSignal,
      showActivity: signal(true),
      elements: elementsSignal,
      pinnedElementIds: pinnedElementIdsSignal,
      openTabs: openTabsSignal,
      selectedTabIndex: selectedTabIndexSignal,
      isLoading: isLoadingSignal,
      restoredTabsProjectKey: restoredTabsProjectKeySignal,
      error: errorSignal,
      isUnreadable: isUnreadableSignal,
      openDocuments: openDocumentsSignal,
      visibleElements: visibleElementsSignal,
      getSyncState: syncStateSignal,
      getLastConnectionError: signal<string | null>(null),
      loadProject: vi.fn().mockResolvedValue(undefined),
      retrySyncConnection: vi.fn().mockResolvedValue(undefined),
      selectTab: vi.fn().mockImplementation((index: number) => {
        selectedTabIndexSignal.set(index);
      }),
      closeTab: vi.fn(),
      openDocument: vi.fn(),
      openSystemTab: vi.fn().mockReturnValue({ index: 1, wasCreated: true }),
      getPublishPlans: vi.fn().mockReturnValue([]),
      createPublishPlan: vi.fn(),
      openPublishPlan: vi.fn(),
      showEditProjectDialog: vi.fn(),
      showNewElementDialog: vi.fn(),
      disconnectSync: vi.fn(),
    };

    documentService = {
      getSyncStatusSignal: vi
        .fn()
        .mockReturnValue(signal(DocumentSyncState.Synced)),
      hasUnsyncedChanges: vi.fn().mockReturnValue(false),
      getActiveConnections: vi.fn().mockReturnValue([]),
      disconnect: vi.fn(),
    };

    recentFilesService = {
      getRecentFilesForProject: vi.fn().mockReturnValue([]),
    };

    breakpointObserver = {
      observe: vi
        .fn()
        .mockReturnValue(
          of({ matches: false, breakpoints: {} } as BreakpointState)
        ),
      isMatched: vi.fn().mockReturnValue(false),
    };

    snackBar = {
      open: vi.fn().mockReturnValue({
        onAction: vi.fn().mockReturnValue({ subscribe: vi.fn() }),
      }),
    };

    routerEvents = new Subject<NavigationEnd>();
    router = {
      navigate: vi.fn().mockResolvedValue(true),
      navigateByUrl: vi.fn().mockResolvedValue(true),
      events: routerEvents.asObservable(),
      get url() {
        return routerUrl;
      },
    };

    projectService = {};

    dialogGateway = {
      openConfirmationDialog: vi.fn().mockResolvedValue(false),
      openEditProjectDialog: vi.fn().mockResolvedValue(null),
      openImportProjectDialog: vi.fn().mockResolvedValue({ success: false }),
    };

    denseLayoutSignal = signal(false);
    settingsService = {
      getSetting: vi.fn().mockReturnValue(true),
      denseLayout: denseLayoutSignal,
    };
    projectSearchService = {
      open: vi.fn(),
    };

    const autoSnapshotService = {
      createAutoSnapshots: vi.fn().mockResolvedValue(undefined),
      clearDirtyState: vi.fn(),
      isEnabled: vi.fn().mockReturnValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ProjectComponent],
      providers: [
        provideIdleServiceWith(NeverIdleBrowser),
        {
          provide: CloudSyncEngineService,
          useValue: {
            status: cloudStatus,
            lastError: cloudLastError,
            failures: cloudFailures,
            problemsOf: (key: string) => `Problems of ${key}`,
            folderOutdated: cloudFolderOutdated,
            initialize: () => undefined,
            syncNow: () => Promise.resolve(),
          },
        },
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: DocumentService, useValue: documentService },
        { provide: RecentFilesService, useValue: recentFilesService },
        { provide: BreakpointObserver, useValue: breakpointObserver },
        { provide: MatSnackBar, useValue: snackBar },
        {
          provide: ActivatedRoute,
          useValue: {
            params: paramsSubject.asObservable(),
            get snapshot() {
              return { params: paramsSubject.value };
            },
          },
        },
        { provide: Router, useValue: router },
        {
          provide: TutorialService,
          useValue: {
            start: vi.fn().mockReturnValue(true),
            maybeAutoStart: vi.fn().mockReturnValue(false),
          },
        },
        { provide: UnifiedProjectService, useValue: projectService },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: CoverSourceService, useFactory: startLiveCover },
        { provide: SettingsService, useValue: settingsService },
        { provide: ProjectSearchService, useValue: projectSearchService },
        {
          provide: StorageContextService,
          useValue: {
            isLocalMode: localMode,
            isCloudMode: cloudMode,
            prefixDbName: vi.fn((name: string) => name),
            getActiveConfig: vi.fn(() => ({ id: 'test-config' })),
            databaseRemoval$: new Subject(),
          },
        },
        { provide: AutoSnapshotService, useValue: autoSnapshotService },
        { provide: MatDialog, useValue: { open: vi.fn() } },
        {
          provide: MediaAutoSyncService,
          useValue: {
            startAutoSync: vi.fn().mockResolvedValue(undefined),
            stopAutoSync: vi.fn(),
            triggerSyncAfterUpload: vi.fn().mockResolvedValue(undefined),
            isActive: signal(false),
            lastSyncTime: signal(null),
          },
        },
        {
          provide: ProjectActivationService,
          useValue: {
            isActivated: vi.fn().mockReturnValue(true),
            isArriving,
            initialize: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ProjectCopiesService,
          useValue: {
            addressNow,
            finishMoves,
            locate,
            isSetAside,
            moves$: copyMoves$,
          },
        },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    // Wait for the async activation check in loadProjectIfActivated
    await fixture.whenStable();
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
  });

  /** Open the page with a public link, as a visitor. */
  function openAsVisitor(): void {
    Object.defineProperty(
      TestBed.inject(PublicProjectContextService),
      'active',
      { value: signal(true) }
    );
    // A public link is public from the first render
    fixture.destroy();
    fixture = TestBed.createComponent(ProjectComponent);
    component = fixture.componentInstance;
  }

  describe('initialization', () => {
    it('should not select a tab on init (that would save over the tab cache)', async () => {
      component.ngOnInit();
      await vi.waitFor(() => {
        expect(projectStateService.loadProject).toHaveBeenCalled();
      });
      expect(projectStateService.selectTab).not.toHaveBeenCalled();
    });

    it('should register the project commands and enter the project context', () => {
      const registry = TestBed.inject(CommandRegistryService);
      expect(registry.isInContext(PROJECT_COMMAND_CONTEXT)).toBe(true);
      expect(registry.get('project.toggleZenMode')).toBeDefined();
      expect(registry.get('project.settings')).toBeDefined();
    });

    it('should remove the project commands and leave the context on destroy', () => {
      const registry = TestBed.inject(CommandRegistryService);
      component.ngOnDestroy();
      expect(registry.isInContext(PROJECT_COMMAND_CONTEXT)).toBe(false);
      expect(registry.get('project.toggleZenMode')).toBeUndefined();
    });
  });

  describe('in a browser that is never idle', () => {
    const isShown = async (selector: string) => {
      fixture.detectChanges();
      await vi.waitFor(() => {
        const page = fixture.nativeElement as HTMLElement;
        expect(page.querySelector(selector)).not.toBeNull();
      });
    };

    it.each([
      ['on a computer', false, '.desktop-sidebar'],
      ['on a phone', true, '.mobile-sidenav'],
    ])('shows the project tree %s', async (_device, isPhone, sidebar) => {
      component.isMobile.set(isPhone);

      await isShown(`${sidebar} app-project-tree`);
      await isShown(`${sidebar} app-connection-status`);
    });

    it('shows the state of the connection beside a collapsed tree', async () => {
      component.sidebarCollapsed.set(true);

      await isShown('.collapsed-sidebar-bottom app-connection-status');
    });

    it('shows the editor in zen mode', async () => {
      vi.spyOn(component, 'canEnableZenMode').mockReturnValue(true);
      vi.spyOn(component, 'getCurrentDocumentId').mockReturnValue('doc-1');
      component.isZenMode.set(true);

      await isShown('.zen-mode-overlay app-document-element-editor');
    });
  });

  describe('when the browser cannot read the project', () => {
    const query = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        selector
      );

    it('says so, and shows no empty project', () => {
      expect(query('.main-container')).not.toBeNull();
      expect(query('[data-testid="unreadable-project"]')).toBeNull();

      isUnreadableSignal.set(true);
      fixture.detectChanges();

      expect(query('.main-container')).toBeNull();
      expect(query('[data-testid="unreadable-project"]')).not.toBeNull();
    });

    it('leads back to the bookshelf', () => {
      isUnreadableSignal.set(true);
      fixture.detectChanges();
      query('[data-testid="unreadable-exit"]')?.click();

      expect(router.navigate).toHaveBeenCalledWith(['/']);
    });
  });

  describe('live cover', () => {
    const source: CoverSource = {
      type: 'canvas',
      elementId: 'canvas-1',
      frameId: 'F1',
    };

    it('is checked once the project turns out to have one', async () => {
      await fixture.whenStable();
      expect(startLiveCover).not.toHaveBeenCalled();

      coverSourceSignal.set(source);
      await vi.waitFor(() => expect(startLiveCover).toHaveBeenCalledOnce());
    });

    it('is left to the owner', async () => {
      isOwnerSignal.set(false);
      coverSourceSignal.set(source);
      await fixture.whenStable();
      expect(startLiveCover).not.toHaveBeenCalled();

      isOwnerSignal.set(true);
      await vi.waitFor(() => expect(startLiveCover).toHaveBeenCalledOnce());
    });

    it('does not keep the page from opening when it cannot be checked', async () => {
      const warn = vi.spyOn(TestBed.inject(LoggerService), 'warn');
      startLiveCover.mockImplementationOnce(() => {
        throw new Error('chunk is gone');
      });

      coverSourceSignal.set(source);

      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'ProjectComponent',
          'The live cover could not be checked',
          expect.any(Error)
        )
      );
    });
  });

  describe('cloud sync strip', () => {
    afterEach(() => {
      cloudMode.set(false);
      cloudStatus.set('disabled');
      cloudLastError.set(null);
      cloudFailures.set(new Map());
      cloudFolderOutdated.set(false);
    });

    it('stays up while files of this project are not synced', () => {
      const strip = component as unknown as {
        stripSyncState: () => string;
        stripIncomplete: () => boolean;
        stripLastError: () => string | null;
      };
      const { username, slug } = mockProject;
      const failures: SyncFailures = new Map([
        [`${username}/${slug}`, [syncFailure('file', { name: 'map.png' })]],
      ]);
      cloudMode.set(true);
      cloudStatus.set('error');
      cloudFailures.set(failures);
      cloudLastError.set('What is wrong with all projects');
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);
      expect(strip.stripIncomplete()).toBe(true);
      expect(strip.stripLastError()).toBe(`Problems of ${username}/${slug}`);

      // It would go away and come back with each sync otherwise
      cloudStatus.set('syncing');
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);
      expect(strip.stripIncomplete()).toBe(true);

      // Being offline matters more
      cloudStatus.set('offline');
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);
      expect(strip.stripIncomplete()).toBe(false);

      cloudStatus.set('synced');
      cloudFailures.set(new Map());
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Synced);
      expect(strip.stripIncomplete()).toBe(false);
    });

    it('asks for the storage stats of a server only', () => {
      const strip = component as unknown as {
        elementsDocId: () => string | null;
      };
      const { username, slug } = mockProject;
      expect(strip.elementsDocId()).toBe(`${username}:${slug}:elements`);

      cloudMode.set(true);
      expect(strip.elementsDocId()).toBeNull();
    });

    it('leaves files of other projects to the menu', () => {
      const strip = component as unknown as { stripSyncState: () => string };
      cloudMode.set(true);
      cloudStatus.set('error');
      cloudFailures.set(new Map([['someone/else', [syncFailure('file')]]]));
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Synced);

      // The list of projects is about this one, too
      cloudFailures.set(new Map([['', [syncFailure('projectList')]]]));
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);

      // Nothing at all was synced
      cloudFailures.set(new Map());
      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);
    });

    it('explains an outdated folder in the app language, not the engine message', () => {
      const strip = component as unknown as {
        stripSyncState: () => string;
        stripLastError: () => string | null;
      };
      cloudMode.set(true);
      cloudStatus.set('outdated');
      cloudFolderOutdated.set(true);
      cloudLastError.set('English engine message');

      expect(strip.stripSyncState()).toBe(DocumentSyncState.Local);
      expect(strip.stripLastError()).toContain('newer version of Inkweld');
      expect(strip.stripLastError()).not.toBe('English engine message');

      // Going offline replaces the status but not the reason.
      cloudStatus.set('offline');
      expect(strip.stripLastError()).toContain('newer version of Inkweld');

      // Once a protocol check passes, other errors show as they are.
      cloudFolderOutdated.set(false);
      cloudStatus.set('error');
      expect(strip.stripLastError()).toBe('English engine message');
    });
  });

  describe('sidebar toggling', () => {
    it('should toggle sidebar visibility for desktop', () => {
      component['isMobile'].set(false);
      expect(component['showSidebar']()).toBe(true);

      component.toggleSidebar();
      expect(component['showSidebar']()).toBe(false);

      component.toggleSidebar();
      expect(component['showSidebar']()).toBe(true);
    });
  });

  describe('document opening', () => {
    it('closes mobile sidenav when a document is opened', () => {
      const mockSidenav = { close: vi.fn().mockResolvedValue(undefined) };
      component.sidenav = mockSidenav as any;
      component.isMobile.set(true);
      component.onDocumentOpened(mockElement);
      expect(mockSidenav.close).toHaveBeenCalled();
    });

    it('does not close sidenav on desktop', () => {
      const mockSidenav = { close: vi.fn().mockResolvedValue(undefined) };
      component.sidenav = mockSidenav as any;
      component.isMobile.set(false);
      component.onDocumentOpened(mockElement);
      expect(mockSidenav.close).not.toHaveBeenCalled();
    });

    it.each([
      { where: 'a phone', isMobile: true, closed: 1 },
      { where: 'a desktop', isMobile: false, closed: 0 },
    ])(
      'closes the menu $closed times on $where when another page opens',
      ({ isMobile, closed }) => {
        const mockSidenav = { close: vi.fn().mockResolvedValue(undefined) };
        component.sidenav = mockSidenav as any;
        component.isMobile.set(isMobile);

        // What was created from the menu, for one, opens by its address
        const url = '/testuser/test-project/document/elem-1';
        routerEvents.next(new NavigationEnd(1, url, url));

        expect(mockSidenav.close).toHaveBeenCalledTimes(closed);
      }
    );

    it('closes the menu of a phone with its Home entry too', () => {
      component.isMobile.set(true);
      fixture.detectChanges();
      const toggle = vi
        .spyOn(component, 'toggleSidebar')
        .mockImplementation(() => {});

      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('.mobile-tab-item')!
        .click();

      expect(toggle).toHaveBeenCalledOnce();
      expect(projectStateService.selectTab).toHaveBeenCalledWith(0);
    });
  });

  describe('tab management', () => {
    it('should close tab at specified index', () => {
      // Need at least 2 tabs for closeTab to be allowed
      openTabsSignal.set([
        { type: 'home', label: 'Home' },
        { type: 'document', label: 'Doc 1', element: { id: 'doc1' } },
      ]);
      const mockEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      component.closeTab(1, mockEvent as unknown as MouseEvent);
      expect(projectStateService.closeTab).toHaveBeenCalledWith(1);
    });

    it('should not close the last tab', () => {
      // When there's only one tab, closeTab should not be called
      openTabsSignal.set([{ type: 'home', label: 'Home' }]);
      component.closeTab(0);
      expect(projectStateService.closeTab).not.toHaveBeenCalled();
    });

    it('should set selected tab index', () => {
      component.setSelectedTabIndex(2);
      expect(projectStateService.selectTab).toHaveBeenCalledWith(2);
    });
  });

  describe('navigation', () => {
    it('should exit project and navigate home', () => {
      component.exitProject();
      expect(router.navigate).toHaveBeenCalledWith(['/']);
    });

    it('should navigate to home tab via goHome', () => {
      component.goHome();
      expect(projectStateService.selectTab).toHaveBeenCalledWith(0);
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
      ]);
    });

    describe('reopening the restored tab without a tab bar', () => {
      const docTab = {
        id: 'elem-1',
        name: 'Test Document',
        type: 'document',
        element: mockElement,
      };
      const homeTab = {
        id: 'system-home',
        name: 'Home',
        type: 'system',
        systemType: 'home',
      };

      function restore(selectedIndex: number): void {
        openTabsSignal.set([homeTab, docTab]);
        selectedTabIndexSignal.set(selectedIndex);
        restoredTabsProjectKeySignal.set('testuser/test-project');
        TestBed.tick();
      }

      beforeEach(() => {
        vi.mocked(router.navigate!).mockClear();
      });

      it('routes to the restored tab on phones', () => {
        component.isMobile.set(true);
        restore(1);

        expect(router.navigate).toHaveBeenCalledWith(
          ['/', 'testuser', 'test-project', 'document', 'elem-1'],
          { replaceUrl: true }
        );
      });

      it('routes to the restored tab of a writer whose name an address encodes', () => {
        component.isMobile.set(true);
        projectSignal.set({ ...mockProject, username: 'Anna Lee' });
        routerUrl = '/Anna%20Lee/test-project';
        openTabsSignal.set([homeTab, docTab]);
        selectedTabIndexSignal.set(1);
        restoredTabsProjectKeySignal.set('Anna Lee/test-project');
        TestBed.tick();

        expect(router.navigate).toHaveBeenCalledWith(
          ['/', 'Anna Lee', 'test-project', 'document', 'elem-1'],
          { replaceUrl: true }
        );
      });

      it('routes to the restored tab on desktop with tabs turned off', () => {
        vi.mocked(settingsService.getSetting!).mockReturnValue(false);
        restore(1);

        expect(router.navigate).toHaveBeenCalledTimes(1);
      });

      it('leaves it to the tab bar when tabs are shown', () => {
        restore(1);

        expect(router.navigate).not.toHaveBeenCalled();
      });

      it('lets a deep link win', () => {
        component.isMobile.set(true);
        routerUrl = '/testuser/test-project/settings';
        restore(1);

        expect(router.navigate).not.toHaveBeenCalled();
      });

      it('stays put when Home was the active tab', () => {
        component.isMobile.set(true);
        restore(0);

        expect(router.navigate).not.toHaveBeenCalled();
      });

      it('routes only once per project load', () => {
        component.isMobile.set(true);
        restore(1);
        selectedTabIndexSignal.set(0);
        TestBed.tick();
        selectedTabIndexSignal.set(1);
        TestBed.tick();

        expect(router.navigate).toHaveBeenCalledTimes(1);
      });
    });

    it('should open the project search dialog', () => {
      component.openProjectSearch();

      expect(projectSearchService.open).toHaveBeenCalledTimes(1);
    });
  });

  describe('system tabs', () => {
    it('should show media library', () => {
      component.onShowMediaLibrary();
      expect(projectStateService.openSystemTab).toHaveBeenCalledWith('media');
      expect(projectStateService.selectTab).toHaveBeenCalledWith(1);
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
        'media',
      ]);
    });

    it('should navigate to media via route params before project state loads', () => {
      projectSignal.set(undefined);
      component.onShowMediaLibrary();
      expect(projectStateService.openSystemTab).toHaveBeenCalledWith('media');
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
        'media',
      ]);
    });
  });

  describe('publish project', () => {
    it('should open publish plan when onPublishClick is called', () => {
      component.onPublishClick();

      // Should create a new publish plan since none exist
      expect(projectStateService.createPublishPlan).toHaveBeenCalled();
      expect(projectStateService.openPublishPlan).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalled();
    });

    it('should open existing publish plan when one exists', () => {
      const existingPlan = { id: 'plan-1', name: 'Test Plan' };
      (projectStateService as any).getPublishPlans = vi
        .fn()
        .mockReturnValue([existingPlan]);

      component.onPublishClick();

      // Should open existing plan, not create a new one
      expect(projectStateService.createPublishPlan).not.toHaveBeenCalled();
      expect(projectStateService.openPublishPlan).toHaveBeenCalledWith(
        existingPlan
      );
      expect(router.navigate).toHaveBeenCalled();
    });
  });

  describe('edit project dialog', () => {
    it('should open edit project dialog', () => {
      component.openEditDialog();
      expect(dialogGateway.openEditProjectDialog).toHaveBeenCalledWith(
        mockProject
      );
    });
  });

  describe('zen mode', () => {
    function showDocumentTab(): void {
      selectedTabIndexSignal.set(1);
      openTabsSignal.set([
        {
          id: 'system-home',
          name: 'Home',
          type: 'system',
          systemType: 'home',
        },
        {
          type: 'document',
          element: mockElement,
          id: mockElement.id,
          name: 'Test',
        },
      ]);
    }

    it('should not enable zen mode when on home tab', () => {
      openTabsSignal.set([
        {
          id: 'system-home',
          name: 'Home',
          type: 'system',
          systemType: 'home',
        },
      ]);
      selectedTabIndexSignal.set(0);
      component.toggleZenMode();
      expect(component['isZenMode']()).toBe(false);
    });

    it('should return false for canEnableZenMode when no tabs are open', () => {
      selectedTabIndexSignal.set(1);
      openTabsSignal.set([]);
      expect(component.canEnableZenMode()).toBe(false);
    });

    it('should toggle zen mode when a tab requests it via ZenModeService', () => {
      showDocumentTab();
      vi.mocked(settingsService.getSetting!).mockReturnValue(false);

      TestBed.inject(ZenModeService).requestToggle();

      expect(component['isZenMode']()).toBe(true);
    });

    it('opens in the window where the browser has no full screen', () => {
      // An iPhone, or jsdom
      showDocumentTab();

      component.toggleZenMode();

      expect(component.isZenMode()).toBe(true);
    });

    describe('with full screen', () => {
      const root = document.documentElement;
      const request = vi.fn().mockResolvedValue(undefined);
      const exit = vi.fn().mockResolvedValue(undefined);

      beforeEach(() => {
        Object.assign(document, {
          fullscreenEnabled: true,
          exitFullscreen: exit,
        });
        Object.assign(root, { requestFullscreen: request });
        showDocumentTab();
      });

      afterEach(() => {
        Reflect.deleteProperty(document, 'fullscreenEnabled');
        Reflect.deleteProperty(document, 'fullscreenElement');
        Reflect.deleteProperty(document, 'exitFullscreen');
        Reflect.deleteProperty(root, 'requestFullscreen');
      });

      it('fills the screen, and gives it back', () => {
        component.toggleZenMode();
        expect(request).toHaveBeenCalledOnce();

        Object.assign(document, { fullscreenElement: root });
        component.toggleZenMode();
        expect(component.isZenMode()).toBe(false);
        expect(exit).toHaveBeenCalledOnce();
      });

      it('stays in the window when the writer prefers that', () => {
        request.mockClear();
        vi.mocked(settingsService.getSetting!).mockReturnValue(false);

        component.toggleZenMode();

        expect(component.isZenMode()).toBe(true);
        expect(request).not.toHaveBeenCalled();
      });
    });

    it('keeps the keyboard out of the page behind its editor', () => {
      const behind = (fixture.nativeElement as HTMLElement).querySelector(
        '.main-container'
      )!;
      const { editorOpen } = TestBed.inject(ZenModeService);
      expect(behind.hasAttribute('inert')).toBe(false);

      editorOpen.set(true);
      TestBed.tick();
      expect(behind.hasAttribute('inert')).toBe(true);

      editorOpen.set(false);
      TestBed.tick();
      expect(behind.hasAttribute('inert')).toBe(false);
    });

    it('is dark in every part, whatever the theme', () => {
      showDocumentTab();
      component.toggleZenMode();
      TestBed.tick();

      const overlay = (fixture.nativeElement as HTMLElement).querySelector(
        '.zen-mode-overlay'
      );
      expect(overlay?.classList).toContain('dark-theme');
    });
  });

  describe('getCurrentDocumentId', () => {
    it('should return null when URL does not contain /document/', () => {
      routerUrl = '/testuser/test-project';
      expect(component.getCurrentDocumentId()).toBeNull();
    });

    it('should return null when on home tab', () => {
      routerUrl = '/testuser/test-project/document/elem-1';
      openTabsSignal.set([
        {
          id: 'system-home',
          name: 'Home',
          type: 'system',
          systemType: 'home',
        },
      ]);
      selectedTabIndexSignal.set(0);
      expect(component.getCurrentDocumentId()).toBeNull();
    });

    it('should return document ID for document tab', () => {
      routerUrl = '/testuser/test-project/document/elem-1';
      selectedTabIndexSignal.set(1);
      openTabsSignal.set([
        {
          id: 'system-home',
          name: 'Home',
          type: 'system',
          systemType: 'home',
        },
        {
          type: 'document',
          element: mockElement,
          id: mockElement.id,
          name: 'Test',
        },
      ]);
      expect(component.getCurrentDocumentId()).toBe(
        'testuser:test-project:elem-1'
      );
    });
  });

  describe('sidebar resize', () => {
    it('should update sidebar width on drag move', () => {
      component['isMobile'].set(false);
      const start = {
        preventDefault: vi.fn(),
        clientX: 300,
      } as unknown as MouseEvent;
      const move = { clientX: 400 } as MouseEvent;

      component.onSidebarResizeStart(start);
      component['onSidebarResizeMove'](move);
      component['onSidebarResizeEnd']();

      expect(component['sidebarWidth']()).toBe(400);
      expect(localStorage.getItem('sidebarWidth')).toBe('400');
    });

    it('should clamp sidebar width within bounds', () => {
      component['isMobile'].set(false);
      component.onSidebarResizeStart({
        preventDefault: vi.fn(),
        clientX: 300,
      } as unknown as MouseEvent);

      component['onSidebarResizeMove']({ clientX: 1000 } as MouseEvent);
      expect(component['sidebarWidth']()).toBe(480);

      component['onSidebarResizeMove']({ clientX: 50 } as MouseEvent);
      expect(component['sidebarWidth']()).toBe(200);

      component['onSidebarResizeEnd']();
      localStorage.removeItem('sidebarWidth');
    });

    it('resizes with the arrow keys', () => {
      component['isMobile'].set(false);
      component['sidebarWidth'].set(470);

      // The arrow keys move the native range input
      component['onSidebarWidthInput'](460);
      expect(component['sidebarWidth']()).toBe(460);
      expect(localStorage.getItem('sidebarWidth')).toBe('460');
      localStorage.removeItem('sidebarWidth');
    });

    it('should not resize on mobile', () => {
      component['isMobile'].set(true);
      localStorage.removeItem('sidebarWidth');

      component.onSidebarResizeStart({
        preventDefault: vi.fn(),
        clientX: 300,
      } as unknown as MouseEvent);
      component['onSidebarResizeMove']({ clientX: 400 } as MouseEvent);

      expect(component['sidebarWidth']()).toBe(300);
      expect(localStorage.getItem('sidebarWidth')).toBeNull();
    });

    it('should ignore invalid stored sidebar width on construction', () => {
      localStorage.setItem('sidebarWidth', 'not-a-number');

      const freshFixture = TestBed.createComponent(ProjectComponent);
      const freshComponent = freshFixture.componentInstance;

      expect(freshComponent['sidebarWidth']()).toBe(300);

      localStorage.removeItem('sidebarWidth');
      freshFixture.destroy();
    });
  });

  describe('file import', () => {
    it('should open import dialog on import clicked', () => {
      (
        dialogGateway.openImportProjectDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ success: true, slug: 'imported-project' });

      component.onImportClicked();
      expect(dialogGateway.openImportProjectDialog).toHaveBeenCalled();
    });

    it('should show snackbar on successful import', async () => {
      (
        dialogGateway.openImportProjectDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        success: true,
        username: 'importer',
        slug: 'imported-project',
      });
      vi.mocked(snackBar.open!).mockReturnValue({
        onAction: () => of(undefined),
      } as ReturnType<MatSnackBar['open']>);

      component.onImportClicked();
      // Wait for the promise to resolve
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(snackBar.open).toHaveBeenCalledWith(
        'Project imported successfully!',
        'View',
        { duration: 5000 }
      );
      // Not to a project of the owner of the one that is open
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'importer',
        'imported-project',
      ]);
    });
  });

  describe('recent document', () => {
    it('should open recent document when clicked', () => {
      elementsSignal.set([mockElement]);

      component.onRecentDocumentClick(mockElement.id);
      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
      // Without a tab bar only the address shows it
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
        'document',
        mockElement.id,
      ]);
    });

    it('should not open document when not found', () => {
      elementsSignal.set([]);

      component.onRecentDocumentClick('non-existent');
      expect(projectStateService.openDocument).not.toHaveBeenCalled();
    });

    it('should handle keyboard navigation for recent documents', () => {
      elementsSignal.set([mockElement]);

      const enterEvent = new KeyboardEvent('keydown', { key: 'Enter' });
      component.onRecentDocumentKeydown(enterEvent, mockElement.id);
      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('should ignore unrelated keys for recent documents', () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape' });

      component.onRecentDocumentKeydown(event, mockElement.id);

      expect(projectStateService.openDocument).not.toHaveBeenCalled();
    });
  });

  describe('beforeunload handler', () => {
    it('should not prevent navigation when no unsaved changes', () => {
      const event = new Event('beforeunload');
      Object.defineProperty(event, 'preventDefault', { value: vi.fn() });

      const result = component.onBeforeUnload(event);
      expect(result).toBe(true);
    });

    it('should block navigation when unsaved changes exist', () => {
      const event = new Event('beforeunload');
      Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
      (
        component as unknown as { hasUnsavedChanges: boolean }
      ).hasUnsavedChanges = true;

      const result = component.onBeforeUnload(event);

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(result).toBe('');
    });
  });

  describe('canDeactivate guard', () => {
    it('should return true when no unsaved changes', async () => {
      const result = await component.canDeactivate();
      expect(result).toBe(true);
    });

    it('should ask for confirmation when unsynced changes exist', async () => {
      (
        component as unknown as { hasUnsavedChanges: boolean }
      ).hasUnsavedChanges = true;
      (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);

      await expect(component.canDeactivate()).resolves.toBe(false);
      expect(dialogGateway.openConfirmationDialog).toHaveBeenCalledTimes(1);
    });
  });

  describe('palette commands', () => {
    const run = (id: string): boolean =>
      TestBed.inject(CommandRegistryService).run(id);

    it('should open project tabs', () => {
      const openSystemTab = vi.mocked(projectStateService.openSystemTab!);
      openSystemTab.mockClear();
      run('project.settings');
      run('project.media');
      run('project.publishing');
      run('project.activity');
      expect(openSystemTab.mock.calls.map(call => call[0])).toEqual([
        'settings',
        'media',
        'publish-plans',
        'activity',
      ]);
    });

    it('should go to the project home', () => {
      run('project.home');
      expect(projectStateService.selectTab).toHaveBeenCalledWith(0);
    });

    it('should collapse the desktop sidebar and toggle the mobile drawer', () => {
      component.isMobile.set(false);
      const collapsed = component.sidebarCollapsed();
      run('project.toggleSidebar');
      expect(component.sidebarCollapsed()).toBe(!collapsed);

      component.isMobile.set(true);
      const toggleSpy = vi
        .spyOn(component, 'toggleSidebar')
        .mockImplementation(() => undefined);
      run('project.toggleSidebar');
      expect(toggleSpy).toHaveBeenCalled();
    });

    it('should create next to the open element', () => {
      const folder = {
        id: 'folder-1',
        name: 'Folder',
        type: ElementType.Folder,
        parentId: null,
        expandable: true,
      } as unknown as Element;
      const doc = {
        id: 'doc-1',
        name: 'Doc',
        type: ElementType.Item,
        parentId: 'folder-1',
        expandable: false,
      } as unknown as Element;
      elementsSignal.set([folder, doc]);
      openTabsSignal.set([
        { type: 'home' },
        { id: 'doc-1', type: 'document', element: doc },
      ]);
      selectedTabIndexSignal.set(1);

      run('project.newElement');
      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith(
        folder,
        doc,
        undefined
      );
    });

    it('should show snapshots and find in the open document', () => {
      const doc = {
        id: 'doc-1',
        name: 'Doc',
        type: ElementType.Item,
        parentId: null,
      } as unknown as Element;
      openTabsSignal.set([
        { type: 'home' },
        { id: 'doc-1', type: 'document', element: doc },
      ]);
      selectedTabIndexSignal.set(1);
      routerUrl = '/testuser/test-project/document/doc-1';
      dialogGateway.openSnapshotsDialog = vi.fn().mockResolvedValue(undefined);
      const findSpy = vi
        .spyOn(TestBed.inject(FindInDocumentService), 'open')
        .mockImplementation(() => undefined);

      expect(run('project.openSnapshots')).toBe(true);
      expect(dialogGateway.openSnapshotsDialog).toHaveBeenCalledWith({
        documentId: 'testuser:test-project:doc-1',
        startWithCreate: false,
      });
      expect(run('project.findInDocument')).toBe(true);
      expect(findSpy).toHaveBeenCalled();
    });

    it('should grey out document commands without a document tab', () => {
      expect(run('project.takeSnapshot')).toBe(false);
      expect(run('project.toggleZenMode')).toBe(false);
    });
  });

  describe('cleanup', () => {
    it('should clean up subscriptions on destroy', () => {
      const destroySpy = vi.spyOn(component['destroy$'], 'next');
      const completeSpy = vi.spyOn(component['destroy$'], 'complete');

      component.ngOnDestroy();

      expect(destroySpy).toHaveBeenCalled();
      expect(completeSpy).toHaveBeenCalled();
    });

    it('should close all collaboration connections on destroy', () => {
      component.ngOnDestroy();

      // Leaving a project must tear down the per-doc WebSockets and the
      // elements WebSocket so their reconnect loops can't keep running after
      // the component is gone (the route is no longer reused on exit).
      expect(documentService.disconnect).toHaveBeenCalledTimes(1);
      expect(projectStateService.disconnectSync).toHaveBeenCalledTimes(1);
    });
  });

  describe('sync recovery', () => {
    it('should retry sync by forcing a fresh provider connection', async () => {
      (projectStateService.loadProject as ReturnType<typeof vi.fn>).mockClear();

      await component.onRetrySyncConnection();

      // A plain loadProject() short-circuits while a (possibly dead) provider
      // object exists, so the retry must force a teardown + reconnect.
      expect(projectStateService.retrySyncConnection).toHaveBeenCalled();
      expect(projectStateService.loadProject).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith('Reconnecting...', undefined, {
        duration: 2000,
      });
    });

    it('should report success only when the provider actually reconnected', async () => {
      syncStateSignal.set(DocumentSyncState.Synced);

      await component.onRetrySyncConnection();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Reconnected successfully',
        'Close',
        { duration: 3000 }
      );
    });

    it('should report still-offline when the provider fell back to local mode', async () => {
      // loadProject resolves successfully even when the WS auth failed and
      // the provider fell back to local-only — the snackbar must not claim
      // "reconnected" while the indicator stays offline.
      syncStateSignal.set(DocumentSyncState.Local);

      await component.onRetrySyncConnection();

      expect(snackBar.open).toHaveBeenCalledWith(
        'Could not reach the server — working offline, changes are saved locally',
        'Close',
        { duration: 5000 }
      );
      expect(snackBar.open).not.toHaveBeenCalledWith(
        'Reconnected successfully',
        'Close',
        expect.anything()
      );
    });

    it('does not say that changes are saved while they are not', async () => {
      TestBed.inject(DocumentStorageService).hold('alice:novel:chapter', {
        text: new Uint8Array(),
        isWhole: true,
        isSent: false,
      });
      syncStateSignal.set(DocumentSyncState.Local);

      await component.onRetrySyncConnection();

      expect(snackBar.open).toHaveBeenLastCalledWith(
        'Failed to reconnect to server',
        'Close',
        { duration: 5000 }
      );
    });

    it('should surface a reconnect failure', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      (
        projectStateService.retrySyncConnection as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('reconnect failed'));

      await component.onRetrySyncConnection();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Failed to reconnect:',
        expect.any(Error)
      );
      expect(snackBar.open).toHaveBeenCalledWith(
        'Failed to reconnect to server',
        'Close',
        { duration: 5000 }
      );
      consoleSpy.mockRestore();
    });
  });

  describe('setupBreakpointObserver', () => {
    it('should set sidenav to side mode and open on desktop', () => {
      const mockSidenav = {
        mode: 'over' as string,
        open: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      };
      component.sidenav = mockSidenav as any;

      (breakpointObserver.observe as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ matches: false, breakpoints: {} } as BreakpointState)
      );

      component.setupBreakpointObserver();

      expect(mockSidenav.mode).toBe('side');
      expect(mockSidenav.open).toHaveBeenCalled();
    });

    it('should set sidenav to over mode and close on mobile', () => {
      const mockSidenav = {
        mode: 'side' as string,
        open: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      };
      component.sidenav = mockSidenav as any;

      (breakpointObserver.observe as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ matches: true, breakpoints: {} } as BreakpointState)
      );

      component.setupBreakpointObserver();

      expect(mockSidenav.mode).toBe('over');
      expect(mockSidenav.close).toHaveBeenCalled();
    });
  });

  describe('miscellaneous actions', () => {
    it('should go to a new document at the root level', async () => {
      projectStateService.showNewElementDialog = vi
        .fn()
        .mockResolvedValue(mockElement);

      component.onCreateNewDocument();

      await vi.waitFor(() =>
        expect(router.navigate).toHaveBeenCalledWith([
          '/',
          'testuser',
          'test-project',
          'document',
          mockElement.id,
        ])
      );
      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith(
        undefined,
        undefined,
        undefined
      );
    });

    it('should detect the selected system tab', () => {
      openTabsSignal.set([
        { type: 'system', systemType: 'media' },
        { type: 'system', systemType: 'settings' },
      ]);
      selectedTabIndexSignal.set(1);

      expect(component.isSystemTabSelected('settings')).toBe(true);
      expect(component.isSystemTabSelected('media')).toBe(false);
    });
  });

  describe('getIconForElement', () => {
    it('should return "folder" for folder elements', () => {
      expect(component.getIconForElement(mockFolderElement)).toBe('folder');
    });

    it('should return "description" for non-folder elements', () => {
      expect(component.getIconForElement(mockElement)).toBe('description');
    });
  });

  describe('project activation guard', () => {
    it('should redirect to home when project is not activated', async () => {
      const activationService = TestBed.inject(ProjectActivationService);
      (
        activationService.isActivated as ReturnType<typeof vi.fn>
      ).mockReturnValue(false);

      // Trigger route params change
      routerUrl = '/testuser/deactivated-project';
      paramsSubject.next({ username: 'testuser', slug: 'deactivated-project' });

      await vi.waitFor(() => {
        expect(router.navigate).toHaveBeenCalledWith(['/']);
      });
      // Should NOT load the project
      expect(projectStateService.loadProject).toHaveBeenCalledTimes(1); // only the initial call
      // And it must explain itself — the silent redirect read as the app
      // mysteriously bouncing back to the main screen.
      expect(snackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('deactivated-project'),
        'Close',
        expect.any(Object)
      );
    });

    it('should load project when it is activated', async () => {
      const activationService = TestBed.inject(ProjectActivationService);
      (
        activationService.isActivated as ReturnType<typeof vi.fn>
      ).mockReturnValue(true);

      paramsSubject.next({ username: 'testuser', slug: 'active-project' });

      await vi.waitFor(() => {
        expect(projectStateService.loadProject).toHaveBeenCalledWith(
          'testuser',
          'active-project'
        );
      });
      expect(router.navigate).not.toHaveBeenCalledWith(['/']);
    });

    it('should load a project when the browser cannot tell', async () => {
      const activationService = TestBed.inject(ProjectActivationService);
      vi.mocked(activationService.initialize).mockRejectedValueOnce(
        new Error('no answer')
      );
      vi.mocked(activationService.isActivated).mockReturnValue(false);

      paramsSubject.next({ username: 'testuser', slug: 'some-project' });

      await vi.waitFor(() => {
        expect(projectStateService.loadProject).toHaveBeenCalledWith(
          'testuser',
          'some-project'
        );
      });
      expect(router.navigate).not.toHaveBeenCalledWith(['/']);
    });
  });

  describe('when somebody changes the role of the user', () => {
    const access = (canRead: boolean, canWrite: boolean) =>
      ({ canRead, canWrite }) as ProjectAccess;

    it.each([
      ['You can only view this project now.', access(true, false)],
      ['You can edit this project now', access(true, true)],
      ['You no longer have access to this project.', access(false, false)],
    ])('says "%s"', (text, change) => {
      fixture.detectChanges();
      accessChange$.next(change);

      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining(text),
        'Close',
        { duration: 10_000 }
      );
    });
  });

  describe('a project whose copy is at another address', () => {
    const shown = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector(selector);

    /** Somebody opens an address that isn't on this device. */
    function open(url: string): void {
      vi.mocked(
        TestBed.inject(ProjectActivationService).isActivated
      ).mockReturnValue(false);
      vi.mocked(projectStateService.loadProject!).mockClear();
      const [, username, slug] = url.split('/');
      routerUrl = url;
      paramsSubject.next({ username, slug });
    }

    it('is opened once the copy has been brought here', async () => {
      let bring!: (address: string) => void;
      locate.mockReturnValue(new Promise(resolve => (bring = resolve)));

      open('/testuser/new-address');
      await vi.waitFor(() =>
        expect(locate).toHaveBeenCalledExactlyOnceWith('testuser/new-address')
      );
      fixture.detectChanges();
      expect(shown('.loading-indicator')).not.toBeNull();
      expect(projectStateService.loadProject).not.toHaveBeenCalled();

      bring('testuser/new-address');
      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalledWith(
          'testuser',
          'new-address'
        )
      );
      fixture.detectChanges();
      expect(shown('.loading-indicator')).toBeNull();
      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('is opened at the address that it has by now, on the same page', async () => {
      locate.mockResolvedValue('testuser/new-address');

      open('/testuser/old-address/document/doc1');
      await vi.waitFor(() =>
        expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith(
          '/testuser/new-address/document/doc1',
          { replaceUrl: true }
        )
      );
      expect(projectStateService.loadProject).not.toHaveBeenCalled();

      vi.mocked(
        TestBed.inject(ProjectActivationService).isActivated
      ).mockReturnValue(true);
      paramsSubject.next({ username: 'testuser', slug: 'new-address' });
      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalled()
      );
      paramsSubject.next({ username: 'testuser', slug: 'new-address' });
      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalledTimes(2)
      );
      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        'This project now has the address testuser/new-address',
        'Close',
        { duration: 6000 }
      );
    });

    describe('and that was chosen on the bookshelf just before it moved', () => {
      /** Somebody presses its card, which has the old address still. */
      function choose(): void {
        const url = '/testuser/old-address';
        TestBed.inject(Location).replaceState(url, '', { projectId: 'p1' });
        open(url);
      }

      it.each([
        ['nothing', false],
        ['another project', true],
      ])(
        'is opened where it is now, when %s is at the old address',
        async (_, isActivated) => {
          addressNow.mockReturnValue('testuser/new-address');

          choose();
          vi.mocked(
            TestBed.inject(ProjectActivationService).isActivated
          ).mockReturnValue(isActivated);

          await vi.waitFor(() =>
            expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith(
              '/testuser/new-address',
              { replaceUrl: true }
            )
          );
          expect(addressNow).toHaveBeenCalledWith('testuser/old-address', 'p1');
          expect(locate).not.toHaveBeenCalled();
          expect(projectStateService.loadProject).not.toHaveBeenCalled();
          expect(router.navigate).not.toHaveBeenCalledWith(['/']);
          // The page there says so
          expect(sessionStorage.getItem('inkweld-new-address')).toBe(
            'testuser/new-address'
          );
        }
      );

      it.each([
        ['is not on this device', undefined],
        ['was set aside', 'testuser/~p1'],
      ])('is looked for at its address when it %s', async (_, address) => {
        addressNow.mockReturnValue(address);

        choose();

        await vi.waitFor(() =>
          expect(locate).toHaveBeenCalledExactlyOnceWith('testuser/old-address')
        );
        expect(router.navigateByUrl).not.toHaveBeenCalled();
      });

      it('is left alone when somebody has gone on to another one', async () => {
        addressNow.mockReturnValue('testuser/new-address');
        vi.mocked(
          TestBed.inject(ProjectActivationService).initialize
        ).mockImplementationOnce(() => {
          routerUrl = '/testuser/other';
          return Promise.resolve();
        });

        choose();
        await vi.waitFor(() => expect(locate).toHaveBeenCalled());

        expect(addressNow).not.toHaveBeenCalledWith(
          'testuser/old-address',
          'p1'
        );
        expect(router.navigateByUrl).not.toHaveBeenCalled();
      });
    });

    it('is opened once the rest of a move that was cut short is here', async () => {
      isArriving.mockReturnValue(true);
      let finish!: (left: Map<string, unknown>) => void;
      finishMoves.mockReturnValue(new Promise(resolve => (finish = resolve)));

      open('/testuser/new-address');
      vi.mocked(
        TestBed.inject(ProjectActivationService).isActivated
      ).mockReturnValue(true);
      await vi.waitFor(() => expect(finishMoves).toHaveBeenCalledOnce());
      expect(projectStateService.loadProject).not.toHaveBeenCalled();

      finish(new Map());
      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalledOnce()
      );
      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it.each([
      ['fails', () => Promise.reject(new Error('disk is full'))],
      [
        'is left to do',
        () => Promise.resolve(new Map([['testuser/new-address', 'full']])),
      ],
    ])('is opened, and says so, when that %s', async (_, answer) => {
      isArriving.mockReturnValue(true);
      finishMoves.mockImplementation(answer);
      sessionStorage.setItem('inkweld-new-address', 'testuser/new-address');

      open('/testuser/new-address');
      vi.mocked(
        TestBed.inject(ProjectActivationService).isActivated
      ).mockReturnValue(true);

      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalledOnce()
      );
      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('not all of it could be moved'),
        'Close'
      );
      expect(sessionStorage.getItem('inkweld-new-address')).toBeNull();
    });

    it('is not opened over a page that somebody went to meanwhile', async () => {
      locate.mockImplementation(() => {
        routerUrl = '/settings';
        return Promise.resolve('testuser/new-address');
      });

      open('/testuser/old-address');
      await vi.waitFor(() => expect(locate).toHaveBeenCalled());
      await fixture.whenStable();

      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('leaves it to the bookshelf to speak about a copy that was set aside', async () => {
      isSetAside.mockImplementation(key => key === 'testuser/deleted');

      open('/testuser/deleted');
      await vi.waitFor(() =>
        expect(router.navigate).toHaveBeenCalledWith(['/'])
      );

      expect(snackBar.open).not.toHaveBeenCalled();
    });
  });

  describe('when the open project gets another address', () => {
    const replace = vi.fn<(url: string) => void>();
    let arrive: () => void;

    /** The copy leaves the address that is open. */
    function move(to: string, from = 'testuser/test-project'): void {
      const done = new Promise<void>(resolve => (arrive = resolve));
      copyMoves$.next({ from, to, done });
      fixture.detectChanges();
    }

    const isMovingShown = () =>
      !!(fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="project-moving"]'
      );

    beforeEach(() => {
      replace.mockReset();
      vi.stubGlobal('location', { ...globalThis.location, replace });
      vi.mocked(documentService.disconnect!).mockClear();
      vi.mocked(projectStateService.disconnectSync!).mockClear();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('closes everything, and starts over there once all is stored', async () => {
      let isStored!: () => void;
      const storeAll = vi
        .spyOn(TestBed.inject(DocumentStorageService), 'storeAll')
        .mockReturnValue(new Promise(resolve => (isStored = resolve)));
      routerUrl = '/testuser/test-project/document/doc1';
      component['hasUnsavedChanges'] = true;

      move('testuser/new-address');

      expect(isMovingShown()).toBe(true);
      expect(documentService.disconnect).toHaveBeenCalledOnce();
      expect(projectStateService.disconnectSync).toHaveBeenCalledOnce();
      expect(storeAll).not.toHaveBeenCalled();

      arrive();
      await vi.waitFor(() => expect(storeAll).toHaveBeenCalledOnce());
      expect(replace).not.toHaveBeenCalled();
      isStored();
      await vi.waitFor(() =>
        expect(replace).toHaveBeenCalledExactlyOnceWith(
          '/testuser/new-address/document/doc1'
        )
      );
      expect(sessionStorage.getItem('inkweld-new-address')).toBe(
        'testuser/new-address'
      );
      // Nothing is lost, so the browser has nothing to ask
      const leaving = new Event('beforeunload', { cancelable: true });
      component.onBeforeUnload(leaving);
      expect(leaving.defaultPrevented).toBe(false);
    });

    it('does not wait forever for a browser that stores nothing', async () => {
      vi.spyOn(
        TestBed.inject(DocumentStorageService),
        'storeAll'
      ).mockReturnValue(new Promise(() => undefined));
      vi.useFakeTimers();

      move('testuser/new-address');
      arrive();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(replace).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      vi.useRealTimers();

      expect(replace).toHaveBeenCalledOnce();
    });

    it('goes to the bookshelf when the project is gone', async () => {
      move('testuser/~project-1');
      arrive();

      await vi.waitFor(() =>
        expect(replace).toHaveBeenCalledExactlyOnceWith('/')
      );
      expect(sessionStorage.getItem('inkweld-new-address')).toBeNull();
    });

    it('goes there also when some of the copy is still missing', async () => {
      const done = Promise.reject(new Error('disk is full'));
      copyMoves$.next({
        from: 'testuser/test-project',
        to: 'testuser/new-address',
        done,
      });

      await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    });

    it.each([
      [
        'its last address when it gets there',
        () => Promise.resolve(),
        '/testuser/other',
      ],
      // The other project may still be there
      [
        'the bookshelf otherwise',
        () => Promise.reject(new Error('disk is full')),
        '/',
      ],
    ])('that another one has to leave, goes to %s', async (_, end, url) => {
      copyMoves$.next({
        from: 'testuser/test-project',
        to: 'testuser/~project-1',
        goal: 'testuser/other',
        done: end(),
      });

      await vi.waitFor(() =>
        expect(replace).toHaveBeenCalledExactlyOnceWith(url)
      );
    });

    it('leaves a page alone that somebody went to meanwhile', async () => {
      move('testuser/new-address');
      routerUrl = '/testuser/other/document/doc2';
      arrive();
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(isMovingShown()).toBe(false);
      });

      expect(replace).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('inkweld-new-address')).toBeNull();
    });

    it('stays when it is another project', async () => {
      move('testuser/new-address', 'testuser/other');
      arrive();
      await fixture.whenStable();

      expect(isMovingShown()).toBe(false);
      expect(documentService.disconnect).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    });

    it('stays when it is the public page of the project', async () => {
      openAsVisitor();
      routerUrl = '/public/testuser/test-project';
      fixture.detectChanges();
      vi.mocked(documentService.disconnect!).mockClear();

      move('testuser/new-address');
      arrive();
      await fixture.whenStable();

      expect(isMovingShown()).toBe(false);
      expect(documentService.disconnect).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    });

    it('leaves the news to the page of that project', async () => {
      sessionStorage.setItem('inkweld-new-address', 'testuser/new-address');
      vi.mocked(projectStateService.loadProject!).mockClear();

      paramsSubject.next({ username: 'testuser', slug: 'test-project' });
      await vi.waitFor(() =>
        expect(projectStateService.loadProject).toHaveBeenCalledOnce()
      );

      expect(snackBar.open).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('inkweld-new-address')).toBe(
        'testuser/new-address'
      );
    });
  });

  describe('a URL naming an element that is gone', () => {
    const notice = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="missing-element"]'
      );
    const visit = (url: string) => {
      routerUrl = url;
      routerEvents.next(new NavigationEnd(1, url, url));
      fixture.detectChanges();
    };

    beforeEach(() => {
      elementsSignal.set([mockElement, mockFolderElement]);
      fixture.detectChanges();
    });

    it.each(['document', 'folder', 'canvas', 'worldbuilding'])(
      'says so instead of opening an empty %s',
      kind => {
        visit(`/testuser/test-project/${kind}/gone`);
        expect(notice()).not.toBeNull();
      }
    );

    it('stays out of the way for elements that exist and other tabs', () => {
      visit('/testuser/test-project/document/elem-1');
      expect(notice()).toBeNull();
      visit('/testuser/test-project/publish-plan/gone');
      expect(notice()).toBeNull();
    });

    it('says so in an empty local project once it has loaded', () => {
      localMode.set(true);
      elementsSignal.set([]);
      isLoadingSignal.set(true);
      visit('/testuser/test-project/document/gone');
      expect(notice()).toBeNull();

      isLoadingSignal.set(false);
      fixture.detectChanges();
      expect(notice()).not.toBeNull();
    });

    it('waits for the elements of a server project that only just connected', () => {
      elementsSignal.set([]);
      visit('/testuser/test-project/document/gone');
      expect(notice()).toBeNull();
    });

    it('waits until the element list is up to date', () => {
      syncStateSignal.set(DocumentSyncState.Syncing);
      visit('/testuser/test-project/document/gone');
      expect(notice()).toBeNull();

      syncStateSignal.set(DocumentSyncState.Synced);
      fixture.detectChanges();
      expect(notice()).not.toBeNull();

      elementsSignal.update(list => [...list, { ...mockElement, id: 'gone' }]);
      fixture.detectChanges();
      expect(notice()).toBeNull();
    });
  });

  describe('pinnedElements computed signal', () => {
    it('should resolve pinned element ids to their full element objects in order', () => {
      elementsSignal.set([mockElement, mockFolderElement]);
      pinnedElementIdsSignal.set([mockFolderElement.id, mockElement.id]);

      const pinned = component['pinnedElements']();
      expect(pinned).toHaveLength(2);
      expect(pinned[0]).toEqual(mockFolderElement);
      expect(pinned[1]).toEqual(mockElement);
    });

    it('should filter out pinned ids that no longer have a matching element', () => {
      elementsSignal.set([mockElement]);
      pinnedElementIdsSignal.set(['deleted-id', mockElement.id]);

      const pinned = component['pinnedElements']();
      expect(pinned).toHaveLength(1);
      expect(pinned[0]).toEqual(mockElement);
    });
  });

  describe('a phone or tablet that is turned', () => {
    it('keeps the page, with the text that is being written', () => {
      const root = fixture.nativeElement as HTMLElement;
      const outlet = () => root.querySelector('main router-outlet');
      component.isMobile.set(false);
      fixture.detectChanges();
      const before = outlet();
      expect(before).not.toBeNull();

      component.isMobile.set(true);
      fixture.detectChanges();
      expect(outlet()).toBe(before);
      expect(root.querySelector('.desktop-layout')).toBeNull();

      component.isMobile.set(false);
      fixture.detectChanges();
      expect(outlet()).toBe(before);
      expect(root.querySelector('.desktop-layout')).not.toBeNull();
    });
  });

  describe('dense sidebar layout', () => {
    beforeEach(() => {
      component['isMobile'].set(false);
      fixture.detectChanges();
    });

    it('should apply the dense class when the setting is on', async () => {
      denseLayoutSignal.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      expect(
        fixture.nativeElement.querySelector('.desktop-layout.dense-sidebar')
      ).not.toBeNull();
    });

    it('should remove the dense class reactively when the user opts out', async () => {
      denseLayoutSignal.set(false);
      fixture.detectChanges();
      await fixture.whenStable();

      expect(
        fixture.nativeElement.querySelector('.desktop-layout.dense-sidebar')
      ).toBeNull();
    });
  });

  describe('Project Settings under a public link', () => {
    const layouts = [
      { layout: 'sidebar', mobile: false, collapsed: false },
      { layout: 'collapsed', mobile: false, collapsed: true },
      { layout: 'mobile', mobile: true, collapsed: false },
    ];

    const settingsButtonIn = async ({
      layout,
      mobile,
      collapsed,
    }: (typeof layouts)[number]) => {
      component['isMobile'].set(mobile);
      component['sidebarCollapsed'].set(collapsed);
      component['showSidebar'].set(true);
      fixture.detectChanges();
      await fixture.whenStable();
      return fixture.nativeElement.querySelector(
        `[data-testid="${layout}-settings-button"]`
      );
    };

    it.each(layouts)('offers them to members ($layout)', async layout => {
      expect(await settingsButtonIn(layout)).toBeTruthy();
    });

    it.each(layouts)(
      'hides Activity when the project does not show it ($layout)',
      async ({ layout, mobile, collapsed }) => {
        await settingsButtonIn({ layout, mobile, collapsed });
        const activity = () =>
          fixture.nativeElement.querySelector(
            `[data-testid="${layout}-activity-button"]`
          );
        expect(activity()).toBeTruthy();

        (
          projectStateService['showActivity'] as ReturnType<
            typeof signal<boolean>
          >
        ).set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(activity()).toBeNull();
      }
    );

    it.each(layouts)('hides them from a reader ($layout)', async layout => {
      openAsVisitor();
      expect(await settingsButtonIn(layout)).toBeNull();
    });
  });

  describe('collapsed sidebar pinned items', () => {
    beforeEach(() => {
      // Put the sidebar into collapsed mode
      component['sidebarCollapsed'].set(true);
      component['showSidebar'].set(true);
      component['isMobile'].set(false);
    });

    it('should render a button for each pinned element', async () => {
      elementsSignal.set([mockElement, mockFolderElement]);
      pinnedElementIdsSignal.set([mockElement.id, mockFolderElement.id]);
      fixture.detectChanges();
      await fixture.whenStable();

      const buttons = fixture.nativeElement.querySelectorAll(
        '[data-testid^="collapsed-pinned-"]'
      );
      expect(buttons).toHaveLength(2);
    });

    it('should open the element when a pinned button is clicked', async () => {
      elementsSignal.set([mockElement]);
      pinnedElementIdsSignal.set([mockElement.id]);
      fixture.detectChanges();
      await fixture.whenStable();

      const button = fixture.nativeElement.querySelector(
        `[data-testid="collapsed-pinned-${mockElement.name}"]`
      );
      expect(button).not.toBeNull();
      button.click();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('should hide the pinned section after all pins are removed', async () => {
      elementsSignal.set([mockElement]);
      pinnedElementIdsSignal.set([mockElement.id]);
      fixture.detectChanges();
      await fixture.whenStable();

      // Section should be visible
      expect(
        fixture.nativeElement.querySelector('.collapsed-pinned-section')
      ).not.toBeNull();

      // Remove the pin
      pinnedElementIdsSignal.set([]);
      fixture.detectChanges();
      await fixture.whenStable();

      expect(
        fixture.nativeElement.querySelector('.collapsed-pinned-section')
      ).toBeNull();
    });
  });
  describe('as a popped-out document window', () => {
    let popoutFixture: ComponentFixture<ProjectComponent>;

    /** Builds a shell that knows from the outset that it is a pop-out. */
    async function createPopoutShell(url: string): Promise<void> {
      // The shell reads its pop-out status once, during construction, so the
      // one the outer setup already built cannot be reused here.
      fixture.destroy();

      const popoutService = TestBed.inject(PopoutService) as unknown as {
        popout: WritableSignal<boolean>;
      };
      popoutService.popout.set(true);
      routerUrl = url;

      popoutFixture = TestBed.createComponent(ProjectComponent);
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();
    }

    afterEach(() => {
      popoutFixture?.destroy();
      routerUrl = '/testuser/test-project';
    });

    it('opens the document named in its URL once the elements arrive', async () => {
      await createPopoutShell('/testuser/test-project/document/elem-1');

      elementsSignal.set([mockElement]);
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('opens nothing when the URL names an element the project does not have', async () => {
      await createPopoutShell('/testuser/test-project/document/missing');

      elementsSignal.set([mockElement]);
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();

      expect(projectStateService.openDocument).not.toHaveBeenCalled();
    });

    it('leaves a live cover to the main window', async () => {
      await createPopoutShell('/testuser/test-project/document/elem-1');
      startLiveCover.mockClear();

      coverSourceSignal.set({
        type: 'canvas',
        elementId: 'canvas-1',
        frameId: 'F1',
      });
      await popoutFixture.whenStable();

      expect(startLiveCover).not.toHaveBeenCalled();
    });

    it('follows a navigation inside the window to another document', async () => {
      await createPopoutShell('/testuser/test-project/document/missing');
      elementsSignal.set([mockElement, mockFolderElement]);
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();

      routerUrl = '/testuser/test-project/document/elem-1';
      routerEvents.next(new NavigationEnd(1, routerUrl, routerUrl));
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('does not spin when opening the document writes signals it read', async () => {
      // The real openDocument stamps the recent-files list, which reads its
      // own signal and then writes a fresh array every time. If the pop-out
      // effect runs that tracked, the write re-triggers the effect and the
      // window locks up, so stand the mock in for that read-then-write shape.
      const recentFiles = signal<string[]>([]);
      projectStateService.openDocument = vi.fn((element: Element) => {
        recentFiles.set([...recentFiles(), element.id]);
      });

      await createPopoutShell('/testuser/test-project/document/elem-1');
      elementsSignal.set([mockElement]);
      popoutFixture.detectChanges();
      await popoutFixture.whenStable();

      // One settled open, not a runaway. Without untracked this never returns.
      expect(projectStateService.openDocument).toHaveBeenCalledTimes(1);
    });

    it('hides the project chrome but keeps the routed content area', async () => {
      await createPopoutShell('/testuser/test-project/document/elem-1');

      const root = popoutFixture.nativeElement as HTMLElement;
      expect(root.querySelector('app-tab-interface')).toBeNull();
      expect(root.querySelector('.desktop-sidebar')).toBeNull();
      expect(root.querySelector('.collapsed-sidebar')).toBeNull();
      expect(root.querySelector('.content-area')).not.toBeNull();
    });
  });

  describe('address of an element without a tab bar', () => {
    /** Point the router at a URL and let the shell react to it. */
    function navigateTo(url: string): void {
      routerUrl = url;
      routerEvents.next(new NavigationEnd(1, url, url));
      TestBed.tick();
    }

    it('opens the document named in the URL on a phone once the elements arrive', () => {
      component.isMobile.set(true);
      navigateTo('/testuser/test-project/document/elem-1');
      expect(projectStateService.openDocument).not.toHaveBeenCalled();

      elementsSignal.set([mockElement]);
      TestBed.tick();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('opens the document on a desktop with tabs turned off', () => {
      // The template reads the setting too, so build the shell with it off
      // from the outset rather than flipping it under a rendered view.
      fixture.destroy();
      vi.mocked(settingsService.getSetting!).mockReturnValue(false);
      fixture = TestBed.createComponent(ProjectComponent);
      fixture.detectChanges();
      elementsSignal.set([mockElement]);

      navigateTo('/testuser/test-project/document/elem-1');

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('leaves the URL to the tab bar on a desktop with tabs', () => {
      elementsSignal.set([mockElement]);

      navigateTo('/testuser/test-project/document/elem-1');

      expect(projectStateService.openDocument).not.toHaveBeenCalled();
    });

    it('waits for the project load to finish, which replaces the open tabs', () => {
      component.isMobile.set(true);
      isLoadingSignal.set(true);
      elementsSignal.set([mockElement]);
      navigateTo('/testuser/test-project/document/elem-1');
      expect(projectStateService.openDocument).not.toHaveBeenCalled();

      isLoadingSignal.set(false);
      TestBed.tick();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
    });

    it('does not reopen the document when the elements change later', () => {
      component.isMobile.set(true);
      elementsSignal.set([mockElement]);
      navigateTo('/testuser/test-project/document/elem-1');
      expect(projectStateService.openDocument).toHaveBeenCalledTimes(1);

      elementsSignal.set([{ ...mockElement, name: 'Renamed' }]);
      TestBed.tick();

      expect(projectStateService.openDocument).toHaveBeenCalledTimes(1);
    });

    it('opens the document again after leaving and returning to its URL', () => {
      component.isMobile.set(true);
      elementsSignal.set([mockElement]);
      navigateTo('/testuser/test-project/document/elem-1');
      navigateTo('/testuser/test-project');
      navigateTo('/testuser/test-project/document/elem-1');

      expect(projectStateService.openDocument).toHaveBeenCalledTimes(2);
    });

    it('opens the document again when it comes back from the Trash', () => {
      component.isMobile.set(true);
      elementsSignal.set([mockElement]);
      navigateTo('/testuser/test-project/document/elem-1');

      elementsSignal.set([mockFolderElement]);
      TestBed.tick();
      elementsSignal.set([mockElement, mockFolderElement]);
      TestBed.tick();

      expect(projectStateService.openDocument).toHaveBeenCalledTimes(2);
    });

    it('opens the other kinds of elements too', () => {
      component.isMobile.set(true);
      elementsSignal.set([mockElement, mockFolderElement]);
      navigateTo(`/testuser/test-project/folder/${mockFolderElement.id}`);

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockFolderElement
      );
    });
  });
});
