import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { IMPLEMENTED_CLOUD_PROVIDERS } from '@services/cloud-sync/cloud-sync-config.service';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import {
  CLOUD_CONFIG_ID_PREFIX,
  formatMigrationDate,
  getCloudProviderDisplayName,
  isCloudConfigId,
  StorageContextService,
} from '@services/core/storage-context.service';
import { appUrl } from '@utils/app-base';

/** localStorage key (after the profile prefix): the move that was dismissed */
export const MOVED_BANNER_DISMISSED_KEY = 'inkweld-moved-banner-dismissed';

/**
 * Home-screen note after "Connect to sync", which leaves two profiles with the
 * same projects on the device. The Browser profile says for as long as it
 * exists that its copies are the old ones, because removing the Cloud Sync
 * profile leads back to it. The Cloud Sync profile says until it is dismissed
 * that the old copies are still there.
 */
@Component({
  selector: 'app-moved-projects-banner',
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './moved-projects-banner.component.html',
  styleUrl: './moved-projects-banner.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MovedProjectsBannerComponent {
  private readonly storageContext = inject(StorageContextService);
  private readonly appModePolicy = inject(AppModePolicyService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly router = inject(Router);

  private readonly dismissedMove = signal(
    localStorage.getItem(
      this.storageContext.prefixKey(MOVED_BANNER_DISMISSED_KEY)
    )
  );

  /** In a Browser profile whose projects went to a Cloud Sync profile */
  protected readonly movedAway = computed(() => {
    const active = this.storageContext.activeConfig();
    const move = active?.migratedTo;
    if (active?.type !== 'local' || !move || !isCloudConfigId(move.configId)) {
      return null;
    }
    const provider = IMPLEMENTED_CLOUD_PROVIDERS.find(id =>
      move.configId.startsWith(`${CLOUD_CONFIG_ID_PREFIX}${id}-`)
    );
    const providerName = provider ? getCloudProviderDisplayName(provider) : '';
    return {
      name: move.displayName?.trim() || providerName,
      date: formatMigrationDate(move),
      configId: this.storageContext
        .configurations()
        .find(c => c.id === move.configId)?.id,
      provider: this.appModePolicy.canAddCloudProfiles() ? provider : undefined,
      providerName,
    };
  });

  /** In a Cloud Sync profile, while the Browser profile it came from is here */
  protected readonly movedHere = computed(() => {
    const active = this.storageContext.activeConfig();
    const move = active?.migratedFrom;
    if (active?.type !== 'cloud' || !move || move.at === this.dismissedMove()) {
      return null;
    }
    const source = this.storageContext
      .configurations()
      .find(c => c.id === move.configId);
    if (source?.type !== 'local') return null;
    return {
      count: move.projectCount,
      name: active.displayName ?? '',
      source: source.userProfile?.name ?? '',
      at: move.at,
    };
  });

  protected switchTo(configId: string): void {
    this.storageContext.switchToConfig(configId);
    globalThis.location.assign(appUrl('/'));
  }

  /** Without `upgradeFrom`: this opens what is there and copies nothing */
  protected reconnect(provider: string): void {
    void this.router.navigate(['/setup'], {
      queryParams: { mode: 'cloud', provider },
    });
  }

  protected manageProfiles(): void {
    void this.dialogGateway.openProfileManagerDialog();
  }

  protected dismiss(at: string): void {
    this.dismissedMove.set(at);
    try {
      localStorage.setItem(
        this.storageContext.prefixKey(MOVED_BANNER_DISMISSED_KEY),
        at
      );
    } catch {
      // Storage is full or unavailable: gone until the page is loaded again
    }
  }
}
