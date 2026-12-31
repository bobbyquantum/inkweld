import { inject, Injectable } from '@angular/core';

import { PublicProjectContextService } from '../core/public-project-context.service';
import { documentSyncUrl } from '../core/sync-protocol';
import { ProjectActivationService } from '../local/project-activation.service';

/**
 * The addresses of the sync sockets that send a document of this device.
 *
 * Every one of them names the project that the local copy is of, if that is
 * known. The server refuses the copy when another project has the address by
 * now, whichever document asks first.
 */
@Injectable({ providedIn: 'root' })
export class SyncAddressService {
  private readonly activation = inject(ProjectActivationService);
  private readonly publicContext = inject(PublicProjectContextService);

  /** `documentId` is the server's: `username:slug:element`. */
  socketUrl(webSocketUrl: string, documentId: string): string {
    // What a visitor reads is not kept, so it is no copy of anything
    const copyProjectId = this.publicContext.active()
      ? undefined
      : this.activation.projectIdOf(documentId.split(':', 2).join('/'));
    return documentSyncUrl(webSocketUrl, documentId, copyProjectId);
  }
}
