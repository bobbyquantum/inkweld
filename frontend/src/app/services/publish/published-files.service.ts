import { inject, Injectable, signal } from '@angular/core';
import { nanoid } from 'nanoid';
import { BehaviorSubject } from 'rxjs';

import {
  type CreatePublishedFileRequest,
  type PublishedFile,
  SharePermission,
  type UpdatePublishedFileRequest,
} from '../../models/published-file';
import { toReadableBlob } from '../../utils/readable-blob';
import { encodePathSegment } from '../../utils/url-path';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { LocalStorageService } from '../local/local-storage.service';
import { StorageUsageService } from '../user/storage-usage.service';

/**
 * Storage key prefix for published file metadata in IndexedDB
 */
const PUBLISHED_FILES_KEY = 'published-files';

/**
 * Storage key prefix for published file blobs
 */
const PUBLISHED_BLOB_PREFIX = 'published-';

/**
 * The server requires every metadata key (`subtitle`, `language` and
 * `wordCount` are nullable, not optional), and JSON.stringify drops
 * `undefined`, so absent values must be sent as explicit nulls.
 */
export function toWireRequest(request: CreatePublishedFileRequest): unknown {
  const { metadata } = request;
  return {
    ...request,
    metadata: {
      ...metadata,
      subtitle: metadata.subtitle ?? null,
      language: metadata.language ?? null,
      wordCount: metadata.wordCount ?? null,
    },
  };
}

/** JSON body of a failed API reply. */
interface ApiErrorBody {
  code?: string;
  error?: string;
  message?: string;
}

/**
 * Read a failed reply's body, or null when it is not JSON. A body can only
 * be read once, so read it here and pass it on.
 */
async function readErrorBody(response: Response): Promise<ApiErrorBody | null> {
  return (await response.json().catch(() => null)) as ApiErrorBody | null;
}

/** "<status> <detail>" for a failed reply. */
function describeFailure(
  response: Response,
  body: ApiErrorBody | null
): string {
  // Thrown domain errors carry the detail in `message` ("error" is just the
  // status name); hand-written route replies only set `error`.
  const detail = body?.message ?? body?.error ?? response.statusText;
  return detail ? `${response.status} ${detail}` : `${response.status}`;
}

/** Rebuild the create request from a stored record (for upload retries). */
function toCreateRequest(file: PublishedFile): CreatePublishedFileRequest {
  return {
    filename: file.filename,
    format: file.format,
    mimeType: file.mimeType,
    planName: file.planName,
    planId: file.planId ?? undefined,
    sharePermission: file.sharePermission,
    metadata: file.metadata,
  };
}

/**
 * Service for managing published files (EPUB, PDF, HTML, Markdown exports).
 *
 * Features:
 * - Offline-first: Files are stored in IndexedDB for immediate access
 * - Online sync: When online, files are uploaded to the server for persistence/sharing
 * - Share links: Generate shareable URLs with configurable permissions
 *
 * Storage strategy:
 * - Metadata: IndexedDB under key "projectKey:published-files" as JSON array
 * - Blobs: IndexedDB under key "projectKey:published-{id}"
 * - Server: POST to /api/v1/projects/:username/:slug/published
 */
@Injectable({
  providedIn: 'root',
})
export class PublishedFilesService {
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly logger = inject(LoggerService);
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly storageUsage = inject(StorageUsageService);

  /**
   * Whether the most recent server upload was refused because the owner's
   * sync capacity is full. The file is still saved on this device; only
   * sharing it from the server is unavailable.
   */
  readonly lastUploadRefusedForQuota = signal(false);

  /**
   * Why the last server upload failed (null when it succeeded or none was
   * attempted). The file is still saved on this device in that case.
   */
  readonly lastUploadError = signal<string | null>(null);

  /** Current project's published files (reactive) */
  private readonly filesSubject = new BehaviorSubject<PublishedFile[]>([]);
  readonly files$ = this.filesSubject.asObservable();

  /**
   * Whether {@link files$} holds all files of the project. It is `incomplete`
   * when the server didn't say which ones it has.
   */
  readonly listState = signal<'loading' | 'complete' | 'incomplete'>('loading');

