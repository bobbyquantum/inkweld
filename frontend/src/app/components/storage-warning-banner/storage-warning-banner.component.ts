import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@jsverse/transloco';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { StoragePersistenceService } from '@services/core/storage-persistence.service';

import { docsUrl, STORAGE_DELETION_GUIDE_PATH } from '../../config/docs-links';

/**
 * Says on the bookshelf of a Browser profile that this browser deletes the
 * projects when Inkweld isn't opened for some weeks, and what helps. The home
 * page shows it while {@link StoragePersistenceService.warns} is true.
 */
@Component({
  selector: 'app-storage-warning-banner',
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './storage-warning-banner.component.html',
  styleUrl: './storage-warning-banner.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StorageWarningBannerComponent {
  private readonly storagePersistence = inject(StoragePersistenceService);
  private readonly appModePolicy = inject(AppModePolicyService);
  private readonly dialogGateway = inject(DialogGatewayService);

  protected readonly guideUrl = docsUrl(STORAGE_DELETION_GUIDE_PATH);

  private readonly targets = computed(() =>
    this.appModePolicy.upgradeTargets('local')
  );

  protected readonly bodyKey = computed(() =>
    this.targets().includes('cloud')
      ? 'home.storageWarning.bodySync'
      : 'home.storageWarning.bodyExport'
  );

  /** Label of the button that leads to a second copy, null without a way */
  protected readonly connectKey = computed(() => {
    if (this.targets().includes('cloud')) {
      return 'settings.connectionTab.upgradeProfile';
    }
    return this.targets().includes('server')
      ? 'settings.connectionTab.moveToServer'
      : null;
  });

  protected connect(): void {
    void this.dialogGateway.openProfileManagerDialog({ view: 'upgrade' });
  }

  protected close(): void {
    this.storagePersistence.closeWarning();
  }
}
