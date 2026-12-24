import { HttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { SetupService } from '@services/core/setup.service';
import { UserService } from '@services/user/user.service';
import { saveReturnUrl, takeReturnUrl } from '@utils/return-url';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { OAuthCallbackComponent } from './oauth-callback.component';

async function flushPromises(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('OAuthCallbackComponent', () => {
  let fixture: ComponentFixture<OAuthCallbackComponent>;
  let mockRouter: { navigateByUrl: ReturnType<typeof vi.fn> };
  let mockHttp: { post: ReturnType<typeof vi.fn> };
  let mockAuthTokenService: {
    setToken: ReturnType<typeof vi.fn>;
    clearToken: ReturnType<typeof vi.fn>;
  };
  let mockSetupService: { getServerUrl: ReturnType<typeof vi.fn> };
  let mockUserService: {
    loadCurrentUser: ReturnType<typeof vi.fn>;
    currentUser: () => { username: string };
  };
  let queryParams: Map<string, string>;

  function errorText(): string | undefined {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement)
      .querySelector('[data-testid="oauth-callback-error"]')
      ?.textContent?.trim();
  }

  function createComponent(): void {
    fixture = TestBed.createComponent(OAuthCallbackComponent);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    queryParams = new Map<string, string>();

    mockHttp = {
      post: vi.fn().mockReturnValue(of({ token: 'jwt-token-123' })),
    };
    mockAuthTokenService = {
      setToken: vi.fn(),
      clearToken: vi.fn(),
    };
    mockSetupService = {
      getServerUrl: vi.fn().mockReturnValue('http://localhost:8333'),
    };
    mockUserService = {
      loadCurrentUser: vi.fn().mockResolvedValue(undefined),
      currentUser: () => ({ username: 'ana' }),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), OAuthCallbackComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: HttpClient, useValue: mockHttp },
        { provide: AuthTokenService, useValue: mockAuthTokenService },
        { provide: SetupService, useValue: mockSetupService },
        { provide: UserService, useValue: mockUserService },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: {
                get: (key: string) => queryParams.get(key) ?? null,
              },
            },
          },
        },
      ],
    }).compileComponents();
    mockRouter = {
      navigateByUrl: vi
        .spyOn(TestBed.inject(Router), 'navigateByUrl')
        .mockResolvedValue(true),
    };
  });

  describe('successful code exchange', () => {
    it('should exchange code for token and navigate home', async () => {
      queryParams.set('code', 'one-time-code-123');
      createComponent();
      await flushPromises();

      expect(mockHttp.post).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/auth/exchange-code',
        { code: 'one-time-code-123' }
      );
      expect(mockAuthTokenService.setToken).toHaveBeenCalledWith(
        'jwt-token-123'
      );
      expect(mockUserService.loadCurrentUser).toHaveBeenCalled();
      expect(mockRouter.navigateByUrl).toHaveBeenCalledWith('/', {
        replaceUrl: true,
      });
    });

    it('returns to the page that asked for the sign-in, once', async () => {
      saveReturnUrl('/ana/novel?tab=1');
      queryParams.set('code', 'one-time-code-123');
      createComponent();
      await flushPromises();

      expect(mockRouter.navigateByUrl).toHaveBeenCalledWith(
        '/ana/novel?tab=1',
        { replaceUrl: true }
      );
      expect(takeReturnUrl('ana')).toBeNull();
    });

    it("goes home instead of to somebody else's page", async () => {
      saveReturnUrl('/bert/novel', 'bert');
      queryParams.set('code', 'one-time-code-123');
      createComponent();
      await flushPromises();

      expect(mockRouter.navigateByUrl).toHaveBeenCalledWith('/', {
        replaceUrl: true,
      });
    });

    it('should use window.location.origin when no server URL configured', async () => {
      mockSetupService.getServerUrl.mockReturnValue('');
      queryParams.set('code', 'code-123');
      createComponent();
      await flushPromises();

      expect(mockHttp.post).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/auth/exchange-code'),
        { code: 'code-123' }
      );
    });

    it('exchanges OIDC codes through the provider-specific endpoint', async () => {
      queryParams.set('code', 'oidc-one-time-code');
      queryParams.set('provider', 'oidc');
      createComponent();
      await flushPromises();

      expect(mockHttp.post).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/auth/oidc/exchange-code',
        { code: 'oidc-one-time-code' }
      );
    });
  });

  describe('error handling', () => {
    it.each([
      'github_auth_failed',
      'oidc_auth_failed',
      'some_unknown_error',
      // An Object.prototype key must not be taken for a known code.
      'constructor',
    ])('should show generic error message for error code %s', errorCode => {
      queryParams.set('error', errorCode);
      createComponent();

      expect(errorText()).toBe('Something went wrong. Please try again.');
    });

    it.each([
      ['access_denied', 'Sign-in was cancelled'],
      ['account_disabled', 'Your account has been disabled'],
    ])('says what happened for %s', (errorCode, text) => {
      queryParams.set('error', errorCode);
      createComponent();

      expect(errorText()).toContain(text);
    });

    it('explains that another account uses the email address when the email is in use', () => {
      queryParams.set('error', 'email_in_use');
      queryParams.set('provider', 'github');
      createComponent();
      fixture.detectChanges();

      const message =
        "This email address is already used by another Inkweld account, so GitHub sign-in can't continue. If that account is yours, sign in to it the way you usually do. If you don't recognize it, contact the administrator of this server.";
      expect(errorText()).toBe(message);
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.error h2')?.textContent?.trim()).toBe(
        'Sign-in failed'
      );
      expect(el.querySelector('.error p')?.textContent?.trim()).toBe(message);
      expect(mockHttp.post).not.toHaveBeenCalled();
      expect(mockAuthTokenService.setToken).not.toHaveBeenCalled();
    });

    it('shows the error in translations that load after it', () => {
      createComponent();
      const transloco = TestBed.inject(TranslocoService);
      transloco.setTranslation(
        { 'auth.oauthCallback.incomplete': 'Loaded later' },
        'en'
      );

      expect(errorText()).toBe('Loaded later');
    });

    it('should show error when no code or error param present', () => {
      createComponent();

      expect(errorText()).toBe(
        'The sign-in response was incomplete. Please try again.'
      );
    });

    it('should clear token and show error when code exchange fails', async () => {
      mockHttp.post.mockReturnValue(
        throwError(() => new Error('Network error'))
      );
      queryParams.set('code', 'bad-code');
      createComponent();
      await flushPromises();

      expect(mockAuthTokenService.clearToken).toHaveBeenCalled();
      expect(errorText()).toBe('Something went wrong. Please try again.');
    });

    it('renders the error UI when code exchange fails (zoneless regression)', async () => {
      // Zoneless regression: the failure path assigned the error (a plain
      // property) from an async continuation with no other state writes, so
      // the template never re-rendered and the spinner stayed up forever.
      // Rely on Angular's scheduler (no manual detectChanges after the async
      // work) and assert on the DOM.
      mockHttp.post.mockReturnValue(
        throwError(() => new Error('Network error'))
      );
      queryParams.set('code', 'bad-code');
      createComponent();
      fixture.autoDetectChanges();
      await flushPromises();
      await fixture.whenStable();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.error')).not.toBeNull();
      expect(el.textContent).toContain('Sign-in failed');
      expect(el.querySelector('mat-spinner')).toBeNull();
    });

    it('should clear token when user loading fails', async () => {
      mockUserService.loadCurrentUser.mockRejectedValue(
        new Error('User load failed')
      );
      queryParams.set('code', 'valid-code');
      createComponent();
      await flushPromises();

      expect(mockAuthTokenService.clearToken).toHaveBeenCalled();
      expect(errorText()).toBe('Something went wrong. Please try again.');
    });
  });

  describe('UI rendering', () => {
    it('should show spinner while processing', () => {
      queryParams.set('code', 'code-123');
      // Don't resolve the HTTP call to keep component in loading state
      mockHttp.post.mockReturnValue(new Subject());
      createComponent();

      expect(errorText()).toBeUndefined();
      const spinner = fixture.nativeElement.querySelector('mat-spinner');
      expect(spinner).toBeTruthy();
    });

    it('should show error UI when an error message is set', () => {
      queryParams.set('error', 'github_auth_failed');
      createComponent();
      fixture.detectChanges();

      const errorEl = fixture.nativeElement.querySelector('.error');
      expect(errorEl).toBeTruthy();
      expect(errorEl?.querySelector('h2')?.textContent?.trim()).toBe(
        'Sign-in failed'
      );
    });

    it('should show return link in error state', () => {
      queryParams.set('error', 'github_auth_failed');
      createComponent();
      fixture.detectChanges();

      const link = fixture.nativeElement.querySelector('.error a');
      expect(link).toBeTruthy();
      expect(link?.getAttribute('href')).toBe('/');
    });
  });
});
