import {
  effect,
  inject,
  Injectable,
  Injector,
  NgZone,
  type Signal,
  signal,
  type WritableSignal,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type Editor } from '@bobbyquantum/ngx-editor';
import {
  createAutoReviewPlugin,
  createCommentPlugin,
  createConversationPlugin,
  createElementRefPlugin,
  createFindPlugin,
  createImagePastePlugin,
  createKeyboardShortcutsPlugin,
  createPasteColorPlugin,
  createStoryPlugin,
  createUndoInputRulePlugin,
  createWritingModesPlugin,
  ElementRefService,
  extractMediaId,
  generateMediaId,
  isMediaUrl,
  MAX_PASTE_BYTES,
  nextCellOrNewRow,
} from '@editor';
import { chunk, forEachSequential } from '@inkweld/async';
import { DocumentsService } from '@inkweld/index';
import { type PresenceSession } from '@inkweld/presence';
import {
  parseProseAddress,
  type ProseAddress,
  proseFragmentName,
} from '@inkweld/project-library';
import {
  escapeXmlAttr,
  LINK_ATTR_NAMES,
  MARK_TO_TAG,
  TAG_TO_MARK,
} from '@inkweld/prosemirror/xml';
import {
  HARD_DENIAL_REASONS,
  LONG_BACKOFF_DENIAL_REASONS,
  parseAccessDeniedReason,
  rateLimitBackoff,
  withJitter,
} from '@services/sync/access-denial';
import { countDocumentWords } from '@utils/word-count';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import { applyXmlToFragment } from '@utils/yjs-xml-serializer';
import { chainCommands } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { type Node as ProseMirrorModelNode } from 'prosemirror-model';
import { liftListItem } from 'prosemirror-schema-list';
import { Plugin, PluginKey } from 'prosemirror-state';
import { columnResizing, goToNextCell, tableEditing } from 'prosemirror-tables';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { Observable, type Subject } from 'rxjs';
import { IndexeddbPersistence, storeState } from 'y-indexeddb';
import {
  absolutePositionToRelativePosition,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yXmlFragmentToProsemirrorJSON, // NOSONAR - replacement API modifies the Yjs document when encountering non-standard XmlElement("text") nodes created by importXmlString, making it unsafe for read-only use
} from 'y-prosemirror';
import { type WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import { AuthTokenService } from '../auth/auth-token.service';
import { CLOUD_SYNC_ORIGIN } from '../cloud-sync/cloud-sync-origin';
import { FindInDocumentService } from '../core/find-in-document.service';
import { InsertImageService } from '../core/insert-image.service';
import { InsertLinkService } from '../core/insert-link.service';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { SystemConfigService } from '../core/system-config.service';
import { VersionCompatibilityService } from '../core/version-compatibility.service';
import { AutoReviewApiService } from '../lint/auto-review.service';
import { LocalStorageService } from '../local/local-storage.service';
import { PresenceService } from '../presence/presence.service';
import {
  createAuthenticatedWebsocketProvider,
  setupReauthentication,
  waitForWebSocketSync,
  WS_MAX_BACKOFF_TIME,
} from '../sync/authenticated-websocket-provider';
import { BroadcastSyncProvider } from '../sync/broadcast-sync.provider';
import {
  initialConnectDenialReason,
  type ReconnectAttemptResult,
  ReconnectScheduler,
  retryAfterInitialConnectFailure,
} from '../sync/reconnect-scheduler';
import { serverHoldsDocument } from '../sync/server-copy';
import { UnifiedUserService } from '../user/unified-user.service';
import { StoryEditorService } from '../visual-novel/story-editor.service';
import { AppearanceService } from '../worldbuilding/appearance.service';
import {
  createEntryDoc,
  hasContent,
  noteKnownEmpty,
} from '../worldbuilding/entry-values';
import {
  type OpenElementDocument,
  WorldbuildingService,
} from '../worldbuilding/worldbuilding.service';
import { CommentService } from './comment.service';
import { ConversationService } from './conversation.service';
import { LiveDocumentRegistryService } from './live-document-registry.service';
import { ProjectStateService } from './project-state.service';

/**
 * Constants for reconnection logic
 */
const MAX_RECONNECT_ATTEMPTS = 5;
/**
 * Initial reconnect delay. y-websocket's OWN internal loop starts at 100ms
 * (2^n × 100), which fires ~5 reconnects in the first 3 seconds — each one
 * hits the main Worker even when the DO returns 429/504. We suppress that
 * loop (see handleDisconnected) and drive reconnects ourselves starting at
 * 3s so the first retry is slow enough to let a transient DO failure recover
 * without burning Worker requests.
 */
const INITIAL_RECONNECT_DELAY = 3_000;
const MAX_RECONNECT_DELAY = 30_000;
/**
 * Minimum time a connection must stay up before its backoff counter is reset
 * on the next disconnect. A connection that flaps faster than this is treated
 * as a sustained outage and the counter keeps climbing toward the circuit
 * breaker instead of resetting to 0 on every brief 'connected'.
 */
const STABLE_CONNECTION_MS = 60_000;
/**
 * Cool-down applied after the circuit breaker trips. Long enough to let an
 * overloaded backend recover (and stop accruing usage) without abandoning the
 * document entirely — the user just sees the offline/unavailable state until
 * the next single retry.
 */
const CIRCUIT_BREAKER_DELAY_MS = 5 * 60_000;

/**
 * How long a one-off sync waits before it asks again for a document that the
 * server refused as opened too often: a little longer than the server's
 * cooldown of 5 s (backend `durable-objects/ws-rate-limiter.ts`).
 */
const THROTTLE_COOLDOWN_MS = 6_000;

/** How often it asks. Another window can use up the server's next opening. */
const MAX_THROTTLED_TRIES = 3;

/**
 * Map a y-websocket status event + the current reconnect-attempt count to a
 * sync-state for the UI. Extracted from the inline nested ternary so the
 * status handler stays under the cognitive-complexity limit.
 */
function syncStateForStatus(
  status: string,
  reconnectAttempts: number
): DocumentSyncState {
  if (status === 'connected') return DocumentSyncState.Synced;
  if (
    status === 'disconnected' &&
    reconnectAttempts >= MAX_RECONNECT_ATTEMPTS
  ) {
    return DocumentSyncState.Unavailable;
  }
  return DocumentSyncState.Local;
}

type YjsProseMirrorMapping = Parameters<
  typeof absolutePositionToRelativePosition
>[2];

/** Internal Yjs item node shape used for cursor position traversal. */
interface YjsItemNode {
  deleted: boolean;
  content: { type: Y.AbstractType<unknown> };
  right: YjsItemNode | null;
}

/** Internal Yjs type shape exposing private list-head and length fields. */
interface YjsTypeInternal {
  _first: YjsItemNode | null;
  _length: number;
}

/**
 * Represents an active Yjs document connection
 */
export interface DocumentConnection {
  /** The Yjs document instance */
  ydoc: Y.Doc;
  /** WebSocket provider for real-time sync (null in offline mode) */
  provider: WebsocketProvider | null;
  /** XML fragment used for ProseMirror content */
  type: Y.XmlFragment;
  /** IndexedDB provider for offline persistence */
  indexeddbProvider: IndexeddbPersistence | null;
  /**
   * Cross-window provider, so a popped-out document window and the main
   * window see each other's edits. In server mode y-websocket already
   * broadcasts between contexts; this covers local and cloud-sync modes,
   * where there is no WebSocket provider at all.
   */
  broadcastProvider: BroadcastSyncProvider | null;
  /**
   * The window 'online' listener registered for this connection, so it can be
   * removed on disconnect. Kept on the connection (not a module-level
   * listener) so each document's reconnect closure is cleaned up exactly when
   * its connection is torn down.
   */
  onlineHandler?: () => void;
  /**
   * Retries the first WebSocket handshake when it failed (the document was
   * opened offline). Stopped once a socket is up or the connection closes.
   */
  initialConnectRetry?: ReconnectScheduler;
  /**
   * Set when `ydoc` and `provider` belong to someone else, as a worldbuilding
   * element's do when one of its prose tabs is open. Closing the connection
   * then calls this instead of tearing them down.
   */
  detach?: () => void;
  /**
   * The editors that show this document: a tab's and, in zen mode, the one
   * over it. The document closes when the last of them has left.
   */
  editors?: Set<Editor>;
}

/** A document whose local copy is still being read. */
interface OpeningDocument {
  /** Who waits for it. It isn't opened when all of them have left. */
  editors: Set<Editor>;
  connection: Promise<DocumentConnection | null>;
}

/**
 * Represents a ProseMirror JSON node for conversion to XML.
 */
interface ProseMirrorMark {
  type: string;
  attrs?: Record<string, unknown>;
}

interface ProseMirrorNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: ProseMirrorMark[];
  content?: ProseMirrorNode[];
}