  /** Currently loaded project key */
  private currentProjectKey: string | null = null;

  /**
   * Lists that could not be stored (the browser's storage is full), by storage
   * key. They stand in for the stored ones until a later write succeeds.
   */
  private readonly unstoredFiles = new Map<string, PublishedFile[]>();

  /**
   * Check if we're in online (server) mode
   */
  private isOnline(): boolean {
    return this.setupService.getMode() === 'server';
  }

  /**
   * Get the server base URL
   */
  private getServerUrl(): string {
    return this.setupService.getServerUrl() || globalThis.location.origin;
  }

  /**
   * Headers for a direct `fetch` call to `url` on the API.
   *
   * The API lives on a separate origin in hosted deployments, so cookies are
   * not sent; authentication is a bearer token, exactly as the HTTP
   * interceptor attaches for HttpClient requests, and like it only for a URL
   * on the active profile's server.
   */
  private authHeaders(
    url: string,
    extra: Record<string, string> = {}
  ): HeadersInit {
    const headers: Record<string, string> = { ...extra };
    if (this.publicContext.active())
      return { ...headers, 'X-Inkweld-Public-View': 'true' };
    const token = this.authTokenService.getTokenForUrl(url);
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * API URL of a project's published files, or of one of them, each path
   * segment encoded.
   */
  private publishedUrl(projectKey: string, fileId?: string): string {
    const [username, slug] = projectKey.split('/');
    const base = `${this.getServerUrl()}/api/v1/projects/${encodePathSegment(username)}/${encodePathSegment(slug)}/published`;
    return fileId ? `${base}/${encodePathSegment(fileId)}` : base;
  }

  /**
   * Load published files for a project
   */
  async loadFiles(projectKey: string): Promise<PublishedFile[]> {
    this.listState.set('loading');
    this.currentProjectKey = projectKey;
    let isComplete = !this.isOnline();

    try {
      if (this.publicContext.active()) {
        const files = await this.fetchFromServer(projectKey);
        if (!files)
          throw new Error('Public published files could not be loaded');
        if (this.currentProjectKey === projectKey)
          this.filesSubject.next(files);
        isComplete = true;
        return files;
      }
      // Load from offline storage first (fast, always available)
      this.filesSubject.next(this.loadOfflineMetadata(projectKey));

      // If online, fetch from server and merge
      if (this.isOnline()) {
        const serverFiles = await this.fetchFromServer(projectKey);
        if (serverFiles) {
          isComplete = true;
          // Merge: server is source of truth for synced files
          return this.changeFiles(projectKey, files =>
            this.mergeFiles(files, serverFiles)
          );
        }
      }

      // Not the list from before the request: a book may be finished since.
      return this.loadOfflineMetadata(projectKey);
    } catch (err) {
      this.logger.error('Failed to load published files', String(err));
      isComplete = false;
      return [];
    } finally {
      if (this.currentProjectKey === projectKey) {
        this.listState.set(isComplete ? 'complete' : 'incomplete');
      }
    }
  }

  /**
   * Save a newly published file
   *
   * @param projectKey - "username/slug" format
   * @param blob - The generated file blob
   * @param request - File metadata
   * @param options - `upload: false` keeps the file on this device, for
   *   collaborators: the server takes published files from the owner only.
   * @returns The file's record, also when there was no room for the file: see
   *   {@link isKept}.
   */
  async savePublishedFile(
    projectKey: string,
    blob: Blob,
    request: CreatePublishedFileRequest,
    options: { upload?: boolean } = {}
  ): Promise<PublishedFile> {
    const id = nanoid(12);
    const now = new Date().toISOString();

    const file: PublishedFile = {
      id,
      projectId: projectKey, // Will be replaced with actual ID on server sync
      filename: request.filename,
      format: request.format,
      mimeType: request.mimeType,
      size: blob.size,
      planName: request.planName,
      planId: request.planId,
      sharePermission: request.sharePermission || SharePermission.Private,
      createdAt: now,
      updatedAt: now,
      metadata: request.metadata,
    };

    try {
      // Save blob to offline storage
      await this.localStorage.saveMedia(
        projectKey,
        `${PUBLISHED_BLOB_PREFIX}${id}`,
        blob,
        request.filename
      );

      // Update metadata list, newest first like the server's
      this.changeFiles(projectKey, files => [file, ...files]);
    } catch (err) {
      this.logger.warn(
        'PublishedFiles',
        `This browser did not store "${request.filename}"`,
        err
      );
    }

    // Upload to server if online
    this.lastUploadRefusedForQuota.set(false);
    this.lastUploadError.set(null);
    if (this.isOnline() && options.upload !== false) {
      try {
        const serverFile = await this.uploadToServer(projectKey, blob, request);
        if (serverFile) {
          return await this.adoptServerRecord(projectKey, id, serverFile, blob);
        }
      } catch (err) {
        this.logger.warn(
          'Failed to upload published file to server',
          String(err)
        );
        this.lastUploadError.set(
          err instanceof Error ? err.message : String(err)
        );
        // Continue with offline-only file
      }
    }

    return file;
  }

  /**
   * Retry the server upload of a file that was saved locally only.
   *
   * @returns The server record, or null if the upload failed again
   *   (see `lastUploadError`).
   */
  async retryUpload(
    projectKey: string,
    file: PublishedFile,
    blob: Blob
  ): Promise<PublishedFile | null> {
    if (!this.isOnline()) {
      return null;
    }
    this.lastUploadRefusedForQuota.set(false);
    this.lastUploadError.set(null);
    const serverFile = await this.uploadToServer(
      projectKey,
      blob,
      toCreateRequest(file)
    );
    if (!serverFile) {
      return null;
    }
    return this.adoptServerRecord(projectKey, file.id, serverFile, blob);
  }

  /**
   * Replace a local-only record with the server's after an upload.
   *
   * The server assigns its own id and share token, and every later call
   * (permission change, delete, share link) must use those. The local copy of
   * the file is moved to the server id so it is still found offline.
   */
  private async adoptServerRecord(
    projectKey: string,
    localId: string,
    serverFile: PublishedFile,
    blob: Blob
  ): Promise<PublishedFile> {
    if (serverFile.id !== localId) {
      try {
        await this.localStorage.saveMedia(
          projectKey,
          `${PUBLISHED_BLOB_PREFIX}${serverFile.id}`,
          blob,
          serverFile.filename
        );
        await this.localStorage.deleteMedia(
          projectKey,
          `${PUBLISHED_BLOB_PREFIX}${localId}`
        );
      } catch (err) {
        // The file can still be downloaded from the server under its id.
        this.logger.warn(
          'Failed to move published file to its server id',
          String(err)
        );
      }
    }

    // First like in the server's list. The file isn't listed yet when this
    // browser had no room for it.
    this.changeFiles(projectKey, files => [
      serverFile,
      ...files.filter(f => f.id !== localId && f.id !== serverFile.id),
    ]);
    return serverFile;
  }

  /**
   * Get the blob for a published file
   */
  async getFileBlob(projectKey: string, fileId: string): Promise<Blob | null> {
    if (this.publicContext.active())
      return this.downloadFromServer(projectKey, fileId);
    // Try offline first
    const blob = await this.localStorage.getMedia(
      projectKey,
      `${PUBLISHED_BLOB_PREFIX}${fileId}`
    );

    if (blob) {
      return blob;
    }

    // If online, try to download from server
    if (this.isOnline()) {
      return this.downloadFromServer(projectKey, fileId);
    }

    return null;
  }

  /**
   * Download a published file (triggers browser download)
   */
  async downloadFile(projectKey: string, fileId: string): Promise<void> {
    const file = this.findFile(projectKey, fileId);
    if (!file) {
      throw new Error('File not found');
    }

    const blob = await this.getFileBlob(projectKey, fileId);
    if (!blob) {
      throw new Error('File content not found');
    }

    // Create download link
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /**
   * Whether the file is stored on this device or on the server. If not, it
   * exists only as long as the page that made it.
   */
  isKept(projectKey: string, file: PublishedFile): boolean {
    return this.findFile(projectKey, file.id) !== undefined;
  }

  /**
   * Whether the file was never stored on the server: its upload failed, or a
   * collaborator generated it. The server's records carry the project's id;
   * a local one has the project key in its place until it is uploaded.
   */
  isDeviceOnly(projectKey: string, file: PublishedFile): boolean {
    return this.isOnline() && file.projectId === projectKey;
  }

  /** How many of a project's files would be gone with the copy here. */
  countDeviceOnly(projectKey: string): number {
    return this.loadOfflineMetadata(projectKey).filter(file =>
      this.isDeviceOnly(projectKey, file)
    ).length;
  }

  /**
   * Update file sharing permissions.
   *
   * In server mode the server's answer is stored, because the share token
   * comes from the server: a link built from anything else would not open.
   * Throws when the server refuses or cannot be reached, leaving the local
   * record unchanged.
   */
  async updateSharePermission(
    projectKey: string,
    fileId: string,
    permission: SharePermission
  ): Promise<PublishedFile | null> {
    const file = this.findFile(projectKey, fileId);
    if (!file) {
      return null;
    }

    const updated: PublishedFile = this.isOnline()
      ? await this.updateOnServer(projectKey, fileId, {
          sharePermission: permission,
        })
      : {
          ...file,
          sharePermission: permission,
          updatedAt: new Date().toISOString(),
          // Share links are served by a server; a local file has none.
          shareToken: undefined,
        };

    this.changeFiles(projectKey, files =>
      files.map(f => (f.id === fileId ? updated : f))
    );

    return updated;
  }

  /**
   * Get share URL for a file.
   *
   * The link points at the server's `/share/:token` page (not at this app's
   * origin): on hosted deployments the app and the API are different origins
   * and only the server knows which file a token belongs to.
   */
  getShareUrl(file: PublishedFile): string | null {
    if (!file.shareToken) {
      return null;
    }

    const baseUrl = this.getServerUrl();
    return `${baseUrl}/share/${file.shareToken}`;
  }

  /**
   * Delete a published file.
   *
   * In server mode the server copy goes first. If that fails the file, and
   * any share link to it, is still live, so the local copy is kept and the
   * error is thrown for the caller to report.
   */
  async deleteFile(projectKey: string, fileId: string): Promise<void> {
    const file = this.filesSubject.value.find(f => f.id === fileId);
    if (this.isOnline() && !(file && this.isDeviceOnly(projectKey, file))) {
      await this.deleteOnServer(projectKey, fileId);
    }

    await this.localStorage.deleteMedia(
      projectKey,
      `${PUBLISHED_BLOB_PREFIX}${fileId}`
    );

    this.changeFiles(projectKey, files => files.filter(f => f.id !== fileId));
  }

  // ============================================
  // PRIVATE: Offline Storage
  // ============================================

  private loadOfflineMetadata(projectKey: string): PublishedFile[] {
    const key = this.storageContext.prefixKey(
      `${projectKey}:${PUBLISHED_FILES_KEY}`
    );
    const unstored = this.unstoredFiles.get(key);
    if (unstored) return unstored;
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        return JSON.parse(stored) as PublishedFile[];
      }
    } catch (err) {
      this.logger.warn(
        'Failed to load offline published files metadata',
        String(err)
      );
    }
    return [];
  }

