import { inject, Injectable } from '@angular/core';
import {
  debounceTime,
  filter,
  groupBy,
  map,
  merge,
  mergeMap,
  type Observable,
  type Subscription,
  throttleTime,
  withLatestFrom,
} from 'rxjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import { LoggerService } from '../core/logger.service';
import { BackgroundSyncService } from '../local/background-sync.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { LiveDocumentRegistryService } from '../project/live-document-registry.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentSyncStateService } from './document-sync-state.service';

/** How often the edits of a document are noted while somebody writes in it. */
const NOTE_INTERVAL_MS = 10_000;

/**
 * How long a project has to be connected before its changes are sent: the tree
 * and what is on screen go first.
 */
const SEND_DELAY_MS = 5_000;

/** When a document was edited last. */
interface Edit {
  documentId: string;
  editedAt: string;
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
  private readonly logger = inject(LoggerService);

  /**
   * Follow an open project until the subscription ends: note which documents
   * are edited, and send what the server lacks each time the project has been
   * connected for a while.
   */
  follow(
    projectKey: string,
    connection$: Observable<DocumentSyncState>
  ): Subscription {
    const edits$ = merge(
      this.liveDocuments.localEdit$,
      this.worldbuilding.localEdit$.pipe(map(id => `worldbuilding:${id}`))
    ).pipe(
      map(documentId => ({ documentId, editedAt: new Date().toISOString() })),
      groupBy(({ documentId }) => documentId),
      mergeMap(edits =>
        edits.pipe(
          throttleTime(NOTE_INTERVAL_MS, undefined, {
            leading: true,
            trailing: true,
          })
        )
      ),
      withLatestFrom(connection$)
    );
    const following = edits$.subscribe(([edit, connection]) => {
      void this.note(projectKey, edit, connection);
    });
    following.add(
      connection$
        .pipe(
          debounceTime(SEND_DELAY_MS),
          filter(connection => connection === DocumentSyncState.Synced)
        )
        .subscribe(() => {
          void this.backgroundSync.sendChanges(projectKey);
        })
    );
    return following;
  }

  private async note(
    projectKey: string,
    { documentId, editedAt }: Edit,
    connection: DocumentSyncState
  ): Promise<void> {
    const isAway =
      connection === DocumentSyncState.Local ||
      connection === DocumentSyncState.Unavailable;
    try {
      await this.syncState.noteEdit(documentId, editedAt);
      // Then the app also looks after it when the project isn't opened again.
      if (isAway) await this.projectSync.setContentPending(projectKey, true);
    } catch (error) {
      this.logger.warn(
        'UnsentEdits',
        `Could not note that ${documentId} was edited`,
        error
      );
    }
  }
}
