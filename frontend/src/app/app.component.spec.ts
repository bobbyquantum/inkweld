import { Location } from '@angular/common';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatToolbarModule } from '@angular/material/toolbar';
import { By } from '@angular/platform-browser';
import { type Event, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { Configuration, type Project, UsersService } from '@inkweld/index';
import { PolicyAcceptanceService } from '@services/auth/policy-acceptance.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { BackgroundService } from '@services/core/background.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { GlobalCommandsService } from '@services/core/global-commands.service';
import { GlobalShortcutService } from '@services/core/global-shortcut.service';
import { LoadFailureService } from '@services/core/load-failure.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { TooltipGesturesService } from '@services/core/tooltip-gestures.service';
import { UpdateService } from '@services/core/update.service';
import { WhatsNewService } from '@services/core/whats-new.service';
import { LocalProjectService } from '@services/local/local-project.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { AiPreferenceSyncService } from '@services/user/ai-preference-sync.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { WebMcpService } from '@services/webmcp/webmcp.service';
import { takeReturnUrl } from '@utils/return-url';
import { Subject } from 'rxjs';
import { type Mock, type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../testing/transloco-test-provider';
import { userServiceMock } from '../testing/user-api.mock';
import { ThemeService } from '../themes/theme.service';
import { AppComponent } from './app.component';

class TestError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = 'TestError';
  }
}