  /**
   * Change the stored list of `projectKey`. The list on screen can be that of
   * another project by now (an upload takes a while), so it is neither the
   * source of the change nor replaced by it then.
   *
   * @returns The project's new list
   */
  private changeFiles(
    projectKey: string,
    change: (files: PublishedFile[]) => PublishedFile[]
  ): PublishedFile[] {
    const files = change(this.loadOfflineMetadata(projectKey));
    this.saveOfflineMetadata(projectKey, files);
    if ((this.currentProjectKey ?? projectKey) === projectKey) {
      this.filesSubject.next(files);
    }
    return files;
  }

  /**
   * Find a file of `projectKey`, also when the list on screen is that of
   * another project by now.
   */
  private findFile(
    projectKey: string,
    fileId: string
  ): PublishedFile | undefined {
    const wanted = (f: PublishedFile) => f.id === fileId;
    return (
      this.filesSubject.value.find(wanted) ??
      this.loadOfflineMetadata(projectKey).find(wanted)
    );
  }

  private saveOfflineMetadata(
    projectKey: string,
    files: PublishedFile[]
  ): void {
    const key = this.storageContext.prefixKey(
      `${projectKey}:${PUBLISHED_FILES_KEY}`
    );
    try {
      localStorage.setItem(key, JSON.stringify(files));
      this.unstoredFiles.delete(key);
    } catch (err) {
      this.unstoredFiles.set(key, files);
      this.logger.warn(
        'Failed to save offline published files metadata',
        String(err)
      );
    }
  }

