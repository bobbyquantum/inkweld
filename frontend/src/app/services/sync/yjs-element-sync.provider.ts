import { inject, Injectable } from '@angular/core';
import {
  type CanvasContents,
  type CanvasEdit,
  CANVASES_KEY,
  emptyCanvasContents,
  isEmptyCanvasEdit,
  mirrorCanvasToElement,
  readCanvasContents,
  seedCanvasEdit,
  writeCanvasEdit,
} from '@inkweld/canvas';
import { type Element, ElementType } from '@inkweld/index';
import {
  encodePresenceFrame,
  PRESENCE_KEEPALIVE_PING,
  PRESENCE_MSG_HELLO,
  PRESENCE_MSG_LEAVE,
  PRESENCE_MSG_SNAPSHOT,
  PRESENCE_MSG_UPDATE,
  type PresenceSession,
  type PresenceUpdateFields,
  readPresenceMessage,
  writeHello,
  writeUpdate,
  Y_MESSAGE_PRESENCE,
} from '@inkweld/presence';
import {
  PLAN_TEXTS_MAP_KEY,
  readElementRows,
  readPlanRows,
  readRows,
  writeElementRows,
  writePlanRows,
  writeRows,
} from '@inkweld/project-library';
import { parseCoverSource, serializeCoverSource } from '@models/cover-source';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type Generator } from '@models/generator';
import { parseHomePage, serializeHomePage } from '@models/home-page';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import {
  applyTrashChange,
  readTrashEntries,
  TRASH_MAP_KEY,
  type TrashChange,
  type TrashEntry,
} from '@models/trash';
import {
  elementTagKey,
  uniqueElementTags,
  uniqueTagDefinitions,
} from '@utils/unique-tags';
import { waitAtMost } from '@utils/wait-at-most';
import type * as decoding from 'lib0/decoding';
import type * as encoding from 'lib0/encoding';
import { nanoid } from 'nanoid';
import {
  BehaviorSubject,
  defer,
  type Observable,
  startWith,
  Subject,
} from 'rxjs';
import { type WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { StorageContextService } from '../core/storage-context.service';
import { VersionCompatibilityService } from '../core/version-compatibility.service';
import { type DocumentPersistence } from '../local/document-persistence';
import { DocumentStorageService } from '../local/document-storage.service';
import {
  HARD_DENIAL_REASONS,
  isAccessLoss,
  LONG_BACKOFF_DENIAL_REASONS,
  parseAccessDeniedReason,
  rateLimitBackoff,
  withJitter,
} from './access-denial';
import {
  createAuthenticatedWebsocketProvider,
  setupReauthentication,
  WS_MAX_BACKOFF_TIME,
} from './authenticated-websocket-provider';
import {
  type ApplyCanvasEditOptions,
  type IElementSyncProvider,
  type LocalPresenceFields,
  type ProjectMeta,
  type SyncConnectionConfig,
  type SyncConnectionResult,
} from './element-sync-provider.interface';
import {
  initialConnectDenialReason,
  type ReconnectAttemptResult,
  ReconnectScheduler,
  retryAfterInitialConnectFailure,
} from './reconnect-scheduler';
import { SyncAddressService } from './sync-address.service';

/**
 * Configuration for reconnection behavior. There is deliberately no attempt
 * cap: the elements connection is the project's lifeline (and the sidebar
 * indicator), so we keep retrying forever with the backoff capped at
 * `maxDelayMs` — a laptop waking from overnight sleep reconnects on the next
 * tick instead of finding a provider that gave up hours ago. Terminal
 * `access-denied` reasons (bad token / no access) still stop the loop.
 */
interface ReconnectionConfig {
  baseDelayMs: number;
  maxDelayMs: number;
}

const DEFAULT_RECONNECTION_CONFIG: ReconnectionConfig = {
  baseDelayMs: 3000,
  maxDelayMs: 300_000,
};

const PRESENCE_KEEPALIVE_INTERVAL_MS = 30_000;

/**
 * Transaction origin for our own canvas writes, so the observer can skip
 * echoing local edits back to the editor that just made them.
 */
const CANVAS_ORIGIN = 'canvas-local';

/** The key type of `Transaction.changed` (any shared type). */
type ChangedYType = Parameters<Y.Transaction['changed']['has']>[0];

/**
 * How long nobody must have drawn on this device before the canvas is mirrored
 * back onto its element as JSON. That copy is all of the canvas, about 1 MB for
 * 1,300 strokes, and is sent to the server and to every other device.
 */
const CANVAS_SNAPSHOT_DELAY_MS = 30_000;

/**
 * How long a project whose tree is on this device waits for the server before
 * it opens without it.
 */
const FIRST_SOCKET_WAIT_MS = 3000;

/**
 * Yjs-based implementation of the element sync provider.
 *
 * Handles:
 * - Y.Doc lifecycle management
 * - WebSocket connection with exponential backoff reconnection
 * - IndexedDB persistence for offline support
 * - Sync state tracking and error handling
 * - Browser online/offline event handling
 *
 * This class encapsulates ALL Yjs-specific logic, making it:
 * - Testable in isolation
 * - Swappable for other sync backends
 * - Easier to maintain and debug
 */
@Injectable({
  providedIn: 'root',
})
export class YjsElementSyncProvider implements IElementSyncProvider {
  private readonly logger = inject(LoggerService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly versionCompatibility = inject(VersionCompatibilityService);
  private readonly syncAddress = inject(SyncAddressService);

  /**
   * WebSocket factory seam. Writable so tests can override it — the Angular
   * unit-test builder cannot module-mock the relative import, and patching
   * the `WebsocketProvider` prototype the factory binds is racy under
   * isolate:false (other specs re-mock y-websocket, so the patched class can
   * be a different object than the one the factory instantiates). Mirrors
   * DocumentService.createAuthWsProvider.
   */
  private createAuthWsProvider = createAuthenticatedWebsocketProvider; // NOSONAR - writable for test overrides

  // Yjs infrastructure
  private doc: Y.Doc | null = null;
  private wsProvider: WebsocketProvider | null = null;
  private idbProvider: DocumentPersistence | null = null;
  /** Document ID for server communication (unprefixed) */
  private docId: string | null = null;
  /** Document ID for local IndexedDB storage (prefixed) */
  private localDocId: string | null = null;
  /** Authenticated WebSocket URL for the current document. */
  private wsUrl: string | null = null;
  /**
   * Bumped by every disconnect(). A handshake that finishes after its
   * session was torn down (closing the project, or Retry starting a fresh
   * connection) sees a different value and discards its socket.
   */
  private connectionGeneration = 0;
  /** Retries a first handshake that failed, e.g. because the app started offline. */
  private initialConnectRetry: ReconnectScheduler | null = null;

  // Reconnection state
  private reconnectAttempts = 0;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly reconnectionConfig = DEFAULT_RECONNECTION_CONFIG;
  /**
   * Set when the server refuses the connection with a hard `access-denied`
   * reason, stopping the reconnect loop permanently. Cleared on a fresh
   * connect() and on a successful connection. (`rate-limited` is transient and
   * does NOT set this — see pendingRateLimitBackoff.)
   */
  private terminalDenialReason: string | null = null;
  /**
   * When set, the next scheduleReconnect uses the long floored backoff. Set
   * after a `rate-limited` or server-side `error` denial — both stop the
   * provider (killing y-websocket's internal loop) but are not terminal, so
   * the server's throttle / transient failure can clear on its own.
   */
  private pendingLongBackoff = false;
  /**
   * True while the currently scheduled retry is honouring a long-backoff
   * denial cooldown. `pendingLongBackoff` is consumed the moment the retry is
   * *scheduled*, so this flag is what tells the immediate-resume path (online
   * / tab-visible / focus) that jumping the queue would land inside the
   * server's cooldown window and just get denied again.
   */
  private longBackoffCooldownActive = false;

  // Event listeners for cleanup
  private onlineHandler: (() => void) | null = null;
  private offlineHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private focusHandler: (() => void) | null = null;
  private presenceKeepaliveInterval: ReturnType<typeof setInterval> | null =
    null;

  // State subjects
  private readonly syncStateSubject = new BehaviorSubject<DocumentSyncState>(
    DocumentSyncState.Unavailable
  );
  private readonly elementsSubject = new BehaviorSubject<Element[]>([]);
  private readonly publishPlansSubject = new BehaviorSubject<PublishPlan[]>([]);
  private readonly relationshipsSubject = new BehaviorSubject<
    ElementRelationship[]
  >([]);
  private readonly customRelationshipTypesSubject = new BehaviorSubject<
    RelationshipTypeDefinition[]
  >([]);
  private readonly schemasSubject = new BehaviorSubject<ElementTypeSchema[]>(
    []
  );
  private readonly timeSystemsSubject = new BehaviorSubject<TimeSystem[]>([]);
  private readonly generatorsSubject = new BehaviorSubject<Generator[]>([]);
  private readonly elementTagsSubject = new BehaviorSubject<ElementTag[]>([]);
  private readonly customTagsSubject = new BehaviorSubject<TagDefinition[]>([]);
  private readonly mediaTagsSubject = new BehaviorSubject<MediaTag[]>([]);
  private readonly mediaProjectTagsSubject = new BehaviorSubject<
    MediaProjectTag[]
  >([]);
  private readonly trashSubject = new BehaviorSubject<TrashEntry[]>([]);
  private readonly projectMetaSubject = new BehaviorSubject<
    ProjectMeta | undefined
  >(undefined);
  private readonly errorsSubject = new Subject<string>();
  private readonly lastConnectionErrorSubject = new BehaviorSubject<
    string | null
  >(null);
  private readonly remotePresenceSubject = new BehaviorSubject<
    PresenceSession[]
  >([]);

  /** Pending/local presence fields applied as soon as wsProvider is ready. */
  private pendingPresence: LocalPresenceFields = {};
  private localPresenceSession: PresenceSession | null = null;
  private readonly remotePresenceSessions = new Map<string, PresenceSession>();

  // Flag to skip observer emission during local updates (prevents feedback loop)
  private isUpdatingProjectMeta = false;

  /**
   * One stream per canvas being edited, created on first subscription. It
   * keeps no value: the person's own edits never pass through it, so its last
   * one can be older than the canvas.
   */
  private readonly canvasSubjects = new Map<string, Subject<CanvasContents>>();

  /** Canvases whose JSON snapshot is waiting on a pause in the drawing. */
  private readonly pendingCanvasSnapshots = new Set<string>();
  private canvasSnapshotTimer: ReturnType<typeof setTimeout> | null = null;

  // Public observables
  readonly syncState$: Observable<DocumentSyncState> =
    this.syncStateSubject.asObservable();
  private readonly localEditSubject = new Subject<void>();
  readonly localEdit$: Observable<void> = this.localEditSubject.asObservable();
  readonly elements$: Observable<Element[]> =
    this.elementsSubject.asObservable();
  readonly publishPlans$: Observable<PublishPlan[]> =
    this.publishPlansSubject.asObservable();
  readonly relationships$: Observable<ElementRelationship[]> =
    this.relationshipsSubject.asObservable();
  readonly customRelationshipTypes$: Observable<RelationshipTypeDefinition[]> =
    this.customRelationshipTypesSubject.asObservable();
  readonly schemas$: Observable<ElementTypeSchema[]> =
    this.schemasSubject.asObservable();
  readonly timeSystems$: Observable<TimeSystem[]> =
    this.timeSystemsSubject.asObservable();
  readonly generators$: Observable<Generator[]> =
    this.generatorsSubject.asObservable();
  readonly elementTags$: Observable<ElementTag[]> =
    this.elementTagsSubject.asObservable();
  readonly customTags$: Observable<TagDefinition[]> =
    this.customTagsSubject.asObservable();
  readonly mediaTags$: Observable<MediaTag[]> =
    this.mediaTagsSubject.asObservable();
  readonly mediaProjectTags$: Observable<MediaProjectTag[]> =
    this.mediaProjectTagsSubject.asObservable();
  readonly trash$: Observable<TrashEntry[]> = this.trashSubject.asObservable();
  readonly projectMeta$: Observable<ProjectMeta | undefined> =
    this.projectMetaSubject.asObservable();
  readonly errors$: Observable<string> = this.errorsSubject.asObservable();
  readonly lastConnectionError$: Observable<string | null> =
    this.lastConnectionErrorSubject.asObservable();

  /**
   * True while the socket is, or was at first, down. The server drops a
   * user's sockets when their role changes, and a change made while there is
   * no socket is not announced at all, so either way the access is checked
   * again once the socket is back.
   */
  private accessUnverified = false;
  private readonly recheckAccessSubject = new Subject<void>();
  readonly recheckAccess$: Observable<void> =
    this.recheckAccessSubject.asObservable();
  readonly remotePresence$: Observable<PresenceSession[]> =
    this.remotePresenceSubject.asObservable();

  /**
   * Connect to a project's element sync.
   * Sets up Yjs doc, WebSocket provider, and IndexedDB persistence.
   */
  async connect(config: SyncConnectionConfig): Promise<SyncConnectionResult> {
    const { username, slug, webSocketUrl } = config;

    // Validate config
    if (!webSocketUrl) {
      return {
        success: false,
        error: 'WebSocket URL is required for Yjs sync',
      };
    }

    // Disconnect any existing session first. Preserve queued presence so
    // pre-connect setLocalPresence() calls still apply once ws is ready.
    const pendingPresence = this.pendingPresence;
    this.disconnect();
    this.pendingPresence = pendingPresence;
    const generation = this.connectionGeneration;

    // A new connection attempt clears any prior terminal denial so a user
    // retry / refresh can reconnect after a transient refusal.
    this.terminalDenialReason = null;
    this.accessUnverified = false;

    // Document ID for server communication (unprefixed)
    this.docId = `${username}:${slug}:elements`;
    // Document ID for local IndexedDB storage (prefixed for multi-server isolation)
    this.localDocId = this.storageContext.prefixDocumentId(this.docId);

    this.logger.info(
      'YjsSync',
      `🔗 Connecting to elements document: "${this.docId}" (local: "${this.localDocId}")`
    );

    // Set initial state to Syncing while we connect
    this.syncStateSubject.next(DocumentSyncState.Syncing);

    const isCurrent = () => generation === this.connectionGeneration;
    const superseded = { success: false, error: 'Another project was opened' };

    try {
      // Create new Yjs document
      const doc = new Y.Doc();
      this.doc = doc;
      // Neither what was stored nor what others change is local
      doc.on('update', (_update, _origin, _doc, { local }: Y.Transaction) => {
        if (local) this.localEditSubject.next();
      });

      // Set up IndexedDB persistence FIRST for local-first experience
      // This ensures we have local data available immediately
      // Use the prefixed localDocId for storage isolation
      const failure = this.publicContext.active()
        ? undefined
        : await this.openStoredCopy(this.localDocId, doc);
      if (!isCurrent()) return superseded;

      // Load elements from local storage first
      this.loadElementsFromDoc();

      // Observe the document whether or not the server is reachable, so
      // changes arriving later (from the server once a retry gets through)
      // reach the UI.
      this.setupDocumentObserver();

      await this.connectToServer(webSocketUrl, generation);
      if (!isCurrent()) return superseded;
      // An empty tree would pass for the project
      if (failure && !this.wsProvider) throw failure;

      return { success: true };
    } catch (error) {
      if (!isCurrent()) return superseded;
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown connection error';
      this.logger.error('YjsSync', 'Connection failed', error);
      this.errorsSubject.next(errorMessage);
      this.syncStateSubject.next(DocumentSyncState.Unavailable);

      // Clean up on failure
      this.disconnect();

      return { success: false, error: errorMessage, cause: error };
    }
  }

  /**
   * Opens this device's copy of the document. The server may have the project
   * when that fails, so it returns the error instead of throwing it.
   */
  private async openStoredCopy(
    localDocId: string,
    doc: Y.Doc
  ): Promise<Error | undefined> {
    this.idbProvider = this.documentStorage.open(localDocId, doc, {
      isSent: () => !!this.wsProvider?.synced,
    });
    try {
      await this.idbProvider.whenSynced;
      this.logger.info('YjsSync', '✅ IndexedDB synced');
      return undefined;
    } catch (error) {
      return error as Error;
    }
  }

  /** Opens the first socket of a session, unless it may only work locally. */
  private async connectToServer(
    webSocketUrl: string,
    generation: number
  ): Promise<void> {
    // Get auth token for WebSocket authentication, as long as the server
    // this was asked to connect to is still the active profile's
    const authToken = this.publicContext.active()
      ? 'public-view'
      : this.authTokenService.getTokenForUrl(webSocketUrl);
    if (!authToken) {
      this.logger.error(
        'YjsSync',
        'No auth token available for WebSocket connection'
      );
      // Continue offline - we already have IndexedDB data
      this.syncStateSubject.next(DocumentSyncState.Local);
      return;
    }

    // Check version compatibility before connecting to WebSocket
    // If sync is blocked due to version mismatch, stay in local mode
    if (
      !this.publicContext.active() &&
      this.versionCompatibility.syncBlocked()
    ) {
      this.logger.warn(
        'YjsSync',
        'Sync blocked due to version incompatibility - working in local mode only'
      );
      this.syncStateSubject.next(DocumentSyncState.Local);
      return;
    }

    // Now set up authenticated WebSocket connection for server sync
    // The server expects the auth token as the first text message after connection
    this.wsUrl = this.syncAddress.socketUrl(webSocketUrl, this.docId ?? '');
    this.logger.info('YjsSync', `🌐 WebSocket URL: ${this.wsUrl}`);

    const opening = this.openFirstWebSocket(generation);
    if (this.elementsSubject.getValue().length === 0) {
      await opening;
    } else {
      // The tree is on this device, so the project can open. A server out of
      // reach often gives no answer at all: don't wait for the end of that.
      await waitAtMost(opening, FIRST_SOCKET_WAIT_MS);
    }
  }

  /**
   * Disconnect from the current sync session.
   * Cleans up all resources in the correct order.
   */
  disconnect(): void {
    this.logger.info('YjsSync', `🔌 Disconnecting from ${this.docId || 'n/a'}`);

    // Mirror any freshly drawn canvas onto its element before the doc goes,
    // so an archive taken after closing the project still has it.
    this.flushCanvasSnapshots();
    // Canvas subjects deliberately survive: they belong to whoever is still
    // watching a canvas, not to this connection. Completing them here would
    // leave an open canvas permanently deaf to remote edits, because the
    // observer only notifies subjects that are still registered and a
    // completed subject can never emit again.

    // Clear any pending reconnection
    this.connectionGeneration++;
    this.initialConnectRetry?.stop();
    this.initialConnectRetry = null;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.reconnectAttempts = 0;
    this.stopPresenceKeepalive();

    // Remove network event listeners
    if (this.onlineHandler) {
      globalThis.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
    }
    if (this.offlineHandler) {
      globalThis.removeEventListener('offline', this.offlineHandler);
      this.offlineHandler = null;
    }
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.focusHandler) {
      globalThis.removeEventListener('focus', this.focusHandler);
      this.focusHandler = null;
    }

    // Clean up in reverse order of creation:
    // 1. Destroy doc first (removes all bindings)
    // 2. Then destroy providers (no bindings to update)

    // Its copy before that: while the socket is there, it is known whether
    // the server has everything
    void this.idbProvider?.close();
    this.idbProvider = null;

    if (this.doc) {
      try {
        this.doc.destroy();
      } catch (error) {
        this.logger.warn('YjsSync', 'Error destroying Y.Doc', error);
      }
      this.doc = null;
    }

    if (this.wsProvider) {
      try {
        this.wsProvider.destroy();
      } catch (error) {
        this.logger.warn(
          'YjsSync',
          'Error destroying WebSocket provider',
          error
        );
      }
      this.wsProvider = null;
    }
    this.localPresenceSession = null;
    this.remotePresenceSessions.clear();
    this.remotePresenceSubject.next([]);
    this.pendingPresence = {};

    this.docId = null;
    this.localDocId = null;
    this.wsUrl = null;

    // Reset state
    this.elementsSubject.next([]);
    this.publishPlansSubject.next([]);
    this.relationshipsSubject.next([]);
    this.customRelationshipTypesSubject.next([]);
    this.schemasSubject.next([]);
    this.timeSystemsSubject.next([]);
    this.generatorsSubject.next([]);
    this.elementTagsSubject.next([]);
    this.customTagsSubject.next([]);
    this.mediaTagsSubject.next([]);
    this.mediaProjectTagsSubject.next([]);
    this.trashSubject.next([]);
    this.projectMetaSubject.next(undefined);
    this.syncStateSubject.next(DocumentSyncState.Unavailable);
  }

  isConnected(): boolean {
    return this.doc !== null && this.wsProvider !== null;
  }

  getSyncState(): DocumentSyncState {
    return this.syncStateSubject.getValue();
  }

  getElements(): Element[] {
    return this.elementsSubject.getValue();
  }

  /**
   * Update elements in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateElements(elements: Element[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update elements - not connected');
      return;
    }

    this.logger.debug('YjsSync', `Writing ${elements.length} elements to Yjs`);

    // Optimistic update: emit immediately for responsive UI
    // The Yjs observer will also fire after the transaction, but that's fine
    // as it will emit the same elements (no-op for identical arrays)
    this.elementsSubject.next(elements);

    const elementsArray = this.doc.getArray<Element>('elements');

    this.doc.transact(() => {
      writeElementRows(elementsArray, elements);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${elementsArray.length} elements`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Publish Plans
  // ─────────────────────────────────────────────────────────────────────────────

  getPublishPlans(): PublishPlan[] {
    return this.publishPlansSubject.getValue();
  }

  /**
   * Update publish plans in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updatePublishPlans(plans: PublishPlan[]): void {
    if (!this.doc) {
      this.logger.warn(
        'YjsSync',
        'Cannot update publish plans - not connected'
      );
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${plans.length} publish plans to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.publishPlansSubject.next(plans);

    const plansArray = this.doc.getArray<PublishPlan>('publishPlans');
    const planTexts = this.doc.getMap<string>(PLAN_TEXTS_MAP_KEY);

    this.doc.transact(() => {
      writePlanRows(plansArray, planTexts, plans);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${plansArray.length} publish plans`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Relationships (centralized in project elements doc)
  // ─────────────────────────────────────────────────────────────────────────────

  getRelationships(): ElementRelationship[] {
    return this.relationshipsSubject.getValue();
  }

  /**
   * Update relationships in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateRelationships(relationships: ElementRelationship[]): void {
    if (!this.doc) {
      this.logger.warn(
        'YjsSync',
        'Cannot update relationships - not connected'
      );
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${relationships.length} relationships to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.relationshipsSubject.next(relationships);

    const relationshipsArray =
      this.doc.getArray<ElementRelationship>('relationships');

    this.doc.transact(() => {
      writeRows(relationshipsArray, relationships);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${relationshipsArray.length} relationships`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Custom Relationship Types (project-specific)
  // ─────────────────────────────────────────────────────────────────────────────

  getCustomRelationshipTypes(): RelationshipTypeDefinition[] {
    return this.customRelationshipTypesSubject.getValue();
  }

  /**
   * Update custom relationship types in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateCustomRelationshipTypes(types: RelationshipTypeDefinition[]): void {
    if (!this.doc) {
      this.logger.warn(
        'YjsSync',
        'Cannot update custom relationship types - not connected'
      );
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${types.length} custom relationship types to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.customRelationshipTypesSubject.next(types);

    const typesArray = this.doc.getArray<RelationshipTypeDefinition>(
      'customRelationshipTypes'
    );

    this.doc.transact(() => {
      writeRows(typesArray, types);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${typesArray.length} custom relationship types`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Worldbuilding Schemas (project template library)
  // ─────────────────────────────────────────────────────────────────────────────

  getSchemas(): ElementTypeSchema[] {
    return this.schemasSubject.getValue();
  }

  /**
   * Update schemas in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateSchemas(schemas: ElementTypeSchema[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update schemas - not connected');
      return;
    }

    this.logger.debug('YjsSync', `Writing ${schemas.length} schemas to Yjs`);

    // Optimistic update: emit immediately for responsive UI
    this.schemasSubject.next(schemas);

    const schemasArray = this.doc.getArray<ElementTypeSchema>('schemas');

    this.doc.transact(() => {
      writeRows(schemasArray, schemas);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${schemasArray.length} schemas`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Time Systems (project calendar library)
  // ─────────────────────────────────────────────────────────────────────────────

  getTimeSystems(): TimeSystem[] {
    return this.timeSystemsSubject.getValue();
  }

  /**
   * Update time systems in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateTimeSystems(systems: TimeSystem[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update time systems - not connected');
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${systems.length} time systems to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.timeSystemsSubject.next(systems);

    const timeSystemsArray = this.doc.getArray<TimeSystem>('timeSystems');

    this.doc.transact(() => {
      writeRows(timeSystemsArray, systems);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${timeSystemsArray.length} time systems`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Random Generators (project name / place / prompt generators)
  // ─────────────────────────────────────────────────────────────────────────────

  getGenerators(): Generator[] {
    return this.generatorsSubject.getValue();
  }

  /**
   * Update generators in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateGenerators(generators: Generator[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update generators - not connected');
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${generators.length} generators to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.generatorsSubject.next(generators);

    const generatorsArray = this.doc.getArray<Generator>('generators');

    this.doc.transact(() => {
      writeRows(generatorsArray, generators);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${generatorsArray.length} generators`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Element Tags (tag assignments)
  // ─────────────────────────────────────────────────────────────────────────────

  getElementTags(): ElementTag[] {
    return this.elementTagsSubject.getValue();
  }

  /**
   * Update element tags in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateElementTags(tags: ElementTag[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update element tags - not connected');
      return;
    }

    this.logger.debug('YjsSync', `Writing ${tags.length} element tags to Yjs`);

    // Optimistic update: emit immediately for responsive UI
    this.elementTagsSubject.next(tags);

    const tagsArray = this.doc.getArray<ElementTag>('elementTags');

    this.doc.transact(() => {
      writeRows(tagsArray, tags, elementTagKey);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${tagsArray.length} element tags`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Custom Tag Definitions (project-specific tag types)
  // ─────────────────────────────────────────────────────────────────────────────

  getCustomTags(): TagDefinition[] {
    return this.customTagsSubject.getValue();
  }

  /**
   * Update custom tag definitions in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateCustomTags(tags: TagDefinition[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update custom tags - not connected');
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${tags.length} custom tag definitions to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.customTagsSubject.next(tags);

    const tagsArray = this.doc.getArray<TagDefinition>('customTags');

    this.doc.transact(() => {
      writeRows(tagsArray, tags);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${tagsArray.length} custom tag definitions`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Tags (media-to-element associations)
  // ─────────────────────────────────────────────────────────────────────────────

  getMediaTags(): MediaTag[] {
    return this.mediaTagsSubject.getValue();
  }

  /**
   * Update media tags in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateMediaTags(tags: MediaTag[]): void {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update media tags - not connected');
      return;
    }

    this.logger.debug('YjsSync', `Writing ${tags.length} media tags to Yjs`);

    // Optimistic update: emit immediately for responsive UI
    this.mediaTagsSubject.next(tags);

    const mediaTagsArray = this.doc.getArray<MediaTag>('mediaTags');

    this.doc.transact(() => {
      writeRows(mediaTagsArray, tags);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${mediaTagsArray.length} media tags`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Project Tags (media-to-project-tag associations)
  // ─────────────────────────────────────────────────────────────────────────────

  getMediaProjectTags(): MediaProjectTag[] {
    return this.mediaProjectTagsSubject.getValue();
  }

  /**
   * Update media project tags in the Yjs document.
   * Changes propagate to all connected clients.
   * Applies optimistic update immediately for responsive UI.
   */
  updateMediaProjectTags(tags: MediaProjectTag[]): void {
    if (!this.doc) {
      this.logger.warn(
        'YjsSync',
        'Cannot update media project tags - not connected'
      );
      return;
    }

    this.logger.debug(
      'YjsSync',
      `Writing ${tags.length} media project tags to Yjs`
    );

    // Optimistic update: emit immediately for responsive UI
    this.mediaProjectTagsSubject.next(tags);

    const mediaProjectTagsArray =
      this.doc.getArray<MediaProjectTag>('mediaProjectTags');

    this.doc.transact(() => {
      writeRows(mediaProjectTagsArray, tags);
    });

    this.logger.debug(
      'YjsSync',
      `Yjs doc now contains ${mediaProjectTagsArray.length} media project tags`
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Trash (deleted subtrees that can still be restored)
  // ─────────────────────────────────────────────────────────────────────────────

  getTrash(): TrashEntry[] {
    return this.trashSubject.getValue();
  }

  /**
   * Write Trash entries (one map key each) and, when given, the element list,
   * in one transaction. Applies the change optimistically, like the others.
   */
  updateTrash(change: TrashChange): Promise<boolean> {
    if (!this.doc) {
      this.logger.warn('YjsSync', 'Cannot update trash - not connected');
      return Promise.resolve(false);
    }

    // The Trash first: a folder's expanded state is kept only while the
    // Trash holds it, and the element list emission prunes the rest.
    this.trashSubject.next(
      applyTrashChange(this.trashSubject.getValue(), change)
    );
    if (change.elements) this.elementsSubject.next(change.elements);

    const elementsArray = this.doc.getArray<Element>('elements');
    const trash = this.doc.getMap<TrashEntry>(TRASH_MAP_KEY);
    this.doc.transact(() => {
      if (change.elements) {
        writeElementRows(elementsArray, change.elements);
      }
      for (const id of change.remove ?? []) trash.delete(id);
      for (const entry of change.put ?? []) trash.set(entry.id, entry);
    });
    // In the document, which persists and syncs it from here.
    return Promise.resolve(true);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Metadata (name, description, cover - synced via Yjs for offline-first)
  // ─────────────────────────────────────────────────────────────────────────────

  getProjectMeta(): ProjectMeta | undefined {
    return this.projectMetaSubject.getValue();
  }

  /**
   * Update project metadata in the Yjs document.
   * Only updates the fields provided (partial update).
   * Applies optimistic update immediately for responsive UI.
   */
  updateProjectMeta(meta: Partial<ProjectMeta>): void {
    if (!this.doc) {
      this.logger.warn(
        'YjsSync',
        'Cannot update project metadata - not connected'
      );
      return;
    }

    this.logger.debug('YjsSync', 'Updating project metadata', meta);

    const metaMap = this.doc.getMap<string>('projectMeta');

    // Get current values and merge with new ones
    const current = this.projectMetaSubject.getValue();
    const updated: ProjectMeta = {
      name: meta.name ?? current?.name ?? '',
      description: meta.description ?? current?.description ?? '',
      coverMediaId: meta.coverMediaId ?? current?.coverMediaId,
      pinnedElementIds: meta.pinnedElementIds ?? current?.pinnedElementIds,
      // Key presence distinguishes "leave alone" from "clear".
      coverSource:
        'coverSource' in meta ? meta.coverSource : current?.coverSource,
      homePage: 'homePage' in meta ? meta.homePage : current?.homePage,
      updatedAt: new Date().toISOString(),
    };

    // Set flag to prevent observer from emitting during transaction
    this.isUpdatingProjectMeta = true;
    try {
      // Update the Yjs map
      this.doc.transact(() => {
        metaMap.set('name', updated.name);
        metaMap.set('description', updated.description);
        if (updated.coverMediaId === undefined) {
          metaMap.delete('coverMediaId');
        } else {
          metaMap.set('coverMediaId', updated.coverMediaId);
        }
        if (
          updated.pinnedElementIds === undefined ||
          updated.pinnedElementIds.length === 0
        ) {
          metaMap.delete('pinnedElementIds');
        } else {
          metaMap.set(
            'pinnedElementIds',
            JSON.stringify(updated.pinnedElementIds)
          );
        }
        if (updated.coverSource === undefined) {
          metaMap.delete('coverSource');
        } else {
          metaMap.set('coverSource', serializeCoverSource(updated.coverSource));
        }
        // Only when it is what changed: writing it back with, say, a new title
        // would undo a page someone else saved meanwhile, and lose blocks
        // from a newer version of the app.
        if ('homePage' in meta) {
          if (meta.homePage === undefined) {
            metaMap.delete('homePage');
          } else {
            metaMap.set('homePage', serializeHomePage(meta.homePage));
          }
        }
        metaMap.set('updatedAt', updated.updatedAt);
      });
    } finally {
      this.isUpdatingProjectMeta = false;
    }

    // Emit after flag is cleared - this is the single source of truth
    this.projectMetaSubject.next(updated);

    this.logger.debug('YjsSync', 'Project metadata updated in Yjs');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Canvas contents
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Canvases live in their own shared type rather than as a JSON blob on the
   * owning element, so a stroke is a single small map entry instead of a
   * rewrite of the project's whole element array — and two people drawing at
   * the same time keep both sets of strokes.
   *
   * Layout: `canvases` → canvas id → { layers: json, objects: Map<id, json>,
   * order: Array<id> }. Objects are stored whole because they are edited
   * whole; the merge that matters is between *different* objects.
   */
  getCanvasContents(canvasId: string): CanvasContents | null {
    return this.doc ? readCanvasContents(this.doc, canvasId) : null;
  }

  canvasContents$(canvasId: string): Observable<CanvasContents> {
    return defer(() => {
      const changes = this.canvasSubject(canvasId);
      const current = this.getCanvasContents(canvasId);
      return current ? changes.pipe(startWith(current)) : changes;
    });
  }

  applyCanvasEdit(
    canvasId: string,
    edit: CanvasEdit,
    options?: ApplyCanvasEditOptions
  ): void {
    const doc = this.doc;
    if (!doc) {
      this.logger.warn('YjsSync', 'Cannot edit canvas - not connected');
      return;
    }
    if (isEmptyCanvasEdit(edit)) return;

    // Without our origin the observer treats this like another peer's edit,
    // which is what an open canvas tab needs when an agent is the writer.
    doc.transact(
      () => writeCanvasEdit(Y, doc, canvasId, edit),
      options?.external ? undefined : CANVAS_ORIGIN
    );

    this.scheduleCanvasSnapshot(canvasId);
  }

  seedCanvasContents(canvasId: string, contents: CanvasContents): void {
    if (!this.doc) return;
    if (this.doc.getMap<Y.Map<unknown>>(CANVASES_KEY).has(canvasId)) return;

    this.applyCanvasEdit(canvasId, seedCanvasEdit(contents));
  }

  listCanvasIds(): string[] {
    const canvases = this.doc?.getMap<Y.Map<unknown>>(CANVASES_KEY);
    return canvases ? [...canvases.keys()] : [];
  }

  deleteCanvas(canvasId: string): void {
    if (!this.doc) return;
    const canvases = this.doc.getMap<Y.Map<unknown>>(CANVASES_KEY);
    if (!canvases.has(canvasId)) return;
    this.doc.transact(() => canvases.delete(canvasId), CANVAS_ORIGIN);
    this.pendingCanvasSnapshots.delete(canvasId);
    this.canvasSubjects.get(canvasId)?.complete();
    this.canvasSubjects.delete(canvasId);
  }

  /** Get (creating if needed) the subject backing one canvas's stream. */
  private canvasSubject(canvasId: string): Subject<CanvasContents> {
    const existing = this.canvasSubjects.get(canvasId);
    if (existing) return existing;

    const subject = new Subject<CanvasContents>();
    this.canvasSubjects.set(canvasId, subject);
    return subject;
  }

  /**
   * Mirror a canvas back onto its element as JSON once the drawing rests.
   *
   * This version reads the canvas itself wherever it can. The copy is there for
   * archives made by versions up to 1.0.0-beta.11, which hold no other drawing.
   */
  private scheduleCanvasSnapshot(canvasId: string): void {
    this.pendingCanvasSnapshots.add(canvasId);
    if (this.canvasSnapshotTimer !== null) {
      clearTimeout(this.canvasSnapshotTimer);
    }
    this.canvasSnapshotTimer = setTimeout(
      () => this.flushCanvasSnapshots(),
      CANVAS_SNAPSHOT_DELAY_MS
    );
  }

  /** Write every queued canvas snapshot into its element's metadata. */
  private flushCanvasSnapshots(): void {
    if (this.canvasSnapshotTimer !== null) {
      clearTimeout(this.canvasSnapshotTimer);
      this.canvasSnapshotTimer = null;
    }

    const pending = [...this.pendingCanvasSnapshots];
    this.pendingCanvasSnapshots.clear();
    const doc = this.doc;
    if (pending.length === 0 || !doc) return;

    doc.transact(() => {
      for (const canvasId of pending) mirrorCanvasToElement(doc, canvasId);
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Presence
  // ─────────────────────────────────────────────────────────────────────────────

  setLocalPresence(fields: LocalPresenceFields): void {
    if (this.publicContext.active()) return;
    this.pendingPresence = mergePresenceFields(this.pendingPresence, fields);
    this.flushPresence(fields);
  }

  private setupPresenceHandlers(): void {
    if (this.publicContext.active()) return;
    const provider = this.wsProvider;
    if (!provider) return;

    provider.messageHandlers[Y_MESSAGE_PRESENCE] = (
      _encoder: encoding.Encoder,
      decoder: decoding.Decoder
    ): void => {
      this.handlePresenceMessage(decoder);
    };

    provider.on('status', ({ status }: { status: string }) => {
      if (status === 'connected') {
        this.sendPresenceHello();
        this.startPresenceKeepalive();
      } else if (status === 'disconnected') {
        this.stopPresenceKeepalive();
        this.remotePresenceSessions.clear();
        this.remotePresenceSubject.next([]);
      }
    });

    this.sendPresenceHello();
    this.startPresenceKeepalive();
  }

  private startPresenceKeepalive(): void {
    if (this.presenceKeepaliveInterval) return;
    this.presenceKeepaliveInterval = setInterval(() => {
      const provider = this.wsProvider;
      const ws = provider?.ws;
      if (!provider?.wsconnected || !ws || ws.readyState !== ws.OPEN) return;
      ws.send(PRESENCE_KEEPALIVE_PING);
    }, PRESENCE_KEEPALIVE_INTERVAL_MS);
  }

  private stopPresenceKeepalive(): void {
    if (!this.presenceKeepaliveInterval) return;
    clearInterval(this.presenceKeepaliveInterval);
    this.presenceKeepaliveInterval = null;
  }

  private flushPresence(changedFields: LocalPresenceFields): void {
    if (!this.localPresenceSession) {
      this.sendPresenceHello();
      return;
    }

    const update: PresenceUpdateFields = {};
    if (changedFields.status !== undefined)
      update.status = changedFields.status;
    if (
      changedFields.location !== undefined &&
      changedFields.location !== null
    ) {
      update.location = changedFields.location;
    }
    if (changedFields.selection !== undefined) {
      update.selection = changedFields.selection;
    }
    if (changedFields.lastActivityAt !== undefined) {
      update.lastActivityAt = changedFields.lastActivityAt;
    }

    if (Object.keys(update).length === 0) return;

    this.localPresenceSession = applyLocalPresenceFields(
      this.localPresenceSession,
      changedFields
    );
    this.sendPresenceFrame(
      encodePresenceFrame(encoder =>
        writeUpdate(encoder, this.localPresenceSession!.sessionId, update)
      )
    );
  }

  private sendPresenceHello(): void {
    const provider = this.wsProvider;
    const user = this.pendingPresence.user;
    if (!provider?.wsconnected || !provider.ws || !user) return;

    const now = Date.now();
    const session: PresenceSession = {
      sessionId: this.localPresenceSession?.sessionId ?? nanoid(),
      user,
      status: this.pendingPresence.status ?? 'active',
      location: this.pendingPresence.location ?? { kind: 'elements' },
      ...(this.pendingPresence.selection !== undefined &&
        this.pendingPresence.selection !== null && {
          selection: this.pendingPresence.selection,
        }),
      lastActivityAt: this.pendingPresence.lastActivityAt ?? now,
    };
    this.localPresenceSession = session;
    this.sendPresenceFrame(
      encodePresenceFrame(encoder => writeHello(encoder, session))
    );
  }

  private sendPresenceFrame(frame: Uint8Array): void {
    const provider = this.wsProvider;
    const ws = provider?.ws;
    if (!provider?.wsconnected || !ws || ws.readyState !== ws.OPEN) return;
    // lib0 may return a Uint8Array whose backing buffer is larger than the
    // frame (growing-buffer optimisation). Slice to get an exact ArrayBuffer
    // so WebSocket.send() transmits only the frame bytes.
    ws.send(
      frame.buffer.slice(
        frame.byteOffset,
        frame.byteOffset + frame.byteLength
      ) as ArrayBuffer
    );
  }

  private handlePresenceMessage(decoder: decoding.Decoder): void {
    const localUsername = this.localPresenceSession?.user.username;
    try {
      const message = readPresenceMessage(decoder);
      switch (message.type) {
        case PRESENCE_MSG_HELLO:
          if (message.session.user.username !== localUsername) {
            this.remotePresenceSessions.set(
              message.session.sessionId,
              message.session
            );
          }
          break;
        case PRESENCE_MSG_UPDATE: {
          const existing = this.remotePresenceSessions.get(message.sessionId);
          if (existing) {
            const updated = applyRemotePresenceUpdate(existing, message.fields);
            if (updated.user.username !== localUsername) {
              this.remotePresenceSessions.set(message.sessionId, updated);
            }
          }
          break;
        }
        case PRESENCE_MSG_LEAVE:
          this.remotePresenceSessions.delete(message.sessionId);
          break;
        case PRESENCE_MSG_SNAPSHOT:
          this.remotePresenceSessions.clear();
          for (const session of message.sessions) {
            if (session.user.username !== localUsername) {
              this.remotePresenceSessions.set(session.sessionId, session);
            }
          }
          break;
      }
      this.remotePresenceSubject.next(
        Array.from(this.remotePresenceSessions.values())
      );
    } catch (error) {
      this.logger.warn('YjsSync', 'Failed to decode presence message', error);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Set up WebSocket status and error handlers.
   */
  /**
   * Open the authenticated WebSocket for the current document and wire its
   * handlers. Used for the first connection and, when that fails, by
   * {@link startInitialConnectRetry}.
   *
   * @param generation - {@link connectionGeneration} of the session this
   *   attempt belongs to; a socket that arrives after it ended is discarded.
   */
  private async openWebSocket(
    generation: number
  ): Promise<ReconnectAttemptResult> {
    const doc = this.doc;
    const wsUrl = this.wsUrl;
    if (generation !== this.connectionGeneration || !doc || !wsUrl) {
      return 'stop';
    }
    const authToken = this.publicContext.active()
      ? 'public-view'
      : this.authTokenService.getTokenForUrl(wsUrl);
    if (
      !authToken ||
      (!this.publicContext.active() && this.versionCompatibility.syncBlocked())
    ) {
      // Signed out, switched to another server's profile or blocked since
      // the last attempt: stay local.
      this.syncStateSubject.next(DocumentSyncState.Local);
      return 'stop';
    }

    let provider: WebsocketProvider;
    try {
      provider = await this.createAuthWsProvider(wsUrl, '', doc, authToken, {
        maxBackoffTime: WS_MAX_BACKOFF_TIME,
        // Capture malformed-frame diagnostics through the logger so
        // they're attributable to the elements doc in production logs.
        onDecodeError: (error, byteLength, hexPreview) => {
          this.logger.warn(
            'YjsSync',
            `Contained malformed WebSocket frame for ${this.docId} ` +
              `(${byteLength} bytes; preview: ${hexPreview})`,
            error
          );
        },
        onTextMessage: text => this.handlePostAuthText(text),
      });
    } catch (authError) {
      if (generation !== this.connectionGeneration) return 'stop';
      this.logger.error(
        'YjsSync',
        'Failed to authenticate WebSocket',
        authError
      );
      // Continue offline - we already have IndexedDB data
      this.noteHandshakeFailure(initialConnectDenialReason(authError));
      return retryAfterInitialConnectFailure(authError);
    }

    if (generation !== this.connectionGeneration) {
      // Torn down, or replaced by a fresh connect(), during the handshake.
      provider.destroy();
      return 'stop';
    }

    this.wsProvider = provider;
    // Authentication succeeded - we're now connected and synced
    // Set state immediately since the "connected" event already fired during auth
    this.syncStateSubject.next(DocumentSyncState.Synced);
    this.lastConnectionErrorSubject.next(null);

    // Set up re-authentication for reconnections (only with the token of
    // the profile whose server this socket is connected to)
    setupReauthentication(
      provider,
      () =>
        this.publicContext.active()
          ? 'public-view'
          : this.authTokenService.getTokenForUrl(wsUrl),
      error => this.handleReauthError(error)
    );
    this.setupWebSocketHandlers();
    this.setupNetworkHandlers();
    this.setupPresenceHandlers();
    return 'connected';
  }

  /** The first {@link openWebSocket} of a session. Keeps trying if it fails. */
  private async openFirstWebSocket(generation: number): Promise<void> {
    const outcome = await this.openWebSocket(generation);
    if (outcome === 'connected') {
      // Don't wait for WebSocket sync - this is local-first
      // We already have data from IndexedDB, WebSocket syncs in background
      // The sync state will be updated via the 'sync' event handler
      this.logger.info(
        'YjsSync',
        '🔄 WebSocket connecting in background, local data ready'
      );
    } else if (outcome !== 'stop') {
      // The first handshake failed (typically: the app started offline).
      // Nothing else retries a socket that never connected, so keep trying
      // until one attempt gets through.
      this.startInitialConnectRetry();
    }
  }

  /** Show why a first handshake failed: refused for good, or just offline. */
  private noteHandshakeFailure(reason: string | null): void {
    if (reason === null || !HARD_DENIAL_REASONS.has(reason)) {
      this.syncStateSubject.next(DocumentSyncState.Local);
      return;
    }
    this.terminalDenialReason = reason;
    this.syncStateSubject.next(DocumentSyncState.Unavailable);
    // The check made on opening failed, or was answered just before this
    if (isAccessLoss(reason)) {
      this.accessUnverified = false;
      this.recheckAccessSubject.next();
    }
  }

  /**
   * Keep retrying a first handshake that failed. Once a socket has been up,
   * y-websocket's loop and {@link setupNetworkHandlers} take over; before
   * that nothing else would ever try again.
   */
  private startInitialConnectRetry(): void {
    const generation = this.connectionGeneration;
    this.accessUnverified = true;
    this.initialConnectRetry?.stop();
    const scheduler = new ReconnectScheduler({
      attempt: () => this.openWebSocket(generation),
      log: message => this.logger.info('YjsSync', `${message} (${this.docId})`),
    });
    this.initialConnectRetry = scheduler;
    scheduler.start();
  }

  private setupWebSocketHandlers(): void {
    if (!this.wsProvider) return;

    // Status changes (connected/disconnected)
    this.wsProvider.on('status', ({ status }: { status: string }) => {
      this.logger.debug('YjsSync', `WebSocket status: ${status}`);
      this.handleWebSocketStatus(status);
    });

    // Connection errors
    this.wsProvider.on('connection-error', (event: unknown) => {
      this.handleConnectionError(event);
    });

    // Sync events
    this.wsProvider.on('sync', (isSynced: boolean) => {
      if (isSynced) {
        this.loadElementsFromDoc();
        // Only now does the server know this socket, so it will drop it for
        // any later change: nothing is missed between the two.
        if (this.accessUnverified) {
          this.accessUnverified = false;
          this.recheckAccessSubject.next();
        }
      }
    });
  }

  /**
   * Handle WebSocket status changes.
   */
  private handleWebSocketStatus(status: string): void {
    switch (status) {
      case 'connected':
        this.syncStateSubject.next(DocumentSyncState.Synced);
        this.lastConnectionErrorSubject.next(null); // Clear error on successful connection
        this.reconnectAttempts = 0;
        this.terminalDenialReason = null;
        this.pendingLongBackoff = false;
        this.longBackoffCooldownActive = false;
        if (this.reconnectTimeout) {
          clearTimeout(this.reconnectTimeout);
          this.reconnectTimeout = null;
        }
        break;

      case 'disconnected':
        this.accessUnverified = true;
        if (this.terminalDenialReason) {
          this.syncStateSubject.next(DocumentSyncState.Unavailable);
        } else {
          this.syncStateSubject.next(DocumentSyncState.Local);
          // y-websocket's internal loop (shouldConnect true) owns retries
          // for network-level drops — its backoff is capped via
          // WS_MAX_BACKOFF_TIME and it never gives up. Scheduling our own
          // timer as well would double the reconnect pressure and trip the
          // server's per-doc reconnect rate limiter. Our timer takes over
          // only when that loop was deliberately stopped (stopProvider after
          // a rate-limit / server-error denial).
          if (!this.isInternalReconnectLoopActive()) {
            this.scheduleReconnect();
          }
        }
        break;

      case 'connecting':
        // Show syncing/connecting state while attempting to connect
        this.syncStateSubject.next(DocumentSyncState.Syncing);
        break;

      default:
        // Unknown status - treat as connecting
        this.logger.debug('YjsSync', `Unknown WebSocket status: ${status}`);
        this.syncStateSubject.next(DocumentSyncState.Syncing);
    }
  }

  /**
   * Handle WebSocket connection errors.
   */
  private handleConnectionError(event: unknown): void {
    this.logger.error('YjsSync', 'WebSocket connection error', event);

    // Extract error message
    let errorMessage = 'Connection error';
    if (event instanceof Error) {
      errorMessage = event.message;
    } else if (event instanceof Event) {
      errorMessage = event.type || 'Connection error';
    } else if (typeof event === 'string') {
      errorMessage = event;
    }

    // Store the last connection error for display in tooltip
    this.lastConnectionErrorSubject.next(errorMessage);

    // Check for authentication errors
    if (this.isAuthError(errorMessage)) {
      this.logger.warn(
        'YjsSync',
        'Authentication error - session may have expired'
      );
      this.errorsSubject.next(
        'Session expired. Please refresh the page to log in again.'
      );
      this.lastConnectionErrorSubject.next('Session expired');
      this.syncStateSubject.next(DocumentSyncState.Unavailable);

      // Don't retry on auth errors — the terminal reason blocks the loop.
      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }
      this.terminalDenialReason = 'invalid-token';
    } else {
      this.syncStateSubject.next(DocumentSyncState.Local);
    }
  }

  /**
   * Check if an error message indicates an authentication failure.
   */
  private isAuthError(message: string): boolean {
    return (
      message.includes('401') ||
      message.includes('Unauthorized') ||
      message.includes('Invalid session')
    );
  }

  /**
   * True while y-websocket's own auto-reconnect loop is active (i.e. the
   * provider hasn't been deliberately stopped via disconnect()).
   */
  private isInternalReconnectLoopActive(): boolean {
    return this.wsProvider?.shouldConnect === true;
  }

  /**
   * Schedule a reconnection attempt with exponential backoff + full jitter,
   * capped at `maxDelayMs` and retrying indefinitely — there is no give-up:
   * an outage longer than any attempt budget (overnight sleep, a long deploy)
   * must still reconnect on its own once the server is back. A terminal
   * `access-denied` stops the loop; `rate-limited` / server-side `error` use
   * the long floored backoff (not terminal — they clear on their own).
   */
  private scheduleReconnect(): void {
    if (this.terminalDenialReason) {
      this.logger.warn(
        'YjsSync',
        `Not reconnecting: access denied (${this.terminalDenialReason})`
      );
      return;
    }

    // One timer at a time: 'disconnected' can fire again while a retry is
    // already scheduled, and stacking timers doubles connect() pressure.
    if (this.reconnectTimeout) {
      return;
    }

    let delay: number;
    if (this.pendingLongBackoff) {
      // One-shot long backoff after a rate-limit / server-error denial. Mark
      // the cooldown active so the immediate-resume path can't jump the queue
      // and land inside the server's cooldown window.
      this.pendingLongBackoff = false;
      this.longBackoffCooldownActive = true;
      delay = rateLimitBackoff();
    } else {
      delay = withJitter(
        Math.min(
          this.reconnectionConfig.baseDelayMs *
            Math.pow(2, this.reconnectAttempts),
          this.reconnectionConfig.maxDelayMs
        )
      );
    }

    this.logger.info(
      'YjsSync',
      `Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts + 1})`
    );

    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.longBackoffCooldownActive = false;
      if (this.wsProvider) {
        this.logger.info('YjsSync', 'Attempting to reconnect...');
        this.wsProvider.connect();
        this.reconnectAttempts++;
      }
    }, delay);
  }

  /**
   * Handle a text frame received after authentication. A post-auth
   * `access-denied` (e.g. the server accepted the token but then failed to
   * load the document) is terminal; anything else is unexpected and logged.
   */
  private handlePostAuthText(text: string): void {
    const reason = parseAccessDeniedReason(text);
    if (reason) {
      this.handleAccessDenied(reason);
      return;
    }
    this.logger.debug(
      'YjsSync',
      `Unexpected text frame on ${this.docId}: ${text}`
    );
  }

  /**
   * Handle an error from the re-authentication callback. A denial stops the
   * reconnect loop; any other error just marks the connection unavailable.
   */
  private handleReauthError(error: string): void {
    const reason = parseAccessDeniedReason(error);
    if (reason) {
      this.handleAccessDenied(reason);
      return;
    }
    this.logger.error('YjsSync', `WebSocket auth error: ${error}`);
    this.syncStateSubject.next(DocumentSyncState.Unavailable);
  }

  /**
   * Cancel any pending reconnect timer and close the WebSocket provider so
   * y-websocket's internal loop can't keep a denied/dead session alive.
   * Shared by the hard-denial and terminal-rate-limit paths.
   */
  private stopProvider(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    try {
      this.wsProvider?.disconnect();
    } catch (error) {
      this.logger.warn('YjsSync', 'Error disconnecting after denial', error);
    }
  }

  /**
   * Record a server `access-denied`. Hard reasons stop reconnection outright
   * and close the socket. `rate-limited` and server-side `error` are
   * transient, so they are NOT terminal: we stop the provider (switching off
   * y-websocket's internal auto-reconnect loop, which doesn't know we were
   * refused and would otherwise hammer the DO on its 200ms*2^n schedule —
   * each reconnect re-authing and re-saturating the per-doc window, i.e. the
   * reconnect storm) and let scheduleReconnect retry with the long floored
   * backoff for as long as it takes the server to recover.
   */
  private handleAccessDenied(reason: string): void {
    if (LONG_BACKOFF_DENIAL_REASONS.has(reason)) {
      // Transient denial: the connection is down but retrying, which is the
      // Local ("offline mode") story — showing the terminal-looking
      // Unavailable here would contradict the retry that's about to happen.
      this.syncStateSubject.next(DocumentSyncState.Local);
      this.pendingLongBackoff = true;
      this.logger.warn(
        'YjsSync',
        `Denied (${reason}) for ${this.docId}; suppressing internal loop and backing off (not terminal)`
      );
      this.stopProvider();
      return;
    }
    this.syncStateSubject.next(DocumentSyncState.Unavailable);
    if (HARD_DENIAL_REASONS.has(reason)) {
      this.terminalDenialReason = reason;
      this.logger.error(
        'YjsSync',
        `Access denied (${reason}) for ${this.docId}; not retrying`
      );
      this.stopProvider();
      if (isAccessLoss(reason)) {
        this.recheckAccessSubject.next();
      }
      if (this.publicContext.active()) {
        this.errorsSubject.next(`Public project access denied: ${reason}`);
      }
    }
  }

  /**
   * Set up browser online/offline/visibility/focus event handlers.
   *
   * Visibility and focus matter because an overnight sleep/wake cycle does
   * not reliably fire an 'online' event, and a backgrounded tab's throttled
   * timers can let the socket idle out. The user returning to the tab is a
   * strong signal to retry immediately instead of waiting out a backoff.
   */
  private setupNetworkHandlers(): void {
    this.onlineHandler = () => {
      this.logger.info('YjsSync', 'Network connection restored');
      // A socket that outlived a short break reports no new status.
      if (this.wsProvider?.wsconnected) {
        this.syncStateSubject.next(DocumentSyncState.Synced);
      }
      this.resumeConnectionNow('online');
    };

    this.offlineHandler = () => {
      this.logger.info('YjsSync', 'Network connection lost');
      this.syncStateSubject.next(DocumentSyncState.Local);
    };

    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        this.resumeConnectionNow('tab visible');
      }
    };
    this.focusHandler = () => {
      this.resumeConnectionNow('window focus');
    };

    globalThis.addEventListener('online', this.onlineHandler);
    globalThis.addEventListener('offline', this.offlineHandler);
    document.addEventListener('visibilitychange', this.visibilityHandler);
    globalThis.addEventListener('focus', this.focusHandler);
  }

  /**
   * Reset the backoff and, when the socket is down (and the denial isn't
   * terminal), retry immediately — bypassing any scheduled backoff. Driven by
   * user-visible signals (network restored, tab visible, window focus), so a
   * single immediate attempt is the same thing the user would do by hand.
   * No-op while connected, so routine focus changes cost nothing.
   */
  private resumeConnectionNow(trigger: string): void {
    this.reconnectAttempts = 0;
    // Never jump the queue past a terminal denial or a long-backoff denial
    // cooldown — an immediate retry inside the server's cooldown window (or
    // during a backend incident) just gets denied again and resets nothing.
    if (
      this.terminalDenialReason ||
      this.pendingLongBackoff ||
      this.longBackoffCooldownActive
    ) {
      return;
    }
    const provider = this.wsProvider;
    if (!provider || provider.wsconnected) return;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.logger.info('YjsSync', `Reconnecting immediately (${trigger})`);
    provider.connect();
  }

  /**
   * Set up observer for Yjs document changes.
   */
  private setupDocumentObserver(): void {
    if (!this.doc) return;

    // Elements observer. When the same change moved elements to or from the
    // Trash, the Trash goes out first: the project state keeps a trashed
    // folder's expanded state only while it can see it in the Trash.
    const elementsArray = this.doc.getArray<Element>('elements');
    const trashMap = this.doc.getMap<TrashEntry>(TRASH_MAP_KEY);
    elementsArray.observe((_event, transaction) => {
      if (transaction.changed.has(trashMap as unknown as ChangedYType)) {
        this.trashSubject.next(readTrashEntries(trashMap.values()));
      }
      const elements = readElementRows(elementsArray);
      this.logger.debug('YjsSync', `Elements changed: ${elements.length}`);
      this.elementsSubject.next(elements);
    });

    // Publish plans observer. What is typed into their pages is stored apart.
    const plansArray = this.doc.getArray<PublishPlan>('publishPlans');
    const planTexts = this.doc.getMap<string>(PLAN_TEXTS_MAP_KEY);
    const emitPlans = () => {
      const plans = readPlanRows(plansArray, planTexts);
      this.logger.debug('YjsSync', `Publish plans changed: ${plans.length}`);
      this.publishPlansSubject.next(plans);
    };
    plansArray.observe(emitPlans);
    planTexts.observe(emitPlans);

    // Relationships observer
    const relationshipsArray =
      this.doc.getArray<ElementRelationship>('relationships');
    relationshipsArray.observe(() => {
      const relationships = readRows(relationshipsArray);
      this.logger.debug(
        'YjsSync',
        `Relationships changed: ${relationships.length}`
      );
      this.relationshipsSubject.next(relationships);
    });

    // Custom relationship types observer
    const typesArray = this.doc.getArray<RelationshipTypeDefinition>(
      'customRelationshipTypes'
    );
    typesArray.observe(() => {
      const types = readRows(typesArray);
      this.logger.debug(
        'YjsSync',
        `Custom relationship types changed: ${types.length}`
      );
      this.customRelationshipTypesSubject.next(types);
    });

    // Schemas observer
    const schemasArray = this.doc.getArray<ElementTypeSchema>('schemas');
    schemasArray.observe(() => {
      const schemas = readRows(schemasArray);
      this.logger.debug('YjsSync', `Schemas changed: ${schemas.length}`);
      this.schemasSubject.next(schemas);
    });

    // Time systems observer
    const timeSystemsArray = this.doc.getArray<TimeSystem>('timeSystems');
    timeSystemsArray.observe(() => {
      const systems = readRows(timeSystemsArray);
      this.logger.debug('YjsSync', `Time systems changed: ${systems.length}`);
      this.timeSystemsSubject.next(systems);
    });

    // Generators observer
    const generatorsArray = this.doc.getArray<Generator>('generators');
    generatorsArray.observe(() => {
      const generators = readRows(generatorsArray);
      this.logger.debug('YjsSync', `Generators changed: ${generators.length}`);
      this.generatorsSubject.next(generators);
    });

    // Element tags and tag definitions observers: tags written by another
    // device or an MCP agent must show up without a reconnect.
    const elementTagsArray = this.doc.getArray<ElementTag>('elementTags');
    elementTagsArray.observe(() => {
      const elementTags = uniqueElementTags(
        readRows(elementTagsArray, elementTagKey)
      );
      this.logger.debug(
        'YjsSync',
        `Element tags changed: ${elementTags.length}`
      );
      this.elementTagsSubject.next(elementTags);
    });

    const customTagsArray = this.doc.getArray<TagDefinition>('customTags');
    customTagsArray.observe(() => {
      const customTags = uniqueTagDefinitions(readRows(customTagsArray));
      this.logger.debug('YjsSync', `Custom tags changed: ${customTags.length}`);
      this.customTagsSubject.next(customTags);
    });

    // Media tags observer
    const mediaTagsArray = this.doc.getArray<MediaTag>('mediaTags');
    mediaTagsArray.observe(() => {
      const mediaTags = readRows(mediaTagsArray);
      this.logger.debug('YjsSync', `Media tags changed: ${mediaTags.length}`);
      this.mediaTagsSubject.next(mediaTags);
    });

    // Media project tags observer
    const mediaProjectTagsArray =
      this.doc.getArray<MediaProjectTag>('mediaProjectTags');
    mediaProjectTagsArray.observe(() => {
      const mediaProjectTags = readRows(mediaProjectTagsArray);
      this.logger.debug(
        'YjsSync',
        `Media project tags changed: ${mediaProjectTags.length}`
      );
      this.mediaProjectTagsSubject.next(mediaProjectTags);
    });

    // Trash observer
    trashMap.observe(() => {
      this.trashSubject.next(readTrashEntries(trashMap.values()));
    });

    // Canvas observer — one map per canvas, watched as a whole so a
    // stroke from another peer lands on exactly the canvas it belongs to.
    const canvases = this.doc.getMap<Y.Map<unknown>>(CANVASES_KEY);
    canvases.observeDeep((events, transaction) => {
      // Our own writes are already reflected in the editor's state.
      if (transaction.origin === CANVAS_ORIGIN) return;

      const touched = new Set<string>();
      for (const event of events) {
        const [canvasId] = event.path;
        if (typeof canvasId === 'string') {
          touched.add(canvasId);
          continue;
        }
        // A change to the top-level map itself: added or removed canvases.
        for (const key of event.changes.keys.keys()) touched.add(key);
      }

      for (const canvasId of touched) {
        const subject = this.canvasSubjects.get(canvasId);
        if (!subject) continue;
        subject.next(this.getCanvasContents(canvasId) ?? emptyCanvasContents());
      }
    });

    // A canvas that stayed open across a reconnect missed every change made
    // while the socket was down, and no observer fires for state that arrived
    // with the document. Push the current contents at each one.
    for (const [canvasId, subject] of this.canvasSubjects) {
      // Only when the document actually holds the canvas: pushing an empty
      // one at a canvas still waiting for its first sync would blank it.
      const contents = this.getCanvasContents(canvasId);
      if (contents) subject.next(contents);
    }

    // Project metadata observer
    const metaMap = this.doc.getMap<string>('projectMeta');
    metaMap.observe(() => {
      // Skip if we're the source of this change (prevents feedback loop)
      if (this.isUpdatingProjectMeta) {
        return;
      }
      const meta = this.extractProjectMeta(metaMap);
      this.logger.debug('YjsSync', 'Project metadata changed', meta);
      this.projectMetaSubject.next(meta);
    });
  }

  /**
   * Extract ProjectMeta from a Yjs Map.
   */
  private extractProjectMeta(metaMap: Y.Map<string>): ProjectMeta | undefined {
    // Not by the name: pins and covers saved in a Browser profile have none.
    if (metaMap.size === 0) return undefined;
    return {
      name: metaMap.get('name') ?? '',
      description: metaMap.get('description') ?? '',
      coverMediaId: metaMap.get('coverMediaId'),
      pinnedElementIds: (() => {
        const raw = metaMap.get('pinnedElementIds');
        if (!raw) return undefined;
        try {
          return JSON.parse(raw) as string[];
        } catch {
          return undefined;
        }
      })(),
      coverSource: parseCoverSource(metaMap.get('coverSource')),
      homePage: parseHomePage(metaMap.get('homePage')),
      updatedAt: metaMap.get('updatedAt') ?? new Date().toISOString(),
    };
  }

  /**
   * Load elements and publish plans from the Yjs document and emit them.
   * Note: We no longer create default elements here - this caused issues when
   * local storage was empty but server had data (the default would conflict).
   * Default element creation is now handled by the backend on project creation.
   */
  private loadElementsFromDoc(): void {
    if (!this.doc) return;

    // The Trash before the elements, so the project state never sees the
    // elements of a project without its Trash (see setupDocumentObserver).
    const trash = this.doc.getMap<TrashEntry>(TRASH_MAP_KEY);
    this.trashSubject.next(readTrashEntries(trash.values()));

    // Load elements
    const elementsArray = this.doc.getArray<Element>('elements');
    const elements = readElementRows(elementsArray);

    this.logger.debug('YjsSync', `Loaded ${elements.length} elements from Yjs`);
    this.elementsSubject.next(elements);

    // Load publish plans
    const plansArray = this.doc.getArray<PublishPlan>('publishPlans');
    const plans = readPlanRows(
      plansArray,
      this.doc.getMap<string>(PLAN_TEXTS_MAP_KEY)
    );
    this.logger.debug(
      'YjsSync',
      `Loaded ${plans.length} publish plans from Yjs`
    );
    this.publishPlansSubject.next(plans);

    // Load relationships
    const relationshipsArray =
      this.doc.getArray<ElementRelationship>('relationships');
    const relationships = readRows(relationshipsArray);
    this.logger.debug(
      'YjsSync',
      `Loaded ${relationships.length} relationships from Yjs`
    );
    this.relationshipsSubject.next(relationships);

    // Load custom relationship types
    const typesArray = this.doc.getArray<RelationshipTypeDefinition>(
      'customRelationshipTypes'
    );
    const types = readRows(typesArray);

    this.logger.debug(
      'YjsSync',
      `Loaded ${types.length} relationship types from Yjs`
    );
    this.customRelationshipTypesSubject.next(types);

    // Load schemas
    const schemasArray = this.doc.getArray<ElementTypeSchema>('schemas');
    const schemas = readRows(schemasArray);
    this.logger.debug('YjsSync', `Loaded ${schemas.length} schemas from Yjs`);
    this.schemasSubject.next(schemas);

    // Load time systems
    const timeSystemsArray = this.doc.getArray<TimeSystem>('timeSystems');
    const timeSystems = readRows(timeSystemsArray);
    this.logger.debug(
      'YjsSync',
      `Loaded ${timeSystems.length} time systems from Yjs`
    );
    this.timeSystemsSubject.next(timeSystems);

    // Load generators
    const generatorsArray = this.doc.getArray<Generator>('generators');
    const generators = readRows(generatorsArray);
    this.logger.debug(
      'YjsSync',
      `Loaded ${generators.length} generators from Yjs`
    );
    this.generatorsSubject.next(generators);

    // Load element tags
    const elementTagsArray = this.doc.getArray<ElementTag>('elementTags');
    const elementTags = uniqueElementTags(
      readRows(elementTagsArray, elementTagKey)
    );
    this.logger.debug(
      'YjsSync',
      `Loaded ${elementTags.length} element tags from Yjs`
    );
    this.elementTagsSubject.next(elementTags);

    // Load custom tag definitions
    const customTagsArray = this.doc.getArray<TagDefinition>('customTags');
    const customTags = uniqueTagDefinitions(readRows(customTagsArray));

    this.logger.debug(
      'YjsSync',
      `Loaded ${customTags.length} custom tag definitions from Yjs`
    );
    this.customTagsSubject.next(customTags);

    // Load media tags
    const mediaTagsArray = this.doc.getArray<MediaTag>('mediaTags');
    const mediaTags = readRows(mediaTagsArray);
    this.logger.debug(
      'YjsSync',
      `Loaded ${mediaTags.length} media tags from Yjs`
    );
    this.mediaTagsSubject.next(mediaTags);

    // Load media project tags
    const mediaProjectTagsArray =
      this.doc.getArray<MediaProjectTag>('mediaProjectTags');
    const mediaProjectTags = readRows(mediaProjectTagsArray);
    this.logger.debug(
      'YjsSync',
      `Loaded ${mediaProjectTags.length} media project tags from Yjs`
    );
    this.mediaProjectTagsSubject.next(mediaProjectTags);

    // Load project metadata
    const metaMap = this.doc.getMap<string>('projectMeta');
    const meta = this.extractProjectMeta(metaMap);
    this.logger.debug('YjsSync', 'Loaded project metadata from Yjs', meta);
    this.projectMetaSubject.next(meta);
  }

  /**
   * Create default elements for a new project.
   * Returns a README document to help users get started.
   */
  private createDefaultElements(): Element[] {
    return [
      {
        id: nanoid(),
        name: 'README',
        type: ElementType.Item,
        level: 0,
        expandable: false,
        order: 0,
        parentId: null,
        version: 0,
        metadata: {},
      },
    ];
  }
}

/**
 * Merge two LocalPresenceFields snapshots, with `incoming` overriding
 * `existing` while preserving explicit `selection: null` clears.
 */
function mergePresenceFields(
  existing: LocalPresenceFields,
  incoming: LocalPresenceFields
): LocalPresenceFields {
  const merged: LocalPresenceFields = { ...existing };
  if (incoming.user !== undefined) merged.user = incoming.user;
  if (incoming.status !== undefined) merged.status = incoming.status;
  if (incoming.location !== undefined) merged.location = incoming.location;
  if (incoming.selection !== undefined) merged.selection = incoming.selection;
  if (incoming.lastActivityAt !== undefined) {
    merged.lastActivityAt = incoming.lastActivityAt;
  }
  return merged;
}

function resolveSelectionPatch(
  selection: PresenceSession['selection'] | null | undefined
): Partial<Pick<PresenceSession, 'selection'>> {
  if (selection === undefined) return {};
  if (selection === null) return { selection: undefined };
  return { selection };
}

function applyLocalPresenceFields(
  session: PresenceSession,
  fields: LocalPresenceFields
): PresenceSession {
  return {
    ...session,
    ...(fields.user !== undefined &&
      fields.user !== null && { user: fields.user }),
    ...(fields.status !== undefined && { status: fields.status }),
    ...(fields.location !== undefined &&
      fields.location !== null && { location: fields.location }),
    ...resolveSelectionPatch(fields.selection),
    ...(fields.lastActivityAt !== undefined && {
      lastActivityAt: fields.lastActivityAt,
    }),
  };
}

function applyRemotePresenceUpdate(
  session: PresenceSession,
  fields: PresenceUpdateFields
): PresenceSession {
  return {
    ...session,
    ...(fields.status !== undefined && { status: fields.status }),
    ...(fields.location !== undefined && { location: fields.location }),
    ...resolveSelectionPatch(fields.selection),
    ...(fields.lastActivityAt !== undefined && {
      lastActivityAt: fields.lastActivityAt,
    }),
  };
}
