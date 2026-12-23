import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type CloudCallbackResult,
  CloudSyncConnectService,
} from '@services/cloud-sync/cloud-sync-connect.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { LoggerService } from '@services/core/logger.service';
import {
  type CloudProvider,
  getCloudProviderDisplayName,
} from '@services/core/storage-context.service';
import { UnifiedUserService } from '@services/user/unified-user.service';

const KNOWN_PROVIDERS: readonly CloudProvider[] = [
  'dropbox',
  'google-drive',
  'onedrive',
];

/**
 * Landing page for the provider OAuth redirect:
 * `/cloud-sync/callback/:provider?code=...&state=...`, or for Google
 * `/cloud-sync/callback/google-drive#access_token=...&state=...`. (Google
 * token renewals land here too, but `main.ts` relays those without booting
 * the app.)
 *
 * Finishes the PKCE exchange, then either lands the user on the home page
 * (existing Inkweld folder found) or sends them to the setup page to pick a
 * profile (fresh account).
 */
@Component({
  selector: 'app-cloud-sync-callback',
  imports: [
    MatProgressSpinnerModule,
    MatButtonModule,
    RouterLink,
    TranslocoModule,
  ],
  templateUrl: './cloud-sync-callback.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './cloud-sync-callback.component.scss',
})
export class CloudSyncCallbackComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly connect = inject(CloudSyncConnectService);
  private readonly engine = inject(CloudSyncEngineService);
  private readonly unifiedUserService = inject(UnifiedUserService);
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);

  // Signals because the async continuation is the only writer and zoneless
  // change detection would otherwise never re-render.
  readonly errorMessage = signal('');
  /** Empty when the address names no provider this app knows. */
  readonly providerName = signal('');

  ngOnInit(): void {
    void this.handleCallback();
  }

  private async handleCallback(): Promise<void> {
    const providerParam = this.route.snapshot.paramMap.get('provider');
    const provider = KNOWN_PROVIDERS.find(p => p === providerParam);
    if (!provider) {
      this.errorMessage.set(
        this.transloco.translate('app.cloudSyncCallback.unknownProvider')
      );
      return;
    }
    this.providerName.set(getCloudProviderDisplayName(provider));

    if (provider === 'google-drive') {
      await this.finish(() =>
        this.connect.completeGoogleAuthorization(
          this.route.snapshot.fragment ?? ''
        )
      );
      return;
    }

    const query = this.route.snapshot.queryParamMap;
    const error = query.get('error');
    if (error) {
      this.errorMessage.set(
        error === 'access_denied'
          ? this.message('cancelled')
          : (query.get('error_description') ??
              this.message('providerError', { error }))
      );
      return;
    }

    const code = query.get('code');
    const state = query.get('state');
    if (!code || !state) {
      this.errorMessage.set(
        this.transloco.translate('app.cloudSyncCallback.incomplete')
      );
      return;
    }

    await this.finish(() =>
      this.connect.completeAuthorization(provider, code, state)
    );
  }

  private message(key: string, params: Record<string, string> = {}): string {
    return this.transloco.translate(`app.cloudSyncCallback.${key}`, {
      provider: this.providerName(),
      ...params,
    });
  }

  /** Run the provider-specific completion, then continue on the setup page */
  private async finish(
    complete: () => Promise<CloudCallbackResult>
  ): Promise<void> {
    const provider = this.route.snapshot.paramMap.get('provider');
    try {
      const result = await complete();
      // Both outcomes continue on the welcome screen: pick an existing author
      // in this account, or name a new one.
      this.logger.info('CloudSync', `Connect result: ${result.kind}`);
      await this.router.navigate(['/setup'], {
        replaceUrl: true,
        queryParams: { cloud: provider },
      });
    } catch (err) {
      this.logger.error('CloudSync', 'Authorization callback failed', err);
      if (err instanceof Object && 'body' in err) {
        this.logger.error(
          'CloudSync',
          'Provider response body',
          JSON.stringify((err as { body: unknown }).body)
        );
      }
      this.errorMessage.set(
        err instanceof Error ? err.message : this.message('failed')
      );
    }
  }
}