describe('AppComponent', () => {
  let httpTestingController: HttpTestingController;
  let routerEvents: Subject<Event>;
  let unifiedUserService: MockedObject<UnifiedUserService>;
  let setupService: MockedObject<SetupService>;
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  let errorSignal: any;
  let initializedSignal: any;
  let currentUserSignal: any;
  let isAuthenticatedSignal: any;
  let backgroundService: { initialize: Mock; setSurface: Mock };

  beforeEach(async () => {
    routerEvents = new Subject<Event>();

    errorSignal = signal(null);
    initializedSignal = signal(true);
    currentUserSignal = signal({ name: 'anonymous', username: 'anonymous' });
    isAuthenticatedSignal = signal(false);
    backgroundService = { initialize: vi.fn(), setSurface: vi.fn() };

    unifiedUserService = {
      error: errorSignal,
      initialized: initializedSignal,
      currentUser: currentUserSignal,
      isAuthenticated: isAuthenticatedSignal,
      logout: vi.fn().mockResolvedValue(undefined),
      initialize: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<UnifiedUserService>;

    setupService = {
      checkConfiguration: vi.fn().mockReturnValue(true),
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as MockedObject<SetupService>;

    await TestBed.configureTestingModule({
      imports: [
        AppComponent,
        MatProgressSpinnerModule,
        MatToolbarModule,
        MatButtonModule,
        translocoTestProvider(),
      ],
      providers: [
        {
          provide: CloudSyncEngineService,
          useValue: {
            status: () => 'disabled',
            initialize: () => undefined,
            syncNow: () => Promise.resolve(),
          },
        },
        provideZonelessChangeDetection(),
        provideHttpClientTesting(),
        { provide: UsersService, useValue: userServiceMock },
        { provide: UnifiedUserService, useValue: unifiedUserService },
        { provide: SetupService, useValue: setupService },
        { provide: BackgroundService, useValue: backgroundService },
        { provide: PolicyAcceptanceService, useValue: { start: vi.fn() } },
        { provide: WebMcpService, useValue: { start: vi.fn() } },
        { provide: AiPreferenceSyncService, useValue: { start: vi.fn() } },
        { provide: GlobalCommandsService, useValue: { register: vi.fn() } },
        { provide: GlobalShortcutService, useValue: { start: vi.fn() } },
        {
          provide: Configuration,
          useValue: {},
        },
        {
          provide: ThemeService,
          useValue: {
            initTheme: vi.fn(),
          },
        },
        {
          provide: UpdateService,
          useValue: {
            initialize: vi.fn(),
            download: () => null,
            ready: () => null,
          },
        },
        {
          provide: WhatsNewService,
          useValue: { initialize: vi.fn() },
        },
        { provide: TooltipGesturesService, useValue: { start: vi.fn() } },
        {
          provide: LoadFailureService,
          useValue: { initialize: vi.fn() },
        },
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: false,
            versionUpdates: new Subject(),
          },
        },
        {
          provide: Router,
          useValue: {
            events: routerEvents.asObservable(),
            navigate: vi.fn().mockResolvedValue(true),
            url: '/',
          },
        },
      ],
    }).compileComponents();

    httpTestingController = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    httpTestingController?.verify();
  });

  it('switches the background surface with authentication state', async () => {
    expect(backgroundService.initialize).toHaveBeenCalled();
    expect(backgroundService.setSurface).toHaveBeenLastCalledWith('login');

    isAuthenticatedSignal.set(true);
    await fixture.whenStable();
    expect(backgroundService.setSurface).toHaveBeenLastCalledWith('app');

    isAuthenticatedSignal.set(false);
    await fixture.whenStable();
    expect(backgroundService.setSurface).toHaveBeenLastCalledWith('login');
  });

  it('should initialize theme on init', () => {
    const themeService = TestBed.inject(ThemeService);
    component.ngOnInit();
    expect(themeService.initTheme).toHaveBeenCalled();
  });

  it('should register the global commands and start their shortcuts on init', () => {
    expect(TestBed.inject(GlobalCommandsService).register).toHaveBeenCalled();
    expect(TestBed.inject(GlobalShortcutService).start).toHaveBeenCalled();
  });

  it("should announce what's new on init", () => {
    expect(TestBed.inject(WhatsNewService).initialize).toHaveBeenCalled();
  });

  it('should watch for pages that cannot be loaded from the start', () => {
    expect(TestBed.inject(LoadFailureService).initialize).toHaveBeenCalled();
  });

  it('should let fingers scroll from what has a tooltip', () => {
    expect(TestBed.inject(TooltipGesturesService).start).toHaveBeenCalled();
  });

  it('should have a router outlet', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
  });

  it('skip link moves focus to the main landmark', () => {
    const main = document.createElement('main');
    document.body.appendChild(main);
    try {
      const link: HTMLAnchorElement =
        fixture.nativeElement.querySelector('.skip-link');
      expect(link.textContent?.trim()).toBe('Skip to content');

      const event = new MouseEvent('click', { cancelable: true });
      link.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(main.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(main);
    } finally {
      main.remove();
    }
  });

  describe('Authentication Error Bar', () => {
    it('should not show error bar when no session expired error', () => {
      const toolbar = fixture.debugElement.query(By.css('.auth-error-bar'));
      expect(toolbar).toBeFalsy();
    });

    it('should not show error bar when session expired but user was never initialized', () => {
      // Set initialized to false to simulate a user who was never authenticated
      initializedSignal.set(false);
      errorSignal.set(new TestError('SESSION_EXPIRED', 'Session expired'));
      fixture.detectChanges();

      const toolbar = fixture.debugElement.query(By.css('.auth-error-bar'));
      expect(toolbar).toBeFalsy();
    });

    it('should show error bar when user had real session then got session expired', () => {
      // First set a real user to simulate previous authentication
      currentUserSignal.set({ name: 'John Doe', username: 'john' });
      fixture.detectChanges();

      // Then simulate session expiration with anonymous user
      currentUserSignal.set({ name: 'anonymous', username: 'anonymous' });
      errorSignal.set(new TestError('SESSION_EXPIRED', 'Session expired'));
      fixture.detectChanges();

      const toolbar = fixture.debugElement.query(By.css('.auth-error-bar'));
      expect(toolbar).toBeTruthy();
    });

    it('should not show error bar when in offline mode', () => {
      // First set a real user to simulate previous authentication
      currentUserSignal.set({ name: 'John Doe', username: 'john' });
      fixture.detectChanges();

      errorSignal.set(new TestError('SESSION_EXPIRED', 'Session expired'));
      (
        component as AppComponent & { handleContinueOffline: () => void }
      ).handleContinueOffline();
      fixture.detectChanges();

      const toolbar = fixture.debugElement.query(By.css('.auth-error-bar'));
      expect(toolbar).toBeFalsy();
    });

    it('should log out and leave offline mode on re-authentication', async () => {
      (component as any).offlineMode.set(true);

      await (
        component as AppComponent & {
          handleReAuthenticate: () => Promise<void>;
        }
      ).handleReAuthenticate();

      expect(unifiedUserService.logout).toHaveBeenCalled();
      expect((component as any).offlineMode()).toBe(false);
    });

    it('should offer to re-authenticate or continue offline when the session expired', () => {
      // First set a real user to simulate previous authentication
      currentUserSignal.set({ name: 'John Doe', username: 'john' });
      fixture.detectChanges();

      errorSignal.set(new TestError('SESSION_EXPIRED', 'Session expired'));
      fixture.detectChanges();

      const buttons = fixture.debugElement.queryAll(By.css('button'));
      expect(buttons[0]?.nativeElement.textContent.trim()).toBe(
        'Re-authenticate'
      );
      expect(buttons[1]?.nativeElement.textContent.trim()).toBe(
        'Continue Offline'
      );
    });
  });

  describe('when another window moved the projects of this profile', () => {
    async function moveElsewhere(
      answer: boolean,
      to = { configId: 'cloud-dropbox-x', displayName: 'Dropbox' }
    ) {
      const storageContext = TestBed.inject(StorageContextService);
      const switchToConfig = vi
        .spyOn(storageContext, 'switchToConfig')
        .mockReturnValue(undefined);
      const ask = vi
        .spyOn(TestBed.inject(DialogGatewayService), 'openConfirmationDialog')
        .mockResolvedValue(answer);
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      await fixture.whenStable();
      expect(ask).not.toHaveBeenCalled();

      storageContext.movedMeanwhile.set({
        ...to,
        projectCount: 2,
        at: '2026-12-01T12:00:00.000Z',
      });
      await fixture.whenStable();
      return { ask, switchToConfig, assign };
    }

    it('says so and opens the new profile', async () => {
      const { ask, switchToConfig, assign } = await moveElsewhere(true);

      expect(ask).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message:
            'Projects of this profile were moved to Dropbox in another window. ' +
            'What you wrote here during the move may be missing in the new profile, ' +
            "and what you write here from now on doesn't reach it.",
          confirmText: 'Switch to Dropbox',
        }),
        { autoFocus: 'dialog' }
      );
      expect(switchToConfig).toHaveBeenCalledWith('cloud-dropbox-x');
      expect(assign).toHaveBeenCalledWith('/');
    });

    it('stays in the old profile when asked to', async () => {
      const { ask, switchToConfig, assign } = await moveElsewhere(false);

      expect(ask).toHaveBeenCalledOnce();
      expect(switchToConfig).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    });

    describe('to a server, which takes them off this bookshelf', () => {
      const server = { configId: 'srv:1', displayName: 'My server' };
      const open = { username: 'ann', slug: 'novel' } as Project;

      /** `left` is what the other window left on the bookshelf */
      function openWith(left: Project[]): void {
        TestBed.inject(ProjectStateService).project.set(open);
        const localProjects = TestBed.inject(LocalProjectService);
        localProjects.projects.set([open]);
        vi.spyOn(localProjects, 'reloadProjects').mockImplementation(() =>
          localProjects.projects.set(left)
        );
      }

      it('says that writing in the open project leads nowhere', async () => {
        openWith([]);
        const { ask } = await moveElsewhere(false, server);

        expect(ask).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            title: 'This project was moved',
            message: expect.stringContaining("can't be found again") as string,
            cancelText: 'Stay, only to copy text',
            confirmText: 'Switch to My server',
          }),
          { autoFocus: 'dialog' }
        );
      });

      it('leaves alone a window whose project was not moved', async () => {
        openWith([open]);
        const { ask } = await moveElsewhere(true, server);

        expect(ask).not.toHaveBeenCalled();
      });

      it('asks as usual when no project is open', async () => {
        const { ask } = await moveElsewhere(false, server);

        expect(ask).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ cancelText: 'Stay here' }),
          expect.anything()
        );
      });
    });
  });

  describe('App Initialization', () => {
    it('should redirect to setup when app is not configured', async () => {
      setupService.checkConfiguration.mockReturnValue(false);
      const router = TestBed.inject(Router);

      // Call ngOnInit which triggers initializeApp
      component.ngOnInit();
      await fixture.whenStable();

      expect(router.navigate).toHaveBeenCalledWith(['/setup']);
    });

    it('remembers the page where an app asks for access until somebody has signed in', async () => {
      setupService.checkConfiguration.mockReturnValue(false);
      const page = '/oauth/authorize?client_id=app';
      vi.spyOn(TestBed.inject(Location), 'path').mockReturnValue(page);
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        value: { ...originalLocation, pathname: '/oauth/authorize' },
        writable: true,
      });

      component.ngOnInit();
      await fixture.whenStable();

      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
      });
      expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/setup']);
      expect(takeReturnUrl('ada')).toBe(page);
    });

    it('should redirect to setup on initialization error', async () => {
      unifiedUserService.initialize.mockRejectedValue(
        new Error('Initialization failed')
      );
      const router = TestBed.inject(Router);

      // Call ngOnInit which triggers initializeApp
      component.ngOnInit();
      await fixture.whenStable();

      expect(router.navigate).toHaveBeenCalledWith(['/setup']);
    });

    it('lets the cloud sync callback through when the app is not yet configured', async () => {
      setupService.checkConfiguration.mockReturnValue(false);
      const router = TestBed.inject(Router);
      const originalPathname = window.location.pathname;
      Object.defineProperty(window, 'location', {
        value: { ...window.location, pathname: '/cloud-sync/callback/dropbox' },
        writable: true,
      });

      vi.clearAllMocks();
      component.ngOnInit();
      await fixture.whenStable();

      // No redirect: the callback page is what creates the configuration
      expect(router.navigate).not.toHaveBeenCalledWith(['/setup']);
      expect(unifiedUserService.initialize).not.toHaveBeenCalled();

      Object.defineProperty(window, 'location', {
        value: { ...window.location, pathname: originalPathname },
        writable: true,
      });
    });

    it.each<[string]>([['/register'], ['/welcome'], ['/approval-pending']])(
      'should skip user loading on %s page',
      async pathname => {
        const originalPathname = window.location.pathname;
        Object.defineProperty(window, 'location', {
          value: { ...window.location, pathname },
          writable: true,
        });

        vi.clearAllMocks();
        component.ngOnInit();
        await fixture.whenStable();

        // Should not call initialize on these pages
        expect(unifiedUserService.initialize).not.toHaveBeenCalled();

        Object.defineProperty(window, 'location', {
          value: { ...window.location, pathname: originalPathname },
          writable: true,
        });
      }
    );
  });
});
