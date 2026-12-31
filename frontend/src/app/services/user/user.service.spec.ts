import 'fake-indexeddb/auto';

import {
  HttpErrorResponse,
  HttpResponse,
  provideHttpClient,
  withXhr,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { UserSettingsDialogComponent } from '@dialogs/user-settings-dialog/user-settings-dialog.component';
import { AuthenticationService, type User } from '@inkweld/index';
import { UsersService } from '@inkweld/index';
import { saveReturnUrl, takeReturnUrl } from '@utils/return-url';
import {
  defer,
  firstValueFrom,
  NEVER,
  type Observable,
  of,
  Subject,
  throwError,
} from 'rxjs';
import { type Mock, vi } from 'vitest';

import { fakeClock } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { userServiceMock } from '../../../testing/user-api.mock';
import { AuthTokenService } from '../auth/auth-token.service';
import { StorageContextService } from '../core/storage-context.service';
import { StorageService } from '../local/storage.service';
import { UserService, UserServiceError } from './user.service';

function createStructuredClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

if (!globalThis.structuredClone) {
  globalThis.structuredClone = createStructuredClone;
}
const TEST_USER: User = {
  id: 'test-id',
  username: 'testuser',
  name: 'Test User',
  enabled: true,
};

describe('UserService', () => {
  let service: UserService;
  let storageService: StorageService;
  let httpTestingController: HttpTestingController;
  let authServiceMock: {
    login: Mock;
    logout: Mock;
    ingressLogin: Mock;
  };
  let dialogMock: { open: Mock };
  let routerMock: { navigate: Mock; navigateByUrl: Mock };
  let storageContextMock: {
    getActiveConfig: Mock;
    updateConfigUserProfile: Mock;
    adoptServerLogin: Mock;
    addServerConfig: Mock;
    switchToConfig: Mock;
    clearConfigUserProfile: Mock;
    clearContextData: Mock;
    getConfigurations: Mock;
    prefixKey: Mock;
    prefixDbName: Mock;
    prefixDocumentId: Mock;
    getPrefixForConfig: Mock;
    getPrefix: Mock;
  };

  beforeEach(() => {
    // Reset IndexedDB before each test to ensure clean state
    indexedDB = new IDBFactory();

    userServiceMock.getCurrentUser.mockReturnValue(of(TEST_USER));
    authServiceMock = {
      login: vi.fn(),
      logout: vi.fn(),
      ingressLogin: vi.fn(),
    };
    dialogMock = { open: vi.fn() };
    routerMock = {
      navigate: vi.fn(),
      navigateByUrl: vi.fn().mockResolvedValue(true),
    };
    storageContextMock = {
      getActiveConfig: vi
        .fn()
        .mockReturnValue({ id: 'test-config-id', type: 'server' }),
      updateConfigUserProfile: vi.fn(),
      adoptServerLogin: vi.fn().mockReturnValue({
        config: { id: 'test-config-id' },
        forkedFrom: null,
      }),
      addServerConfig: vi.fn().mockReturnValue({ id: 'test-config-id' }),
      switchToConfig: vi.fn(),
      clearConfigUserProfile: vi.fn(),
      clearContextData: vi.fn().mockResolvedValue(undefined),
      getConfigurations: vi
        .fn()
        .mockReturnValue([{ id: 'test-config-id', type: 'server' }]),
      prefixKey: vi.fn((key: string) => `local:${key}`),
      prefixDbName: vi.fn((name: string) => `local:${name}`),
      prefixDocumentId: vi.fn((id: string) => `local:${id}`),
      getPrefixForConfig: vi.fn().mockReturnValue('local:'),
      getPrefix: vi.fn().mockReturnValue('local:'),
    };

    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    });

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        UserService,
        StorageService,
        {
          provide: UsersService,
          useValue: userServiceMock,
        },
        {
          provide: AuthenticationService,
          useValue: authServiceMock,
        },
        {
          provide: MatDialog,
          useValue: dialogMock,
        },
        {
          provide: Router,
          useValue: routerMock,
        },
        {
          provide: StorageContextService,
          useValue: storageContextMock,
        },
      ],
    });

    service = TestBed.inject(UserService);
    storageService = TestBed.inject(StorageService);
    httpTestingController = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTestingController?.verify();
    vi.clearAllMocks();
  });

  describe('initialization', () => {
    it('should initialize with undefined user', () => {
      expect(service.currentUser()).toStrictEqual({
        id: '',
        name: 'anonymous',
        username: 'anonymous',
        enabled: false,
      });
      expect(service.isLoading()).toBe(false);
      expect(service.error()).toBeUndefined();
      expect(service.isAuthenticated()).toBe(false);
      expect(service.initialized()).toBe(false);
    });

    it('should set initialized after load', async () => {
      expect(service.initialized()).toBe(false);
      await service.loadCurrentUser();
      expect(service.initialized()).toBe(true);
    });
  });

  describe('loadCurrentUser', () => {
    it('should load user from API when cache is empty', async () => {
      userServiceMock.getCurrentUser.mockClear();
      await service.loadCurrentUser();
      expect(userServiceMock.getCurrentUser).toHaveBeenCalledTimes(1);
      expect(service.currentUser()).toEqual(TEST_USER);
      expect(service.isLoading()).toBe(false);
      expect(service.error()).toBeUndefined();
    });

    it('should use cached user immediately but also validate with server', async () => {
      // First load to cache the user
      userServiceMock.getCurrentUser.mockReturnValue(of(TEST_USER));
      await service.loadCurrentUser();

      userServiceMock.getCurrentUser.mockClear();
      userServiceMock.getCurrentUser.mockReturnValue(of(TEST_USER));

      // Second load should load from cache AND validate with server
      await service.loadCurrentUser();
      // Now we always validate with server, so API should be called
      expect(userServiceMock.getCurrentUser).toHaveBeenCalled();
      expect(service.currentUser()).toEqual(TEST_USER);
    });

    it('should handle network errors', async () => {
      const error = new HttpErrorResponse({
        error: new Error('Network error'),
        status: 0,
        statusText: 'Network Error',
      });
      userServiceMock.getCurrentUser.mockReturnValue(throwError(() => error));

      await expect(service.loadCurrentUser()).rejects.toThrow(UserServiceError);
      expect(service.error()?.code).toBe('NETWORK_ERROR');
      expect(service.isLoading()).toBe(false);
    });

    it('should handle session expiration', async () => {
      const error = new HttpErrorResponse({
        error: new Error('Unauthorized'),
        status: 401,
        statusText: 'Unauthorized',
      });
      userServiceMock.getCurrentUser.mockReturnValue(throwError(() => error));

      await expect(service.loadCurrentUser()).rejects.toThrow(UserServiceError);
      expect(service.error()?.code).toBe('SESSION_EXPIRED');
    });

    it('clears a cached user when the server rejects the session', async () => {
      // First load succeeds and caches the user.
      await service.loadCurrentUser();
      expect(service.isAuthenticated()).toBe(true);

      // The token is now dead on the server.
      userServiceMock.getCurrentUser.mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              error: { error: 'Invalid or expired token' },
              status: 401,
              statusText: 'Unauthorized',
            })
        )
      );

      await expect(service.loadCurrentUser()).rejects.toThrow(UserServiceError);

      // Previously the cached user survived here and the auth guard let the
      // navigation through on a dead session.
      expect(service.isAuthenticated()).toBe(false);
      expect(service.currentUser().username).toBe('anonymous');
      expect(storageContextMock.clearConfigUserProfile).toHaveBeenCalled();
    });

    it('clears a cached user when access is denied outright', async () => {
      await service.loadCurrentUser();
      // A generic 403 (not the "pending approval / disabled" wording, which
      // maps to ACCOUNT_PENDING and must keep its session for that page).
      userServiceMock.getCurrentUser.mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              error: { message: 'Permission denied', error: 'Forbidden' },
              status: 403,
              statusText: 'Forbidden',
            })
        )
      );

      await expect(service.loadCurrentUser()).rejects.toThrow(UserServiceError);
      expect(service.isAuthenticated()).toBe(false);
    });

    it('keeps the cached user on a network error', async () => {
      await service.loadCurrentUser();
      userServiceMock.getCurrentUser.mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              error: new Error('offline'),
              status: 0,
              statusText: 'Network Error',
            })
        )
      );

      await service.loadCurrentUser();
      expect(service.isAuthenticated()).toBe(true);
    });

    describe('after starting offline with a cached user', () => {
      const offline = () =>
        throwError(
          () =>
            new HttpErrorResponse({
              error: new Error('offline'),
              status: 0,
              statusText: 'Network Error',
            })
        );

      async function startOffline(): Promise<void> {
        TestBed.inject(AuthTokenService).setToken('cached-token');
        await service.loadCurrentUser();
        userServiceMock.getCurrentUser.mockReturnValue(offline());
        await service.loadCurrentUser();
        userServiceMock.getCurrentUser.mockClear();
      }

      it('re-checks the session once when the network comes back', async () => {
        await startOffline();
        const refreshed = { ...TEST_USER, name: 'Renamed elsewhere' };
        userServiceMock.getCurrentUser.mockReturnValue(of(refreshed));

        globalThis.dispatchEvent(new Event('online'));
        await vi.waitFor(() =>
          expect(service.currentUser().name).toBe('Renamed elsewhere')
        );
        expect(userServiceMock.getCurrentUser).toHaveBeenCalledTimes(1);

        globalThis.dispatchEvent(new Event('online'));
        await Promise.resolve();
        expect(userServiceMock.getCurrentUser).toHaveBeenCalledTimes(1);
      });

      it('signs out when the server rejects the session it could not check', async () => {
        await startOffline();
        userServiceMock.getCurrentUser.mockReturnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                error: { error: 'Invalid or expired token' },
                status: 401,
                statusText: 'Unauthorized',
              })
          )
        );

        globalThis.dispatchEvent(new Event('online'));
        await vi.waitFor(() => expect(service.isAuthenticated()).toBe(false));
      });

      it('goes on with a sign-in that another tab made meanwhile', async () => {
        await startOffline();
        const tokens = TestBed.inject(AuthTokenService);
        userServiceMock.getCurrentUser
          .mockReturnValueOnce(
            defer(() => {
              tokens.setToken('new-token');
              return throwError(() => new HttpErrorResponse({ status: 401 }));
            })
          )
          .mockReturnValue(of({ ...TEST_USER, name: 'Signed in again' }));

        globalThis.dispatchEvent(new Event('online'));
        await vi.waitFor(() =>
          expect(service.currentUser().name).toBe('Signed in again')
        );
        expect(tokens.getToken()).toBe('new-token');
      });

      it('says that the session is being re-checked until the server answers', async () => {
        expect(service.isRecheckingSession()).toBe(false);
        await startOffline();
        expect(service.isRecheckingSession()).toBe(true);

        userServiceMock.getCurrentUser.mockReturnValue(of(TEST_USER));
        globalThis.dispatchEvent(new Event('online'));

        await vi.waitFor(() =>
          expect(service.isRecheckingSession()).toBe(false)
        );
        expect(service.isAuthenticated()).toBe(true);
      });

      it('does not start a re-check when the refresh fails after the service is destroyed', async () => {
        TestBed.inject(AuthTokenService).setToken('cached-token');
        await service.loadCurrentUser();
        const response = new Subject<User>();
        userServiceMock.getCurrentUser.mockReturnValue(response);
        const refreshed = service.loadCurrentUser();
        await vi.waitFor(() => expect(response.observed).toBe(true));
        userServiceMock.getCurrentUser.mockClear();

        TestBed.resetTestingModule();
        response.error(
          new HttpErrorResponse({
            error: new Error('offline'),
            status: 0,
            statusText: 'Network Error',
          })
        );
        await refreshed;

        globalThis.dispatchEvent(new Event('online'));
        await Promise.resolve();
        expect(userServiceMock.getCurrentUser).not.toHaveBeenCalled();
      });
    });

    describe('when the server gives no answer at all', () => {
      beforeEach(() => {
        TestBed.inject(AuthTokenService).setToken('cached-token');
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      /** Load the user and say what it came to after a while. */
      async function loadFor(ms: number): Promise<string> {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        let outcome = 'waiting';
        void service.loadCurrentUser().then(
          () => (outcome = 'done'),
          () => (outcome = 'failed')
        );
        await vi.waitFor(() =>
          expect(userServiceMock.getCurrentUser).toHaveBeenCalled()
        );
        await vi.advanceTimersByTimeAsync(ms);
        return outcome;
      }

      it('goes on with the remembered user after a few seconds', async () => {
        await service.loadCurrentUser();
        userServiceMock.getCurrentUser.mockClear().mockReturnValue(NEVER);

        expect(await loadFor(5_000)).toBe('done');
        expect(service.isAuthenticated()).toBe(true);
        expect(service.error()).toBeUndefined();
        expect(service.isLoading()).toBe(false);
      });

      it('shows the sign-in after a while when nobody is remembered', async () => {
        userServiceMock.getCurrentUser.mockReturnValue(NEVER);

        expect(await loadFor(5_000)).toBe('waiting');
        await vi.advanceTimersByTimeAsync(11_000);

        expect(service.isAuthenticated()).toBe(false);
        expect(service.isLoading()).toBe(false);
        expect(service.error()?.code).toBe('SERVER_ERROR');
      });

      it('asks again after a re-check without an answer', async () => {
        await service.loadCurrentUser();
        userServiceMock.getCurrentUser.mockClear().mockReturnValue(NEVER);
        expect(await loadFor(5_000)).toBe('done');

        // The first re-check hangs as well, and gives up after half a minute.
        await vi.advanceTimersByTimeAsync(5_000);
        expect(userServiceMock.getCurrentUser).toHaveBeenCalledTimes(2);
        userServiceMock.getCurrentUser.mockReturnValue(
          of({ ...TEST_USER, name: 'Renamed elsewhere' })
        );
        await vi.advanceTimersByTimeAsync(40_000);

        expect(service.currentUser().name).toBe('Renamed elsewhere');
      });
    });

    it('should handle anonymous user response (not authenticated)', async () => {
      const anonymousUser: User = {
        id: '',
        username: 'anonymous',
        name: null,
        enabled: false,
      };
      userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));

      // Should NOT throw - anonymous user is a valid response for unauthenticated
      await service.loadCurrentUser();

      expect(service.currentUser()).toEqual(anonymousUser);
      expect(service.isAuthenticated()).toBe(false);
      expect(service.error()).toBeUndefined();
      expect(service.isLoading()).toBe(false);
      expect(authServiceMock.ingressLogin).not.toHaveBeenCalled();
    });

    it.each([
      [
        'without a session',
        null,
        () => of({ ...TEST_USER, username: 'anonymous' }),
      ],
      [
        'with one that has expired',
        'old-token',
        () => throwError(() => new HttpErrorResponse({ status: 401 })),
      ],
    ])(
      'keeps a sign-in that came while it was asking %s',
      async (_, token, answer) => {
        const tokens = TestBed.inject(AuthTokenService);
        tokens.clearToken();
        if (token) tokens.setToken(token);
        userServiceMock.getCurrentUser
          .mockReturnValueOnce(
            defer((): Observable<User> => {
              tokens.setToken('new-token');
              return answer();
            })
          )
          .mockReturnValue(of(TEST_USER));

        await service.loadCurrentUser();

        expect(tokens.getToken()).toBe('new-token');
        expect(service.currentUser()).toEqual(TEST_USER);
        expect(service.error()).toBeUndefined();
      }
    );

    describe('behind Home Assistant ingress', () => {
      let meta: HTMLMetaElement;
      const anonymousUser: User = {
        id: '',
        username: 'anonymous',
        name: null,
        enabled: false,
      };

      beforeEach(() => {
        meta = document.createElement('meta');
        meta.name = 'inkweld-ingress';
        meta.content = 'home-assistant';
        document.head.appendChild(meta);
        authServiceMock.ingressLogin.mockReturnValue(
          of({ token: 'ingress-token', user: TEST_USER })
        );
        storageContextMock.getActiveConfig.mockReturnValue({
          id: 'test-config-id',
          type: 'server',
          serverUrl: 'https://ha.local/api/hassio_ingress/abc',
          displayName: 'Home Assistant',
        });
      });

      afterEach(() => {
        meta.remove();
        sessionStorage.removeItem('inkweld.ingressSignedOut');
      });

      it('does not sign straight back in after signing out', async () => {
        authServiceMock.logout.mockReturnValue(of({}));
        await service.logout();
        expect(sessionStorage.getItem('inkweld.ingressSignedOut')).toBe('1');

        userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));
        await service.loadCurrentUser();

        expect(authServiceMock.ingressLogin).not.toHaveBeenCalled();
        expect(service.isAuthenticated()).toBe(false);
      });

      it('clears the sign-out once someone signs in', async () => {
        sessionStorage.setItem('inkweld.ingressSignedOut', '1');

        await service.setCurrentUser(TEST_USER);

        expect(sessionStorage.getItem('inkweld.ingressSignedOut')).toBeNull();
      });

      it('signs in through ingress instead of staying anonymous', async () => {
        userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));
        const setToken = vi.spyOn(TestBed.inject(AuthTokenService), 'setToken');

        await service.loadCurrentUser();

        expect(authServiceMock.ingressLogin).toHaveBeenCalled();
        expect(setToken).toHaveBeenCalledWith('ingress-token');
        expect(service.currentUser()).toEqual(TEST_USER);
        expect(service.isAuthenticated()).toBe(true);
        // Binds the active profile to this HA user without switching.
        expect(storageContextMock.addServerConfig).toHaveBeenCalledWith(
          'https://ha.local/api/hassio_ingress/abc',
          'Home Assistant',
          { name: TEST_USER.name, username: TEST_USER.username },
          { username: TEST_USER.username }
        );
        expect(storageContextMock.switchToConfig).not.toHaveBeenCalled();
      });

      it('moves a different HA user to their own profile', async () => {
        saveReturnUrl('/ana/novel');
        userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));
        storageContextMock.addServerConfig.mockReturnValue({
          id: 'other-user-config',
        });
        const setToken = vi.spyOn(TestBed.inject(AuthTokenService), 'setToken');
        const originalLocation = globalThis.location;
        const assign = vi.fn();
        Object.defineProperty(globalThis, 'location', {
          value: { assign },
          writable: true,
          configurable: true,
        });

        try {
          await service.loadCurrentUser();
        } finally {
          Object.defineProperty(globalThis, 'location', {
            value: originalLocation,
            writable: true,
            configurable: true,
          });
        }

        expect(storageContextMock.switchToConfig).toHaveBeenCalledWith(
          'other-user-config'
        );
        expect(setToken).toHaveBeenCalledWith('ingress-token');
        expect(assign).toHaveBeenCalled();
        // That page was the other user's
        expect(takeReturnUrl(TEST_USER.username)).toBeNull();
      });

      it('goes back to the page the session expired on', async () => {
        saveReturnUrl('/ana/novel');
        userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));
        const navigateByUrl = vi
          .spyOn(TestBed.inject(Router), 'navigateByUrl')
          .mockResolvedValue(true);

        await service.loadCurrentUser();

        expect(navigateByUrl).toHaveBeenCalledWith('/ana/novel');
        expect(takeReturnUrl(TEST_USER.username)).toBeNull();
      });

      it('replaces an expired session', async () => {
        const navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
        userServiceMock.getCurrentUser.mockReturnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                error: { error: 'Invalid or expired token' },
                status: 401,
                statusText: 'Unauthorized',
              })
          )
        );

        await service.loadCurrentUser();

        expect(service.isAuthenticated()).toBe(true);
        expect(service.error()).toBeUndefined();
        // Nothing to go back to, so the page stays where it is
        expect(navigateByUrl).not.toHaveBeenCalled();
        // The profile keeps its user, so another HA user gets their own.
        expect(
          storageContextMock.clearConfigUserProfile
        ).not.toHaveBeenCalled();
      });

      it('stays signed out when the server refuses', async () => {
        userServiceMock.getCurrentUser.mockReturnValue(of(anonymousUser));
        authServiceMock.ingressLogin.mockReturnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                error: { error: 'Account is disabled' },
                status: 403,
              })
          )
        );

        await service.loadCurrentUser();

        expect(service.isAuthenticated()).toBe(false);
        expect(service.currentUser()).toEqual(anonymousUser);
      });
    });
  });

  describe('user management', () => {
    it('should set and clear current user', async () => {
      await service.setCurrentUser(TEST_USER);
      expect(service.currentUser()).toEqual(TEST_USER);
      expect(service.isAuthenticated()).toBe(true);

      await service.clearCurrentUser();
      expect(service.currentUser()).toStrictEqual({
        id: '',
        name: 'anonymous',
        username: 'anonymous',
        enabled: false,
      });
      expect(service.isAuthenticated()).toBe(false);
    });

    it('should clear user profile from active config on clearCurrentUser', async () => {
      await service.clearCurrentUser();

      expect(storageContextMock.clearConfigUserProfile).toHaveBeenCalledWith(
        'test-config-id'
      );
    });

    it('should not call clearConfigUserProfile when no active config', async () => {
      storageContextMock.getActiveConfig.mockReturnValue(null);

      await service.clearCurrentUser();

      expect(storageContextMock.clearConfigUserProfile).not.toHaveBeenCalled();
    });

    it('should handle storage errors gracefully', async () => {
      vi.spyOn(storageService, 'put').mockRejectedValue(
        new Error('Storage error')
      );
      await expect(service.setCurrentUser(TEST_USER)).resolves.not.toThrow();
      expect(service.currentUser()).toEqual(TEST_USER);
    });

    it('should try the cache again after it could not be opened', async () => {
      await service.setCurrentUser(TEST_USER);
      vi.spyOn(storageService, 'initializeDatabase').mockRejectedValueOnce(
        new Error('no answer')
      );

      expect(await service.hasCachedUser()).toBe(false);
      expect(await service.hasCachedUser()).toBe(true);
    });
  });

  describe('updateProfile', () => {
    it('should update profile and refresh cached user', async () => {
      const updatedUser: User = {
        ...TEST_USER,
        name: 'New Name',
        email: 'new@example.com',
      };
      userServiceMock.updateProfile.mockReturnValue(of(updatedUser));

      await service.setCurrentUser(TEST_USER);
      const result = await service.updateProfile({
        name: 'New Name',
        email: 'new@example.com',
      });

      expect(result).toEqual(updatedUser);
      expect(service.currentUser()).toEqual(updatedUser);
      expect(userServiceMock.updateProfile).toHaveBeenCalledWith({
        name: 'New Name',
        email: 'new@example.com',
      });
    });
  });

  describe('login', () => {
    it('should persist user profile to active server config on successful login', async () => {
      authServiceMock.login.mockReturnValue(
        of({ user: TEST_USER, token: 'test-token' })
      );
      routerMock.navigate.mockResolvedValue(true);

      await service.login('testuser', 'password123');

      expect(storageContextMock.adoptServerLogin).toHaveBeenCalledWith({
        name: TEST_USER.name ?? TEST_USER.username,
        username: TEST_USER.username,
      });
      expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
    });

    it('moves the token and reloads when the login forks into a new profile', async () => {
      storageContextMock.adoptServerLogin.mockReturnValue({
        config: { id: 'abc12345-deadbeef' },
        forkedFrom: 'abc12345',
      });
      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      authServiceMock.login.mockReturnValue(
        of({ user: TEST_USER, token: 'test-token' })
      );
      const moveToken = vi
        .spyOn(TestBed.inject(AuthTokenService), 'moveToken')
        .mockImplementation(() => undefined);

      try {
        await service.login('testuser', 'password123');
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(moveToken).toHaveBeenCalledWith('abc12345', 'abc12345-deadbeef');
      expect(assign).toHaveBeenCalledWith('/');
      expect(routerMock.navigate).not.toHaveBeenCalled();
    });

    it('reloads on the page that asked for the login when it forks', async () => {
      saveReturnUrl('/oauth/authorize?client_id=app');
      storageContextMock.adoptServerLogin.mockReturnValue({
        config: { id: 'abc12345-deadbeef' },
        forkedFrom: 'abc12345',
      });
      const originalLocation = globalThis.location;
      const assign = vi.fn();
      Object.defineProperty(globalThis, 'location', {
        value: { assign },
        writable: true,
        configurable: true,
      });
      authServiceMock.login.mockReturnValue(
        of({ user: TEST_USER, token: 'test-token' })
      );
      vi.spyOn(
        TestBed.inject(AuthTokenService),
        'moveToken'
      ).mockImplementation(() => undefined);

      try {
        await service.login('testuser', 'password123');
      } finally {
        Object.defineProperty(globalThis, 'location', {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }

      expect(assign).toHaveBeenCalledWith('/oauth/authorize?client_id=app');
      expect(routerMock.navigate).not.toHaveBeenCalled();
    });

    it('should not bind a profile when no active config', async () => {
      storageContextMock.getActiveConfig.mockReturnValue(null);
      authServiceMock.login.mockReturnValue(
        of({ user: TEST_USER, token: 'test-token' })
      );
      routerMock.navigate.mockResolvedValue(true);

      await service.login('testuser', 'password123');

      expect(storageContextMock.adoptServerLogin).not.toHaveBeenCalled();
    });

    it('should use username as name fallback when User.name is null', async () => {
      const userWithNullName: User = { ...TEST_USER, name: null };
      authServiceMock.login.mockReturnValue(
        of({ user: userWithNullName, token: 'test-token' })
      );
      routerMock.navigate.mockResolvedValue(true);

      await service.login('testuser', 'password123');

      expect(storageContextMock.adoptServerLogin).toHaveBeenCalledWith({
        name: userWithNullName.username,
        username: userWithNullName.username,
      });
    });

    it('should handle login failure with invalid credentials', async () => {
      const username = 'wronguser';
      const password = 'wrongpass';

      const errorResponse = new HttpErrorResponse({
        error: {
          message: 'Invalid username or password',
          error: 'Unauthorized',
          statusCode: 401,
        },
        status: 401,
        statusText: 'Unauthorized',
      });

      authServiceMock.login.mockReturnValue(throwError(() => errorResponse));

      const loginPromise = service.login(username, password);

      await expect(loginPromise).rejects.toThrow(UserServiceError);
      expect(service.error()?.code).toBe('LOGIN_FAILED');
      expect(service.isLoading()).toBe(false);
    });
  });

  describe('getUserAvatar', () => {
    // A request goes out each time somebody subscribes, not on each call
    let requests = 0;
    const missing = () =>
      defer(() => {
        requests++;
        return throwError(() => new HttpErrorResponse({ status: 404 }));
      });

    beforeEach(() => {
      requests = 0;
      userServiceMock.getUserAvatar.mockReset();
    });
    afterEach(() => vi.useRealTimers());

    const ask = (name: string) =>
      firstValueFrom(service.getUserAvatar(name)).catch(() => null);

    it('shares one request between everyone waiting for the picture', async () => {
      const picture = new Subject<Blob>();
      userServiceMock.getUserAvatar.mockReturnValue(picture);
      const asked = [ask('ana'), ask('ana')];
      const blob = new Blob(['x']);
      picture.next(blob);
      picture.complete();

      expect(await Promise.all(asked)).toEqual([blob, blob]);
      expect(userServiceMock.getUserAvatar).toHaveBeenCalledTimes(1);
    });

    it('asks again about someone without a picture only after a while', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      userServiceMock.getUserAvatar.mockImplementation(missing);
      await ask('ana');
      await ask('ana');
      expect(requests).toBe(1);

      vi.setSystemTime(Date.now() + 6 * 60_000);
      await ask('ana');
      expect(requests).toBe(2);
    });

    it('forgets a missing picture asked for while the upload was under way', async () => {
      userServiceMock.getUserAvatar.mockImplementation(missing);
      const upload = firstValueFrom(
        service.uploadAvatar(new File(['x'], 'me.png'))
      );
      await ask('ana');
      httpTestingController
        .expectOne(request => request.url.endsWith('/users/avatar'))
        .flush({});
      await upload;

      await ask('ana');
      expect(requests).toBe(2);
    });

    it('asks again after a failure that says nothing about the picture', async () => {
      userServiceMock.getUserAvatar.mockImplementation(() =>
        throwError(() => new HttpErrorResponse({ status: 503 }))
      );
      await ask('ana');
      await ask('ana');
      expect(userServiceMock.getUserAvatar).toHaveBeenCalledTimes(2);
    });
  });

  describe('hasCachedUser', () => {
    it('should return false when storage is not available', async () => {
      vi.spyOn(storageService, 'isAvailable').mockReturnValue(false);
      const result = await service.hasCachedUser();
      expect(result).toBe(false);
    });

    it('should return true when cached user exists', async () => {
      // First, set a user to cache it
      await service.setCurrentUser(TEST_USER);

      const result = await service.hasCachedUser();
      expect(result).toBe(true);
    });

    it('should return false when no cached user exists', async () => {
      // Clear any existing user
      await service.clearCurrentUser();

      const result = await service.hasCachedUser();
      expect(result).toBe(false);
    });

    it('should return false when storage.get throws error', async () => {
      // Mock storage.get to throw an error
      vi.spyOn(storageService, 'get').mockRejectedValue(
        new Error('Storage read error')
      );

      const result = await service.hasCachedUser();
      expect(result).toBe(false);
    });
  });

  describe('getCachedUsername', () => {
    it('names the cached user until they are signed out', async () => {
      await service.setCurrentUser(TEST_USER);
      expect(await service.getCachedUsername()).toBe(TEST_USER.username);

      await service.clearCurrentUser();
      expect(await service.getCachedUsername()).toBeNull();
    });

    it('is null when storage is not available', async () => {
      vi.spyOn(storageService, 'isAvailable').mockReturnValue(false);
      expect(await service.getCachedUsername()).toBeNull();
    });
  });

  describe('openSettingsDialog', () => {
    it('should open settings dialog and handle success', async () => {
      await service.openSettingsDialog();

      expect(dialogMock.open).toHaveBeenCalledWith(
        UserSettingsDialogComponent,
        {
          width: '900px',
          disableClose: true,
        }
      );
      expect(service.isLoading()).toBe(false);
    });

    it('should handle errors when opening settings dialog', async () => {
      // Mock dialog to throw error
      dialogMock.open.mockReturnValue({
        afterClosed: () => throwError(() => new Error('Dialog error')),
      });

      await expect(service.openSettingsDialog()).rejects.toThrow(
        UserServiceError
      );
      expect(service.isLoading()).toBe(false);
    });
  });

  describe('formatError', () => {
    it('should handle general server errors', () => {
      const httpError = new HttpErrorResponse({
        error: new Error('Internal Server Error'),
        status: 500,
        statusText: 'Internal Server Error',
      });

      const error = (service as any).formatError(httpError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe('SERVER_ERROR');
    });

    it('should handle non-HTTP errors', () => {
      const genericError = new Error('Generic error');

      const error = (service as any).formatError(genericError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe('SERVER_ERROR');
    });

    it('should handle 403 errors with pending approval message', () => {
      const httpError = new HttpErrorResponse({
        error: {
          message: 'Account is pending approval',
          error: 'Forbidden',
          statusCode: 403,
        },
        status: 403,
        statusText: 'Forbidden',
      });

      const error = (service as any).formatError(httpError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe('ACCOUNT_PENDING');
      expect(error.message).toBe('Account is pending approval');
    });

    it('should handle 403 errors with disabled message', () => {
      const httpError = new HttpErrorResponse({
        error: {
          message: 'Account is disabled',
          error: 'Forbidden',
          statusCode: 403,
        },
        status: 403,
        statusText: 'Forbidden',
      });

      const error = (service as any).formatError(httpError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe('ACCOUNT_PENDING');
      expect(error.message).toBe('Account is disabled');
    });

    it.each([
      ['ACCOUNT_REJECTED', 'Account registration was not approved'],
      ['ACCOUNT_PENDING', 'Account pending approval'],
    ])('should map a 403 with code %s', (code, message) => {
      const httpError = new HttpErrorResponse({
        error: { error: message, code },
        status: 403,
        statusText: 'Forbidden',
      });

      const error = (service as any).formatError(httpError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe(code);
      expect(error.message).toBe(message);
    });

    it('should handle 403 errors without specific message as access denied', () => {
      const httpError = new HttpErrorResponse({
        error: {
          message: 'Permission denied',
          error: 'Forbidden',
          statusCode: 403,
        },
        status: 403,
        statusText: 'Forbidden',
      });

      const error = (service as any).formatError(httpError);

      expect(error).toBeInstanceOf(UserServiceError);
      expect(error.code).toBe('ACCESS_DENIED');
    });
  });

  describe('logout', () => {
    it('should logout successfully and clear user', async () => {
      // First set a user so we can verify it's cleared
      await service.setCurrentUser(TEST_USER);
      expect(service.currentUser()).toEqual(TEST_USER);

      // Use the mocks from beforeEach
      authServiceMock.logout.mockReturnValue(
        of(new HttpResponse({ status: 200, body: { message: 'Logged out' } }))
      );

      await service.logout();

      expect(authServiceMock.logout).toHaveBeenCalled();
      // Verify user was cleared (real clearCurrentUser will run)
      expect(service.currentUser()).toStrictEqual({
        id: '',
        name: 'anonymous',
        username: 'anonymous',
        enabled: false,
      });
      // The cached profile must be gone too, or the next load would restore it
      expect(await service.hasCachedUser()).toBe(false);
      expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
    });

    it.each([
      ['refuses', throwError(() => new Error('Logout failed'))],
      ['never answers', NEVER],
    ])('signs out when the server %s', async (_, answer) => {
      await service.setCurrentUser(TEST_USER);
      authServiceMock.logout.mockReturnValue(answer);

      await service.logout();

      expect(service.isAuthenticated()).toBe(false);
      expect(await service.hasCachedUser()).toBe(false);
      expect(service.error()).toBeUndefined();
      expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
    });

    it('finishes what needs the sign-in before that is gone', async () => {
      const tokens = TestBed.inject(AuthTokenService);
      tokens.setToken('session');
      const seen: (string | null)[] = [];
      const note = () => {
        seen.push(tokens.getToken());
      };
      const takeBack = service.beforeLogout(() => {
        note();
        return Promise.reject(new Error('A task that fails'));
      });
      authServiceMock.logout.mockImplementation(() => defer(() => of(note())));

      await service.logout();
      expect(seen).toEqual(['session', 'session']);
      expect(tokens.getToken()).toBeNull();

      takeBack();
      await service.logout();
      expect(seen).toEqual(['session', 'session', null]);
    });

    it('does not wait for a task that hangs', async () => {
      authServiceMock.logout.mockReturnValue(NEVER);
      await service.setCurrentUser(TEST_USER);
      service.beforeLogout(() => new Promise(() => {}));

      fakeClock();
      try {
        const leaving = service.logout();
        await vi.advanceTimersByTimeAsync(3_000);
        await leaving;
      } finally {
        vi.useRealTimers();
      }

      expect(service.isAuthenticated()).toBe(false);
    });
  });

  describe('deleteAccount', () => {
    it('deletes the account, signs out and wipes the server profile data', async () => {
      await service.setCurrentUser(TEST_USER);
      userServiceMock.deleteAccount.mockReturnValue(
        of({ message: 'Account deleted' })
      );

      await service.deleteAccount('testuser');

      expect(userServiceMock.deleteAccount).toHaveBeenCalledWith({
        confirmUsername: 'testuser',
      });
      expect(service.currentUser().username).toBe('anonymous');
      expect(storageContextMock.clearConfigUserProfile).toHaveBeenCalledWith(
        'test-config-id'
      );
      // Prose documents are profile-scoped, so this wipe covers them too
      expect(storageContextMock.clearContextData.mock.calls).toEqual([
        ['test-config-id'],
      ]);
    });

    it('leaves the session and local data alone when the server refuses', async () => {
      await service.setCurrentUser(TEST_USER);
      userServiceMock.deleteAccount.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409 }))
      );

      await expect(service.deleteAccount('testuser')).rejects.toBeInstanceOf(
        HttpErrorResponse
      );

      expect(service.currentUser()).toEqual(TEST_USER);
      expect(storageContextMock.clearContextData).not.toHaveBeenCalled();
    });
  });
});
