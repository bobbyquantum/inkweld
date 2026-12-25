import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  inject,
  Input,
  NgZone,
  type OnInit,
  Output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AuthenticationService } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { firstValueFrom } from 'rxjs';

@Component({
  selector: 'app-oauth-provider-list',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    TranslocoModule,
  ],
  templateUrl: './oauth-provider-list.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./oauth-provider-list.component.scss'],
})
export class OAuthProviderListComponent implements OnInit {
  private readonly AuthenticationService = inject(AuthenticationService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly ngZone = inject(NgZone);
  private readonly logger = inject(LoggerService);
  private readonly storageContext = inject(StorageContextService);

  /**
   * Whether this component is being used in the register context.
   * If false, it's assumed to be in the sign-in context.
   */
  @Input() isRegisterContext = false;
  /** No password or passkey is offered beside the list, so there is no "Or". */
  @Input() onlyMethod = false;
  @Output() loaded = new EventEmitter<void>();

  isLoadingProviders = signal(true);
  enabledProviders = signal<string[]>([]);

  githubEnabled = signal(false);
  oidcEnabled = signal(false);
  googleEnabled = signal(false);
  facebookEnabled = signal(false);
  discordEnabled = signal(false);
  appleEnabled = signal(false);

  /**
   * Returns true if any provider is enabled, false otherwise
   */
  hasAnyProviderEnabled(): boolean {
    return (
      this.githubEnabled() ||
      this.oidcEnabled() ||
      this.googleEnabled() ||
      this.facebookEnabled() ||
      this.discordEnabled() ||
      this.appleEnabled()
    );
  }

  ngOnInit(): void {
    void this.loadOAuth2Providers();
  }

  /**
   * Returns true if the component should display the "Or sign in/register with:" text.
   * The text should only be shown if providers are loaded and at least one is enabled.
   */
  shouldShowText(): boolean {
    return !this.isLoadingProviders() && this.hasAnyProviderEnabled();
  }

  headingKey(): string {
    if (this.isRegisterContext) {
      return this.onlyMethod
        ? 'auth.oauth.registerWithOnly'
        : 'auth.oauth.registerWith';
    }
    return this.onlyMethod
      ? 'auth.oauth.signInWithOnly'
      : 'auth.oauth.signInWith';
  }

  signInWithProvider(provider: string): void {
    this.logger.debug('OAuthProviderList', `Sign in with ${provider} clicked`);
    this.ngZone.runOutsideAngular(() => {
      const apiUrl = this.storageContext.getApiBaseUrl();
      globalThis.location.href = `${apiUrl}/api/v1/auth/${provider.toLowerCase()}`;
    });
  }

  private async loadOAuth2Providers(): Promise<void> {
    this.isLoadingProviders.set(true);

    try {
      const response = await firstValueFrom(
        this.AuthenticationService.listOAuthProviders()
      );
      // Extract enabled provider names from the response
      const providers = Object.entries(response.providers)
        .filter(([, enabled]) => enabled)
        .map(([name]) => name);
      this.enabledProviders.set(providers);

      // Update individual provider signals
      this.githubEnabled.set(providers.includes('github'));
      this.oidcEnabled.set(providers.includes('oidc'));
      this.googleEnabled.set(providers.includes('google'));
      this.facebookEnabled.set(providers.includes('facebook'));
      this.discordEnabled.set(providers.includes('discord'));
      this.appleEnabled.set(providers.includes('apple'));
    } catch {
      this.snackBar.open(
        this.transloco.translate('auth.oauth.loadFailed'),
        this.transloco.translate('snackbar.close'),
        { duration: 5000 }
      );
    } finally {
      this.isLoadingProviders.set(false);
      this.loaded.emit();
    }
  }
}
