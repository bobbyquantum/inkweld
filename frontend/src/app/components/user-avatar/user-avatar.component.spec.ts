import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { LocalStorageService } from '@services/local/local-storage.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UserAvatarComponent } from './user-avatar.component';

describe('UserAvatarComponent', () => {
  let component: UserAvatarComponent;
  let fixture: ReturnType<typeof TestBed.createComponent<UserAvatarComponent>>;
  let mockUserService: { getUserAvatar: ReturnType<typeof vi.fn> };
  let mockUnifiedUserService: { getMode: ReturnType<typeof vi.fn> };
  let mockLocalStorageService: {
    getUserAvatarUrl: ReturnType<typeof vi.fn>;
    saveUserAvatar: ReturnType<typeof vi.fn>;
  };
  let mockSanitizer: { bypassSecurityTrustUrl: ReturnType<typeof vi.fn> };
  let mockChangeDetectorRef: { detectChanges: ReturnType<typeof vi.fn> };

  const createdObjectURLs: string[] = [];
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(async () => {
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn((_blob: Blob) => {
      const url = `blob:mock-${createdObjectURLs.length}`;
      createdObjectURLs.push(url);
      return url;
    });

    URL.revokeObjectURL = vi.fn();

    mockUserService = {
      getUserAvatar: vi
        .fn()
        .mockReturnValue(of(new Blob(['test'], { type: 'image/png' }))),
    };

    mockUnifiedUserService = {
      getMode: vi.fn().mockReturnValue('server'),
    };

    mockLocalStorageService = {
      getUserAvatarUrl: vi.fn().mockResolvedValue(null),
      saveUserAvatar: vi.fn().mockResolvedValue(undefined),
    };

    mockSanitizer = {
      bypassSecurityTrustUrl: vi.fn((url: string) => url as SafeUrl),
    };

    mockChangeDetectorRef = {
      detectChanges: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), UserAvatarComponent],
      providers: [
        { provide: UserService, useValue: mockUserService },
        { provide: UnifiedUserService, useValue: mockUnifiedUserService },
        { provide: LocalStorageService, useValue: mockLocalStorageService },
        { provide: DomSanitizer, useValue: mockSanitizer },
        { provide: ChangeDetectorRef, useValue: mockChangeDetectorRef },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UserAvatarComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    createdObjectURLs.length = 0;
    vi.resetAllMocks();
  });

  it('should produce an alt text from the username', () => {
    fixture.componentRef.setInput('username', 'alice');
    expect(component.avatarAlt).toBe('alice avatar');
  });

  it('names the placeholder drawing when there is no username to draw from', () => {
    fixture.componentRef.setInput('username', '');
    component['error'].set(true);
    fixture.detectChanges();

    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.querySelector('title')?.textContent).toBe(component.avatarAlt);
  });

  describe('loadAvatar', () => {
    it('should load avatar from cache when available in server mode', async () => {
      const cachedUrl = 'blob:cached-avatar-url';
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(cachedUrl);

      component.username = 'testuser';
      await component.loadAvatar();

      expect(mockLocalStorageService.getUserAvatarUrl).toHaveBeenCalledWith(
        'testuser'
      );
      expect(mockSanitizer.bypassSecurityTrustUrl).toHaveBeenCalledWith(
        cachedUrl
      );
      expect(mockUserService.getUserAvatar).not.toHaveBeenCalled();
    });

    it('should not call server in offline mode', async () => {
      mockUnifiedUserService.getMode.mockReturnValue('local');
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(null);

      component.username = 'testuser';
      await component.loadAvatar();

      expect(mockLocalStorageService.getUserAvatarUrl).toHaveBeenCalledWith(
        'testuser'
      );
      expect(mockUserService.getUserAvatar).not.toHaveBeenCalled();
    });

    it('should load from cache in offline mode when available', async () => {
      mockUnifiedUserService.getMode.mockReturnValue('local');
      const cachedUrl = 'blob:cached-avatar-url';
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(cachedUrl);

      component.username = 'testuser';
      await component.loadAvatar();

      expect(mockLocalStorageService.getUserAvatarUrl).toHaveBeenCalledWith(
        'testuser'
      );
      expect(mockSanitizer.bypassSecurityTrustUrl).toHaveBeenCalledWith(
        cachedUrl
      );
    });
  });

  describe('cleanup on destroy', () => {
    it('should revoke the object URL', async () => {
      component.username = 'testuser';
      await component.loadAvatar();
      await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
      component.ngOnDestroy();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-0');
    });
  });

  describe('ngOnChanges', () => {
    it('should trigger loadAvatar when username changes', () => {
      const loadAvatarSpy = vi.spyOn(component, 'loadAvatar');
      component.username = 'testuser';
      component.ngOnChanges({
        username: {
          currentValue: 'testuser',
          previousValue: undefined,
          firstChange: true,
          isFirstChange: () => true,
        },
      });
      expect(loadAvatarSpy).toHaveBeenCalled();
    });

    it('should trigger loadAvatar when hasAvatar changes', () => {
      const loadAvatarSpy = vi.spyOn(component, 'loadAvatar');
      component.username = 'testuser';
      component.hasAvatar = true;
      component.ngOnChanges({
        hasAvatar: {
          currentValue: true,
          previousValue: undefined,
          firstChange: true,
          isFirstChange: () => true,
        },
      });
      expect(loadAvatarSpy).toHaveBeenCalled();
    });
  });

  describe('hasAvatar input', () => {
    it('should skip server request when hasAvatar is false', async () => {
      component.username = 'testuser';
      component.hasAvatar = false;
      await component.loadAvatar();

      expect(mockLocalStorageService.getUserAvatarUrl).not.toHaveBeenCalled();
      expect(mockUserService.getUserAvatar).not.toHaveBeenCalled();
      expect(component['error']()).toBe(true);
    });

    it('should try server request when hasAvatar is true', async () => {
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(null);
      component.username = 'testuser';
      component.hasAvatar = true;
      await component.loadAvatar();

      expect(mockUserService.getUserAvatar).toHaveBeenCalledWith('testuser');
    });

    it('should try server request when hasAvatar is undefined', async () => {
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(null);
      component.username = 'testuser';
      component.hasAvatar = undefined;
      await component.loadAvatar();

      expect(mockUserService.getUserAvatar).toHaveBeenCalledWith('testuser');
    });
  });

  describe('error handling', () => {
    it('should set error state when server request fails', async () => {
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(null);
      mockUserService.getUserAvatar.mockReturnValue(
        throwError(() => new Error('Server error'))
      );

      component.username = 'testuser';
      component.hasAvatar = true;
      await component.loadAvatar();

      // Wait for the observable subscription to complete (throwError fires synchronously)
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(component['error']()).toBe(true);
      expect(component['isLoading']()).toBe(false);
    });

    it('should keep the generated avatar when the request is refused', async () => {
      mockLocalStorageService.getUserAvatarUrl.mockResolvedValue(null);
      // The API client throws, without a request, for a name that cannot be
      // a path segment.
      mockUserService.getUserAvatar.mockImplementation(() => {
        throw new Error('Not a URL path segment');
      });

      component.username = '..';
      await expect(component.loadAvatar()).resolves.toBeUndefined();

      expect(mockUserService.getUserAvatar).toHaveBeenCalledWith('..');
      expect(component['error']()).toBe(true);
      expect(component['isLoading']()).toBe(false);
      expect(component['fallbackAvatarUrl']()).toBeTruthy();
    });
  });
});
