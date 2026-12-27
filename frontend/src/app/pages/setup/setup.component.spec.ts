import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { CloudSyncConfigService } from '@services/cloud-sync/cloud-sync-config.service';
import { CloudSyncConnectService } from '@services/cloud-sync/cloud-sync-connect.service';
import {
  type AppMode,
  AppModePolicyService,
} from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProfileManagerService } from '@services/core/profile-manager.service';
import { PwaInstallService } from '@services/core/pwa-install.service';
import {
  buildCloudConfigId,
  ProfileNotEmptyError,
  StorageContextService,
} from '@services/core/storage-context.service';
import { StoragePersistenceService } from '@services/core/storage-persistence.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { APP_PRIVACY_POLICY_PATH, docsUrl } from '../../config/docs-links';
import { SetupService } from '../../services/core/setup.service';
import { defaultServerUrl, SetupComponent } from './setup.component';

/** What AppModePolicyService.restrictionMessageKey reports per mode */
const RESTRICTION_KEYS: Record<AppMode, string | null> = {
  ONLINE: 'appModePolicy.serverOnly',
  LOCAL: 'appModePolicy.browserOnly',
  BOTH: null,
};

describe('SetupComponent', () => {
  let component: SetupComponent;
  let fixture: ComponentFixture<SetupComponent>;
  let mockSetupService: any;
  let mockPolicy: any;
  let policyMode: ReturnType<typeof signal<AppMode>>;
  let mockSnackBar: any;
  let mockRouter: any;
  let mockCloudSyncConfig: any;
  let mockCloudSyncConnect: any;
  let mockActivatedRoute: any;
  let mockProfileManager: any;
  let mockStorageContext: any;
  let mockDialogGateway: any;
  let runsApart: ReturnType<typeof signal<boolean>>;
  const storagePersistence = { deletesUnvisited: false };

  beforeEach(async () => {
    runsApart = signal(false);
    storagePersistence.deletesUnvisited = false;
    mockSetupService = {
      isLoading: vi.fn().mockReturnValue(false),
      isConfigured: vi.fn().mockReturnValue(false),
      getServerUrl: vi.fn().mockReturnValue(null),
      configureServerMode: vi.fn().mockResolvedValue(undefined),
      configureLocalMode: vi.fn(),
    };

    policyMode = signal<AppMode>('BOTH');

    mockSnackBar = {
      open: vi.fn(),
    };

    mockRouter = {
      navigate: vi.fn().mockResolvedValue(true),
    };

    mockCloudSyncConfig = {
      isCloudSyncAvailable: vi.fn().mockReturnValue(false),
      availableProviders: vi.fn().mockReturnValue([]),
    };

    mockCloudSyncConnect = {
      beginAuthorization: vi.fn().mockResolvedValue(undefined),
      connectNextcloud: vi.fn(),
      getPendingConnection: vi.fn().mockReturnValue(null),
      clearPendingConnection: vi.fn(),
      abandonPendingConnection: vi.fn(),
      finishNewConnection: vi.fn().mockResolvedValue({ id: 'cloud-dropbox-x' }),
      registerAuthor: vi.fn().mockResolvedValue([]),
      adoptExistingProfile: vi.fn().mockReturnValue({ id: 'cloud-dropbox-y' }),
    };

    mockActivatedRoute = {
      snapshot: {
        queryParamMap: { get: vi.fn().mockReturnValue(null) },
      },
    };

    mockProfileManager = {
      describe: vi.fn((config: { userProfile?: { name: string } }) => ({
        name: config.userProfile?.name ?? 'Browser',
      })),
      upgradeInto: vi.fn((...args: unknown[]) => {
        (args[4] as () => void)();
        return Promise.resolve({ projectCount: 2 });
      }),
      disconnect: vi.fn().mockResolvedValue('home'),
    };
    mockStorageContext = {
      listProjectsForContext: vi.fn().mockReturnValue([]),
      getConfigurations: vi.fn().mockReturnValue([]),
      resolveCloudConfigId: vi.fn().mockReturnValue('cloud-dropbox-x'),
      discardUnfinishedCopy: vi.fn().mockResolvedValue(undefined),
      reloadConfig: vi.fn(),
      getConfigById: vi.fn((id: string) =>
        id === 'local'
          ? {
              id: 'local',
              type: 'local',
              userProfile: { name: 'Author A', username: 'authora' },
            }
          : undefined
      ),
    };
    // Same rules as AppModePolicyService, over a writable mode; the cloud
    // check reads the (non-signal) CloudSyncConfig mock on every call
    mockPolicy = {
      appMode: policyMode,
      defaultServerName: signal<string | null>(null),
      ready: vi.fn().mockResolvedValue(undefined),
      canAddBrowserProfiles: () => policyMode() !== 'ONLINE',
      canAddServerProfiles: () => policyMode() !== 'LOCAL',
      canAddCloudProfiles: () =>
        policyMode() !== 'ONLINE' && mockCloudSyncConfig.isCloudSyncAvailable(),
      restrictionMessageKey: () => RESTRICTION_KEYS[policyMode()],
      upgradeTargets: (kind: string | null | undefined) => {
        const targets: string[] = [];
        if (kind === 'local' && mockPolicy.canAddCloudProfiles()) {
          targets.push('cloud');
        }
        if (
          (kind === 'local' || kind === 'cloud') &&
          mockPolicy.canAddServerProfiles()
        ) {
          targets.push('server');
        }
        return targets;
      },
    };
    mockDialogGateway = {
      openProfileManagerDialog: vi.fn().mockResolvedValue(undefined),
    };
    sessionStorage.removeItem('inkweld-profile-upgrade-source');

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        SetupComponent,
        MatCardModule,
        MatFormFieldModule,
        MatInputModule,
        MatButtonModule,
        MatIconModule,
        MatDividerModule,
        MatProgressBarModule,
      ],
      providers: [
        { provide: SetupService, useValue: mockSetupService },
        { provide: AppModePolicyService, useValue: mockPolicy },
        { provide: MatSnackBar, useValue: mockSnackBar },
        { provide: Router, useValue: mockRouter },
        { provide: CloudSyncConfigService, useValue: mockCloudSyncConfig },
        { provide: CloudSyncConnectService, useValue: mockCloudSyncConnect },
        { provide: ActivatedRoute, useValue: mockActivatedRoute },
        { provide: ProfileManagerService, useValue: mockProfileManager },
        { provide: StorageContextService, useValue: mockStorageContext },
        { provide: DialogGatewayService, useValue: mockDialogGateway },
        { provide: PwaInstallService, useValue: { runsApart } },
        { provide: StoragePersistenceService, useValue: storagePersistence },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
  });

  /** Run ngOnInit and let it finish waiting for the APP_MODE policy */
  async function init(): Promise<void> {
    fixture.detectChanges();
    await mockPolicy.ready();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Run with `location.assign` mocked, and return the mock */
  async function reloadsDuring(
    run: () => void | Promise<void>
  ): Promise<ReturnType<typeof vi.fn>> {
    const originalLocation = globalThis.location;
    const assign = vi.fn();
    Object.defineProperty(globalThis, 'location', {
      value: { assign },
      writable: true,
      configurable: true,
    });
    try {
      await run();
    } finally {
      Object.defineProperty(globalThis, 'location', {
        value: originalLocation,
        writable: true,
        configurable: true,
      });
    }
    return assign;
  }

  it('has a main landmark and a page heading', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelectorAll('main')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe(
      'Welcome to Inkweld'
    );
  });

  it('names the back button', () => {
    mockSetupService.isConfigured.mockReturnValue(true);
    fixture.detectChanges();

    const back: HTMLButtonElement = fixture.nativeElement.querySelector(
      '[data-testid="back-button"]'
    );
    expect(back.getAttribute('aria-label')).toBe('Back');
  });

  it('links to the app privacy policy in a new tab', () => {
    mockSetupService.getServerUrl.mockReturnValue(null);
    fixture.detectChanges();

    const link: HTMLAnchorElement = fixture.nativeElement.querySelector(
      '[data-testid="app-privacy-policy-link"]'
    );
    expect(link.getAttribute('href')).toBe(docsUrl(APP_PRIVACY_POLICY_PATH));
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent?.trim()).toBe('Privacy Policy');
  });

  describe('ngOnInit', () => {
    it('waits for the APP_MODE policy before showing the choices', async () => {
      let release!: () => void;
      mockPolicy.ready.mockReturnValue(
        new Promise<void>(resolve => (release = resolve))
      );

      fixture.detectChanges();
      expect(component['configLoading']()).toBe(true);

      release();
      await init();
      expect(component['configLoading']()).toBe(false);
      expect(component['shouldShowModeSelection']()).toBe(true);
    });

    it('should auto-select online mode if ONLINE only', async () => {
      policyMode.set('ONLINE');
      await init();

      expect(component['showServerSetup']()).toBe(true);
      expect(component['showLocalSetup']()).toBe(false);
    });

    it('should auto-select local mode if LOCAL only', async () => {
      policyMode.set('LOCAL');
      await init();

      expect(component['showLocalSetup']()).toBe(true);
      expect(component['showServerSetup']()).toBe(false);
    });

    it('should set server URL from defaultServerName', async () => {
      mockPolicy.defaultServerName.set('http://custom-server.com');
      await init();

      expect(component['serverUrl']).toBe('http://custom-server.com');
    });

    it('keeps the default server URL when the server names none', async () => {
      component['serverUrl'] = 'http://original.com';
      await init();

      expect(component['serverUrl']).toBe('http://original.com');
    });
  });

  describe('APP_MODE policy', () => {
    it('ignores ?mode=local on an ONLINE site', async () => {
      policyMode.set('ONLINE');
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'mode' ? 'local' : null)
      );
      await init();

      expect(component['showLocalSetup']()).toBe(false);
      expect(component['showServerSetup']()).toBe(true);
    });

    it('ignores ?mode=cloud on an ONLINE site without a cloud profile', async () => {
      policyMode.set('ONLINE');
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
      mockCloudSyncConfig.availableProviders.mockReturnValue(['dropbox']);
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'mode' ? 'cloud' : null)
      );
      await init();

      expect(component['showCloudSetup']()).toBe(false);
      expect(component['showServerSetup']()).toBe(true);
    });

    it('ignores ?mode=server on a LOCAL site', async () => {
      policyMode.set('LOCAL');
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'mode' ? 'server' : null)
      );
      await init();

      expect(component['showServerSetup']()).toBe(false);
      expect(component['showLocalSetup']()).toBe(true);
    });

    it('refuses to create a Browser profile on an ONLINE site', () => {
      policyMode.set('ONLINE');

      component['setupLocalMode']();

      expect(mockSetupService.configureLocalMode).not.toHaveBeenCalled();
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'This Inkweld site only allows server profiles. Browser and Cloud Sync profiles already on this device keep working.',
        'Close',
        expect.anything()
      );
    });

    it('refuses to add a server on a LOCAL site', async () => {
      policyMode.set('LOCAL');
      component['serverUrl'] = 'http://server.com';

      await component['setupServerMode']();

      expect(mockSetupService.configureServerMode).not.toHaveBeenCalled();
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'This Inkweld site only allows profiles stored in this browser. Server profiles already on this device keep working.',
        'Close',
        expect.anything()
      );
    });

    it('refuses to start a new cloud connection on an ONLINE site', async () => {
      policyMode.set('ONLINE');
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);

      await component['connectCloudProvider']('dropbox');

      expect(mockCloudSyncConnect.beginAuthorization).not.toHaveBeenCalled();
      expect(mockSnackBar.open).toHaveBeenCalled();
    });

    it('refuses to finish a new cloud profile on an ONLINE site', async () => {
      policyMode.set('ONLINE');
      component['pendingCloudConnection'].set({
        provider: 'dropbox',
        accountId: 'dbid:1',
        accountLabel: 'a@example.com',
        suggestedName: 'A',
        suggestedUsername: 'a',
      });

      await component['setupCloudProfile']();
      await component['continueAsExisting']({ name: 'A', username: 'a' });

      expect(mockCloudSyncConnect.finishNewConnection).not.toHaveBeenCalled();
      expect(mockCloudSyncConnect.adoptExistingProfile).not.toHaveBeenCalled();
    });

    it('explains the restriction to someone adding a profile', async () => {
      policyMode.set('ONLINE');
      mockSetupService.isConfigured.mockReturnValue(true);
      await init();

      const note: HTMLElement = fixture.nativeElement.querySelector(
        '[data-testid="app-mode-policy-note"]'
      );
      expect(note.textContent).toContain(
        'This Inkweld site only allows server profiles.'
      );
    });

    it('shows no restriction note on first run or when nothing is restricted', async () => {
      mockSetupService.isConfigured.mockReturnValue(true);
      await init();

      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="app-mode-policy-note"]'
        )
      ).toBeNull();
    });

    describe('in an installed app with a storage of its own', () => {
      const note = (): HTMLElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="separate-app-note"]'
        );

      it('says on the first start where the projects are', async () => {
        runsApart.set(true);
        await init();
        expect(note()?.textContent).toContain(
          "This app can't use what a browser on this device has stored."
        );

        component['chooseLocalMode']();
        fixture.detectChanges();
        expect(note()).not.toBeNull();
      });

      it('says nothing once there is a profile, or in a browser', async () => {
        runsApart.set(true);
        mockSetupService.isConfigured.mockReturnValue(true);
        await init();
        expect(note()).toBeNull();

        mockSetupService.isConfigured.mockReturnValue(false);
        runsApart.set(false);
        fixture.detectChanges();
        expect(note()).toBeNull();
      });
    });

    describe('in a browser that deletes what a website stored', () => {
      const text = (selector: string): string | undefined =>
        (fixture.nativeElement as HTMLElement)
          .querySelector(selector)
          ?.textContent?.trim();
      const CARD = '[data-testid="local-mode-button"]';
      const NOTE = '[data-testid="browser-deletes-note"]';
      const WARNING = "can delete projects when you don't open Inkweld";

      beforeEach(() => {
        storagePersistence.deletesUnvisited = true;
        fixture = TestBed.createComponent(SetupComponent);
        component = fixture.componentInstance;
      });

      it('says so where a Browser profile is offered', async () => {
        await init();
        expect(text(CARD)).toContain(WARNING);
        expect(text(NOTE)).toBeUndefined();

        component['chooseLocalMode']();
        fixture.detectChanges();
        expect(text(NOTE)).toBeUndefined();
      });

      it('says so in the form where nothing else is offered', async () => {
        policyMode.set('LOCAL');
        await init();

        expect(text(NOTE)).toContain(WARNING);
      });
    });

    it('says nothing about deleting in other browsers', async () => {
      await init();

      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
        'can delete projects'
      );
    });

    it('returns to the app from the only step left once configured', async () => {
      policyMode.set('ONLINE');
      mockSetupService.isConfigured.mockReturnValue(true);
      await init();

      expect(component['showServerSetup']()).toBe(true);
      expect(component['canGoBack']()).toBe(true);
      component['goBack']();

      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
    });

    it('has no back button in the only step left on first run', async () => {
      policyMode.set('ONLINE');
      await init();

      expect(component['canGoBack']()).toBe(false);
    });

    describe('reconnecting an existing cloud profile on an ONLINE site', () => {
      const pending = {
        provider: 'dropbox' as const,
        accountId: 'dbid:1',
        accountLabel: 'a@example.com',
        suggestedName: 'A',
        suggestedUsername: 'a',
      };
      let assignSpy: ReturnType<typeof vi.fn>;
      const originalLocation = globalThis.location;

      beforeEach(() => {
        policyMode.set('ONLINE');
        mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
        mockCloudSyncConfig.availableProviders.mockReturnValue([
          'dropbox',
          'nextcloud',
        ]);
        mockStorageContext.getConfigurations.mockReturnValue([
          {
            id: 'cloud-dropbox-dbid:1',
            type: 'cloud',
            cloudProvider: 'dropbox',
            cloudAccountId: 'dbid:1',
          },
        ]);
        assignSpy = vi.fn();
        Object.defineProperty(globalThis, 'location', {
          value: { ...originalLocation, assign: assignSpy },
          writable: true,
          configurable: true,
        });
      });

      afterEach(() => {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      });

      it('opens only that provider for ?mode=cloud&provider=', async () => {
        const params: Record<string, string> = {
          mode: 'cloud',
          provider: 'dropbox',
        };
        mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
          (key: string) => params[key] ?? null
        );
        await init();

        expect(component['showCloudSetup']()).toBe(true);
        expect(component['cloudProviders']().map(p => p.id)).toEqual([
          'dropbox',
        ]);

        await component['connectCloudProvider']('dropbox');
        expect(mockCloudSyncConnect.beginAuthorization).toHaveBeenCalledWith(
          'dropbox'
        );
      });

      it('finishes as a reconnect when the account has a profile here', async () => {
        mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
          (key: string) => (key === 'cloud' ? 'dropbox' : null)
        );
        mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);
        await init();

        expect(mockCloudSyncConnect.clearPendingConnection).toHaveBeenCalled();
        expect(
          mockCloudSyncConnect.abandonPendingConnection
        ).not.toHaveBeenCalled();
        expect(component['showCloudProfileSetup']()).toBe(false);
        expect(mockSnackBar.open).toHaveBeenCalledWith(
          'Reconnected to Dropbox.',
          'Close',
          expect.anything()
        );
        expect(assignSpy).toHaveBeenCalledWith('/');
      });

      it('drops an account that has no profile here', async () => {
        mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
          (key: string) => (key === 'cloud' ? 'dropbox' : null)
        );
        mockCloudSyncConnect.getPendingConnection.mockReturnValue({
          ...pending,
          accountId: 'dbid:other',
        });
        await init();

        expect(
          mockCloudSyncConnect.abandonPendingConnection
        ).toHaveBeenCalled();
        expect(component['showCloudProfileSetup']()).toBe(false);
        expect(component['showServerSetup']()).toBe(true);
        expect(assignSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe('server URL default', () => {
    const originalApiUrl = environment.apiUrl;

    afterEach(() => {
      (environment as { apiUrl: string }).apiUrl = originalApiUrl;
    });

    it('pre-fills the server URL from the build apiUrl when set', () => {
      // Hosted builds without autoConfigure still point at their server, so
      // connecting from the setup screen is a single confirm.
      (environment as { apiUrl: string }).apiUrl = 'https://api.inkweld.test';
      const fresh = TestBed.createComponent(SetupComponent);

      expect(fresh.componentInstance['serverUrl']).toBe(
        'https://api.inkweld.test'
      );
    });

    it('uses the page origin when the build has no apiUrl', () => {
      // Production builds are served by the Inkweld server itself.
      (environment as { apiUrl: string }).apiUrl = '';
      // Other specs replace window.location and the suite runs without
      // isolation, so pin the page this test reads.
      vi.stubGlobal('location', {
        ...globalThis.location,
        protocol: 'https:',
        origin: 'https://writing.example.com',
        hostname: 'writing.example.com',
      });

      try {
        const fresh = TestBed.createComponent(SetupComponent);

        expect(fresh.componentInstance['serverUrl']).toBe(
          'https://writing.example.com'
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe('defaultServerUrl', () => {
    it('prefers the build apiUrl', () => {
      expect(
        defaultServerUrl('https://api.inkweld.test', {
          protocol: 'https:',
          origin: 'https://app.inkweld.test',
        })
      ).toBe('https://api.inkweld.test');
    });

    it('uses an http(s) page origin', () => {
      expect(
        defaultServerUrl('', {
          protocol: 'https:',
          origin: 'https://writing.example.com',
        })
      ).toBe('https://writing.example.com');
      expect(
        defaultServerUrl('', {
          protocol: 'http:',
          origin: 'http://192.168.1.20:8333',
        })
      ).toBe('http://192.168.1.20:8333');
    });

    it('keeps the path prefix the page is served under', () => {
      expect(
        defaultServerUrl(
          '',
          { protocol: 'https:', origin: 'https://ha.local:8123' },
          '/api/hassio_ingress/abc'
        )
      ).toBe('https://ha.local:8123/api/hassio_ingress/abc');
    });

    it('falls back to localhost for non-web origins', () => {
      expect(defaultServerUrl('', { protocol: 'file:', origin: 'null' })).toBe(
        'http://localhost:8333'
      );
      expect(defaultServerUrl('', undefined)).toBe('http://localhost:8333');
    });

    it('leaves the field empty for a frontend-only hosted build', () => {
      expect(
        defaultServerUrl(
          '',
          { protocol: 'https:', origin: 'https://inkweld.app' },
          '',
          true
        )
      ).toBe('');
    });

    it('still uses an explicit apiUrl on a frontend-only build', () => {
      expect(
        defaultServerUrl(
          'https://api.example.test',
          { protocol: 'https:', origin: 'https://inkweld.app' },
          '',
          true
        )
      ).toBe('https://api.example.test');
    });
  });

  describe('mode selection helpers', () => {
    it('shouldShowModeSelection should return false when mode selected', () => {
      policyMode.set('BOTH');
      component['showServerSetup'].set(true);

      expect(component['shouldShowModeSelection']()).toBe(false);
    });

    it('shouldShowModeSelection should return false when not BOTH mode', () => {
      policyMode.set('ONLINE');
      component['showServerSetup'].set(false);
      component['showLocalSetup'].set(false);

      expect(component['shouldShowModeSelection']()).toBe(false);
    });
  });

  describe('mode selection', () => {
    it('chooseServerMode should show server setup', () => {
      component['chooseServerMode']();

      expect(component['showServerSetup']()).toBe(true);
      expect(component['showLocalSetup']()).toBe(false);
    });

    it('chooseLocalMode should show local setup', () => {
      component['chooseLocalMode']();

      expect(component['showLocalSetup']()).toBe(true);
      expect(component['showServerSetup']()).toBe(false);
    });

    it('goBack should hide both setups', () => {
      component['showServerSetup'].set(true);
      component['showLocalSetup'].set(true);

      component['goBack']();

      expect(component['showServerSetup']()).toBe(false);
      expect(component['showLocalSetup']()).toBe(false);
    });

    it('offers a way back into the app once configured', () => {
      mockSetupService.isConfigured.mockReturnValue(true);

      expect(component['canGoBack']()).toBe(true);
      component['goBack']();

      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
    });

    it('shows no back button on a fresh install', () => {
      expect(component['canGoBack']()).toBe(false);
    });

    it('opens the step named by ?mode', async () => {
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
      mockCloudSyncConfig.availableProviders.mockReturnValue(['nextcloud']);
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) =>
          key === 'mode' ? 'cloud' : key === 'provider' ? 'nextcloud' : null
      );

      await init();

      expect(component['showCloudSetup']()).toBe(false);
      expect(component['showNextcloudSetup']()).toBe(true);
    });

    it('opens the server step for ?mode=server', async () => {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'mode' ? 'server' : null)
      );

      await init();

      expect(component['showServerSetup']()).toBe(true);
    });
  });

  describe('setupServerMode', () => {
    it('should show error if server URL is empty', async () => {
      component['serverUrl'] = '';

      await component['setupServerMode']();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Please enter a server URL',
        'Close',
        { duration: 3000 }
      );
      expect(mockSetupService.configureServerMode).not.toHaveBeenCalled();
    });

    it('should show error if server URL is whitespace', async () => {
      component['serverUrl'] = '   ';

      await component['setupServerMode']();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Please enter a server URL',
        'Close',
        { duration: 3000 }
      );
    });

    it('saves the server and starts the app anew, without what the last profile left open', async () => {
      component['serverUrl'] = 'http://test-server.com';

      const assign = await reloadsDuring(() => component['setupServerMode']());

      expect(mockSetupService.configureServerMode).toHaveBeenCalledWith(
        'http://test-server.com'
      );
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Server configuration saved!',
        'Close',
        { duration: 3000 }
      );
      expect(assign).toHaveBeenCalledExactlyOnceWith('/');
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });

    it('should trim server URL before configuring', async () => {
      component['serverUrl'] = '  http://test-server.com  ';

      await reloadsDuring(() => component['setupServerMode']());

      expect(mockSetupService.configureServerMode).toHaveBeenCalledWith(
        'http://test-server.com'
      );
    });

    it('should show error if server configuration fails', async () => {
      component['serverUrl'] = 'http://invalid-server.com';
      mockSetupService.configureServerMode.mockRejectedValue(
        new Error('Connection failed')
      );

      const assign = await reloadsDuring(() => component['setupServerMode']());

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Failed to connect to server. Please check the URL and try again.',
        'Close',
        { duration: 5000 }
      );
      expect(assign).not.toHaveBeenCalled();
    });
  });

  describe('setupLocalMode', () => {
    it('should use defaults when fields are whitespace', async () => {
      component['userName'] = '   ';
      component['displayName'] = '   ';

      await reloadsDuring(() => component['setupLocalMode']());

      expect(mockSetupService.configureLocalMode).toHaveBeenCalledWith({
        username: 'local',
        name: 'Local User',
      });
    });

    it('adds the Browser profile and starts the app anew, without what the last one left open', async () => {
      component['userName'] = 'testuser';
      component['displayName'] = 'Test User';

      const assign = await reloadsDuring(() => component['setupLocalMode']());

      expect(mockSetupService.configureLocalMode).toHaveBeenCalledWith({
        username: 'testuser',
        name: 'Test User',
      });
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Browser profile ready!',
        'Close',
        { duration: 3000 }
      );
      expect(assign).toHaveBeenCalledExactlyOnceWith('/');
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });

    it('should trim username and display name', async () => {
      component['userName'] = '  testuser  ';
      component['displayName'] = '  Test User  ';

      await reloadsDuring(() => component['setupLocalMode']());

      expect(mockSetupService.configureLocalMode).toHaveBeenCalledWith({
        username: 'testuser',
        name: 'Test User',
      });
    });

    it('should show error if local configuration fails', async () => {
      component['userName'] = 'testuser';
      component['displayName'] = 'Test User';
      mockSetupService.configureLocalMode.mockImplementation(() => {
        throw new Error('Configuration failed');
      });

      const assign = await reloadsDuring(() => component['setupLocalMode']());

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Could not set up your Browser profile',
        'Close',
        { duration: 3000 }
      );
      expect(assign).not.toHaveBeenCalled();
    });
  });

  describe('the username of a new profile', () => {
    const pending = {
      provider: 'dropbox' as const,
      accountId: 'dbid:1',
      accountLabel: 'anna@example.com',
      suggestedName: 'Anna Lee',
      suggestedUsername: 'anna-lee',
    };

    const byTestId = <T extends HTMLElement>(id: string): T | null =>
      (fixture.nativeElement as HTMLElement).querySelector<T>(
        `[data-testid="${id}"]`
      );

    const text = (id: string): string =>
      byTestId(id)?.textContent?.trim().replaceAll(/\s+/g, ' ') ?? '';

    async function openForm(kind: 'local' | 'cloud'): Promise<void> {
      await init();
      if (kind === 'local') {
        component['chooseLocalMode']();
      } else {
        component['pendingCloudConnection'].set(pending);
        component['showCloudProfileSetup'].set(true);
      }
      fixture.detectChanges();
    }

    function type(id: string, value: string): void {
      const input = byTestId<HTMLInputElement>(id)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    describe.each([
      ['local', 'local-username-input', 'start-local-button'],
      ['cloud', 'cloud-username-input', 'finish-cloud-setup-button'],
    ] as const)('in the %s form', (kind, field, button) => {
      it.each(['Anna Lee', 'müller', '小明', 'anna.lee', 'a/b'])(
        'refuses %j, which an address has to encode',
        async username => {
          await openForm(kind);

          type(field, username);

          expect(text('username-problem')).toContain('a to z');
          expect(byTestId<HTMLButtonElement>(button)?.disabled).toBe(true);
        }
      );

      it('refuses an address of the app', async () => {
        await openForm(kind);

        type(field, 'public');

        expect(text('username-problem')).toContain('reserved');
        expect(byTestId<HTMLButtonElement>(button)?.disabled).toBe(true);
      });

      it.each(['anna-lee', 'Anna_2', ' anna ', ''])(
        'takes %j',
        async username => {
          await openForm(kind);

          type(field, username);

          expect(byTestId('username-problem')).toBeNull();
          expect(byTestId<HTMLButtonElement>(button)?.disabled).toBe(false);
        }
      );
    });

    it('adds no profile while the username cannot be taken', async () => {
      await openForm('local');
      component['userName'] = 'Anna Lee';

      const assign = await reloadsDuring(async () => {
        component['setupLocalMode']();
        component['pendingCloudConnection'].set(pending);
        await component['setupCloudProfile']();
      });

      expect(mockSetupService.configureLocalMode).not.toHaveBeenCalled();
      expect(mockCloudSyncConnect.finishNewConnection).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    });

    it('keeps an older name when a profile moves to cloud storage', async () => {
      await openForm('cloud');
      component['userName'] = 'Anna Lee';
      component['upgradeUsername'].set('Anna Lee');
      fixture.detectChanges();

      expect(byTestId('username-problem')).toBeNull();
      expect(
        byTestId<HTMLButtonElement>('finish-cloud-setup-button')?.disabled
      ).toBe(false);
    });

    describe('when a Browser profile on this device has it', () => {
      beforeEach(() => {
        mockSetupService.isConfigured.mockReturnValue(true);
        mockStorageContext.getConfigurations.mockReturnValue([
          {
            id: 'cloud-dropbox-x',
            type: 'cloud',
            userProfile: { name: 'Jane in the cloud', username: 'jane' },
          },
          {
            id: 'local',
            type: 'local',
            userProfile: { name: 'Jane Doe', username: 'local' },
          },
          {
            id: 'local-2',
            type: 'local',
            userProfile: { name: 'Anna', username: 'Anna Lee' },
          },
        ]);
      });

      it.each([
        ['', { name: 'Jane Doe', username: 'local' }],
        ['LOCAL', { name: 'Jane Doe', username: 'local' }],
        ['anna lee', { name: 'Anna', username: 'Anna Lee' }],
      ])(
        'opens that profile for %j, with its own name',
        async (username, profile) => {
          await openForm('local');
          type('local-username-input', username);
          type('local-displayname-input', 'J. D. Black');

          expect(text('local-username-hint')).toContain(
            `already has a Browser profile with the username @${profile.username}.`
          );
          expect(text('start-local-button')).toBe('Open Browser profile');
          await reloadsDuring(() => component['setupLocalMode']());

          expect(
            mockSetupService.configureLocalMode
          ).toHaveBeenCalledExactlyOnceWith(profile);
        }
      );

      it('adds a profile for any other username', async () => {
        await openForm('local');
        type('local-username-input', 'jane');
        type('local-displayname-input', 'J. D. Black');

        expect(text('local-username-hint')).toContain("can't be changed");
        expect(text('start-local-button')).toBe('Create Browser profile');
        await reloadsDuring(() => component['setupLocalMode']());

        expect(
          mockSetupService.configureLocalMode
        ).toHaveBeenCalledExactlyOnceWith({
          name: 'J. D. Black',
          username: 'jane',
        });
      });
    });
  });

  describe('profile upgrade', () => {
    const pending = {
      provider: 'dropbox' as const,
      accountId: 'dbid:1',
      accountLabel: 'bobby@example.com',
      suggestedName: 'Bobby Quantum',
      suggestedUsername: 'bobby-quantum',
    };

    function enableDropbox(): void {
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
      mockCloudSyncConfig.availableProviders.mockReturnValue(['dropbox']);
    }

    function routeParams(params: Record<string, string>): void {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => params[key] ?? null
      );
    }

    function card(testId: string): HTMLElement | null {
      return (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${testId}"]`
      );
    }

    it('remembers the source from ?upgradeFrom and retitles the screen', async () => {
      enableDropbox();
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) =>
          key === 'upgradeFrom' ? 'local' : key === 'mode' ? 'cloud' : null
      );

      await init();

      expect(sessionStorage.getItem('inkweld-profile-upgrade-source')).toBe(
        'local'
      );
      expect(component['upgradeSourceName']()).toBe('Author A');
      expect(component['showCloudSetup']()).toBe(true);
      expect(fixture.nativeElement.textContent).toContain('Connect to sync');
    });

    it('offers only where the profile can move up to, never a new Browser profile', async () => {
      enableDropbox();
      mockSetupService.isConfigured.mockReturnValue(true);
      routeParams({ upgradeFrom: 'local' });

      await init();

      expect(component['shouldShowModeSelection']()).toBe(true);
      expect(card('cloud-mode-button')).not.toBeNull();
      expect(card('server-mode-button')).not.toBeNull();
      expect(card('local-mode-button')).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('Connect to sync');

      // Not reachable another way either
      component['chooseLocalMode']();
      expect(component['showLocalSetup']()).toBe(false);
      component['setupLocalMode']();
      expect(mockSetupService.configureLocalMode).not.toHaveBeenCalled();
    });

    it('back from the cloud step returns to the upgrade choices', async () => {
      enableDropbox();
      mockSetupService.isConfigured.mockReturnValue(true);
      routeParams({ upgradeFrom: 'local', mode: 'cloud' });
      await init();

      component['goBack']();
      fixture.detectChanges();

      expect(component['shouldShowModeSelection']()).toBe(true);
      expect(card('local-mode-button')).toBeNull();
      expect(card('server-mode-button')).not.toBeNull();
      expect(sessionStorage.getItem('inkweld-profile-upgrade-source')).toBe(
        'local'
      );
    });

    it('a server hands the move to the profile manager instead of adding an empty profile', async () => {
      enableDropbox();
      mockSetupService.isConfigured.mockReturnValue(true);
      routeParams({ upgradeFrom: 'local' });
      await init();

      component['chooseServerMode']();
      await vi.waitFor(() =>
        expect(mockDialogGateway.openProfileManagerDialog).toHaveBeenCalled()
      );

      expect(component['showServerSetup']()).toBe(false);
      expect(mockSetupService.configureServerMode).not.toHaveBeenCalled();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
      // The move starts from the profile being upgraded, named here because
      // the upgrade marker is cleared before the dialog opens
      expect(mockDialogGateway.openProfileManagerDialog).toHaveBeenCalledWith({
        view: 'add-server',
        serverUrl: component['serverUrl'],
        sourceProfileId: 'local',
      });
      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
    });

    it('with a server the only way up, opens the move straight away', async () => {
      // No cloud provider in this build: the cloud step can't open
      routeParams({ upgradeFrom: 'local', mode: 'cloud' });

      await init();
      await vi.waitFor(() =>
        expect(mockDialogGateway.openProfileManagerDialog).toHaveBeenCalled()
      );

      expect(component['showCloudSetup']()).toBe(false);
      expect(mockDialogGateway.openProfileManagerDialog).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'add-server' })
      );
    });

    it('an upgrade APP_MODE leaves nowhere to go says why and returns to the app', async () => {
      policyMode.set('LOCAL');
      routeParams({ upgradeFrom: 'local', mode: 'cloud' });

      await init();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('only allows profiles stored in this browser'),
        expect.anything(),
        expect.anything()
      );
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
      expect(mockSetupService.configureLocalMode).not.toHaveBeenCalled();
    });

    it('a visit that is not part of an upgrade forgets one left behind', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockSetupService.isConfigured.mockReturnValue(true);

      await init();

      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
      expect(component['upgradeSourceName']()).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('Add a profile');
      expect(card('local-mode-button')).not.toBeNull();
    });

    it('back from the cloud profile step keeps the upgrade going', async () => {
      enableDropbox();
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockSetupService.isConfigured.mockReturnValue(true);
      routeParams({ cloud: 'dropbox' });
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);
      await init();
      expect(component['showCloudProfileSetup']()).toBe(true);

      component['goBack']();

      expect(mockCloudSyncConnect.abandonPendingConnection).toHaveBeenCalled();
      expect(mockRouter.navigate).toHaveBeenCalledWith([], {
        replaceUrl: true,
        queryParams: { upgradeFrom: 'local' },
      });
      expect(sessionStorage.getItem('inkweld-profile-upgrade-source')).toBe(
        'local'
      );
      expect(component['shouldShowModeSelection']()).toBe(true);
      expect(component['offersBrowser']()).toBe(false);
    });

    it('keeps the author name and username when prefilling the profile step', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);

      await init();

      expect(component['displayName']).toBe('Author A');
      expect(component['userName']).toBe('authora');
    });

    it('locks the username on the profile step so the same author moves', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);

      await init();

      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector<HTMLInputElement>(
        '[data-testid="cloud-username-input"]'
      );
      expect(input?.value).toBe('authora');
      expect(input?.readOnly).toBe(true);
      expect(
        el.querySelector('[data-testid="cloud-username-hint"]')?.textContent
      ).toContain('Kept from Author A');
    });

    it('offers the account name instead of the Browser placeholder name', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockStorageContext.getConfigById.mockReturnValue({
        id: 'local',
        type: 'local',
        userProfile: { name: 'Local User', username: 'local' },
      });
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);

      await init();

      expect(component['displayName']).toBe('Bobby Quantum');
      expect(component['userName']).toBe('local');
      expect(component['upgradeUsername']()).toBe('local');
    });

    it('keeps the source username even if the field was edited', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      const originalLocation = globalThis.location;
      Object.defineProperty(globalThis, 'location', {
        value: { assign: vi.fn() },
        writable: true,
        configurable: true,
      });
      component['pendingCloudConnection'].set(pending);
      component['upgradeUsername'].set('authora');
      component['displayName'] = 'Author A';
      component['userName'] = 'someone-else';

      try {
        await component['setupCloudProfile']();
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockCloudSyncConnect.registerAuthor).toHaveBeenCalledWith(
        pending,
        { username: 'authora', name: 'Author A' }
      );
      expect(mockProfileManager.upgradeInto).toHaveBeenCalledWith(
        'local',
        'cloud-dropbox-x',
        'authora',
        [],
        expect.any(Function)
      );
    });

    it('a plain cloud add leaves the username editable', async () => {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);

      await init();

      const input = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLInputElement>('[data-testid="cloud-username-input"]');
      expect(component['upgradeUsername']()).toBeNull();
      expect(input?.value).toBe('bobby-quantum');
      expect(input?.readOnly).toBe(false);
    });

    it('copies the source profile into the new cloud profile and reloads', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      component['pendingCloudConnection'].set(pending);
      component['displayName'] = 'Author A';
      component['userName'] = 'authora';

      try {
        await component['setupCloudProfile']();
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockProfileManager.upgradeInto).toHaveBeenCalledWith(
        'local',
        'cloud-dropbox-x',
        'authora',
        [],
        expect.any(Function)
      );
      expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledWith(
        pending,
        { username: 'authora', name: 'Author A' }
      );
      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
      // The Browser profile is the writer's to remove, once all has arrived
      expect(mockProfileManager.disconnect).not.toHaveBeenCalled();
      // The next page says so: a message here would be gone at once
      expect(mockSnackBar.open).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith('/');
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });

    it('continues as an existing author and reloads', async () => {
      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      component['pendingCloudConnection'].set({
        ...pending,
        existingProfiles: [{ name: 'Bee', username: 'bee', slugs: [] }],
      });

      try {
        await component['continueAsExisting']({ name: 'Bee', username: 'bee' });
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'dbid:1' }),
        { name: 'Bee', username: 'bee' }
      );
      expect(mockProfileManager.upgradeInto).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('upgrading into an author that already exists asks to rename clashing projects', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'authora', slug: 'novel', title: 'Novel' },
        { username: 'authora', slug: 'fresh', title: 'Fresh' },
      ]);
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue({
        ...pending,
        existingProfiles: [
          {
            name: 'Author A',
            username: 'AuthorA',
            slugs: ['novel', 'novel-2'],
          },
        ],
      });

      await init();

      expect(component['showCloudClash']()).toBe(true);
      expect(component['clashes']()).toEqual([
        { slug: 'novel', title: 'Novel', newSlug: 'novel-3' },
      ]);
      expect(component['clashesResolved']()).toBe(true);

      component['setClashSlug']('novel', 'novel-2');
      expect(component['clashesResolved']()).toBe(false);
      component['setClashSlug']('novel', 'my-novel');
      expect(component['clashesResolved']()).toBe(true);

      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      try {
        await component['confirmClashes']();
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledWith(
        expect.anything(),
        { name: 'Author A', username: 'AuthorA' }
      );
      expect(mockProfileManager.upgradeInto).toHaveBeenCalledWith(
        'local',
        'cloud-dropbox-x',
        'AuthorA',
        [{ oldSlug: 'novel', newSlug: 'my-novel' }],
        expect.any(Function)
      );
      expect(assign).toHaveBeenCalledWith('/');
    });

    describe('into an account it was copied to before', () => {
      const author = { name: 'Author A', username: 'authora' };

      async function connectAgain(migratedToId: string): Promise<void> {
        sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
        mockStorageContext.getConfigById.mockReturnValue({
          id: 'local',
          type: 'local',
          userProfile: author,
          migratedTo: {
            configId: migratedToId,
            projectCount: 1,
            at: '2026-12-01T12:00:00.000Z',
          },
        });
        mockStorageContext.listProjectsForContext.mockReturnValue([
          { username: 'authora', slug: 'novel', title: 'Novel' },
        ]);
        routeParams({ cloud: 'dropbox' });
        mockCloudSyncConnect.getPendingConnection.mockReturnValue({
          ...pending,
          existingProfiles: [{ ...author, slugs: ['novel'] }],
        });
        await init();
        await fixture.whenStable();
      }

      it('offers the projects that are there first, and copies nothing', async () => {
        await connectAgain(buildCloudConfigId('dropbox', 'dbid:1'));
        expect(component['showCloudClash']()).toBe(false);
        expect(card('cloud-copied-before')?.textContent).toContain(
          new Date('2026-12-01T12:00:00.000Z').toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        );

        const originalLocation = globalThis.location;
        const assign = vi.fn();
        Object.defineProperty(globalThis, 'location', {
          value: { assign },
          writable: true,
          configurable: true,
        });
        try {
          card('cloud-get-current')!.click();
          await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
        } finally {
          Object.defineProperty(globalThis, 'location', {
            value: originalLocation,
            writable: true,
            configurable: true,
          });
        }

        expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledWith(
          expect.anything(),
          author
        );
        expect(mockProfileManager.upgradeInto).not.toHaveBeenCalled();
      });

      it('copies the old ones once more on request', async () => {
        await connectAgain(buildCloudConfigId('dropbox', 'dbid:1', 'authora'));
        card('cloud-copy-again')!.click();
        await fixture.whenStable();

        expect(card('cloud-copied-before')).toBeNull();
        expect(component['clashes']()).toEqual([
          { slug: 'novel', title: 'Novel', newSlug: 'novel-2' },
        ]);
      });

      it('does not ask when it was copied to another account', async () => {
        await connectAgain(buildCloudConfigId('dropbox', 'dbid:2'));
        expect(card('cloud-copied-before')).toBeNull();
        expect(component['showCloudClash']()).toBe(true);
      });
    });

    it('a rename may not take the address of another source project', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'authora', slug: 'novel', title: 'Novel' },
        { username: 'authora', slug: 'fresh', title: 'Fresh' },
      ]);
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue({
        ...pending,
        existingProfiles: [
          { name: 'Author A', username: 'authora', slugs: ['novel'] },
        ],
      });

      await init();

      component['setClashSlug']('novel', 'fresh');
      expect(component['clashesResolved']()).toBe(false);
      component['setClashSlug']('novel', 'novel-old');
      expect(component['clashesResolved']()).toBe(true);
    });

    /** Come back from Dropbox while moving the Browser profile */
    async function returnFromDropbox(
      existingProfiles?: { name: string; username: string; slugs: string[] }[]
    ): Promise<void> {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      enableDropbox();
      mockSetupService.isConfigured.mockReturnValue(true);
      routeParams({ cloud: 'dropbox' });
      mockCloudSyncConnect.getPendingConnection.mockReturnValue({
        ...pending,
        existingProfiles,
      });
      await init();
    }

    it('says that nothing was moved when copying fails, and can try again', async () => {
      await returnFromDropbox();
      mockProfileManager.upgradeInto.mockRejectedValueOnce(new Error('idb'));

      await component['setupCloudProfile']();

      expect(sessionStorage.getItem('inkweld-profile-upgrade-source')).toBe(
        'local'
      );
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('Everything is still in the Browser profile.'),
        'Close',
        expect.anything()
      );
      expect(component['showCloudProfileSetup']()).toBe(true);

      const assign = await reloadsDuring(() =>
        component['setupCloudProfile']()
      );
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('names a full storage as the reason', async () => {
      await returnFromDropbox();
      mockProfileManager.upgradeInto.mockRejectedValue(
        new DOMException('', 'QuotaExceededError')
      );

      await component['setupCloudProfile']();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('enough storage'),
        'Close',
        expect.anything()
      );
    });

    it('moves on without a question, and leaves a step for the next try', async () => {
      mockProfileManager.upgradeInto.mockRejectedValue(new Error('idb'));

      await returnFromDropbox([
        { name: 'Author A.', username: 'AuthorA', slugs: ['other'] },
      ]);
      await vi.waitFor(() => expect(mockSnackBar.open).toHaveBeenCalled());

      expect(component['showCloudProfileSetup']()).toBe(true);
      mockCloudSyncConnect.registerAuthor.mockClear();
      await fixture.whenStable();
      card('finish-cloud-setup-button')?.click();
      expect(mockCloudSyncConnect.registerAuthor).toHaveBeenCalledWith(
        expect.anything(),
        { name: 'Author A.', username: 'AuthorA' }
      );
      await vi.waitFor(() =>
        expect(mockSnackBar.open).toHaveBeenCalledTimes(2)
      );
    });

    it('forgets the new addresses when another account is connected', async () => {
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'authora', slug: 'novel', title: 'Novel' },
      ]);
      await returnFromDropbox([
        { name: 'Author A', username: 'authora', slugs: ['novel'] },
      ]);
      expect(component['showCloudClash']()).toBe(true);

      component['goBack']();
      component['pendingCloudConnection'].set(pending);
      await reloadsDuring(() => component['setupCloudProfile']());

      expect(mockProfileManager.upgradeInto.mock.calls[0][3]).toEqual([]);
    });

    it('shows nothing to press while the projects are copied', async () => {
      mockProfileManager.upgradeInto.mockReturnValue(new Promise(() => {}));

      await returnFromDropbox([
        { name: 'Author A', username: 'authora', slugs: [] },
      ]);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain(
        'Copying your projects into Dropbox.'
      );
      expect(card('setup-options')).toBeNull();
      expect(card('back-button')).toBeNull();
    });

    const linkedProfile = {
      id: 'cloud-dropbox-x',
      type: 'cloud',
      cloudProvider: 'dropbox',
      cloudAccountId: 'dbid:1',
      userProfile: { name: 'Author A', username: 'AuthorA' },
    };

    it('refuses to move into a profile this device has already', async () => {
      mockStorageContext.getConfigurations.mockReturnValue([linkedProfile]);
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'authora', slug: 'novel', title: 'Novel' },
      ]);

      await returnFromDropbox([
        { name: 'Author A', username: 'authora', slugs: ['novel'] },
      ]);

      // Before it asks for new addresses, which wouldn't help
      expect(component['showCloudClash']()).toBe(false);
      expect(card('cloud-refusal')?.textContent).toContain(
        'already has a Dropbox profile of the same author'
      );
      expect(mockCloudSyncConnect.registerAuthor).not.toHaveBeenCalled();
      expect(mockProfileManager.upgradeInto).not.toHaveBeenCalled();

      card('refusal-manage-profiles-button')?.click();
      await vi.waitFor(() =>
        expect(mockDialogGateway.openProfileManagerDialog).toHaveBeenCalled()
      );
      expect(mockCloudSyncConnect.abandonPendingConnection).toHaveBeenCalled();
      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
    });

    it('back from the refusal returns to the upgrade choices', async () => {
      await returnFromDropbox();
      component['upgradeRefusal'].set('linked');
      component['showCloudProfileSetup'].set(false);

      component['goBack']();

      expect(component['shouldShowModeSelection']()).toBe(true);
      expect(component['upgradeRefusal']()).toBeNull();
      expect(sessionStorage.getItem('inkweld-profile-upgrade-source')).toBe(
        'local'
      );
    });

    it('does not mix the projects with what an earlier profile left behind', async () => {
      await returnFromDropbox();
      mockProfileManager.upgradeInto.mockRejectedValue(
        new ProfileNotEmptyError('cloud-dropbox-x')
      );

      await component['setupCloudProfile']();
      fixture.detectChanges();

      expect(card('cloud-refusal')?.textContent).toContain(
        'still holds data of an earlier Dropbox profile'
      );
      expect(card('finish-cloud-setup-button')).toBeNull();
    });

    it('refuses as well when another window added that profile meanwhile', async () => {
      await returnFromDropbox();
      mockStorageContext.getConfigurations.mockReturnValue([linkedProfile]);
      mockProfileManager.upgradeInto.mockRejectedValue(
        new ProfileNotEmptyError('cloud-dropbox-x')
      );

      await component['setupCloudProfile']();
      fixture.detectChanges();

      expect(card('cloud-refusal')?.textContent).toContain(
        'already has a Dropbox profile of the same author'
      );
    });

    it('asks for a new address that another device took meanwhile', async () => {
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'authora', slug: 'novel', title: 'Novel' },
      ]);
      await returnFromDropbox();
      mockCloudSyncConnect.registerAuthor.mockResolvedValue(['Novel']);

      await component['setupCloudProfile']();

      expect(mockProfileManager.upgradeInto).not.toHaveBeenCalled();
      expect(component['showCloudClash']()).toBe(true);
      expect(component['showCloudProfileSetup']()).toBe(false);

      await reloadsDuring(() => component['confirmClashes']());
      expect(mockProfileManager.upgradeInto).toHaveBeenCalledWith(
        'local',
        'cloud-dropbox-x',
        'authora',
        [{ oldSlug: 'novel', newSlug: 'novel-2' }],
        expect.any(Function)
      );
    });

    it('checks the address of every project, whoever it belongs to here', async () => {
      mockStorageContext.listProjectsForContext.mockReturnValue([
        { username: 'someone', slug: 'novel', title: 'Novel' },
      ]);

      await returnFromDropbox([
        { name: 'Author A', username: 'authora', slugs: ['novel'] },
      ]);

      expect(component['clashes']()).toHaveLength(1);
    });

    it('adds no profile once the page was left or another window was faster', async () => {
      await returnFromDropbox();
      await reloadsDuring(() => component['setupCloudProfile']());
      const addProfile = mockProfileManager.upgradeInto.mock
        .calls[0][4] as () => void;
      mockCloudSyncConnect.adoptExistingProfile.mockClear();

      mockStorageContext.resolveCloudConfigId.mockReturnValueOnce('other-id');
      expect(addProfile).toThrow();
      // This window learns of the other one's profile by looking once more
      mockStorageContext.reloadConfig.mockImplementationOnce(() => {
        mockStorageContext.getConfigById.mockReturnValueOnce({ id: 'same-id' });
      });
      expect(addProfile).toThrow();
      expect(addProfile).not.toThrow();
      expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledOnce();

      fixture.destroy();
      expect(addProfile).toThrow();
      expect(mockCloudSyncConnect.adoptExistingProfile).toHaveBeenCalledOnce();
    });

    it('a plain add never takes over an interrupted move', async () => {
      component['pendingCloudConnection'].set(pending);

      await reloadsDuring(() => component['setupCloudProfile']());

      expect(
        mockStorageContext.discardUnfinishedCopy
      ).toHaveBeenCalledExactlyOnceWith('cloud-dropbox-x');
      expect(mockStorageContext.discardUnfinishedCopy).toHaveBeenCalledBefore(
        mockCloudSyncConnect.finishNewConnection as ReturnType<typeof vi.fn>
      );
    });

    it('upgrading into an account without this author goes to the profile form', async () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue({
        ...pending,
        existingProfiles: [{ name: 'Bee', username: 'bee', slugs: [] }],
      });

      await init();

      expect(component['showCloudProfileSetup']()).toBe(true);
      expect(component['showCloudChooseProfile']()).toBe(false);
      expect(component['userName']).toBe('authora');
    });

    it('a plain add into an account with authors shows the chooser', async () => {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue({
        ...pending,
        existingProfiles: [{ name: 'Bee', username: 'bee', slugs: [] }],
      });

      await init();

      expect(component['showCloudChooseProfile']()).toBe(true);
      component['addNewCloudProfile']();
      expect(component['showCloudChooseProfile']()).toBe(false);
      expect(component['showCloudProfileSetup']()).toBe(true);
      expect(component['userName']).toBe('bobby-quantum');
    });

    it('abandoning the welcome screen forgets the pending upgrade', () => {
      sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
      mockSetupService.isConfigured.mockReturnValue(true);

      component['goBack']();

      expect(
        sessionStorage.getItem('inkweld-profile-upgrade-source')
      ).toBeNull();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
    });
  });

  describe('cloud sync', () => {
    const pending = {
      provider: 'dropbox' as const,
      accountId: 'dbid:1',
      accountLabel: 'bobby@example.com',
      suggestedName: 'Bobby Quantum',
      suggestedUsername: 'bobby-quantum',
    };

    function enableDropbox(): void {
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
      mockCloudSyncConfig.availableProviders.mockReturnValue(['dropbox']);
    }

    it('hides the cloud option when no provider is configured', async () => {
      await init();

      expect(component['canUseCloudMode']()).toBe(false);
      expect(
        fixture.nativeElement.querySelector('[data-testid="cloud-mode-button"]')
      ).toBeNull();
    });

    it('renders Browser, Cloud Sync, Realtime in that order when available', async () => {
      enableDropbox();
      await init();

      const ids = Array.from(
        fixture.nativeElement.querySelectorAll(
          '.setup-options button.option-card'
        ) as NodeListOf<HTMLElement>
      ).map(b => b.getAttribute('data-testid'));
      expect(ids).toEqual([
        'local-mode-button',
        'cloud-mode-button',
        'server-mode-button',
      ]);
    });

    it('still offers a choice on a LOCAL-only server when cloud sync exists', async () => {
      enableDropbox();
      policyMode.set('LOCAL');

      await init();

      expect(component['showLocalSetup']()).toBe(false);
      expect(component['shouldShowModeSelection']()).toBe(true);
      expect(component['canUseServerMode']()).toBe(false);
    });

    it('shows the provider picker even when only one provider is available', async () => {
      enableDropbox();

      component['chooseCloudMode']();
      await init();

      expect(component['showCloudSetup']()).toBe(true);
      expect(mockCloudSyncConnect.beginAuthorization).not.toHaveBeenCalled();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="cloud-provider-dropbox"]'
        )
      ).not.toBeNull();
    });

    it('shows the provider picker when several providers are available', () => {
      mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
      mockCloudSyncConfig.availableProviders.mockReturnValue([
        'dropbox',
        'google-drive',
      ]);

      component['chooseCloudMode']();

      expect(component['showCloudSetup']()).toBe(true);
      expect(mockCloudSyncConnect.beginAuthorization).not.toHaveBeenCalled();
      expect(component['cloudProviders']().map(p => p.id)).toEqual([
        'dropbox',
        'google-drive',
      ]);
    });

    it('reports an error and re-enables the UI when authorization cannot start', async () => {
      enableDropbox();
      mockCloudSyncConnect.beginAuthorization.mockRejectedValue(
        new Error('Dropbox is not configured for this build')
      );

      await component['connectCloudProvider']('dropbox');

      expect(component['isConnectingCloud']()).toBe(false);
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Dropbox is not configured for this build',
        'Close',
        expect.anything()
      );
    });

    describe('nextcloud', () => {
      const ncPending = {
        provider: 'nextcloud' as const,
        accountId: 'https://cloud.example.com#bob',
        accountLabel: 'bob on cloud.example.com',
        suggestedName: 'bob',
        suggestedUsername: 'bob',
      };

      function enableNextcloud(): void {
        mockCloudSyncConfig.isCloudSyncAvailable.mockReturnValue(true);
        mockCloudSyncConfig.availableProviders.mockReturnValue([
          'dropbox',
          'nextcloud',
        ]);
      }

      it('opens the address form instead of redirecting', async () => {
        enableNextcloud();
        component['chooseCloudMode']();

        await component['connectCloudProvider']('nextcloud');
        await init();

        expect(mockCloudSyncConnect.beginAuthorization).not.toHaveBeenCalled();
        expect(component['showNextcloudSetup']()).toBe(true);
        expect(component['showCloudSetup']()).toBe(false);
        expect(component['canGoBack']()).toBe(true);
        const form = fixture.nativeElement.querySelector(
          '[data-testid="nextcloud-form"]'
        );
        expect(form).not.toBeNull();
        expect(
          fixture.nativeElement
            .querySelector('[data-testid="nextcloud-guide-link"]')
            .getAttribute('href')
        ).toContain('/user-guide/getting-started/nextcloud-sync');
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="connect-nextcloud-button"]'
          ).disabled
        ).toBe(true);
      });

      it('goes back to the provider list from the address form', () => {
        enableNextcloud();
        component['showNextcloudSetup'].set(true);

        component['goBack']();

        expect(component['showNextcloudSetup']()).toBe(false);
        expect(component['showCloudSetup']()).toBe(true);
      });

      it('offers the existing authors when the folder already has a manifest', async () => {
        mockCloudSyncConnect.connectNextcloud.mockResolvedValue({
          kind: 'choose-profile',
          pending: {
            ...ncPending,
            existingProfiles: [{ name: 'Bob', username: 'bob', slugs: ['a'] }],
          },
        });
        component['nextcloudUrl'] = 'cloud.example.com';
        component['nextcloudUser'] = 'bob';
        component['nextcloudAppPassword'] = 'pw';

        await component['connectNextcloud']();
        await init();

        expect(component['showCloudChooseProfile']()).toBe(true);
        expect(component['showCloudProfileSetup']()).toBe(false);
        expect(mockRouter.navigate).not.toHaveBeenCalled();
        expect(component['nextcloudAppPassword']).toBe('');
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="cloud-continue-bob"]'
          )
        ).not.toBeNull();
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="cloud-add-new-profile"]'
          )
        ).not.toBeNull();
      });

      it('moves to the profile step for an empty folder', async () => {
        mockCloudSyncConnect.connectNextcloud.mockResolvedValue({
          kind: 'needs-profile',
          pending: ncPending,
        });
        component['showNextcloudSetup'].set(true);
        component['nextcloudUrl'] = 'https://cloud.example.com';
        component['nextcloudUser'] = 'bob';
        component['nextcloudAppPassword'] = 'pw';

        await component['connectNextcloud']();

        expect(component['showNextcloudSetup']()).toBe(false);
        expect(component['showCloudProfileSetup']()).toBe(true);
        expect(component['pendingCloudConnection']()).toEqual(ncPending);
        expect(component['displayName']).toBe('bob');
        expect(component['userName']).toBe('bob');
        expect(component['pendingProviderName']()).toBe('Nextcloud');
        expect(mockRouter.navigate).not.toHaveBeenCalled();
      });

      it('moves the projects right away when there is nothing to ask', async () => {
        sessionStorage.setItem('inkweld-profile-upgrade-source', 'local');
        mockCloudSyncConnect.connectNextcloud.mockResolvedValue({
          kind: 'choose-profile',
          pending: {
            ...ncPending,
            existingProfiles: [
              { name: 'Author A', username: 'authora', slugs: ['other'] },
            ],
          },
        });
        // Never ends: what follows it reloads the page
        mockProfileManager.upgradeInto.mockReturnValue(new Promise(() => {}));
        component['showNextcloudSetup'].set(true);

        await component['connectNextcloud']();

        await vi.waitFor(() =>
          expect(mockProfileManager.upgradeInto).toHaveBeenCalled()
        );
      });

      it('shows the connect error and stays on the form', async () => {
        mockCloudSyncConnect.connectNextcloud.mockRejectedValue(
          new Error('Could not reach cloud.example.com.')
        );
        component['showNextcloudSetup'].set(true);
        component['nextcloudUrl'] = 'https://cloud.example.com';
        component['nextcloudUser'] = 'bob';
        component['nextcloudAppPassword'] = 'pw';

        await component['connectNextcloud']();

        expect(mockSnackBar.open).toHaveBeenCalledWith(
          'Could not reach cloud.example.com.',
          'Close',
          expect.anything()
        );
        expect(component['showNextcloudSetup']()).toBe(true);
        expect(component['isConnectingCloud']()).toBe(false);
      });
    });

    it('opens the profile step when returning from the provider', async () => {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );
      mockCloudSyncConnect.getPendingConnection.mockReturnValue(pending);

      await init();

      expect(component['showCloudProfileSetup']()).toBe(true);
      expect(component['shouldShowModeSelection']()).toBe(false);
      expect(component['displayName']).toBe('Bobby Quantum');
      expect(component['userName']).toBe('bobby-quantum');
      expect(component['pendingProviderName']()).toBe('Dropbox');
    });

    it('ignores a stale ?cloud param when no connection is pending', async () => {
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation(
        (key: string) => (key === 'cloud' ? 'dropbox' : null)
      );

      await init();

      expect(component['showCloudProfileSetup']()).toBe(false);
      expect(component['configLoading']()).toBe(false);
    });

    it('finishes the connection with the entered profile and reloads', async () => {
      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      component['pendingCloudConnection'].set(pending);
      component['showCloudProfileSetup'].set(true);
      component['displayName'] = '  Bobby  ';
      component['userName'] = ' bobby ';

      try {
        await component['setupCloudProfile']();
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockCloudSyncConnect.finishNewConnection).toHaveBeenCalledWith(
        pending,
        { username: 'bobby', name: 'Bobby' }
      );
      // A reload starts the sync engine, which the OAuth callback skipped
      expect(assign).toHaveBeenCalledWith('/');
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });

    it('falls back to the suggested profile when fields are blank', async () => {
      const originalLocation = globalThis.location;
      Object.defineProperty(globalThis, 'location', {
        value: { assign: vi.fn() },
        writable: true,
        configurable: true,
      });
      component['pendingCloudConnection'].set(pending);
      component['displayName'] = '';
      component['userName'] = '';

      try {
        await component['setupCloudProfile']();
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(mockCloudSyncConnect.finishNewConnection).toHaveBeenCalledWith(
        pending,
        { username: 'bobby-quantum', name: 'Bobby Quantum' }
      );
    });

    it('shows an error and stays on the step when finishing fails', async () => {
      component['pendingCloudConnection'].set(pending);
      component['showCloudProfileSetup'].set(true);
      mockCloudSyncConnect.finishNewConnection.mockRejectedValue(
        new Error('boom')
      );

      await component['setupCloudProfile']();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Failed to set up Dropbox sync. Please try again.',
        'Close',
        expect.anything()
      );
      expect(mockRouter.navigate).not.toHaveBeenCalled();
      expect(component['showCloudProfileSetup']()).toBe(true);
    });

    it('returns to the mode picker when the pending connection has expired', async () => {
      component['pendingCloudConnection'].set(null);
      component['showCloudProfileSetup'].set(true);

      await component['setupCloudProfile']();

      expect(mockCloudSyncConnect.finishNewConnection).not.toHaveBeenCalled();
      expect(component['showCloudProfileSetup']()).toBe(false);
      expect(mockSnackBar.open).toHaveBeenCalled();
    });

    it('goBack from the profile step abandons the pending connection', () => {
      component['pendingCloudConnection'].set(pending);
      component['showCloudProfileSetup'].set(true);

      component['goBack']();

      expect(mockCloudSyncConnect.abandonPendingConnection).toHaveBeenCalled();
      expect(component['pendingCloudConnection']()).toBeNull();
      expect(component['showCloudProfileSetup']()).toBe(false);
      expect(mockRouter.navigate).toHaveBeenCalledWith([], {
        replaceUrl: true,
        queryParams: {},
      });
    });
  });
});
