import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { form, FormField, FormRoot, required } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RouterModule } from '@angular/router';
import { AnimatedBackdropComponent } from '@components/animated-backdrop/animated-backdrop.component';
import { LegalLinksComponent } from '@components/legal-links/legal-links.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { PasskeyRecoveryService } from '@services/auth/passkey-recovery.service';
import { FormErrorTranslationService } from '@services/core/form-error-translation.service';
import { SystemConfigService } from '@services/core/system-config.service';

interface RecoverPasskeyFormValue {
  email: string;
}

/**
 * "Lost your passkey?" page — collects the user's email and asks the backend
 * to send a recovery magic-link.
 *
 * Modelled on `ForgotPasswordComponent` but talks to the passkey-recovery
 * endpoints instead of the password-reset ones. The two flows are deliberately
 * symmetric so deployments can offer either, both, or neither without the UX
 * feeling inconsistent.
 *
 * Gating: the route resolver should redirect users away from here if
 * `isEmailRecoveryEnabled()` is false. This component additionally renders a
 * disabled state if it's hit directly while the flag is off, so a stale
 * bookmark doesn't 404.
 */
@Component({
  selector: 'app-recover-passkey',
  imports: [
    AnimatedBackdropComponent,
    LegalLinksComponent,
    FormField,
    FormRoot,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    RouterModule,
    TranslocoModule,
  ],
  templateUrl: './recover-passkey.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './recover-passkey.component.scss',
})
export class RecoverPasskeyComponent {
  private readonly passkeyRecoveryService = inject(PasskeyRecoveryService);
  private readonly systemConfig = inject(SystemConfigService);
  private readonly transloco = inject(TranslocoService);
  readonly formErrors = inject(FormErrorTranslationService);

  readonly isEmailRecoveryEnabled = this.systemConfig.isEmailRecoveryEnabled;

  readonly model = signal<RecoverPasskeyFormValue>({ email: '' });
  readonly form = form(
    this.model,
    schemaPath => {
      required(schemaPath.email);
    },
    { submission: { action: () => this.onSubmit() } }
  );

  readonly isSubmitting = signal(false);
  readonly submitted = signal(false);
  readonly error = signal<string | null>(null);

  async onSubmit(): Promise<void> {
    if (!this.model().email.trim()) {
      this.error.set(this.transloco.translate('validation.emailRequired'));
      return;
    }

    this.isSubmitting.set(true);
    this.error.set(null);

    try {
      await this.passkeyRecoveryService.requestRecovery(
        this.model().email.trim()
      );
      // Backend always returns 200 to prevent enumeration — surface the same
      // generic confirmation regardless of whether a user was actually found.
      this.submitted.set(true);
    } catch (err: unknown) {
      console.error('Passkey recovery request error:', err);
      this.error.set(this.transloco.translate('errors.unknown'));
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
