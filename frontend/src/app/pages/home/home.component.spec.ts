import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import { HttpClient } from '@angular/common/http';
import { provideLocationMocks } from '@angular/common/testing';
import {
  computed,
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { type ProjectCardComponent } from '@components/project-card/project-card.component';
import { type ConfirmationDialogData } from '@dialogs/confirmation-dialog/confirmation-dialog.component';
import { LoginDialogComponent } from '@dialogs/login-dialog/login-dialog.component';
import { RegisterDialogComponent } from '@dialogs/register-dialog/register-dialog.component';
import { CollaborationService as CollaborationApiService } from '@inkweld/api/collaboration.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import { type Project, type User } from '@inkweld/index';
import {
  type CollaboratedProject,
  CollaboratorRole,
  type PendingInvitation,
} from '@inkweld/model/models';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { NetworkStatusService } from '@services/core/network-status.service';
import {
  type CoverOpenProject,
  ProjectCoverOpenService,
} from '@services/core/project-cover-open.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { StoragePersistenceService } from '@services/core/storage-persistence.service';
import { TutorialService } from '@services/core/tutorial.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  type AsideCopy,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { ProjectServiceError } from '@services/project/project-service-error';
import { SharedProjectsService } from '@services/project/shared-projects.service';
import { CoverSyncService } from '@services/sync/cover-sync.service';
import { LeftCopiesService } from '@services/sync/left-copies.service';
import { LocalCopyCheckService } from '@services/sync/local-copy-check.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import { ThemeService } from '@themes/theme.service';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  type MockedObject,
  vi,
} from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  HomeComponent,
  PINNED_PROJECTS_STORAGE_KEY,
  PROJECT_SORT_STORAGE_KEY,
} from './home.component';

