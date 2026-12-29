import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import {
  ConfigurationService,
  type SystemFeatures,
  SystemFeaturesAppMode,
  type SystemFeaturesPasswordPolicy,
} from '@inkweld/index';
import { firstValueFrom, of } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';

import { DocumentSyncState } from '../../models/document-sync-state';
import {
  type ReconnectAttemptResult,
  ReconnectScheduler,
} from '../sync/reconnect-scheduler';
import { LoggerService } from './logger.service';
import { SettingsService } from './settings.service';
import { SetupService } from './setup.service';
import { isLocalOrCloudMode } from './storage-context.service';

/**
 * Status for AI image generation availability.
 * - hidden: Button should not be shown (local mode or AI not configured)
 * - disabled: Button should be shown but disabled with tooltip (no server connection)
 * - enabled: Button is fully functional
 */
export interface AiImageGenerationStatus {
  status: 'hidden' | 'disabled' | 'enabled';
  tooltip?: string;
}

/** Default password policy */
const DEFAULT_PASSWORD_POLICY: SystemFeaturesPasswordPolicy = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSymbol: true,
};

/** Default system features when user explicitly chooses local mode */
const LOCAL_DEFAULTS: SystemFeatures = {
  aiKillSwitch: true, // Kill switch ON = AI disabled in local mode
  aiKillSwitchLockedByEnv: false,
  aiAutoReview: false,
  aiImageGeneration: false,
  userApprovalRequired: false, // No approval needed in local mode
  appMode: SystemFeaturesAppMode.Local,
  emailEnabled: false,
  requireEmail: false,
  passwordPolicy: DEFAULT_PASSWORD_POLICY,
  passkeysEnabled: true,
  // Local mode is single-user / no remote auth — keep password login on so the
  // standard local UX (and existing local tests) continue to work without an
  // email server. The flags only really matter in server mode.
  passwordLoginEnabled: true,
  emailRecoveryEnabled: false,
  oidcOnly: false,
  mcpEnabled: true,
  hasPrivacyPolicy: false,
  hasTerms: false,
  requirePolicyAcceptance: false,
};

/** Default system features when server is unavailable (degraded mode) */
const SERVER_UNAVAILABLE_DEFAULTS: SystemFeatures = {
  aiKillSwitch: true, // Assume kill switch ON when server unavailable
  aiKillSwitchLockedByEnv: false,
  aiAutoReview: false,
  aiImageGeneration: false,
  userApprovalRequired: true, // Keep strict in server mode
  // Treat as local when server is down. Not the profile policy: which
  // profiles may be added comes from AppModePolicyService, which keeps the
  // last mode the home server reported while it is unreachable.
  appMode: SystemFeaturesAppMode.Local,
  emailEnabled: false,
  requireEmail: false,
  passwordPolicy: DEFAULT_PASSWORD_POLICY,
  passkeysEnabled: true,
  // When the server is unreachable we deliberately fall back to permissive
  // defaults so the UI can still attempt password login if/when the server
  // returns; the real values will be replaced once the API call succeeds.
  passwordLoginEnabled: true,
  emailRecoveryEnabled: false,
  oidcOnly: false,
  mcpEnabled: false,
  hasPrivacyPolicy: false,
  hasTerms: false,
  requirePolicyAcceptance: false,
};

