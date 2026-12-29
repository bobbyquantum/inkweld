import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoModule } from '@jsverse/transloco';

import { ThemeService } from '../../../themes/theme.service';
import { docsUrl, STORAGE_BLOCKED_GUIDE_PATH } from '../../config/docs-links';

/**
 * Takes the place of the app in a browser that doesn't let it store anything
 * (`start-app.ts`). Projects, sign-in and settings all live in the browser's
 * storage, so nothing of the app would work.
 */
@Component({
  selector: 'app-storage-blocked',
  imports: [MatButtonModule, TranslocoModule],
  templateUrl: './storage-blocked.component.html',
  styleUrl: './storage-blocked.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StorageBlockedComponent {
  protected readonly guideUrl = docsUrl(STORAGE_BLOCKED_GUIDE_PATH);

  /** What to enter in the browser's settings, to allow only this website. */
  protected readonly address = globalThis.location.origin;

  constructor() {
    inject(ThemeService).initTheme();
  }

  protected reload(): void {
    globalThis.location.reload();
  }
}
