import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  createComponent,
  EnvironmentInjector,
  Injector,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import {
  type Project,
  ProjectsService,
  type SystemFeatures,
} from '@inkweld/index';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { PasskeyError, PasskeyService } from '@services/auth/passkey.service';
import { CloudSyncConfigService } from '@services/cloud-sync/cloud-sync-config.service';
import { CloudTokenStoreService } from '@services/cloud-sync/cloud-token-store.service';
import {
  APP_MODE_POLICY_STORAGE_KEY,
  type AppMode,
  AppModePolicyService,
} from '@services/core/app-mode-policy.service';
import { LoggerService } from '@services/core/logger.service';
import { ProfileManagerService } from '@services/core/profile-manager.service';
import { SetupService } from '@services/core/setup.service';
import {
  type ServerConfig,
  StorageContextService,
} from '@services/core/storage-context.service';
import {
  MigrationService,
  type MigrationState,
  MigrationStatus,
  ServerApprovalRequiredError,
} from '@services/local/migration.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { LocalCopyCheckService } from '@services/sync/local-copy-check.service';
import { UserService } from '@services/user/user.service';
import { saveReturnUrl } from '@utils/return-url';
import { of, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ConfirmationDialogData } from '../confirmation-dialog/confirmation-dialog.component';
import {
  ProfileManagerDialogComponent,
  type ProfileManagerDialogData,
} from './profile-manager-dialog.component';

