import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { mediaTypeFromFilename } from '@utils/media-reference';
import { firstValueFrom } from 'rxjs';

import { PublicProjectContextService } from '../core/public-project-context.service';
import { StorageContextService } from '../core/storage-context.service';
import { type StorageConfig, StorageService } from './storage.service';

/**
 * Metadata for AI-generated images
 */
export interface GenerationMetadata {
  /** The prompt used to generate the image */
  prompt: string;
  /** AI model used (e.g., "gemini-2.0-flash-exp") */
  model: string;
  /** Provider used (e.g., "openrouter", "openai") */
  provider: string;
  /** Image size requested (e.g., "768x1344") */
  size: string;
  /** When the image was generated */
  generatedAt: string;
}

/**
 * Stored media record in IndexedDB
 */
export interface StoredMedia {
  /** Composite key: "projectKey:mediaId" */
  id: string;
  /** The actual binary data */
  blob: Blob;
  /** MIME type (e.g., 'image/jpeg') */
  mimeType: string;
  /** File size in bytes */
  size: number;
  /** When this was stored */
  createdAt: string;
  /** Original filename if applicable */
  filename?: string;
  /** Optional generation metadata for AI-generated images */
  generation?: GenerationMetadata;
}

/**
 * Lightweight media info (without blob) for listing
 */
export interface MediaInfo {
  mediaId: string;
  mimeType: string;
  size: number;
  createdAt: string;
  filename?: string;
  /** Optional generation metadata for AI-generated images */
  generation?: GenerationMetadata;
}

const MEDIA_DB_BASE_NAME = 'inkweld-media';

const STORE_NAME = 'media';

/**
 * How long a public project's media listing is reused to find the file a
 * `getMedia` call names. The Media tab lists the project and then asks for
 * every image, which would otherwise list it again for each one.
 */
const PUBLIC_LISTING_REUSE_MS = 10_000;

/** One file of a public project's server media listing. */
interface PublicMediaListItem {
  filename: string;
  mimeType?: string;
  size: number;
  uploadedAt?: string;
}

