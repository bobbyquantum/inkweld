import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from '@dialogs/confirmation-dialog/confirmation-dialog.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AdminConfigService } from '@services/admin/admin-config.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { firstValueFrom } from 'rxjs';

import { AiKillSwitchDialogComponent } from './ai-kill-switch-dialog/ai-kill-switch-dialog.component';

const BYTES_PER_MB = 1024 * 1024;
/** Matches the server's 100 MB fallback (`DEFAULT_SYNC_QUOTA_BYTES`). */
const DEFAULT_SYNC_QUOTA_MB = 100;
/** Matches the server's 1 TiB ceiling (`MAX_SYNC_QUOTA_BYTES`). */
const MAX_SYNC_QUOTA_MB = 1024 * 1024;

type CspMode = 'enforce' | 'report-only' | 'off';

/** Mirrors parseCspMode in backend/src/utils/csp.ts: anything unknown enforces. */
function parseCspMode(value: string | undefined): CspMode {
  return value === 'report-only' || value === 'off' ? value : 'enforce';
}

import { settleToggle } from '@utils/settle-toggle';

@Component({
  selector: 'app-admin-settings',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatSnackBarModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './settings.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './settings.component.scss',
})
export class AdminSettingsComponent implements OnInit {
  protected readonly settleToggle = settleToggle;
  private readonly configService = inject(AdminConfigService);
  private readonly systemConfigService = inject(SystemConfigService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);

  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly error = signal<Error | null>(null);
  readonly userApprovalRequired = signal(false);
  readonly requireEmailEnabled = signal(false);

  // AI Kill Switch state
  readonly aiKillSwitchEnabled = signal(true); // Default to ON (AI disabled)
  readonly aiKillSwitchLockedByEnv = signal(false);

  // Password policy state
  readonly passwordMinLength = signal(8);
  readonly passwordRequireUppercase = signal(true);
  readonly passwordRequireLowercase = signal(true);
  readonly passwordRequireNumber = signal(true);
  readonly passwordRequireSymbol = signal(true);

  // Site URL state
  readonly siteUrl = signal('');

  // Sync capacity (per-user storage quotas). Off by default on the server;
  // the default allowance is stored in bytes but edited in MB.
  readonly syncQuotaEnabled = signal(false);
  readonly syncQuotaDefaultMb = signal(DEFAULT_SYNC_QUOTA_MB);

  // Branding / legal links state
  readonly privacyPolicyUrl = signal('');
  readonly termsUrl = signal('');
  // Hosted legal text (Markdown), served at /privacy and /terms. Takes
  // precedence over the URL for the same document.
  readonly privacyPolicyContent = signal('');
  readonly termsContent = signal('');
  readonly requirePolicyAcceptance = signal(false);

  // Custom HTML injection slots (raw, intentionally unsanitized). Empty
  // string means "no injection" — the SPA shell is served untouched.
  readonly customHeadHtml = signal('');
  readonly customBodyHtml = signal('');

  // Content-Security-Policy sent with the app page. Scripts in the custom
  // HTML above are allowed automatically; trusted sources cover scripts those
  // snippets load at runtime.
  readonly cspModes: readonly CspMode[] = ['enforce', 'report-only', 'off'];
  readonly cspMode = signal<CspMode>('enforce');
  readonly cspTrustedSources = signal('');

  // Passkeys state
  readonly passkeysEnabled = signal(true);

  // Passwordless / recovery flags. Defaults match the backend defaults
  // (passwordLogin: false, emailRecovery: false). The component overwrites
  // them with the live values during loadConfig().
  readonly passwordLoginEnabled = signal(false);
  readonly emailRecoveryEnabled = signal(false);

  // MCP access as a whole — default ON. The AI kill switch takes precedence.
  readonly mcpEnabled = signal(true);

  // Trust the official hosted app (inkweld.app):
  // CORS, passkey origins and /.well-known/webauthn. Default OFF.
  readonly inkweldAppClientEnabled = signal(false);

  /**
   * True when the server has outbound email (SMTP) configured. When false,
   * email-based recovery is non-functional even if the toggle is on, so we
   * disable the toggle and show a warning.
   */
  readonly isEmailEnabled = this.systemConfigService.isEmailEnabled;

  /** Whether the AI kill switch is on (overrides the MCP toggle). */
  readonly isAiKillSwitchEnabled =
    this.systemConfigService.isAiKillSwitchEnabled;