@Injectable({
  providedIn: 'root',
})
export class SystemConfigService {
  private readonly configApiService = inject(ConfigurationService);
  private readonly setupService = inject(SetupService);
  private readonly logger = inject(LoggerService);
  private readonly settings = inject(SettingsService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly systemFeaturesSignal = signal<SystemFeatures>({
    aiKillSwitch: true, // Default to ON (AI disabled) for safety
    aiKillSwitchLockedByEnv: false,
    aiAutoReview: false,
    aiImageGeneration: false,
    userApprovalRequired: true,
    appMode: SystemFeaturesAppMode.Both,
    emailEnabled: false,
    requireEmail: false,
    passwordPolicy: DEFAULT_PASSWORD_POLICY,
    passkeysEnabled: true,
    // Pessimistic initial state — assume password login OFF until we hear
    // otherwise from the server, so we don't briefly flash the password form
    // in passwordless deployments.
    passwordLoginEnabled: false,
    emailRecoveryEnabled: false,
    oidcOnly: false,
    // Pessimistic initial state — assume MCP off until we hear otherwise.
    mcpEnabled: false,
    hasPrivacyPolicy: false,
    hasTerms: false,
    requirePolicyAcceptance: false,
  });

  /** Tracks if the config was loaded successfully (true) or failed/using defaults (false) */
  private readonly configLoadedSuccessfully = signal<boolean>(false);

  private readonly isLoaded = signal(false);

  // Public readonly signals
  public readonly systemFeatures = this.systemFeaturesSignal.asReadonly();

  // AI Kill Switch signals
  public readonly isAiKillSwitchEnabled = computed(
    () => this.systemFeaturesSignal().aiKillSwitch ?? true
  );
  public readonly isAiKillSwitchLockedByEnv = computed(
    () => this.systemFeaturesSignal().aiKillSwitchLockedByEnv ?? false
  );

  /**
   * Whether AI is off for this user: the admin's kill switch is on, or the
   * user has not chosen "Allow AI" (`SettingsService.aiAllowed`). The user's
   * choice can only turn AI off, never past the kill switch. Use this, not
   * {@link isAiKillSwitchEnabled}, to decide whether to offer an AI feature;
   * the raw kill switch is for the admin pages.
   */
  public readonly isAiOffForUser = computed(
    () => this.isAiKillSwitchEnabled() || !this.settings.aiAllowed()
  );

  public readonly isAiAutoReviewEnabled = computed(
    () =>
      this.settings.aiAllowed() &&
      (this.systemFeaturesSignal().aiAutoReview ?? false)
  );
  /** Whether the server has a text model that can improve image prompts. */
  public readonly isAiImagePromptEnabled = computed(
    () =>
      this.settings.aiAllowed() &&
      (this.systemFeaturesSignal().aiImagePrompt ?? false)
  );
  public readonly isAiImageGenerationEnabled = computed(
    () =>
      this.settings.aiAllowed() &&
      (this.systemFeaturesSignal().aiImageGeneration ?? false)
  );
  public readonly isUserApprovalRequired = computed(
    () => this.systemFeaturesSignal().userApprovalRequired ?? true
  );
  public readonly isEmailEnabled = computed(
    () => this.systemFeaturesSignal().emailEnabled ?? false
  );
  public readonly isRequireEmailEnabled = computed(
    () => this.systemFeaturesSignal().requireEmail ?? false
  );
  public readonly passwordPolicy = computed(
    () => this.systemFeaturesSignal().passwordPolicy ?? DEFAULT_PASSWORD_POLICY
  );
  public readonly isPasskeysEnabled = computed(
    () => this.systemFeaturesSignal().passkeysEnabled ?? true
  );
  /**
   * Whether passkey *management* UI should be offered. Passkeys are a
   * server-side credential store, so there is nothing to list or register in
   * local mode — and asking would fire an HTTP request at a server that isn't
   * there. Gate any passkey settings section on this rather than on the raw
   * {@link isPasskeysEnabled} feature flag.
   */
  public readonly isPasskeyManagementAvailable = computed(
    () => this.isPasskeysEnabled() && !this.isLocalMode()
  );
  /**
   * Whether classic email/password login is enabled on the server.
   * When false the UI must hide password fields and the /login + password
   * reset endpoints will refuse requests; users authenticate via passkey.
   */
  public readonly isPasswordLoginEnabled = computed(
    () => this.systemFeaturesSignal().passwordLoginEnabled ?? false
  );
  /**
   * Whether the email-based recovery flow is enabled. When password login is
   * on, this gates the "forgot password" email; when password login is off,
   * it gates the "lost passkey" magic-link enrolment flow. Both share the
   * same flag because they both depend on a working outbound mailer.
   */
  public readonly isEmailRecoveryEnabled = computed(
    () => this.systemFeaturesSignal().emailRecoveryEnabled ?? false
  );
  /** Whether OIDC is the only supported sign-in method on the server. */
  public readonly isOidcOnly = computed(
    () => this.systemFeaturesSignal().oidcOnly ?? false
  );
  /**
   * Whether MCP (Model Context Protocol) access is enabled. When false, the
   * MCP section/tab in project settings is hidden and the server rejects MCP
   * requests. The AI kill switch still takes precedence: when the kill switch
   * is on, MCP is unavailable regardless of this flag.
   */
  public readonly isMcpEnabled = computed(
    () => this.systemFeaturesSignal().mcpEnabled ?? false
  );
  /** Whether /privacy has anything to show (hosted text or an external URL). */
  public readonly hasPrivacyPolicy = computed(
    () => this.systemFeaturesSignal().hasPrivacyPolicy ?? false
  );
  /** Whether /terms has anything to show (hosted text or an external URL). */
  public readonly hasTerms = computed(
    () => this.systemFeaturesSignal().hasTerms ?? false
  );
  /**
   * Opaque token for the current wording of the legal documents; what the
   * user agrees to at registration. Undefined when nothing is configured.
   */
  public readonly policyVersion = computed(
    () => this.systemFeaturesSignal().policyVersion
  );
  /** Whether users must accept policyVersion before using the app. */
  public readonly requirePolicyAcceptance = computed(
    () => this.systemFeaturesSignal().requirePolicyAcceptance ?? false
  );
  public readonly isConfigLoaded = this.isLoaded.asReadonly();

  /**
   * Re-fetches the features once the server is reachable again, after a load
   * that fell back to {@link SERVER_UNAVAILABLE_DEFAULTS} (opened offline).
   * Otherwise those defaults would stand until the next reload.
   */
  private featuresRetry: ReconnectScheduler | null = null;

  /** Read only this server's last policy; unavailable storage cannot establish a policy. */
  private cachedOidcOnly(serverUrl: string | null): boolean {
    if (!serverUrl) return false;
    try {
      return localStorage.getItem(`inkweld-oidc-only:${serverUrl}`) === 'true';
    } catch (error) {
      this.logger.warn(
        'SystemConfig',
        'Could not read cached OIDC-only policy',
        error
      );
      return false;
    }
  }

  /** Persist successful server policy responses without sharing them across profiles. */
  private cacheOidcOnly(serverUrl: string | null, oidcOnly: boolean): void {
    if (!serverUrl) return;
    try {
      localStorage.setItem(`inkweld-oidc-only:${serverUrl}`, String(oidcOnly));
    } catch (error) {
      this.logger.warn(
        'SystemConfig',
        'Could not cache OIDC-only policy',
        error
      );
    }
  }

  /** Keep alternate login controls hidden for a known OIDC-only server during outages. */
  private unavailableFeatures(serverUrl: string | null): SystemFeatures {
    return this.cachedOidcOnly(serverUrl)
      ? {
          ...SERVER_UNAVAILABLE_DEFAULTS,
          oidcOnly: true,
          passwordLoginEnabled: false,
          passkeysEnabled: false,
          emailRecoveryEnabled: false,
        }
      : SERVER_UNAVAILABLE_DEFAULTS;
  }

  constructor() {
    this.destroyRef.onDestroy(() => this.stopFeaturesRetry());
    this.loadSystemFeatures();
  }

  /**
   * Load system features configuration from the backend.
   * In local mode, use sensible defaults without making any API calls.
   */
  private loadSystemFeatures(): void {
    // Check if we're in local mode - don't call API in local mode
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.logger.debug(
        'SystemConfig',
        'Local mode - using default features without API call'
      );
      this.systemFeaturesSignal.set(LOCAL_DEFAULTS);
      this.configLoadedSuccessfully.set(true); // Intentional local mode
      this.isLoaded.set(true);
      return;
    }

    const serverUrl = this.setupService.getServerUrl();
    if (this.cachedOidcOnly(serverUrl)) {
      this.systemFeaturesSignal.set(this.unavailableFeatures(serverUrl));
    }
    this.configApiService
      .getSystemFeatures()
      .pipe(
        tap(features => {
          this.logger.info('SystemConfig', 'Loaded system features:', features);
          this.systemFeaturesSignal.set(features);
          this.cacheOidcOnly(serverUrl, features.oidcOnly ?? false);
          this.configLoadedSuccessfully.set(true); // HTTP API worked
          this.isLoaded.set(true);
        }),
        catchError(error => {
          console.warn(
            '[SystemConfig] Failed to load system features, using local defaults:',
            error
          );
          // Use server unavailable defaults - operates in degraded local mode
          this.systemFeaturesSignal.set(this.unavailableFeatures(serverUrl));
          this.configLoadedSuccessfully.set(false); // HTTP API failed
          this.isLoaded.set(true);
          this.startFeaturesRetry();
          return of(null);
        })
      )
      .subscribe();
  }