/**
 * Manages Yjs document connections for collaborative editing
 *
 * Handles WebSocket connections, IndexedDB persistence, and ProseMirror integration
 * for real-time collaborative document editing. Maintains connections to multiple
 * documents and provides synchronization status updates.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentService {
  private readonly documentsService = inject(DocumentsService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly setupService = inject(SetupService);
  private readonly ngZone = inject(NgZone);
  private readonly injector = inject(Injector);
  private readonly systemConfigService = inject(SystemConfigService);
  private readonly projectStateService = inject(ProjectStateService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly elementRefService = inject(ElementRefService);
  private readonly conversationService = inject(ConversationService);
  private readonly storyHost = inject(StoryEditorService);
  private readonly appearance = inject(AppearanceService);
  private readonly findInDocumentService = inject(FindInDocumentService);
  private readonly insertImageService = inject(InsertImageService);
  private readonly insertLinkService = inject(InsertLinkService);
  private readonly logger = inject(LoggerService);
  private readonly userService = inject(UnifiedUserService);
  private readonly storageContext = inject(StorageContextService);
  private readonly versionCompatibility = inject(VersionCompatibilityService);
  private readonly commentService = inject(CommentService);
  private readonly autoReviewApi = inject(AutoReviewApiService);
  private readonly presenceService = inject(PresenceService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly worldbuildingService = inject(WorldbuildingService);

  /** @internal Wrapped for testability — esbuild inlines local modules, so vi.mock can't intercept them */
  private createAuthWsProvider = createAuthenticatedWebsocketProvider; // NOSONAR - writable for test overrides
  /** @internal */
  private setupWsReauth = setupReauthentication; // NOSONAR - writable for test overrides

  private readonly connections: Map<string, DocumentConnection> = new Map();
  private readonly openingDocuments = new Map<string, OpeningDocument>();
  private readonly publicDocumentLoads = new Map<string, Promise<Y.Doc>>();

  private readonly unsyncedChanges = new Map<string, boolean>();
  private readonly liveDocs = inject(LiveDocumentRegistryService);

  /**
   * Emits the document ID whenever a document receives a local edit. Owned by
   * LiveDocumentRegistryService so consumers that only need the edit stream
   * (Cloud Sync, auto-snapshots) do not have to depend on this service — and
   * therefore on the whole ProseMirror editor stack.
   */
  get localEdit$(): Subject<string> {
    return this.liveDocs.localEdit$;
  }

  /**
   * The live Y.Doc for a document that currently has an open connection, or
   * null. Delegates to LiveDocumentRegistryService; see there.
   */
  getConnectedYDoc(documentId: string): Y.Doc | null {
    return this.liveDocs.getConnectedYDoc(documentId);
  }
  /** Reactive sync status signals per document */
  private readonly syncStatusSignals = new Map<
    string,
    WritableSignal<DocumentSyncState>
  >();
  /** Reactive word count signals per document */
  private readonly wordCountSignals = new Map<string, WritableSignal<number>>();
  /** Track reconnect timeouts to cancel them on disconnect */
  private readonly reconnectTimeouts = new Map<string, number>();

  constructor() {}

  /**
   * Guard against creating empty documents for unsynced remote content.
   *
   * In server mode, if a document doesn't exist in IndexedDB and wasn't created
   * locally during this session, we refuse to create it. This prevents the
   * "empty doc conflicts with server content" problem that occurs when:
   * 1. Server is down
   * 2. User opens a document that hasn't synced yet
   * 3. An empty Y.Doc is created and persisted to IndexedDB
   * 4. Server comes back, but now local empty doc conflicts with server content
   *
   * @param documentId - The full document ID (username:slug:elementId)
   * @throws Error if the document is unavailable and should not be created
   */
  private async guardAgainstEmptyDocumentCreation(
    documentId: string
  ): Promise<void> {
    if (await this.isKnownHere(documentId)) return;

    // Document doesn't exist locally and wasn't created locally
    // Refuse to create it to prevent conflicts with server content
    this.logger.warn(
      'DocumentService',
      `Blocking creation of empty document ${documentId} - ` +
        `document not synced and not locally created. ` +
        `Use the Sync Project button to download it first.`
    );
    throw new Error(
      `Document unavailable: "${documentId}" has not been synced to this device yet. ` +
        `Please sync the project first.`
    );
  }

  /**
   * Whether an empty document `documentId` really is empty: false when its
   * text is on the server and has not been fetched to this device.
   */
  async isKnownHere(documentId: string): Promise<boolean> {
    if (this.publicContext.active()) return true;
    // Without a server there is nowhere else the text could be.
    if (this.setupService.getMode() !== 'server') return true;

    const elementId = documentId.split(':').at(-1);
    if (!elementId) return true;
    // Created in this session, so there is nothing to fetch.
    if (this.projectStateService.isLocallyCreatedElement(elementId)) {
      return true;
    }
    return await this.liveDocs.hasLocalContent(documentId);
  }

  /**
   * IndexedDB name of a prose document's local copy: the document id under
   * the profile's storage prefix (the active profile unless `configId` is
   * given). Only the local database is scoped; the WebSocket document id
   * stays the bare `username:slug:elementId`.
   */
  private localDbName(documentId: string, configId?: string): string {
    const prefix = configId
      ? this.storageContext.getPrefixForConfig(configId)
      : this.storageContext.getPrefix();
    return `${prefix}${documentId}`;
  }

  /**
   * Check if a Yjs document has content in IndexedDB without creating it.
   *
   * Uses the abort-on-upgrade technique: if the database doesn't exist,
   * the onupgradeneeded event fires and we immediately abort the transaction.
   * This prevents creating an empty database shell.
   *
   * A database with object stores but no persisted Yjs updates (a "schema shell")
   * is treated as empty. We check the y-indexeddb `updates` store for actual records.
   *
   * @param documentId - The document ID to check
   * @returns True if the document exists and has persisted Yjs update records
   */
  /**
   * Whether a document has persisted content available locally (open
   * connection or Yjs updates in IndexedDB). Delegates to
   * LiveDocumentRegistryService; see there.
   *
   * To be asked before a document's database is opened to read it. Opening one
   * that isn't there creates it, with a record of an empty document, and from
   * then on a chapter that never reached this device would count as here.
   */
  hasLocalContent(documentId: string): Promise<boolean> {
    return this.liveDocs.hasLocalContent(documentId);
  }

  /**
   * Digest of a document's local Yjs state (see {@link yjsStateDigest}), read
   * headlessly from IndexedDB (no WebSocket, no editor).
   *
   * This is the client half of the bulk-sync fast path: a document can be
   * skipped only when its server revision is unchanged AND this digest still
   * matches the one captured at the last sync — the digest is the cheap,
   * local proof that this device has no unsynced edits.
   *
   * Never rejects: any IndexedDB failure (opening, loading or closing) returns
   * `null`, which callers treat as "must sync".
   */
  async getLocalStateDigest(documentId: string): Promise<string | null> {
    const ydoc = new Y.Doc();
    let provider: IndexeddbPersistence | null = null;
    try {
      provider = new IndexeddbPersistence(this.localDbName(documentId), ydoc);
      await provider.whenSynced;
      return yjsStateDigest(ydoc);
    } catch (error) {
      this.logger.warn(
        'DocumentService',
        `Could not compute local state digest for ${documentId}`,
        error
      );
      return null;
    } finally {
      try {
        await provider?.destroy();
      } catch (error) {
        this.logger.warn(
          'DocumentService',
          `Could not close local store for ${documentId}`,
          error
        );
      }
      ydoc.destroy();
    }
  }

  /**
   * Gets reactive sync status signal for a document
   */
  getSyncStatusSignal(documentId: string): Signal<DocumentSyncState> {
    this.initializeSyncStatus(documentId);
    return this.syncStatusSignals.get(documentId)!;
  }

  /**
   * Initializes sync status for a document without setting up full collaboration
   * This is used to ensure sync indicators appear in the tab interface
   */
  initializeSyncStatus(documentId: string): void {
    if (!this.syncStatusSignals.has(documentId)) {
      this.logger.debug(
        'DocumentService',
        `Explicitly initializing sync status for ${documentId}`
      );
      this.syncStatusSignals.set(documentId, signal(DocumentSyncState.Local));
    }
  }

  /**
   * Checks if a document has unsynced changes
   * @param documentId - The document ID to check
   * @returns True if there are changes that haven't been synced to the server
   */
  hasUnsyncedChanges(documentId: string): boolean {
    return this.unsyncedChanges.get(documentId) || false;
  }

  /**
   * Gets reactive word count signal for a document
   */
  getWordCountSignal(documentId: string): Signal<number> {
    if (!this.wordCountSignals.has(documentId)) {
      this.wordCountSignals.set(documentId, signal(0));
    }
    return this.wordCountSignals.get(documentId)!;
  }

  /**
   * Updates the word count for a document
   * @param documentId - The document ID
   * @param count - New word count
   */
  updateWordCount(documentId: string, count: number): void {
    this.ngZone.run(() => {
      if (this.wordCountSignals.has(documentId)) {
        this.wordCountSignals.get(documentId)!.set(count);
      } else {
        this.wordCountSignals.set(documentId, signal(count));
      }
    });
  }

  /**
   * Exports the content of a document
   * @param documentId - The document ID to export
   * @returns Observable<unknown> that emits the document content
   */
  exportDocument(documentId: string): Observable<unknown> {
    const connection = this.connections.get(documentId);
    if (!connection) {
      throw new Error(`No connection found for document ${documentId}`);
    }
    return new Observable(observer => {
      observer.next(connection.type.toJSON());
      observer.complete();
    });
  }

  /**
   * Gets the Yjs document instance for a document.
   *
   * Returns the active connection's ydoc if connected, or creates a temporary
   * one from IndexedDB for snapshot purposes.
   *
   * @param documentId - The document ID
   * @returns The Yjs document or null if not found
   */
  async getYDoc(documentId: string): Promise<Y.Doc | null> {
    if (this.publicContext.active()) return this.getPublicDocument(documentId);
    // First try: Active connection
    const connection = this.connections.get(documentId);
    if (connection) {
      return connection.ydoc;
    }

    // Second try: Load from IndexedDB (for snapshots of non-active documents)
    this.logger.debug(
      'DocumentService',
      `Loading Yjs doc from IndexedDB for snapshot: ${documentId}`
    );
    if (!(await this.hasLocalContent(documentId))) return null;

    const ydoc = new Y.Doc();
    const provider = new IndexeddbPersistence(
      this.localDbName(documentId),
      ydoc
    );

    try {
      await provider.whenSynced;

      // Check if we actually have content
      const prosemirror = ydoc.getXmlFragment('prosemirror');
      if (prosemirror.length === 0) {
        this.logger.debug(
          'DocumentService',
          `No content found in IndexedDB for ${documentId}`
        );
        await provider.destroy();
        ydoc.destroy();
        return null;
      }

      // Note: We return the ydoc here - caller is responsible for cleanup
      // The provider is attached to the ydoc, so destroying ydoc will cleanup
      return ydoc;
    } catch (error) {
      this.logger.warn(
        'DocumentService',
        `Error loading Yjs doc from IndexedDB: ${documentId}`,
        error
      );
      try {
        await provider.destroy();
        ydoc.destroy();
      } catch {
        // Ignore cleanup errors
      }
      return null;
    }
  }

  /**
   * The token a document socket authenticates with: `public-view` while
   * browsing a public project, otherwise the session for `url`'s server
   * (null when that is not the active profile's server).
   */
  private socketAuthToken(url: string): string | null {
    return this.publicContext.active()
      ? 'public-view'
      : this.authTokenService.getTokenForUrl(url);
  }

  /** A version mismatch blocks sync; public browsing only ever reads. */
  private syncBlockedByVersion(): boolean {
    return (
      !this.publicContext.active() && this.versionCompatibility.syncBlocked()
    );
  }

  /** Profile-scoped IndexedDB copy; none while browsing a public project. */
  private openLocalPersistence(
    documentId: string,
    ydoc: Y.Doc
  ): IndexeddbPersistence | null {
    if (this.publicContext.active()) return null;
    return new IndexeddbPersistence(this.localDbName(documentId), ydoc);
  }

  /** Cross-window sync; none while browsing a public project. */
  private openBroadcast(
    documentId: string,
    ydoc: Y.Doc
  ): BroadcastSyncProvider | null {
    if (this.publicContext.active()) return null;
    return new BroadcastSyncProvider(this.localDbName(documentId), ydoc);
  }

  /** Open prose or conversation data without touching IndexedDB or cross-tab sync. */
  private getPublicDocument(documentId: string): Promise<Y.Doc> {
    const pending = this.publicDocumentLoads.get(documentId);
    if (pending) return pending;
    const load = this.loadPublicDocument(documentId).finally(() => {
      if (this.publicDocumentLoads.get(documentId) === load) {
        this.publicDocumentLoads.delete(documentId);
      }
    });
    this.publicDocumentLoads.set(documentId, load);
    return load;
  }

  /** Deduplicated transient load; never returns an empty pre-sync document. */
  private async loadPublicDocument(documentId: string): Promise<Y.Doc> {
    const existing = this.connections.get(documentId);
    if (existing) {
      if (existing.indexeddbProvider)
        throw new Error('Cannot reuse a private document in public view');
      if (existing.provider) await waitForWebSocketSync(existing.provider);
      return existing.ydoc;
    }
    const ydoc = new Y.Doc();
    const connection: DocumentConnection = {
      ydoc,
      provider: null,
      type: ydoc.getXmlFragment('prosemirror'),
      indexeddbProvider: null,
      broadcastProvider: null,
    };
    this.connections.set(documentId, connection);
    try {
      const wsUrl = `${this.setupService.getWebSocketUrl()}/api/v1/ws/yjs?documentId=${encodeURIComponent(documentId)}`;
      const provider = await this.createAuthWsProvider(
        wsUrl,
        '',
        ydoc,
        'public-view',
        {}
      );
      if (this.connections.get(documentId) !== connection) {
        provider.destroy();
        ydoc.destroy();
        throw new Error('Public document was closed while connecting');
      }
      connection.provider = provider;
      this.setupWsReauth(
        provider,
        () => 'public-view',
        error => {
          this.logger.error(
            'DocumentService',
            'Public document access denied',
            error
          );
          this.updateSyncStatus(documentId, DocumentSyncState.Unavailable);
        }
      );
      await waitForWebSocketSync(provider);
      if (this.connections.get(documentId) !== connection) {
        throw new Error('Public document was closed while syncing');
      }
      this.liveDocs.register(documentId, ydoc);
      return ydoc;
    } catch (error) {
      if (this.connections.get(documentId) === connection) {
        this.connections.delete(documentId);
      }
      connection.provider?.destroy();
      ydoc.destroy();
      throw error;
    }
  }

  /**
   * Gets all active document connections.
   *
   * Returns an array of connections that have active WebSocket providers.
   *
   * @returns Array of active document connections with their providers
   */
  getActiveConnections(): DocumentConnection[] {
    return Array.from(this.connections.values()).filter(
      conn => conn.provider !== null
    );
  }

  /**
   * Gets the IDs of all currently connected documents.
   *
   * @returns Array of full document IDs (username:slug:elementId)
   */
  getConnectedDocumentIds(): string[] {
    return Array.from(this.connections.keys());
  }

  /**
   * Gets document content as ProseMirror-compatible JSON.
   *
   * This is the single abstraction point for retrieving document content.
   * It handles both connected documents (via active Yjs connection) and
   * offline documents (via IndexedDB persistence).
   *
   * Use this method instead of directly accessing Yjs or IndexedDB.
   *
   * @param documentId - The full document ID (username:slug:elementId), or
   *   `proseTabDocumentId` for a prose tab of a worldbuilding element
   * @returns Promise resolving to the document content as JSON, or null if not found
   */
  async getDocumentContent(documentId: string): Promise<unknown> {
    const address = parseProseAddress(documentId);
    if (address.tabKey !== null) {
      const { connection } = await this.openProseTab(address);
      return yXmlFragmentToProsemirrorJSON(connection.type)?.['content'] ?? []; // NOSONAR
    }
    if (this.publicContext.active())
      return this.loadContentFromIndexedDB(documentId);
    // First try: Active connection
    const connection = this.connections.get(documentId);
    if (connection) {
      this.logger.debug(
        'DocumentService',
        `Getting content from active connection: ${documentId}`
      );
      // Use y-prosemirror to convert XmlFragment to ProseMirror JSON format
      const json = yXmlFragmentToProsemirrorJSON(connection.type); // NOSONAR
      return json?.['content'] ?? [];
    }

    // Second try: Load from IndexedDB
    this.logger.debug(
      'DocumentService',
      `Loading content from IndexedDB: ${documentId}`
    );
    return await this.loadContentFromIndexedDB(documentId);
  }

  /**
   * Loads document content directly from IndexedDB.
   *
   * Creates a temporary Yjs document and IndexedDB provider to read
   * the persisted content, then immediately cleans up.
   *
   * @param documentId - The full document ID
   * @returns Promise resolving to the document content, or null if empty/not found
   */
  private async loadContentFromIndexedDB(documentId: string): Promise<unknown> {
    if (this.publicContext.active()) {
      const doc = await this.getPublicDocument(documentId);
      return (
        yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('prosemirror'))?.[
          'content'
        ] ?? []
      );
    }
    if (!(await this.hasLocalContent(documentId))) return null;

    const ydoc = new Y.Doc();
    const provider = new IndexeddbPersistence(
      this.localDbName(documentId),
      ydoc
    );

    try {
      await provider.whenSynced;

      // First check for imported content (from project import)
      const importedContentMap = ydoc.getMap<unknown>('importedContent');
      const importedContent = importedContentMap.get('content');
      if (importedContent) {
        this.logger.debug(
          'DocumentService',
          `Found imported content for ${documentId}, returning it`
        );
        return importedContent;
      }

      // Otherwise load from prosemirror XmlFragment
      const fragment = ydoc.getXmlFragment('prosemirror');

      if (fragment.length === 0) {
        this.logger.debug(
          'DocumentService',
          `Document ${documentId} has no content in IndexedDB`
        );
        return null;
      }

      // Use y-prosemirror to convert XmlFragment to ProseMirror JSON format
      const json = yXmlFragmentToProsemirrorJSON(fragment); // NOSONAR
      const content = (json?.['content'] ?? []) as unknown[];
      this.logger.debug(
        'DocumentService',
        `Loaded content from IndexedDB: ${documentId}`
      );
      return content;
    } finally {
      // Clean up temporary resources
      try {
        await provider.destroy();
        ydoc.destroy();
      } catch (error) {
        this.logger.warn(
          'DocumentService',
          `Error cleaning up temp IndexedDB provider for ${documentId}`,
          error
        );
      }
    }
  }

  /**
   * Imports content into a document, replacing existing content.
   * This will propagate changes to all connected users and update IndexedDB.
   * @param documentId - The document ID to import into
   * @param content - The content to import, as a JSON string
   */
  importDocument(documentId: string, content: string): void {
    const connection = this.connections.get(documentId);
    if (!connection) {
      throw new Error(`No connection found for document ${documentId}`);
    }

    this.importXmlString(connection.ydoc, connection.type, content);
  }

  /**
   * Import XML content into a Yjs XmlFragment.
   *
   * This properly handles nested elements and attributes, including
   * inline nodes like elementRef. Uses forward CRDT operations to ensure
   * proper propagation through Yjs to all clients.
   */
  importXmlString(ydoc: Y.Doc, fragment: Y.XmlFragment, xmlString: string) {
    // The shared parser keeps formatting (<strong>, <em>, <a>, …) as marks on
    // the text, which is how y-prosemirror stores it, and replaces the
    // fragment's content in one transaction.
    applyXmlToFragment(ydoc, fragment, xmlString);
  }

  /**
   * Converts ProseMirror JSON content to an XML string for import.
   *
   * This is used when importing project archives - the content is stored
   * as ProseMirror JSON, and we need to convert it to XML to apply it
   * to the Yjs XmlFragment using forward CRDT operations.
   *
   * @param content - ProseMirror JSON content (the content array or full doc)
   * @returns XML string representation, or null if content is empty/invalid
   */
  private prosemirrorJsonToXml(content: unknown): string | null {
    if (!content) return null;

    // Handle both full doc format { type: 'doc', content: [...] } and just content array
    const contentArray = Array.isArray(content)
      ? content
      : (content as { content?: unknown[] }).content;

    if (
      !contentArray ||
      !Array.isArray(contentArray) ||
      contentArray.length === 0
    ) {
      return null;
    }

    const parts: string[] = [];
    for (const node of contentArray) {
      parts.push(this.prosemirrorNodeToXml(node as ProseMirrorNode));
    }
    return parts.join('');
  }

  /** Serialize objects as JSON, primitives as strings. */
  private serializeXmlAttrValue(value: unknown): string {
    if (typeof value === 'object') return JSON.stringify(value);
    if (typeof value === 'string') return value;
    if (typeof value === 'symbol') return value.toString();
    return `${value as number | boolean | bigint}`;
  }

  /**
   * Recursively converts a ProseMirror node to XML.
   */
  private prosemirrorNodeToXml(node: ProseMirrorNode): string {
    if (!node || typeof node !== 'object') return '';

    // Text node
    if (node.type === 'text' && typeof node.text === 'string') {
      // Escape XML special characters, then wrap in the text's formatting
      return this.wrapInMarks(this.escapeXml(node.text), node.marks);
    }

    // Element node
    const tagName = node.type || 'paragraph';
    const attrs: Record<string, unknown> = node.attrs || {};

    // Build attribute string
    const attrParts: string[] = [];
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== null && value !== undefined) {
        const strValue = this.serializeXmlAttrValue(value);
        attrParts.push(`${key}="${this.escapeXml(strValue)}"`);
      }
    }
    const attrStr = attrParts.length > 0 ? ' ' + attrParts.join(' ') : '';

    // Build children
    const children = node.content || [];
    if (children.length === 0) {
      return `<${tagName}${attrStr}/>`;
    }

    const childXml = children
      .map(child => this.prosemirrorNodeToXml(child))
      .join('');
    return `<${tagName}${attrStr}>${childXml}</${tagName}>`;
  }

  /**
   * Wraps serialized text in tags for its marks (first mark outermost), in
   * the form the shared XML importer reads back as formatting: `<strong>`,
   * `<em>`, `<a href>`, and `<span data-mark>` for marks with no HTML tag.
   * Legacy names (`bold`, `italic`) are valid tags there and read as
   * strong and em.
   */
  private wrapInMarks(xml: string, marks?: ProseMirrorMark[]): string {
    let result = xml;
    for (const mark of [...(marks ?? [])].reverse()) {
      const tag =
        MARK_TO_TAG[mark.type] ?? (mark.type in TAG_TO_MARK ? mark.type : null);
      const attrs = Object.entries(mark.attrs ?? {}).filter(
        ([, value]) => value !== null && value !== undefined
      );
      if (tag === 'a') {
        const linkAttrs = LINK_ATTR_NAMES.flatMap(name => {
          const value = mark.attrs?.[name];
          return value === null || value === undefined
            ? []
            : [
                ` ${name}="${escapeXmlAttr(this.serializeXmlAttrValue(value))}"`,
              ];
        });
        result = `<a${linkAttrs.join('')}>${result}</a>`;
      } else if (tag) {
        result = `<${tag}>${result}</${tag}>`;
      } else {
        const markAttrs = attrs.map(
          ([key, value]) =>
            ` ${key}="${escapeXmlAttr(this.serializeXmlAttrValue(value))}"`
        );
        result = `<span data-mark="${escapeXmlAttr(mark.type)}"${markAttrs.join('')}>${result}</span>`;
      }
    }
    return result;
  }

  /**
   * Escapes special XML characters.
   */
  private escapeXml(text: string): string {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }

  /**
   * Opens a document as HTML in a new browser tab
   *
   * Uses the API endpoint that directly returns the HTML representation
   * of the document, instead of generating HTML client-side.
   *
   * @param username - The username of the document owner
   * @param projectSlug - The project slug
   * @param documentId - The document ID to render as HTML
   */
  openDocumentAsHtml(
    username: string,
    projectSlug: string,
    documentId: string
  ): void {
    // Extract ID parts if we have a full ID (docName:username:projectSlug)
    let docName = documentId;
    if (documentId.includes(':')) {
      const parts = documentId.split(':');
      if (parts.length === 3) {
        username = parts[0];
        projectSlug = parts[1];
        docName = parts[2];
      }
    }
    this.documentsService
      .renderDocumentAsHtml(username, projectSlug, docName)
      .subscribe({
        next: (response: string) => {
          const blob = new Blob([response], { type: 'text/html' });
          const url = URL.createObjectURL(blob);
          globalThis.open(url, '_blank');
        },
      });
  }

  /**
   * Sets up collaborative editing for a document
   * @param editor - The editor instance to enable collaboration on
   * @param documentId - Unique identifier for the document
   * @returns Promise that resolves when collaboration is set up
   * @throws Error if the document is unavailable (server mode, not locally created, no IndexedDB content)
   */
  async setupCollaboration(editor: Editor, documentId: string): Promise<void> {
    this.logger.debug(
      'DocumentService',
      'setupCollaboration called for:',
      documentId
    );

    // Validate documentId format (must be username:slug:docId)
    if (!documentId || documentId === 'invalid' || !documentId.includes(':')) {
      this.logger.error(
        'DocumentService',
        `Invalid documentId format: "${documentId}" - must be username:slug:docId`
      );
      throw new Error(`Invalid documentId format: ${documentId}`);
    }

    const parts = documentId.split(':');
    if (parts.length !== 3 || parts.some(part => !part.trim())) {
      this.logger.error(
        'DocumentService',
        `Invalid documentId parts: "${documentId}" - each part must be non-empty`
      );
      throw new Error(`Invalid documentId: ${documentId}`);
    }

    // Check if editor is properly initialized
    if (!editor?.view) {
      throw new Error('Editor Yjs not properly initialized');
    }

    const address = parseProseAddress(documentId);
    if (address.tabKey !== null) {
      await this.setupProseTab(editor, documentId, address);
      return;
    }

    // The document may be open already, or being opened, in another editor
    // (e.g. the zen-mode overlay over the document tab). Every editor binds to
    // the same Yjs type: with one of its own it would render an empty document,
    // or save and send every change a second time.
    const connection =
      this.connections.get(documentId) ??
      (await this.waitForConnection(documentId, editor));
    if (!connection || editor.view.isDestroyed) return;

    // If the editor already has the y-sync plugin, don't re-add plugins
    if (this.hasSyncPlugin(editor)) {
      this.logger.info(
        'DocumentService',
        `Collaboration already set up for ${documentId}, skipping plugin setup`
      );
      return;
    }
    this.bindEditor(editor, documentId, connection);
  }

  /**
   * Have a document opened for an editor, together with every other editor
   * that asks for it meanwhile. Null when they have all left again.
   */
  private waitForConnection(
    documentId: string,
    editor: Editor
  ): Promise<DocumentConnection | null> {
    let opening = this.openingDocuments.get(documentId);
    if (!opening) {
      const editors = new Set<Editor>();
      opening = {
        editors,
        connection: this.openConnection(documentId, editors).finally(() => {
          if (this.openingDocuments.get(documentId)?.editors === editors) {
            this.openingDocuments.delete(documentId);
          }
        }),
      };
      this.openingDocuments.set(documentId, opening);
    }
    opening.editors.add(editor);
    return opening.connection;
  }

  /**
   * Load a document's local copy and keep it open and in sync. `editors` are
   * waiting for it; once all of them have left, nothing would close it again,
   * so then it isn't opened.
   */
  private async openConnection(
    documentId: string,
    editors: Set<Editor>
  ): Promise<DocumentConnection | null> {
    // Guard: Prevent creating empty documents for unsynced remote content.
    // In server mode, if the document doesn't exist in IndexedDB and wasn't
    // created locally, refuse to create it. This prevents the "empty doc
    // conflicts with server content" problem when the server was down.
    await this.guardAgainstEmptyDocumentCreation(documentId);
    if (editors.size === 0) return null;

    // Ensure sync status signal exists before updates
    this.initializeSyncStatus(documentId);

    const ydoc = new Y.Doc();
    const type = ydoc.getXmlFragment('prosemirror');
    // Initialize IndexedDB provider first. The local database is
    // profile-scoped; the WebSocket document id stays unprefixed.
    const indexeddbProvider = this.openLocalPersistence(documentId, ydoc);
    this.logger.debug('DocumentService', 'Waiting for IndexedDB sync...');

    // Set state to Offline while waiting for IndexedDB
    this.updateSyncStatus(documentId, DocumentSyncState.Local);

    // Wait for initial IndexedDB sync
    await indexeddbProvider?.whenSynced;
    this.logger.debug('DocumentService', 'IndexedDB sync complete');
    if (editors.size === 0) {
      await indexeddbProvider?.destroy();
      ydoc.destroy();
      return null;
    }

    this.applyImportedContent(ydoc, type, documentId);

    // Try to setup WebSocket provider if URL is available
    const websocketUrl = this.setupService.getWebSocketUrl();

    // Cross-window sync. Created after the IndexedDB load so the handshake
    // offers peers the persisted state rather than an empty document.
    // Scoped like the database, so a tab on another profile with the same
    // username:slug never exchanges edits with this one.
    const broadcastProvider = this.openBroadcast(documentId, ydoc);

    // CRITICAL: Create connection and store it BEFORE awaiting WebSocket
    // This allows us to add Yjs plugins immediately so content appears
    // WebSocket connection happens in background (non-blocking)
    const connection: DocumentConnection = {
      ydoc,
      provider: null,
      type,
      indexeddbProvider,
      broadcastProvider,
    };
    this.connections.set(documentId, connection);
    this.liveDocs.register(documentId, ydoc);

    // Track local edits for auto-snapshots (works in both local and connected modes)
    const idbProvider = indexeddbProvider;
    ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
      // Skip updates that come from IndexedDB (loading persisted state),
      // from the WebSocket provider (remote edits), or from another window
      // of this browser (that window already counted the edit as its own —
      // counting it again would snapshot and re-upload the same change),
      // or from Cloud Sync (another device's edit, already in the cloud).
      // Everything else is a local edit (ProseMirror, programmatic, etc.)
      if (
        !this.publicContext.active() &&
        origin !== idbProvider &&
        origin !== connection.provider &&
        origin !== broadcastProvider &&
        origin !== CLOUD_SYNC_ORIGIN
      ) {
        this.localEdit$.next(documentId);
      }
    });

    // Start WebSocket connection in BACKGROUND (fire-and-forget, non-blocking)
    // The editors show the content right away, without waiting for it
    void this.connectWebSocketInBackground(
      websocketUrl,
      documentId,
      ydoc,
      connection
    );
    return connection;
  }

  /**
   * Show an open document in an editor. Presence follows as soon as the
   * server is connected.
   */
  private bindEditor(
    editor: Editor,
    documentId: string,
    connection: DocumentConnection
  ): void {
    connection.editors ??= new Set();
    connection.editors.add(editor);
    this.addCorePluginsToEditor(editor, documentId, connection);
    if (connection.provider) {
      this.addPresencePluginToEditor(
        editor,
        documentId,
        connection.ydoc,
        connection.type
      );
    }
  }

  /** Whether an editor is already bound to a Yjs document. */
  private hasSyncPlugin(editor: Editor): boolean {
    return editor.view.state.plugins.some(p => {
      const key = p.spec?.key;
      if (!key) return false;
      if (typeof key === 'string') return key === 'y-sync$';
      // PluginKey - check the key property name via string representation
      return 'key' in key && (key as { key: string }).key === 'y-sync$';
    });
  }

  /**
   * Bind an editor to a prose tab of a worldbuilding element. The text lives in
   * the element's own document, beside its fields, so the element's connection
   * is used: WorldbuildingService stores it, syncs it and reports its edits.
   */
  private async setupProseTab(
    editor: Editor,
    documentId: string,
    address: ProseAddress
  ): Promise<void> {
    this.initializeSyncStatus(documentId);
    const { connection, onProvider } = await this.openProseTab(address);
    // The tab can close while the element's document is still loading.
    if (editor.view.isDestroyed) return;

    this.connections.get(documentId)?.detach?.();
    this.connections.set(documentId, connection);
    this.addCorePluginsToEditor(editor, documentId, connection);

    const useProvider = (provider: WebsocketProvider) => {
      connection.provider = provider;
      connection.detach = this.followSocketStatus(documentId, provider);
      this.addPresencePluginToEditor(
        editor,
        documentId,
        connection.ydoc,
        connection.type
      );
    };
    if (connection.provider) {
      useProvider(connection.provider);
    } else {
      this.updateSyncStatus(documentId, DocumentSyncState.Local);
      connection.detach = onProvider(useProvider);
    }
  }

  private async openProseTab(address: ProseAddress): Promise<{
    connection: DocumentConnection;
    onProvider: OpenElementDocument['onProvider'];
  }> {
    const [username, slug, elementId] = address.documentId.split(':');
    const element = await this.worldbuildingService.openElementDocument(
      elementId,
      username,
      slug
    );
    if (!element) {
      throw new Error(`Document unavailable: "${address.documentId}"`);
    }
    return {
      connection: {
        ydoc: element.ydoc,
        provider: element.provider,
        type: element.ydoc.getXmlFragment(proseFragmentName(address)),
        indexeddbProvider: null,
        broadcastProvider: null,
        // Marks the document as not ours to destroy, from the start: binding
        // the editor can fail before there is a socket to stop following.
        detach: () => undefined,
      },
      onProvider: element.onProvider,
    };
  }

  /**
   * Report a socket someone else owns as this document's sync status. Returns
   * a function that stops doing so.
   */
  private followSocketStatus(
    documentId: string,
    provider: WebsocketProvider
  ): () => void {
    const onStatus = ({ status }: { status: string }) =>
      this.updateSyncStatus(documentId, syncStateForStatus(status, 0));
    onStatus({
      status: provider.wsconnected ? 'connected' : 'disconnected',
    });
    provider.on('status', onStatus);
    return () => provider.off('status', onStatus);
  }

  /**
   * Adds core ProseMirror plugins to the editor immediately after IndexedDB sync.
   * This makes document content appear right away without waiting for WebSocket.
   * Cursor plugin is NOT added here - it will be added later when WebSocket connects.
   */
  private addCorePluginsToEditor(
    editor: Editor,
    documentId: string,
    connection: DocumentConnection
  ): void {
    const view = editor.view;
    if (!view?.dom || !connection.type) {
      this.logger.error(
        'DocumentService',
        'Cannot add plugins - editor view, DOM, or Yjs type not initialized'
      );
      return;
    }

    // Build core plugins - presence is added later once the live editor is connected.
    // ySyncPlugin is typed as `any` by y-prosemirror, so narrow it here.
    const plugins: Plugin[] = [
      ySyncPlugin(connection.type) as Plugin,
      yUndoPlugin() as Plugin,
    ];

    // Note: presence is NOT added here - it will be added dynamically when
    // WebSocket connects via addPresencePluginToEditor.

    // Add keyboard shortcuts plugin for formatting commands
    const keyboardShortcutsPlugin = createKeyboardShortcutsPlugin(
      view.state.schema,
      {
        // Trigger the insert link dialog (Ctrl/Cmd + K)
        onInsertLink: () => {
          this.insertLinkService.trigger();
        },
        // Find in document shortcut (Ctrl/Cmd + F)
        onOpenFind: () => {
          this.findInDocumentService.open();
        },
        // Insert image shortcut (Ctrl/Cmd + Shift + I)
        onInsertImage: () => {
          this.insertImageService.trigger();
        },
        // Add comment shortcut (Ctrl/Cmd + Alt + M)
        onAddComment: () => {
          this.commentService.addCommentTrigger.update(c => c + 1);
        },
      }
    );
    // Formatting shortcuts, find in document (search highlighting), and zen
    // mode's typewriter scrolling and focus mode, off until the editor
    // switches them on (setWritingModes).
    plugins.push(
      keyboardShortcutsPlugin,
      createFindPlugin(),
      createWritingModesPlugin()
    );

    // Add the element reference plugin for @ mentions
    const elementRefPlugin = createElementRefPlugin({
      onOpen: (position: { x: number; y: number }, query: string) => {
        this.elementRefService.openPopup(position, query);
      },
      onClose: () => {
        this.elementRefService.closePopup();
      },
      onQueryChange: (query: string) => {
        this.elementRefService.setSearchQuery(query);
      },
      onRefClick: event => {
        this.elementRefService.handleRefClick(event);
      },
      onRefHover: data => {
        this.elementRefService.showTooltip(data);
      },
      onRefHoverEnd: () => {
        this.elementRefService.hideTooltip();
      },
    });
    plugins.push(elementRefPlugin);

    // Store editor view in ElementRefService for context menu operations
    this.elementRefService.setEditorView(view);

    // Add image paste plugin for saving pasted images to media library
    const imagePastePlugin = createImagePastePlugin({
      saveImage: async (blob: Blob, _mimeType: string) => {
        const projectKey = this.getProjectKey();
        if (!projectKey) {
          throw new Error('No project key available for saving image');
        }
        const mediaId = generateMediaId();
        await this.localStorage.saveMedia(projectKey, mediaId, blob);
        this.logger.debug(
          'DocumentService',
          `Saved pasted image as ${mediaId} in ${projectKey}`
        );
        return mediaId;
      },
      getImageUrl: async (mediaId: string) => {
        const projectKey = this.getProjectKey();
        if (!projectKey) return null;
        return await this.localStorage.getMediaUrl(projectKey, mediaId);
      },
      getProjectKey: () => this.getProjectKey(),
      onPasteTooLarge: (byteLength: number) => {
        const kb = Math.round(byteLength / 1024);
        const maxKb = Math.round(MAX_PASTE_BYTES / 1024);
        this.snackBar.open(
          `Paste too large (${kb} KB). Maximum is ${maxKb} KB per paste. ` +
            `Split into smaller chunks or insert as a file.`,
          'Dismiss',
          { duration: 6000 }
        );
      },
    });
    plugins.push(imagePastePlugin, createPasteColorPlugin());

    // Add word count tracking plugin
    const wordCountPlugin = new Plugin({
      view: () => ({
        update: (updateView, prevState) => {
          const doc = updateView.state.doc;
          if (!doc || typeof doc.textBetween !== 'function') return;
          const prevDoc = prevState.doc;
          if (prevDoc && doc !== prevDoc) {
            const count = countDocumentWords(doc);
            this.logger.debug(
              'DocumentService',
              `word count updated: ${count} for ${documentId}`
            );
            this.updateWordCount(documentId, count);
          }
        },
      }),
    });
    plugins.push(wordCountPlugin);

    // Add comment plugin for click-to-open comment threads
    const commentPlugin = createCommentPlugin({
      onCommentClick: (attrs, coords) => {
        this.commentService.activeCommentId.set(attrs.commentId);
        this.commentService.commentClickEvent.set({ attrs, coords });
      },
    });
    plugins.push(commentPlugin);

    // Add auto-review plugin for click-to-accept/reject on highlighted text
    const autoReviewPlugin = createAutoReviewPlugin({
      onSuggestionClick: (attrs, coords) => {
        this.autoReviewApi.clickEvent.set({ attrs, coords });
      },
    });
    // Table editing: cell selection, row/column commands and drag-to-resize.
    //
    // `columnResizing` must precede `tableEditing` — it installs the `table`
    // node view that draws the resize handles, and `tableEditing` expects
    // that view to already be in place when it handles a drag.
    //
    // Tab / Shift-Tab move between cells. The keymap comes *before* the
    // table plugins so it wins over their internal handlers. Outside a table,
    // Shift-Tab outdents a list item (ngx-editor only binds Tab, to indent);
    // anywhere else both keys keep their normal behaviour.
    const listItem = view.state.schema.nodes['list_item'];
    plugins.push(
      autoReviewPlugin,
      keymap({
        Tab: nextCellOrNewRow,
        'Shift-Tab': listItem
          ? chainCommands(goToNextCell(-1), liftListItem(listItem))
          : goToNextCell(-1),
      }),
      columnResizing({}),
      tableEditing()
    );

    // Conversation lines (speech bubbles). Its Enter / Tab / Backspace only
    // act inside a speech, or on descriptions once the editor switches the
    // document into conversation mode, so it is safe in every document.
    const conversationPlugin = createConversationPlugin(
      this.conversationService.pluginOptions()
    );

    // Choices, passages and story steps. Like the conversation keys, these
    // only act inside such a block.
    const storyPlugin = createStoryPlugin(
      this.storyHost.viewHost(documentId.split(':').at(-1) ?? documentId)
    );

    // Reconfigure state with new plugins - this triggers ySyncPlugin's init()
    // which binds Yjs content to ProseMirror
    // The undo-input-rule keymap goes first so it beats ngx-editor's baseKeymap
    // Backspace (see createUndoInputRulePlugin); the conversation keys come
    // next for the same reason (Enter / Backspace inside a speech).
    const newState = view.state.reconfigure({
      plugins: [
        createUndoInputRulePlugin(),
        conversationPlugin,
        storyPlugin,
        ...view.state.plugins,
        ...plugins,
      ],
    });

    // Check if view DOM is still attached before updating state
    // This prevents crashes when editor is destroyed during async operations
    if (!view.dom?.parentNode) {
      this.logger.warn(
        'DocumentService',
        'Editor DOM detached before updateState - skipping'
      );
      return;
    }

    view.updateState(newState);

    // Force the view to re-render to sync content from Yjs to ProseMirror
    view.dispatch(view.state.tr);

    // Start media URL observer for images with media: scheme
    this.startMediaUrlObserver(view, documentId);

    // Initial word count update
    try {
      if (view.state.doc && typeof view.state.doc.textBetween === 'function') {
        const initialCount = countDocumentWords(view.state.doc);
        this.logger.debug(
          'DocumentService',
          `initial word count: ${initialCount} for ${documentId}`
        );
        this.updateWordCount(documentId, initialCount);
      }
    } catch (error) {
      this.logger.warn(
        'DocumentService',
        'initial word count skipped due to error',
        error
      );
    }
  }

  /**
   * Connects to WebSocket in background (non-blocking).
   * When successful, updates the connection's provider and adds presence tracking.
   *
   * If the first handshake fails for a reason that can clear (offline, server
   * unreachable, throttled), keeps retrying through a {@link ReconnectScheduler}
   * on the connection: until a socket has been up there is no provider whose
   * own reconnect loop or 'online' handler could take over.
   */
  private async connectWebSocketInBackground(
    websocketUrl: string | null,
    documentId: string,
    ydoc: Y.Doc,
    connection: DocumentConnection
  ): Promise<void> {
    const outcome = await this.tryConnectWebSocket(
      websocketUrl,
      documentId,
      ydoc,
      connection
    );
    if (
      outcome === 'connected' ||
      outcome === 'stop' ||
      this.connections.get(documentId) !== connection
    ) {
      return;
    }
    connection.initialConnectRetry?.stop();
    const scheduler = new ReconnectScheduler({
      attempt: () =>
        this.connections.get(documentId) === connection
          ? this.tryConnectWebSocket(websocketUrl, documentId, ydoc, connection)
          : Promise.resolve('stop'),
      log: message =>
        this.logger.info('DocumentService', `${message} (${documentId})`),
    });
    connection.initialConnectRetry = scheduler;
    scheduler.start();
  }

  /** Add the presence plugin to every editor that shows a document. */
  private addPresencePlugins(
    documentId: string,
    { editors, ydoc, type }: DocumentConnection
  ): void {
    for (const editor of editors ?? []) {
      this.addPresencePluginToEditor(editor, documentId, ydoc, type);
    }
  }

  /**
   * One attempt at the authenticated WebSocket for an open document. On
   * success wires the provider into the connection (status, reconnect and
   * presence handling) and returns `connected`.
   */
  private async tryConnectWebSocket(
    websocketUrl: string | null,
    documentId: string,
    ydoc: Y.Doc,
    connection: DocumentConnection
  ): Promise<ReconnectAttemptResult> {
    if (!websocketUrl) {
      // No WebSocket URL available - staying in offline mode
      this.logger.info(
        'DocumentService',
        `No WebSocket URL configured, document ${documentId} will remain in offline mode`
      );
      this.updateSyncStatus(documentId, DocumentSyncState.Local);
      return 'stop';
    }

    // Update state to Syncing while establishing WebSocket connection
    this.updateSyncStatus(documentId, DocumentSyncState.Syncing);

    // Format documentId for WebSocket URL
    const formattedDocId = documentId.replace(/^\/+/, '');
    this.logger.debug(
      'DocumentService',
      `Setting up WebSocket connection for document: ${formattedDocId}`
    );

    // Get auth token for WebSocket authentication. Retries keep the URL
    // they started with, so the token is only handed out while that is
    // still the active profile's server.
    const authToken = this.socketAuthToken(websocketUrl);
    if (!authToken) {
      this.logger.error(
        'DocumentService',
        'No auth token available for WebSocket connection'
      );
      this.updateSyncStatus(documentId, DocumentSyncState.Local);
      return 'stop';
    }

    // Check version compatibility before connecting to WebSocket
    // If sync is blocked due to version mismatch, stay in local mode
    if (this.syncBlockedByVersion()) {
      this.logger.warn(
        'DocumentService',
        `Sync blocked due to version incompatibility for document ${documentId} - working in local mode only`
      );
      this.updateSyncStatus(documentId, DocumentSyncState.Local);
      // Until the server has been updated.
      return 'retry';
    }

    const wsUrl = `${websocketUrl}/api/v1/ws/yjs?documentId=${formattedDocId}`;
    let provider: WebsocketProvider | null;
    // Nullable handle assigned once auth succeeds, so the `markDenied`
    // closure (declared below, before the `try`) can stop the provider on a
    // hard denial. The status/error handlers further down keep their own
    // non-null `const providerRef` alias for narrow typing.
    let deniedProviderRef: WebsocketProvider | null = null;

    // Reconnect-state flags + the denial handler are declared BEFORE the
    // `try` block because the auth callbacks created inside it (onTextMessage
    // / onAuthError) reference `markDenied`. A `const` referenced from a
    // closure that is *created* earlier in source order than the `const`'s
    // declaration leaves the type checker unable to resolve the call
    // (`no-unsafe-call`) and flags the declaration as unused. Declaring them
    // here puts them in scope at the callbacks' creation site. `markDenied`
    // stops the provider via `deniedProviderRef` (assigned once auth succeeds)
    // and reads `suppressReconnect` (declared below) only at *call* time.
    // Track connection attempts for exponential backoff
    let reconnectAttempts = 0;
    let reconnectTimeout: number | null = null;
    let circuitBreakerTimeout: number | null = null;
    // Set before calling providerRef.disconnect() to suppress the
    // 'disconnected' re-entry that disconnect() triggers. y-websocket's
    // own internal reconnect loop starts at 100ms (2^n × 100), so without
    // this suppression the first 5 reconnects fire in ~3s — each hitting
    // the main Worker. We kill that loop and drive reconnects ourselves.
    let suppressReconnect = false;
    // Timestamp of the last 'connected' event, captured so we can measure
    // the session *duration* at disconnect time (not uptime + reconnect
    // delay). Used to decide whether a disconnect was a brief flap (don't
    // reset the backoff counter) or the end of a healthy session (reset so
    // the next outage starts fresh).
    let connectedAt = 0;
    // How long the just-lost connection stayed up. Set on disconnect, read
    // on the next 'connected'. Measured at disconnect time so a 2s session
    // + 60s reconnect delay is NOT mistaken for a stable 62s session.
    let lastSessionDurationMs = 0;
    // Sticky flag set when the session is definitively dead (auth failure).
    // Prevents the circuit-breaker cool-down from retrying a dead session
    // and prevents the 'disconnected' handler re-entered via
    // providerRef.disconnect() from scheduling retries.
    let authFailed = false;
    // Reason from the most recent server `access-denied` frame (post-auth
    // text or re-auth callback). Read by handleDisconnected to apply the long
    // rate-limit backoff, then cleared on success or once consumed.
    let deniedReason: string | null = null;

    /**
     * Record a server `access-denied` and, for hard reasons, stop the
     * reconnect loop outright. Called from both the post-auth message guard
     * (a denial that arrives *after* `authenticated`, e.g. a document that
     * fails to load server-side) and the re-auth callback (a denial that
     * arrives *during* the auth handshake, e.g. rate-limited / forbidden).
     *
     * Hard reasons set the sticky `authFailed` flag so handleDisconnected
     * schedules no retry. `rate-limited` is left non-terminal: it gets one
     * long backoff retry (handled in handleDisconnected), and only turns
     * terminal if that retry is also denied.
     */
    const markDenied = (reason: string) => {
      deniedReason = reason;
      // Transient denials read as Local ("offline, retrying"); only unknown
      // and hard (terminal) reasons show the terminal-looking Unavailable.
      const deniedState = LONG_BACKOFF_DENIAL_REASONS.has(reason)
        ? DocumentSyncState.Local
        : DocumentSyncState.Unavailable;
      this.updateSyncStatus(documentId, deniedState);
      if (LONG_BACKOFF_DENIAL_REASONS.has(reason)) {
        // A throttle (`rate-limited`) or server-side failure (`error`) is
        // transient — the per-doc window / backend incident clears on its
        // own — so unlike a hard denial it is NOT terminal. We keep retrying
        // with the long floored backoff (applied in handleDisconnected) until
        // the normal max-attempts breaker stops us. We deliberately do NOT
        // disconnect here: the server closes the socket right after this
        // frame, and handleDisconnected (which that close triggers) is what
        // kills y-websocket's internal reconnect loop and schedules the long
        // backoff. The previous "terminal after one rate-limit" policy left
        // the document permanently un-synced whenever a retry happened to
        // land in a still-full window, which bricked the e2e renders — and
        // terminal `error` permanently benched healthy clients during
        // transient backend incidents.
        this.logger.warn(
          'DocumentService',
          `Denied (${reason}) for ${documentId}; backing off and retrying (not terminal)`
        );
        return;
      }
      if (HARD_DENIAL_REASONS.has(reason)) {
        authFailed = true;
        this.logger.error(
          'DocumentService',
          `Access denied (${reason}) for ${documentId}; not retrying`
        );
        // Stop y-websocket's internal reconnect loop too. suppressReconnect
        // guards the synchronous 'disconnected' this disconnect() emits.
        suppressReconnect = true;
        deniedProviderRef?.disconnect();
      }
    };

    try {
      provider = await this.createAuthWsProvider(
        wsUrl,
        '', // Empty room name - documentId is already in URL
        ydoc,
        authToken,
        {
          maxBackoffTime: WS_MAX_BACKOFF_TIME,
          // Capture malformed-frame diagnostics through the logger so they're
          // attributable to a document in production logs (the default
          // console.warn has no document context).
          onDecodeError: (error, byteLength, hexPreview) => {
            this.logger.warn(
              'DocumentService',
              `Contained malformed WebSocket frame for ${documentId} ` +
                `(${byteLength} bytes; preview: ${hexPreview})`,
              error
            );
          },
          onTextMessage: text => {
            // A post-auth `access-denied` (e.g. the server sent `authenticated`
            // then failed to load the document) is terminal — stop the
            // reconnect loop instead of debug-logging it and letting the
            // subsequent close event schedule another retry.
            const reason = parseAccessDeniedReason(text);
            if (reason) {
              markDenied(reason);
              return;
            }
            // Other post-auth text is unexpected (the keepalive PONG is
            // swallowed by the guard). Surface it for diagnosis.
            this.logger.debug(
              'DocumentService',
              `Unexpected text frame on ${documentId}: ${text}`
            );
          },
        }
      );

      // Teardown can race with the async createAuthWsProvider: if the
      // connection was removed from the map while the provider was still being
      // created, `connection` is now orphaned. Bail out by tearing down the
      // freshly-created provider instead of wiring an online listener (and its
      // reconnect closure) onto a dead connection — otherwise the listener
      // leaks and would reconnect a destroyed provider.
      if (this.connections.get(documentId) !== connection) {
        // Guard disconnect() and destroy() independently so destroy() always
        // runs (its wrapper clears the keepalive interval) even when
        // disconnect() throws.
        try {
          provider.disconnect();
        } catch (error) {
          this.logger.warn(
            'DocumentService',
            `Error disconnecting orphaned provider for ${documentId}`,
            error
          );
        }
        try {
          provider.destroy();
        } catch (error) {
          this.logger.warn(
            'DocumentService',
            `Error destroying orphaned provider for ${documentId}`,
            error
          );
        }
        return 'stop';
      }

      // Update the connection object with the provider
      connection.provider = provider;

      // Authentication succeeded - we're now connected and synced
      this.updateSyncStatus(documentId, DocumentSyncState.Synced);

      // Set up re-authentication for reconnections (only with the token of
      // the profile whose server this socket is connected to)
      this.setupWsReauth(
        provider,
        () => this.socketAuthToken(wsUrl),
        error => {
          // A denial during the re-auth handshake (rate-limited / forbidden /
          // invalid token) is terminal or long-backoff — route it through the
          // same classifier as post-auth denials so it can't drive a tight
          // reconnect loop.
          const reason = parseAccessDeniedReason(error);
          if (reason) {
            markDenied(reason);
            return;
          }
          this.logger.error(
            'DocumentService',
            `WebSocket auth error: ${error}`
          );
          this.updateSyncStatus(documentId, DocumentSyncState.Unavailable);
        }
      );

      // Add presence plugin now that the document editor is live. Presence is
      // project-scoped and travels on the elements WebSocket, not this per-doc
      // provider, so no Yjs awareness wiring is needed here.
      this.addPresencePlugins(documentId, connection);
    } catch (error) {
      // Closed while the handshake ran: nothing left to retry for.
      if (this.connections.get(documentId) !== connection) return 'stop';
      // Another attempt opens a socket of its own.
      connection.provider?.destroy();
      connection.provider = null;
      this.logger.error(
        'DocumentService',
        'Failed to establish authenticated WebSocket connection',
        error
      );
      const reason = initialConnectDenialReason(error);
      const outcome = retryAfterInitialConnectFailure(error);
      this.updateSyncStatus(
        documentId,
        reason !== null && outcome === 'stop'
          ? DocumentSyncState.Unavailable
          : DocumentSyncState.Local
      );
      return outcome;
    }

    // Set up WebSocket-specific handlers now that provider is connected
    if (provider) {
      // Track unsynced changes by listening to Yjs document updates
      this.unsyncedChanges.set(documentId, false);
      const providerRef = provider;
      deniedProviderRef = provider;
      ydoc.on(
        'update',
        (
          update: Uint8Array,
          origin: unknown,

          _doc: Y.Doc,

          _transaction: unknown
        ) => {
          if (origin !== providerRef) {
            this.unsyncedChanges.set(documentId, true);
          }
        }
      );

      // Reconnect-state flags and the `markDenied` handler live above the
      // `try` block (so the auth callbacks created here can reference them).

      // Handle connection status with enhanced logging
      //
      // The 'connected' and 'disconnected' branches are extracted into local
      // closures to keep the status handler's cognitive complexity under the
      // Sonar limit. They share the reconnect-state variables above by
      // closure capture.
      const handleConnected = () => {
        this.logger.info(
          'DocumentService',
          `Successfully connected to WebSocket server for ${documentId}`
        );
        connectedAt = Date.now();
        authFailed = false;
        deniedReason = null;
        // The backoff counter is reset in handleDisconnected when a stable
        // session ends, not here — resetting here would require the previous
        // session's duration, which is already consumed.
        if (reconnectTimeout) {
          clearTimeout(reconnectTimeout);
          reconnectTimeout = null;
        }
        if (circuitBreakerTimeout) {
          clearTimeout(circuitBreakerTimeout);
          circuitBreakerTimeout = null;
        }
        this.reconnectTimeouts.delete(documentId);
      };

      const handleDisconnected = (): boolean => {
        if (!this.connections.has(documentId)) {
          return false;
        }

        // Re-entry guard: providerRef.disconnect() below fires another
        // 'disconnected' event synchronously. Suppress it so only OUR
        // scheduled reconnect runs, not y-websocket's 100ms internal loop.
        if (suppressReconnect) {
          suppressReconnect = false;
          return false;
        }

        // Measure the session duration NOW so the next 'connected' can
        // compare against STABLE_CONNECTION_MS without the reconnect delay
        // inflating the figure. Clear connectedAt so repeated failed
        // reconnects don't count downtime as session duration.
        lastSessionDurationMs = connectedAt ? Date.now() - connectedAt : 0;
        connectedAt = 0;

        // If the just-lost session was stable (≥ STABLE_CONNECTION_MS), reset
        // the backoff counter NOW — before the breaker check below. Otherwise
        // a stable session that disconnects while reconnectAttempts is at MAX
        // would trip the breaker before this reset could run on the next
        // 'connected' event.
        if (lastSessionDurationMs >= STABLE_CONNECTION_MS) {
          reconnectAttempts = 0;
        }

        // If the session died because auth failed, don't schedule any
        // retries — the session is dead and reconnecting just re-triggers
        // the 401.
        if (authFailed) {
          this.logger.warn(
            'DocumentService',
            `Disconnected after auth failure for ${documentId}; not retrying`
          );
          this.updateSyncStatus(documentId, DocumentSyncState.Unavailable);
          return false;
        }

        this.logger.warn(
          'DocumentService',
          `Disconnected from WebSocket server for ${documentId}. Will attempt reconnect.`
        );

        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
          let delay: number;
          if (
            deniedReason !== null &&
            LONG_BACKOFF_DENIAL_REASONS.has(deniedReason)
          ) {
            // Honour the server's cooldown (rate-limited) or give a failing
            // backend room to recover (error) with a long, floored, jittered
            // backoff instead of the tight exponential loop. Not terminal:
            // these clear on their own, so repeated denials keep using this
            // long backoff until the max-attempts breaker.
            deniedReason = null;
            delay = rateLimitBackoff();
          } else {
            deniedReason = null;
            delay = withJitter(
              Math.min(
                INITIAL_RECONNECT_DELAY * Math.pow(2, reconnectAttempts),
                MAX_RECONNECT_DELAY
              )
            );
          }
          // Kill y-websocket's internal reconnect loop (starts at 100ms,
          // would fire ~5 retries in 3s, each hitting the Worker even when
          // the DO returns 429/504). We drive the reconnect ourselves.
          suppressReconnect = true;
          providerRef.disconnect();
          reconnectTimeout = window.setTimeout(() => {
            suppressReconnect = false;
            if (!this.connections.has(documentId)) {
              return;
            }
            providerRef.connect();
            reconnectAttempts++;
          }, delay);
          this.reconnectTimeouts.set(documentId, reconnectTimeout);
        } else {
          // Circuit breaker: stop y-websocket's internal reconnect loop too,
          // then retry just once after a long cool-down.
          if (circuitBreakerTimeout) {
            return false;
          }
          this.logger.warn(
            'DocumentService',
            `Max reconnection attempts reached for ${documentId}; entering cool-down`
          );
          suppressReconnect = true;
          providerRef.disconnect();
          this.updateSyncStatus(documentId, DocumentSyncState.Unavailable);
          circuitBreakerTimeout = window.setTimeout(() => {
            // Clear the breaker state FIRST so a subsequent flap can trip a
            // fresh cool-down. Without this the stale timer id stays in
            // circuitBreakerTimeout and the idempotency guard above blocks
            // every future breaker — y-websocket's internal loop then
            // reconnects indefinitely at WS_MAX_BACKOFF_TIME.
            circuitBreakerTimeout = null;
            this.reconnectTimeouts.delete(documentId);
            if (!this.connections.has(documentId)) {
              return;
            }
            this.logger.info(
              'DocumentService',
              `Circuit breaker cool-down elapsed for ${documentId}; retrying`
            );
            reconnectAttempts = 0;
            providerRef.connect();
          }, CIRCUIT_BREAKER_DELAY_MS);
          this.reconnectTimeouts.set(documentId, circuitBreakerTimeout);
        }
        return true;
      };

      provider.on('status', ({ status }: { status: string }) => {
        this.logger.debug(
          'DocumentService',
          `WebSocket status for document ${documentId}: ${status}`
        );

        if (status === 'connecting') {
          this.logger.debug(
            'DocumentService',
            `Connecting to WebSocket URL: ${wsUrl}`
          );
        } else if (status === 'connected') {
          handleConnected();
        } else if (status === 'disconnected') {
          handleDisconnected();
        }

        let newState = syncStateForStatus(status, reconnectAttempts);
        // A terminal denial must keep the UI on Unavailable; the generic
        // status mapping would otherwise flip it back to Local on the
        // 'disconnected' event that follows the denial.
        if (authFailed) {
          newState = DocumentSyncState.Unavailable;
        }
        this.updateSyncStatus(documentId, newState);

        if (newState === DocumentSyncState.Synced) {
          this.unsyncedChanges.set(documentId, false);
        }
      });

      // Handle connection errors with enhanced debugging
      provider.on('connection-error', (error: Error | string | Event) => {
        let errorMessage: string;
        if (error instanceof Error) {
          errorMessage = error.message;
        } else if (typeof error === 'string') {
          errorMessage = error;
        } else {
          errorMessage = error.type;
        }

        this.logger.warn(
          'DocumentService',
          `WebSocket connection error for ${documentId}`,
          errorMessage
        );

        if (error instanceof Error && error.stack) {
          this.logger.debug('DocumentService', `Error stack: ${error.stack}`);
        }

        // Check for authentication errors
        if (
          errorMessage.includes('401') ||
          errorMessage.includes('Unauthorized') ||
          errorMessage.includes('Invalid session')
        ) {
          this.logger.error(
            'DocumentService',
            'Authentication error on WebSocket, session may have expired'
          );
          this.updateSyncStatus(documentId, DocumentSyncState.Unavailable);
          if (reconnectTimeout) {
            clearTimeout(reconnectTimeout);
            reconnectTimeout = null;
          }
          if (circuitBreakerTimeout) {
            clearTimeout(circuitBreakerTimeout);
            circuitBreakerTimeout = null;
          }
          reconnectAttempts = MAX_RECONNECT_ATTEMPTS;
          // Sticky flag: the 'disconnected' event fired by the disconnect()
          // below (and any later ones) must NOT schedule a cool-down retry for
          // a dead session.
          authFailed = true;
          // Stop y-websocket's internal reconnect loop too — the session is
          // dead, so reconnecting just re-triggers the 401 and burns requests.
          providerRef.disconnect();
          return;
        }

        if (errorMessage.includes('CORS') || errorMessage.includes('refused')) {
          this.logger.error(
            'DocumentService',
            'WebSocket connection refused. Check if server is running and CORS is properly configured.'
          );
        }

        this.updateSyncStatus(documentId, DocumentSyncState.Local);
      });

      // Setup automatic reconnection when online
      const handleOnline = () => {
        this.logger.info(
          'DocumentService',
          'Network connection restored, attempting to reconnect...'
        );
        reconnectAttempts = 0;
        if (circuitBreakerTimeout) {
          clearTimeout(circuitBreakerTimeout);
          circuitBreakerTimeout = null;
        }
        providerRef.connect();
      };

      // Store the handler on the connection so disconnect paths can remove it
      // (see DocumentConnection.onlineHandler). Without this, every document
      // opened leaks a window 'online' listener that holds a closure over the
      // (possibly destroyed) provider and reconnects it after teardown.
      connection.onlineHandler = handleOnline;
      globalThis.addEventListener('online', handleOnline);
    }
    return 'connected';
  }

  /**
   * Dynamically adds the presence plugin to an editor after WebSocket connects.
   */
  private addPresencePluginToEditor(
    editor: Editor,
    documentId: string,
    ydoc: Y.Doc,
    yXmlFragment: Y.XmlFragment
  ): void {
    if (this.publicContext.active()) return;
    const view = editor.view;
    if (!view) {
      this.logger.warn(
        'DocumentService',
        'Cannot add presence plugin - editor view not available'
      );
      return;
    }

    const remotePresencePluginKey = new PluginKey<DecorationSet>(
      `remote-presence-${documentId}`
    );
    const presencePlugin = new Plugin({
      key: remotePresencePluginKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, decorations, _oldState, newState) => {
          const sessions = transaction.getMeta(remotePresencePluginKey) as
            PresenceSession[] | undefined;
          if (sessions) {
            return this.createRemotePresenceDecorations(
              sessions,
              documentId,
              ydoc,
              yXmlFragment,
              this.getYjsProseMirrorMapping(newState),
              transaction.doc
            );
          }
          return decorations.map(transaction.mapping, transaction.doc);
        },
      },
      props: {
        decorations: state => remotePresencePluginKey.getState(state),
      },
      view: () => {
        this.presenceService.setActiveLocation({
          kind: 'document',
          documentId,
        });
        const remotePresenceEffect = effect(
          () => {
            const sessions = this.presenceService.users();
            view.dispatch(
              view.state.tr.setMeta(remotePresencePluginKey, sessions)
            );
          },
          { injector: this.injector }
        );
        return {
          update: updatedView => {
            if (!updatedView.hasFocus()) return;
            const selection = updatedView.state.selection;
            const mapping = this.getYjsProseMirrorMapping(updatedView.state);
            this.presenceService.markEditing({
              kind: 'prosemirror',
              documentId,
              anchor: Y.encodeRelativePosition(
                absolutePositionToRelativePosition(
                  selection.anchor,
                  yXmlFragment,
                  mapping
                ) as Y.RelativePosition
              ),
              head: Y.encodeRelativePosition(
                absolutePositionToRelativePosition(
                  selection.head,
                  yXmlFragment,
                  mapping
                ) as Y.RelativePosition
              ),
            });
          },
          destroy: () => {
            remotePresenceEffect.destroy();
            this.presenceService.setActiveLocation(null);
            this.presenceService.setSelection(null);
          },
        };
      },
    });
    const newState = view.state.reconfigure({
      plugins: [...view.state.plugins, presencePlugin],
    });
    view.updateState(newState);
    this.logger.debug(
      'DocumentService',
      'Presence plugin added after WebSocket connected'
    );
  }

  private createRemotePresenceDecorations(
    sessions: PresenceSession[],
    documentId: string,
    ydoc: Y.Doc,
    yXmlFragment: Y.XmlFragment,
    yjsMapping: YjsProseMirrorMapping,
    doc: ProseMirrorModelNode
  ): DecorationSet {
    const decorations: Decoration[] = [];
    for (const session of sessions) {
      const selection = session.selection;
      if (
        selection?.kind !== 'prosemirror' ||
        selection.documentId !== documentId
      ) {
        continue;
      }

      const anchor = this.resolvePresencePosition(
        selection.anchor,
        ydoc,
        yXmlFragment,
        yjsMapping,
        doc.content.size
      );
      const head = this.resolvePresencePosition(
        selection.head,
        ydoc,
        yXmlFragment,
        yjsMapping,
        doc.content.size
      );
      if (anchor === null || head === null) continue;

      const from = Math.min(anchor, head);
      const to = Math.max(anchor, head);
      if (from !== to) {
        decorations.push(
          Decoration.inline(from, to, {
            class: 'ProseMirror-presence-selection',
            style: `background-color: ${this.colorWithAlpha(session.user.color, 0.18)}`,
          })
        );
      }

      decorations.push(
        Decoration.widget(head, () => this.createRemoteCursorElement(session), {
          key: `presence-cursor-${session.sessionId}`,
        })
      );
    }
    return DecorationSet.create(doc, decorations);
  }

  private resolvePresencePosition(
    encodedPosition: Uint8Array,
    ydoc: Y.Doc,
    yXmlFragment: Y.XmlFragment,
    yjsMapping: YjsProseMirrorMapping,
    docSize: number
  ): number | null {
    const absolute = this.relativePositionToAbsolutePosition(
      Y.decodeRelativePosition(encodedPosition),
      ydoc,
      yXmlFragment,
      yjsMapping
    );
    if (absolute === null) return null;
    return Math.max(0, Math.min(absolute, docSize));
  }

  private getYjsProseMirrorMapping(
    state: import('prosemirror-state').EditorState
  ): YjsProseMirrorMapping {
    const syncState = ySyncPluginKey.getState(state) as
      { binding?: { mapping?: YjsProseMirrorMapping } } | undefined;
    const emptyMapping: YjsProseMirrorMapping = new Map();
    return syncState?.binding?.mapping ?? emptyMapping;
  }

  private yjsChildPositionOffset(
    type: Y.AbstractType<unknown>,
    index: number,
    yjsMapping: YjsProseMirrorMapping
  ): number {
    let position = 0;
    const internal = type as unknown as YjsTypeInternal;
    let node: YjsItemNode | null = internal._first;
    let i = 0;
    while (i < internal._length && i < index && node !== null) {
      if (!node.deleted) {
        const childType = node.content.type;
        i++;
        position += this.yjsMappedNodeSize(childType, yjsMapping);
      }
      node = node.right;
    }
    return position;
  }

  private yjsParentPositionOffset(
    type: Y.AbstractType<unknown>,
    child: Y.AbstractType<unknown>,
    yjsMapping: YjsProseMirrorMapping
  ): number {
    let position = 0;
    let node: YjsItemNode | null = (type as unknown as YjsTypeInternal)._first;
    while (node !== null) {
      const childType = node.content.type;
      if (childType === child) break;
      if (!node.deleted) {
        position += this.yjsMappedNodeSize(childType, yjsMapping);
      }
      node = node.right;
    }
    return position;
  }

  private relativePositionToAbsolutePosition(
    relativePosition: Y.RelativePosition,
    ydoc: Y.Doc,
    yXmlFragment: Y.XmlFragment,
    yjsMapping: YjsProseMirrorMapping
  ): number | null {
    const decoded = Y.createAbsolutePositionFromRelativePosition(
      relativePosition,
      ydoc
    ) as { type: Y.AbstractType<unknown>; index: number } | null;
    if (
      decoded === null ||
      (decoded.type !== yXmlFragment &&
        !Y.isParentOf(yXmlFragment, decoded.type._item))
    ) {
      return null;
    }

    let type = decoded.type;
    let position = 0;
    if (type instanceof Y.XmlText) {
      position = decoded.index;
    } else if (type._item === null || !type._item.deleted) {
      position =
        this.yjsChildPositionOffset(type, decoded.index, yjsMapping) + 1;
    }

    while (type !== yXmlFragment && type._item !== null) {
      const parent = type._item.parent as Y.AbstractType<unknown>;
      if (parent._item === null || !parent._item.deleted) {
        position +=
          1 +
          this.yjsParentPositionOffset(
            parent,
            type as Y.AbstractType<unknown>,
            yjsMapping
          );
      }
      type = parent;
    }

    return position - 1;
  }

  private yjsMappedNodeSize(
    yjsType: Y.AbstractType<unknown>,
    yjsMapping: YjsProseMirrorMapping
  ): number {
    if (yjsType instanceof Y.XmlText) return yjsType._length;
    const mapped = yjsMapping.get(yjsType);
    if (Array.isArray(mapped)) {
      return mapped.reduce((size, node) => size + node.nodeSize, 0);
    }
    return mapped?.nodeSize ?? 0;
  }

  private createRemoteCursorElement(session: PresenceSession): HTMLElement {
    const cursor = document.createElement('span');
    cursor.className = 'ProseMirror-yjs-cursor';
    cursor.style.borderColor = session.user.color;
    cursor.dataset['presenceSessionId'] = session.sessionId;

    const label = document.createElement('div');
    label.textContent = session.user.username;
    label.style.backgroundColor = session.user.color;
    cursor.appendChild(label);

    return cursor;
  }

  private colorWithAlpha(color: string, alpha: number): string {
    const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
    if (!hex) return color;
    return `rgba(${Number.parseInt(hex[1], 16)}, ${Number.parseInt(hex[2], 16)}, ${Number.parseInt(hex[3], 16)}, ${alpha})`;
  }

  /** The other editor on an open document: in zen mode there are two. */
  otherEditor(documentId: string, editor: Editor): Editor | undefined {
    const editors = this.connections.get(documentId)?.editors ?? [];
    return [...editors].find(other => other !== editor);
  }

  /**
   * Disconnects from a specific document or all documents
   * @param documentId - Optional document ID to disconnect from. If not provided,
   * disconnects from all documents
   * @param editor - The editor that leaves the document. While another one
   * shows it (the tab under zen mode), it stays connected.
   */
  disconnect(documentId?: string, editor?: Editor) {
    if (!documentId) {
      this.disconnectAll();
      return;
    }
    const { editors } =
      this.connections.get(documentId) ??
      this.openingDocuments.get(documentId) ??
      {};
    if (editor && editors) {
      editors.delete(editor);
      if (editors.size > 0) return;
    }
    this.disconnectSingle(documentId);
  }

  private disconnectSingle(documentId: string): void {
    this.publicDocumentLoads.delete(documentId);
    this.stopOpening(documentId);
    const connection = this.connections.get(documentId);
    if (!connection) return;

    this.logger.info('DocumentService', `Disconnecting from ${documentId}`);

    // Cancel any pending reconnect attempts
    const reconnectTimeout = this.reconnectTimeouts.get(documentId);
    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout);
      this.reconnectTimeouts.delete(documentId);
    }

    // Clean up media observer
    const mediaObserver = (
      connection as unknown as { mediaObserver?: MutationObserver }
    ).mediaObserver;
    if (mediaObserver) {
      mediaObserver.disconnect();
      this.logger.debug(
        'DocumentService',
        `Media observer disconnected for ${documentId}`
      );
    }

    // Remove the window 'online' listener so a stale handler can't reconnect
    // a destroyed provider after this connection is torn down (leak fix).
    this.removeOnlineHandler(connection);

    // Remove from connections map FIRST to prevent reconnection
    this.connections.delete(documentId);
    if (connection.detach) {
      connection.detach();
      this.cleanupSyncState(documentId);
      return;
    }
    this.liveDocs.unregister(documentId);

    this.cleanupProviders(documentId, connection);
    this.cleanupSyncState(documentId);
  }

  /** Leave a document closed that is just being opened. */
  private stopOpening(documentId: string): void {
    this.openingDocuments.get(documentId)?.editors.clear();
    this.openingDocuments.delete(documentId);
  }

  private disconnectAll(): void {
    this.publicDocumentLoads.clear();
    for (const documentId of this.openingDocuments.keys()) {
      this.stopOpening(documentId);
    }
    this.logger.info('DocumentService', 'Disconnecting from all documents');

    // Cancel all pending reconnects
    for (const timeout of this.reconnectTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.reconnectTimeouts.clear();

    // Clear connections map first to prevent reconnections
    const connectionsToClose = Array.from(this.connections.entries());
    this.connections.clear();
    this.liveDocs.clear();

    for (const [docId, connection] of connectionsToClose) {
      if (connection.detach) {
        connection.detach();
        this.cleanupSyncState(docId);
        continue;
      }
      // Remove the window 'online' listener before tearing the provider down
      // so a stale handler can't reconnect a destroyed provider (leak fix).
      this.removeOnlineHandler(connection);
      connection.broadcastProvider?.destroy();

      if (connection.provider) {
        try {
          connection.provider.destroy();
        } catch (error) {
          this.logger.warn(
            'DocumentService',
            `Error destroying provider for ${docId}`,
            error
          );
        }
      }

      let flushPromise: Promise<unknown>;
      try {
        flushPromise = connection.indexeddbProvider
          ? storeState(connection.indexeddbProvider, true)
          : Promise.resolve();
      } catch (error) {
        this.logger.warn(
          'DocumentService',
          `Error starting IndexedDB flush for ${docId}`,
          error
        );
        this.cleanupSyncState(docId);
        continue;
      }

      void flushPromise
        .then(() => connection.indexeddbProvider?.destroy())
        .then(() => connection.ydoc.destroy())
        .catch(error => {
          this.logger.warn(
            'DocumentService',
            `Error flushing/destroying IndexedDB or Yjs doc for ${docId}`,
            error
          );
        });

      this.cleanupSyncState(docId);
    }
  }

  /**
   * Remove the window 'online' listener stored on a connection (if any).
   * Called from both disconnect paths so every document teardown also drops
   * its global listener — previously the listener (and its closure over the
   * provider / Y.Doc / IndexedDB provider) leaked for the lifetime of the
   * page and could reconnect a destroyed provider. Also stops a pending
   * first-handshake retry, for the same reason.
   */
  private removeOnlineHandler(connection: DocumentConnection): void {
    connection.initialConnectRetry?.stop();
    connection.initialConnectRetry = undefined;
    const handler = connection.onlineHandler;
    if (handler) {
      globalThis.removeEventListener('online', handler);
      connection.onlineHandler = undefined;
    }
  }

  private cleanupProviders(
    documentId: string,
    connection: DocumentConnection
  ): void {
    connection.broadcastProvider?.destroy();

    if (connection.provider) {
      try {
        connection.provider.disconnect();
        connection.provider.destroy();
      } catch (error) {
        this.logger.warn(
          'DocumentService',
          `Error cleaning up WebSocket provider for ${documentId}`,
          error
        );
      }
    }

    let flushPromise: Promise<unknown>;
    try {
      flushPromise = connection.indexeddbProvider
        ? storeState(connection.indexeddbProvider, true)
        : Promise.resolve();
    } catch (error) {
      this.logger.warn(
        'DocumentService',
        `Error starting IndexedDB flush for ${documentId}`,
        error
      );
      flushPromise = Promise.resolve();
    }

    void flushPromise
      .then(() => connection.indexeddbProvider?.destroy())
      .then(() => connection.ydoc.destroy())
      .catch(error => {
        this.logger.warn(
          'DocumentService',
          `Error flushing/destroying IndexedDB provider or Yjs doc for ${documentId}`,
          error
        );
      });
  }

  private cleanupSyncState(documentId: string): void {
    this.syncStatusSignals.delete(documentId);
    this.unsyncedChanges.delete(documentId);
    this.wordCountSignals.delete(documentId);
  }

  /**
   * Checks if a document is currently connected
   * @param documentId - The document ID to check
   * @returns True if the document has an active connection, false otherwise
   */
  isConnected(documentId: string): boolean {
    return this.connections.has(documentId);
  }

  /**
   * Updates the sync status for a document
   * @param documentId - The document ID to update
   * @param state - The new sync state
   */
  private updateSyncStatus(documentId: string, state: DocumentSyncState): void {
    // Per-document sync state only. The project-wide `docSyncState` is owned by
    // the elements sync provider (see ProjectStateService.setupProviderSubscriptions)
    // and must never be written from a single document's connection lifecycle —
    // closing a document tab emits `disconnected` synchronously and would flip
    // the whole project to "Offline" while the elements provider is still Synced.
    this.ngZone.run(() => {
      if (this.syncStatusSignals.has(documentId)) {
        this.syncStatusSignals.get(documentId)!.set(state);
      }
    });
  }

  /**
   * Restore media URLs for images in the document.
   *
   * After loading a document from Yjs/IndexedDB, images with `media:` scheme URLs
   * need to be resolved to actual blob URLs for display. This method scans the
   * document for such images and updates their src attributes.
   *
   * @param view - The ProseMirror editor view
   * @param documentId - The document ID for logging
   */
  /**
   * Start watching for media URLs in the editor DOM and resolve them to blob URLs.
   *
   * This uses a MutationObserver to detect when images with `media:` URLs are
   * added to the DOM, then resolves them to blob URLs by directly setting the
   * DOM element's src attribute. This avoids modifying the ProseMirror document
   * state, which would trigger Angular's change detection and cause NG0100 errors.
   *
   * The ProseMirror document continues to store `media:` URLs for persistence.
   * Only the rendered DOM elements have blob URLs for display.
   *
   * @param view - The ProseMirror editor view
   * @param documentId - The document ID for logging
   */
  private startMediaUrlObserver(
    view: import('prosemirror-view').EditorView,
    documentId: string
  ): void {
    const projectKey = this.getProjectKey();
    if (!projectKey) {
      this.logger.debug(
        'DocumentService',
        `No project key available for media restoration in ${documentId}`
      );
      return;
    }

    // Check if view has a DOM element we can observe
    if (!view?.dom) {
      this.logger.debug(
        'DocumentService',
        `View DOM not available for media restoration in ${documentId}`
      );
      return;
    }

    // Helper function to resolve a single image element
    const resolveImageSrc = async (img: HTMLImageElement): Promise<void> => {
      const src = img.getAttribute('src');
      if (!src || !isMediaUrl(src)) return;

      // Skip if already being processed
      if (img.dataset['mediaResolving'] === 'true') return;
      img.dataset['mediaResolving'] = 'true';

      const mediaId = extractMediaId(src);
      if (!mediaId) {
        img.dataset['mediaResolving'] = 'false';
        return;
      }

      try {
        const blobUrl = await this.resolveMediaBlobUrl(
          src,
          projectKey,
          mediaId
        );
        // The src changed while this was resolving; the finally block picks
        // up the newer one rather than overwriting it with this result.
        if (img.getAttribute('src') !== src) return;
        if (blobUrl) {
          // Store the media ID for reference
          img.dataset['mediaId'] = mediaId;
          // Directly set the DOM element's src (not ProseMirror state)
          img.src = blobUrl;
          this.logger.debug(
            'DocumentService',
            `Resolved media URL ${mediaId} to blob URL in ${documentId}`
          );
        } else {
          this.logger.warn(
            'DocumentService',
            `Media not found for ${mediaId} in ${documentId}`
          );
          // Show placeholder for missing media
          img.alt = `[Image not found: ${mediaId}]`;
        }
      } catch (error) {
        this.logger.error(
          'DocumentService',
          `Failed to restore media ${mediaId}:`,
          error
        );
      } finally {
        img.dataset['mediaResolving'] = 'false';
        const currentSrc = img.getAttribute('src');
        if (currentSrc !== src && currentSrc && isMediaUrl(currentSrc)) {
          void resolveImageSrc(img);
        }
      }
    };

    // Wrapper that handles the promise without returning it (for setTimeout)
    const resolveImageSrcSync = (img: HTMLImageElement): void => {
      void resolveImageSrc(img);
    };

    // Process existing images in the DOM
    const existingImages =
      view.dom.querySelectorAll<HTMLImageElement>('img[src^="media:"]');
    for (const img of existingImages) {
      // Use setTimeout to break out of Angular's change detection cycle
      setTimeout(() => resolveImageSrcSync(img), 0);
    }

    // Set up MutationObserver to handle dynamically added images
    const observer = new MutationObserver(mutations => {
      this.handleMediaMutations(mutations, resolveImageSrcSync);
    });

    observer.observe(view.dom, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });

    // Store observer for cleanup
    const connection = this.connections.get(documentId);
    if (connection) {
      // Store the observer on the connection for cleanup when disconnecting
      (
        connection as unknown as { mediaObserver?: MutationObserver }
      ).mediaObserver = observer;
    }

    this.logger.debug(
      'DocumentService',
      `Media URL observer started for ${documentId}`
    );
  }

  /**
   * Resolve an editor image's media reference to a blob URL.
   *
   * `media://<id>.<ext>` references (written by the MCP tools and other
   * features) carry the server filename, so a cache miss downloads and caches
   * the file. `media:<id>` references have no filename and are only looked up
   * locally; media sync brings those down.
   */
  private resolveMediaBlobUrl(
    src: string,
    projectKey: string,
    mediaId: string
  ): Promise<string | null> {
    if (!src.startsWith('media://')) {
      return this.localStorage.getMediaUrl(projectKey, mediaId);
    }
    const [username, slug] = projectKey.split('/');
    return this.appearance.resolveImageReference(src, username, slug);
  }

  private handleMediaMutations(
    mutations: MutationRecord[],
    resolveImg: (img: HTMLImageElement) => void
  ): void {
    for (const mutation of mutations) {
      this.processAddedNodes(mutation.addedNodes, resolveImg);
      this.processAttributeChange(mutation, resolveImg);
    }
  }

  private processAddedNodes(
    nodes: NodeList,
    resolveImg: (img: HTMLImageElement) => void
  ): void {
    for (const node of nodes) {
      if (node instanceof HTMLImageElement && isMediaUrl(node.src)) {
        setTimeout(() => resolveImg(node), 0);
      } else if (node instanceof HTMLElement) {
        const imgs =
          node.querySelectorAll<HTMLImageElement>('img[src^="media:"]');
        for (const img of imgs) {
          setTimeout(() => resolveImg(img), 0);
        }
      }
    }
  }

  private processAttributeChange(
    mutation: MutationRecord,
    resolveImg: (img: HTMLImageElement) => void
  ): void {
    if (
      mutation.type !== 'attributes' ||
      mutation.attributeName !== 'src' ||
      !(mutation.target instanceof HTMLImageElement)
    ) {
      return;
    }
    const img = mutation.target;
    if (isMediaUrl(img.src)) {
      setTimeout(() => resolveImg(img), 0);
    }
  }

  /**
   * Sync a document to the server without opening it in an editor.
   *
   * This method loads the document from IndexedDB, applies any imported content,
   * connects to WebSocket, waits for sync to complete, then cleans up.
   * This is used after project creation to sync all template documents immediately.
   *
   * @param documentId - Full document ID (username:slug:elementId) - target for server
   * @param timeoutMs - Maximum time to wait for sync (default 30s)
   * @param sourceDocumentId - Optional source document ID for local data (if different from target, e.g., during migration)
   * @param sourceConfigId - Source config ID for storage prefix (e.g., 'local' for local mode migration)
   * @param confirm - Reject unless the server holds all this device had (see {@link serverHoldsDocument})
   * @returns Promise that resolves when sync is complete or rejects on error/timeout
   */
  async syncDocumentToServer(
    documentId: string,
    timeoutMs: number = 30000,
    sourceDocumentId?: string,
    sourceConfigId?: string,
    confirm = false
  ): Promise<string | null> {
    // Documents are stored in IndexedDB under a profile-scoped name, like
    // elements. Read from the source document and profile when given
    // (migration scenario); the WebSocket always uses the bare documentId.
    const localDocId = this.localDbName(
      sourceDocumentId ?? documentId,
      sourceConfigId
    );
    const sourceSuffix = sourceDocumentId
      ? ` (source: ${sourceDocumentId})`
      : '';

    this.logger.info(
      'DocumentService',
      `syncDocumentToServer: Starting headless sync for ${documentId}${sourceSuffix}`
    );

    // Validate documentId format (must be username:slug:docId)
    if (!documentId || documentId === 'invalid' || !documentId.includes(':')) {
      throw new Error(`Invalid documentId format: ${documentId}`);
    }

    const parts = documentId.split(':');
    if (parts.length !== 3 || parts.some(part => !part.trim())) {
      throw new Error(`Invalid documentId: ${documentId}`);
    }

    // Get WebSocket URL - if not available, we're in offline mode
    const websocketUrl = this.setupService.getWebSocketUrl();
    if (!websocketUrl) {
      this.logger.info(
        'DocumentService',
        `syncDocumentToServer: No WebSocket URL available, skipping sync for ${documentId}`
      );
      return null;
    }

    // Get auth token for WebSocket authentication
    const authToken = this.authTokenService.getTokenForUrl(websocketUrl);
    if (!authToken) {
      this.logger.warn(
        'DocumentService',
        `syncDocumentToServer: No auth token available, skipping sync for ${documentId}`
      );
      return null;
    }

    const isStored = await this.liveDocs.databaseHasContent(
      localDocId,
      'reject'
    );

    // Create a new Yjs doc for this sync operation
    const ydoc = new Y.Doc();
    const type = ydoc.getXmlFragment('prosemirror');

    // The LOCAL document ID (may differ from server ID during migration). A
    // document that isn't on this device yet gets its database only once the
    // server has answered (see hasLocalContent).
    const indexeddbProvider = isStored
      ? new IndexeddbPersistence(localDocId, ydoc)
      : undefined;
    await indexeddbProvider?.whenSynced;

    this.logger.debug(
      'DocumentService',
      `syncDocumentToServer: IndexedDB synced for ${localDocId}, XmlFragment length: ${type.length}`
    );

    this.applyImportedContent(ydoc, type, documentId);

    // Format documentId for WebSocket URL
    const formattedDocId = documentId.replace(/^\/+/, '');
    const wsUrl = `${websocketUrl}/api/v1/ws/yjs?documentId=${formattedDocId}`;

    return this.syncViaWebSocket({
      wsUrl,
      ydoc,
      authToken,
      localDocId,
      indexeddbProvider,
      timeoutMs,
      confirm,
      description: `syncDocumentToServer: document ${documentId}`,
    });
  }

  /**
   * Content of a project import is stored as JSON in the document's
   * `importedContent` map. The first time the document is opened it is written
   * to the text with forward CRDT operations.
   */
  private applyImportedContent(
    ydoc: Y.Doc,
    type: Y.XmlFragment,
    documentId: string
  ): void {
    const importedContentMap = ydoc.getMap<unknown>('importedContent');
    const importedContent = importedContentMap.get('content');
    if (!importedContent || type.length !== 0) return;

    this.logger.info(
      'DocumentService',
      `Found imported content for ${documentId}, applying to XmlFragment`
    );
    const xmlContent = this.prosemirrorJsonToXml(importedContent);
    if (!xmlContent) return;

    this.importXmlString(ydoc, type, xmlContent);
    ydoc.transact(() => {
      importedContentMap.delete('content');
      importedContentMap.delete('importedAt');
    });
    this.logger.debug(
      'DocumentService',
      `Applied imported content and cleared importedContentMap`
    );
  }

  /**
   * Sync multiple documents to the server in parallel.
   *
   * This is a convenience method for syncing all documents after project creation.
   * It handles errors gracefully - if one document fails to sync, others continue.
   * A document whose edits the server didn't keep counts as failed.
   *
   * @param documentIds - Array of document IDs to sync (target server IDs)
   * @param concurrency - Maximum number of concurrent syncs (default 3)
   * @param sourceDocumentIds - Optional array of source document IDs for local data (for migration)
   * @param sourceConfigId - Source config ID for storage prefix (e.g., 'local' for local mode migration)
   * @returns Promise that resolves when all syncs are attempted, with the
   *   post-merge state-vector digest of each document the server holds. A
   *   document skipped without a connection or sign-in has none.
   */
  async syncDocumentsToServer(
    documentIds: string[],
    concurrency: number = 3,
    sourceDocumentIds?: string[],
    sourceConfigId?: string
  ): Promise<{
    success: string[];
    failed: string[];
    digests: Map<string, string>;
  }> {
    const success: string[] = [];
    const failed: string[] = [];
    const digests = new Map<string, string>();

    // Process in batches for controlled concurrency
    // Sequential batches: each batch runs concurrently, the next one starts
    // once it has settled.
    await forEachSequential(
      chunk(documentIds, concurrency),
      async (batch, batchIndex) => {
        const i = batchIndex * concurrency;
        const sourceBatch = sourceDocumentIds?.slice(i, i + concurrency);
        const results = await Promise.allSettled(
          batch.map((id, idx) =>
            this.syncDocumentToServer(
              id,
              30000,
              sourceBatch ? sourceBatch[idx] : undefined,
              sourceConfigId,
              true
            )
          )
        );

        results.forEach((result, idx) => {
          const docId = batch[idx];
          if (result.status === 'fulfilled') {
            success.push(docId);
            if (result.value) digests.set(docId, result.value);
          } else {
            this.logger.error(
              'DocumentService',
              `syncDocumentsToServer: Failed to sync ${docId}`,
              result.reason
            );
            failed.push(docId);
          }
        });
      }
    );

    this.logger.info(
      'DocumentService',
      `syncDocumentsToServer: Completed - ${success.length} synced, ${failed.length} failed`
    );

    return { success, failed, digests };
  }

  /**
   * Sync a worldbuilding element to the server (headless).
   *
   * Similar to syncDocumentToServer, but for worldbuilding elements
   * which use a different Yjs map structure ('worldbuilding' map instead of 'prosemirror' XmlFragment).
   *
   * @param worldbuildingId - Full worldbuilding ID (worldbuilding:username:slug:elementId) - target for server
   * @param timeoutMs - Maximum time to wait for sync (default 30s)
   * @param sourceWorldbuildingId - Optional source worldbuilding ID for local data (if different, e.g., during migration)
   * @param sourceConfigId - Source config ID for storage prefix (e.g., 'local' for local mode migration)
   * @param rowName - Name of the element in the project tree, where known
   * @returns Digest of the state the server holds, or null when skipped
   *   without a connection or sign-in; rejects on error/timeout
   */
  async syncWorldbuildingToServer(
    worldbuildingId: string,
    timeoutMs: number = 30000,
    sourceWorldbuildingId?: string,
    sourceConfigId?: string,
    rowName?: string
  ): Promise<string | null> {
    // Use sourceWorldbuildingId for local lookup if provided (migration
    // scenario). Like prose documents, the local database is profile-scoped:
    // the source profile's prefix during a migration, otherwise the active one.
    const localDocId = this.localDbName(
      sourceWorldbuildingId ?? worldbuildingId,
      sourceConfigId
    );
    const wbSourceSuffix = sourceWorldbuildingId
      ? ` (source: ${sourceWorldbuildingId})`
      : '';

    this.logger.info(
      'DocumentService',
      `syncWorldbuildingToServer: Starting headless sync for ${worldbuildingId}${wbSourceSuffix}`
    );

    // Validate worldbuildingId format (must be worldbuilding:username:slug:elementId)
    if (!worldbuildingId?.startsWith('worldbuilding:')) {
      throw new Error(`Invalid worldbuildingId format: ${worldbuildingId}`);
    }

    const parts = worldbuildingId.split(':');
    if (parts.length !== 4 || parts.some(part => !part.trim())) {
      throw new Error(
        `Invalid worldbuildingId: ${worldbuildingId} (expected worldbuilding:username:slug:elementId)`
      );
    }

    // Get WebSocket URL - if not available, we're in offline mode
    const websocketUrl = this.setupService.getWebSocketUrl();
    if (!websocketUrl) {
      this.logger.info(
        'DocumentService',
        `syncWorldbuildingToServer: No WebSocket URL available, skipping sync for ${worldbuildingId}`
      );
      return null;
    }

    // Get auth token for WebSocket authentication
    const authToken = this.authTokenService.getTokenForUrl(websocketUrl);
    if (!authToken) {
      this.logger.warn(
        'DocumentService',
        `syncWorldbuildingToServer: No auth token available, skipping sync for ${worldbuildingId}`
      );
      return null;
    }

    // Create a new Yjs doc for this sync operation
    const ydoc = createEntryDoc(() => rowName);

    // Initialize IndexedDB provider with LOCAL document ID (may differ from server ID during migration)
    const indexeddbProvider = new IndexeddbPersistence(localDocId, ydoc);
    await indexeddbProvider.whenSynced;

    // Access the worldbuilding map to ensure it's loaded
    const worldbuildingMap = ydoc.getMap<unknown>('worldbuilding');
    this.logger.debug(
      'DocumentService',
      `syncWorldbuildingToServer: IndexedDB synced for ${localDocId}, map size: ${worldbuildingMap.size}`
    );

    // Convert IndexedDB key format (worldbuilding:username:slug:elementId)
    // to server document ID format (username:slug:elementId)
    const serverDocId = worldbuildingId.replace(/^worldbuilding:/, '');
    const wsUrl = `${websocketUrl}/api/v1/ws/yjs?documentId=${serverDocId}`;

    return this.syncViaWebSocket({
      wsUrl,
      ydoc,
      authToken,
      localDocId,
      indexeddbProvider,
      timeoutMs,
      confirm: true,
      description: `syncWorldbuildingToServer: worldbuilding element ${worldbuildingId}`,
      onSynced: async () => {
        // So the element opens as an empty one without a connection too
        if (!hasContent(ydoc)) await noteKnownEmpty(indexeddbProvider);
      },
    });
  }

  /**
   * Sync multiple worldbuilding elements to the server in parallel.
   *
   * @param worldbuildingIds - Array of worldbuilding IDs to sync (target server IDs)
   * @param concurrency - Maximum number of concurrent syncs (default 3)
   * @param sourceWorldbuildingIds - Optional array of source IDs for local data (for migration)
   * @param sourceConfigId - Source config ID for storage prefix (e.g., 'local' for local mode migration)
   * @param rowNames - Names of the elements in the project tree, by worldbuilding ID
   * @returns Promise that resolves when all syncs are attempted, with digests
   *   as in {@link syncDocumentsToServer}
   */
  async syncWorldbuildingToServerBatch(
    worldbuildingIds: string[],
    concurrency: number = 3,
    sourceWorldbuildingIds?: string[],
    sourceConfigId?: string,
    rowNames?: ReadonlyMap<string, string>
  ): Promise<{
    success: string[];
    failed: string[];
    digests: Map<string, string>;
  }> {
    const success: string[] = [];
    const failed: string[] = [];
    const digests = new Map<string, string>();

    // Process in batches for controlled concurrency
    // Sequential batches: each batch runs concurrently, the next one starts
    // once it has settled.
    await forEachSequential(
      chunk(worldbuildingIds, concurrency),
      async (batch, batchIndex) => {
        const i = batchIndex * concurrency;
        const sourceBatch = sourceWorldbuildingIds?.slice(i, i + concurrency);
        const results = await Promise.allSettled(
          batch.map((id, idx) =>
            this.syncWorldbuildingToServer(
              id,
              30000,
              sourceBatch ? sourceBatch[idx] : undefined,
              sourceConfigId,
              rowNames?.get(id)
            )
          )
        );

        results.forEach((result, idx) => {
          const wbId = batch[idx];
          if (result.status === 'fulfilled') {
            success.push(wbId);
            if (result.value) digests.set(wbId, result.value);
          } else {
            this.logger.error(
              'DocumentService',
              `syncWorldbuildingToServerBatch: Failed to sync ${wbId}`,
              result.reason
            );
            failed.push(wbId);
          }
        });
      }
    );

    this.logger.info(
      'DocumentService',
      `syncWorldbuildingToServerBatch: Completed - ${success.length} synced, ${failed.length} failed`
    );

    return { success, failed, digests };
  }

  /**
   * Sync the project elements document to the server (headless).
   *
   * This method syncs the elements Yjs document which contains:
   * - Element tree (folders, documents, worldbuilding items)
   * - Publish plans
   * - Element relationships
   * - Custom relationship types
   * - Worldbuilding schemas
   * - Element tags
   *
   * Similar to syncDocumentToServer, but for the elements document structure.
   * Uses the format: username:slug:elements (not prefixed - server format)
   *
   * @param username - Target project owner username (server)
   * @param slug - Target project slug (server)
   * @param timeoutMs - Maximum time to wait for sync (default 30s)
   * @param sourceUsername - Source username for local data (if different from target, e.g., during migration)
   * @param sourceSlug - Source slug for local data (if different from target, e.g., during migration)
   * @param sourceConfigId - Source config ID for storage prefix (e.g., 'local' for local mode migration)
   * @returns Promise that resolves when sync is complete or rejects on error/timeout
   */
  async syncElementsToServer(
    username: string,
    slug: string,
    timeoutMs: number = 30000,
    sourceUsername?: string,
    sourceSlug?: string,
    sourceConfigId?: string
  ): Promise<void> {
    // Server document ID (unprefixed) - where to send data
    const serverDocId = `${username}:${slug}:elements`;
    // Source document ID - where to read local data from (may differ during migration)
    const sourceDocId = `${sourceUsername ?? username}:${sourceSlug ?? slug}:elements`;
    // Local document ID (prefixed for multi-server isolation) - use SOURCE config's prefix if provided
    const sourcePrefix = sourceConfigId
      ? this.storageContext.getPrefixForConfig(sourceConfigId)
      : this.storageContext.getPrefix();
    const localDocId = `${sourcePrefix}${sourceDocId}`;

    this.logger.info(
      'DocumentService',
      `syncElementsToServer: Starting sync for ${serverDocId} (source: ${sourceDocId}, local: ${localDocId})`
    );

    const websocketUrl = this.setupService.getWebSocketUrl();
    if (!websocketUrl) {
      throw new Error(
        `syncElementsToServer: No WebSocket URL available for ${serverDocId}`
      );
    }

    // Get auth token for WebSocket authentication
    const authToken = this.authTokenService.getTokenForUrl(websocketUrl);
    if (!authToken) {
      throw new Error(
        `syncElementsToServer: No auth token available for ${serverDocId}`
      );
    }

    // Create a new Yjs doc for this sync operation
    const ydoc = new Y.Doc();

    // Initialize IndexedDB provider with the LOCAL (prefixed) document ID
    const indexeddbProvider = new IndexeddbPersistence(localDocId, ydoc);
    await indexeddbProvider.whenSynced;

    // Check what data we have locally
    const elementsArray = ydoc.getArray<unknown>('elements');
    const publishPlansArray = ydoc.getArray<unknown>('publishPlans');
    const schemasArray = ydoc.getArray<unknown>('schemas');

    this.logger.debug(
      'DocumentService',
      `syncElementsToServer: IndexedDB synced for ${localDocId}, ` +
        `elements: ${elementsArray.length}, publishPlans: ${publishPlansArray.length}, schemas: ${schemasArray.length}`
    );

    // Connect to WebSocket with the SERVER (unprefixed) document ID
    const wsUrl = `${websocketUrl}/api/v1/ws/yjs?documentId=${serverDocId}`;

    await this.syncViaWebSocket({
      wsUrl,
      ydoc,
      authToken,
      localDocId,
      indexeddbProvider,
      timeoutMs,
      description: `syncElementsToServer: elements ${serverDocId}`,
    });
  }

  /**
   * What the server has of a document. Nothing is sent to it, or stored here.
   * Rejects when the server doesn't give it.
   */
  async readServerCopy(documentId: string): Promise<Y.Doc> {
    const websocketUrl = this.setupService.getWebSocketUrl();
    const authToken = websocketUrl
      ? this.authTokenService.getTokenForUrl(websocketUrl)
      : null;
    if (!websocketUrl || !authToken) {
      throw new Error(`Not connected to a server that has ${documentId}`);
    }
    const ydoc = new Y.Doc();
    await this.withServerConnection(
      {
        wsUrl: `${websocketUrl}/api/v1/ws/yjs?documentId=${documentId}`,
        ydoc,
        authToken,
        // Other tabs would add what this device has.
        disableBc: true,
      },
      waitForWebSocketSync
    );
    return ydoc;
  }

  /**
   * Open a document on the server for one exchange, and close it again. The
   * Cloudflare version refuses a document that was opened several times within
   * seconds, right after it accepted the sign-in. That says nothing about the
   * document, so the exchange is tried again after the server's cooldown.
   */
  private async withServerConnection<T>(
    params: {
      wsUrl: string;
      ydoc: Y.Doc;
      authToken: string;
      disableBc?: boolean;
    },
    exchange: (provider: WebsocketProvider) => Promise<T>,
    triesLeft = MAX_THROTTLED_TRIES
  ): Promise<T> {
    let isThrottled = false;
    const provider = await this.createAuthWsProvider(
      params.wsUrl,
      '',
      params.ydoc,
      params.authToken,
      {
        disableBc: params.disableBc,
        onTextMessage: text => {
          isThrottled ||= parseAccessDeniedReason(text) === 'rate-limited';
        },
      }
    );
    try {
      return await exchange(provider);
    } catch (error) {
      if (!isThrottled || triesLeft === 1) throw error;
    } finally {
      provider.disconnect();
      provider.destroy();
    }
    await new Promise(resolve => setTimeout(resolve, THROTTLE_COOLDOWN_MS));
    return this.withServerConnection(params, exchange, triesLeft - 1);
  }

  /**
   * Shared WebSocket sync+cleanup logic used by syncDocumentToServer,
   * syncWorldbuildingToServer, and syncElementsToServer.
   */
  private async syncViaWebSocket(params: {
    wsUrl: string;
    ydoc: Y.Doc;
    authToken: string;
    localDocId: string;
    /** The open local database; without it, one is made for the answer. */
    indexeddbProvider?: IndexeddbPersistence;
    timeoutMs: number;
    confirm?: boolean;
    description: string;
    onSynced?: () => Promise<void>;
  }): Promise<string> {
    let { indexeddbProvider } = params;
    try {
      await this.withServerConnection(params, async provider => {
        await new Promise<void>((resolve, reject) => {
          const settle = (error?: Error) => {
            clearTimeout(timeout);
            provider.off('sync', checkSynced);
            provider.off('status', checkStatus);
            if (error) reject(error);
            else resolve();
          };

          const timeout = globalThis.setTimeout(() => {
            settle(new Error(`Sync timeout for ${params.description}`));
          }, params.timeoutMs);

          const checkSynced = (isSynced: boolean) => {
            if (isSynced) settle();
          };

          // A headless provider has no re-authentication handler, so if the
          // server closes the socket before the sync completes (e.g. its
          // reconnect rate limit), y-websocket's reconnects never authenticate
          // and would sit out the whole timeout. Fail now instead.
          const checkStatus = ({ status }: { status: string }) => {
            if (status === 'disconnected') {
              settle(
                new Error(
                  `Connection closed before sync for ${params.description}`
                )
              );
            }
          };

          if (provider.synced) {
            settle();
            return;
          }

          provider.on('sync', checkSynced);
          provider.on('status', checkStatus);
        });

        // Asked only now: another tab may have added something meanwhile.
        if (
          params.confirm &&
          params.ydoc.store.clients.size > 0 &&
          !(await serverHoldsDocument(provider, params.timeoutMs))
        ) {
          throw new Error(`The server did not keep ${params.description}`);
        }
      });

      // Digest AFTER the merge, so it reflects exactly the state this device
      // now shares with the server. Callers persist it as the sync checkpoint.
      const digest = yjsStateDigest(params.ydoc);
      indexeddbProvider ??= new IndexeddbPersistence(
        params.localDocId,
        params.ydoc
      );
      await indexeddbProvider.whenSynced;
      await storeState(indexeddbProvider);
      await params.onSynced?.();

      this.logger.info(
        'DocumentService',
        `${params.description}: Successfully synced`
      );
      return digest;
    } finally {
      await indexeddbProvider?.destroy();
      params.ydoc.destroy();
    }
  }

  /**
   * Get the current project key in "username/slug" format.
   * Used by plugins that need to interact with the media library.
   */
  private getProjectKey(): string | null {
    const project = this.projectStateService.project();
    if (!project?.username || !project?.slug) {
      return null;
    }
    return `${project.username}/${project.slug}`;
  }
}
