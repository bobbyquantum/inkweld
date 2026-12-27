import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { debounceTime } from 'rxjs';

import { docsUrl, STORAGE_REFUSAL_GUIDE_PATH } from '../../config/docs-links';
import { DocumentSyncState } from '../../models/document-sync-state';

/**
 * The browser is mostly asked again after a second, and the text of a closed
 * document is held until it is stored. What is over by then needs no word.
 */
export const SETTLING_MS = 2_000;

/**
 * - `removed`: another window deleted the stored copy of the open project
 * - `offline`: the browser refuses to store something, and the server that
 *   would have it can't be reached
 * - `refused`: the same where only this page has it
 */
type Reason = 'removed' | 'offline' | 'refused';

const TEXTS: Record<Reason, string> = {
  removed: 'app.notSaved.removed',
  offline: 'app.notSaved.offline',
  refused: 'app.notSaved.refused',
};

/** A bar above the page while what is written would be lost with the page. */
@Component({
  selector: 'app-not-saved-bar',
  imports: [MatButtonModule, RouterLink, TranslocoModule],
  templateUrl: './not-saved-bar.component.html',
  styleUrl: './not-saved-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'alert',
    '[class.app-bar]': '!!reason()',
  },
})
export class NotSavedBarComponent {
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly projectState = inject(ProjectStateService);
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);

  protected readonly texts = TEXTS;
  protected readonly guideUrl = docsUrl(STORAGE_REFUSAL_GUIDE_PATH);

  private readonly isProjectRemoved = computed(() => {
    const projectKey = this.projectState.openProjectKey();
    if (!projectKey) return false;
    const tree = `${projectKey.replace('/', ':')}:elements`;
    return this.documentStorage.isRemoved(
      this.storageContext.prefixDocumentId(tree)
    );
  });

  private readonly currentReason = computed<Reason | null>(() => {
    if (this.isProjectRemoved()) return 'removed';
    if (!this.documentStorage.isRefusing()) return null;
    if (this.setupService.getMode() !== 'server') return 'refused';
    const state = this.projectState.getSyncState();
    if (state !== DocumentSyncState.Synced) return 'offline';
    // The server has the open documents, and not all of the closed ones
    return this.documentStorage.holdsUnsentText() ? 'refused' : null;
  });

  protected readonly reason = toSignal(
    toObservable(this.currentReason).pipe(debounceTime(SETTLING_MS)),
    { initialValue: null }
  );
}