describe('HomeComponent', () => {
  let component: HomeComponent;
  let fixture: ComponentFixture<HomeComponent>;
  let themeService: MockedObject<ThemeService>;
  let userService: MockedObject<UnifiedUserService>;
  let avatarUserService: Partial<UserService>;
  let projectService: Partial<UnifiedProjectService>;
  let localStorageService: Partial<LocalStorageService>;
  let localProjectData: MockProxy<LocalProjectDataService>;
  let collaborationApiService: Partial<CollaborationApiService>;
  let setupService: Partial<SetupService>;
  let dialogGateway: Partial<DialogGatewayService>;
  let breakpointObserver: MockedObject<BreakpointObserver>;
  let httpClient: MockedObject<HttpClient>;
  let router: MockedObject<Router>;
  let coverOpen: { select: ReturnType<typeof vi.fn> };
  let matDialog: MockedObject<MatDialog>;
  let tutorialService: {
    start: ReturnType<typeof vi.fn>;
    maybeAutoStart: ReturnType<typeof vi.fn>;
  };
  let snackBar: MockedObject<MatSnackBar>;
  const asideCopies = signal<AsideCopy[]>([]);
  const removedTitles = signal<readonly string[]>([]);
  const mockSharedProjects = signal<readonly CollaboratedProject[]>([]);
  let sharedProjects: {
    projects: typeof mockSharedProjects;
    showKnown: Mock<SharedProjectsService['showKnown']>;
    refresh: Mock<SharedProjectsService['refresh']>;
  };
  let coverSyncService: { syncCovers: ReturnType<typeof vi.fn> };
  let projectsService: {
    getProjectStorageSize: ReturnType<typeof vi.fn>;
  };
  let networkOnline: WritableSignal<boolean>;
  let mockSyncQueueService: {
    isSyncing: ReturnType<typeof signal<boolean>>;
    syncAllProjects: ReturnType<typeof vi.fn>;
    cancelSync: ReturnType<typeof vi.fn>;
    getProjectStatus: ReturnType<typeof vi.fn>;
  };
  let localCopyCheck: { checkProject: ReturnType<typeof vi.fn> };
  let storagePersistence: {
    warns: WritableSignal<boolean>;
    shelfOpened: ReturnType<typeof vi.fn>;
  };
  let mockActivationService: {
    initialize: ReturnType<typeof vi.fn>;
    isActivated: ReturnType<typeof vi.fn>;
    isActivationRequired: ReturnType<typeof vi.fn>;
    activate: ReturnType<typeof vi.fn>;
    beginDownload: ReturnType<typeof vi.fn>;
    deactivate: ReturnType<typeof vi.fn>;
    activationVersion: ReturnType<typeof signal<number>>;
  };

  const mockLoadingSignal = signal(false);
  const mockProjectsSignal = signal<Project[]>([]);
  const mockIsAuthenticated = signal(true);
  const mockUserInitialized = signal(true);
  const mockProjectInitialized = signal(true);

  const mockPendingInvitations: PendingInvitation[] = [
    {
      projectId: 'proj-1',
      projectTitle: 'Invited Project',
      projectSlug: 'invited-project',
      ownerUsername: 'owner1',
      role: CollaboratorRole.Viewer,
      invitedAt: Date.now(),
      invitedByUsername: 'owner1',
    },
  ];

  const mockCollaboratedProjects: CollaboratedProject[] = [
    {
      projectId: 'proj-2',
      projectTitle: 'Collaborated Project',
      projectSlug: 'collaborated-project',
      ownerUsername: 'owner2',
      role: CollaboratorRole.Editor,
      acceptedAt: Date.now(),
    },
  ];

  const mockProjects: Project[] = [
    {
      id: '1',
      title: 'Test Project',
      slug: 'test-project',
      username: 'testuser',
      description: 'A test project description',
      createdDate: '2024-01-01',
      updatedDate: '2024-01-01',
    },
    {
      id: '2',
      title: 'Another Project',
      slug: 'another-project',
      username: 'testuser',
      description: 'Another description',
      createdDate: '2024-01-02',
      updatedDate: '2024-01-02',
      coverImage: 'cover.jpg',
    },
  ];

  beforeEach(async () => {
    themeService = {
      update: vi.fn(),
      isDarkMode: vi.fn(),
    } as unknown as MockedObject<ThemeService>;

    breakpointObserver = {
      observe: vi.fn().mockReturnValue(of({ matches: true, breakpoints: {} })),
      isMatched: vi.fn().mockReturnValue(false),
    } as unknown as MockedObject<BreakpointObserver>;

    httpClient = {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
      request: vi.fn().mockReturnValue(of({})),
    } as unknown as MockedObject<HttpClient>;

    router = {
      navigate: vi.fn(),
      url: '/',
    } as unknown as MockedObject<Router>;

    // Stands in for the overlay. The real one holds the navigation back until
    // the reader goes in; the stub runs it so the existing tests still see
    // the routing they assert on.
    coverOpen = {
      select: vi.fn(
        (
          _card: HTMLElement,
          _project: { title: string; username: string },
          navigate: () => Promise<boolean>
        ) => {
          void navigate();
        }
      ),
    };

    tutorialService = {
      start: vi.fn().mockReturnValue(true),
      maybeAutoStart: vi.fn().mockReturnValue(false),
    };

    matDialog = {
      open: vi.fn(),
    } as unknown as MockedObject<MatDialog>;

    snackBar = {
      open: vi.fn().mockReturnValue({
        onAction: vi.fn().mockReturnValue({ subscribe: vi.fn() }),
      }),
    } as unknown as MockedObject<MatSnackBar>;

    const mockUser: User = {
      id: 'user-1',
      username: 'testuser',
      email: 'test@example.com',
      name: 'Test User',
      enabled: true,
    };

    userService = {
      currentUser: signal<User | undefined>(mockUser),
      isAuthenticated: mockIsAuthenticated,
      initialized: mockUserInitialized,
      initialize: vi.fn().mockResolvedValue(undefined),
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as MockedObject<UnifiedUserService>;

    // Reset mock signals once before all tests
    mockLoadingSignal.set(false);
    mockProjectsSignal.set([]);
    mockIsAuthenticated.set(true);
    mockUserInitialized.set(true);
    mockProjectInitialized.set(true);

    // Setup mock project service once
    projectService = {
      isLoading: mockLoadingSignal,
      projects: mockProjectsSignal,
      hasProjects: computed(() => mockProjectsSignal().length > 0),
      initialized: mockProjectInitialized,
      loadProjects: vi.fn().mockResolvedValue(true),
      reloadProjects: vi.fn().mockResolvedValue(true),
      deleteProject: vi.fn().mockResolvedValue(undefined),
    };

    // Setup mock collaboration service
    collaborationApiService = {
      getPendingInvitations: vi.fn().mockReturnValue(of([])),
      acceptInvitation: vi.fn().mockReturnValue(of({ message: 'accepted' })),
      declineInvitation: vi.fn().mockReturnValue(of({ message: 'declined' })),
    };

    mockSharedProjects.set([]);
    sharedProjects = {
      projects: mockSharedProjects,
      showKnown: vi.fn().mockResolvedValue(undefined),
      refresh: vi.fn().mockResolvedValue(undefined),
    };

    // Setup mock offline storage service (for UserAvatarComponent)
    localStorageService = {
      getUserAvatarUrl: vi.fn().mockResolvedValue(undefined),
      saveUserAvatar: vi.fn().mockResolvedValue(undefined),
      getMediaUrl: vi.fn().mockResolvedValue(undefined),
    };

    // Setup mock user service (for UserAvatarComponent avatar loading)
    avatarUserService = {
      getUserAvatar: vi.fn().mockReturnValue(of(new Blob())),
    };

    // Setup mock setup service (server mode by default for collaboration tests)
    setupService = {
      getMode: vi.fn().mockReturnValue('server'),
      getServerUrl: vi.fn().mockReturnValue(null),
    };

    // Setup mock dialog gateway service
    dialogGateway = {
      openImportProjectDialog: vi.fn().mockResolvedValue(undefined),
      openConfirmationDialog: vi.fn().mockResolvedValue(false),
    };

    // Setup mock cover sync service
    coverSyncService = {
      syncCovers: vi.fn().mockResolvedValue(undefined),
    };
    projectsService = {
      getProjectStorageSize: vi.fn().mockReturnValue(
        of({
          dataBytes: 100,
          mediaBytes: 200,
          totalBytes: 300,
        })
      ),
    };
    networkOnline = signal(true);
    mockSyncQueueService = {
      isSyncing: signal(false),
      syncAllProjects: vi.fn().mockResolvedValue(undefined),
      cancelSync: vi.fn(),
      getProjectStatus: vi.fn().mockReturnValue(undefined),
    };

    localCopyCheck = { checkProject: vi.fn().mockResolvedValue({}) };

    storagePersistence = {
      warns: signal(false),
      shelfOpened: vi.fn().mockResolvedValue(undefined),
    };

    localProjectData = mock<LocalProjectDataService>();
    localProjectData.removeContent.mockResolvedValue(undefined);
    localProjectData.removeDeleted.mockResolvedValue(undefined);

    mockActivationService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      isActivated: vi.fn().mockReturnValue(true),
      isActivationRequired: vi.fn().mockReturnValue(false),
      activate: vi.fn().mockResolvedValue(undefined),
      beginDownload: vi.fn().mockResolvedValue(undefined),
      deactivate: vi.fn().mockResolvedValue(undefined),
      activationVersion: signal(0),
    };

    asideCopies.set([]);
    removedTitles.set([]);

    await TestBed.configureTestingModule({
      imports: [HomeComponent, translocoTestProvider()],
      providers: [
        {
          provide: CloudSyncEngineService,
          useValue: {
            status: () => 'disabled',
            initialize: () => undefined,
            syncNow: vi.fn().mockResolvedValue(undefined),
            syncProject: vi
              .fn()
              .mockResolvedValue({ isDone: true, failures: [] }),
          },
        },
        provideZonelessChangeDetection(),
        provideRouter([
          { path: '', component: HomeComponent },
          { path: ':id', component: HomeComponent },
        ]),
        provideLocationMocks(),
        { provide: ThemeService, useValue: themeService },
        { provide: UnifiedUserService, useValue: userService },
        { provide: UnifiedProjectService, useValue: projectService },
        { provide: SharedProjectsService, useValue: sharedProjects },
        { provide: CollaborationApiService, useValue: collaborationApiService },
        { provide: SetupService, useValue: setupService },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: LocalStorageService, useValue: localStorageService },
        { provide: LocalProjectDataService, useValue: localProjectData },
        { provide: UserService, useValue: avatarUserService },
        { provide: BreakpointObserver, useValue: breakpointObserver },
        { provide: HttpClient, useValue: httpClient },
        { provide: Router, useValue: router },
        { provide: ProjectCoverOpenService, useValue: coverOpen },
        { provide: TutorialService, useValue: tutorialService },
        { provide: MatDialog, useValue: matDialog },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: CoverSyncService, useValue: coverSyncService },
        { provide: ProjectsService, useValue: projectsService },
        { provide: SyncQueueService, useValue: mockSyncQueueService },
        { provide: LocalCopyCheckService, useValue: localCopyCheck },
        { provide: StoragePersistenceService, useValue: storagePersistence },
        {
          provide: NetworkStatusService,
          useValue: { online: networkOnline.asReadonly() },
        },
        {
          provide: StorageContextService,
          useValue: {
            getPrefix: vi.fn().mockReturnValue('srv:test:'),
            prefixKey: vi.fn((key: string) => `srv:test:${key}`),
            configurations: signal([]),
            activeConfig: signal(null),
            getActiveConfig: vi.fn(() => null),
            isLocalMode: signal(false),
            isConfigured: signal(false),
            hasConfigurations: signal(false),
            prefixDbName: vi.fn((name: string) => `srv:test:${name}`),
          },
        },
        {
          provide: ProjectActivationService,
          useValue: mockActivationService,
        },
        {
          provide: ProjectCopiesService,
          useValue: {
            asideCopies,
            removedTitles,
            forgetRemoved: () => removedTitles.set([]),
          },
        },
        { provide: LeftCopiesService, useValue: {} },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: '123' })),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
      ],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(HomeComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.removeItem(PROJECT_SORT_STORAGE_KEY);
    localStorage.removeItem(PINNED_PROJECTS_STORAGE_KEY);
  });

  const byTestId = (testId: string): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${testId}"]`
    );

  it('puts the project list in a main landmark under a page heading', () => {
    fixture.detectChanges();
    component.isInitializing.set(false);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelectorAll('main')).toHaveLength(1);
    const headings = el.querySelectorAll('main h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent?.trim()).toBe('Your projects');
  });

  describe('in a browser that deletes the projects', () => {
    const shown = (selector: string): boolean =>
      (fixture.nativeElement as HTMLElement).querySelector(selector) !== null;

    it('warns in place of offering the app, once there are projects', () => {
      storagePersistence.warns.set(true);
      component.isInitializing.set(false);
      fixture.detectChanges();

      expect(storagePersistence.shelfOpened).toHaveBeenCalledOnce();
      expect(shown('app-storage-warning-banner')).toBe(false);
      expect(shown('app-install-app-banner')).toBe(true);

      mockProjectsSignal.set([{ id: '1', slug: 'novel' } as Project]);
      fixture.detectChanges();
      expect(shown('app-storage-warning-banner')).toBe(true);
      expect(shown('app-install-app-banner')).toBe(false);

      storagePersistence.warns.set(false);
      fixture.detectChanges();
      expect(shown('app-storage-warning-banner')).toBe(false);
      expect(shown('app-install-app-banner')).toBe(true);
    });
  });

  describe('when the server does not have a project any more', () => {
    beforeEach(() => {
      component.isInitializing.set(false);
      fixture.detectChanges();
    });

    it('shows the copy that was kept, also on an empty shelf', async () => {
      const card = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="left-copy"]'
        );
      mockProjectsSignal.set([]);
      fixture.detectChanges();
      expect(card()).toBeNull();

      asideCopies.set([
        {
          projectKey: 'testuser/~p1',
          activatedAt: '2026-01-01T00:00:00.000Z',
          aside: {
            projectKey: 'testuser/diary',
            title: 'My Diary',
            reason: 'deleted',
          },
        },
      ]);

      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(card()?.textContent).toContain('"My Diary" was deleted');
      });
    });

    it.each([
      [['My Diary'], '"My Diary" was deleted on another device'],
      [['My Diary', 'Notes'], '2 projects were deleted on another device'],
    ])('says once which copies are gone (%s)', (titles, message) => {
      removedTitles.set(titles);
      TestBed.tick();

      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining(message),
        'Dismiss',
        { duration: 8000 }
      );
      expect(removedTitles()).toEqual([]);
    });
  });

  it('should load projects on init', () => {
    const loadProjectsSpy = vi.spyOn(component as any, 'loadProjects');
    component.ngOnInit();
    expect(loadProjectsSpy).toHaveBeenCalled();
  });

  it('should setup breakpoint observer on init', () => {
    component.ngOnInit();
    expect(breakpointObserver.observe).toHaveBeenCalledWith([
      Breakpoints.XSmall,
      Breakpoints.Small,
    ]);
  });

  it('should navigate to project when selecting a project', () => {
    const project = {
      id: '123',
      name: 'Test Project',
      slug: 'test-project',
      username: 'testuser',
    } as unknown as Project;
    void component.selectProject(project);
    expect(router.navigate).toHaveBeenCalledWith(['testuser', 'test-project'], {
      onSameUrlNavigation: 'reload',
      skipLocationChange: false,
      replaceUrl: false,
    });
  });

  it('should set isMobile to true when breakpoint matches', () => {
    breakpointObserver.observe.mockReturnValue(
      of({ matches: true, breakpoints: {} })
    );
    component.ngOnInit();
    expect(component.isMobile()).toBe(true);
  });

  it('should set isMobile to false when breakpoint does not match', () => {
    breakpointObserver.observe.mockReturnValue(
      of({ matches: false, breakpoints: {} })
    );
    component.ngOnInit();
    expect(component.isMobile()).toBe(false);
  });

  it('should navigate to create-project route when openNewProjectDialog is called', () => {
    // Call the method
    component.openNewProjectDialog();

    // Verify that router.navigate was called with the correct route
    expect(router.navigate).toHaveBeenCalledWith(['/create-project']);
  });

  it('should open import project dialog when importProject is called', () => {
    component.importProject();
    expect(dialogGateway.openImportProjectDialog).toHaveBeenCalled();
  });

  it('should reload projects after successful import', async () => {
    (
      dialogGateway.openImportProjectDialog as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ success: true, slug: 'imported-project' });

    component.importProject();

    // Wait for the promise to resolve
    await vi.waitFor(() => {
      expect(projectService.loadProjects).toHaveBeenCalled();
    });
  });

  describe('loadProjects', () => {
    it('re-reads a list it already holds when returning home', async () => {
      mockProjectsSignal.set(mockProjects);
      mockProjectInitialized.set(true);

      await component.loadProjects();

      // A project created on another device only shows up on a re-read.
      expect(projectService.reloadProjects).toHaveBeenCalled();
      expect(projectService.loadProjects).not.toHaveBeenCalled();
    });

    it('keeps the cached list when the re-read on returning home fails', async () => {
      mockProjectsSignal.set(mockProjects);
      mockProjectInitialized.set(true);
      projectService.reloadProjects = vi
        .fn()
        .mockRejectedValue(new Error('offline'));
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await component.loadProjects();
      fixture.detectChanges();

      expect(byTestId('projects-error-state')).toBeNull();
      expect(byTestId('project-card')).not.toBeNull();
      expect(coverSyncService.syncCovers).toHaveBeenCalledWith(mockProjects);
    });

    it('should not load projects when user is not authenticated', async () => {
      mockIsAuthenticated.set(false);

      await component.loadProjects();

      expect(projectService.loadProjects).not.toHaveBeenCalled();
    });

    it('leaves an ended session to the way to the welcome page', async () => {
      projectService.loadProjects = vi
        .fn()
        .mockRejectedValue(
          new ProjectServiceError('SESSION_EXPIRED', 'Session expired')
        );
      const error = vi.spyOn(console, 'error');

      await component.loadProjects();
      fixture.detectChanges();

      expect(byTestId('projects-error-state')).toBeNull();
      expect(error).not.toHaveBeenCalled();
    });

    it('asks for the own projects and the shared ones side by side', async () => {
      let giveOwn = (): void => {};
      projectService.loadProjects = vi.fn().mockReturnValue(
        new Promise<boolean>(resolve => {
          giveOwn = () => resolve(true);
        })
      );

      fixture.detectChanges();
      await vi.waitFor(() => {
        expect(sharedProjects.refresh).toHaveBeenCalledOnce();
      });
      expect(projectService.loadProjects).toHaveBeenCalledOnce();
      expect(coverSyncService.syncCovers).not.toHaveBeenCalled();

      giveOwn();
      await vi.waitFor(() => {
        expect(coverSyncService.syncCovers).toHaveBeenCalledOnce();
      });
    });
  });

  describe('without the lists of the server', () => {
    const text = (testId: string) => byTestId(testId)?.textContent ?? '';

    const retry = (testId: string) =>
      byTestId(testId)!.querySelector('button')!.click();

    /** Let what was begun end, and draw the page. */
    const settle = async () => {
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
    };

    beforeEach(() => {
      mockProjectInitialized.set(false);
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('keeps the projects that this device knows', async () => {
      mockProjectsSignal.set(mockProjects);
      projectService.loadProjects = vi.fn().mockResolvedValue(false);

      fixture.detectChanges();
      await settle();

      expect(byTestId('project-card')).not.toBeNull();
      expect(byTestId('projects-error-state')).toBeNull();
      expect(byTestId('own-projects-missing')).toBeNull();
    });

    it.each([
      ['knows none', () => Promise.reject(new Error('down'))],
      ['knows that there were none', () => Promise.resolve(false)],
    ])(
      'says so where the device %s, and tries again',
      async (_case, answer) => {
        projectService.loadProjects = vi.fn(answer);
        fixture.detectChanges();
        await settle();

        expect(text('projects-error-state')).toContain(
          'Failed to load projects'
        );
        expect(byTestId('empty-state')).toBeNull();

        projectService.loadProjects = vi.fn(() => {
          mockProjectsSignal.set(mockProjects);
          return Promise.resolve(true);
        });
        retry('projects-error-state');
        await settle();

        expect(projectService.loadProjects).toHaveBeenCalledOnce();
        expect(byTestId('projects-error-state')).toBeNull();
        expect(byTestId('project-card')).not.toBeNull();
      }
    );

    it('blames the connection where there is none', async () => {
      networkOnline.set(false);
      projectService.loadProjects = vi.fn().mockRejectedValue(new Error('-'));

      fixture.detectChanges();
      await settle();

      expect(text('projects-error-state')).toContain("You're offline");
      expect(text('projects-error-state')).not.toContain('Failed to load');
      expect(
        byTestId('projects-error-state')!.classList.contains('offline')
      ).toBe(true);
    });

    it('shows what others share, and that the own projects lack', async () => {
      mockSharedProjects.set(mockCollaboratedProjects);
      projectService.loadProjects = vi.fn().mockRejectedValue(new Error('-'));

      fixture.detectChanges();
      await settle();

      expect(byTestId('projects-error-state')).toBeNull();
      expect(byTestId('project-card')).not.toBeNull();
      expect(text('own-projects-missing')).toContain(
        "Your own projects couldn't be loaded."
      );

      projectService.loadProjects = vi.fn().mockResolvedValue(true);
      retry('own-projects-missing');
      await settle();

      expect(projectService.loadProjects).toHaveBeenCalledOnce();
      expect(byTestId('own-projects-missing')).toBeNull();
      expect(byTestId('project-card')).not.toBeNull();
    });

    it('does not miss own projects where the device knows of none', async () => {
      mockSharedProjects.set(mockCollaboratedProjects);
      projectService.loadProjects = vi.fn().mockResolvedValue(false);

      fixture.detectChanges();
      await settle();

      expect(byTestId('project-card')).not.toBeNull();
      expect(byTestId('own-projects-missing')).toBeNull();
    });

    it.each([
      ['there were none', () => Promise.reject(new Error('offline'))],
      ['they were those of this device', () => Promise.resolve(false)],
    ])('asks again once back online if %s', async (_case, answer) => {
      networkOnline.set(false);
      projectService.loadProjects = vi.fn(answer);
      fixture.detectChanges();
      await settle();
      expect(projectService.loadProjects).toHaveBeenCalledOnce();

      projectService.loadProjects = vi.fn().mockResolvedValue(true);
      networkOnline.set(true);
      await settle();
      expect(projectService.loadProjects).toHaveBeenCalledOnce();
      expect(byTestId('projects-error-state')).toBeNull();

      // It has them now
      networkOnline.set(false);
      await settle();
      networkOnline.set(true);
      await settle();
      expect(projectService.loadProjects).toHaveBeenCalledOnce();
    });

    it('asks again once back online if only the shared ones are missing', async () => {
      sharedProjects.refresh.mockRejectedValueOnce(new Error('offline'));
      fixture.detectChanges();
      await settle();
      const reconnect = async () => {
        networkOnline.set(false);
        await settle();
        sharedProjects.refresh.mockClear();
        networkOnline.set(true);
        await settle();
      };

      await reconnect();
      expect(sharedProjects.refresh).toHaveBeenCalledOnce();

      // It has them now
      await reconnect();
      expect(sharedProjects.refresh).not.toHaveBeenCalled();
    });
  });

  describe('mobile search', () => {
    it('should toggle mobile search mode', () => {
      expect(component.mobileSearchActive()).toBe(false);

      component.toggleMobileSearch();
      expect(component.mobileSearchActive()).toBe(true);

      component.toggleMobileSearch();
      expect(component.mobileSearchActive()).toBe(false);
    });

    it('should clear search when closing mobile search', () => {
      component.searchForm.search().value.set('test query');
      component.mobileSearchActive.set(true);

      component.toggleMobileSearch();

      expect(component.searchForm.search().value()).toBe('');
    });
  });

  describe('project sort order', () => {
    const sortableProjects: Project[] = [
      {
        id: 'a',
        title: 'Zeta',
        slug: 'zeta',
        username: 'testuser',
        createdDate: '2024-03-01T00:00:00.000Z',
        updatedDate: '2024-01-10T00:00:00.000Z',
      },
      {
        id: 'b',
        title: 'alpha',
        slug: 'alpha',
        username: 'testuser',
        createdDate: '2024-01-01T00:00:00.000Z',
        updatedDate: '2024-02-10T00:00:00.000Z',
      },
      {
        id: 'c',
        title: 'Mid',
        slug: 'mid',
        username: 'testuser',
        createdDate: '2024-02-01T00:00:00.000Z',
        updatedDate: '2024-03-10T00:00:00.000Z',
      },
    ];

    const ids = () => component['allProjects']().map(i => i.project.id);

    it('should default to most recently updated first', () => {
      mockProjectsSignal.set(sortableProjects);
      expect(component.sortOrder()).toBe('updated');
      expect(ids()).toEqual(['c', 'b', 'a']);
    });

    it('should sort by created date descending', () => {
      mockProjectsSignal.set(sortableProjects);
      component.setSortOrder('created');
      expect(ids()).toEqual(['a', 'c', 'b']);
    });

    it('should sort by title case-insensitively', () => {
      mockProjectsSignal.set(sortableProjects);
      component.setSortOrder('title');
      expect(ids()).toEqual(['b', 'c', 'a']);
    });

    it('sorts numbered volumes by their numbers', () => {
      const volume = (id: string, title: string) => ({
        ...sortableProjects[0],
        id,
        title,
      });
      mockProjectsSignal.set([
        volume('ten', 'Saga 10'),
        volume('two', 'Saga 2'),
        volume('one', 'Saga 1'),
      ]);
      component.setSortOrder('title');
      expect(ids()).toEqual(['one', 'two', 'ten']);
    });

    it('should interleave shared projects according to the sort order', () => {
      mockProjectsSignal.set(sortableProjects);
      mockSharedProjects.set([
        {
          projectId: 'shared',
          projectSlug: 'shared',
          projectTitle: 'Shared Story',
          ownerUsername: 'owner',
          role: 'editor',
          acceptedAt: '2024-02-20T00:00:00.000Z',
        } as unknown as CollaboratedProject,
      ]);
      expect(ids()).toEqual(['c', 'shared', 'b', 'a']);
    });

    it('should persist the chosen order to localStorage', () => {
      component.setSortOrder('title');
      expect(localStorage.getItem(PROJECT_SORT_STORAGE_KEY)).toBe('title');
    });

    it('should restore a stored order on creation', () => {
      localStorage.setItem(PROJECT_SORT_STORAGE_KEY, 'created');
      const freshFixture = TestBed.createComponent(HomeComponent);
      expect(freshFixture.componentInstance.sortOrder()).toBe('created');
      freshFixture.destroy();
    });

    it('should ignore an unknown stored order', () => {
      localStorage.setItem(PROJECT_SORT_STORAGE_KEY, 'bogus');
      const freshFixture = TestBed.createComponent(HomeComponent);
      expect(freshFixture.componentInstance.sortOrder()).toBe('updated');
      freshFixture.destroy();
    });

    it('should fall back to the default when reading storage throws', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('storage unavailable');
      });
      const freshFixture = TestBed.createComponent(HomeComponent);
      expect(freshFixture.componentInstance.sortOrder()).toBe('updated');
      freshFixture.destroy();
    });

    it('should still apply the order in memory when writing storage throws', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota exceeded');
      });
      expect(() => component.setSortOrder('title')).not.toThrow();
      expect(component.sortOrder()).toBe('title');
    });

    it('should treat missing or invalid dates as oldest', () => {
      mockProjectsSignal.set([
        {
          id: 'valid',
          title: 'Valid',
          slug: 'valid',
          username: 'testuser',
          createdDate: '2024-01-01T00:00:00.000Z',
          updatedDate: '2024-01-01T00:00:00.000Z',
        },
        {
          id: 'invalid',
          title: 'Invalid',
          slug: 'invalid',
          username: 'testuser',
          createdDate: 'not-a-date',
          updatedDate: 'not-a-date',
        },
        {
          id: 'missing',
          title: 'Missing',
          slug: 'missing',
          username: 'testuser',
          createdDate: undefined as unknown as string,
          updatedDate: undefined as unknown as string,
        },
      ]);
      // Valid date first; the two zero-timestamp entries tie and fall back to title
      expect(ids()).toEqual(['valid', 'invalid', 'missing']);
      component.setSortOrder('created');
      expect(ids()).toEqual(['valid', 'invalid', 'missing']);
    });
  });

  describe('pinned projects', () => {
    const projects = [
      {
        id: 'a',
        title: 'Zebra',
        slug: 'zebra',
        username: 'testuser',
        createdDate: '2024-01-01T00:00:00.000Z',
        updatedDate: '2024-01-05T00:00:00.000Z',
      },
      {
        id: 'b',
        title: 'apple',
        slug: 'apple',
        username: 'testuser',
        createdDate: '2024-01-02T00:00:00.000Z',
        updatedDate: '2024-02-01T00:00:00.000Z',
      },
      {
        id: 'c',
        title: 'Mid',
        slug: 'mid',
        username: 'testuser',
        createdDate: '2024-02-01T00:00:00.000Z',
        updatedDate: '2024-03-10T00:00:00.000Z',
      },
    ];

    const ids = () => component['allProjects']().map(i => i.project.id);

    it('should float pinned projects to the front, keeping the sort order within each group', () => {
      mockProjectsSignal.set(projects);
      component.toggleProjectPinned(projects[0]);
      expect(ids()).toEqual(['a', 'c', 'b']);
      component.toggleProjectPinned(projects[1]);
      // Both pinned, ordered by updated date among themselves
      expect(ids()).toEqual(['b', 'a', 'c']);
      component.setSortOrder('title');
      expect(ids()).toEqual(['b', 'a', 'c']);
    });

    it('should flag pinned items so the card can render a badge', () => {
      mockProjectsSignal.set(projects);
      component.toggleProjectPinned(projects[2]);
      const items = component['allProjects']();
      expect(items[0].project.id).toBe('c');
      expect(items[0].isPinned).toBe(true);
      expect(items[1].isPinned).toBe(false);
    });

    it('should unpin a project when toggled again', () => {
      mockProjectsSignal.set(projects);
      component.toggleProjectPinned(projects[0]);
      expect(component.isProjectPinned(projects[0])).toBe(true);
      component.toggleProjectPinned(projects[0]);
      expect(component.isProjectPinned(projects[0])).toBe(false);
      expect(ids()).toEqual(['c', 'b', 'a']);
    });

    it('should pin shared projects too', () => {
      mockProjectsSignal.set(projects);
      mockSharedProjects.set([
        {
          projectId: 'shared',
          projectSlug: 'shared',
          projectTitle: 'Shared Story',
          ownerUsername: 'owner',
          role: 'editor',
          acceptedAt: '2023-01-01T00:00:00.000Z',
        } as unknown as CollaboratedProject,
      ]);
      expect(ids()).toEqual(['c', 'b', 'a', 'shared']);
      component.toggleProjectPinned({ id: 'shared' } as Project);
      expect(ids()).toEqual(['shared', 'c', 'b', 'a']);
    });

    it('should keep pinned-first ordering while searching', () => {
      mockProjectsSignal.set(projects);
      component.toggleProjectPinned(projects[0]);
      component.searchForm.search().value.set('a');
      // 'Zebra' (a) and 'apple' (b) contain "a"; pinned a stays first
      expect(ids()).toEqual(['a', 'b']);
    });

    it('should persist pinned ids to localStorage', () => {
      component.toggleProjectPinned(projects[0]);
      component.toggleProjectPinned(projects[2]);
      expect(
        JSON.parse(localStorage.getItem(PINNED_PROJECTS_STORAGE_KEY) ?? '[]')
      ).toEqual(['a', 'c']);
    });

    it('should restore pinned ids on creation', () => {
      localStorage.setItem(
        PINNED_PROJECTS_STORAGE_KEY,
        JSON.stringify(['b', 42, null])
      );
      const freshFixture = TestBed.createComponent(HomeComponent);
      expect([...freshFixture.componentInstance.pinnedProjectIds()]).toEqual([
        'b',
      ]);
      freshFixture.destroy();
    });

    it('should ignore corrupt stored data', () => {
      localStorage.setItem(PINNED_PROJECTS_STORAGE_KEY, '{not json');
      const freshFixture = TestBed.createComponent(HomeComponent);
      expect(freshFixture.componentInstance.pinnedProjectIds().size).toBe(0);
      freshFixture.destroy();
    });

    it('should still pin in memory when writing storage throws', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota exceeded');
      });
      expect(() => component.toggleProjectPinned(projects[0])).not.toThrow();
      expect(component.isProjectPinned(projects[0])).toBe(true);
    });
  });

  describe('cleanup', () => {
    it('should complete destroy$ on ngOnDestroy', () => {
      const nextSpy = vi.spyOn(component['destroy$'], 'next');
      const completeSpy = vi.spyOn(component['destroy$'], 'complete');

      component.ngOnDestroy();

      expect(nextSpy).toHaveBeenCalled();
      expect(completeSpy).toHaveBeenCalled();
    });
  });

  describe('collaboration features', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    describe('loadCollaborationData', () => {
      it('should load pending invitations', async () => {
        (collaborationApiService.getPendingInvitations as any).mockReturnValue(
          of(mockPendingInvitations)
        );

        await component.loadCollaborationData();

        expect(
          collaborationApiService.getPendingInvitations
        ).toHaveBeenCalled();
        expect(component.pendingInvitations()).toEqual(mockPendingInvitations);
      });

      it('shows the shared projects known here before it asks', async () => {
        vi.clearAllMocks();
        let shown = (): void => {};
        sharedProjects.showKnown.mockReturnValue(
          new Promise(resolve => {
            shown = resolve;
          })
        );

        const loading = component.loadCollaborationData();
        await new Promise(resolve => setTimeout(resolve));
        expect(sharedProjects.showKnown).toHaveBeenCalledOnce();
        expect(sharedProjects.refresh).not.toHaveBeenCalled();

        shown();
        await loading;
        expect(sharedProjects.refresh).toHaveBeenCalledOnce();
      });

      it('should not load if not authenticated', async () => {
        // Clear any previous calls
        vi.clearAllMocks();
        // Set to unauthenticated
        mockIsAuthenticated.set(false);
        fixture.detectChanges();

        await component.loadCollaborationData();

        expect(
          collaborationApiService.getPendingInvitations
        ).not.toHaveBeenCalled();
        expect(sharedProjects.showKnown).not.toHaveBeenCalled();
        expect(sharedProjects.refresh).not.toHaveBeenCalled();
      });

      it('should handle errors gracefully', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        (collaborationApiService.getPendingInvitations as any).mockReturnValue(
          throwError(() => new Error('Network error'))
        );

        await component.loadCollaborationData();

        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
      });
    });

    describe('acceptInvitation', () => {
      it('should accept invitation and update state', async () => {
        const invitation = mockPendingInvitations[0];
        component.pendingInvitations.set([...mockPendingInvitations]);
        sharedProjects.refresh.mockClear();

        await component.acceptInvitation(invitation);

        expect(collaborationApiService.acceptInvitation).toHaveBeenCalledWith(
          invitation.projectId
        );
        expect(sharedProjects.refresh).toHaveBeenCalledOnce();
        expect(
          component
            .pendingInvitations()
            .find(i => i.projectId === invitation.projectId)
        ).toBeUndefined();
      });

      it('should handle accept errors', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        const invitation = mockPendingInvitations[0];
        component.pendingInvitations.set([...mockPendingInvitations]);
        (collaborationApiService.acceptInvitation as any).mockReturnValue(
          throwError(() => new Error('Failed'))
        );

        await component.acceptInvitation(invitation);

        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
      });
    });

    describe('declineInvitation', () => {
      it('should decline invitation and remove from list', async () => {
        const invitation = mockPendingInvitations[0];
        component.pendingInvitations.set([...mockPendingInvitations]);

        await component.declineInvitation(invitation);

        expect(collaborationApiService.declineInvitation).toHaveBeenCalledWith(
          invitation.projectId
        );
        expect(
          component
            .pendingInvitations()
            .find(i => i.projectId === invitation.projectId)
        ).toBeUndefined();
      });

      it('should handle decline errors', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        const invitation = mockPendingInvitations[0];
        component.pendingInvitations.set([...mockPendingInvitations]);
        (collaborationApiService.declineInvitation as any).mockReturnValue(
          throwError(() => new Error('Failed'))
        );

        await component.declineInvitation(invitation);

        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
      });
    });

    describe('openCollaboratedProject', () => {
      it('should navigate to collaborated project', () => {
        const project = mockCollaboratedProjects[0];
        component.openCollaboratedProject(project);

        expect(router.navigate).toHaveBeenCalledWith([
          project.ownerUsername,
          project.projectSlug,
        ]);
      });
    });

    describe('dialogs', () => {
      let matDialog: MockedObject<MatDialog>;

      beforeEach(() => {
        matDialog = TestBed.inject(MatDialog) as MockedObject<MatDialog>;
      });

      it('should open login dialog', () => {
        const dialogRef = {
          afterClosed: vi.fn().mockReturnValue(of(true)),
        };
        matDialog.open.mockReturnValue(
          dialogRef as unknown as MatDialogRef<unknown>
        );

        component.openLoginDialog();

        expect(matDialog.open).toHaveBeenCalledWith(
          LoginDialogComponent,
          expect.any(Object)
        );
      });

      it('opens the login dialog when a page sent the person here to sign in', async () => {
        const route = TestBed.inject(ActivatedRoute);
        Object.assign(route.snapshot, {
          queryParamMap: convertToParamMap({ showLogin: 'true' }),
        });
        mockIsAuthenticated.set(false);
        const openLogin = vi
          .spyOn(component, 'openLoginDialog')
          .mockImplementation(() => undefined);

        component.ngOnInit();

        await vi.waitFor(() => expect(openLogin).toHaveBeenCalledOnce());
      });

      it('should open register dialog when login dialog returns "register"', () => {
        const loginDialogRef = {
          afterClosed: vi.fn().mockReturnValue(of('register')),
        };
        const registerDialogRef = {
          afterClosed: vi.fn().mockReturnValue(of(true)),
        };

        matDialog.open
          .mockReturnValueOnce(
            loginDialogRef as unknown as MatDialogRef<unknown>
          )
          .mockReturnValueOnce(
            registerDialogRef as unknown as MatDialogRef<unknown>
          );

        component.openLoginDialog();

        expect(matDialog.open).toHaveBeenCalledWith(
          LoginDialogComponent,
          expect.any(Object)
        );
        expect(matDialog.open).toHaveBeenCalledWith(
          RegisterDialogComponent,
          expect.any(Object)
        );
      });

      it('should open register dialog', () => {
        const dialogRef = {
          afterClosed: vi.fn().mockReturnValue(of(true)),
        };
        matDialog.open.mockReturnValue(
          dialogRef as unknown as MatDialogRef<unknown>
        );

        component.openRegisterDialog();

        expect(matDialog.open).toHaveBeenCalledWith(
          RegisterDialogComponent,
          expect.any(Object)
        );
      });

      it('should open login dialog when register dialog returns "login"', () => {
        const registerDialogRef = {
          afterClosed: vi.fn().mockReturnValue(of('login')),
        };
        const loginDialogRef = {
          afterClosed: vi.fn().mockReturnValue(of(true)),
        };

        matDialog.open
          .mockReturnValueOnce(
            registerDialogRef as unknown as MatDialogRef<unknown>
          )
          .mockReturnValueOnce(
            loginDialogRef as unknown as MatDialogRef<unknown>
          );

        component.openRegisterDialog();

        expect(matDialog.open).toHaveBeenCalledWith(
          RegisterDialogComponent,
          expect.any(Object)
        );
        expect(matDialog.open).toHaveBeenCalledWith(
          LoginDialogComponent,
          expect.any(Object)
        );
      });

      it('should navigate to login/register', () => {
        const dialogRef = {
          afterClosed: vi.fn().mockReturnValue(of(true)),
        };
        matDialog.open.mockReturnValue(
          dialogRef as unknown as MatDialogRef<unknown>
        );

        const openLoginSpy = vi.spyOn(component, 'openLoginDialog');
        const openRegisterSpy = vi.spyOn(component, 'openRegisterDialog');

        component.navigateToLogin();
        expect(openLoginSpy).toHaveBeenCalled();

        component.navigateToRegister();
        expect(openRegisterSpy).toHaveBeenCalled();
      });
    });

    describe('allProjects computed', () => {
      it('should combine own and shared projects', () => {
        mockProjectsSignal.set(mockProjects);
        mockSharedProjects.set(mockCollaboratedProjects);

        const all = component['allProjects']();
        expect(all).toHaveLength(3);
        expect(all.find(p => p.isShared)).toBeTruthy();
        expect(all.find(p => !p.isShared)).toBeTruthy();
      });

      // A phone's keyboard adds a space to a word picked from its suggestions
      it.each(['Another', 'another '])(
        'should find a project by "%s"',
        term => {
          mockProjectsSignal.set(mockProjects);
          mockSharedProjects.set(mockCollaboratedProjects);

          // Matches one own project. Setting the model value directly bypasses
          // the debounce timer.
          component.searchForm.search().value.set(term);

          const filtered = component['allProjects']();
          expect(filtered).toHaveLength(1);
          expect(filtered[0].project.title).toBe('Another Project');
        }
      );
    });
  });

  describe('cover sync', () => {
    it('should trigger cover sync after loading projects', async () => {
      mockProjectsSignal.set(mockProjects);
      userService.initialize = vi.fn().mockResolvedValue(undefined);

      await component.loadProjects();

      expect(coverSyncService.syncCovers).toHaveBeenCalledWith(mockProjects);
    });

    it('should trigger cover sync when returning to home with cached projects', async () => {
      mockProjectsSignal.set(mockProjects);
      mockProjectInitialized.set(true);

      await component.loadProjects();

      expect(coverSyncService.syncCovers).toHaveBeenCalledWith(mockProjects);
    });

    it('should not trigger cover sync in local mode', async () => {
      mockProjectsSignal.set(mockProjects);
      mockProjectInitialized.set(true);
      (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
        'local'
      );

      await component.loadProjects();

      expect(coverSyncService.syncCovers).not.toHaveBeenCalled();
    });

    it('should not trigger cover sync when not authenticated', async () => {
      mockProjectsSignal.set(mockProjects);
      mockProjectInitialized.set(true);
      mockIsAuthenticated.set(false);

      await component.loadProjects();

      expect(coverSyncService.syncCovers).not.toHaveBeenCalled();
    });
  });

  describe('project activation', () => {
    beforeEach(() => {
      mockProjectsSignal.set(mockProjects);
      fixture.detectChanges();
    });

    describe('isProjectActivated', () => {
      it('should return true when activation service reports activated', () => {
        mockActivationService.isActivated.mockReturnValue(true);
        expect(component.isProjectActivated(mockProjects[0])).toBe(true);
        expect(mockActivationService.isActivated).toHaveBeenCalledWith(
          'testuser/test-project'
        );
      });
    });

    describe('onProjectClick', () => {
      it('should hand the clicked card to the cover overlay', () => {
        mockActivationService.isActivated.mockReturnValue(true);
        const card = document.createElement('button');
        card.addEventListener('click', event =>
          component.onProjectClick(mockProjects[0], event)
        );

        card.click();

        expect(coverOpen.select).toHaveBeenCalledWith(
          card,
          expect.objectContaining({
            title: mockProjects[0].title,
            username: mockProjects[0].username,
          }),
          expect.any(Function)
        );
        // The transition plays over the navigation, it does not replace it.
        expect(router.navigate).toHaveBeenCalledWith(
          ['testuser', 'test-project'],
          expect.any(Object)
        );
      });

      it('should go straight in when there is no card to lift', () => {
        mockActivationService.isActivated.mockReturnValue(true);

        component.onProjectClick(mockProjects[0], new MouseEvent('click'));

        expect(coverOpen.select).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalled();
      });

      it('should suppress click when card reports long-press', () => {
        const event = new MouseEvent('click');
        const preventSpy = vi.spyOn(event, 'preventDefault');
        const stopSpy = vi.spyOn(event, 'stopPropagation');
        const card = {
          wasLongPress: () => true,
        } as unknown as ProjectCardComponent;

        component.onProjectClick(mockProjects[0], event, card);

        expect(preventSpy).toHaveBeenCalled();
        expect(stopSpy).toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
      });

      it('should lift the cover of a project that is not on this device', () => {
        // The lifted cover offers the download now; there is no dialog.
        mockActivationService.isActivated.mockReturnValue(false);
        const card = document.createElement('button');
        card.addEventListener('click', event =>
          component.onProjectClick(mockProjects[0], event)
        );

        card.click();

        expect(coverOpen.select).toHaveBeenCalledTimes(1);
        expect(matDialog.open).not.toHaveBeenCalled();
      });

      describe('the cover it lifts', () => {
        /** Click a card, and read back what the overlay was handed. */
        function lift(): CoverOpenProject {
          const card = document.createElement('button');
          card.addEventListener('click', event =>
            component.onProjectClick(mockProjects[0], event)
          );
          card.click();
          return coverOpen.select.mock.calls[0][1] as CoverOpenProject;
        }

        it('carries the project and where it stands', () => {
          mockActivationService.isActivated.mockReturnValue(false);

          const cover = lift();

          expect(cover.title).toBe(mockProjects[0].title);
          expect(cover.username).toBe(mockProjects[0].username);
          expect(cover.activated()).toBe(false);
          expect(cover.pinned()).toBe(false);
          expect(cover.shared).toBe(false);
          expect(cover.activationRequired).toBe(false);
        });

        it('downloads without asking a second time', async () => {
          // Picking the cover up and pressing download is the confirmation.
          mockActivationService.isActivated.mockReturnValue(false);

          await lift().actions.activate();

          expect(mockActivationService.beginDownload).toHaveBeenCalledWith(
            'testuser/test-project',
            mockProjects[0].id
          );
          expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
            '"Test Project" activated — syncing now',
            'Dismiss',
            { duration: 3000 }
          );
          expect(matDialog.open).not.toHaveBeenCalled();
          expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith([
            mockProjects[0],
          ]);
          expect(
            TestBed.inject(CloudSyncEngineService).syncProject
          ).not.toHaveBeenCalled();
        });

        it('says that a download waits for others', async () => {
          mockActivationService.isActivated.mockReturnValue(false);
          mockSyncQueueService.isSyncing.set(true);

          await lift().actions.activate();

          expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith([
            mockProjects[0],
          ]);
          expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
            '"Test Project" activated — syncing once the others are done',
            'Dismiss',
            { duration: 3000 }
          );
        });

        it('downloads nothing without a connection, and says so', async () => {
          mockActivationService.isActivated.mockReturnValue(false);
          networkOnline.set(false);

          await lift().actions.activate();

          expect(mockActivationService.beginDownload).not.toHaveBeenCalled();
          expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
          expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
            `You're offline, so "Test Project" can't be downloaded now. Try again once you're back online.`,
            'Dismiss',
            { duration: 5000 }
          );
        });

        it('says when a download could not begin', async () => {
          mockActivationService.beginDownload.mockRejectedValue(
            new Error('Full')
          );

          await lift().actions.activate();

          expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
          expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
            'Failed to activate project',
            'Dismiss',
            { duration: 3000 }
          );
        });

        it('leaves a Cloud Sync project to the next connection', async () => {
          networkOnline.set(false);
          (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
            'cloud'
          );

          await lift().actions.activate();

          expect(mockActivationService.activate).toHaveBeenCalledWith(
            'testuser/test-project',
            mockProjects[0].id
          );
          expect(mockActivationService.beginDownload).not.toHaveBeenCalled();
        });

        it('downloads a Cloud Sync project from the cloud before finishing', async () => {
          mockActivationService.isActivated.mockReturnValue(false);
          (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
            'cloud'
          );
          const cloudSync = TestBed.inject(CloudSyncEngineService);
          let pulled!: () => void;
          vi.mocked(cloudSync.syncProject).mockReturnValue(
            new Promise(
              resolve =>
                (pulled = () => resolve({ isDone: true, failures: [] }))
            )
          );

          let finished = false;
          const download = lift()
            .actions.activate()
            .then(() => (finished = true));
          await vi.waitFor(() =>
            expect(cloudSync.syncProject).toHaveBeenCalledWith(
              'testuser/test-project'
            )
          );
          expect(finished).toBe(false);

          pulled();
          await download;
          expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
        });

        it('knows roughly how much the project takes up', async () => {
          mockActivationService.isActivated.mockReturnValue(true);

          await expect(lift().size()).resolves.toBe(300);
          expect(projectsService.getProjectStorageSize).toHaveBeenCalledWith(
            'testuser',
            'test-project'
          );
        });

        it('has no size to offer without a server', async () => {
          (
            TestBed.inject(StorageContextService) as unknown as {
              isLocalMode: WritableSignal<boolean>;
            }
          ).isLocalMode.set(true);
          mockActivationService.isActivated.mockReturnValue(true);

          await expect(lift().size()).resolves.toBeNull();
        });

        it('pins the project to the top of the grid', () => {
          mockActivationService.isActivated.mockReturnValue(true);
          const cover = lift();

          cover.actions.togglePin();

          expect(component.isProjectPinned(mockProjects[0])).toBe(true);
          expect(cover.pinned()).toBe(true);
        });

        it('asks before dropping the project off this device', () => {
          mockActivationService.isActivated.mockReturnValue(true);
          mockActivationService.isActivationRequired.mockReturnValue(true);
          matDialog.open.mockReturnValue({
            afterClosed: () => ({ subscribe: vi.fn() }),
          } as unknown as MatDialogRef<unknown>);

          void lift().actions.deactivate();

          const dialogData = matDialog.open.mock.calls[0][1]?.data as Record<
            string,
            unknown
          >;
          expect(dialogData['title']).toBe('Deactivate Project');
        });

        it('goes to the address that its project gets meanwhile', async () => {
          // The bookshelf shows the list of the last visit until the server
          // answers, and a card can be clicked before that.
          const cover = lift();
          const goIn = coverOpen.select.mock.calls[0][2] as () => void;
          const renamed = { ...mockProjects[0], slug: 'new-address' };
          mockActivationService.isActivated.mockImplementation(
            (key: string) => key === 'testuser/new-address'
          );
          mockProjectsSignal.set([renamed, mockProjects[1]]);

          expect(cover.activated()).toBe(true);
          goIn();
          expect(router.navigate).toHaveBeenLastCalledWith(
            ['testuser', 'new-address'],
            expect.any(Object)
          );
          await cover.actions.activate();
          expect(mockActivationService.beginDownload).toHaveBeenCalledWith(
            'testuser/new-address',
            renamed.id
          );
          await cover.size();
          expect(
            projectsService.getProjectStorageSize
          ).toHaveBeenLastCalledWith('testuser', 'new-address');
        });

        it('asks about its project as it is by then', async () => {
          mockActivationService.isActivationRequired.mockReturnValue(true);
          matDialog.open.mockReturnValue({
            afterClosed: () => ({ subscribe: vi.fn() }),
          } as unknown as MatDialogRef<unknown>);
          const { actions } = lift();
          const renamed = { ...mockProjects[0], slug: 'new-address' };
          mockProjectsSignal.set([renamed, mockProjects[1]]);

          void actions.deactivate();
          const { check } = matDialog.open.mock.calls[0][1]
            ?.data as ConfirmationDialogData;
          const onProgress = vi.fn();
          await check!(onProgress);
          expect(localCopyCheck.checkProject).toHaveBeenCalledWith(
            renamed,
            onProgress
          );

          await actions.delete();
          expect(dialogGateway.openConfirmationDialog).toHaveBeenCalledWith(
            expect.objectContaining({ requireConfirmationText: 'new-address' })
          );
        });

        it('is done when another device has deleted its project first', async () => {
          vi.mocked(dialogGateway.openConfirmationDialog!).mockImplementation(
            () => {
              mockProjectsSignal.set([mockProjects[1]]);
              return Promise.resolve(true);
            }
          );

          await expect(lift().actions.delete()).resolves.toBe(true);

          expect(projectService.deleteProject).not.toHaveBeenCalled();
        });

        it('says when its project has gone from the bookshelf', () => {
          const cover = lift();
          expect(cover.listed()).toBe(true);

          mockProjectsSignal.set([mockProjects[1]]);

          expect(cover.listed()).toBe(false);
        });

        it('asks before deleting the project, and reports the answer', async () => {
          mockActivationService.isActivated.mockReturnValue(true);

          await expect(lift().actions.delete()).resolves.toBe(false);

          expect(dialogGateway.openConfirmationDialog).toHaveBeenCalled();
        });
      });
    });

    describe('onProjectLongPress', () => {
      it('should do nothing for deactivated project', () => {
        mockActivationService.isActivated.mockReturnValue(false);

        component.onProjectLongPress(mockProjects[0]);

        expect(matDialog.open).not.toHaveBeenCalled();
      });

      it('should do nothing where the browser holds the only copy', async () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(false);

        component.onProjectLongPress(mockProjects[0]);
        await Promise.resolve();

        expect(matDialog.open).not.toHaveBeenCalled();
        expect(mockActivationService.deactivate).not.toHaveBeenCalled();
      });

      it('should open deactivation dialog for activated project', () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(true);
        const afterClosedSubject = { subscribe: vi.fn() };
        matDialog.open.mockReturnValue({
          afterClosed: () => afterClosedSubject,
        } as unknown as MatDialogRef<unknown>);

        component.onProjectLongPress(mockProjects[0]);

        expect(matDialog.open).toHaveBeenCalled();
        const dialogData = matDialog.open.mock.calls[0][1]?.data as Record<
          string,
          unknown
        >;
        expect(dialogData['title']).toBe('Deactivate Project');
      });
    });

    describe('onProjectActivateRequested', () => {
      it('should do nothing when project is already activated', () => {
        mockActivationService.isActivated.mockReturnValue(true);

        component.onProjectActivateRequested(mockProjects[0]);

        expect(matDialog.open).not.toHaveBeenCalled();
      });

      it('should open activation dialog for deactivated project', () => {
        mockActivationService.isActivated.mockReturnValue(false);
        const afterClosedSubject = { subscribe: vi.fn() };
        matDialog.open.mockReturnValue({
          afterClosed: () => afterClosedSubject,
        } as unknown as MatDialogRef<unknown>);

        component.onProjectActivateRequested(mockProjects[0]);

        expect(matDialog.open).toHaveBeenCalled();
        const dialogData = matDialog.open.mock.calls[0][1]?.data as Record<
          string,
          unknown
        >;
        expect(dialogData['title']).toBe('Activate Project');
      });

      it('should activate and sync when dialog confirmed', async () => {
        mockActivationService.isActivated.mockReturnValue(false);
        let afterClosedCb: (val: boolean) => void;
        matDialog.open.mockReturnValue({
          afterClosed: () => ({
            subscribe: (cb: (val: boolean) => void) => {
              afterClosedCb = cb;
            },
          }),
        } as unknown as MatDialogRef<unknown>);

        component.onProjectActivateRequested(mockProjects[0]);
        afterClosedCb!(true);

        await vi.waitFor(() => {
          expect(mockActivationService.beginDownload).toHaveBeenCalledWith(
            'testuser/test-project',
            mockProjects[0].id
          );
        });
      });
    });

    describe('onProjectDeactivateRequested', () => {
      it('should do nothing when project is not activated', () => {
        mockActivationService.isActivated.mockReturnValue(false);

        component.onProjectDeactivateRequested(mockProjects[0]);

        expect(matDialog.open).not.toHaveBeenCalled();
      });

      it('should refuse where the browser holds the only copy', async () => {
        // A browser-only profile reports every project as activated, but
        // there is no server behind it: purging would take the project.
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(false);

        component.onProjectDeactivateRequested(mockProjects[0]);
        await Promise.resolve();

        expect(matDialog.open).not.toHaveBeenCalled();
        expect(mockActivationService.deactivate).not.toHaveBeenCalled();
      });

      it('should open deactivation dialog for activated project', () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(true);
        const afterClosedSubject = { subscribe: vi.fn() };
        matDialog.open.mockReturnValue({
          afterClosed: () => afterClosedSubject,
        } as unknown as MatDialogRef<unknown>);

        component.onProjectDeactivateRequested(mockProjects[0]);

        expect(matDialog.open).toHaveBeenCalled();
        const dialogData = matDialog.open.mock.calls[0][1]?.data as Record<
          string,
          unknown
        >;
        expect(dialogData['title']).toBe('Deactivate Project');
      });

      it('should have the copy sent before the question can be answered', async () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(true);
        matDialog.open.mockReturnValue({
          afterClosed: () => ({ subscribe: vi.fn() }),
        } as unknown as MatDialogRef<unknown>);
        const found = {
          message: 'Only here',
          requireConfirmationText: 'DELETE',
        };
        localCopyCheck.checkProject.mockResolvedValue(found);

        component.onProjectDeactivateRequested(mockProjects[0]);

        const { check } = matDialog.open.mock.calls[0][1]
          ?.data as ConfirmationDialogData;
        const onProgress = vi.fn();
        await expect(check!(onProgress)).resolves.toBe(found);
        expect(localCopyCheck.checkProject).toHaveBeenCalledWith(
          mockProjects[0],
          onProgress
        );
      });

      it('should deactivate when dialog confirmed', async () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(true);
        let afterClosedCb: (val: boolean) => void;
        matDialog.open.mockReturnValue({
          afterClosed: () => ({
            subscribe: (cb: (val: boolean) => void) => {
              afterClosedCb = cb;
            },
          }),
        } as unknown as MatDialogRef<unknown>);

        component.onProjectDeactivateRequested(mockProjects[0]);
        afterClosedCb!(true);

        await vi.waitFor(() => {
          expect(localProjectData.removeContent).toHaveBeenCalledWith(
            'testuser',
            'test-project'
          );
        });
        expect(mockActivationService.deactivate).toHaveBeenCalledWith(
          'testuser/test-project'
        );
        expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
      });

      it('asks again when the project has another address by now', async () => {
        mockActivationService.isActivated.mockReturnValue(true);
        mockActivationService.isActivationRequired.mockReturnValue(true);
        const answers: ((confirmed: boolean) => void)[] = [];
        matDialog.open.mockReturnValue({
          afterClosed: () => ({
            subscribe: (answer: (confirmed: boolean) => void) => {
              answers.push(answer);
            },
          }),
        } as unknown as MatDialogRef<unknown>);
        const moved = { ...mockProjects[0], slug: 'new-address' };

        component.onProjectDeactivateRequested(mockProjects[0]);
        vi.spyOn(
          component as unknown as { listed: () => Project },
          'listed'
        ).mockReturnValue(moved);
        answers[0](true);

        expect(mockActivationService.deactivate).not.toHaveBeenCalled();
        expect(matDialog.open).toHaveBeenCalledTimes(2);
        answers[1](true);
        await vi.waitFor(() =>
          expect(
            mockActivationService.deactivate
          ).toHaveBeenCalledExactlyOnceWith('testuser/new-address')
        );
      });
    });

    describe('onProjectDeleteRequested', () => {
      it('should not delete when the confirmation dialog is cancelled', async () => {
        (
          dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValueOnce(false);

        component.onProjectDeleteRequested(mockProjects[0]);
        // Allow the async confirmation promise to settle.
        await Promise.resolve();

        expect(projectService.deleteProject).not.toHaveBeenCalled();
      });

      it('should open the confirmation dialog requiring the slug', async () => {
        (
          dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValueOnce(false);

        component.onProjectDeleteRequested(mockProjects[0]);
        await Promise.resolve();

        expect(dialogGateway.openConfirmationDialog).toHaveBeenCalledWith(
          expect.objectContaining({
            requireConfirmationText: 'test-project',
          })
        );
      });

      it('deletes the project, and then what this device has of it', async () => {
        vi.mocked(dialogGateway.openConfirmationDialog!).mockResolvedValueOnce(
          true
        );
        let finish = (): void => {};
        vi.mocked(projectService.deleteProject!).mockReturnValue(
          new Promise<void>(resolve => (finish = resolve))
        );

        component.onProjectDeleteRequested(mockProjects[0]);

        await vi.waitFor(() => {
          expect(projectService.deleteProject).toHaveBeenCalledWith(
            'testuser',
            'test-project'
          );
        });
        expect(localProjectData.removeDeleted).not.toHaveBeenCalled();

        finish();
        await vi.waitFor(() => {
          expect(localProjectData.removeDeleted).toHaveBeenCalledWith(
            'testuser',
            'test-project'
          );
        });
      });

      it('should show an error snackbar when deletion fails', async () => {
        (
          dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValueOnce(true);
        projectService.deleteProject = vi
          .fn()
          .mockRejectedValue(new Error('boom'));
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        component.onProjectDeleteRequested(mockProjects[0]);

        await vi.waitFor(() => {
          expect(snackBar.open).toHaveBeenCalledWith(
            'Failed to delete project',
            'Dismiss',
            { duration: 5000 }
          );
        });
        expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
      });
    });

    describe('a project that another device changes during a question', () => {
      const renamed = { ...mockProjects[0], slug: 'new-address' };
      const ask = {
        download: (project: Project) =>
          component.onProjectActivateRequested(project),
        drop: (project: Project) =>
          component.onProjectDeactivateRequested(project),
        delete: (project: Project) =>
          component.onProjectDeleteRequested(project),
      };

      /** Answers a question with yes, once the list has changed. */
      async function answer(
        question: keyof typeof ask,
        projects: Project[]
      ): Promise<void> {
        const answered = new Subject<boolean>();
        matDialog.open.mockReturnValue({
          afterClosed: () => answered,
        } as unknown as MatDialogRef<unknown>);
        vi.mocked(dialogGateway.openConfirmationDialog!).mockReturnValue(
          firstValueFrom(answered)
        );
        mockActivationService.isActivated.mockReturnValue(question === 'drop');
        mockActivationService.isActivationRequired.mockReturnValue(true);

        ask[question](mockProjects[0]);
        mockProjectsSignal.set(projects);
        answered.next(true);
        await new Promise(resolve => setTimeout(resolve));
      }

      it('is downloaded from its new address', async () => {
        await answer('download', [renamed]);
        expect(mockActivationService.beginDownload).toHaveBeenCalledWith(
          'testuser/new-address',
          renamed.id
        );
      });

      it('is deleted at its new address', async () => {
        await answer('delete', [renamed]);
        expect(projectService.deleteProject).toHaveBeenCalledWith(
          'testuser',
          'new-address'
        );
        expect(localProjectData.removeDeleted).toHaveBeenCalledWith(
          'testuser',
          'new-address'
        );
      });

      it.each(['download', 'drop', 'delete'] as const)(
        'is left alone when it is gone: %s',
        async question => {
          // Another project may have its address by now.
          await answer(question, [{ ...mockProjects[0], id: 'another' }]);
          expect(mockActivationService.beginDownload).not.toHaveBeenCalled();
          expect(localProjectData.removeContent).not.toHaveBeenCalled();
          expect(projectService.deleteProject).not.toHaveBeenCalled();
          expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
        }
      );
    });

    describe('isProjectKeyActivated', () => {
      it('should delegate to activation service with the project key', () => {
        mockActivationService.isActivated.mockReturnValue(true);
        expect(component.isProjectKeyActivated('foo/bar')).toBe(true);
        expect(mockActivationService.isActivated).toHaveBeenCalledWith(
          'foo/bar'
        );
      });
    });

    describe('syncAllProjects', () => {
      it('explains instead of syncing while offline', async () => {
        networkOnline.set(false);
        // ngOnInit already re-read the list on the way in.
        projectService.reloadProjects = vi.fn().mockResolvedValue(true);

        await component.syncAllProjects();

        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
        expect(projectService.reloadProjects).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
          expect.stringContaining("You're offline"),
          'Dismiss',
          { duration: 5000 }
        );
      });

      it('keeps the button enabled offline so the click can explain', () => {
        networkOnline.set(false);

        expect(component['syncAllEnabled']()).toBe(true);
        expect(component['canSyncAll']()).toBe(false);

        networkOnline.set(true);
        expect(component['canSyncAll']()).toBe(true);
      });

      it('should show snack bar when no activated projects', async () => {
        mockActivationService.isActivationRequired.mockReturnValue(true);
        mockActivationService.isActivated.mockReturnValue(false);

        await component.syncAllProjects();

        expect(snackBar.open).toHaveBeenCalledWith(
          'No activated projects to sync',
          'Dismiss',
          { duration: 3000 }
        );
      });

      it('should sync only activated projects', async () => {
        mockActivationService.isActivationRequired.mockReturnValue(true);
        mockActivationService.isActivated.mockImplementation(
          (key: string) => key === 'testuser/test-project'
        );

        await component.syncAllProjects();

        expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ slug: 'test-project' }),
          ])
        );
      });

      it('should sync all projects when activation not required', async () => {
        mockActivationService.isActivationRequired.mockReturnValue(false);

        await component.syncAllProjects();

        expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ slug: 'test-project' }),
            expect.objectContaining({ slug: 'another-project' }),
          ])
        );
      });

      it('re-reads the project list before syncing', async () => {
        const order: string[] = [];
        projectService.reloadProjects = vi.fn(() => {
          order.push('reload');
          return Promise.resolve(true);
        });
        mockSyncQueueService.syncAllProjects.mockImplementation(() => {
          order.push('sync');
        });

        await component.syncAllProjects();

        expect(order).toEqual(['reload', 'sync']);
        expect(sharedProjects.refresh).toHaveBeenCalled();
      });

      it('picks up new projects even when nothing is activated here', async () => {
        mockActivationService.isActivationRequired.mockReturnValue(true);
        mockActivationService.isActivated.mockReturnValue(false);

        // Enabled so the click can refresh the list, then explain.
        expect(component['syncAllEnabled']()).toBe(true);

        await component.syncAllProjects();

        expect(projectService.reloadProjects).toHaveBeenCalled();
        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      });

      it('ignores a second click while the list is still loading', async () => {
        let finishReload = (): void => {};
        projectService.reloadProjects = vi.fn(
          () =>
            new Promise<boolean>(resolve => {
              finishReload = () => resolve(true);
            })
        );

        const first = component.syncAllProjects();
        expect(component['syncAllEnabled']()).toBe(false);
        await component.syncAllProjects();
        finishReload();
        await first;

        expect(projectService.reloadProjects).toHaveBeenCalledTimes(1);
        expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledTimes(1);
        expect(component['syncAllEnabled']()).toBe(true);
      });

      it('still syncs when the list refresh fails', async () => {
        projectService.reloadProjects = vi
          .fn()
          .mockRejectedValue(new Error('server down'));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await component.syncAllProjects();

        expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalled();
      });
    });

    describe('cancelSync', () => {
      it('should cancel sync and show snack bar', () => {
        component.cancelSync();

        expect(mockSyncQueueService.cancelSync).toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
          'Sync cancelled',
          'Dismiss',
          { duration: 3000 }
        );
      });
    });

    describe('canSyncAll', () => {
      it('should be false when sync is in progress', () => {
        mockSyncQueueService.isSyncing.set(true);
        expect(component['canSyncAll']()).toBe(false);
        mockSyncQueueService.isSyncing.set(false);
      });

      it('should be false when no activated projects', () => {
        mockActivationService.isActivationRequired.mockReturnValue(true);
        mockActivationService.isActivated.mockReturnValue(false);
        expect(component['canSyncAll']()).toBe(false);
      });
    });

    describe('syncAllTooltip', () => {
      it('should show offline message when not online', () => {
        networkOnline.set(false);
        expect(component['syncAllTooltip']()).toBe('Cannot sync while offline');
      });

      it('should show sync in progress message', () => {
        mockSyncQueueService.isSyncing.set(true);
        expect(component['syncAllTooltip']()).toBe('Sync in progress...');
        mockSyncQueueService.isSyncing.set(false);
      });

      it('should show no activated projects message', () => {
        mockActivationService.isActivationRequired.mockReturnValue(true);
        mockActivationService.isActivated.mockReturnValue(false);
        // Other than the service, its stand-in doesn't tell of a change
        mockProjectsSignal.set([...mockProjects]);
        expect(component['syncAllTooltip']()).toBe(
          'No activated projects to sync'
        );
      });
    });
  });
  describe('tutorial auto-offer', () => {
    it('offers the home tour once authenticated on a desktop viewport', () => {
      fixture.detectChanges();
      component.isInitializing.set(false);
      component.isMobile.set(false);
      fixture.detectChanges();

      expect(tutorialService.maybeAutoStart).toHaveBeenCalledWith('home', {
        isMobile: false,
      });
      // The offer is latched — later signal changes don't re-offer
      tutorialService.maybeAutoStart.mockClear();
      component.isMobile.set(true);
      component.isMobile.set(false);
      fixture.detectChanges();
      expect(tutorialService.maybeAutoStart).not.toHaveBeenCalled();
    });

    it('does not offer the tour on mobile viewports', () => {
      fixture.detectChanges();
      component.isInitializing.set(false);
      component.isMobile.set(true);
      fixture.detectChanges();

      expect(tutorialService.maybeAutoStart).not.toHaveBeenCalled();
    });

    it('starts the tour from the empty state button', () => {
      component['startTutorial']();

      expect(tutorialService.start).toHaveBeenCalledWith('home');
    });
  });

  describe('refreshing when the app comes back into view', () => {
    let visibility: DocumentVisibilityState;

    const becomeVisible = () => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    };

    beforeEach(() => {
      visibility = 'hidden';
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
        () => visibility
      );
    });

    it('re-reads the project list', () => {
      becomeVisible();

      expect(projectService.reloadProjects).toHaveBeenCalledTimes(1);
      expect(sharedProjects.showKnown).toHaveBeenCalled();
    });

    it('ignores the tab being hidden', () => {
      document.dispatchEvent(new Event('visibilitychange'));

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });

    it('re-reads at most once a minute', () => {
      vi.useFakeTimers();
      becomeVisible();
      becomeVisible();
      expect(projectService.reloadProjects).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(60_000);
      becomeVisible();
      expect(projectService.reloadProjects).toHaveBeenCalledTimes(2);
    });

    it('does not re-read while offline', () => {
      networkOnline.set(false);
      becomeVisible();

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });

    it('does not re-read while signed out', () => {
      mockIsAuthenticated.set(false);
      becomeVisible();

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });

    it('does not re-read before the first load', () => {
      mockProjectInitialized.set(false);
      becomeVisible();

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });

    it('stops listening once the component is destroyed', () => {
      fixture.destroy();
      becomeVisible();

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });
  });

  describe('loading state', () => {
    it('shows while there is nothing to show yet', () => {
      mockLoadingSignal.set(true);
      expect(component['isLoading']()).toBe(true);
    });

    it('keeps the grid when only shared projects are on screen', () => {
      mockSharedProjects.set(mockCollaboratedProjects);
      mockLoadingSignal.set(true);
      expect(component['isLoading']()).toBe(false);
    });

    it('waits for the shared projects before it calls the shelf empty', async () => {
      let giveShared = (): void => {};
      sharedProjects.refresh.mockReturnValue(
        new Promise(resolve => {
          giveShared = resolve;
        })
      );

      const loading = component.loadProjects();
      await vi.waitFor(() => {
        expect(sharedProjects.refresh).toHaveBeenCalled();
      });
      expect(component['isLoading']()).toBe(true);

      giveShared();
      await loading;
      expect(component['isLoading']()).toBe(false);
    });

    it('keeps the grid during a refresh of a list already on screen', () => {
      mockProjectsSignal.set(mockProjects);
      mockLoadingSignal.set(true);
      expect(component['isLoading']()).toBe(false);
    });
  });

  describe('refreshProjects (pull-to-refresh)', () => {
    it('forces a re-read rather than using the cached load path', async () => {
      await component['refreshProjects']();

      // loadProjects() short-circuits once the service holds projects, which
      // would make the gesture a no-op.
      expect(projectService.reloadProjects).toHaveBeenCalled();
      expect(projectService.loadProjects).not.toHaveBeenCalled();
    });

    it('pulls from cloud storage before re-reading in cloud mode', async () => {
      (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
        'cloud'
      );
      const cloudSync = TestBed.inject(CloudSyncEngineService);

      await component['refreshProjects']();

      expect(cloudSync.syncNow).toHaveBeenCalled();
      expect(projectService.reloadProjects).toHaveBeenCalled();
    });

    it('does not sync cloud storage in server mode', async () => {
      const cloudSync = TestBed.inject(CloudSyncEngineService);

      await component['refreshProjects']();

      expect(cloudSync.syncNow).not.toHaveBeenCalled();
    });

    it.each([
      ['gives no list', () => Promise.resolve(false)],
      ['refuses', () => Promise.reject(new Error('403'))],
    ])(
      'keeps the grid, syncs nothing and says so when the server %s',
      async (_case, answer) => {
        mockProjectsSignal.set(mockProjects);
        projectService.reloadProjects = vi.fn(answer);
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await component['refreshProjects']();
        component.isInitializing.set(false);
        fixture.detectChanges();

        // The error state would replace the grid the user is looking at.
        expect(byTestId('projects-error-state')).toBeNull();
        expect(byTestId('own-projects-missing')).toBeNull();
        expect(byTestId('project-card')).not.toBeNull();
        expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
          "Couldn't refresh projects",
          'Dismiss',
          { duration: 3000 }
        );
        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      }
    );

    it('says nothing about a session that has ended', async () => {
      mockProjectsSignal.set(mockProjects);
      projectService.reloadProjects = vi
        .fn()
        .mockRejectedValue(new ProjectServiceError('SESSION_EXPIRED', '-'));

      await component['refreshProjects']();

      expect(snackBar.open).not.toHaveBeenCalled();
      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });

    it('does nothing when signed out', async () => {
      mockIsAuthenticated.set(false);

      await component['refreshProjects']();

      expect(projectService.reloadProjects).not.toHaveBeenCalled();
    });

    it('kicks the same sync as the Sync All button', async () => {
      mockProjectsSignal.set(mockProjects);

      await component['refreshProjects']();

      expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith(
        mockProjects
      );
    });

    it('does not start a second sync while one is running', async () => {
      mockProjectsSignal.set(mockProjects);
      mockSyncQueueService.isSyncing.set(true);

      await component['refreshProjects']();

      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      // The list still refreshes -- only the sync is skipped.
      expect(projectService.reloadProjects).toHaveBeenCalled();
    });

    it('stays quiet rather than scolding when nothing is activated', async () => {
      mockProjectsSignal.set(mockProjects);
      mockActivationService.isActivationRequired.mockReturnValue(true);
      mockActivationService.isActivated.mockReturnValue(false);

      await component['refreshProjects']();

      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      // Pressing the button in this state shows a snackbar; a pull should not.
      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('does not sync outside server mode', async () => {
      mockProjectsSignal.set(mockProjects);
      (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
        'local'
      );

      await component['refreshProjects']();

      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });
  });
});
