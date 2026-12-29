import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { encodePathSegment } from '@utils/url-path';
import { firstValueFrom, timeout } from 'rxjs';

/**
 * How long to wait for the list. A server that is out of reach often gives no
 * answer at all, and the request then hangs for minutes.
 */
const MANIFEST_WAIT_MS = 15_000;

/**
 * Response shape for the bulk-sync manifest.
 *
 * NOTE: Declared locally rather than in the generated api-client because
 * regenerating that client requires a Java runtime which is not available
 * everywhere. The generated model now has equivalent types
 * (GetProjectDocumentSyncManifest200Response), so this can be deleted.
 */
export interface DocumentRevisionEntry {
  documentId: string;
  revision: string | null;
  unknown?: boolean;
}

export interface DocumentSyncManifest {
  /**
   * The tree, the chapters and the entries, those in the Trash too, each by its
   * {@link serverDocumentId}. Older servers list only the chapters outside the
   * Trash.
   */
  documents: DocumentRevisionEntry[];
  /**
   * Documents of which the latest changes are only in the server's memory,
   * because it could not store them: on a full disk, say, or when they are too
   * large. The tree and entries can be among them. Missing on older servers.
   */
  unsaved?: string[];
}

/**
 * What the server calls a document. An entry has its kind in front only on
 * this device, in the name of its database.
 */
export function serverDocumentId(documentId: string): string {
  return documentId.replace(/^worldbuilding:/, '');
}

/**
 * Reads the server's per-document revision manifest for a project.
 *
 * Written by hand (rather than via the generated client) so the feature does
 * not block on an OpenAPI/Angular-client regeneration. The auth interceptor
 * attaches the Bearer token automatically; `withCredentials` mirrors the other
 * hand-written services.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentSyncManifestService {
  private readonly http = inject(HttpClient);
  private readonly setupService = inject(SetupService);
  private readonly logger = inject(LoggerService);

  private get baseUrl(): string {
    return `${this.setupService.getServerUrl() ?? ''}/api/v1/projects`;
  }

  /**
   * Fetch the revision manifest. Returns `null` when it cannot be retrieved
   * (offline, no answer, older server, transient error) so callers fall back to syncing
   * every document rather than skipping any.
   */
  async getManifest(
    username: string,
    slug: string
  ): Promise<DocumentSyncManifest | null> {
    try {
      return await firstValueFrom(
        this.http
          .get<DocumentSyncManifest>(
            `${this.baseUrl}/${encodePathSegment(username)}/${encodePathSegment(slug)}/docs/sync-manifest`,
            { withCredentials: true }
          )
          .pipe(timeout(MANIFEST_WAIT_MS))
      );
    } catch (error) {
      this.logger.warn(
        'DocumentSyncManifestService',
        `Could not fetch sync manifest for ${username}/${slug}; syncing all documents`,
        error
      );
      return null;
    }
  }
}
