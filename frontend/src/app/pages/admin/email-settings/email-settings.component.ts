import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AdminConfigService } from '@services/admin/admin-config.service';
import { AdminEmailService } from '@services/admin/admin-email.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { settleToggle } from '@utils/settle-toggle';

@Component({
  selector: 'app-admin-email-settings',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatSnackBarModule,
    TranslocoModule,
  ],
  templateUrl: './email-settings.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './email-settings.component.scss',
})
export class AdminEmailSettingsComponent implements OnInit {
  protected readonly settleToggle = settleToggle;
  private readonly configService = inject(AdminConfigService);
  private readonly systemConfigService = inject(SystemConfigService);
  private readonly emailApiService = inject(AdminEmailService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly isSendingTest = signal(false);
  readonly error = signal<Error | null>(null);
  readonly testResult = signal<{ success: boolean; message: string } | null>(
    null
  );

  // Form state
  readonly emailEnabled = signal(false);
  readonly host = signal('');
  readonly port = signal('587');
  readonly encryption = signal('starttls');
  readonly username = signal('');
  readonly password = signal('');
  /** A password is already saved, so leaving the field blank keeps it */
  readonly hasPassword = signal(false);
  readonly fromAddress = signal('');
  readonly fromName = signal('Inkweld');

  readonly encryptionOptions = [
    { value: 'starttls', labelKey: 'admin.email.encryptionStarttls' },
    { value: 'tls', labelKey: 'admin.email.encryptionTls' },
    { value: 'none', labelKey: 'admin.email.encryptionNone' },
  ];

  ngOnInit(): void {
    void this.loadConfig();
  }

  async loadConfig(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);

    try {
      const [
        enabled,
        host,
        port,
        encryption,
        username,
        fromAddress,
        fromName,
        password,
      ] = await Promise.all([
        this.configService.getConfig('EMAIL_ENABLED'),
        this.configService.getConfig('EMAIL_HOST'),
        this.configService.getConfig('EMAIL_PORT'),
        this.configService.getConfig('EMAIL_ENCRYPTION'),
        this.configService.getConfig('EMAIL_USERNAME'),
        this.configService.getConfig('EMAIL_FROM'),
        this.configService.getConfig('EMAIL_FROM_NAME'),
        this.configService.getConfig('EMAIL_PASSWORD'),
      ]);

      this.emailEnabled.set(enabled?.value === 'true');
      this.host.set(host?.value || '');
      this.port.set(port?.value || '587');
      this.encryption.set(encryption?.value || 'starttls');
      this.username.set(username?.value || '');
      this.fromAddress.set(fromAddress?.value || '');
      this.fromName.set(fromName?.value || 'Inkweld');
      // The server only sends a mask for the password; the field stays blank
      this.hasPassword.set(!!password?.value);
    } catch (err) {
      console.error('Failed to load email config:', err);
      this.error.set(
        err instanceof Error ? err : new Error('Failed to load email settings')
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  async toggleEmailEnabled(enabled: boolean): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig(
        'EMAIL_ENABLED',
        enabled ? 'true' : 'false'
      );
      this.emailEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.snackBar.open(
        enabled
          ? this.transloco.translate('admin.email.emailTurnedOn')
          : this.transloco.translate('admin.email.emailTurnedOff'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to toggle email:', err);
      this.snackBar.open(
        this.transloco.translate('admin.email.settingSaveFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      this.emailEnabled.set(!enabled);
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveSmtpConfig(): Promise<void> {
    this.isSaving.set(true);
    try {
      const saves: Promise<void>[] = [
        this.configService.setConfig('EMAIL_HOST', this.host()),
        this.configService.setConfig('EMAIL_PORT', this.port()),
        this.configService.setConfig('EMAIL_ENCRYPTION', this.encryption()),
        this.configService.setConfig('EMAIL_USERNAME', this.username()),
        this.configService.setConfig('EMAIL_FROM', this.fromAddress()),
        this.configService.setConfig('EMAIL_FROM_NAME', this.fromName()),
      ];

      // Only save password if user entered a new one
      if (this.password()) {
        saves.push(
          this.configService.setConfig('EMAIL_PASSWORD', this.password())
        );
      }

      await Promise.all(saves);
      if (this.password()) this.hasPassword.set(true);
      this.password.set(''); // Clear password field after save
      this.snackBar.open(
        this.transloco.translate('admin.email.smtpSaved'),
        this.transloco.translate('close'),
        { duration: 2000 }
      );
    } catch (err) {
      console.error('Failed to save SMTP config:', err);
      this.snackBar.open(
        this.transloco.translate('admin.email.smtpSaveFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async sendTestEmail(): Promise<void> {
    this.isSendingTest.set(true);
    this.testResult.set(null);

    try {
      const result = await this.emailApiService.sendTestEmail();
      this.testResult.set(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : this.transloco.translate('admin.email.testFailed');
      this.testResult.set({ success: false, message });
    } finally {
      this.isSendingTest.set(false);
    }
  }
}