  // ============================================
  // PRIVATE: Server Operations
  // ============================================

  private async fetchFromServer(
    projectKey: string
  ): Promise<PublishedFile[] | null> {
    try {
      const url = this.publishedUrl(projectKey);
      const response = await fetch(url, {
        headers: this.authHeaders(url),
        credentials: 'include',
      });

      if (!response.ok) {
        return null;
      }

      return (await response.json()) as PublishedFile[];
    } catch {
      return null;
    }
  }

  private async uploadToServer(
    projectKey: string,
    blob: Blob,
    request: CreatePublishedFileRequest
  ): Promise<PublishedFile | null> {
    try {
      const formData = new FormData();
      // Safari can send an IndexedDB Blob as an empty body; see toReadableBlob.
      formData.append('file', await toReadableBlob(blob), request.filename);
      formData.append('metadata', JSON.stringify(toWireRequest(request)));

      const url = this.publishedUrl(projectKey);
      const response = await fetch(url, {
        method: 'POST',
        headers: this.authHeaders(url),
        body: formData,
        credentials: 'include',
      });

      if (!response.ok) {
        const body = await readErrorBody(response);
        if (response.status === 403 && body?.code === 'QUOTA_EXCEEDED') {
          this.lastUploadRefusedForQuota.set(true);
          void this.storageUsage.load();
        }
        this.lastUploadError.set(describeFailure(response, body));
        return null;
      }

      return (await response.json()) as PublishedFile;
    } catch (err) {
      this.lastUploadError.set(
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  }

  private async downloadFromServer(
    projectKey: string,
    fileId: string
  ): Promise<Blob | null> {
    try {
      const url = this.publishedUrl(projectKey, fileId);
      const response = await fetch(url, {
        headers: this.authHeaders(url),
        credentials: 'include',
      });

      if (!response.ok) {
        return null;
      }

      return await response.blob();
    } catch {
      return null;
    }
  }

  private async updateOnServer(
    projectKey: string,
    fileId: string,
    request: UpdatePublishedFileRequest
  ): Promise<PublishedFile> {
    const url = this.publishedUrl(projectKey, fileId);
    const response = await fetch(url, {
      method: 'PATCH',
      headers: this.authHeaders(url, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(request),
      credentials: 'include',
    });
    if (!response.ok) {
      throw new Error(describeFailure(response, await readErrorBody(response)));
    }
    return (await response.json()) as PublishedFile;
  }

  private async deleteOnServer(
    projectKey: string,
    fileId: string
  ): Promise<void> {
    const url = this.publishedUrl(projectKey, fileId);
    const response = await fetch(url, {
      method: 'DELETE',
      headers: this.authHeaders(url),
      credentials: 'include',
    });
    // 404: already deleted, or saved here while its upload failed
    if (!response.ok && response.status !== 404) {
      throw new Error(describeFailure(response, await readErrorBody(response)));
    }
  }

  // ============================================
  // PRIVATE: Merge Logic
  // ============================================

  private mergeFiles(
    offline: PublishedFile[],
    server: PublishedFile[]
  ): PublishedFile[] {
    // Server files take precedence for synced items
    // Offline-only files (not yet synced) are kept
    const serverIds = new Set(server.map(f => f.id));
    const offlineOnly = offline.filter(f => !serverIds.has(f.id));
    return [...server, ...offlineOnly].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }
}
