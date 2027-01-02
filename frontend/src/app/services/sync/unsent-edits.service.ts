import { inject, Injectable, signal } from '@angular/core';
import {
  debounceTime,
  filter,
  groupBy,
  map,
  merge,
  mergeMap,
  type Subscription,
  switchMap,
  take,
  takeUntil,
  throttleTime,
  timer,
} from 'rxjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { BackgroundSyncService } from '../local/background-sync.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { LiveDocumentRegistryService } from '../project/live-document-registry.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentSyncStateService } from './document-sync-state.service';
import { type IElementSyncProvider } from './element-sync-provider.interface';
import { type RefusedDocument } from './project-upload.service';

/** How often the edits of a document are noted while somebody writes in it. */
const NOTE_INTERVAL_MS = 10_000;

/**
 * An edit counts as sent when the connection holds for this long after it. One
 * that breaks without a word is only noticed after half a minute of silence.
 */
const BREAK_NOTICED_MS = 45_000;

/**
 * How long a project has to be connected before its changes are sent: the tree
 * and what is on screen go first.
 */
const SEND_DELAY_MS = 5_000;

const NOTE_THROTTLE = { leading: true, trailing: true };

function isAway(connection: DocumentSyncState): boolean {
  return (
    connection === DocumentSyncState.Local ||
    connection === DocumentSyncState.Unavailable
  );
}

/**
 * Gets what is written in a server project to the server, also when it can't
 * go there at once. A chapter or entry has a connection only while it is open,
 * so what is written in it before the connection returns would stay on this
 * device until somebody opens it here again.
 */
@Injectable({ providedIn: 'root' })
export class UnsentEditsService {
  private readonly liveDocuments = inject(LiveDocumentRegistryService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly syncState = inject(DocumentSyncStateService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly backgroundSync = inject(BackgroundSyncService);
  private readonly storageContext = inject(StorageContextService);
  private readonly logger = inject(LoggerService);

  private readonly refusedDocuments = signal<readonly RefusedDocument[]>([]);

  /**
   * What the user wrote in the open project and the server refuses, because
   * they may only read the project by now. It is on this device only.
   */
  readonly refused = this.refusedDocuments.asReadonly();

  /**
   * Follow an open project until the subscription ends: note which documents
   * are edited, and send what the server lacks each time the project has been
   * connected for a while.
   */
  follow(
    projectKey: string,
    {
      syncState$: connection$,
      localEdit$: treeEdit$,
    }: Pick<IElementSyncProvider, 'syncState$' | 'localEdit$'>
  ): Subscription {
    const documentEdit$ = merge(
      this.liveDocuments.localEdit$,
      this.worldbuilding.localEdit$.pipe(map(id => `worldbuilding:${id}`))
    );
    const following = documentEdit$
      .pipe(
        map(documentId => ({ documentId, editedAt: new Date().toISOString() })),
        groupBy(({ documentId }) => documentId),
        mergeMap(edits =>
          edits.pipe(throttleTime(NOTE_INTERVAL_MS, undefined, NOTE_THROTTLE))
        )
      )
      .subscribe(({ documentId, editedAt }) => {
        void this.note(documentId, editedAt);
      });
    // Then the app also looks after the project when it isn't opened again
    following.add(
      merge(documentEdit$, treeEdit$)
        .pipe(
          switchMap(() =>
            connection$.pipe(
              filter(isAway),
              take(1),
              takeUntil(timer(BREAK_NOTICED_MS))
            )
          ),
          throttleTime(NOTE_INTERVAL_MS, undefined, NOTE_THROTTLE)
        )
        .subscribe(() => {
          void this.projectSync.setContentPending(projectKey, true);
        })
    );
    following.add(
      connection$
        .pipe(
          debounceTime(SEND_DELAY_MS),
          filter(connection => connection === DocumentSyncState.Synced)
        )
        .subscribe(() => {
          void this.backgroundSync.sendChanges(projectKey).then(outcome => {
            if (!outcome || following.closed) return;
            const { refused, unknown } = outcome;
            // What could not be compared this time stays as it was
            this.refusedDocuments.update(before => [
              ...refused,
              ...before.filter(({ documentId }) =>
                unknown.includes(documentId)
              ),
            ]);
          });
        })
    );
    following.add(() => this.refusedDocuments.set([]));
    return following;
  }

  /** Whether a chapter or entry has edits that the server refuses. */
  isRefused(documentId: string): boolean {
    return this.refused().some(document => document.documentId === documentId);
  }

  /**
   * Delete this device's copies of these documents, as far as the server still
   * refuses them. Resolves to whether the page has to be loaded again, which
   * gets the server's. A copy that the browser doesn't delete is found again
   * after that. The project stays marked as unfinished until all of it has
   * been compared: something else may not have been sent either.
   */
  async discardRefused(shown: readonly RefusedDocument[]): Promise<boolean> {
    const documentIds = shown
      .map(({ documentId }) => documentId)
      .filter(id => this.isRefused(id));
    await Promise.all(documentIds.map(id => this.discard(id)));
    return documentIds.length > 0;
  }

  private async discard(documentId: string): Promise<void> {
    try {
      await this.storageContext.deleteDocumentDatabases([documentId]);
      await this.syncState.delete(documentId);
    } catch (error) {
      this.logger.warn('UnsentEdits', `Could not discard ${documentId}`, error);
    }
  }

  private async note(documentId: string, editedAt: string): Promise<void> {
    try {
      await this.syncState.noteEdit(documentId, editedAt);
    } catch (error) {
      this.logger.warn(
        'UnsentEdits',
        `Could not note that ${documentId} was edited`,
        error
      );
    }
  }
}