  /**
   * Refresh system features configuration
   */
  public refreshSystemFeatures(): void {
    this.stopFeaturesRetry();
    this.isLoaded.set(false);
    this.loadSystemFeatures();
  }

  private startFeaturesRetry(): void {
    // The load can fail after the service is gone. Nothing would stop a retry
    // started then, and every attempt would fail at once on the dead injector.
    if (this.destroyRef.destroyed || this.featuresRetry?.isActive) return;
    this.featuresRetry = new ReconnectScheduler({
      attempt: () => this.retryFeatures(),
      log: message => this.logger.info('SystemConfig', `${message} (features)`),
    });
    this.featuresRetry.start();
  }

  private stopFeaturesRetry(): void {
    this.featuresRetry?.stop();
    this.featuresRetry = null;
  }

  /** One attempt of {@link featuresRetry}. */
  private async retryFeatures(): Promise<ReconnectAttemptResult> {
    // Browser and Cloud Sync profiles have no server to ask.
    if (this.setupService.getMode() !== 'server') return 'stop';
    const serverUrl = this.setupService.getServerUrl();
    try {
      const features = await firstValueFrom(
        this.configApiService.getSystemFeatures()
      );
      this.logger.info('SystemConfig', 'Loaded system features:', features);
      this.systemFeaturesSignal.set(features);
      this.cacheOidcOnly(serverUrl, features.oidcOnly ?? false);
      this.configLoadedSuccessfully.set(true);
      return 'connected';
    } catch {
      return 'retry';
    }
  }