/**
 * Service for storing and retrieving media (images, covers, etc.) in IndexedDB.
 *
 * Key format: "projectKey:mediaId" where:
 * - projectKey = "username/slug"
 * - mediaId = "cover" | "avatar" | "img-{uuid}" | "export-epub" | etc.
 *
 * @example
 * ```typescript
 * // Save a project cover
 * await localStorage.saveMedia('alice/my-novel', 'cover', coverBlob);
 *
 * // Get a blob URL for display
 * const url = await localStorage.getMediaUrl('alice/my-novel', 'cover-1700000000000');
 *
 * // Save an inline image
 * await localStorage.saveMedia('alice/my-novel', `img-${uuid}`, imageBlob);
 *
 * // List all images in a project
 * const images = await localStorage.listMedia('alice/my-novel');
 *
 * // Cleanup when closing project
 * localStorage.revokeProjectUrls('alice/my-novel');
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class LocalStorageService {
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly http = inject(HttpClient);
  private readonly storageService = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private db: IDBDatabase | null = null;
  private initPromise: Promise<IDBDatabase> | null = null;
  /** Name of the database `db` holds (or is opening) */
  private ownDbName: string | null = null;

  /** Cache of active blob URLs to prevent memory leaks */
  private readonly activeUrls = new Map<string, string>();

  /** The latest public media listing per project URL, and when it was asked for. */
  private readonly publicListings = new Map<
    string,
    { at: number; items: Promise<MediaInfo[]> }
  >();

  /**
   * Get the database config with the prefixed database name
   */
  private get dbConfig(): StorageConfig {
    return {
      dbName: this.storageContext.prefixDbName(MEDIA_DB_BASE_NAME),
      version: 1,
      stores: {
        media: 'id', // Primary store, keyed by composite "projectKey:mediaId"
      },
    };
  }

  /**
   * Initialize the media database. Called automatically on first use.
   */
  private ensureDb(): Promise<IDBDatabase> {
    const config = this.dbConfig;
    // The move to a server switches profiles without a reload: read the
    // active profile's media, not the one opened before the switch
    if (this.ownDbName && this.ownDbName !== config.dbName) {
      this.storageService.closeDatabase(this.ownDbName);
      this.db = null;
      this.initPromise = null;
      this.ownDbName = null;
    }

    if (this.db) {
      return Promise.resolve(this.db);
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.ownDbName = config.dbName;
    this.initPromise = this.storageService
      .initializeDatabase(config)
      .then(db => {
        this.db = db;
        return db;
      });

    return this.initPromise;
  }

  /**
   * Create the composite key for storage
   */
  private makeKey(projectKey: string, mediaId: string): string {
    return `${this.publicContext.active() ? this.publicContext.storagePrefix() : ''}${projectKey}:${mediaId}`;
  }

  /** Fetch anonymous media from its serving project, never a saved profile's database. */
  private publicMediaUrl(projectKey: string): string {
    return `${this.publicContext.serverUrl()}/api/v1/media/${projectKey.split('/').map(encodeURIComponent).join('/')}`;
  }

  /**
   * List a public project's media on its server. The listing is kept for a
   * few seconds so the files it names can be fetched without listing again.
   */
  private fetchPublicListing(projectKey: string): Promise<MediaInfo[]> {
    const url = this.publicMediaUrl(projectKey);
    const items = firstValueFrom(
      this.http.get<{ items: PublicMediaListItem[] }>(url)
    ).then(response => response.items.map(toPublicMediaInfo));
    const entry = { at: Date.now(), items };
    this.publicListings.set(url, entry);
    // A failed listing is not reused.
    items.catch(() => {
      if (this.publicListings.get(url) === entry)
        this.publicListings.delete(url);
    });
    return items;
  }

  /**
   * Download the file a public `getMedia` call names (by media id or file
   * name), or null when the project doesn't list it. A recent listing is
   * used when it has the file; otherwise, or when that file has gone since
   * (a 404), the project is listed again.
   */
  private async getPublicMedia(
    projectKey: string,
    mediaId: string
  ): Promise<Blob | null> {
    const matches = (item: MediaInfo) =>
      item.mediaId === mediaId || item.filename === mediaId;
    const recent = this.publicListings.get(this.publicMediaUrl(projectKey));
    if (recent && Date.now() - recent.at < PUBLIC_LISTING_REUSE_MS) {
      const found = (await recent.items.catch(() => [])).find(matches);
      if (found) {
        try {
          return await this.downloadPublicFile(projectKey, found);
        } catch (error) {
          // Replaced or deleted since that listing: look again
          if (!(error instanceof HttpErrorResponse && error.status === 404))
            throw error;
        }
      }
    }
    const item = (await this.fetchPublicListing(projectKey)).find(matches);
    return item ? this.downloadPublicFile(projectKey, item) : null;
  }

  /** Download one listed file of a public project from its server. */
  private downloadPublicFile(
    projectKey: string,
    item: MediaInfo
  ): Promise<Blob> {
    return firstValueFrom(
      this.http.get(
        `${this.publicMediaUrl(projectKey)}/${encodeURIComponent(item.filename ?? item.mediaId)}`,
        { responseType: 'blob' }
      )
    );
  }

  /**
   * Parse a composite key back into parts
   */
  private parseKey(key: string): { projectKey: string; mediaId: string } {
    const lastColon = key.lastIndexOf(':');
    return {
      projectKey: key.substring(0, lastColon),
      mediaId: key.substring(lastColon + 1),
    };
  }

  // ============================================
  // CORE MEDIA OPERATIONS
  // ============================================

  /**
   * Save media to IndexedDB
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   * @param blob - The binary data to store
   * @param filename - Optional original filename
   * @param generation - Optional generation metadata for AI-generated images
   */
  async saveMedia(
    projectKey: string,
    mediaId: string,
    blob: Blob,
    filename?: string,
    generation?: GenerationMetadata
  ): Promise<void> {
    if (this.publicContext.active())
      throw new Error('Public project media is read-only');
    const db = await this.ensureDb();
    const key = this.makeKey(projectKey, mediaId);

    const record: StoredMedia = {
      id: key,
      blob,
      mimeType: blob.type || 'application/octet-stream',
      size: blob.size,
      createdAt: new Date().toISOString(),
      filename,
      generation,
    };

    await this.storageService.put(db, STORE_NAME, record);

    // Invalidate any cached URL for this media
    this.revokeUrl(projectKey, mediaId);
  }

  /**
   * Get media blob from IndexedDB
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   * @returns The blob or null if not found
   */
  async getMedia(projectKey: string, mediaId: string): Promise<Blob | null> {
    if (this.publicContext.active()) {
      return this.getPublicMedia(projectKey, mediaId);
    }
    const db = await this.ensureDb();
    const key = this.makeKey(projectKey, mediaId);

    const record = await this.storageService.get<StoredMedia>(
      db,
      STORE_NAME,
      key
    );
    return record?.blob ?? null;
  }

  /**
   * Delete media from IndexedDB
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   */
  async deleteMedia(projectKey: string, mediaId: string): Promise<void> {
    if (this.publicContext.active())
      throw new Error('Public project media is read-only');
    const db = await this.ensureDb();
    const key = this.makeKey(projectKey, mediaId);

    await this.storageService.delete(db, STORE_NAME, key);

    // Revoke any cached URL
    this.revokeUrl(projectKey, mediaId);
  }

  /**
   * Check if media exists in IndexedDB
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   */
  async hasMedia(projectKey: string, mediaId: string): Promise<boolean> {
    const blob = await this.getMedia(projectKey, mediaId);
    return blob !== null;
  }

  /**
   * List all media IDs for a project
   *
   * @param projectKey - "username/slug" format
   * @param prefix - Optional prefix filter (e.g., "img-" for just images)
   * @returns Array of mediaIds
   */
  async listMedia(projectKey: string, prefix?: string): Promise<MediaInfo[]> {
    if (this.publicContext.active()) {
      const items = await this.fetchPublicListing(projectKey);
      return items.filter(item => !prefix || item.mediaId.startsWith(prefix));
    }
    const db = await this.ensureDb();
    const keyPrefix = `${projectKey}:${prefix ?? ''}`;

    return new Promise<MediaInfo[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const results: MediaInfo[] = [];

      // Keys are "projectKey:mediaId", so every record for this project (and
      // prefix) sorts into one contiguous range. Walking only that range keeps
      // the cost proportional to this project's media instead of every
      // project's media on the device — this runs once per project on Sync All.
      const request = store.openCursor(
        IDBKeyRange.bound(keyPrefix, `${keyPrefix}\uffff`)
      );

      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const record = cursor.value as StoredMedia;
          const { mediaId } = this.parseKey(record.id);
          results.push({
            mediaId,
            mimeType: record.mimeType,
            size: record.size,
            createdAt: record.createdAt,
            filename: record.filename,
            generation: record.generation,
          });
          cursor.continue();
        } else {
          resolve(results);
        }
      };

      request.onerror = () =>
        reject(new Error(`Failed to list media: ${request.error?.message}`));
    });
  }

  /**
   * Copy one project's media from one profile's database into another's,
   * under a new project key. The move to a server runs after the sign-in
   * switched the app to the target, so neither side can go through the
   * active profile's database. Media the target already has is kept.
   * Throws when a file can't be copied. Returns how many were copied.
   *
   * The connections it opens are closed afterwards, so they can't block
   * deleting either profile later (cancelling the move removes the target).
   */
  async copyProjectMediaBetweenProfiles(
    fromConfigId: string,
    toConfigId: string,
    fromProjectKey: string,
    toProjectKey: string
  ): Promise<number> {
    const fromDbName = this.profileDbName(fromConfigId);
    const toDbName = this.profileDbName(toConfigId);
    try {
      const source = await this.openProfileDb(fromDbName);
      const keys = await this.projectMediaKeys(source, fromProjectKey);
      if (keys.length === 0) return 0;
      const target = await this.openProfileDb(toDbName);
      let copied = 0;
      // Sequential: media blobs are large; one file at a time bounds memory.
      await forEachSequential(keys, async key => {
        const record = await this.storageService.get<StoredMedia>(
          source,
          STORE_NAME,
          key
        );
        if (!record) return;
        const id = `${toProjectKey}:${this.parseKey(key).mediaId}`;
        const existing = await this.storageService.get<StoredMedia>(
          target,
          STORE_NAME,
          id
        );
        if (existing) return;
        await this.storageService.put(target, STORE_NAME, { ...record, id });
        copied++;
      });
      return copied;
    } finally {
      this.releaseProfileDb(fromDbName);
      this.releaseProfileDb(toDbName);
    }
  }

  /** Name of a profile's media database, whichever profile is active */
  private profileDbName(configId: string): string {
    return `${this.storageContext.getPrefixForConfig(configId)}${MEDIA_DB_BASE_NAME}`;
  }

  private openProfileDb(dbName: string): Promise<IDBDatabase> {
    return this.storageService.initializeDatabase({ ...this.dbConfig, dbName });
  }

  /** Close a profile's media database, unless this service is using it */
  private releaseProfileDb(dbName: string): void {
    if (dbName !== this.ownDbName) this.storageService.closeDatabase(dbName);
  }

  /** Keys of every media record of one project in a media database */
  private projectMediaKeys(
    db: IDBDatabase,
    projectKey: string
  ): Promise<string[]> {
    const keyPrefix = `${projectKey}:`;
    return new Promise<string[]>((resolve, reject) => {
      const request = db
        .transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME)
        .getAllKeys(IDBKeyRange.bound(keyPrefix, `${keyPrefix}￿`));
      request.onsuccess = () =>
        resolve(request.result.filter(k => typeof k === 'string'));
      request.onerror = () =>
        reject(new Error(`Failed to list media: ${request.error?.message}`));
    });
  }

  // ============================================
  // BLOB URL MANAGEMENT
  // ============================================

  /**
   * Get or create a blob URL for media.
   * URLs are cached to prevent memory leaks from creating duplicates.
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   * @returns Blob URL or null if media doesn't exist
   */
  async getMediaUrl(
    projectKey: string,
    mediaId: string
  ): Promise<string | null> {
    const key = this.makeKey(projectKey, mediaId);

    // Return cached URL if it exists
    const cachedUrl = this.activeUrls.get(key);
    if (cachedUrl) {
      return cachedUrl;
    }

    // Load blob and create URL
    const blob = await this.getMedia(projectKey, mediaId);
    if (!blob) {
      return null;
    }

    const url = URL.createObjectURL(blob);
    this.activeUrls.set(key, url);
    return url;
  }

  /**
   * Revoke a specific blob URL
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "cover", "avatar", "img-{uuid}"
   */
  revokeUrl(projectKey: string, mediaId: string): void {
    const key = this.makeKey(projectKey, mediaId);
    const url = this.activeUrls.get(key);
    if (url) {
      URL.revokeObjectURL(url);
      this.activeUrls.delete(key);
    }
  }

  /**
   * Pre-cache a blob URL for a media item so that subsequent calls
   * to getMediaUrl() return it instantly without hitting IndexedDB.
   *
   * @param projectKey - "username/slug" format
   * @param mediaId - Identifier like "img-{uuid}"
   * @param blob - The blob to create a URL for
   * @returns The created blob URL
   */
  preCacheMediaUrl(projectKey: string, mediaId: string, blob: Blob): string {
    const key = this.makeKey(projectKey, mediaId);
    // Revoke any existing URL first
    const existing = this.activeUrls.get(key);
    if (existing) {
      URL.revokeObjectURL(existing);
    }
    const url = URL.createObjectURL(blob);
    this.activeUrls.set(key, url);
    return url;
  }

  /**
   * Revoke all blob URLs for a project.
   * Call this when closing a project to prevent memory leaks.
   *
   * @param projectKey - "username/slug" format
   */
  revokeProjectUrls(projectKey: string): void {
    const prefix = `${projectKey}:`;
    for (const [key, url] of this.activeUrls) {
      if (key.startsWith(prefix)) {
        URL.revokeObjectURL(url);
        this.activeUrls.delete(key);
      }
    }
  }

  /**
   * Revoke all blob URLs. Call on app shutdown.
   */
  revokeAllUrls(): void {
    for (const url of this.activeUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.activeUrls.clear();
  }

  // ============================================
  // PROJECT CLEANUP
  // ============================================

  /**
   * Delete all media for a project.
   * Call this when deleting a project.
   *
   * @param projectKey - "username/slug" format
   */
  async deleteProjectMedia(projectKey: string): Promise<void> {
    const db = await this.ensureDb();
    // In one go: one picture at a time, a switch to another profile in between
    // would delete the rest from that profile.
    await this.storageService.delete(
      db,
      STORE_NAME,
      IDBKeyRange.bound(`${projectKey}:`, `${projectKey}:\uffff`)
    );

    this.revokeProjectUrls(projectKey);
  }

  /**
   * Get total storage size for a project
   *
   * @param projectKey - "username/slug" format
   * @returns Total bytes used
   */
  async getProjectMediaSize(projectKey: string): Promise<number> {
    const mediaList = await this.listMedia(projectKey);
    return mediaList.reduce((sum, media) => sum + media.size, 0);
  }

  /**
   * Get total storage size across all projects
   *
   * @returns Total bytes used
   */
  async getTotalMediaSize(): Promise<number> {
    const db = await this.ensureDb();

    return new Promise<number>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      let totalSize = 0;

      const request = store.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const record = cursor.value as StoredMedia;
          totalSize += record.size;
          cursor.continue();
        } else {
          resolve(totalSize);
        }
      };

      request.onerror = () =>
        reject(
          new Error(`Failed to get total media size: ${request.error?.message}`)
        );
    });
  }

  // ============================================
  // CONVENIENCE METHODS
  // ============================================

  /**
   * Save a user avatar
   */
  async saveUserAvatar(username: string, blob: Blob): Promise<void> {
    await this.saveMedia(`${username}/_user`, 'avatar', blob);
  }

  /**
   * Get a user avatar
   */
  getUserAvatar(username: string): Promise<Blob | null> {
    return this.getMedia(`${username}/_user`, 'avatar');
  }

  /**
   * Get URL for a user avatar
   */
  getUserAvatarUrl(username: string): Promise<string | null> {
    return this.getMediaUrl(`${username}/_user`, 'avatar');
  }
}

/**
 * A public listing's file as media info. A server whose listing gives no
 * type (R2 leaves it out of listings) gets one from the file name, so
 * images are still shown as images.
 */
function toPublicMediaInfo(item: PublicMediaListItem): MediaInfo {
  return {
    mediaId: item.filename.replace(/\.[^.]+$/, ''),
    filename: item.filename,
    mimeType:
      item.mimeType ??
      mediaTypeFromFilename(item.filename) ??
      'application/octet-stream',
    size: item.size,
    createdAt: item.uploadedAt ?? '',
  };
}
