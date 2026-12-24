import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { SetupService } from '@services/core/setup.service';
import { UserService } from '@services/user/user.service';
import { takeReturnUrl } from '@utils/return-url';
import { firstValueFrom } from 'rxjs';

/**
 * Sign-in errors (the server's `?error=` code) that have a message of their
 * own. Any other code shows the generic message.
 */
const ERROR_MESSAGE_KEYS: ReadonlyMap<string, string> = new Map([
  // A new GitHub identity whose verified email an existing account uses.
  ['email_in_use', 'auth.oauthCallback.emailInUse'],
  ['access_denied', 'auth.oauthCallback.cancelled'],
  ['account_disabled', 'login.errors.accountDisabled'],
]);

@Component({
  selector: 'app-oauth-callback',
  imports: [MatProgressSpinnerModule, RouterLink, TranslocoModule],
  templateUrl: './oauth-callback.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./oauth-callback.component.scss'],
})
export class OAuthCallbackComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly setupService = inject(SetupService);
  private readonly userService = inject(UserService);

  // Signal required: the exchange-failure path assigns this from an async
  // continuation (catch after `await`) with no other state writes in the
  // flow, so a plain property would never re-render in zoneless mode and the
  // user would stare at the spinner forever.
  // A translation key, not text: the translations may still be loading.
  readonly errorKey = signal('');

  ngOnInit(): void {
    void this.handleCallback();
  }

  private async handleCallback(): Promise<void> {
    const code = this.route.snapshot.queryParamMap.get('code');
    const error = this.route.snapshot.queryParamMap.get('error');
    const provider = this.route.snapshot.queryParamMap.get('provider');

    if (error) {
      this.errorKey.set(ERROR_MESSAGE_KEYS.get(error) ?? 'errors.unknown');
      return;
    }

    if (!code) {
      this.errorKey.set('auth.oauthCallback.incomplete');
      return;
    }

    try {
      // Exchange the one-time code for a JWT token
      const baseUrl =
        this.setupService.getServerUrl() || globalThis.location.origin;
      const exchangePath =
        provider === 'oidc' ? 'oidc/exchange-code' : 'exchange-code';
      const response = await firstValueFrom(
        this.http.post<{ token: string }>(
          `${baseUrl}/api/v1/auth/${exchangePath}`,
          { code }
        )
      );

      // Store the JWT token
      this.authTokenService.setToken(response.token);

      // Load the user profile using the new token
      await this.userService.loadCurrentUser();

      // Back to the page that asked for a sign-in, or home (replaceUrl
      // prevents back-nav to callback)
      const { username } = this.userService.currentUser();
      await this.router.navigateByUrl(takeReturnUrl(username) ?? '/', {
        replaceUrl: true,
      });
    } catch {
      // Clear any partially stored token on failure
      this.authTokenService.clearToken();
      this.errorKey.set('errors.unknown');
    }
  }
}
