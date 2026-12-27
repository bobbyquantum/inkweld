import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import {
  AuthenticationService,
  type UpdateProfileRequest,
  type User,
  UsersService,
} from '@inkweld/index';
import { appUrl, isHomeAssistantIngress } from '@utils/app-base';
import { takeReturnUrl, takeReturnUrlForNewProfile } from '@utils/return-url';
import { waitAtMost } from '@utils/wait-at-most';
import {
  catchError,
  firstValueFrom,
  type Observable,
  retry,
  shareReplay,
  tap,
  throwError,
  timeout,
} from 'rxjs';

import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { StorageService } from '../local/storage.service';
import {
  type ReconnectAttemptResult,
  ReconnectScheduler,
} from '../sync/reconnect-scheduler';

export class UserServiceError extends Error {
  constructor(
    public code:
      | 'NETWORK_ERROR'
      | 'SESSION_EXPIRED'
      | 'SERVER_ERROR'
      | 'LOGIN_FAILED'
      | 'ACCOUNT_PENDING'
      | 'ACCOUNT_REJECTED'
      | 'ACCESS_DENIED',
    message: string
  ) {
    super(message);
    this.name = 'UserServiceError';
  }
}

const USER_CACHE_DB_BASE_NAME = 'userCache';

const CACHE_KEY = 'currentUser';
const MAX_RETRIES = 3;
/**
 * How long a page waits for the server to confirm the person remembered on
 * this device. What is stored here opens without an answer, and a server out
 * of reach (a home server while away, VPN off) often gives none at all: the
 * request just hangs.
 */
const REMEMBERED_USER_WAIT_MS = 4_000;
/** The same with nobody remembered, when only the sign-in can be shown. */
const UNKNOWN_USER_WAIT_MS = 15_000;
/** A re-check without an answer gives up, so that the next one can start. */
const RECHECK_WAIT_MS = 30_000;
/** Signing out doesn't wait any longer for what is done before it. */
const LOGOUT_TASKS_WAIT_MS = 3_000;
/** How long someone found to have no picture is not asked about again */
const MISSING_AVATAR_MS = 5 * 60_000;
/**
 * Set when someone signs out behind Home Assistant ingress, so the next load
 * doesn't sign them straight back in. Per tab (sessionStorage): opening
 * Inkweld from the HA sidebar again starts a fresh sign-in.
 */