  /**
   * Determine the AI image generation button status based on mode, config, and connection.
   *
   * @param syncState - The current project sync state (optional, for connection check)
   * @returns Status object indicating if button should be hidden, disabled, or enabled
   *
   * Logic:
   * 1. True local mode (user chose local) → hidden (AI features are never available)
   * 2. Config not loaded yet → disabled with "Loading..." tooltip
   * 3. Config loaded successfully with AI enabled → enabled (HTTP API works)
   * 4. Config loaded successfully with AI disabled → hidden
   * 5. Config failed to load AND sync state is disconnected → disabled with tooltip
   *
   * Note: We prioritize the config API response over WebSocket sync state because
   * AI image generation uses HTTP, not WebSocket. If the config loaded successfully
   * with aiImageGeneration: true, the server is available for AI requests.
   */
  public getAiImageGenerationStatus(
    syncState?: DocumentSyncState
  ): AiImageGenerationStatus {
    // Check 1: Are we in true local mode? (user explicitly chose local-only)
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return { status: 'hidden' };
    }

    // Check 2: Is the config loaded?
    if (!this.isLoaded()) {
      return {
        status: 'disabled',
        tooltip: 'Loading server configuration...',
      };
    }

    // Check 3: Did the config load successfully indicate AI is enabled?
    // If so, enable the button - HTTP API is working, so AI will work too.
    if (this.configLoadedSuccessfully() && this.isAiImageGenerationEnabled()) {
      return { status: 'enabled' };
    }

    // Check 4: Config loaded successfully but AI is disabled on server
    if (this.configLoadedSuccessfully() && !this.isAiImageGenerationEnabled()) {
      return { status: 'hidden' };
    }

    // Check 5: Config failed to load (server unavailable)
    // Show disabled button if we're trying to connect (gives hope it might work)
    if (
      syncState !== undefined &&
      (syncState === DocumentSyncState.Syncing ||
        syncState === DocumentSyncState.Local ||
        syncState === DocumentSyncState.Unavailable)
    ) {
      return {
        status: 'disabled',
        tooltip: 'Not connected to server. AI image generation is unavailable.',
      };
    }

    // Fallback: hide the button
    return { status: 'hidden' };
  }

  /**
   * Check if we're in pure local mode (explicitly chosen local, not just disconnected)
   */
  public readonly isLocalMode = computed(() =>
    isLocalOrCloudMode(this.setupService.getMode())
  );
}
