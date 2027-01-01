import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { UnsentEditsService } from '@services/sync/unsent-edits.service';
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
 * - `viewer`: the server refuses what was written here, because the user may
 *   only read the project by now
 */
type Reason = 'removed' | 'offline' | 'refused' | 'viewer';

const TEXTS: Record<Reason, string> = {
  removed: 'app.notSaved.removed',
  offline: 'app.notSaved.offline',
  refused: 'app.notSaved.refused',
  viewer: 'app.notSaved.viewer',
};

/**
 * A bar above the page while what is written would be lost with the page, or
 * can't get to the others.
 */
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
  private readonly unsentEdits = inject(UnsentEditsService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);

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
    const isSynced =
      this.projectState.getSyncState() === DocumentSyncState.Synced;
    if (this.documentStorage.isRefusing()) {
      if (this.setupService.getMode() !== 'server') return 'refused';
      if (!isSynced) return 'offline';
      // The server has the open documents, and not all of the closed ones
      if (this.documentStorage.holdsUnsentText()) return 'refused';
    }
    return isSynced && this.unsentEdits.refused().length > 0 ? 'viewer' : null;
  });

  protected readonly reason = toSignal(
    toObservable(this.currentReason).pipe(debounceTime(SETTLING_MS)),
    { initialValue: null }
  );

  /** Name what the server refuses, and offer to take its copies instead. */
  protected async showRefused(): Promise<void> {
    // More can be found while the window is open, which nobody has agreed to
    const shown = this.unsentEdits.refused();
    const text = (key: string) =>
      this.transloco.translate(`app.notSaved.viewerDetails.${key}`);
    const isDiscarded = await this.dialogGateway.openConfirmationDialog({
      title: text('title'),
      message: text('message'),
      details: shown.map(({ name }) => name),
      cancelText: text('keep'),
      confirmText: text('discard'),
    });
    if (!isDiscarded) return;
    if (await this.unsentEdits.discardRefused(shown)) {
      globalThis.location.reload();
    }
  }
}