const INGRESS_SIGNED_OUT_KEY = 'inkweld.ingressSignedOut';
@Injectable({
  providedIn: 'root',
})
export class UserService {
  private readonly dialog = inject(MatDialog);
  private readonly http = inject(HttpClient);
  private readonly userAPI = inject(UsersService);
  private readonly authenticationService = inject(AuthenticationService);
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);
  private readonly logger = inject(LoggerService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly storageContext = inject(StorageContextService);
  private readonly destroyRef = inject(DestroyRef);

  /** What is done before a sign-out, see {@link beforeLogout} */
  private readonly logoutTasks = new Set<() => Promise<void>>();

  /** Avatar requests under way, and the answers for people without one */
  private readonly avatarRequests = new Map<
    string,
    { blob: Observable<Blob>; until: number }
  >();

  /**
   * Re-checks the session once the server is reachable again, after a start
   * that had to fall back to the cached user (opened offline). Without it a
   * revoked or expired session would go unnoticed until the next reload.
   */
  private sessionRecheck: ReconnectScheduler | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.stopSessionRecheck());
  }

  private get userCacheConfig() {
    return {
      dbName: this.storageContext.prefixDbName(USER_CACHE_DB_BASE_NAME),
      version: 1,
      stores: {
        users: null,
      },
    } as const;
  }

  readonly currentUser = signal<User>({
    id: '',
    name: 'anonymous',
    username: 'anonymous',
    enabled: false,
  });
  readonly isLoading = signal(false);
  readonly error = signal<UserServiceError | undefined>(undefined);
  readonly isAuthenticated = computed(
    () => !!this.currentUser() && this.currentUser().username !== 'anonymous'
  );
  readonly initialized = signal(false);

  /** The active profile's cache. StorageService keeps the connection. */
  private userCache(): Promise<IDBDatabase> {
    return this.storage.initializeDatabase(this.userCacheConfig);
  }

  async openSettingsDialog(): Promise<void> {
    this.isLoading.set(true);
    try {
      // Loaded on demand: the settings dialog pulls in the project-settings
      // tab and, through it, the auto-snapshot scheduler and DocumentService
      // (the whole editor stack). A static import here would put all of that
      // in the initial bundle because UserService is injected at bootstrap.
      const { UserSettingsDialogComponent } =
        await import('@dialogs/user-settings-dialog/user-settings-dialog.component');
      await firstValueFrom(
        this.dialog
          .open(UserSettingsDialogComponent, {
            width: '900px',
            disableClose: true,
          })
          .afterClosed()
      );
    } catch (error) {
      this.logger.error('UserService', 'Settings dialog error', error);
      throw new UserServiceError(
        'SERVER_ERROR',
        'Failed to open settings dialog'
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  async hasCachedUser(): Promise<boolean> {
    if (!this.storage.isAvailable()) {
      return false;
    }
    const cachedUser = await this.getCachedUser();
    return !!cachedUser;
  }

  /** Who was last signed in on this profile, or null */
  async getCachedUsername(): Promise<string | null> {
    if (!this.storage.isAvailable()) return null;
    const username = (await this.getCachedUser())?.username;
    return username && username !== 'anonymous' ? username : null;
  }

  /**
   * Whether the remembered user is shown because the server was out of reach,
   * and the server is being asked again in the background.
   */
  isRecheckingSession(): boolean {
    return !!this.sessionRecheck?.isActive && this.isAuthenticated();
  }

  async loadCurrentUser(): Promise<void> {
    if (!this.initialized()) {
      this.initialized.set(true);
    }

    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      let cachedUser: User | undefined;

      // Try cached user first if storage is available - show immediately for fast UI
      if (this.storage.isAvailable()) {
        cachedUser = await this.getCachedUser();
        if (cachedUser && cachedUser.username !== 'anonymous') {
          this.currentUser.set(cachedUser);
          // Don't return - continue to validate/refresh from server
        }
      }

      // Always try to fetch from API to validate session and get fresh data
      await this.fetchAndRefreshUser(cachedUser);
    } catch (err) {
      const error =
        err instanceof UserServiceError
          ? err
          : new UserServiceError('SERVER_ERROR', 'Failed to load user data');
      this.error.set(error);
      this.logger.error('UserService', 'User loading error', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  private async fetchAndRefreshUser(cachedUser?: User): Promise<void> {
    const remembered = !!cachedUser && cachedUser.username !== 'anonymous';
    const token = this.authTokenService.getToken();
    try {
      const user = await firstValueFrom(
        this.userAPI.getCurrentUser().pipe(
          retry(MAX_RETRIES),
          timeout(remembered ? REMEMBERED_USER_WAIT_MS : UNKNOWN_USER_WAIT_MS),
          catchError((error: unknown) => {
            const userError = this.formatError(error);
            // If we have cached user and it's a network/server error, use cache
            if (
              remembered &&
              (userError.code === 'NETWORK_ERROR' ||
                userError.code === 'SERVER_ERROR')
            ) {
              this.logger.warn(
                'UserService',
                'Server unavailable, using cached user'
              );
              return throwError(() => new Error('Refresh failed, using cache'));
            }
            // Auth errors (SESSION_EXPIRED, ACCESS_DENIED) propagate; the
            // outer catch clears the cached user before rethrowing.
            this.error.set(userError);
            return throwError(() => userError);
          })
        )
      );
      this.logger.debug('UserService', 'User result', user);
      if (user) {
        await this.processUserResult(user, token);
      }
    } catch (refreshErr) {
      // If refresh failed but we have cache (network issue), that's OK
      const canRecover =
        refreshErr instanceof Error &&
        refreshErr.message === 'Refresh failed, using cache';
      if (canRecover && remembered) {
        this.logger.info(
          'UserService',
          'Using cached user due to network error'
        );
        this.startSessionRecheck();
      } else if (!canRecover) {
        if (await this.recoverFromRejectedSession(refreshErr, token)) return;
        throw refreshErr;
      }
    }
  }

  private startSessionRecheck(): void {
    // The refresh can fail after the service is gone, and nothing would stop a
    // recheck started then.
    if (this.destroyRef.destroyed || this.sessionRecheck?.isActive) return;
    this.sessionRecheck = new ReconnectScheduler({
      attempt: () => this.recheckSession(),
      log: message => this.logger.info('UserService', `${message} (session)`),
    });
    this.sessionRecheck.start();
  }

  private stopSessionRecheck(): void {
    this.sessionRecheck?.stop();
    this.sessionRecheck = null;
  }

  /** One attempt of {@link sessionRecheck}: fetch `/users/me` once. */
  private async recheckSession(): Promise<ReconnectAttemptResult> {
    if (!this.isAuthenticated() || !this.authTokenService.getToken()) {
      return 'stop';
    }
    const token = this.authTokenService.getToken();
    try {
      const user = await firstValueFrom(
        this.userAPI.getCurrentUser().pipe(timeout(RECHECK_WAIT_MS))
      );
      await this.processUserResult(user, token);
      return 'connected';
    } catch (error) {
      const userError = this.formatError(error);
      if (
        userError.code === 'NETWORK_ERROR' ||
        userError.code === 'SERVER_ERROR'
      ) {
        return 'retry';
      }
      this.error.set(userError);
      await this.recoverFromRejectedSession(userError, token);
      return 'stop';
    }
  }

  /**
   * The server rejected the session (401) or the account itself (403
   * disabled). The cached user was already pushed into the signal for fast
   * paint, so without this the app kept treating a dead session as signed
   * in: isAuthenticated() stayed true and the auth guard let the navigation
   * through. Clear token and cache so the next check sees an anonymous user.
   *
   * Returns true when the session was replaced: by one that began after the
   * request with `token` went out, or behind HA ingress, where a rejected
   * token (expired, or another HA user's on a shared browser) is swapped for
   * the current HA user's rather than ending in a sign-out.
   */
  private async recoverFromRejectedSession(
    err: unknown,
    token: string | null
  ): Promise<boolean> {
    if (
      !(err instanceof UserServiceError) ||
      (err.code !== 'SESSION_EXPIRED' && err.code !== 'ACCESS_DENIED')
    ) {
      return false;
    }
    if (await this.followNewSession(token)) return true;
    if (err.code === 'SESSION_EXPIRED' && isHomeAssistantIngress()) {
      // Drop only the token: the profile stays bound to its user, so the
      // sign-in below can move a different HA user to their own profile.
      this.authTokenService.clearToken();
      if (await this.signInThroughIngress()) {
        this.error.set(undefined);
        return true;
      }
    }
    await this.clearCurrentUser();
    return false;
  }

  /**
   * The answer to a request that went out with `token` (none when signed out)
   * says nothing about somebody who has signed in since, here or in another
   * tab. Asks the server about that session, and returns false if there is none.
   */
  private async followNewSession(token: string | null): Promise<boolean> {
    const current = this.authTokenService.getToken();
    if (!current || current === token) return false;
    this.error.set(undefined);
    await this.fetchAndRefreshUser();
    return true;
  }

  private async processUserResult(
    user: User,
    token: string | null
  ): Promise<void> {
    if (user.username === 'anonymous') {
      if (await this.followNewSession(token)) return;
      if (await this.signInThroughIngress()) return;
      this.logger.debug(
        'UserService',
        'Received anonymous user - not authenticated'
      );
      await this.clearCurrentUser();
      this.currentUser.set(user);
    } else {
      this.logger.debug('UserService', 'Saving user', user);
      await this.setCurrentUser(user);
    }
  }

  async setCurrentUser(user: User): Promise<void> {
    // Any sign-in (password, passkey, OAuth, ingress) ends a sign-out.
    if (user.username !== 'anonymous') {
      this.setIngressSignedOut(false);
    }
    if (this.storage.isAvailable()) {
      try {
        const db = await this.userCache();
        await this.storage.put(db, 'users', user, CACHE_KEY);
      } catch (error) {
        this.logger.warn('UserService', 'Failed to cache user', error);
      }
    }
    this.currentUser.set(user);
  }

  /**
   * Update the current user's profile (display name and/or email).
   * Returns the updated user.
   */
  async updateProfile(data: UpdateProfileRequest): Promise<User> {
    const updatedUser = await firstValueFrom(this.userAPI.updateProfile(data));
    await this.setCurrentUser(updatedUser);
    return updatedUser;
  }

  async login(username: string, password: string): Promise<void> {
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      const response = await firstValueFrom(
        this.authenticationService.login({
          username,
          password,
        })
      );

      // Store JWT token using AuthTokenService (prefixed key)
      if ('token' in response && typeof response.token === 'string') {
        this.authTokenService.setToken(response.token);
      }

      if ('user' in response && response.user) {
        await this.setCurrentUser(response.user);
        // Bind the login to a server profile. A different author than the one
        // this profile belongs to gets their own profile, so the app reloads
        // into that storage context instead of a soft navigation.
        if (this.bindLoginToProfile(response.user)) {
          globalThis.location.assign(appUrl(takeReturnUrlForNewProfile()));
          return;
        }
      }
      await this.router.navigate(['/']);
    } catch (err) {
      const error = this.formatError(err);
      this.error.set(error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Behind Home Assistant ingress, HA has already signed the person in: trade
   * that for an Inkweld session instead of showing the login page. Returns
   * false (leaving the caller to treat the user as signed out) when the page
   * is not served through ingress or the server refuses.
   */
  private async signInThroughIngress(): Promise<boolean> {
    if (!isHomeAssistantIngress() || this.isIngressSignedOut()) return false;
    try {
      const response = await firstValueFrom(
        this.authenticationService.ingressLogin()
      );
      if (this.switchToIngressProfile(response.user)) {
        // The token belongs to the new profile; the reload picks it up. A
        // project to return to was somebody else's.
        this.authTokenService.setToken(response.token);
        globalThis.location.assign(appUrl(takeReturnUrlForNewProfile()));
        return true;
      }
      this.authTokenService.setToken(response.token);
      await this.setCurrentUser(response.user);
      // The expired session sent the user home: go back to where they were
      const returnUrl = takeReturnUrl(response.user.username);
      if (returnUrl) void this.router.navigateByUrl(returnUrl);
      return true;
    } catch (err) {
      this.logger.warn(
        'UserService',
        'Home Assistant ingress sign-in failed',
        err
      );
      return false;
    }
  }

  /**
   * Each HA user on this browser keeps their own server profile (and so their
   * own local cache): reuse the one bound to this user, claim an unbound one,
   * or create one. Returns true when that meant switching profile, which
   * needs a reload into the new storage context.
   */
  private switchToIngressProfile(user: {
    name?: string | null;
    username: string;
  }): boolean {
    const active = this.storageContext.getActiveConfig();
    if (active?.type !== 'server' || !active.serverUrl) return false;
    const target = this.storageContext.addServerConfig(
      active.serverUrl,
      active.displayName,
      { name: user.name ?? user.username, username: user.username },
      { username: user.username }
    );
    if (target.id === active.id) return false;
    this.storageContext.switchToConfig(target.id);
    return true;
  }

  private isIngressSignedOut(): boolean {
    try {
      return globalThis.sessionStorage?.getItem(INGRESS_SIGNED_OUT_KEY) === '1';
    } catch {
      return false;
    }
  }

  private setIngressSignedOut(signedOut: boolean): void {
    try {
      if (signedOut) {
        globalThis.sessionStorage?.setItem(INGRESS_SIGNED_OUT_KEY, '1');
      } else {
        globalThis.sessionStorage?.removeItem(INGRESS_SIGNED_OUT_KEY);
      }
    } catch {
      // Storage unavailable (private mode etc.): sign-out lasts until reload.
    }
  }

  /**
   * Record the logged-in user on the active server profile, forking into a
   * separate profile when a different author was bound to it. Returns true
   * when the active profile changed and the app must reload.
   */
  private bindLoginToProfile(user: {
    name?: string | null;
    username: string;
  }): boolean {
    const activeConfig = this.storageContext.getActiveConfig();
    if (activeConfig?.type !== 'server') return false;
    const result = this.storageContext.adoptServerLogin({
      name: user.name ?? user.username,
      username: user.username,
    });
    if (!result.forkedFrom) return false;
    this.authTokenService.moveToken(result.forkedFrom, result.config.id);
    return true;
  }

  async clearCurrentUser(): Promise<void> {
    this.stopSessionRecheck();
    // Clear JWT token using AuthTokenService (handles prefixed key)
    this.authTokenService.clearToken();

    // Clear the cached user profile from the active server config so the
    // "Switch Server" panel reverts to "Not logged in".
    const activeConfig = this.storageContext.getActiveConfig();
    if (activeConfig) {
      this.storageContext.clearConfigUserProfile(activeConfig.id);
    }

    if (this.storage.isAvailable()) {
      try {
        const db = await this.userCache();
        await this.storage.delete(db, 'users', CACHE_KEY);
      } catch (error) {
        this.logger.warn('UserService', 'Failed to clear cached user', error);
      }
    }
    this.currentUser.set({
      id: '',
      name: 'anonymous',
      username: 'anonymous',
      enabled: false,
    });
  }

  /**
   * Have `task` done when the person signs out, while the sign-in is still
   * there. It must not wait for the server, which may be out of reach.
   *
   * @returns The function that takes the task back.
   */
  beforeLogout(task: () => Promise<void>): () => void {
    this.logoutTasks.add(task);
    return () => this.logoutTasks.delete(task);
  }

  /**
   * Sign out on this device. The server keeps no sessions, so it is told, but
   * not waited for: a computer that others use too must not stay signed in
   * because the server can't be reached.
   */
  async logout(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      const tasks = [...this.logoutTasks].map(task => task());
      await waitAtMost(Promise.allSettled(tasks), LOGOUT_TASKS_WAIT_MS);
      // Carries the sign-in that is removed next
      this.authenticationService.logout().subscribe({
        error: error =>
          this.logger.warn('UserService', 'Could not tell the server', error),
      });
      await this.clearCurrentUser();
      if (isHomeAssistantIngress()) {
        this.setIngressSignedOut(true);
      }
      await this.router.navigate(['/']);
    } catch (err) {
      const error = this.formatError(err);
      this.error.set(error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Permanently delete the signed-in account on the server, then sign out and
   * wipe what this server profile stored on the device (cached projects,
   * documents, media). The profile entry itself is kept so the person can
   * register again on the same server. Callers should reload the app
   * afterwards: open IndexedDB handles only release on a full page load,
   * which is when the queued database deletes complete.
   */
  async deleteAccount(confirmUsername: string): Promise<void> {
    await firstValueFrom(this.userAPI.deleteAccount({ confirmUsername }));

    const activeConfig = this.storageContext.getActiveConfig();
    await this.clearCurrentUser();
    // Prose documents live under the profile prefix too, so this removes
    // them without touching another profile's copy of the same project.
    if (activeConfig?.type === 'server') {
      await this.storageContext.clearContextData(activeConfig.id);
    }
  }

  /**
   * A comment thread or a member list shows the same person many times over, so
   * requests under way are shared, and someone without a picture is not asked
   * about again for a while.
   */
  getUserAvatar(username: string): Observable<Blob> {
    const known = this.avatarRequests.get(username);
    if (known && Date.now() < known.until) return known.blob;

    const forget = () => this.avatarRequests.delete(username);
    const blob = this.userAPI.getUserAvatar(username).pipe(
      tap({
        // From here on the picture is in the device's own cache
        complete: forget,
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 404) {
            // shareReplay asks again after an error, so keep the answer
            this.avatarRequests.set(username, {
              blob: throwError(() => error),
              until: Date.now() + MISSING_AVATAR_MS,
            });
          } else {
            forget();
          }
        },
      }),
      shareReplay(1)
    );
    this.avatarRequests.set(username, { blob, until: Infinity });
    return blob;
  }

  uploadAvatar(file: File): Observable<unknown> {
    // Note: File upload still uses HttpClient as generated client may not handle FormData properly
    const formData = new FormData();
    formData.append('avatar', file);
    const url = `${this.userAPI.configuration.basePath}/api/v1/users/avatar`;
    return this.http
      .post(url, formData, {
        withCredentials: true,
      })
      .pipe(tap(() => this.avatarRequests.clear()));
  }

  deleteAvatar(): Observable<unknown> {
    return this.userAPI.deleteUserAvatar();
  }

  private formatError(error: unknown): UserServiceError {
    // Check if error has HttpErrorResponse-like structure
    const isHttpError =
      error instanceof HttpErrorResponse ||
      (error != null &&
        typeof error === 'object' &&
        'status' in error &&
        'error' in error);

    if (isHttpError) {
      const httpError = error as HttpErrorResponse;
      if (httpError.status === 0) {
        return new UserServiceError('NETWORK_ERROR', 'Server unavailable');
      }
      if (httpError.status === 401) {
        return this.unauthorizedError(httpError);
      }
      if (httpError.status === 403) {
        return this.forbiddenError(httpError);
      }
    }
    return new UserServiceError('SERVER_ERROR', 'Failed to load user data');
  }

  /** Map a 401: wrong credentials on sign-in, otherwise an expired session. */
  private unauthorizedError(httpError: HttpErrorResponse): UserServiceError {
    const errorBody = httpError.error as
      | {
          message?: string;
          error?: string;
          statusCode?: number;
        }
      | undefined;

    // Handle both error response formats
    if (
      errorBody?.error === 'Invalid credentials' ||
      errorBody?.message === 'Invalid credentials' ||
      (errorBody?.message === 'Invalid username or password' &&
        errorBody.error === 'Unauthorized')
    ) {
      return new UserServiceError(
        'LOGIN_FAILED',
        'Invalid username or password'
      );
    }
    // Other 401 errors are treated as session expired
    return new UserServiceError('SESSION_EXPIRED', 'Session expired');
  }

  /** Map a 403: a sign-in refusal for the account, or plain access denial. */
  private forbiddenError(httpError: HttpErrorResponse): UserServiceError {
    // Sign-in refusals carry a `code` (ACCOUNT_PENDING / ACCOUNT_REJECTED)
    // next to the `error` text.
    const errorBody = httpError.error as
      { message?: string; error?: string; code?: string } | undefined;

    if (errorBody?.code === 'ACCOUNT_REJECTED') {
      return new UserServiceError(
        'ACCOUNT_REJECTED',
        errorBody.error ?? 'Account registration was not approved'
      );
    }
    if (errorBody?.code === 'ACCOUNT_PENDING') {
      return new UserServiceError(
        'ACCOUNT_PENDING',
        errorBody.error ?? 'Account pending approval'
      );
    }
    if (
      errorBody?.message?.includes('pending approval') ||
      errorBody?.message?.includes('disabled')
    ) {
      return new UserServiceError('ACCOUNT_PENDING', errorBody.message);
    }
    return new UserServiceError('ACCESS_DENIED', 'Access denied');
  }

  private async getCachedUser(): Promise<User | undefined> {
    try {
      const db = await this.userCache();
      return await this.storage.get<User>(db, 'users', CACHE_KEY);
    } catch (error) {
      this.logger.warn('UserService', 'Failed to get cached user', error);
      return undefined;
    }
  }
}