  /**
   * Hide the Password Policy card when password login is disabled — the
   * policy only constrains password creation, so it would be irrelevant
   * (and confusing) in a passwordless deployment.
   */
  readonly showPasswordPolicy = computed(() => this.passwordLoginEnabled());

  ngOnInit(): void {
    void this.loadConfig();
  }

  async loadConfig(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);

    try {
      const [
        userApproval,
        aiKillSwitch,
        requireEmail,
        passwordMinLength,
        passwordRequireUppercase,
        passwordRequireLowercase,
        passwordRequireNumber,
        passwordRequireSymbol,
        siteUrl,
        passkeysEnabled,
        passwordLoginEnabled,
        emailRecoveryEnabled,
        mcpEnabled,
        privacyPolicyUrl,
        termsUrl,
        customHeadHtml,
        customBodyHtml,
        privacyPolicyContent,
        termsContent,
        requirePolicyAcceptance,
        syncQuotaEnabled,
        syncQuotaDefaultBytes,
        cspMode,
        cspTrustedSources,
        inkweldAppClient,
      ] = await Promise.all([
        this.configService.getConfig('USER_APPROVAL_REQUIRED'),
        this.configService.getConfig('AI_KILL_SWITCH'),
        this.configService.getConfig('REQUIRE_EMAIL'),
        this.configService.getConfig('PASSWORD_MIN_LENGTH'),
        this.configService.getConfig('PASSWORD_REQUIRE_UPPERCASE'),
        this.configService.getConfig('PASSWORD_REQUIRE_LOWERCASE'),
        this.configService.getConfig('PASSWORD_REQUIRE_NUMBER'),
        this.configService.getConfig('PASSWORD_REQUIRE_SYMBOL'),
        this.configService.getConfig('SITE_URL'),
        this.configService.getConfig('PASSKEYS_ENABLED'),
        this.configService.getConfig('PASSWORD_LOGIN_ENABLED'),
        this.configService.getConfig('EMAIL_RECOVERY_ENABLED'),
        this.configService.getConfig('MCP_ENABLED'),
        this.configService.getConfig('PRIVACY_POLICY_URL'),
        this.configService.getConfig('TERMS_OF_SERVICE_URL'),
        this.configService.getConfig('CUSTOM_HEAD_HTML'),
        this.configService.getConfig('CUSTOM_BODY_HTML'),
        this.configService.getConfig('PRIVACY_POLICY_CONTENT'),
        this.configService.getConfig('TERMS_OF_SERVICE_CONTENT'),
        this.configService.getConfig('REQUIRE_POLICY_ACCEPTANCE'),
        this.configService.getConfig('SYNC_QUOTA_ENABLED'),
        this.configService.getConfig('SYNC_QUOTA_DEFAULT_BYTES'),
        this.configService.getConfig('CONTENT_SECURITY_POLICY_MODE'),
        this.configService.getConfig('CONTENT_SECURITY_POLICY_TRUSTED_SOURCES'),
        this.configService.getConfig('ALLOW_INKWELD_APP_CLIENT'),
      ]);

      this.userApprovalRequired.set(userApproval?.value === 'true');
      this.requireEmailEnabled.set(requireEmail?.value === 'true');

      // Password policy
      this.passwordMinLength.set(
        Math.max(1, Number.parseInt(passwordMinLength?.value || '8', 10) || 8)
      );
      this.passwordRequireUppercase.set(
        passwordRequireUppercase?.value !== 'false'
      );
      this.passwordRequireLowercase.set(
        passwordRequireLowercase?.value !== 'false'
      );
      this.passwordRequireNumber.set(passwordRequireNumber?.value !== 'false');
      this.passwordRequireSymbol.set(passwordRequireSymbol?.value !== 'false');

      // Site URL
      this.siteUrl.set(siteUrl?.value || '');

      // Sync capacity
      this.syncQuotaEnabled.set(syncQuotaEnabled?.value === 'true');
      const defaultBytes = Number(syncQuotaDefaultBytes?.value);
      this.syncQuotaDefaultMb.set(
        Number.isFinite(defaultBytes) && defaultBytes >= 0
          ? Math.round(defaultBytes / BYTES_PER_MB)
          : DEFAULT_SYNC_QUOTA_MB
      );

      // Branding / legal links
      this.privacyPolicyUrl.set(privacyPolicyUrl?.value || '');
      this.termsUrl.set(termsUrl?.value || '');
      this.privacyPolicyContent.set(privacyPolicyContent?.value || '');
      this.termsContent.set(termsContent?.value || '');
      this.requirePolicyAcceptance.set(
        requirePolicyAcceptance?.value === 'true'
      );
      this.customHeadHtml.set(customHeadHtml?.value || '');
      this.customBodyHtml.set(customBodyHtml?.value || '');
      this.cspMode.set(parseCspMode(cspMode?.value));
      this.cspTrustedSources.set(cspTrustedSources?.value || '');

      // Passkeys — default is true (enabled) when no value stored
      this.passkeysEnabled.set(passkeysEnabled?.value !== 'false');

      // Passwordless flags. Both default to FALSE when no value stored — the
      // backend's safe default is "passwordless-first" but we still need an
      // explicit opt-in for password login + email recovery so admins can't
      // accidentally enable email flows on a server with no SMTP configured.
      this.passwordLoginEnabled.set(passwordLoginEnabled?.value === 'true');
      this.emailRecoveryEnabled.set(emailRecoveryEnabled?.value === 'true');
      this.mcpEnabled.set(mcpEnabled?.value !== 'false');
      this.inkweldAppClientEnabled.set(inkweldAppClient?.value === 'true');

      // For AI kill switch, also check the system config for lockedByEnv status
      const aiKillSwitchValue = aiKillSwitch?.value !== 'false'; // Default to true
      this.aiKillSwitchEnabled.set(aiKillSwitchValue);

      // Get lock status from system config
      this.aiKillSwitchLockedByEnv.set(
        this.systemConfigService.isAiKillSwitchLockedByEnv()
      );
    } catch (err) {
      console.error('Failed to load config:', err);
      this.error.set(
        err instanceof Error ? err : new Error('Failed to load configuration')
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  async toggleUserApproval(enabled: boolean): Promise<void> {
    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'USER_APPROVAL_REQUIRED',
        enabled ? 'true' : 'false'
      );
      this.userApprovalRequired.set(enabled);
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      // Revert toggle on failure
      this.userApprovalRequired.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  async toggleRequireEmail(enabled: boolean): Promise<void> {
    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'REQUIRE_EMAIL',
        enabled ? 'true' : 'false'
      );
      this.requireEmailEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      this.requireEmailEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  async savePasswordMinLength(value: string): Promise<void> {
    const num = Math.max(1, Number.parseInt(value, 10) || 8);
    this.isSaving.set(true);

    try {
      await this.configService.setConfig('PASSWORD_MIN_LENGTH', String(num));
      this.passwordMinLength.set(num);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async togglePasswordPolicy(
    key:
      | 'PASSWORD_REQUIRE_UPPERCASE'
      | 'PASSWORD_REQUIRE_LOWERCASE'
      | 'PASSWORD_REQUIRE_NUMBER'
      | 'PASSWORD_REQUIRE_SYMBOL',
    enabled: boolean
  ): Promise<void> {
    this.isSaving.set(true);

    const signalMap = {
      PASSWORD_REQUIRE_UPPERCASE: this.passwordRequireUppercase,
      PASSWORD_REQUIRE_LOWERCASE: this.passwordRequireLowercase,
      PASSWORD_REQUIRE_NUMBER: this.passwordRequireNumber,
      PASSWORD_REQUIRE_SYMBOL: this.passwordRequireSymbol,
    } as const;

    try {
      await this.configService.setConfig(key, enabled ? 'true' : 'false');
      signalMap[key].set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      signalMap[key].set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveSiteUrl(value: string): Promise<void> {
    this.isSaving.set(true);

    try {
      await this.configService.setConfig('SITE_URL', value.trim());
      this.siteUrl.set(value.trim());
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  /** Shared saver for free-form string config values. Returns success. */
  private async saveStringConfig(key: string, value: string): Promise<boolean> {
    this.isSaving.set(true);

    try {
      await this.configService.setConfig(key, value);
      this.snackBar.open(
        this.transloco.translate('admin.settings.settingSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
      return true;
    } catch (err) {
      console.error(`Failed to save ${key}:`, err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      return false;
    } finally {
      this.isSaving.set(false);
    }
  }

  async savePrivacyPolicyUrl(value: string): Promise<void> {
    const trimmed = value.trim();
    if (await this.saveStringConfig('PRIVACY_POLICY_URL', trimmed)) {
      this.privacyPolicyUrl.set(trimmed);
      this.systemConfigService.refreshSystemFeatures();
    }
  }

  async saveTermsUrl(value: string): Promise<void> {
    const trimmed = value.trim();
    if (await this.saveStringConfig('TERMS_OF_SERVICE_URL', trimmed)) {
      this.termsUrl.set(trimmed);
      this.systemConfigService.refreshSystemFeatures();
    }
  }

  /**
   * Save the hosted Markdown for /privacy or /terms. Any change — like a URL
   * change — alters the policy version, so users are asked to accept again
   * when REQUIRE_POLICY_ACCEPTANCE is on.
   */
  async saveLegalContent(
    key: 'PRIVACY_POLICY_CONTENT' | 'TERMS_OF_SERVICE_CONTENT',
    value: string
  ): Promise<void> {
    const trimmed = value.trim();
    if (!(await this.saveStringConfig(key, trimmed))) {
      return;
    }
    if (key === 'PRIVACY_POLICY_CONTENT') {
      this.privacyPolicyContent.set(trimmed);
    } else {
      this.termsContent.set(trimmed);
    }
    this.systemConfigService.refreshSystemFeatures();
  }

  /** Turn sync-capacity enforcement on. */
  async enableSyncQuota(): Promise<void> {
    if (await this.saveStringConfig('SYNC_QUOTA_ENABLED', 'true')) {
      this.syncQuotaEnabled.set(true);
    }
  }

  /** Turn sync-capacity enforcement off (usage is still measured). */
  async disableSyncQuota(): Promise<void> {
    if (await this.saveStringConfig('SYNC_QUOTA_ENABLED', 'false')) {
      this.syncQuotaEnabled.set(false);
    }
  }

  /**
   * Save the default per-user allowance. Entered in MB, stored in bytes. A
   * blank, zero or out-of-range entry is rejected and the field restored: a
   * zero default would lock every user without an override out of uploads.
   */
  async saveSyncQuotaDefaultMb(input: { value: string }): Promise<void> {
    const mb = Number.parseInt(input.value, 10);
    if (!Number.isFinite(mb) || mb <= 0 || mb > MAX_SYNC_QUOTA_MB) {
      input.value = String(this.syncQuotaDefaultMb());
      this.snackBar.open(
        this.transloco.translate('admin.settings.syncQuotaDefaultInvalid'),
        this.transloco.translate('close'),
        { duration: 4000 }
      );
      return;
    }
    if (
      await this.saveStringConfig(
        'SYNC_QUOTA_DEFAULT_BYTES',
        String(mb * BYTES_PER_MB)
      )
    ) {
      this.syncQuotaDefaultMb.set(mb);
    } else {
      input.value = String(this.syncQuotaDefaultMb());
    }
  }

  /** Require signed-in users to accept the current legal documents. */
  async enableRequirePolicyAcceptance(): Promise<void> {
    if (await this.saveStringConfig('REQUIRE_POLICY_ACCEPTANCE', 'true')) {
      this.requirePolicyAcceptance.set(true);
      this.systemConfigService.refreshSystemFeatures();
    } else {
      this.requirePolicyAcceptance.set(false);
    }
  }

  /** Stop asking users to accept the legal documents. */
  async disableRequirePolicyAcceptance(): Promise<void> {
    if (await this.saveStringConfig('REQUIRE_POLICY_ACCEPTANCE', 'false')) {
      this.requirePolicyAcceptance.set(false);
      this.systemConfigService.refreshSystemFeatures();
    } else {
      this.requirePolicyAcceptance.set(true);
    }
  }

  /**
   * Save one of the raw HTML injection slots. NOT sanitized by design —
   * that is the feature; the settings UI already warns about it.
   */
  async saveCustomHtml(
    slot: 'CUSTOM_HEAD_HTML' | 'CUSTOM_BODY_HTML',
    value: string
  ): Promise<void> {
    const trimmed = value.trim();
    if (!(await this.saveStringConfig(slot, trimmed))) {
      return;
    }
    if (slot === 'CUSTOM_HEAD_HTML') {
      this.customHeadHtml.set(trimmed);
    } else {
      this.customBodyHtml.set(trimmed);
    }
  }

  async saveCspMode(mode: CspMode): Promise<void> {
    if (await this.saveStringConfig('CONTENT_SECURITY_POLICY_MODE', mode)) {
      this.cspMode.set(mode);
    }
  }

  async saveCspTrustedSources(value: string): Promise<void> {
    // One source per line or space-separated; the server ignores anything
    // that is not a host source, so normalise only the whitespace here.
    const normalized = value.trim().split(/\s+/).filter(Boolean).join(' ');
    if (
      await this.saveStringConfig(
        'CONTENT_SECURITY_POLICY_TRUSTED_SOURCES',
        normalized
      )
    ) {
      this.cspTrustedSources.set(normalized);
    }
  }

  /**
   * Handle AI kill switch toggle with confirmation dialog
   */
  async toggleAiKillSwitch(enabled: boolean): Promise<void> {
    // If disabling the kill switch (enabling AI), show warning dialog
    if (!enabled) {
      const dialogRef = this.dialog.open<
        AiKillSwitchDialogComponent,
        void,
        boolean
      >(AiKillSwitchDialogComponent, {
        width: '500px',
        disableClose: true,
      });

      const confirmed: boolean | undefined = await firstValueFrom(
        dialogRef.afterClosed()
      );
      if (!confirmed) {
        // User cancelled, revert the toggle
        return;
      }
    }

    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'AI_KILL_SWITCH',
        enabled ? 'true' : 'false'
      );
      this.aiKillSwitchEnabled.set(enabled);

      // Refresh system config to update all AI-related features
      this.systemConfigService.refreshSystemFeatures();

      const message = enabled
        ? this.transloco.translate('admin.settings.aiTurnedOff')
        : this.transloco.translate('admin.settings.aiTurnedOn');
      this.snackBar.open(message, this.transloco.translate('close'), {
        duration: 3000,
      });
    } catch (err) {
      console.error('Failed to save AI kill switch setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async togglePasskeys(enabled: boolean): Promise<void> {
    // Refuse to disable passkeys if password login is ALSO off — that would
    // leave the server with no usable login method and lock everyone out
    // (including admins). The flag toggles aren't reversible from outside
    // the app, so this guard avoids a hard-to-recover support situation.
    if (!enabled && !this.passwordLoginEnabled()) {
      this.snackBar.open(
        this.transloco.translate('admin.settings.passkeysNeeded'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      return;
    }

    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'PASSKEYS_ENABLED',
        enabled ? 'true' : 'false'
      );
      this.passkeysEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        enabled
          ? this.transloco.translate('admin.settings.passkeysTurnedOn')
          : this.transloco.translate('admin.settings.passkeysTurnedOff'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save passkeys setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      this.passkeysEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Toggle password login. Disabling requires a typed confirmation so admins
   * are forced to acknowledge that all existing users without a passkey will
   * lose the ability to sign in (until they go through the email recovery
   * flow to enrol one).
   */
  async togglePasswordLogin(enabled: boolean): Promise<void> {
    // Symmetric guard to togglePasskeys — never allow both to be off.
    if (!enabled && !this.passkeysEnabled()) {
      this.snackBar.open(
        this.transloco.translate('admin.settings.passwordLoginNeeded'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      return;
    }

    if (!enabled) {
      const data: ConfirmationDialogData = {
        title: this.transloco.translate('admin.settings.passwordLoginOffTitle'),
        message: this.transloco.translate(
          'admin.settings.passwordLoginOffMessage'
        ),
        details: [
          this.transloco.translate('admin.settings.passwordLoginOffDetail1'),
          this.transloco.translate('admin.settings.passwordLoginOffDetail2'),
          this.transloco.translate('admin.settings.passwordLoginOffDetail3'),
        ],
        confirmText: this.transloco.translate(
          'admin.settings.passwordLoginOffConfirm'
        ),
        requireConfirmationText: 'disable password login',
      };
      const dialogRef = this.dialog.open<
        ConfirmationDialogComponent,
        ConfirmationDialogData,
        boolean
      >(ConfirmationDialogComponent, {
        width: '500px',
        disableClose: true,
        data,
      });
      const confirmed = await firstValueFrom(dialogRef.afterClosed());
      if (!confirmed) {
        return;
      }
    }

    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'PASSWORD_LOGIN_ENABLED',
        enabled ? 'true' : 'false'
      );
      this.passwordLoginEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        enabled
          ? this.transloco.translate('admin.settings.passwordLoginTurnedOn')
          : this.transloco.translate('admin.settings.passwordLoginTurnedOff'),
        this.transloco.translate('close'),
        { duration: 2500 }
      );
    } catch (err) {
      console.error('Failed to save password login setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      this.passwordLoginEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Toggle email-based recovery. Used both for the classic forgot-password
   * email (when password login is on) and for the magic-link passkey
   * enrolment recovery (when password login is off). Either way it depends
   * on a working outbound mailer.
   */
  async toggleEmailRecovery(enabled: boolean): Promise<void> {
    // In passwordless mode, email recovery is the ONLY way for a user who
    // has lost their device to regain access. Disabling both leaves them
    // permanently locked out, so require an explicit typed confirmation —
    // mirroring the symmetric guard on togglePasswordLogin.
    if (!enabled && !this.passwordLoginEnabled()) {
      const data: ConfirmationDialogData = {
        title: this.transloco.translate('admin.settings.emailRecoveryOffTitle'),
        message: this.transloco.translate(
          'admin.settings.emailRecoveryOffMessage'
        ),
        details: [
          this.transloco.translate('admin.settings.emailRecoveryOffDetail1'),
          this.transloco.translate('admin.settings.emailRecoveryOffDetail2'),
        ],
        confirmText: this.transloco.translate(
          'admin.settings.emailRecoveryOffConfirm'
        ),
        requireConfirmationText: 'disable email recovery',
      };
      const dialogRef = this.dialog.open<
        ConfirmationDialogComponent,
        ConfirmationDialogData,
        boolean
      >(ConfirmationDialogComponent, {
        width: '500px',
        disableClose: true,
        data,
      });
      const confirmed = await firstValueFrom(dialogRef.afterClosed());
      if (!confirmed) {
        return;
      }
    }

    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'EMAIL_RECOVERY_ENABLED',
        enabled ? 'true' : 'false'
      );
      this.emailRecoveryEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        enabled
          ? this.transloco.translate('admin.settings.emailRecoveryTurnedOn')
          : this.transloco.translate('admin.settings.emailRecoveryTurnedOff'),
        this.transloco.translate('close'),
        { duration: 2500 }
      );
    } catch (err) {
      console.error('Failed to save email recovery setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      this.emailRecoveryEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Toggle MCP (Model Context Protocol) access as a whole. Disabling hides the
   * MCP section in project settings and makes the server reject MCP requests.
   * The AI kill switch still takes precedence over this flag.
   */
  /**
   * Toggle sign-in from the official inkweld.app client. Turning it on asks
   * for confirmation: the server then trusts code it doesn't serve, and has
   * to keep up with the hosted app's releases.
   */
  async toggleInkweldAppClient(enabled: boolean): Promise<void> {
    if (enabled) {
      const t = (key: string) =>
        this.transloco.translate(`admin.settings.${key}`);
      const data: ConfirmationDialogData = {
        title: t('inkweldAppClientConfirmTitle'),
        message: t('inkweldAppClientConfirmMessage'),
        details: [
          t('inkweldAppClientConfirmTrust'),
          t('inkweldAppClientConfirmUpdates'),
          t('inkweldAppClientConfirmPasskeys'),
        ],
        confirmText: t('inkweldAppClientConfirm'),
      };
      const dialogRef = this.dialog.open<
        ConfirmationDialogComponent,
        ConfirmationDialogData,
        boolean
      >(ConfirmationDialogComponent, { width: '500px', data });
      const confirmed = await firstValueFrom(dialogRef.afterClosed());
      if (!confirmed) return;
    }

    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'ALLOW_INKWELD_APP_CLIENT',
        enabled ? 'true' : 'false'
      );
      this.inkweldAppClientEnabled.set(enabled);
      this.snackBar.open(
        this.transloco.translate(
          enabled
            ? 'admin.settings.inkweldAppClientEnabledMsg'
            : 'admin.settings.inkweldAppClientDisabledMsg'
        ),
        this.transloco.translate('close'),
        { duration: 2500 }
      );
    } catch (err) {
      console.error('Failed to save inkweld.app client setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      this.inkweldAppClientEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  async toggleMcp(enabled: boolean): Promise<void> {
    this.isSaving.set(true);

    try {
      await this.configService.setConfig(
        'MCP_ENABLED',
        enabled ? 'true' : 'false'
      );
      this.mcpEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        this.transloco.translate(
          enabled
            ? 'admin.settings.mcpEnabledMsg'
            : 'admin.settings.mcpDisabledMsg'
        ),
        this.transloco.translate('close'),
        { duration: 2500 }
      );
    } catch (err) {
      console.error('Failed to save MCP setting:', err);
      this.snackBar.open(
        this.transloco.translate('admin.settings.saveFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      this.mcpEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }
}
