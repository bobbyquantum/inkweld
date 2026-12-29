import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, InjectionToken } from '@angular/core';
import {
  type Passkey,
  type PasskeyListResponse,
  PasskeysService,
  type User,
} from '@inkweld/index';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { StorageContextService } from '@services/core/storage-context.service';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
  sendSignal as sendSignalType,
  startAuthentication as startAuthenticationType,
  startRegistration as startRegistrationType,
} from '@simplewebauthn/browser';
import {
  browserSupportsWebAuthn,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import { appUrl } from '@utils/app-base';
import { takeReturnUrlForNewProfile } from '@utils/return-url';
import { firstValueFrom } from 'rxjs';

import { REQUEST_AUTH_TOKEN } from '../../interceptors/auth.interceptor';

// Injection tokens for @simplewebauthn/browser functions.
// Providing these in tests avoids vi.mock() cross-file contamination
// issues in the shared-context Vitest runner (isolate:false + forks).
export const BROWSER_SUPPORTS_WEBAUTHN = new InjectionToken<() => boolean>(
  'BROWSER_SUPPORTS_WEBAUTHN',
  {
    factory: () => browserSupportsWebAuthn,
  }
);

export const START_REGISTRATION = new InjectionToken<
  typeof startRegistrationType
>('START_REGISTRATION', {
  factory: () => startRegistration,
});

export const START_AUTHENTICATION = new InjectionToken<
  typeof startAuthenticationType
>('START_AUTHENTICATION', {
  factory: () => startAuthentication,
});

export const SEND_SIGNAL = new InjectionToken<typeof sendSignalType>(
  'SEND_SIGNAL',
  {
    factory: () => sendSignal,
  }
);

export class PasskeyError extends Error {
  constructor(
    public code:
      | 'UNSUPPORTED'
      | 'CANCELLED'
      | 'NETWORK_ERROR'
      | 'VERIFICATION_FAILED'
      | 'NO_CREDENTIAL'
      | 'PENDING_APPROVAL'
      | 'ACCOUNT_REJECTED'
      | 'ACCOUNT_DISABLED'
      | 'UNKNOWN',
    message: string
  ) {
    super(message);
    this.name = 'PasskeyError';
  }
}

/**
 * Angular wrapper around the WebAuthn (passkey) flows.
 *
 * Uses `@simplewebauthn/browser` for the navigator.credentials interactions
 * and the auto-generated PasskeysService for the backend round-trips.
 */
@Injectable({
  providedIn: 'root',
})
export class PasskeyService {
  private readonly api = inject(PasskeysService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly storageContext = inject(StorageContextService);
  private readonly browserSupportsWebAuthn = inject(BROWSER_SUPPORTS_WEBAUTHN);
  private readonly startRegistration = inject(START_REGISTRATION);
  private readonly startAuthentication = inject(START_AUTHENTICATION);
  private readonly sendSignal = inject(SEND_SIGNAL);

  /**
   * Returns true if the current browser exposes the WebAuthn API.
   */
  isSupported(): boolean {
    return this.browserSupportsWebAuthn();
  }

  /**
   * Abort an in-progress passkey login ceremony (e.g. user taps "Cancel").
   * The pending `login()` promise will reject with a `CANCELLED` PasskeyError.
   * If no ceremony is in progress this is a no-op.
   */
  abortLogin(): void {
    WebAuthnAbortService.cancelCeremony();
  }

  /**
   * Register a new passkey for the currently authenticated user, or for the
   * account `token` belongs to: a sign-up passes the token it was given, as
   * another tab may have signed in as somebody else since.
   */
  async register(
    name?: string,
    { token }: { token?: string } = {}
  ): Promise<void> {
    if (!this.isSupported()) {
      throw new PasskeyError(
        'UNSUPPORTED',
        'This browser does not support passkeys.'
      );
    }

    const context = new HttpContext().set(REQUEST_AUTH_TOKEN, token ?? null);

    let options: PublicKeyCredentialCreationOptionsJSON;
    try {
      const startResp = await firstValueFrom(
        this.api.startPasskeyRegistration('body', false, { context })
      );
      options = startResp as unknown as PublicKeyCredentialCreationOptionsJSON;
    } catch (err) {
      throw this.toPasskeyError(err, 'Failed to start passkey registration.');
    }

    let attestation: RegistrationResponseJSON;
    try {
      attestation = await this.startRegistration({ optionsJSON: options });
    } catch (err) {
      throw this.toBrowserError(err);
    }

    try {
      await firstValueFrom(
        this.api.finishPasskeyRegistration(
          {
            response: attestation as unknown as Record<string, unknown>,
            name,
          },
          'body',
          false,
          { context }
        )
      );
    } catch (err) {
      throw this.toPasskeyError(err, 'Failed to verify passkey registration.');
    }
  }

  /**
   * Authenticate with a passkey (discoverable credential / usernameless).
   *
   * On success the returned JWT is stored in `AuthTokenService` for the
   * active server context and the resolved user is returned to the caller.
   *
   * When the login belongs to another author than the active profile's, it
   * moves to that author's own profile and the app reloads into it. Pass
   * `reloadOnProfileChange: false` to stay on the page (the profile is still
   * switched), e.g. when a flow carries on after signing in.
   */
  async login({
    reloadOnProfileChange = true,
  }: { reloadOnProfileChange?: boolean } = {}): Promise<User> {
    if (!this.isSupported()) {
      throw new PasskeyError(
        'UNSUPPORTED',
        'This browser does not support passkeys.'
      );
    }

    let options: PublicKeyCredentialRequestOptionsJSON;
    try {
      const startResp = await firstValueFrom(this.api.startPasskeyLogin());
      options = startResp as unknown as PublicKeyCredentialRequestOptionsJSON;
    } catch (err) {
      throw this.toPasskeyError(err, 'Failed to start passkey login.');
    }

    let assertion: AuthenticationResponseJSON;
    try {
      assertion = await this.startAuthentication({ optionsJSON: options });
    } catch (err) {
      throw this.toBrowserError(err);
    }

    try {
      const result = await firstValueFrom(
        this.api.finishPasskeyLogin({
          response: assertion as unknown as Record<string, unknown>,
        })
      );

      if (!result.token || !result.user) {
        throw new PasskeyError(
          'VERIFICATION_FAILED',
          'Server did not return a session token.'
        );
      }

      this.authTokenService.setToken(result.token);
      this.bindServerLogin(result.user, reloadOnProfileChange);
      return result.user;
    } catch (err) {
      if (err instanceof PasskeyError) throw err;
      const passkeyError = this.toPasskeyError(
        err,
        'Failed to verify passkey login.'
      );
      // The server no longer knows this credential (deleted passkey, wiped
      // account, ...). Tell the browser so the authenticator can drop the
      // phantom passkey instead of offering it again on the next login.
      if (
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        passkeyError.message.toLowerCase().includes('unknown credential') &&
        options.rpId
      ) {
        this.signalUnknownCredential(options.rpId, assertion.id);
      }
      throw passkeyError;
    }
  }

  /**
   * Mirror UserService.login: bind the login to a server profile. A
   * different author than the profile's owner is moved to their own
   * profile, and the app reloads into that storage context unless the
   * caller asked to stay on the page.
   */
  private bindServerLogin(user: User, reloadOnProfileChange: boolean): void {
    const activeConfig = this.storageContext.getActiveConfig();
    if (activeConfig?.type !== 'server') return;
    const bound = this.storageContext.adoptServerLogin({
      name: user.name ?? user.username,
      username: user.username,
    });
    if (!bound.forkedFrom) return;
    this.authTokenService.moveToken(bound.forkedFrom, bound.config.id);
    if (reloadOnProfileChange) {
      globalThis.location.assign(appUrl(takeReturnUrlForNewProfile()));
    }
  }

  /** List passkeys registered for the current user. */
  list(): Promise<PasskeyListResponse> {
    return firstValueFrom(this.api.listPasskeys());
  }

  /**
   * Delete a passkey.
   *
   * After the server forgets the credential, the WebAuthn Signal API is used
   * (best effort) to ask the browser/authenticator to remove its copy too, so
   * the deleted passkey stops showing up in the login picker.
   */
  async delete(passkey: Passkey, rpId: string): Promise<void> {
    await firstValueFrom(this.api.deletePasskey(passkey.id));
    this.signalUnknownCredential(rpId, passkey.credentialId);
  }

  /** Rename a passkey. */
  async rename(id: string, name: string): Promise<void> {
    await firstValueFrom(this.api.renamePasskey(id, { name }));
  }

  // ---- Signal helpers ----

  /**
   * Fire-and-forget `signalUnknownCredential`. @simplewebauthn/browser rejects
   * on browsers without Signal API support, and nothing else that can go wrong
   * here matters to the caller's flow, so every error is dropped.
   */
  private signalUnknownCredential(rpID: string, credentialID: string): void {
    void this.sendSignal({
      signalName: 'unknownCredential',
      rpID,
      credentialID,
    }).catch(() => undefined);
  }

  // ---- Error helpers ----

  private toBrowserError(err: unknown): PasskeyError {
    // Errors thrown by @simplewebauthn/browser surface DOMException-style
    // names (NotAllowedError, AbortError, etc.). User cancellation is the
    // most common case and should not be treated as a hard failure.
    if (err instanceof Error) {
      if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
        return new PasskeyError('CANCELLED', 'Passkey prompt was cancelled.');
      }
      return new PasskeyError('UNKNOWN', err.message);
    }
    return new PasskeyError('UNKNOWN', 'Passkey operation failed.');
  }

  private toPasskeyError(err: unknown, fallback: string): PasskeyError {
    if (err instanceof PasskeyError) return err;

    // Surface backend gating responses as typed codes so callers (esp. the
    // login dialog) can route the user to /approval-pending instead of just
    // painting the raw error string in red. The backend handlers in
    // passkey.routes.ts return:
    //   403 'Account pending approval' — user not yet approved
    //   403 code ACCOUNT_REJECTED       — registration rejected by an admin
    //   403 'Account is disabled'      — user disabled by admin
    // Anything else 4xx/5xx falls through to NETWORK_ERROR.
    if (err instanceof HttpErrorResponse) {
      return this.httpToPasskeyError(err);
    }

    const message = err instanceof Error ? err.message : fallback;
    return new PasskeyError('NETWORK_ERROR', message);
  }

  private httpToPasskeyError(err: HttpErrorResponse): PasskeyError {
    const body =
      typeof err.error === 'object' && err.error !== null
        ? (err.error as { error?: string; code?: string })
        : undefined;
    const serverMessage = body?.error || err.message;
    if (err.status !== 403) {
      return new PasskeyError('NETWORK_ERROR', serverMessage);
    }
    if (body?.code === 'ACCOUNT_REJECTED') {
      return new PasskeyError('ACCOUNT_REJECTED', serverMessage);
    }
    const lower = (serverMessage || '').toLowerCase();
    if (lower.includes('pending approval')) {
      return new PasskeyError('PENDING_APPROVAL', serverMessage);
    }
    if (lower.includes('disabled')) {
      return new PasskeyError('ACCOUNT_DISABLED', serverMessage);
    }
    return new PasskeyError('NETWORK_ERROR', serverMessage);
  }
}