describe('ProfileManagerDialogComponent', () => {
  let component: ProfileManagerDialogComponent;
  let fixture: ComponentFixture<ProfileManagerDialogComponent>;
  let storageContextMock: ReturnType<typeof createStorageContextMock>;
  let authTokenServiceMock: ReturnType<typeof createAuthTokenServiceMock>;
  let setupServiceMock: ReturnType<typeof createSetupServiceMock>;
  let migrationServiceMock: ReturnType<typeof createMigrationServiceMock>;
  let routerMock: ReturnType<typeof createRouterMock>;

  const mockLocalConfig: ServerConfig = {
    id: 'local',
    type: 'local',
    displayName: 'Browser',
    addedAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
    userProfile: { name: 'Test User', username: 'testuser' },
  };

  const mockServerConfig: ServerConfig = {
    id: 'server-123',
    type: 'server',
    serverUrl: 'https://inkweld.example.com',
    displayName: 'My Server',
    addedAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
    userProfile: { name: 'Server User', username: 'serveruser' },
  };

  function createStorageContextMock() {
    const configurations = signal<ServerConfig[]>([
      mockLocalConfig,
      mockServerConfig,
    ]);
    const activeConfig = signal<ServerConfig | null>(mockLocalConfig);
    return {
      getConfigurations: vi.fn(() => configurations()),
      // Reads a signal so computeds over the active profile follow switches
      getActiveConfig: vi.fn(() => activeConfig()),
      configurations,
      activeConfig,
      switchToConfig: vi.fn((id: string) => {
        const target = configurations().find(c => c.id === id);
        if (target) activeConfig.set(target);
      }),
      addServerConfig: vi.fn().mockResolvedValue(undefined),
      updateConfigDisplayName: vi.fn(),
      removeConfig: vi.fn((id: string) => {
        configurations.set(configurations().filter(c => c.id !== id));
      }),
      getConfigById: vi.fn((id: string) =>
        configurations().find(c => c.id === id)
      ),
      isConfigured: vi.fn(() => configurations().length > 0),
      getPrefix: vi.fn().mockReturnValue('local:'),
      getPrefixForConfig: vi.fn((id: string) =>
        id === 'local' || id.startsWith('local-') ? `${id}:` : `srv:${id}:`
      ),
      describeContextData: vi.fn().mockResolvedValue({
        prefix: 'local:',
        databases: ['local:inkweld-media'],
        localStorageKeys: ['local:userSettings'],
      }),
      clearContextData: vi.fn().mockResolvedValue(undefined),
      findOrphanedData: vi.fn().mockResolvedValue([]),
      clearPrefixedData: vi.fn().mockResolvedValue(undefined),
      clearConfig: vi.fn(),
      recordMigration: vi.fn(),
    };
  }

  function createAuthTokenServiceMock() {
    return {
      hasTokenForConfig: vi.fn().mockReturnValue(true),
      getTokenForConfig: vi.fn().mockReturnValue('mock-token'),
      clearTokenForConfig: vi.fn(),
      setTokenForConfig: vi.fn(),
      moveToken: vi.fn(),
      setToken: vi.fn(),
      clearToken: vi.fn(),
    };
  }

  function createSetupServiceMock() {
    return {
      getMode: vi.fn().mockReturnValue('local'),
      resetConfiguration: vi.fn(),
      configureLocalMode: vi.fn(),
      configureServerMode: vi.fn().mockResolvedValue(undefined),
      fetchServerFeatures: vi.fn().mockResolvedValue(null),
      isHostedServerConfig: vi.fn().mockReturnValue(false),
    };
  }

  const dialogRefMock = { close: vi.fn(), disableClose: false };
  const matDialogMock = { open: vi.fn(), closeAll: vi.fn() };
  const localCopyCheckMock = { checkProfile: vi.fn() };
  const projectSyncMock = { getProjectsWithPendingCreations: vi.fn() };
  const cloudTokensMock = {
    has: vi.fn().mockReturnValue(true),
    clear: vi.fn(),
  };

  function createMigrationServiceMock() {
    const defaultMigrationState: MigrationState = {
      status: MigrationStatus.NotStarted,
      totalProjects: 0,
      completedProjects: 0,
      failedProjects: 0,
      projectStatuses: [],
    };
    return {
      migrationState: signal(defaultMigrationState),
      getLocalProjectsCount: vi.fn().mockReturnValue(0),
      getLocalProjects: vi.fn().mockReturnValue([]),
      hasLocalProjects: vi.fn().mockReturnValue(false),
      registerOnServer: vi.fn().mockResolvedValue({ success: true }),
      loginToServer: vi.fn().mockResolvedValue({ success: true }),
      migrateToServer: vi.fn().mockResolvedValue(undefined),
      sendCopiedProjects: vi.fn().mockResolvedValue([]),
      findUsedSlugs: vi.fn().mockResolvedValue([]),
      resetMigrationState: vi.fn(),
    };
  }

  function createProjectsServiceMock() {
    return {
      listUserProjects: vi.fn().mockReturnValue(of([])),
      createProject: vi.fn().mockReturnValue(of({})),
    };
  }

  function createRouterMock() {
    return {
      navigate: vi.fn().mockResolvedValue(true),
    };
  }

  function createPasskeyServiceMock() {
    return {
      isSupported: vi.fn().mockReturnValue(true),
      login: vi.fn().mockResolvedValue({ id: 'u1', username: 'passkeyuser' }),
      register: vi.fn().mockResolvedValue(undefined),
    };
  }

  function createUserServiceMock() {
    const currentUser = signal({ id: 'local', username: 'testuser' });
    return {
      currentUser,
      setCurrentUser: vi.fn((user: { id: string; username: string }) => {
        currentUser.set(user);
        return Promise.resolve();
      }),
    };
  }

  let projectsServiceMock: ReturnType<typeof createProjectsServiceMock>;
  let passkeyServiceMock: ReturnType<typeof createPasskeyServiceMock>;
  let userServiceMock: ReturnType<typeof createUserServiceMock>;

  // The reload after a finished move would come in the middle of a later test.
  let timers: MockInstance<typeof setTimeout>;
  afterEach(() => {
    timers.mock.calls.forEach(([, delay], i) => {
      if (delay === 1500) {
        clearTimeout(timers.mock.results[i].value as NodeJS.Timeout);
      }
    });
    timers.mockRestore();
  });

  beforeEach(async () => {
    timers = vi.spyOn(globalThis, 'setTimeout');
    matDialogMock.open.mockReset();
    dialogRefMock.close.mockReset();
    projectSyncMock.getProjectsWithPendingCreations.mockResolvedValue([]);
    storageContextMock = createStorageContextMock();
    authTokenServiceMock = createAuthTokenServiceMock();
    setupServiceMock = createSetupServiceMock();
    migrationServiceMock = createMigrationServiceMock();
    projectsServiceMock = createProjectsServiceMock();
    passkeyServiceMock = createPasskeyServiceMock();
    userServiceMock = createUserServiceMock();
    routerMock = createRouterMock();

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        ProfileManagerDialogComponent,
        MatDialogModule,
        MatSnackBarModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: StorageContextService, useValue: storageContextMock },
        { provide: AuthTokenService, useValue: authTokenServiceMock },
        { provide: SetupService, useValue: setupServiceMock },
        { provide: MigrationService, useValue: migrationServiceMock },
        { provide: ProjectSyncService, useValue: projectSyncMock },
        { provide: LocalCopyCheckService, useValue: localCopyCheckMock },
        { provide: ProjectsService, useValue: projectsServiceMock },
        { provide: PasskeyService, useValue: passkeyServiceMock },
        { provide: UserService, useValue: userServiceMock },
        { provide: Router, useValue: routerMock },
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: CloudTokenStoreService, useValue: cloudTokensMock },
        {
          provide: CloudSyncConfigService,
          useValue: { isCloudSyncAvailable: () => true },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
          },
        },
        ProfileManagerService,
      ],
    })
      // The component imports MatDialogModule itself, which would shadow a
      // plain TestBed provider; overrideProvider reaches every injector.
      .overrideProvider(MatDialog, { useValue: matDialogMock })
      .compileComponents();

    fixture = TestBed.createComponent(ProfileManagerDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('getProfileInfo()', () => {
    it('should return correct info for local profile', () => {
      const info = component.getProfileInfo(mockLocalConfig);
      expect(info.name).toBe('Test User');
      expect(info.icon).toBe('computer');
      expect(info.isActive).toBe(true);
    });

    it('should return correct info for server profile', () => {
      const info = component.getProfileInfo(mockServerConfig);
      // The author headlines; the server is the detail line
      expect(info.name).toBe('Server User');
      expect(info.subtitle).toBe('@serveruser · My Server');
      expect(info.icon).toBe('dns');
      expect(info.kind).toBe('server');
      expect(info.isActive).toBe(false);
    });

    it('should extract hostname when no display name', () => {
      const serverNoName: ServerConfig = {
        ...mockServerConfig,
        displayName: undefined,
        userProfile: undefined,
      };
      const info = component.getProfileInfo(serverNoName);
      expect(info.name).toBe('inkweld.example.com');
      expect(info.subtitle).toBe('inkweld.example.com · not logged in');
    });
  });

  describe('hasAuthForProfile()', () => {
    it('should check auth token for profile', () => {
      component.hasAuthForProfile(mockServerConfig);
      expect(authTokenServiceMock.hasTokenForConfig).toHaveBeenCalledWith(
        'server-123'
      );
    });
  });

  describe('switchToProfile()', () => {
    it('should not switch if already on same profile', async () => {
      await component.switchToProfile(mockLocalConfig);
      expect(storageContextMock.switchToConfig).not.toHaveBeenCalled();
    });

    it('should switch and navigate to home when switching to different profile', async () => {
      // Mock window.location.href to avoid actual navigation
      const originalHref = window.location.href;
      Object.defineProperty(window, 'location', {
        value: { href: originalHref },
        writable: true,
      });

      // Switch to server profile (which is different from active local profile)
      await component.switchToProfile(mockServerConfig);

      expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
        'server-123'
      );
      expect(window.location.href).toBe('/');
    });

    it('should go back to the page where an app asks for access', async () => {
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });
      saveReturnUrl('/oauth/authorize?client_id=app');

      await component.switchToProfile(mockServerConfig);

      expect(window.location.href).toBe('/oauth/authorize?client_id=app');
    });
  });

  describe('showAddServer()', () => {
    it('should switch to add view', () => {
      component.showAddServer();
      expect(component['currentView']()).toBe('add');
    });
  });

  describe('cancelAddServer()', () => {
    it('should return to list view', () => {
      component.showAddServer();
      component.cancelAddServer();
      expect(component['currentView']()).toBe('list');
    });
  });

  describe('removeProfile()', () => {
    function stubLocation(): void {
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
        configurable: true,
      });
    }

    function answerConfirm(result: boolean): ReturnType<typeof vi.fn> {
      return matDialogMock.open.mockReturnValue({
        afterClosed: () => of(result),
      });
    }

    it('disconnects a non-active profile and stays in the dialog', async () => {
      const open = answerConfirm(true);

      await component.removeProfile(mockServerConfig);

      const data = (
        open.mock.calls[0] as [unknown, { data: ConfirmationDialogData }]
      )[1].data;
      expect(data.title).toContain('Server User');
      // What has to be typed depends on what the check finds
      expect(data.requireConfirmationText).toBeUndefined();
      const found = { requireConfirmationText: 'DELETE' };
      localCopyCheckMock.checkProfile.mockResolvedValue(found);
      await expect(data.check!(vi.fn())).resolves.toBe(found);
      expect(localCopyCheckMock.checkProfile).toHaveBeenCalledWith(
        expect.objectContaining({ config: mockServerConfig, isActive: false }),
        expect.any(Function)
      );
      expect(authTokenServiceMock.clearTokenForConfig).toHaveBeenCalledWith(
        'server-123'
      );
      expect(storageContextMock.clearContextData).toHaveBeenCalledWith(
        'server-123'
      );
      expect(storageContextMock.removeConfig).toHaveBeenCalledWith(
        'server-123'
      );
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });

    it('requires typed confirmation for the browser profile and reloads when it was active', async () => {
      stubLocation();
      const open = answerConfirm(true);
      storageContextMock.configurations.set([
        mockLocalConfig,
        mockServerConfig,
      ]);

      await component.removeProfile(mockLocalConfig);

      const data = (
        open.mock.calls[0] as [unknown, { data: ConfirmationDialogData }]
      )[1].data;
      expect(data.requireConfirmationText).toBe('DELETE');
      expect(data.check).toBeUndefined();
      expect(storageContextMock.removeConfig).toHaveBeenCalledWith('local');
      // Active profile removed, another remains: switch and go home
      expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
        'server-123'
      );
      expect(window.location.href).toBe('/');
    });

    it('lands on the welcome screen when the last profile is removed', async () => {
      stubLocation();
      answerConfirm(true);
      storageContextMock.configurations.set([mockLocalConfig]);
      storageContextMock.removeConfig.mockImplementation(() => {
        storageContextMock.configurations.set([]);
      });

      await component.removeProfile(mockLocalConfig);

      expect(window.location.href).toBe('/setup');
    });

    it('does nothing when the confirmation is cancelled', async () => {
      answerConfirm(false);
      await component.removeProfile(mockServerConfig);
      expect(storageContextMock.removeConfig).not.toHaveBeenCalled();
    });

    it('refuses to remove the built-in hosted server', async () => {
      setupServiceMock.isHostedServerConfig.mockReturnValue(true);
      const open = answerConfirm(true);

      await component.removeProfile(mockServerConfig);

      expect(open).not.toHaveBeenCalled();
      expect(storageContextMock.removeConfig).not.toHaveBeenCalled();
    });
  });

  describe('upgrade view', () => {
    it('offers cloud and server for a Browser profile', () => {
      expect(component['upgradeOptions']()).toEqual(['cloud', 'server']);
      component.showUpgrade();
      fixture.detectChanges();
      expect(component['currentView']()).toBe('upgrade');
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="upgrade-cloud-button"]'
        )
      ).not.toBeNull();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="upgrade-server-button"]'
        )
      ).not.toBeNull();
    });

    it('offers only a server for a cloud profile, nothing for a server one', () => {
      const cloud: ServerConfig = {
        id: 'cloud-dropbox-1',
        type: 'cloud',
        cloudProvider: 'dropbox',
        addedAt: '',
        lastUsedAt: '',
      };
      storageContextMock.configurations.set([cloud, mockServerConfig]);
      storageContextMock.activeConfig.set(cloud);
      expect(component['upgradeOptions']()).toEqual(['server']);

      storageContextMock.activeConfig.set(mockServerConfig);
      expect(component['upgradeOptions']()).toEqual([]);
    });

    it('upgradeToCloud remembers the source and deep-links to the cloud step', () => {
      const session: Record<string, string> = {};
      const original = window.sessionStorage;
      Object.defineProperty(window, 'sessionStorage', {
        value: {
          getItem: (k: string) => session[k] ?? null,
          setItem: (k: string, v: string) => {
            session[k] = v;
          },
          removeItem: (k: string) => {
            delete session[k];
          },
        },
        writable: true,
        configurable: true,
      });
      try {
        component.upgradeToCloud();
      } finally {
        Object.defineProperty(window, 'sessionStorage', {
          value: original,
          writable: true,
          configurable: true,
        });
      }

      expect(session['inkweld-profile-upgrade-source']).toBe('local');
      expect(matDialogMock.closeAll).toHaveBeenCalled();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/setup'], {
        queryParams: { mode: 'cloud', upgradeFrom: 'local' },
      });
    });

    it('upgradeToServer opens the guided server flow', () => {
      component.upgradeToServer();
      expect(component['currentView']()).toBe('add');
    });

    /** A dialog opened with data, as the dialog gateway opens it */
    function openWith(data: ProfileManagerDialogData) {
      const ref = createComponent(ProfileManagerDialogComponent, {
        environmentInjector: TestBed.inject(EnvironmentInjector),
        elementInjector: Injector.create({
          providers: [{ provide: MAT_DIALOG_DATA, useValue: data }],
        }),
      });
      return ref;
    }

    it('opens straight on the server form, address filled, when asked', () => {
      const projects = [
        {
          id: '1',
          title: 'Novel',
          slug: 'novel',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
      ];
      migrationServiceMock.getLocalProjects.mockReturnValue(projects);

      const ref = openWith({
        view: 'add-server',
        serverUrl: 'https://ink.example.com',
      });
      try {
        expect(ref.instance['currentView']()).toBe('add');
        expect(ref.instance['newServerUrl']()).toBe('https://ink.example.com');
        // The projects of the profile being moved are offered
        expect(migrationServiceMock.getLocalProjects).toHaveBeenCalledWith(
          'local'
        );
        expect(ref.instance['localProjectsCount']()).toBe(1);
      } finally {
        ref.destroy();
      }
    });
  });

  describe('which projects move to a server', () => {
    const secondBrowser: ServerConfig = {
      id: 'local-abc123',
      type: 'local',
      displayName: 'Browser',
      addedAt: '',
      lastUsedAt: '',
      userProfile: { name: 'Bobby', username: 'bobby' },
    };
    const novel = {
      id: '1',
      title: 'Novel',
      slug: 'novel',
      username: 'bobby',
      createdDate: '2024-01-01',
      updatedDate: '2024-01-01',
    };

    it('reads the projects of the active Browser profile, not the first one', () => {
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      storageContextMock.activeConfig.set(secondBrowser);
      migrationServiceMock.getLocalProjects.mockImplementation((id: string) =>
        id === secondBrowser.id ? [novel] : []
      );

      component.showAddServer();

      expect(component['localProjects']()).toEqual([novel]);
    });

    /** A dialog opened with data, as the dialog gateway opens it */
    function openWith(data: ProfileManagerDialogData) {
      return createComponent(ProfileManagerDialogComponent, {
        environmentInjector: TestBed.inject(EnvironmentInjector),
        elementInjector: Injector.create({
          providers: [{ provide: MAT_DIALOG_DATA, useValue: data }],
        }),
      });
    }

    it('moves from the profile "Connect to sync" named, even when another is active', () => {
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      storageContextMock.activeConfig.set(mockLocalConfig);
      migrationServiceMock.getLocalProjects.mockImplementation((id: string) =>
        id === secondBrowser.id ? [novel] : []
      );

      const ref = openWith({
        view: 'add-server',
        serverUrl: 'https://inkweld.example.com',
        sourceProfileId: secondBrowser.id,
      });
      try {
        expect(ref.instance['localProjects']()).toEqual([novel]);
        ref.instance.addServer();
        expect(ref.instance['migrationSource']()).toBe(secondBrowser.id);
      } finally {
        ref.destroy();
      }
    });

    it('cancelling goes back to the profile that was active, not the named source', async () => {
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      storageContextMock.activeConfig.set(mockLocalConfig);

      const ref = openWith({
        view: 'add-server',
        serverUrl: 'https://inkweld.example.com',
        sourceProfileId: secondBrowser.id,
      });
      try {
        ref.instance.addServer();
        // The sign-in makes the server profile active
        storageContextMock.activeConfig.set(mockServerConfig);

        await ref.instance.cancelMigration();

        expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
          mockLocalConfig.id
        );
        expect(storageContextMock.switchToConfig).not.toHaveBeenCalledWith(
          secondBrowser.id
        );
      } finally {
        ref.destroy();
      }
    });

    it('stops the move when the named profile is gone, rather than moving another', () => {
      storageContextMock.activeConfig.set(secondBrowser);
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      migrationServiceMock.getLocalProjects.mockReturnValue([novel]);

      const ref = openWith({
        view: 'add-server',
        serverUrl: 'https://inkweld.example.com',
        sourceProfileId: 'local-gone',
      });
      try {
        expect(ref.instance['localProjects']()).toEqual([]);
        expect(migrationServiceMock.getLocalProjects).not.toHaveBeenCalled();

        ref.instance.addServer();

        expect(ref.instance['currentView']()).toBe('add');
        expect(ref.instance['migrationSource']()).toBeNull();
        expect(ref.instance['connectionError']()).toContain(
          'no longer on this device'
        );
      } finally {
        ref.destroy();
      }
    });

    it('moves from the active profile again once the server form is left', () => {
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      storageContextMock.activeConfig.set(mockLocalConfig);
      migrationServiceMock.getLocalProjects.mockImplementation((id: string) =>
        id === secondBrowser.id ? [novel] : []
      );

      const ref = openWith({
        view: 'add-server',
        sourceProfileId: secondBrowser.id,
      });
      try {
        ref.instance.cancelAddServer();
        ref.instance.showAddServer();
        expect(ref.instance['localProjects']()).toEqual([]);
        expect(migrationServiceMock.getLocalProjects).toHaveBeenLastCalledWith(
          mockLocalConfig.id
        );
      } finally {
        ref.destroy();
      }
    });

    it('offers nothing to move from a server profile', () => {
      storageContextMock.activeConfig.set(mockServerConfig);
      migrationServiceMock.getLocalProjects.mockReturnValue([novel]);

      component.showAddServer();

      expect(component['localProjectsCount']()).toBe(0);
      expect(migrationServiceMock.getLocalProjects).not.toHaveBeenCalled();
    });

    it('moves from the profile the move started from after the sign-in switched profiles', async () => {
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });
      storageContextMock.configurations.set([
        mockLocalConfig,
        secondBrowser,
        mockServerConfig,
      ]);
      storageContextMock.activeConfig.set(secondBrowser);
      migrationServiceMock.getLocalProjects.mockReturnValue([novel]);
      component.showAddServer();
      component['newServerUrl'].set('https://inkweld.example.com');
      component.addServer();
      // The sign-in makes the server profile active
      storageContextMock.activeConfig.set(mockServerConfig);
      component.toggleProjectSelection(novel);
      migrationServiceMock.migrationState.set({
        status: MigrationStatus.Completed,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        projectStatuses: [],
      });

      await component.migrateProjects();

      expect(migrationServiceMock.migrateToServer).toHaveBeenCalledWith(
        secondBrowser.id,
        ['novel'],
        undefined
      );
      expect(migrationServiceMock.sendCopiedProjects).toHaveBeenCalledWith(
        secondBrowser.id,
        expect.any(Function)
      );
    });
  });

  describe('navigation shortcuts', () => {
    it('goToWelcome closes dialogs and opens the setup page', () => {
      component.goToWelcome();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/setup']);
    });

    it('addCloudStorage deep-links to the cloud step', () => {
      component.addCloudStorage();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/setup'], {
        queryParams: { mode: 'cloud' },
      });
    });

    it('reconnectCloud deep-links to the provider', () => {
      component.reconnectCloud({
        ...mockServerConfig,
        type: 'cloud',
        cloudProvider: 'nextcloud',
      });
      expect(routerMock.navigate).toHaveBeenCalledWith(['/setup'], {
        queryParams: { mode: 'cloud', provider: 'nextcloud' },
      });
    });
  });

  describe('storage panel', () => {
    it('scans on first open and lists orphans', async () => {
      storageContextMock.findOrphanedData.mockResolvedValue([
        {
          prefix: 'srv:dead0000:',
          databases: ['srv:dead0000:x'],
          localStorageKeys: [],
        },
      ]);

      await component.toggleStorage();

      expect(component['showStorage']()).toBe(true);
      const scan = component['storageScan']();
      expect(scan?.connections).toHaveLength(2);
      expect(scan?.orphans[0].prefix).toBe('srv:dead0000:');
    });

    it('deleteOrphan confirms, clears and rescans', async () => {
      matDialogMock.open.mockReturnValue({ afterClosed: () => of(true) });

      await component.deleteOrphan('srv:dead0000:');

      expect(storageContextMock.clearPrefixedData).toHaveBeenCalledWith(
        'srv:dead0000:'
      );
      expect(storageContextMock.findOrphanedData).toHaveBeenCalled();
    });

    it('formats byte counts', () => {
      expect(component.formatBytes(512)).toBe('512 B');
      expect(component.formatBytes(1536)).toBe('1.5 KB');
      expect(component.formatBytes(20 * 1024 * 1024)).toBe('20 MB');
    });
  });

  describe('resetDevice()', () => {
    it('requires RESET and wipes everything', async () => {
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
        configurable: true,
      });
      const open = matDialogMock.open.mockReturnValue({
        afterClosed: () => of(true),
      });

      await component.resetDevice();

      const data = (open.mock.calls[0] as [unknown, { data: never }])[1].data;
      expect(
        (data as { requireConfirmationText?: string }).requireConfirmationText
      ).toBe('RESET');
      expect(storageContextMock.clearConfig).toHaveBeenCalled();
      expect(window.location.href).toBe('/setup');
    });
  });

  describe('project selection for migration', () => {
    const mockProjects = [
      {
        id: '1',
        title: 'Project 1',
        slug: 'project-1',
        username: 'testuser',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      },
      {
        id: '2',
        title: 'Project 2',
        slug: 'project-2',
        username: 'testuser',
        createdDate: '2024-01-02',
        updatedDate: '2024-01-02',
      },
    ];

    it('should toggle project selection on and off', () => {
      const project = mockProjects[0];

      // Initially no projects selected
      expect(component.isProjectSelected(project)).toBe(false);

      // Toggle on
      component.toggleProjectSelection(project);
      expect(component.isProjectSelected(project)).toBe(true);

      // Toggle off
      component.toggleProjectSelection(project);
      expect(component.isProjectSelected(project)).toBe(false);
    });

    it('should select all projects when toggleAllProjects is called with none selected', () => {
      // Mock getLocalProjects to return our mock projects
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);

      // The server form reads the projects the move would carry
      component.showAddServer();

      // Select all
      component.toggleAllProjects();

      expect(component.isProjectSelected(mockProjects[0])).toBe(true);
      expect(component.isProjectSelected(mockProjects[1])).toBe(true);
    });

    it('should deselect all projects when toggleAllProjects is called with all selected', () => {
      // Mock getLocalProjects to return our mock projects
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);

      // First select all
      component.toggleProjectSelection(mockProjects[0]);
      component.toggleProjectSelection(mockProjects[1]);

      // Deselect all
      component.toggleAllProjects();

      expect(component.isProjectSelected(mockProjects[0])).toBe(false);
      expect(component.isProjectSelected(mockProjects[1])).toBe(false);
    });
  });

  describe('Slug conflict handling', () => {
    const mockProjects: Project[] = [
      {
        id: 'proj-1',
        slug: 'my-project',
        title: 'My Project',
        username: 'testuser',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      },
      {
        id: 'proj-2',
        slug: 'another-project',
        title: 'Another Project',
        username: 'testuser',
        createdDate: '2024-01-02',
        updatedDate: '2024-01-02',
      },
    ];

    it('should correctly identify if a project has a slug conflict', () => {
      // Initially no conflicts
      expect(component.hasSlugConflict(mockProjects[0])).toBe(false);

      // Manually set a conflict (simulating what checkSlugConflicts would do)
      (
        component as unknown as {
          conflictingSlugs: { set: (v: Set<string>) => void };
        }
      ).conflictingSlugs.set(new Set(['my-project']));

      expect(component.hasSlugConflict(mockProjects[0])).toBe(true);
      expect(component.hasSlugConflict(mockProjects[1])).toBe(false);
    });

    it('should return original slug when not renamed', () => {
      expect(component.getProjectSlug(mockProjects[0])).toBe('my-project');
    });

    it('should return renamed slug when project has been renamed', () => {
      component.updateProjectSlug(mockProjects[0], 'my-renamed-project');
      expect(component.getProjectSlug(mockProjects[0])).toBe(
        'my-renamed-project'
      );
    });

    it('should validate slug format correctly', () => {
      expect(component.isValidSlug('valid-slug')).toBe(true);
      expect(component.isValidSlug('my-project-123')).toBe(true);
      expect(component.isValidSlug('a1')).toBe(false); // Too short
      expect(component.isValidSlug('Invalid-Slug')).toBe(false); // Uppercase
      expect(component.isValidSlug('-invalid')).toBe(false); // Starts with hyphen
    });

    it.each([
      ['another-project', 'dialogs.profileManager.slugExists'],
      ['taken', 'dialogs.profileManager.slugExists'],
      ['my-project', 'dialogs.profileManager.slugUsedTwice'],
      ['My Project', 'dialogs.profileManager.slugInvalid'],
      ['', 'dialogs.profileManager.slugInvalid'],
      ['free', null],
    ])('says why the second project can not move to "%s"', (slug, problem) => {
      component['localProjects'].set(mockProjects);
      component['selectedProjectSlugs'].set(
        new Set(mockProjects.map(p => p.slug))
      );
      component['serverSlugs'].set(new Set(['another-project', 'taken']));

      component.updateProjectSlug(mockProjects[1], slug);

      expect(component.slugProblem(mockProjects[1])).toBe(problem);
      expect(component['hasUnresolvedConflicts']()).toBe(problem !== null);
    });

    it('lets a project have the address of one that stays behind', () => {
      component['localProjects'].set(mockProjects);
      component.toggleProjectSelection(mockProjects[1]);

      component.updateProjectSlug(mockProjects[1], 'my-project');

      expect(component['hasUnresolvedConflicts']()).toBe(false);
    });

    it('keeps the field while another address is typed', () => {
      component['localProjects'].set(mockProjects);
      expect(component.needsNewSlug(mockProjects[0])).toBe(false);

      component['conflictingSlugs'].set(new Set(['my-project']));
      component['serverSlugs'].set(new Set(['my-project']));
      expect(component.needsNewSlug(mockProjects[0])).toBe(true);

      component.updateProjectSlug(mockProjects[0], 'my-project-2');
      expect(component.needsNewSlug(mockProjects[0])).toBe(true);
    });

    it('should clear previous rename when updating with a new slug', () => {
      component.updateProjectSlug(mockProjects[0], 'first-rename');
      expect(component.getProjectSlug(mockProjects[0])).toBe('first-rename');

      component.updateProjectSlug(mockProjects[0], 'second-rename');
      expect(component.getProjectSlug(mockProjects[0])).toBe('second-rename');
    });

    it('should clear rename when slug is set back to the project original', () => {
      component.updateProjectSlug(mockProjects[0], 'renamed-slug');
      expect(component.getProjectSlug(mockProjects[0])).toBe('renamed-slug');

      // Set back to original
      component.updateProjectSlug(mockProjects[0], mockProjects[0].slug);
      expect(component.getProjectSlug(mockProjects[0])).toBe('my-project');
    });

    it('should keep empty slug when user clears the field', () => {
      component.updateProjectSlug(mockProjects[0], 'renamed-slug');
      expect(component.getProjectSlug(mockProjects[0])).toBe('renamed-slug');

      // Set empty - user cleared the field, so it should stay empty
      component.updateProjectSlug(mockProjects[0], '');
      expect(component.getProjectSlug(mockProjects[0])).toBe('');
    });
  });

  describe('testConnection()', () => {
    it('should set error if URL is empty', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('');

      await component.testConnection();

      expect(component['connectionError']()).toBe('Please enter a server URL');
    });

    it('should set connectionSuccess on successful fetch', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://test-server.example.com');

      // Mock successful fetch
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      await component.testConnection();

      expect(component['connectionSuccess']()).toBe(true);
      expect(component['connectionError']()).toBeNull();
    });

    it('should set connectionError on failed response', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://test-server.example.com');

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

      await component.testConnection();

      expect(component['connectionSuccess']()).toBe(false);
      expect(component['connectionError']()).toBe(
        'Server is not responding correctly'
      );
    });

    it('should set connectionError on fetch exception', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://test-server.example.com');

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network')));

      await component.testConnection();

      expect(component['connectionSuccess']()).toBe(false);
      expect(component['connectionError']()).toBe(
        'Failed to connect to server'
      );
    });

    it('should show connection error on TypeError with Failed to fetch message', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://test-server.example.com');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      );

      await component.testConnection();

      expect(component['connectionSuccess']()).toBe(false);
      expect(component['connectionError']()).toContain(
        'Unable to reach server'
      );
    });

    it('should normalize URL by adding http:// for localhost URLs', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('localhost:8333');

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      await component.testConnection();

      // Verify the normalized URL was used for fetch
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/health'
      );
      expect(component['connectionSuccess']()).toBe(true);
    });

    it('should normalize URL by adding https:// for non-localhost URLs', async () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('example.com:8333');

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      await component.testConnection();

      // Verify the normalized URL was used for fetch
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        'https://example.com:8333/api/v1/health'
      );
      expect(component['connectionSuccess']()).toBe(true);
    });

    it.each<{
      description: string;
      inputUrl: string;
      expectedUrl: string;
    }>([
      {
        description: 'should not modify URLs that already have http://',
        inputUrl: 'http://myserver.local:8080',
        expectedUrl: 'http://myserver.local:8080',
      },
      {
        description: 'should not modify URLs that already have https://',
        inputUrl: 'https://secure.example.com',
        expectedUrl: 'https://secure.example.com',
      },
      {
        description: 'should normalize 127.0.0.1 with http:// protocol',
        inputUrl: '127.0.0.1:8333',
        expectedUrl: 'http://127.0.0.1:8333',
      },
    ])('$description', async ({ inputUrl, expectedUrl }) => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set(inputUrl);

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      await component.testConnection();

      // Verify the normalized URL was used for fetch
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        `${expectedUrl}/api/v1/health`
      );
    });
  });

  describe('addServer()', () => {
    it('should always switch to migrate view for authentication', () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://server.example.com');

      // Even with no local projects, should show auth form
      migrationServiceMock.hasLocalProjects.mockReturnValue(false);
      setupServiceMock.getMode.mockReturnValue('server');

      component.addServer();

      expect(component['currentView']()).toBe('migrate');
      expect(component['showAuthForm']()).toBe(true);
      expect(component['pendingServerUrl']).toBe('https://server.example.com');
    });

    it.each<{
      description: string;
      inputUrl: string;
      expectedPendingUrl: string;
    }>([
      {
        description:
          'should normalize URL by adding http:// for localhost when storing',
        inputUrl: 'localhost:8333',
        expectedPendingUrl: 'http://localhost:8333',
      },
      {
        description:
          'should normalize URL by adding https:// for non-localhost when storing',
        inputUrl: 'example.com:8333',
        expectedPendingUrl: 'https://example.com:8333',
      },
      {
        description: 'should handle 127.0.0.1 with http:// protocol',
        inputUrl: '127.0.0.1:8333',
        expectedPendingUrl: 'http://127.0.0.1:8333',
      },
    ])('$description', ({ inputUrl, expectedPendingUrl }) => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set(inputUrl);

      component.addServer();

      expect(component['pendingServerUrl']).toBe(expectedPendingUrl);
    });
  });

  describe('addLocalMode()', () => {
    it('should set error if username is empty', () => {
      (
        component as unknown as { localUsername: { set: (v: string) => void } }
      ).localUsername.set('');

      component.addLocalMode();

      expect(component['localError']()).toBe('Please enter a username');
    });

    it('shows the username error in place of the hint', () => {
      component['currentView'].set('add-local');
      fixture.detectChanges();
      const hints = () =>
        (fixture.nativeElement as HTMLElement)
          .querySelector('[data-testid="local-username-input"]')
          ?.closest('mat-form-field')
          ?.querySelectorAll('mat-hint').length;
      expect(hints()).toBe(1);

      component['localUsername'].set('');
      component.addLocalMode();
      fixture.detectChanges();

      expect(hints()).toBe(1);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="local-profile-error"]'
        )
      ).not.toBeNull();
    });

    it('should set error for invalid username format', () => {
      (
        component as unknown as { localUsername: { set: (v: string) => void } }
      ).localUsername.set('invalid user!');

      component.addLocalMode();

      expect(component['localError']()).toBe(
        'Username can only contain letters, numbers, hyphens, and underscores'
      );
    });

    it('refuses a username that is an address of the app', () => {
      component['localUsername'].set('Public');

      component.addLocalMode();

      expect(component['localError']()).toBe(
        'This username is reserved. Please choose another.'
      );
      expect(setupServiceMock.configureLocalMode).not.toHaveBeenCalled();
    });

    it('should configure local mode with valid username', () => {
      (
        component as unknown as { localUsername: { set: (v: string) => void } }
      ).localUsername.set('validuser');
      (
        component as unknown as {
          localDisplayName: { set: (v: string) => void };
        }
      ).localDisplayName.set('Valid User');

      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });

      component.addLocalMode();

      expect(setupServiceMock.configureLocalMode).toHaveBeenCalledWith({
        name: 'Valid User',
        username: 'validuser',
      });
      expect(window.location.href).toBe('/');
    });
  });

  describe('switchToLocalMode()', () => {
    it('should switch to existing local config if available', async () => {
      // Local config already exists in mock
      storageContextMock.getConfigurations.mockReturnValue([mockLocalConfig]);

      // Mock switchToProfile to prevent actual navigation
      const switchSpy = vi.spyOn(component, 'switchToProfile');
      switchSpy.mockResolvedValue(undefined);

      await component.switchToLocalMode();

      expect(switchSpy).toHaveBeenCalledWith(mockLocalConfig);
    });

    it('should show add local form if no local config exists', async () => {
      // No local config
      storageContextMock.getConfigurations.mockReturnValue([mockServerConfig]);

      await component.switchToLocalMode();

      expect(component['currentView']()).toBe('add-local');
    });
  });

  describe('cancelMigration()', () => {
    it('should return to list view and reset form', () => {
      // Set up some state
      (
        component as unknown as { currentView: { set: (v: string) => void } }
      ).currentView.set('migrate');
      (
        component as unknown as { showAuthForm: { set: (v: boolean) => void } }
      ).showAuthForm.set(true);

      void component.cancelMigration();

      expect(component['currentView']()).toBe('list');
      expect(component['showAuthForm']()).toBe(false);
    });
  });

  describe('toggleAuthMode()', () => {
    it('should toggle from register to login', () => {
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('register');

      component.toggleAuthMode();

      expect(component['authMode']()).toBe('login');
    });

    it('should toggle from login to register', () => {
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');

      component.toggleAuthMode();

      expect(component['authMode']()).toBe('register');
    });
  });

  describe('authenticate()', () => {
    it('should set error if username or password is empty', async () => {
      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('');

      await component.authenticate();

      expect(component['authError']()).toBe(
        'Please enter username and password'
      );
    });

    it('should call registerOnServer when in register mode via onRegistrationSubmit', async () => {
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });

      // Simulate registration form submission via onRegistrationSubmit
      await component.onRegistrationSubmit({
        username: 'testuser',
        password: 'password123',
      });

      expect(migrationServiceMock.registerOnServer).toHaveBeenCalledWith(
        'testuser',
        'password123',
        { name: undefined, email: undefined }
      );
    });

    // A phone's keyboard adds a space to a name picked from its suggestions
    it('should call loginToServer when in login mode', async () => {
      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('testuser ');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('password123');
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });

      await component.authenticate();

      expect(migrationServiceMock.loginToServer).toHaveBeenCalledWith(
        'testuser',
        'password123'
      );
    });

    it('should handle authentication errors', async () => {
      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('testuser');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('password123');
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      setupServiceMock.configureServerMode = vi
        .fn()
        .mockRejectedValue(new Error('Network error'));

      await component.authenticate();

      expect(component['authError']()).toBe('Network error');
    });
  });

  describe('showAddLocalMode()', () => {
    it('should switch to add-local view', () => {
      component.showAddLocalMode();
      expect(component['currentView']()).toBe('add-local');
    });
  });

  describe('cancelAddLocal()', () => {
    it('should return to list view', () => {
      component.showAddLocalMode();
      component.cancelAddLocal();
      expect(component['currentView']()).toBe('list');
    });
  });

  describe('getProfileInfo() edge cases', () => {
    it('should handle invalid URL gracefully', () => {
      const invalidUrlConfig: ServerConfig = {
        ...mockServerConfig,
        serverUrl: 'not-a-valid-url',
        displayName: undefined,
      };
      const info = component.getProfileInfo(invalidUrlConfig);
      expect(info.name).toBe('Server User');
      expect(info.subtitle).toBe('@serveruser · not-a-valid-url');
    });

    it('should return username for local profile subtitle', () => {
      const info = component.getProfileInfo(mockLocalConfig);
      expect(info.name).toBe('Test User');
      expect(info.subtitle).toBe('@testuser · this browser only');
    });

    it('should describe a browser profile without a user', () => {
      const localNoUser: ServerConfig = {
        ...mockLocalConfig,
        userProfile: undefined,
      };
      const info = component.getProfileInfo(localNoUser);
      expect(info.name).toBe('Browser');
      expect(info.subtitle).toBe('This browser only');
    });
  });

  describe('addLocalMode() error handling', () => {
    it('should handle configureLocalMode exception', () => {
      (
        component as unknown as { localUsername: { set: (v: string) => void } }
      ).localUsername.set('validuser');
      setupServiceMock.configureLocalMode = vi.fn().mockImplementation(() => {
        throw new Error('Config failed');
      });

      component.addLocalMode();

      expect(component['localError']()).toBe(
        'Failed to add the Browser profile. Please try again.'
      );
    });

    it('should use username as displayName when displayName is empty', () => {
      (
        component as unknown as { localUsername: { set: (v: string) => void } }
      ).localUsername.set('myuser');
      (
        component as unknown as {
          localDisplayName: { set: (v: string) => void };
        }
      ).localDisplayName.set('');

      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });

      component.addLocalMode();

      expect(setupServiceMock.configureLocalMode).toHaveBeenCalledWith({
        name: 'myuser',
        username: 'myuser',
      });
      expect(window.location.href).toBe('/');
    });
  });

  describe('computed properties', () => {
    it('should compute migrationProgress correctly', () => {
      // Initially 0
      expect(component['migrationProgress']()).toBe(0);
    });

    it('should compute migrationProgress with active migration', () => {
      migrationServiceMock.migrationState.set({
        status: MigrationStatus.InProgress,
        totalProjects: 4,
        completedProjects: 2,
        failedProjects: 0,
        projectStatuses: [],
      });

      expect(component['migrationProgress']()).toBe(50);
    });

    it('should compute someProjectsSelected correctly', () => {
      const mockProjects = [
        {
          id: '1',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
        {
          id: '2',
          title: 'Project 2',
          slug: 'project-2',
          username: 'testuser',
          createdDate: '2024-01-02',
          updatedDate: '2024-01-02',
        },
      ];
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);

      // Select only one project
      component.toggleProjectSelection(mockProjects[0]);

      expect(component['someProjectsSelected']()).toBe(true);
      expect(component['allProjectsSelected']()).toBe(false);
    });
  });

  describe('addServer() error handling', () => {
    it('should set error if URL is empty or whitespace', () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('   ');

      component.addServer();

      expect(component['connectionError']()).toBe('Please enter a server URL');
      expect(component['currentView']()).not.toBe('migrate');
    });
  });

  describe('completeServerSwitch()', () => {
    beforeEach(() => {
      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });
    });

    it('should add server config and switch when completing server switch', () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://new-server.example.com');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://new-server.example.com';

      // Mock the config return with matching config
      const newConfig: ServerConfig = {
        id: 'new-server-id',
        type: 'server',
        serverUrl: 'https://new-server.example.com',
        displayName: 'New Server',
        addedAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
      storageContextMock.getConfigurations.mockReturnValue([newConfig]);

      component.completeServerSwitch();

      // Authentication already created the profile; nothing new is added
      expect(storageContextMock.addServerConfig).not.toHaveBeenCalled();
      expect(storageContextMock.updateConfigDisplayName).not.toHaveBeenCalled();
      expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
        'new-server-id'
      );
      expect(window.location.href).toBe('/');
    });

    it('goes back to the page where an app asks for access', () => {
      saveReturnUrl('/oauth/authorize?client_id=app');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://new-server.example.com';
      storageContextMock.getConfigurations.mockReturnValue([
        {
          id: 'new-server-id',
          type: 'server',
          serverUrl: 'https://new-server.example.com',
          addedAt: new Date().toISOString(),
          lastUsedAt: new Date().toISOString(),
        },
      ]);

      component.completeServerSwitch();

      expect(window.location.href).toBe('/oauth/authorize?client_id=app');
    });

    it('should use custom display name when provided', () => {
      (
        component as unknown as { newServerUrl: { set: (v: string) => void } }
      ).newServerUrl.set('https://server.example.com');
      (
        component as unknown as { newServerName: { set: (v: string) => void } }
      ).newServerName.set('My Custom Server');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Mock the config return
      const newConfig: ServerConfig = {
        id: 'server-id',
        type: 'server',
        serverUrl: 'https://server.example.com',
        displayName: 'My Custom Server',
        addedAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
      storageContextMock.getConfigurations.mockReturnValue([newConfig]);

      component.completeServerSwitch();

      expect(storageContextMock.updateConfigDisplayName).toHaveBeenCalledWith(
        'server-id',
        'My Custom Server'
      );
      expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
        'server-id'
      );
    });
  });

  describe('authenticate() with migration', () => {
    beforeEach(() => {
      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });
    });

    it('should set isAuthenticated and check conflicts after successful auth', async () => {
      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('testuser');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('password123');
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      await component.authenticate();

      expect(component['isAuthenticated']()).toBe(true);
      expect(projectsServiceMock.listUserProjects).toHaveBeenCalled();
    });

    it('should select all projects by default after authentication', async () => {
      const mockProjects = [
        {
          id: '1',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
      ];
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);
      component.showAddServer();

      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('testuser');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('password123');
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      await component.authenticate();

      expect(component['selectedProjectSlugs']().has('project-1')).toBe(true);
    });
  });

  describe('migrateProjects()', () => {
    beforeEach(() => {
      // Mock window.location for navigation check
      Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
      });
    });

    it('should migrate projects with slug renames when conflicts are resolved', async () => {
      const mockProjects = [
        {
          id: '1',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
      ];

      // Set up selected projects
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);
      component['migrationSource'].set('local');
      component.toggleProjectSelection(mockProjects[0]);
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Set up a rename to avoid conflict
      const renames = new Map([['project-1', 'project-1-renamed']]);
      (
        component as unknown as {
          projectRenames: { set: (v: Map<string, string>) => void };
        }
      ).projectRenames.set(renames);

      // Mock successful migration
      migrationServiceMock.migrationState.set({
        status: MigrationStatus.Completed,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        projectStatuses: [],
      });

      await component.migrateProjects();

      expect(migrationServiceMock.migrateToServer).toHaveBeenCalledWith(
        'local',
        ['project-1'],
        renames
      );
    });

    it('should not go on when it is cancelled during the check', async () => {
      const check = vi.fn(() => component.cancelMigration().then(() => true));
      (component as any).checkSlugConflicts = check;
      component['selectedProjectSlugs'].set(new Set(['project-1']));

      await component.migrateProjects();

      expect(check).toHaveBeenCalledTimes(1);
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
      expect(component['syncSuccess']()).toBe(false);
      expect(component['migrationStarted']).toBe(false);
    });

    it('should show message when no projects selected', async () => {
      migrationServiceMock.getLocalProjects.mockReturnValue([]);
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      await component.migrateProjects();

      // Should not attempt migration (no projects selected)
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
    });

    it('should set error if unresolved conflicts exist', async () => {
      const mockProjects = [
        {
          id: '1',
          title: 'Project 1',
          slug: 'conflicting-project',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
      ];
      component['localProjects'].set(mockProjects);
      component.toggleProjectSelection(mockProjects[0]);
      projectsServiceMock.listUserProjects.mockReturnValue(of(mockProjects));

      await component.migrateProjects();

      expect(component['authError']()).toContain('resolve slug conflicts');
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
    });

    it('sees the slug of a project that waits in the server profile', async () => {
      const project = {
        id: '1',
        title: 'Novel',
        slug: 'novel',
        username: 'testuser',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      };
      component['migrationSource'].set('local');
      component['localProjects'].set([project]);
      component.toggleProjectSelection(project);
      projectSyncMock.getProjectsWithPendingCreations.mockResolvedValue([
        {
          projectKey: 'testuser/novel',
          creation: {
            projectData: { title: 'Another Novel', slug: 'novel' },
            queuedAt: '2024-01-01T00:00:00.000Z',
          },
        },
      ]);

      await component.migrateProjects();

      expect(component['authError']()).toContain('resolve slug conflicts');
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
    });

    it('sees the slug of a deleted project that the server profile still stores', async () => {
      const project = {
        id: '1',
        title: 'Novel',
        slug: 'novel',
        username: 'testuser',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      };
      component['migrationSource'].set('local');
      component['localProjects'].set([project]);
      component.toggleProjectSelection(project);
      migrationServiceMock.findUsedSlugs.mockResolvedValue(['novel']);

      await component.migrateProjects();

      expect(migrationServiceMock.findUsedSlugs).toHaveBeenCalledWith('local');
      expect(component.needsNewSlug(project)).toBe(true);
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
    });

    it('copies nothing while it cannot tell which slugs are taken', async () => {
      component['migrationSource'].set('local');
      component['selectedProjectSlugs'].set(new Set(['project-1']));
      projectsServiceMock.listUserProjects.mockReturnValue(
        throwError(() => new Error('503'))
      );

      await component.migrateProjects();

      expect(component['authError']()).toContain('which slugs are taken');
      expect(migrationServiceMock.migrateToServer).not.toHaveBeenCalled();
    });

    describe('when not everything reaches the server', () => {
      const element = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);

      async function press(testId: string): Promise<void> {
        element(testId)!.click();
        await fixture.whenStable();
      }

      /** Move two books of which one was copied, or none. */
      async function moveWith(
        copied: number,
        ...notSent: string[]
      ): Promise<void> {
        component['currentView'].set('migrate');
        component['migrationSource'].set('local');
        component['migrationTargetId'] = 'server-123';
        component['selectedProjectSlugs'].set(new Set(['one', 'two']));
        const status = (title: string, isCopied: boolean) => ({
          sourceSlug: title,
          projectSlug: title,
          projectTitle: title,
          status: isCopied ? MigrationStatus.Completed : MigrationStatus.Failed,
          error: isCopied ? undefined : 'no room',
        });
        migrationServiceMock.migrationState.set({
          status:
            copied === 2 ? MigrationStatus.Completed : MigrationStatus.Failed,
          totalProjects: 2,
          completedProjects: copied,
          failedProjects: 2 - copied,
          projectStatuses: [
            status('One', copied > 0),
            status('Two', copied > 1),
          ],
        });
        migrationServiceMock.sendCopiedProjects.mockResolvedValueOnce(notSent);
        await component.migrateProjects();
        await fixture.whenStable();
      }

      beforeEach(() => {
        storageContextMock.activeConfig.set(mockServerConfig);
      });

      it('names what is missing and does not call it complete', async () => {
        await moveWith(1, 'One: Chapter Five');

        const text = element('sync-error')?.textContent;
        expect(text).toContain('One: Chapter Five');
        expect(text).toContain('Two: couldn’t be copied');
        expect(element('sync-success')).toBeNull();
      });

      it('goes on where it stopped when it is tried again', async () => {
        await moveWith(2, 'One: Chapter Five');
        expect(storageContextMock.recordMigration).toHaveBeenLastCalledWith(
          'local',
          'server-123',
          { username: undefined, projectCount: 1 }
        );
        projectsServiceMock.listUserProjects.mockClear();

        await press('retry-move-button');

        expect(migrationServiceMock.migrateToServer).toHaveBeenCalledTimes(2);
        // Its own copies are at those addresses by now.
        expect(projectsServiceMock.listUserProjects).not.toHaveBeenCalled();
        expect(migrationServiceMock.resetMigrationState).toHaveBeenCalledTimes(
          1
        );
        expect(element('sync-success')).not.toBeNull();
        expect(storageContextMock.recordMigration).toHaveBeenLastCalledWith(
          'local',
          'server-123',
          { username: undefined, projectCount: 2 }
        );
      });

      it('goes on to the server profile, which sends the rest, when it is closed', async () => {
        await moveWith(1, 'One: Chapter Five');
        // Only through its own buttons: the header's would leave it halfway.
        expect(dialogRefMock.disableClose).toBe(true);

        await press('leave-move-button');

        expect(storageContextMock.switchToConfig).toHaveBeenLastCalledWith(
          'server-123'
        );
        expect(globalThis.location.href).toBe('/');
      });

      it('goes back to the old profile when nothing was copied', async () => {
        await moveWith(0);

        await press('leave-move-button');

        expect(storageContextMock.switchToConfig).toHaveBeenLastCalledWith(
          'local'
        );
        expect(globalThis.location.href).toBe('');
        expect(dialogRefMock.disableClose).toBe(false);
        expect(element('sync-error')).toBeNull();
      });
    });

    it('should handle non-Error exception in migration', async () => {
      const mockProjects = [
        {
          id: '1',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          createdDate: '2024-01-01',
          updatedDate: '2024-01-01',
        },
      ];
      migrationServiceMock.getLocalProjects.mockReturnValue(mockProjects);
      component['migrationSource'].set('local');
      component.toggleProjectSelection(mockProjects[0]);
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Throw a non-Error object
      migrationServiceMock.migrateToServer = vi
        .fn()
        .mockRejectedValue('String error');

      await component.migrateProjects();

      expect(component['authError']()).toBe(
        'Migration failed. Please try again.'
      );
    });
  });

  describe('authenticate() error handling', () => {
    it('should handle non-Error exception in authentication', async () => {
      (
        component as unknown as { username: { set: (v: string) => void } }
      ).username.set('testuser');
      (
        component as unknown as { password: { set: (v: string) => void } }
      ).password.set('password123');
      (
        component as unknown as { authMode: { set: (v: string) => void } }
      ).authMode.set('login');
      (component as unknown as { pendingServerUrl: string }).pendingServerUrl =
        'https://server.example.com';

      // Throw a non-Error object
      setupServiceMock.configureServerMode = vi
        .fn()
        .mockRejectedValue('String error');

      await component.authenticate();

      expect(component['authError']()).toBe(
        'Authentication failed. Please try again.'
      );
    });
  });

  describe('APP_MODE policy', () => {
    const cloud: ServerConfig = {
      id: 'cloud-dropbox-1',
      type: 'cloud',
      cloudProvider: 'dropbox',
      addedAt: '',
      lastUsedAt: '',
    };

    /** Answer the policy service's features request from the home server */
    async function serveAppMode(appMode: AppMode): Promise<void> {
      // A Browser profile is active, so nothing was fetched yet
      const loaded = TestBed.inject(AppModePolicyService).ready();
      const http = TestBed.inject(HttpTestingController);
      for (const req of http.match(r =>
        r.url.endsWith('/api/v1/config/features')
      )) {
        req.flush({ appMode });
      }
      await loaded;
      fixture.detectChanges();
    }

    function query(testId: string): HTMLElement | null {
      return fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
    }

    afterEach(() => {
      localStorage.removeItem(APP_MODE_POLICY_STORAGE_KEY);
    });

    describe('ONLINE', () => {
      beforeEach(async () => {
        await serveAppMode('ONLINE');
      });

      it('only offers a server upgrade to a Browser profile', () => {
        expect(component['upgradeOptions']()).toEqual(['server']);
      });

      it('explains the restriction under the add buttons', () => {
        expect(query('app-mode-policy-note')?.textContent).toContain(
          'This Inkweld site only allows server profiles.'
        );
        expect(query('add-server-button')).not.toBeNull();
      });

      it('refuses to add a Browser profile', () => {
        component.showAddLocalMode();
        expect(component['currentView']()).toBe('list');

        component['localUsername'].set('writer');
        component.addLocalMode();
        expect(setupServiceMock.configureLocalMode).not.toHaveBeenCalled();
        expect(component['localError']()).toContain(
          'only allows server profiles'
        );
      });

      it('refuses to add or upgrade to cloud storage', () => {
        component.addCloudStorage();
        component.upgradeToCloud();
        expect(routerMock.navigate).not.toHaveBeenCalled();
      });

      it('still switches to a Browser profile already on this device', async () => {
        storageContextMock.getConfigurations.mockReturnValue([mockLocalConfig]);
        const switchSpy = vi
          .spyOn(component, 'switchToProfile')
          .mockResolvedValue(undefined);

        await component.switchToLocalMode();

        expect(switchSpy).toHaveBeenCalledWith(mockLocalConfig);
      });

      it('does not offer a new Browser profile when none exists', async () => {
        storageContextMock.getConfigurations.mockReturnValue([
          mockServerConfig,
        ]);

        await component.switchToLocalMode();

        expect(component['currentView']()).toBe('list');
      });

      it('still reconnects a cloud profile already on this device', () => {
        component.reconnectCloud(cloud);
        expect(routerMock.navigate).toHaveBeenCalledWith(['/setup'], {
          queryParams: { mode: 'cloud', provider: 'dropbox' },
        });
      });
    });

    describe('LOCAL', () => {
      beforeEach(async () => {
        await serveAppMode('LOCAL');
      });

      it('hides adding a server and only offers cloud to a Browser profile', () => {
        expect(query('add-server-button')).toBeNull();
        expect(query('app-mode-policy-note')?.textContent).toContain(
          'only allows profiles stored in this browser'
        );
        expect(component['upgradeOptions']()).toEqual(['cloud']);
      });

      it('offers a cloud profile nowhere to go', () => {
        storageContextMock.configurations.set([cloud]);
        storageContextMock.activeConfig.set(cloud);
        expect(component['upgradeOptions']()).toEqual([]);
      });

      it('refuses to add a server', () => {
        component.showAddServer();
        expect(component['currentView']()).toBe('list');

        component['newServerUrl'].set('https://other.example.com');
        component.addServer();
        expect(component['currentView']()).toBe('list');
        expect(component['connectionError']()).toContain(
          'only allows profiles stored in this browser'
        );
      });
    });

    it('a Browser profile asks the home server only once upgrading', () => {
      const http = TestBed.inject(HttpTestingController);
      const isFeatures = (r: { url: string }) =>
        r.url.endsWith('/api/v1/config/features');
      http.expectNone(isFeatures);

      component.showUpgrade();

      expect(http.match(isFeatures)).toHaveLength(1);
    });

    it('restricts nothing for BOTH', async () => {
      await serveAppMode('BOTH');
      expect(query('app-mode-policy-note')).toBeNull();
      expect(component['upgradeOptions']()).toEqual(['cloud', 'server']);
    });
  });

  describe('moving projects to a server: sign-in options', () => {
    const TARGET_URL = 'https://target.example.com';
    const newServerConfig: ServerConfig = {
      id: 'target-new',
      type: 'server',
      serverUrl: TARGET_URL,
      displayName: 'Target',
      addedAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString(),
    };

    function features(overrides: Partial<SystemFeatures> = {}): SystemFeatures {
      return {
        passkeysEnabled: true,
        passwordLoginEnabled: true,
        oidcOnly: false,
        requireEmail: false,
        passwordPolicy: {
          minLength: 8,
          requireUppercase: false,
          requireLowercase: false,
          requireNumber: false,
          requireSymbol: false,
        },
        ...overrides,
      } as SystemFeatures;
    }

    const byTestId = (id: string): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${id}"]`
      );

    /** Open the move flow against a server with the given features */
    async function startMove(
      serverFeatures: SystemFeatures | null
    ): Promise<void> {
      setupServiceMock.fetchServerFeatures.mockResolvedValue(serverFeatures);
      component['newServerUrl'].set(TARGET_URL);
      component.addServer();
      await vi.waitFor(() =>
        expect(component['isLoadingTargetFeatures']()).toBe(false)
      );
      fixture.detectChanges();
      await fixture.whenStable();
    }

    /** configureServerMode creates a new server profile and switches to it */
    function serverModeCreatesProfile(config = newServerConfig): void {
      setupServiceMock.configureServerMode.mockImplementation(() => {
        if (!storageContextMock.getConfigById(config.id)) {
          storageContextMock.configurations.update(c => [...c, config]);
        }
        storageContextMock.switchToConfig(config.id);
        return Promise.resolve();
      });
    }

    const activeId = () => storageContextMock.activeConfig()?.id;
    const hasProfile = (id: string) =>
      storageContextMock.configurations().some(c => c.id === id);

    it('reads the target server features when the move starts', async () => {
      await startMove(features());
      expect(setupServiceMock.fetchServerFeatures).toHaveBeenCalledWith(
        TARGET_URL
      );
    });

    it('goes back to the address when no server answers there', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      );
      await startMove(null);

      expect(component['currentView']()).toBe('add');
      expect(component['newServerUrl']()).toBe(TARGET_URL);
      expect(byTestId('connection-error')?.textContent).toContain(
        'Unable to reach'
      );
      expect(byTestId('migration-username-input')).toBeNull();
    });

    it('drops an earlier successful test when the server stops answering', async () => {
      component['connectionSuccess'].set(true);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
      );
      await startMove(null);

      expect(component['connectionSuccess']()).toBe(false);
      expect(byTestId('connection-error')).not.toBeNull();
    });

    it('ignores a late answer about a server no longer being added', async () => {
      let answer!: (response: { ok: boolean }) => void;
      const health = vi.fn(
        () => new Promise<{ ok: boolean }>(resolve => (answer = resolve))
      );
      vi.stubGlobal('fetch', health);
      setupServiceMock.fetchServerFeatures.mockResolvedValue(null);
      component['newServerUrl'].set(TARGET_URL);
      component.addServer();
      await vi.waitFor(() => expect(health).toHaveBeenCalled());

      // Meanwhile another server was picked, and its features are in
      const current = features({ passkeysEnabled: false });
      component['pendingServerUrl'] = 'https://other.example.com';
      component['targetFeatures'].set(current);
      answer({ ok: true });
      await new Promise(resolve => setTimeout(resolve));

      expect(component['targetFeatures']()).toBe(current);
    });

    it('still offers sign-in on a server too old to list its features', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
      await startMove(null);

      expect(component['currentView']()).toBe('migrate');
      expect(byTestId('migration-password-input')).not.toBeNull();
    });

    it('offers passkey registration without password fields on a passkey-only server', async () => {
      await startMove(features({ passwordLoginEnabled: false }));

      expect(component['authMode']()).toBe('register');
      expect(byTestId('migration-passkey-register-hint')).not.toBeNull();
      expect(byTestId('migration-username-input')).not.toBeNull();
      expect(byTestId('migration-password-input')).toBeNull();
      expect(byTestId('migrate-authenticate-button')?.textContent).toContain(
        'Register with a passkey'
      );
    });

    it('offers only passkey sign-in on a passkey-only server', async () => {
      await startMove(features({ passwordLoginEnabled: false }));
      component.toggleAuthMode();
      fixture.detectChanges();

      expect(byTestId('migrate-passkey-login-button')).not.toBeNull();
      expect(byTestId('migration-username-input')).toBeNull();
      expect(byTestId('migration-password-input')).toBeNull();
      expect(byTestId('migrate-authenticate-button')).toBeNull();
    });

    it('offers only password sign-in when the server has passkeys off', async () => {
      await startMove(features({ passkeysEnabled: false }));
      component.toggleAuthMode();
      fixture.detectChanges();

      expect(byTestId('migrate-passkey-login-button')).toBeNull();
      expect(byTestId('migration-username-input')).not.toBeNull();
      expect(byTestId('migration-password-input')).not.toBeNull();
      expect(byTestId('migrate-authenticate-button')).not.toBeNull();
    });

    it('offers both when the server allows both', async () => {
      await startMove(features());
      component.toggleAuthMode();
      fixture.detectChanges();

      expect(byTestId('migrate-passkey-login-button')).not.toBeNull();
      expect(byTestId('migration-password-input')).not.toBeNull();
    });

    it('offers both when the server features cannot be read', async () => {
      await startMove(null);

      expect(component['targetPasskeys']()).toBe(true);
      expect(component['targetPasswordLogin']()).toBe(true);
    });

    it('hides passkey sign-in in a browser without WebAuthn', async () => {
      passkeyServiceMock.isSupported.mockReturnValue(false);
      await startMove(features());
      component.toggleAuthMode();
      fixture.detectChanges();

      expect(byTestId('migrate-passkey-login-button')).toBeNull();
      expect(byTestId('migration-password-input')).not.toBeNull();
    });

    it('says so when the server offers nothing this dialog can use', async () => {
      passkeyServiceMock.isSupported.mockReturnValue(false);
      await startMove(features({ passwordLoginEnabled: false }));

      expect(component['authMode']()).toBe('login');
      expect(byTestId('migration-no-sign-in-method')).not.toBeNull();
      expect(byTestId('toggle-auth-mode-button')).toBeNull();
      expect(byTestId('migrate-passkey-login-button')).toBeNull();
    });

    describe('passkey sign-in', () => {
      beforeEach(async () => {
        await startMove(features({ passwordLoginEnabled: false }));
        serverModeCreatesProfile();
      });

      it('signs in on the target profile and shows the project selection', async () => {
        await component.signInWithPasskey();

        expect(setupServiceMock.configureServerMode).toHaveBeenCalledWith(
          TARGET_URL,
          {}
        );
        expect(passkeyServiceMock.login).toHaveBeenCalledWith({
          reloadOnProfileChange: false,
        });
        expect(component['isAuthenticated']()).toBe(true);
        expect(component['migrationTargetId']).toBe('target-new');
        expect(component['migrationUsername']).toBe('passkeyuser');
        expect(activeId()).toBe('target-new');
      });

      it('returns to the Browser profile and removes the new profile when cancelled', async () => {
        passkeyServiceMock.login.mockRejectedValue(
          new PasskeyError('CANCELLED', 'cancelled')
        );

        await component.signInWithPasskey();

        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
        expect(authTokenServiceMock.clearTokenForConfig).toHaveBeenCalledWith(
          'target-new'
        );
        expect(storageContextMock.clearContextData).toHaveBeenCalledWith(
          'target-new'
        );
        expect(component['isAuthenticated']()).toBe(false);
        // A cancelled prompt is not an error
        expect(component['authError']()).toBeNull();
      });

      it('shows why a failed sign-in failed, back on the Browser profile', async () => {
        passkeyServiceMock.login.mockRejectedValue(
          new PasskeyError('VERIFICATION_FAILED', 'nope')
        );

        await component.signInWithPasskey();

        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
        expect(component['authError']()).toBeTruthy();
      });

      it('explains an account waiting for approval instead of redirecting', async () => {
        passkeyServiceMock.login.mockRejectedValue(
          new PasskeyError('PENDING_APPROVAL', 'pending')
        );

        await component.signInWithPasskey();

        expect(routerMock.navigate).not.toHaveBeenCalled();
        expect(component['authError']()).toContain('approval');
        expect(activeId()).toBe('local');
      });

      it('keeps an existing profile when the sign-in fails on it', async () => {
        serverModeCreatesProfile(mockServerConfig);
        passkeyServiceMock.login.mockRejectedValue(
          new PasskeyError('VERIFICATION_FAILED', 'nope')
        );

        await component.signInWithPasskey();

        expect(activeId()).toBe('local');
        expect(hasProfile('server-123')).toBe(true);
        expect(storageContextMock.clearContextData).not.toHaveBeenCalled();
      });

      it("gives another author's profile its session back when the login moves to its own profile", async () => {
        serverModeCreatesProfile(mockServerConfig);
        const ownProfile: ServerConfig = {
          ...newServerConfig,
          id: 'server-123-passkeyuser',
        };
        passkeyServiceMock.login.mockImplementation(() => {
          storageContextMock.configurations.update(c => [...c, ownProfile]);
          storageContextMock.switchToConfig(ownProfile.id);
          return Promise.resolve({ id: 'u1', username: 'passkeyuser' });
        });

        await component.signInWithPasskey();

        expect(authTokenServiceMock.setTokenForConfig).toHaveBeenCalledWith(
          'server-123',
          'mock-token'
        );
        expect(component['migrationTargetId']).toBe('server-123-passkeyuser');
        expect(component['isAuthenticated']()).toBe(true);
      });
    });

    it("uses the author's existing profile on that server instead of a new one", async () => {
      await startMove(features({ passwordLoginEnabled: false }));
      serverModeCreatesProfile();
      const ownProfile: ServerConfig = {
        ...newServerConfig,
        id: 'target-passkeyuser',
        userProfile: { name: 'Passkey User', username: 'passkeyuser' },
      };
      storageContextMock.configurations.update(c => [...c, ownProfile]);

      await component.signInWithPasskey();

      expect(authTokenServiceMock.moveToken).toHaveBeenCalledWith(
        'target-new',
        'target-passkeyuser'
      );
      expect(activeId()).toBe('target-passkeyuser');
      expect(hasProfile('target-new')).toBe(false);
      expect(component['migrationTargetId']).toBe('target-passkeyuser');
      expect(component['isAuthenticated']()).toBe(true);
    });

    describe('password sign-in failure', () => {
      it('returns to the Browser profile and removes the new profile', async () => {
        await startMove(features());
        serverModeCreatesProfile();
        migrationServiceMock.loginToServer.mockRejectedValue(
          new Error('Password login is disabled. Sign in with a passkey.')
        );
        component['username'].set('someone');
        component['password'].set('secret');

        await component.authenticate();

        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
        expect(component['authError']()).toContain('passkey');
      });
    });

    describe('registering with a passkey', () => {
      beforeEach(async () => {
        await startMove(features({ passwordLoginEnabled: false }));
        serverModeCreatesProfile();
      });

      it('creates the account, enrols a passkey and shows the project selection', async () => {
        await component.onRegistrationSubmit({
          username: 'newauthor',
          name: 'New Author',
        });

        expect(migrationServiceMock.registerOnServer).toHaveBeenCalledWith(
          'newauthor',
          undefined,
          { name: 'New Author', email: undefined }
        );
        expect(passkeyServiceMock.register).toHaveBeenCalledWith(
          'Primary passkey'
        );
        expect(component['isAuthenticated']()).toBe(true);
        expect(component['pendingPasskeyEnrolment']()).toBeNull();
        expect(activeId()).toBe('target-new');
      });

      it('keeps the retry step open when the passkey prompt is cancelled', async () => {
        passkeyServiceMock.register.mockRejectedValueOnce(
          new PasskeyError('CANCELLED', 'cancelled')
        );

        await component.onRegistrationSubmit({ username: 'newauthor' });

        expect(component['isAuthenticated']()).toBe(false);
        expect(component['pendingPasskeyEnrolment']()).toEqual({});
        expect(component['authError']()).toContain("passkey wasn't created");
        fixture.detectChanges();
        expect(byTestId('migration-passkey-enrol-button')).not.toBeNull();

        await component.enrolPendingPasskey();

        expect(component['isAuthenticated']()).toBe(true);
        expect(component['pendingPasskeyEnrolment']()).toBeNull();
      });

      it('cancelling before the passkey exists goes back to the Browser profile', async () => {
        migrationServiceMock.registerOnServer.mockImplementation(() =>
          userServiceMock.setCurrentUser({ id: 's1', username: 'newauthor' })
        );
        passkeyServiceMock.register.mockRejectedValue(
          new PasskeyError('CANCELLED', 'cancelled')
        );
        await component.onRegistrationSubmit({ username: 'newauthor' });

        await component.cancelMigration();

        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
        expect(userServiceMock.currentUser().username).toBe('testuser');
        expect(component['currentView']()).toBe('list');
      });

      it('closing the dialog before the passkey exists goes back to the Browser profile', async () => {
        passkeyServiceMock.register.mockRejectedValue(
          new PasskeyError('CANCELLED', 'cancelled')
        );
        await component.onRegistrationSubmit({ username: 'newauthor' });
        expect(activeId()).toBe('target-new');

        fixture.destroy();

        await vi.waitFor(() => expect(activeId()).toBe('local'));
        expect(hasProfile('target-new')).toBe(false);
      });

      it('enrols a passkey for an account waiting for approval, then goes back', async () => {
        migrationServiceMock.registerOnServer.mockRejectedValue(
          new ServerApprovalRequiredError('enrolment-token')
        );

        await component.onRegistrationSubmit({ username: 'newauthor' });

        expect(authTokenServiceMock.setToken).toHaveBeenCalledWith(
          'enrolment-token'
        );
        expect(passkeyServiceMock.register).toHaveBeenCalled();
        expect(authTokenServiceMock.clearToken).toHaveBeenCalled();
        expect(component['isAuthenticated']()).toBe(false);
        expect(component['authError']()).toContain('approval');
        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
      });

      it('goes back to the Browser profile when registration fails', async () => {
        migrationServiceMock.registerOnServer.mockRejectedValue(
          new Error('Username already taken')
        );

        await component.onRegistrationSubmit({ username: 'taken' });

        expect(passkeyServiceMock.register).not.toHaveBeenCalled();
        expect(component['authError']()).toBe('Username already taken');
        expect(activeId()).toBe('local');
        expect(hasProfile('target-new')).toBe(false);
      });

      it('refuses passwordless registration in a browser without passkeys', async () => {
        passkeyServiceMock.isSupported.mockReturnValue(false);
        // targetPasskeys is computed from isSupported(), re-read it
        component['targetFeatures'].set({
          ...features({ passwordLoginEnabled: false }),
        });

        await component.onRegistrationSubmit({ username: 'newauthor' });

        expect(migrationServiceMock.registerOnServer).not.toHaveBeenCalled();
        expect(component['authError']()).toContain("doesn't support passkeys");
      });
    });

    it('cancelling after signing in goes back but keeps the signed-in profile', async () => {
      await startMove(features({ passwordLoginEnabled: false }));
      serverModeCreatesProfile();
      await component.signInWithPasskey();

      await component.cancelMigration();

      expect(activeId()).toBe('local');
      expect(hasProfile('target-new')).toBe(true);
    });
  });
});
