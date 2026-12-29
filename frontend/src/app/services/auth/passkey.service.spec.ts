import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpErrorResponse } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PasskeyListResponse, User } from '@inkweld/index';
import { PasskeysService } from '@inkweld/index';
import { WebAuthnAbortService } from '@simplewebauthn/browser';
import { saveReturnUrl } from '@utils/return-url';
import type { Observable } from 'rxjs';
import { of, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { REQUEST_AUTH_TOKEN } from '../../interceptors/auth.interceptor';
import { StorageContextService } from '../core/storage-context.service';
import { AuthTokenService } from './auth-token.service';
import {
  BROWSER_SUPPORTS_WEBAUTHN,
  PasskeyService,
  SEND_SIGNAL,
  START_AUTHENTICATION,
  START_REGISTRATION,
} from './passkey.service';

// Helpers to return observables without fighting TypeScript's strict
// HttpEvent<T> wrapping that the generated Angular API client uses.
function obs<T>(value: T): Observable<never> {
  return of(value) as unknown as Observable<never>;
}

function errObs(err: unknown): Observable<never> {
  return throwError(() => err);
}

// ─── Fake data ────────────────────────────────────────────────────────────────

const fakeRegistrationOptions = {
  challenge: 'reg-challenge',
  rp: { id: 'localhost', name: 'Test' },
};
const fakeAttestation = {
  id: 'cred-id',
  rawId: 'cred-id',
  response: {},
  type: 'public-key',
};

const fakeLoginOptions = {
  challenge: 'login-challenge',
  rpId: 'localhost',
};
const fakeAssertion = {
  id: 'cred-id',
  rawId: 'cred-id',
  response: {},
  type: 'public-key',
};

const fakeUser: User = {
  id: '1',
  username: 'testuser',
  name: 'Test User',
  email: 'test@example.com',
  approved: true,
  enabled: true,
  isAdmin: false,
};

const fakeToken = 'jwt-token-123';

const fakePasskeys: PasskeyListResponse = {
  rpId: 'localhost',
  passkeys: [
    {
      id: 'pk-1',
      credentialId: 'cred-id',
      name: 'My Key',
      deviceType: 'multiDevice',
      backedUp: true,
      createdAt: 1700000000,
    },
  ],
};

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('PasskeyService', () => {
  let service: PasskeyService;
  let passkeyApi: MockedObject<PasskeysService>;
  let authTokenService: MockedObject<AuthTokenService>;
  let storageContext: MockedObject<StorageContextService>;

  // Plain vi.fn() stubs provided via Angular DI — completely isolated from
  // vi.mock() and immune to cross-file vi.clearAllMocks()/vi.resetAllMocks().
  let fakeBrowserSupportsWebAuthn: ReturnType<typeof vi.fn>;
  let fakeStartRegistration: ReturnType<typeof vi.fn>;
  let fakeStartAuthentication: ReturnType<typeof vi.fn>;
  let fakeSendSignal: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    passkeyApi = {
      startPasskeyRegistration: vi.fn(),
      finishPasskeyRegistration: vi.fn(),
      startPasskeyLogin: vi.fn(),
      finishPasskeyLogin: vi.fn(),
      listPasskeys: vi.fn(),
      deletePasskey: vi.fn(),
      renamePasskey: vi.fn(),
    } as unknown as MockedObject<PasskeysService>;

    authTokenService = {
      setToken: vi.fn(),
      moveToken: vi.fn(),
    } as unknown as MockedObject<AuthTokenService>;

    storageContext = {
      getActiveConfig: vi
        .fn()
        .mockReturnValue({ id: 'server-1', type: 'server' }),
      updateConfigUserProfile: vi.fn(),
      adoptServerLogin: vi.fn().mockReturnValue({
        config: { id: 'server-1' },
        forkedFrom: null,
      }),
    } as unknown as MockedObject<StorageContextService>;

    fakeBrowserSupportsWebAuthn = vi.fn().mockReturnValue(true);
    fakeStartRegistration = vi.fn().mockResolvedValue(fakeAttestation);
    fakeStartAuthentication = vi.fn().mockResolvedValue(fakeAssertion);
    fakeSendSignal = vi.fn().mockResolvedValue(undefined);

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        PasskeyService,
        { provide: PasskeysService, useValue: passkeyApi },
        { provide: AuthTokenService, useValue: authTokenService },
        { provide: StorageContextService, useValue: storageContext },
        // Provide fake browser functions via DI — no vi.mock() needed.
        {
          provide: BROWSER_SUPPORTS_WEBAUTHN,
          useValue: fakeBrowserSupportsWebAuthn,
        },
        { provide: START_REGISTRATION, useValue: fakeStartRegistration },
        { provide: START_AUTHENTICATION, useValue: fakeStartAuthentication },
        { provide: SEND_SIGNAL, useValue: fakeSendSignal },
      ],
    }).compileComponents();

    service = TestBed.inject(PasskeyService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  // ── isSupported ────────────────────────────────────────────────────────────

  describe('isSupported()', () => {
    it('returns true when browserSupportsWebAuthn returns true', () => {
      fakeBrowserSupportsWebAuthn.mockReturnValue(true);
      expect(service.isSupported()).toBe(true);
    });

    it('returns false when browserSupportsWebAuthn returns false', () => {
      fakeBrowserSupportsWebAuthn.mockReturnValue(false);
      expect(service.isSupported()).toBe(false);
    });
  });

  // ── register() ────────────────────────────────────────────────────────────

  describe('register()', () => {
    it('completes successfully when all steps succeed', async () => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        obs(fakeRegistrationOptions)
      );
      fakeStartRegistration.mockResolvedValue(fakeAttestation);
      passkeyApi.finishPasskeyRegistration.mockReturnValue(
        obs({ verified: true, passkey: { id: 'pk-1' } })
      );

      await expect(service.register('My Key')).resolves.toBeUndefined();
      expect(passkeyApi.startPasskeyRegistration).toHaveBeenCalledOnce();
      expect(fakeStartRegistration).toHaveBeenCalledWith({
        optionsJSON: fakeRegistrationOptions,
      });
      expect(passkeyApi.finishPasskeyRegistration).toHaveBeenCalledOnce();
    });

    it.each([
      ['the given token', { token: 'sign-up-token' }, 'sign-up-token'],
      ['the stored session by default', undefined, null],
    ])('sends both requests with %s', async (_, options, expected) => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        obs(fakeRegistrationOptions)
      );
      passkeyApi.finishPasskeyRegistration.mockReturnValue(
        obs({ verified: true, passkey: { id: 'pk-1' } })
      );

      await service.register('My Key', options);

      const sentWith = [
        passkeyApi.startPasskeyRegistration.mock.calls[0][2],
        passkeyApi.finishPasskeyRegistration.mock.calls[0][3],
      ].map(sent => sent?.context?.get(REQUEST_AUTH_TOKEN));
      expect(sentWith).toEqual([expected, expected]);
    });

    it('throws UNSUPPORTED when browser does not support passkeys', async () => {
      fakeBrowserSupportsWebAuthn.mockReturnValue(false);
      await expect(service.register()).rejects.toMatchObject({
        code: 'UNSUPPORTED',
      });
    });

    it('throws NETWORK_ERROR when startPasskeyRegistration fails', async () => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        errObs(new Error('Network error'))
      );
      await expect(service.register()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    it('throws CANCELLED when startRegistration throws NotAllowedError', async () => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        obs(fakeRegistrationOptions)
      );
      const err = Object.assign(new Error('User cancelled'), {
        name: 'NotAllowedError',
      });
      fakeStartRegistration.mockRejectedValue(err);

      await expect(service.register()).rejects.toMatchObject({
        code: 'CANCELLED',
      });
    });

    it('throws CANCELLED when startRegistration throws AbortError', async () => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        obs(fakeRegistrationOptions)
      );
      const err = Object.assign(new Error('Aborted'), { name: 'AbortError' });
      fakeStartRegistration.mockRejectedValue(err);

      await expect(service.register()).rejects.toMatchObject({
        code: 'CANCELLED',
      });
    });

    it('throws NETWORK_ERROR when finishPasskeyRegistration fails', async () => {
      passkeyApi.startPasskeyRegistration.mockReturnValue(
        obs(fakeRegistrationOptions)
      );
      fakeStartRegistration.mockResolvedValue(fakeAttestation);
      passkeyApi.finishPasskeyRegistration.mockReturnValue(
        errObs(new Error('Server error'))
      );

      await expect(service.register()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });
  });

  // ── login() ───────────────────────────────────────────────────────────────

  describe('login()', () => {
    it('returns the user and stores the token on success', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        obs({ token: fakeToken, user: fakeUser })
      );

      const result = await service.login();

      expect(result).toEqual(fakeUser);
      expect(authTokenService.setToken).toHaveBeenCalledWith(fakeToken);
      expect(storageContext.adoptServerLogin).toHaveBeenCalledWith({
        name: 'Test User',
        username: 'testuser',
      });
      expect(authTokenService.moveToken).not.toHaveBeenCalled();
    });

    describe('when the login belongs to another author', () => {
      let assign: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
        fakeStartAuthentication.mockResolvedValue(fakeAssertion);
        passkeyApi.finishPasskeyLogin.mockReturnValue(
          obs({ token: fakeToken, user: fakeUser })
        );
        storageContext.adoptServerLogin.mockReturnValue({
          config: { id: 'server-1-testuser' },
          forkedFrom: 'server-1',
        } as ReturnType<StorageContextService['adoptServerLogin']>);
        assign = vi.fn();
        vi.stubGlobal('location', { ...globalThis.location, assign });
      });

      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it('moves the token to their profile and reloads into it', async () => {
        await service.login();

        expect(authTokenService.moveToken).toHaveBeenCalledWith(
          'server-1',
          'server-1-testuser'
        );
        expect(assign).toHaveBeenCalled();
      });

      it('reloads on the page that asked for the login', async () => {
        saveReturnUrl('/oauth/authorize?client_id=app');

        await service.login();

        expect(assign).toHaveBeenCalledWith('/oauth/authorize?client_id=app');
      });

      it('stays on the page with reloadOnProfileChange: false', async () => {
        const result = await service.login({ reloadOnProfileChange: false });

        expect(result).toEqual(fakeUser);
        expect(authTokenService.moveToken).toHaveBeenCalledWith(
          'server-1',
          'server-1-testuser'
        );
        expect(assign).not.toHaveBeenCalled();
      });
    });

    it('throws UNSUPPORTED when browser does not support passkeys', async () => {
      fakeBrowserSupportsWebAuthn.mockReturnValue(false);
      await expect(service.login()).rejects.toMatchObject({
        code: 'UNSUPPORTED',
      });
    });

    it('throws NETWORK_ERROR when startPasskeyLogin fails', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(
        errObs(new Error('Network error'))
      );
      await expect(service.login()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    it('throws CANCELLED when startAuthentication throws NotAllowedError', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      const err = Object.assign(new Error('Cancelled'), {
        name: 'NotAllowedError',
      });
      fakeStartAuthentication.mockRejectedValue(err);

      await expect(service.login()).rejects.toMatchObject({
        code: 'CANCELLED',
      });
    });

    it('throws CANCELLED when startAuthentication throws AbortError', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      const err = Object.assign(new Error('Aborted'), { name: 'AbortError' });
      fakeStartAuthentication.mockRejectedValue(err);

      await expect(service.login()).rejects.toMatchObject({
        code: 'CANCELLED',
      });
    });

    it('throws NETWORK_ERROR when finishPasskeyLogin fails', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        errObs(new Error('Server error'))
      );

      await expect(service.login()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    it('signals unknownCredential when the server rejects the credential id', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        errObs(
          new HttpErrorResponse({
            status: 401,
            statusText: 'Unauthorized',
            error: { error: 'Unknown credential' },
          })
        )
      );

      await expect(service.login()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
      expect(fakeSendSignal).toHaveBeenCalledWith({
        signalName: 'unknownCredential',
        rpID: 'localhost',
        credentialID: 'cred-id',
      });
    });

    it('does not signal on other 401 failures', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        errObs(
          new HttpErrorResponse({
            status: 401,
            statusText: 'Unauthorized',
            error: { error: 'Authentication verification failed' },
          })
        )
      );

      await expect(service.login()).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
      expect(fakeSendSignal).not.toHaveBeenCalled();
    });

    it('throws PENDING_APPROVAL on 403 with pending-approval message', async () => {
      // Simulate the backend's 403 response from passkey.routes.ts:275 so the
      // login dialog can route the user to /approval-pending instead of just
      // displaying raw red error text.
      const httpError = new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden',
        error: { error: 'Account pending approval' },
      });
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(errObs(httpError));

      await expect(service.login()).rejects.toMatchObject({
        code: 'PENDING_APPROVAL',
        message: 'Account pending approval',
      });
    });

    it('throws ACCOUNT_REJECTED on 403 with the rejected code', async () => {
      const httpError = new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden',
        error: {
          error: 'Account registration was not approved',
          code: 'ACCOUNT_REJECTED',
        },
      });
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(errObs(httpError));

      await expect(service.login()).rejects.toMatchObject({
        code: 'ACCOUNT_REJECTED',
        message: 'Account registration was not approved',
      });
    });

    it('throws ACCOUNT_DISABLED on 403 with disabled message', async () => {
      const httpError = new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden',
        error: { error: 'Account is disabled' },
      });
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(errObs(httpError));

      await expect(service.login()).rejects.toMatchObject({
        code: 'ACCOUNT_DISABLED',
      });
    });

    it('throws VERIFICATION_FAILED when server returns no token', async () => {
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        obs({ token: null, user: null })
      );

      await expect(service.login()).rejects.toMatchObject({
        code: 'VERIFICATION_FAILED',
      });
    });

    it('uses username as name fallback when user.name is absent', async () => {
      const userNoName: User = { ...fakeUser, name: undefined };
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        obs({ token: fakeToken, user: userNoName })
      );

      await service.login();

      expect(storageContext.adoptServerLogin).toHaveBeenCalledWith({
        name: 'testuser',
        username: 'testuser',
      });
    });

    it('skips binding a profile when no active config', async () => {
      storageContext.getActiveConfig.mockReturnValue(null);
      passkeyApi.startPasskeyLogin.mockReturnValue(obs(fakeLoginOptions));
      fakeStartAuthentication.mockResolvedValue(fakeAssertion);
      passkeyApi.finishPasskeyLogin.mockReturnValue(
        obs({ token: fakeToken, user: fakeUser })
      );

      await service.login();

      expect(storageContext.adoptServerLogin).not.toHaveBeenCalled();
    });
  });

  // ── abortLogin() ──────────────────────────────────────────────────────────

  describe('abortLogin()', () => {
    it('cancels the ceremony in progress', () => {
      const cancel = vi.spyOn(WebAuthnAbortService, 'cancelCeremony');

      service.abortLogin();

      expect(cancel).toHaveBeenCalledOnce();
      cancel.mockRestore();
    });
  });

  // ── list() ────────────────────────────────────────────────────────────────
  describe('list()', () => {
    it('returns passkeys from the API', async () => {
      passkeyApi.listPasskeys.mockReturnValue(obs(fakePasskeys));
      await expect(service.list()).resolves.toEqual(fakePasskeys);
    });
  });

  // ── delete() ──────────────────────────────────────────────────────────────

  describe('delete()', () => {
    const passkey = {
      id: 'pk-1',
      credentialId: 'cred-abc',
      backedUp: false,
      createdAt: 0,
    };

    it('calls deletePasskey with the passkey id', async () => {
      passkeyApi.deletePasskey.mockReturnValue(obs(undefined));
      await service.delete(passkey, 'example.com');
      expect(passkeyApi.deletePasskey).toHaveBeenCalledWith('pk-1');
    });

    it('signals unknownCredential to the browser after a successful delete', async () => {
      passkeyApi.deletePasskey.mockReturnValue(obs(undefined));
      await service.delete(passkey, 'example.com');
      expect(fakeSendSignal).toHaveBeenCalledWith({
        signalName: 'unknownCredential',
        rpID: 'example.com',
        credentialID: 'cred-abc',
      });
    });

    it('does not signal when the delete request fails', async () => {
      passkeyApi.deletePasskey.mockReturnValue(errObs(new Error('boom')));
      await expect(service.delete(passkey, 'example.com')).rejects.toThrow();
      expect(fakeSendSignal).not.toHaveBeenCalled();
    });

    it('swallows sendSignal rejections', async () => {
      passkeyApi.deletePasskey.mockReturnValue(obs(undefined));
      fakeSendSignal.mockRejectedValue(new Error('unsupported'));
      await expect(
        service.delete(passkey, 'example.com')
      ).resolves.toBeUndefined();
    });
  });

  // ── rename() ──────────────────────────────────────────────────────────────

  describe('rename()', () => {
    it('calls renamePasskey with id and name', async () => {
      passkeyApi.renamePasskey.mockReturnValue(obs(undefined));
      await service.rename('pk-1', 'New Name');
      expect(passkeyApi.renamePasskey).toHaveBeenCalledWith('pk-1', {
        name: 'New Name',
      });
    });
  });
});
