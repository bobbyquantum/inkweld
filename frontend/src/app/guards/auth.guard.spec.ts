import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type CanActivateFn,
  Router,
  type RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { type User } from '@inkweld/index';
import { SetupService } from '@services/core/setup.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { takeReturnUrl } from '@utils/return-url';
import { type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../testing/transloco-test-provider';
import { AuthTokenService } from '../services/auth/auth-token.service';
import { authGuard } from './auth.guard';

describe('authGuard', () => {
  let router: Router;
  let setupService: SetupService;
  let unifiedUserService: UnifiedUserService;
  let mockCurrentUser: WritableSignal<User | undefined>;
  let mockIsAuthenticated: WritableSignal<boolean>;
  let hasToken: Mock<() => boolean>;

  const executeGuard: CanActivateFn = (...args) =>
    TestBed.runInInjectionContext(() => authGuard(...args));

  beforeEach(() => {
    mockCurrentUser = signal<User | undefined>(undefined);
    mockIsAuthenticated = signal<boolean>(false);
    hasToken = vi.fn(() => false);

    // Create mock services
    router = {
      createUrlTree: vi.fn().mockReturnValue(new UrlTree()),
    } as unknown as Router;

    setupService = {
      checkConfiguration: vi.fn().mockReturnValue(true),
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as SetupService;

    unifiedUserService = {
      currentUser: mockCurrentUser,
      initialize: vi.fn(),
      getCachedUsername: vi.fn().mockResolvedValue(null),
      isAuthenticated: mockIsAuthenticated,
    } as unknown as UnifiedUserService;

    // Configure TestBed once
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: router },
        { provide: SetupService, useValue: setupService },
        { provide: UnifiedUserService, useValue: unifiedUserService },
        { provide: AuthTokenService, useValue: { hasToken } },
      ],
    });
  });

  it('should redirect to setup when app is not configured', async () => {
    (setupService.checkConfiguration as Mock).mockReturnValue(false);
    const setupUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(setupUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(setupUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/setup']);
  });

  it('lets in a session that has just moved to a profile of its own', async () => {
    hasToken.mockReturnValue(true);
    (unifiedUserService.initialize as Mock).mockImplementation(() => {
      mockIsAuthenticated.set(true);
      return Promise.resolve();
    });

    expect(
      await executeGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/oauth/authorize?client_id=app' } as RouterStateSnapshot
      )
    ).toBe(true);
  });

  it('should allow access when user is authenticated in offline mode', async () => {
    (setupService.getMode as Mock).mockReturnValue('local');
    mockIsAuthenticated.set(true);

    expect(
      await executeGuard(
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot
      )
    ).toBe(true);
  });

  it('should redirect to setup when not authenticated in offline mode', async () => {
    (setupService.getMode as Mock).mockReturnValue('local');
    mockIsAuthenticated.set(false);
    const setupUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(setupUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(setupUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/setup']);
  });

  it('should allow access when user is authenticated in server mode', async () => {
    const user: User = {
      username: 'test',
      name: 'Test User',
      id: 'test-id',
      enabled: true,
    };
    mockCurrentUser.set(user);
    mockIsAuthenticated.set(true);

    expect(
      await executeGuard(
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot
      )
    ).toBe(true);
  });

  it('should redirect to home when no cached user in server mode', async () => {
    mockCurrentUser.set(undefined);
    (unifiedUserService.getCachedUsername as Mock).mockResolvedValue(null);
    const homeUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(homeUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(homeUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/']);
  });

  it('should try to initialize user when cached user exists in server mode', async () => {
    mockCurrentUser.set(undefined);
    (unifiedUserService.getCachedUsername as Mock).mockResolvedValue('ana');
    (unifiedUserService.initialize as Mock).mockResolvedValue(undefined);
    mockIsAuthenticated.set(true);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(true);
    expect(unifiedUserService.initialize).toHaveBeenCalled();
  });

  it('should redirect to home when initialization fails in server mode', async () => {
    mockCurrentUser.set(undefined);
    (unifiedUserService.getCachedUsername as Mock).mockResolvedValue('ana');
    (unifiedUserService.initialize as Mock).mockRejectedValue(
      new Error('Failed to initialize')
    );
    const homeUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(homeUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(homeUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/']);
  });

  it('should redirect to home when user is not authenticated after initialization in server mode', async () => {
    mockCurrentUser.set(undefined);
    (unifiedUserService.getCachedUsername as Mock).mockResolvedValue('ana');
    (unifiedUserService.initialize as Mock).mockResolvedValue(undefined);
    mockIsAuthenticated.set(false); // Not authenticated after initialization

    const homeUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(homeUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(homeUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/']);
  });

  describe('the page to return to', () => {
    const ana: User = { username: 'ana', name: 'Ana', id: '1', enabled: true };
    const open = () =>
      executeGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/ana/novel' } as RouterStateSnapshot
      );

    beforeEach(() => sessionStorage.clear());

    it('is for everyone when nobody was signed in', async () => {
      await open();

      expect(takeReturnUrl('bert')).toBe('/ana/novel');
    });

    it.each(['ana', 'bert'])(
      'is only for the cached user of an expired session (%s signs in)',
      async username => {
        const cachedUsername = unifiedUserService.getCachedUsername as Mock;
        cachedUsername.mockResolvedValue('ana');
        (unifiedUserService.initialize as Mock).mockImplementation(() =>
          cachedUsername.mockResolvedValue(null)
        );

        await open();

        expect(takeReturnUrl(username)).toBe(
          username === 'ana' ? '/ana/novel' : null
        );
      }
    );

    it('is only for the signed-in user whose session expired', async () => {
      mockCurrentUser.set(ana);
      (unifiedUserService.initialize as Mock).mockImplementation(() =>
        mockCurrentUser.set(undefined)
      );

      await open();

      expect(takeReturnUrl('bert')).toBeNull();
    });
  });

  it('should redirect to setup when mode is null', async () => {
    (setupService.getMode as Mock).mockReturnValue(null);
    const setupUrlTree = new UrlTree();
    (router.createUrlTree as Mock).mockReturnValue(setupUrlTree);

    const result = await executeGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot
    );
    expect(result).toBe(setupUrlTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/setup']);
  });
});
