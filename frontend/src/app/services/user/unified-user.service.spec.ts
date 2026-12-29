import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { type User } from '@inkweld/index';
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { SetupService } from '../core/setup.service';
import { LocalUserService } from '../local/local-user.service';
import { UnifiedUserService } from './unified-user.service';
import { UserService } from './user.service';

describe('UnifiedUserService', () => {
  let service: UnifiedUserService;
  let setupService: MockedObject<SetupService>;
  let userService: MockedObject<UserService>;
  let localUserService: MockedObject<LocalUserService>;
  let router: MockedObject<Router>;

  const mockServerUser: User = {
    id: '1',
    username: 'testuser',
    name: 'Test User',
    email: 'test@example.com',
    enabled: true,
  };

  const mockOfflineUser: User = {
    id: 'offline-1',
    username: 'offlineuser',
    name: 'Offline User',
    email: 'offline@example.com',
    enabled: true,
  };

  beforeEach(() => {
    const currentUserSignal = signal(mockServerUser);
    const isLoadingSignal = signal(false);
    const isAuthenticatedSignal = signal(true);
    const initializedSignal = signal(true);
    const errorSignal = signal(null);

    const offlineCurrentUserSignal = signal(mockOfflineUser);
    const offlineIsLoadingSignal = signal(true);
    const offlineIsAuthenticatedSignal = signal(false);
    const offlineInitializedSignal = signal(false);

    setupService = {
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as MockedObject<SetupService>;

    userService = {
      currentUser: currentUserSignal,
      isLoading: isLoadingSignal,
      isAuthenticated: isAuthenticatedSignal,
      initialized: initializedSignal,
      error: errorSignal,
      loadCurrentUser: vi.fn().mockResolvedValue(undefined),
      isRecheckingSession: vi.fn().mockReturnValue(false),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      setCurrentUser: vi.fn().mockResolvedValue(undefined),
      hasCachedUser: vi.fn().mockResolvedValue(true),
      getCachedUsername: vi.fn().mockResolvedValue('ana'),
    } as unknown as MockedObject<UserService>;

    localUserService = {
      currentUser: offlineCurrentUserSignal,
      isLoading: offlineIsLoadingSignal,
      isAuthenticated: offlineIsAuthenticatedSignal,
      initialized: offlineInitializedSignal,
      initializeFromSetup: vi.fn(),
      clearLocalUser: vi.fn(),
      updateLocalUser: vi.fn(),
      hasCachedUser: vi.fn().mockReturnValue(true),
    } as unknown as MockedObject<LocalUserService>;

    router = {
      navigate: vi.fn().mockResolvedValue(true),
    } as unknown as MockedObject<Router>;

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        UnifiedUserService,
        { provide: SetupService, useValue: setupService },
        { provide: UserService, useValue: userService },
        { provide: LocalUserService, useValue: localUserService },
        { provide: Router, useValue: router },
      ],
    });

    service = TestBed.inject(UnifiedUserService);
  });

  describe('server mode', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue('server');
    });

    it('should return the server user state', () => {
      expect(service.currentUser()).toEqual(mockServerUser);
      expect(service.isLoading()).toBe(false);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.initialized()).toBe(true);
    });

    it('should return server error', () => {
      expect(service.error()).toBeNull();
    });

    it('should initialize from server', async () => {
      await service.initialize();
      expect(userService.loadCurrentUser).toHaveBeenCalled();
    });

    it('should not wait for the server again while it is asked in the background', async () => {
      userService.isRecheckingSession.mockReturnValue(true);
      await service.initialize();
      expect(userService.loadCurrentUser).not.toHaveBeenCalled();
    });

    it('should handle initialization error gracefully', async () => {
      userService.loadCurrentUser.mockRejectedValue(new Error('Network error'));
      await expect(service.initialize()).resolves.not.toThrow();
    });

    it('should login via server', async () => {
      await service.login('testuser', 'password');
      expect(userService.login).toHaveBeenCalledWith('testuser', 'password');
    });

    it('should logout via server', async () => {
      await service.logout();
      expect(userService.logout).toHaveBeenCalled();
    });

    it('should update user via server', async () => {
      const updates = { name: 'Updated Name' };
      await service.updateUser(updates);
      expect(userService.setCurrentUser).toHaveBeenCalledWith({
        ...mockServerUser,
        ...updates,
      });
    });

    it('should check cached user via server', async () => {
      const hasCached = await service.hasCachedUser();
      expect(hasCached).toBe(true);
      expect(userService.hasCachedUser).toHaveBeenCalled();
    });

    it('should name the cached user', async () => {
      expect(await service.getCachedUsername()).toBe('ana');
    });
  });

  describe('offline mode', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue('local');
    });

    it('should return the offline user state', () => {
      expect(service.currentUser()).toEqual(mockOfflineUser);
      expect(service.isLoading()).toBe(true);
      expect(service.isAuthenticated()).toBe(false);
      expect(service.initialized()).toBe(false);
    });

    it('should return undefined error in offline mode', () => {
      expect(service.error()).toBeUndefined();
    });

    it('should initialize from offline service', async () => {
      await service.initialize();
      expect(localUserService.initializeFromSetup).toHaveBeenCalled();
    });

    it('should throw error when trying to login in offline mode', async () => {
      await expect(service.login('user', 'pass')).rejects.toThrow(
        'Login not available in offline mode'
      );
    });

    it('should logout and navigate to setup in offline mode', async () => {
      await service.logout();
      expect(localUserService.clearLocalUser).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/setup']);
    });

    it('should update user via offline service', async () => {
      const updates = { name: 'Updated Offline Name' };
      await service.updateUser(updates);
      expect(localUserService.updateLocalUser).toHaveBeenCalledWith(updates);
    });

    it('should check cached user via offline service', async () => {
      const hasCached = await service.hasCachedUser();
      expect(hasCached).toBe(true);
      expect(localUserService.hasCachedUser).toHaveBeenCalled();
    });

    it('should name no cached server user', async () => {
      expect(await service.getCachedUsername()).toBeNull();
    });
  });

  describe('getMode', () => {
    it('should return current mode', () => {
      setupService.getMode.mockReturnValue('server');
      expect(service.getMode()).toBe('server');

      setupService.getMode.mockReturnValue('local');
      expect(service.getMode()).toBe('local');
    });
  });

  describe('null mode', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue(null);
    });

    it('should return false for hasCachedUser when mode is null', async () => {
      const hasCached = await service.hasCachedUser();
      expect(hasCached).toBe(false);
    });
  });
});
