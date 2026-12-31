import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { forEachConcurrent } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { relationshipFieldsOfSchema } from '@inkweld/project-library';
import {
  APPEARANCE_DELETE,
  type BackgroundMode,
  type BackgroundType,
  type ElementAppearance,
} from '@models/element-appearance';
import { schemaContentHash, stableStringify } from '@utils/schema-hash';
import { waitAtMost } from '@utils/wait-at-most';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';
import { nanoid } from 'nanoid';
import { Subject, type Subscription } from 'rxjs';
import { type WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { type ElementTypeSchema } from '../../models/schema-types';
import { AuthTokenService } from '../auth/auth-token.service';
import { CLOUD_SYNC_ORIGIN } from '../cloud-sync/cloud-sync-origin';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { VersionCompatibilityService } from '../core/version-compatibility.service';
import { type DocumentPersistence } from '../local/document-persistence';
import { DocumentStorageService } from '../local/document-storage.service';
import {
  createAuthenticatedWebsocketProvider,
  setupReauthentication,
  waitForWebSocketSync,
} from '../sync/authenticated-websocket-provider';
import { BroadcastSyncProvider } from '../sync/broadcast-sync.provider';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { type IElementSyncProvider } from '../sync/element-sync-provider.interface';
import {
  type ReconnectAttemptResult,
  ReconnectScheduler,
  retryAfterInitialConnectFailure,
} from '../sync/reconnect-scheduler';
import { SyncAddressService } from '../sync/sync-address.service';
import {
  createEntryDoc,
  enterValue,
  hasContent,
  isKnownEmpty,
  isPrepared,
  noteKnownEmpty,
  noteReplaced,
  openGroup,
  PREPARED_ORIGIN,
  SCHEMA_BASE_HASH_KEY,
  SCHEMA_BASE_ID_KEY,
  SCHEMA_SNAPSHOT_KEY,
  storeValue,
  writePrepared,
} from './entry-values';
import { mergeElementSchema } from './schema-merge';

// Constants for timeouts and intervals
const INDEXEDDB_SYNC_TIMEOUT = 5000;
const FIRST_SYNC_TIMEOUT = 10000;

/**
 * How long an element whose content is on this device waits for what the server
 * has. One that answers needs a fraction of it.
 */
const NEWER_CONTENT_TIMEOUT = 3000;

/** An export can leave every element of a project waiting for its socket. */
const RECONNECT_CONCURRENCY = 4;

/**
 * Elements that were only read get no more sockets than this when the server
 * is back. Browsers open 200 to 255, and the chapters need theirs.
 */
const MAX_SOCKETS_OF_READ_ELEMENTS = 100;

interface WorldbuildingConnection {
  ydoc: Y.Doc;
  dataMap: Y.Map<unknown>;
  identityMap: Y.Map<unknown>;
  /** The element's own copy of its schema plus drift bookkeeping. */
  schemaMap: Y.Map<unknown>;
  provider?: WebsocketProvider;
  indexeddbProvider: DocumentPersistence | null;
  /** The server has no content for it, or somebody wanted an empty sheet. */
  mayOpenEmpty?: boolean;
  /** Rejects when the server refuses the socket or can't be reached. */
  openSocket: () => Promise<WebsocketProvider | undefined>;
  /** The attempt to open it that is under way. */
  connecting?: Promise<ReconnectAttemptResult>;
  /** Its page was opened or something in it was changed, not only read. */
  isInUse?: boolean;
  /** Its project was closed: a socket that opens now has nobody to serve. */
  isClosed?: boolean;
  /** The token that its last attempt to connect was made with. */
  triedToken?: string | null;
  /** Told of the socket when it is there only after the document was opened. */
  providerListeners: Set<(provider: WebsocketProvider) => void>;
}

/** An element's document and socket, which stay with the service. */
export interface OpenElementDocument {
  ydoc: Y.Doc;
  provider: WebsocketProvider | null;
  /**
   * Hear of the socket once there is one, for a document opened while the
   * server could not be reached. Returns a function that stops listening.
   */
  onProvider(listener: (provider: WebsocketProvider) => void): () => void;
}

/**
 * Common identity data for all worldbuilding elements.
 * This is stored separately from schema-specific data.
 */
export interface WorldbuildingIdentity {
  /** Image URL or asset reference */
  image?: string;
  /** Short description for tooltips and previews */
  description?: string;
  /** Per-element background appearance (menu / content regions) */
  appearance?: ElementAppearance;
}

/**
 * Resolved schema for an element together with how it relates to the shared
 * project schema it was copied from.
 */
export interface ElementSchemaState {
  /** The element's own schema copy (what the editor renders) */
  schema: ElementTypeSchema;
  /** Content hash of the shared schema at copy / last sync time */
  baseHash: string;
  /** The shared project schema, or null if it has since been deleted */
  sharedSchema: ElementTypeSchema | null;
  /** True when the element copy differs from the shared schema it came from */
  isCustom: boolean;
  /** True when the shared schema has changed since the element last synced */
  sharedUpdated: boolean;
}

/** Field keys that hold an element's name, besides `name` itself. */
const NAME_FIELD_KEYS = new Set(['fullName']);

/**
 * The key of a schema's own name field (e.g. a Character's Full Name): a
 * top-level text field with a recognised name key, if the schema has one.
 */
export function primaryNameFieldKey(
  schema: ElementTypeSchema
): string | undefined {
  for (const tab of schema.tabs) {
    const field = tab.fields?.find(
      candidate =>
        candidate.type === 'text' && NAME_FIELD_KEYS.has(candidate.key)
    );
    if (field) return field.key;
  }
  return undefined;
}

@Injectable({
  providedIn: 'root',
})
export class WorldbuildingService {
  private readonly publicContext = inject(PublicProjectContextService);
  private publicGeneration = 0;

  /** Public documents are transient and must not survive leaving their project. */
  disconnectPublicConnections(): void {
    this.publicGeneration++;
    for (const [key, connection] of this.connections) {
      if (connection.indexeddbProvider) continue;
      connection.provider?.destroy();
      connection.ydoc.destroy();
      this.connections.delete(key);
    }
  }

  /**
   * Closes every entry of a project, before its databases are deleted: a kept
   * document would go on showing the old content and store nothing. An entry
   * opened later is read anew.
   */
  async closeProject(username: string, slug: string): Promise<void> {
    const isOwn = ([key]: [string, unknown]) =>
      key.startsWith(`${username}:${slug}:`);
    // One that is being opened would be kept as well.
    await Promise.allSettled(
      [...this.pendingConnections].filter(isOwn).map(([, opening]) => opening)
    );
    const own = [...this.connections].filter(isOwn);
    // Forgotten first, so nobody gets one of them while the databases close.
    for (const [key, connection] of own) {
      connection.isClosed = true;
      this.connections.delete(key);
      this.unconnected.delete(key);
    }
    await Promise.allSettled(
      own.map(async ([, { provider, indexeddbProvider, ydoc }]) => {
        // Before the socket goes, which tells whether the server has everything
        const closing = indexeddbProvider?.close();
        provider?.destroy();
        await closing;
        ydoc.destroy();
      })
    );
  }

  private readonly setupService = inject(SetupService);
  private readonly syncProviderFactory = inject(ElementSyncProviderFactory);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly versionCompatibility = inject(VersionCompatibilityService);
  private readonly syncAddress = inject(SyncAddressService);
  private readonly logger = inject(LoggerService);
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly destroyRef = inject(DestroyRef);

  /** @internal Wrapped for testability — esbuild inlines local modules, so vi.mock can't intercept them */
  private readonly createAuthWsProvider = createAuthenticatedWebsocketProvider;
  /** @internal */
  private readonly setupWsReauth = setupReauthentication;

  // Per-element worldbuilding data connections (each element has its own Yjs doc)
  private readonly connections = new Map<string, WorldbuildingConnection>();

  /** When the attempts to connect that are under way began. */
  private readonly attempts = new Map<WorldbuildingConnection, number>();

  /** Elements that were opened while the server could not be reached. */
  private readonly unconnected = new Map<string, WorldbuildingConnection>();
  private readonly reconnects = new ReconnectScheduler({
    attempt: () => this.connectWaitingElements(),
    log: message =>
      this.logger.info(
        'WorldbuildingService',
        `${message} (${this.unconnected.size} elements)`
      ),
  });

  /**
   * Counts up when an open, empty element gets its content or may be opened
   * without any. A page that waits for either looks again then.
   */
  private readonly contentArrivalsSignal = signal(0);
  readonly contentArrivals = this.contentArrivalsSignal.asReadonly();

  /**
   * Emits the connection key (username:slug:elementId) whenever a local edit
   * is applied to a worldbuilding element. Used by AutoSnapshotService to track
   * which elements were modified during a session.
   */
  readonly localEdit$ = new Subject<string>();

  // Pending connection promises to prevent race conditions
  private readonly pendingConnections = new Map<
    string,
    Promise<Y.Map<unknown>>
  >();

  // Current sync provider (used for schema library access)
  private syncProvider: IElementSyncProvider | null = null;
  private schemasCache: ElementTypeSchema[] = [];
  private schemasSubscription: Subscription | null = null;

  /** Reactive schema signal, updated whenever the sync provider emits */
  private readonly schemasCacheSignal = signal<ElementTypeSchema[]>([]);
  /** Exposed as readonly for reactive consumers */
  readonly schemas = this.schemasCacheSignal.asReadonly();

  constructor() {
    this.destroyRef.onDestroy(() => this.reconnects.stop());
  }

  /**
   * Set the sync provider for schema library access.
   * Called by ProjectStateService when a project is loaded.
   */
  setSyncProvider(provider: IElementSyncProvider | null): void {
    // Clean up existing subscription
    if (this.schemasSubscription) {
      this.schemasSubscription.unsubscribe();
      this.schemasSubscription = null;
    }

    this.syncProvider = provider;
    if (provider) {
      this.schemasCache = provider.getSchemas();
      this.schemasCacheSignal.set(provider.getSchemas());
      // Subscribe to schema changes
      this.schemasSubscription = provider.schemas$.subscribe(schemas => {
        this.schemasCache = schemas;
        this.schemasCacheSignal.set(schemas);
      });
    } else {
      this.schemasCache = [];
      this.schemasCacheSignal.set([]);
    }
  }

  /**
   * Get the sync provider (for internal use)
   */
  private getSyncProvider(): IElementSyncProvider | null {
    return this.syncProvider;
  }

  /**
   * Build a connection key for the connections map.
   * Includes project context to prevent cross-project collisions.
   */
  private buildConnectionKey(
    elementId: string,
    username: string,
    slug: string
  ): string {
    return `${this.publicContext.active() ? 'public:' : ''}${username}:${slug}:${elementId}`;
  }

  /** Where this browser stores the document of an element. */
  private databaseName(
    elementId: string,
    username: string,
    slug: string
  ): string {
    return this.storageContext.prefixDocumentId(
      `worldbuilding:${username}:${slug}:${elementId}`
    );
  }

  /**
   * Return all schemas currently loaded for the active project.
   * Useful for populating filter dropdowns, schema pickers, etc.
   */
  getSchemas(): ElementTypeSchema[] {
    return this.schemas();
  }

  /**
   * Quick lookup for a schema by ID from the current cache.
   * This is a lightweight method for synchronous icon resolution.
   * @param schemaId - The schema ID to look up
   */
  getSchemaById(schemaId: string): ElementTypeSchema | null {
    return this.schemasCache.find(s => s.id === schemaId) ?? null;
  }

  /**
   * Resolve the Material icon for a worldbuilding schema, falling back to
   * the generic `category` icon for unknown or missing schema IDs.
   * @param schemaId - The schema ID to resolve (e.g. 'character-v1')
   */
  getSchemaIcon(schemaId: string | undefined): string {
    if (!schemaId) return 'category';
    return this.getSchemaById(schemaId)?.icon ?? 'category';
  }

  /**
   * Set up real-time collaboration for a worldbuilding element
   * @param elementId - The element ID
   * @param username - Project username
   * @param slug - Project slug
   * @param isNew - Whether the element was made here a moment ago
   */
  private async setupCollaboration(
    elementId: string,
    username: string,
    slug: string,
    isNew = false
  ): Promise<Y.Map<unknown>> {
    // Create a unique connection key that includes project context
    const connectionKey = this.buildConnectionKey(elementId, username, slug);

    // Check for existing connection first (fast path)
    const existingConnection = this.connections.get(connectionKey);
    if (existingConnection) {
      this.connectAfterSignIn(connectionKey, existingConnection);
      return existingConnection.dataMap;
    }

    // Check for pending connection setup (race condition prevention)
    const pendingPromise = this.pendingConnections.get(connectionKey);
    if (pendingPromise) {
      return pendingPromise;
    }

    // Create the connection setup promise
    const setupPromise = this.createConnection(
      connectionKey,
      elementId,
      username,
      slug,
      isNew
    );
    this.pendingConnections.set(connectionKey, setupPromise);

    try {
      const dataMap = await setupPromise;
      return dataMap;
    } finally {
      // Clean up pending promise after it resolves
      this.pendingConnections.delete(connectionKey);
    }
  }

  private async createConnection(
    connectionKey: string,
    elementId: string,
    username: string,
    slug: string,
    isNew: boolean
  ): Promise<Y.Map<unknown>> {
    const publicView = this.publicContext.active();
    const generation = this.publicGeneration;
    const ydoc = publicView
      ? new Y.Doc()
      : createEntryDoc(() => this.getRowName(elementId));
    const dataMap = ydoc.getMap('worldbuilding');
    const identityMap = ydoc.getMap('identity');
    const schemaMap = ydoc.getMap('schema');

    // Initialize IndexedDB provider for offline persistence. The database is
    // named after the project (no cross-project collisions) under the active
    // profile's prefix (no cross-profile sharing); the WebSocket doc id is
    // unprefixed.
    const dbKey = this.databaseName(elementId, username, slug);
    const wsUrl = this.setupService.getWebSocketUrl();
    const connection: WorldbuildingConnection = {
      ydoc,
      dataMap,
      identityMap,
      schemaMap,
      indexeddbProvider: null,
      openSocket: () =>
        this.tryCreateWebSocketProvider(wsUrl, elementId, username, slug, ydoc),
      providerListeners: new Set(),
    };
    const indexeddbProvider = publicView
      ? null
      : this.documentStorage.open(dbKey, ydoc, {
          isSent: () => !!connection.provider?.synced,
        });
    connection.indexeddbProvider = indexeddbProvider;

    const storedCopy = this.readStoredCopy(indexeddbProvider);
    // One that takes long may join later: the server may have the content
    await waitAtMost(storedCopy, INDEXEDDB_SYNC_TIMEOUT);

    // Links the windows of this browser, as DocumentService does for chapters.
    // Without a server nothing else does: each would go on from the copy it has
    // read, and of two changes to one field Yjs keeps one. Opened once that
    // copy is there, to offer it to the others. Closes with the document.
    const otherWindows = publicView
      ? null
      : new BroadcastSyncProvider(dbKey, ydoc);

    if (publicView) {
      await this.connectPublicView(connection, generation);
    } else if (isNew) {
      // Nobody else has content for it. A server that doesn't answer must not
      // keep it from being stored, or it is unknown after a restart.
      void this.connectElement(connectionKey, connection);
    } else {
      await this.waitForServer(connectionKey, connection);
      // Neither is it new while its stored copy is still being read. With the
      // server's content here that copy may join later.
      if (!connection.provider?.synced || !hasContent(ydoc)) await storedCopy;
    }

    // Track local edits for auto-snapshots (same pattern as DocumentService)
    ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
      // Skip updates from IndexedDB (loading persisted state), from the
      // WebSocket provider (remote edits), from another window (which counts
      // them itself) or from Cloud Sync (another device's edit, already in the
      // cloud), and what the app filled in by itself. Everything else is a
      // local edit.
      if (
        !publicView &&
        origin !== indexeddbProvider &&
        origin !== connection.provider &&
        origin !== otherWindows &&
        origin !== CLOUD_SYNC_ORIGIN &&
        origin !== PREPARED_ORIGIN
      ) {
        this.localEdit$.next(connectionKey);
        this.keepConnected(connectionKey, connection);
      }
    });
    if (!hasContent(ydoc)) {
      ydoc.once('update', () => this.contentArrivalsSignal.update(n => n + 1));
    }

    this.connections.set(connectionKey, connection);

    return dataMap;
  }

  /** The element's name in the project tree. */
  private getRowName(elementId: string): string | undefined {
    return this.syncProvider?.getElements().find(row => row.id === elementId)
      ?.name;
  }

  /**
   * Resolves once the element's stored copy has been read, or when the browser
   * can't read it.
   */
  private async readStoredCopy(
    indexeddbProvider: DocumentPersistence | null
  ): Promise<void> {
    try {
      await indexeddbProvider?.whenSynced;
    } catch (error) {
      this.logger.warn(
        'WorldbuildingService',
        `Could not read ${indexeddbProvider?.name}`,
        error
      );
    }
  }

  /**
   * Connects a public project's element and waits for its content. When that
   * fails, or the project was closed meanwhile, closes the socket and the
   * document and rejects.
   */
  private async connectPublicView(
    connection: WorldbuildingConnection,
    generation: number
  ): Promise<void> {
    const requireOpenProject = () => {
      if (generation !== this.publicGeneration) {
        throw new Error('Public project connection was closed');
      }
    };
    try {
      connection.provider = await connection.openSocket();
      requireOpenProject();
      if (connection.provider) await waitForWebSocketSync(connection.provider);
      requireOpenProject();
    } catch (error) {
      connection.provider?.destroy();
      connection.ydoc.destroy();
      throw error;
    }
  }

  /**
   * Connects an element's socket. Callers share an attempt that is under way.
   * An element that can't be connected now is tried again later: its document
   * is kept for the session, so it would not sync until the page is reloaded.
   */
  private connectElement(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): Promise<ReconnectAttemptResult> {
    if (connection.connecting) return connection.connecting;
    this.attempts.set(connection, Date.now());
    connection.connecting = this.attemptToConnect(
      connectionKey,
      connection
    ).then(result => {
      connection.connecting = undefined;
      this.attempts.delete(connection);
      if (connection.isClosed) {
        connection.provider?.destroy();
        return 'stop';
      }
      // Goes to the end, so the others get their turn first.
      this.unconnected.delete(connectionKey);
      if (result !== 'connected' && result !== 'stop') {
        this.connectLater(connectionKey, connection);
      }
      return result;
    });
    return connection.connecting;
  }

  /** Leaves an element to {@link reconnects}. */
  private connectLater(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): void {
    this.unconnected.set(connectionKey, connection);
    if (!this.destroyRef.destroyed) this.reconnects.start();
  }

  /**
   * Whether the server leaves an attempt to connect waiting. That lasts for
   * half a minute when its address is out of reach but nothing says so: away
   * from a home server, or on a network that asks for a sign-in first.
   */
  private isServerSilent(): boolean {
    const limit = Date.now() - NEWER_CONTENT_TIMEOUT;
    return [...this.attempts.values()].some(since => since <= limit);
  }

  /**
   * Connects an element and waits for what the server has, so that callers
   * don't read an empty dataMap and take the element for a new one. A server
   * that doesn't answer is waited for once and not again for every element:
   * what is on this device can be used, and the socket may come later.
   */
  private async waitForServer(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): Promise<void> {
    if (!connection.provider && this.isServerSilent()) {
      if (!connection.connecting) this.connectLater(connectionKey, connection);
      return;
    }
    const connecting = connection.provider
      ? Promise.resolve()
      : this.connectElement(connectionKey, connection);
    await waitAtMost(
      connecting.then(() => this.waitForFirstSync(connection.provider)),
      hasContent(connection.ydoc) ? NEWER_CONTENT_TIMEOUT : FIRST_SYNC_TIMEOUT
    );
  }

  /**
   * Gives an element a new socket after the server refused the one it had:
   * y-websocket never opens a refused one again. A passing refusal, such as a
   * line that stalled, is tried again like a server that was away.
   */
  private replaceRefused(
    connectionKey: string,
    refused: WebsocketProvider
  ): void {
    const connection = this.connections.get(connectionKey);
    if (connection?.provider !== refused) return;
    connection.provider = undefined;
    refused.destroy();
    if (this.publicContext.active()) return;
    this.connectLater(connectionKey, connection);
  }

  /**
   * Connects an element that the server refused for good once there is another
   * token: the session had run out, and the user has signed in again.
   */
  private connectAfterSignIn(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): void {
    const { provider, connecting, triedToken } = connection;
    if (provider || connecting || this.publicContext.active()) return;
    if (this.unconnected.has(connectionKey)) return;
    if (triedToken === this.currentToken()) return;
    void this.connectElement(connectionKey, connection);
  }

  /** The token of the active profile, or null without a server. */
  private currentToken(): string | null {
    const wsUrl = this.setupService.getWebSocketUrl();
    return wsUrl ? this.authTokenService.getTokenForUrl(wsUrl) : null;
  }

  /** From now on the element is connected even if many others are waiting. */
  private keepConnected(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): void {
    connection.isInUse = true;
    if (this.unconnected.has(connectionKey) && !this.destroyRef.destroyed) {
      this.reconnects.start();
    }
  }

  private async attemptToConnect(
    connectionKey: string,
    connection: WorldbuildingConnection
  ): Promise<ReconnectAttemptResult> {
    connection.triedToken = this.currentToken();
    try {
      const provider = await connection.openSocket();
      if (!provider) return 'stop';
      connection.provider = provider;
      provider.on('closed', () => this.replaceRefused(connectionKey, provider));
      provider.on('sync', (isSynced: boolean) => {
        if (isSynced && !hasContent(connection.ydoc))
          this.noteEmpty(connection);
      });
      for (const listener of connection.providerListeners) listener(provider);
      connection.providerListeners.clear();
      return 'connected';
    } catch (error) {
      console.error(
        '[WorldbuildingService] Failed to create authenticated WebSocket:',
        error
      );
      return retryAfterInitialConnectFailure(error);
    }
  }

  /**
   * The server has no content for the element, or somebody wants an empty
   * sheet: it can be opened as it is.
   */
  private noteEmpty(connection: WorldbuildingConnection): void {
    connection.mayOpenEmpty = true;
    const { indexeddbProvider } = connection;
    // Without a working database it only counts for this session.
    if (indexeddbProvider) noteKnownEmpty(indexeddbProvider).catch(() => {});
    this.contentArrivalsSignal.update(count => count + 1);
  }

  /** One round of {@link reconnects}. */
  private async connectWaitingElements(): Promise<ReconnectAttemptResult> {
    let failure: ReconnectAttemptResult | undefined;
    await forEachConcurrent(
      this.elementsToConnect(),
      RECONNECT_CONCURRENCY,
      async ([connectionKey, connection]) => {
        // While the server can't be reached, the rest of the round is no use.
        // The sockets of a public project carry no account.
        if (failure || this.publicContext.active()) return;
        const result = await this.connectElement(connectionKey, connection);
        if (result !== 'connected' && result !== 'stop') failure = result;
      }
    );
    return (
      failure ?? (this.elementsToConnect().length > 0 ? 'retry' : 'connected')
    );
  }

  /** Those in use first, then as many of the others as there is room for. */
  private elementsToConnect(): [string, WorldbuildingConnection][] {
    const waiting = [...this.unconnected];
    const connected = [...this.connections.values()].filter(
      ({ provider }) => provider
    );
    const room = MAX_SOCKETS_OF_READ_ELEMENTS - connected.length;
    return [
      ...waiting.filter(([, { isInUse }]) => isInUse),
      ...waiting
        .filter(([, { isInUse }]) => !isInUse)
        .slice(0, Math.max(0, room)),
    ];
  }

  /** Resolves once a socket has synced, or after a while if it doesn't. */
  private async waitForFirstSync(
    provider: WebsocketProvider | undefined
  ): Promise<void> {
    if (!provider || provider.synced) return;
    await new Promise<void>(resolve => {
      const onSync = (isSynced: boolean) => {
        if (isSynced) {
          provider.off('sync', onSync);
          clearTimeout(timeoutId);
          resolve();
        }
      };
      provider.on('sync', onSync);
      // Safety timeout — don't block forever if server is unreachable
      const timeoutId = setTimeout(() => {
        provider.off('sync', onSync);
        resolve();
      }, FIRST_SYNC_TIMEOUT);
    });
  }

  /**
   * Connect an element's document. Undefined when it should not be: another
   * profile mode, no token, or a server this version can't sync with. `wsUrl`
   * is that of the profile the document was opened in, so a later attempt
   * never connects it to another one's server.
   */
  private async tryCreateWebSocketProvider(
    wsUrl: string | null,
    elementId: string,
    username: string,
    slug: string,
    ydoc: Y.Doc
  ): Promise<WebsocketProvider | undefined> {
    const mode = this.setupService.getMode();
    if (mode !== 'server' || !wsUrl || !username || !slug) {
      return undefined;
    }

    const authToken = this.publicContext.active()
      ? 'public-view'
      : this.authTokenService.getTokenForUrl(wsUrl);
    const syncBlocked =
      !this.publicContext.active() && this.versionCompatibility.syncBlocked();
    if (!authToken || syncBlocked) {
      return undefined;
    }

    // Build full document ID in format: username:slug:elementId/
    // Note: trailing slash is required to match backend document ID format
    const formattedId = `${username}:${slug}:${elementId}/`.replace(/^\/+/, '');
    const fullWsUrl = this.syncAddress.socketUrl(wsUrl, formattedId);

    const provider = await this.createAuthWsProvider(
      fullWsUrl,
      '', // Empty room name - documentId is already in URL
      ydoc,
      authToken,
      {}
    );

    // y-websocket reconnects on its own after any drop, but only sends
    // binary frames. Without this the reconnected socket never sends the
    // token, the server closes it as an auth timeout (a transient close, so
    // y-websocket reconnects again) and the loop runs for as long as the
    // element stays open. Only the token of the profile whose server this
    // socket is connected to is sent.
    this.setupWsReauth(
      provider,
      () =>
        this.publicContext.active()
          ? 'public-view'
          : this.authTokenService.getTokenForUrl(fullWsUrl),
      error => {
        this.logger.warn(
          'WorldbuildingService',
          `WebSocket re-authentication failed for ${elementId}: ${error}`
        );
        // The caller still disconnects this socket right after this.
        queueMicrotask(() =>
          this.replaceRefused(
            this.buildConnectionKey(elementId, username, slug),
            provider
          )
        );
      }
    );

    return provider;
  }

  /**
   * Whether this device can tell what an element says: its content is here, or
   * the server was asked and has none. Until then the element must not be
   * shown as an empty sheet. Asks the server again if it could not be reached,
   * and keeps the element connected from then on.
   */
  async isContentKnown(
    elementId: string,
    username: string,
    slug: string
  ): Promise<boolean> {
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const wasOpen = this.connections.has(connectionKey);
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return true;
    this.keepConnected(connectionKey, connection);
    // Opening it has waited already.
    const waiting = wasOpen
      ? this.waitForServer(connectionKey, connection)
      : undefined;
    if (hasContent(connection.ydoc)) return true;
    await waiting;
    if (connection.provider?.synced || hasContent(connection.ydoc)) return true;
    const { indexeddbProvider } = connection;
    if (connection.mayOpenEmpty) return true;
    if (!indexeddbProvider) return false;
    // In a Browser profile this device has all there is, if it can be read
    if (this.setupService.getMode() === 'local') {
      return indexeddbProvider.isLoaded();
    }
    return isKnownEmpty(indexeddbProvider).catch(() => false);
  }

  /**
   * Whether an open element is empty because this browser can't read its copy.
   * It is read again and again, see {@link contentArrivals}.
   */
  isUnreadable(elementId: string, username: string, slug: string): boolean {
    return this.documentStorage.isUnreadable(
      this.databaseName(elementId, username, slug)
    );
  }

  /**
   * Opens an element as an empty sheet although its content isn't here,
   * because somebody asked for that. What they enter is merged with the rest
   * once it arrives.
   */
  async openAsEmpty(
    elementId: string,
    username: string,
    slug: string
  ): Promise<void> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (connection) this.noteEmpty(connection);
  }

  /**
   * Get the Yjs document for a worldbuilding element.
   *
   * Returns the active connection's ydoc if connected, or null if not connected.
   * Unlike prose documents, worldbuilding docs are always loaded via setupCollaboration.
   *
   * @param elementId - The element ID
   * @param username - Project username
   * @param slug - Project slug
   * @returns The Yjs document or null if not connected
   */
  getYDoc(elementId: string, username: string, slug: string): Y.Doc | null {
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey);
    if (connection) {
      return connection.ydoc;
    }
    return null;
  }

  /**
   * Get the worldbuilding data for an element from its YJS document
   */
  async getWorldbuildingData(
    elementId: string,
    username: string,
    slug: string
  ): Promise<Record<string, unknown> | null> {
    const dataMap = await this.setupCollaboration(elementId, username, slug);
    const jsonData = dataMap.toJSON();

    return jsonData || null;
  }

  /**
   * Observe changes to a worldbuilding element's Yjs data
   * @param elementId - The element ID to observe
   * @param callback - Function called when data changes
   * @returns Cleanup function to stop observing
   */
  async observeChanges(
    elementId: string,
    callback: (data: Record<string, unknown>) => void,
    username: string,
    slug: string
  ): Promise<() => void> {
    const dataMap = await this.setupCollaboration(elementId, username, slug);

    const observer = () => {
      const jsonData = dataMap.toJSON();
      callback(jsonData);
    };

    // Also of a single field in a group
    dataMap.observeDeep(observer);

    // Return cleanup function
    return () => {
      dataMap.unobserveDeep(observer);
    };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Identity Data (common fields for all worldbuilding elements)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the identity data for a worldbuilding element
   */
  async getIdentityData(
    elementId: string,
    username: string,
    slug: string
  ): Promise<WorldbuildingIdentity> {
    await this.setupCollaboration(elementId, username, slug);
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey);
    if (!connection) {
      return {};
    }

    return this.readIdentity(connection.identityMap);
  }

  private readIdentity(map: Y.Map<unknown>): WorldbuildingIdentity {
    // Imports before `ArchiveWorldbuildingData.identity` stored a group of
    // fields called "description" here.
    const textOf = (key: string) => {
      const value = map.get(key);
      return typeof value === 'string' ? value : undefined;
    };
    return {
      image: textOf('image'),
      description: textOf('description'),
      appearance: this.readAppearance(map),
    };
  }

  private readAppearance(map: Y.Map<unknown>): ElementAppearance | undefined {
    const raw = map.get('appearance');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    // The appearance is stored as a nested Y.Map; normalise to a plain
    // object so we can read each region.
    const source =
      raw instanceof Y.Map
        ? (raw.toJSON() as Record<string, unknown>)
        : (raw as Record<string, unknown>);
    const result: ElementAppearance = {};
    for (const region of ['menu', 'content'] as const) {
      const setting = source[region];
      if (setting && typeof setting === 'object' && !Array.isArray(setting)) {
        const s = setting as Record<string, unknown>;
        const type = s['type'] as BackgroundType;
        const mode = s['mode'] as BackgroundMode;
        if (
          (type === 'color' || type === 'gradient' || type === 'image') &&
          (mode === 'auto' || mode === 'manual')
        ) {
          result[region] = {
            type,
            mode,
            value: s['value'] as string | undefined,
            light: s['light'] as string | undefined,
            dark: s['dark'] as string | undefined,
            intensity:
              typeof s['intensity'] === 'number' ? s['intensity'] : undefined,
          };
        }
      }
    }
    return result.menu || result.content ? result : undefined;
  }

  /**
   * Save identity data for a worldbuilding element
   */
  async saveIdentityData(
    elementId: string,
    data: Partial<WorldbuildingIdentity>,
    username: string,
    slug: string
  ): Promise<void> {
    await this.setupCollaboration(elementId, username, slug);
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey);
    if (!connection) {
      return;
    }

    const identityMap = connection.identityMap;
    connection.ydoc.transact(() => {
      if (data.image !== undefined) {
        enterValue(identityMap, 'image', data.image);
      } else if ('image' in data) {
        // An explicit `image: undefined` clears the identity image.
        identityMap.delete('image');
      }
      if (data.description !== undefined) {
        enterValue(identityMap, 'description', data.description);
      }
      if (data.appearance !== undefined) {
        // The form sends both places. One that nobody changed is not stored
        // again, so that it gives way to what another device has there.
        const shown: Record<string, unknown> = {
          ...this.readAppearance(identityMap),
        };
        const changed = Object.entries(data.appearance).filter(
          ([region, setting]) =>
            stableStringify(setting) !== stableStringify(shown[region])
        );
        if (changed.length > 0) {
          this.setNestedYjsMap(
            identityMap,
            'appearance',
            Object.fromEntries(changed)
          );
        }
      }
    });
  }

  /**
   * Replace the identity image only while it still equals `expected`
   * (compare-and-set in one transaction). Returns whether it was replaced.
   */
  async replaceIdentityImage(
    elementId: string,
    expected: string,
    next: string,
    username: string,
    slug: string
  ): Promise<boolean> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return false;
    let replaced = false;
    connection.ydoc.transact(() => {
      if (connection.identityMap.get('image') !== expected) return;
      connection.identityMap.set('image', next);
      replaced = true;
    });
    return replaced;
  }

  /**
   * Store a nested object on a Y.Map as a nested Y.Map so each field syncs
   * individually (rather than the whole object being replaced).
   *
   * Missing keys are left untouched so a partial update (e.g. saving only
   * the `menu` region) does not wipe sibling data (e.g. `content`). The
   * identity panel is responsible for passing the full region object it
   * intends to write, including an empty region object to clear it.
   */
  private setNestedYjsMap(
    map: Y.Map<unknown>,
    key: string,
    value: Record<string, unknown>
  ): void {
    const nested = openGroup(map, key);
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined || v === null || v === APPEARANCE_DELETE) {
        nested.delete(k);
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        this.setNestedYjsMap(nested, k, v as Record<string, unknown>);
      } else if (v !== nested.get(k)) {
        enterValue(nested, k, v);
      }
    }
  }

  /**
   * Observe changes to identity data
   */
  async observeIdentityChanges(
    elementId: string,
    callback: (data: WorldbuildingIdentity) => void,
    username: string,
    slug: string
  ): Promise<() => void> {
    await this.setupCollaboration(elementId, username, slug);
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey);
    if (!connection) {
      return () => {};
    }

    const identityMap = connection.identityMap;
    const observer = () => callback(this.readIdentity(identityMap));

    identityMap.observeDeep(observer);
    return () => identityMap.unobserveDeep(observer);
  }

  /**
   * Save worldbuilding data to a YJS document
   */
  async saveWorldbuildingData(
    elementId: string,
    data: Record<string, unknown>,
    username: string,
    slug: string
  ): Promise<void> {
    const dataMap = await this.setupCollaboration(elementId, username, slug);
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey)!;

    // Perform transaction to update all fields
    connection.ydoc.transact(() => {
      let hasChanged = false;
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined && storeValue(dataMap, key, value)) {
          hasChanged = true;
        }
      }

      // Update lastModified timestamp
      if (hasChanged) dataMap.set('lastModified', new Date().toISOString());
    });
    // Data is automatically synced via WebSocket and IndexedDB
  }

  /**
   * Initialize a new worldbuilding element with default data
   * Uses the project's schema library to get the template
   *
   * Another device may have the element's real content, so all of this gives
   * way to what a person enters. Empty fields are not stored at all. With
   * `isNew` the element was made here a moment ago.
   */
  async initializeWorldbuildingElement(
    element: Element,
    username: string,
    slug: string,
    isNew = false
  ): Promise<void> {
    if (!element.id || !isWorldbuildingType(element.type)) {
      return;
    }

    const dataMap = await this.setupCollaboration(
      element.id,
      username,
      slug,
      isNew
    );

    // Check if already initialized (has a 'schemaId' field)
    if (dataMap.has('schemaId')) {
      this.logger.debug(
        'WorldbuildingService',
        `Element ${element.id} already initialized, skipping`
      );
      return;
    }

    this.logger.debug(
      'WorldbuildingService',
      `Initializing element ${element.id}`
    );

    // Get the schema from the project's template library
    const projectKey = username && slug ? `${username}:${slug}` : 'default';
    const schemaId = element.schemaId;

    if (!schemaId) {
      return;
    }

    // Check if schema library is empty and auto-load defaults if needed
    const schema = this.getSchemaFromLibrary(
      projectKey,
      schemaId,
      username,
      slug
    );

    const connectionKey = this.buildConnectionKey(element.id, username, slug);
    const connection = this.connections.get(connectionKey)!;
    this.keepConnected(connectionKey, connection);

    const prepare = (map: Y.Map<unknown>, key: string, value: unknown) => {
      if (!map.has(key)) map.set(key, value);
    };

    writePrepared(connection.ydoc, () => {
      // Set common fields
      prepare(dataMap, 'id', element.id);
      prepare(dataMap, 'name', element.name);
      prepare(dataMap, 'createdDate', new Date().toISOString());
      if (!schema) return;

      // Store the schema ID reference and the element's own schema copy
      prepare(dataMap, 'schemaId', schema.id);
      if (!connection.schemaMap.has(SCHEMA_SNAPSHOT_KEY)) {
        this.writeSchemaCopy(connection.schemaMap, schema);
      }
      // A relationship field's value is its relationships, never a key in
      // the data map, so a default for one is not copied.
      const relationshipKeys = new Set(
        relationshipFieldsOfSchema(schema).map(field => field.key)
      );
      Object.entries(schema.defaultValues ?? {}).forEach(([key, value]) => {
        if (!relationshipKeys.has(key)) prepare(dataMap, key, value);
      });

      // Copy the schema's default appearance into the element's identity so
      // new elements start themed; it can be overridden per element later.
      if (schema.defaultAppearance) {
        prepare(connection.identityMap, 'appearance', schema.defaultAppearance);
      }

      // Copy the schema's default identity image so new elements start with it.
      if (schema.defaultImage) {
        prepare(connection.identityMap, 'image', schema.defaultImage);
      }

      // The schema's own name field (e.g. a Character's required Full Name)
      // starts as the name given on creation. It is a one-off copy: the two
      // can differ after an edit.
      const nameFieldKey = primaryNameFieldKey(schema);
      if (nameFieldKey && element.name && !dataMap.get(nameFieldKey)) {
        dataMap.set(nameFieldKey, element.name);
      }
    });
  }

  /**
   * Get a list of all elements of a specific worldbuilding type
   */
  getElementsOfType(_type: ElementType): Promise<Element[]> {
    // This would typically query from the project state service
    // For now, returning empty array as placeholder
    return Promise.resolve([]);
  }

  /**
   * Search for related elements (for linking)
   */
  searchRelatedElements(
    _query: string,
    _types?: ElementType[]
  ): Promise<Element[]> {
    // This would typically perform a search across elements
    // For now, returning empty array as placeholder
    return Promise.resolve([]);
  }

  /**
   * Export worldbuilding data to JSON
   */
  async exportToJSON(
    elementId: string,
    username: string,
    slug: string
  ): Promise<string> {
    const data = await this.getWorldbuildingData(elementId, username, slug);
    return JSON.stringify(data, null, 2);
  }

  /**
   * Import worldbuilding data from JSON
   */
  async importFromJSON(
    elementId: string,
    jsonData: string,
    username: string,
    slug: string
  ): Promise<void> {
    try {
      const data = JSON.parse(jsonData) as Record<string, unknown>;
      await this.saveWorldbuildingData(elementId, data, username, slug);
    } catch (error) {
      console.error('Error importing worldbuilding data:', error);
      throw new Error('Invalid JSON data', { cause: error });
    }
  }

  /**
   * Get a schema from the project's library by element type.
   * Uses the sync provider's schema cache.
   */
  getSchemaFromLibrary(
    _projectKey: string,
    schemaId: string,
    _username?: string,
    _slug?: string
  ): ElementTypeSchema | null {
    // Use the sync provider's schema cache
    const schemas = this.schemasCache;

    if (schemas.length === 0) {
      console.warn('[SchemaLibrary] No schemas found in library');
      return null;
    }

    const schema = schemas.find(s => s.id === schemaId);
    if (!schema) {
      console.warn(
        `[SchemaLibrary] No schema found for ID "${schemaId}". Available: ${schemas.map(s => s.id).join(', ')}`
      );
      return null;
    }

    return schema;
  }

  /**
   * Check if the schema library is empty.
   * Uses the sync provider's schema cache.
   */
  isSchemaLibraryEmpty(): boolean {
    return this.schemasCache.length === 0;
  }

  /**
   * Clone a template in the project's schema library
   * Creates a new custom template based on an existing one
   */
  cloneTemplate(
    sourceSchemaId: string,
    newName: string,
    newDescription?: string
  ): ElementTypeSchema {
    // Find source schema from cache by ID
    const sourceSchema = this.schemasCache.find(s => s.id === sourceSchemaId);
    if (!sourceSchema) {
      throw new Error(`Template with ID ${sourceSchemaId} not found`);
    }

    // Create a new unique ID for the cloned template
    const timestamp = Date.now();
    const newId = `custom-${timestamp}`;
    const now = new Date().toISOString();

    // Deep-clone the tabs so the copy never mutates the source template.
    // Relationship fields get fresh backing-type ids so the clone manages its
    // own relationship types instead of sharing the source's.
    const clonedTabs = structuredClone(sourceSchema.tabs);
    for (const tab of clonedTabs) {
      for (const field of tab.fields ?? []) {
        if (field.type === 'relationship' && field.relationshipTypeId) {
          field.relationshipTypeId = `fieldrel-${nanoid(10)}`;
        }
      }
    }

    // Clone the schema as a plain object
    const clonedSchema: ElementTypeSchema = {
      id: newId,
      name: newName,
      icon: sourceSchema.icon,
      description: newDescription || `Clone of ${sourceSchema.name}`,
      version: 1,
      tabs: clonedTabs,
      defaultValues: sourceSchema.defaultValues
        ? structuredClone(sourceSchema.defaultValues)
        : undefined,
      defaultAppearance: sourceSchema.defaultAppearance
        ? structuredClone(sourceSchema.defaultAppearance)
        : undefined,
      defaultImage: sourceSchema.defaultImage,
      createdAt: now,
      updatedAt: now,
    };

    // Save via sync provider
    if (this.syncProvider) {
      const allSchemas = [...this.schemasCache, clonedSchema];
      this.syncProvider.updateSchemas(allSchemas);
      // Update local cache immediately
      this.schemasCache = allSchemas;
      this.schemasCacheSignal.set(allSchemas);
    } else {
      throw new Error('No sync provider available');
    }

    return clonedSchema;
  }

  /**
   * Delete a template from the library.
   * All templates are now deletable since they're stored per-project.
   */
  deleteTemplate(schemaId: string): void {
    const schemaExists = this.schemasCache.some(s => s.id === schemaId);
    if (!schemaExists) {
      throw new Error(`Template with ID ${schemaId} not found`);
    }

    // Remove from schemas and update via sync provider
    if (this.syncProvider) {
      const filteredSchemas = this.schemasCache.filter(s => s.id !== schemaId);
      this.syncProvider.updateSchemas(filteredSchemas);
      // Update local cache immediately
      this.schemasCache = filteredSchemas;
      this.schemasCacheSignal.set(filteredSchemas);
    } else {
      throw new Error('No sync provider available');
    }
  }

  /**
   * Update a template in the library.
   * All templates are now editable since they're stored per-project.
   */
  updateTemplate(
    schemaId: string,
    updates: Partial<ElementTypeSchema>
  ): ElementTypeSchema {
    const schemaIndex = this.schemasCache.findIndex(s => s.id === schemaId);
    if (schemaIndex === -1) {
      throw new Error(`Template with ID ${schemaId} not found`);
    }

    const existingSchema = this.schemasCache[schemaIndex];

    // Create updated schema
    const updatedSchema: ElementTypeSchema = {
      ...existingSchema,
      ...updates,
      // Preserve immutable fields
      id: existingSchema.id,
      createdAt: existingSchema.createdAt,
      // Increment version
      version: (existingSchema.version || 1) + 1,
      updatedAt: new Date().toISOString(),
    };

    // Update via sync provider
    if (this.syncProvider) {
      const allSchemas = [...this.schemasCache];
      allSchemas[schemaIndex] = updatedSchema;
      this.syncProvider.updateSchemas(allSchemas);
      // Update local cache immediately
      this.schemasCache = allSchemas;
      this.schemasCacheSignal.set(allSchemas);
    } else {
      throw new Error('No sync provider available');
    }

    return updatedSchema;
  }

  /**
   * Get the icon for an element type (built-in or custom)
   * For custom types, looks up the icon from the schema library
   * For built-in types, returns the default icon
   */
  getIconForType(
    elementType: string,
    username?: string,
    slug?: string
  ): string {
    // Default icons for built-in types
    const builtInIcons: Record<string, string> = {
      CHARACTER: 'person',
      LOCATION: 'place',
      WB_ITEM: 'category',
      MAP: 'map',
      RELATIONSHIP: 'diversity_1',
      PHILOSOPHY: 'auto_stories',
      CULTURE: 'groups',
      SPECIES: 'pets',
      SYSTEMS: 'settings',
      [ElementType.Item]: 'description',
      [ElementType.Folder]: 'folder',
      [ElementType.RelationshipChart]: 'hub',
      [ElementType.Canvas]: 'dashboard',
      [ElementType.Timeline]: 'timeline',
    };

    // Check if it's a built-in type
    if (builtInIcons[elementType]) {
      return builtInIcons[elementType];
    }

    // For custom types, look up in schema library
    if (elementType.startsWith('CUSTOM_') && username && slug) {
      try {
        const projectKey = `${username}:${slug}`;
        const schema = this.getSchemaFromLibrary(
          projectKey,
          elementType,
          username,
          slug
        );
        if (schema?.icon) {
          return schema.icon;
        }
      } catch {
        // Fallback to default icon on error
      }
    }

    // Fallback to default icon
    return 'description';
  }

  // ============================================================================
  // PUBLIC ABSTRACTION LAYER - Hide Yjs types from consumers
  // ============================================================================

  /**
   * Get the schema ID stored in a worldbuilding element.
   * Returns the schema ID reference, not the full schema.
   * Use getSchemaForElement() to get the full schema from the project library.
   * @param elementId - The element ID
   * @param username - Project username
   * @param slug - Project slug
   * @returns The schema ID string or null if not found
   */
  async getElementSchemaId(
    elementId: string,
    username: string,
    slug: string
  ): Promise<string | null> {
    try {
      await this.setupCollaboration(elementId, username, slug);
      const connectionKey = this.buildConnectionKey(elementId, username, slug);
      const connection = this.connections.get(connectionKey);
      if (!connection?.ydoc) {
        console.warn(`[Worldbuilding] No connection for element ${elementId}`);
        return null;
      }
      const dataMap = connection.ydoc.getMap('worldbuilding');
      const schemaId = (dataMap.get('schemaId') as string) || null;
      return schemaId;
    } catch {
      return null;
    }
  }

  /**
   * Get the schema a worldbuilding element should render: its own copy.
   * Elements without a copy yet (created before per-element schemas, or after
   * a revert) get the shared project schema copied in on the spot.
   */
  async getSchemaForElement(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementTypeSchema | null> {
    const state = await this.getElementSchemaState(elementId, username, slug);
    return state?.schema ?? null;
  }

  /**
   * Resolve the element's schema copy and how it relates to the shared
   * project schema. Performs the recovery path when no copy exists: the
   * shared schema (by the element's `schemaId`) is copied into the element
   * doc and becomes the base. Returns null when the element has no schemaId
   * or the shared schema cannot be found and there is no copy to fall back on.
   */
  async getElementSchemaState(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementSchemaState | null> {
    await this.setupCollaboration(elementId, username, slug);
    const connectionKey = this.buildConnectionKey(elementId, username, slug);
    const connection = this.connections.get(connectionKey);
    if (!connection) return null;

    const schemaId = (connection.dataMap.get('schemaId') as string) || null;
    if (!schemaId) {
      console.warn(
        `[Worldbuilding] No schema ID found for element ${elementId}`
      );
      return null;
    }

    const shared = this.getSchemaById(schemaId);
    let copy = this.readSchemaCopy(connection.schemaMap);

    if (!copy) {
      if (!shared) {
        console.warn(
          `[Worldbuilding] Shared schema ${schemaId} not found and element ${elementId} has no schema copy`
        );
        return null;
      }
      if (this.publicContext.active()) {
        return this.buildSchemaState(
          structuredClone(shared),
          shared,
          connection.schemaMap
        );
      }
      writePrepared(connection.ydoc, () => {
        this.writeSchemaCopy(connection.schemaMap, shared);
      });
      noteReplaced(connection.schemaMap, SCHEMA_SNAPSHOT_KEY);
      copy = this.readSchemaCopy(connection.schemaMap)!;
    }

    return this.buildSchemaState(copy, shared, connection.schemaMap);
  }

  /**
   * Persist an edited schema copy for an element. The base hash is left
   * untouched so the element reads as "custom" until it is next synced.
   */
  async saveElementSchema(
    elementId: string,
    schema: ElementTypeSchema,
    username: string,
    slug: string
  ): Promise<ElementSchemaState | null> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return null;
    const { schemaMap } = connection;
    connection.ydoc.transact(() => {
      enterValue(schemaMap, SCHEMA_SNAPSHOT_KEY, structuredClone(schema));
      // The base it was changed from belongs to it.
      for (const key of [SCHEMA_BASE_HASH_KEY, SCHEMA_BASE_ID_KEY]) {
        if (isPrepared(schemaMap, key)) {
          enterValue(schemaMap, key, schemaMap.get(key));
        }
      }
    });
    connection.dataMap.set('lastModified', new Date().toISOString());
    return this.buildSchemaState(
      schema,
      this.getSchemaById(connection.dataMap.get('schemaId') as string),
      connection.schemaMap
    );
  }

  /**
   * Update an element's schema copy from the shared project schema. Shared
   * definitions win for tabs and fields present in both; local-only tabs and
   * fields are kept. The base hash is reset to the shared schema, so the
   * element reads as "shared" again unless it had local additions.
   */
  async syncElementSchema(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementSchemaState | null> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return null;
    const shared = this.getSchemaById(
      connection.dataMap.get('schemaId') as string
    );
    const copy = this.readSchemaCopy(connection.schemaMap);
    if (!shared || !copy) return null;

    const state = this.buildSchemaState(copy, shared, connection.schemaMap);
    const merged = state.isCustom
      ? mergeElementSchema(copy, shared)
      : structuredClone(shared);

    const { schemaMap } = connection;
    connection.ydoc.transact(() => {
      enterValue(schemaMap, SCHEMA_SNAPSHOT_KEY, merged);
      enterValue(schemaMap, SCHEMA_BASE_HASH_KEY, schemaContentHash(shared));
      enterValue(schemaMap, SCHEMA_BASE_ID_KEY, shared.id);
    });
    return this.buildSchemaState(merged, shared, connection.schemaMap);
  }

  /**
   * Discard the element's schema copy so it follows the shared schema again.
   * The copy is re-created from the shared schema immediately. When the
   * shared schema has been deleted the copy is kept: removing it would leave
   * nothing to re-create it from, and the element would render no fields.
   */
  async revertElementSchema(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementSchemaState | null> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return null;
    const shared = this.getSchemaById(
      connection.dataMap.get('schemaId') as string
    );
    if (!shared) {
      return this.getElementSchemaState(elementId, username, slug);
    }
    connection.ydoc.transact(() => {
      connection.schemaMap.delete(SCHEMA_SNAPSHOT_KEY);
      connection.schemaMap.delete(SCHEMA_BASE_HASH_KEY);
      connection.schemaMap.delete(SCHEMA_BASE_ID_KEY);
    });
    return this.getElementSchemaState(elementId, username, slug);
  }

  /**
   * Observe changes to the element's schema copy (e.g. a collaborator editing
   * the element schema). Returns an unsubscribe function.
   */
  async observeElementSchema(
    elementId: string,
    callback: (schema: ElementTypeSchema | null) => void,
    username: string,
    slug: string
  ): Promise<() => void> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return () => {};
    const observer = () => {
      callback(this.readSchemaCopy(connection.schemaMap));
    };
    connection.schemaMap.observe(observer);
    return () => connection.schemaMap.unobserve(observer);
  }

  /** Read the raw schema map for archive export. */
  async getElementSchemaCopy(
    elementId: string,
    username: string,
    slug: string
  ): Promise<{ schema: ElementTypeSchema; baseHash: string } | null> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return null;
    const schema = this.readSchemaCopy(connection.schemaMap);
    if (!schema) return null;
    return {
      schema,
      baseHash:
        (connection.schemaMap.get(SCHEMA_BASE_HASH_KEY) as string) ?? '',
    };
  }

  /**
   * Open an element's document for the text of its prose tabs, which share it
   * with the fields. The connection belongs to this service and stays open:
   * callers must not destroy the doc or the socket.
   */
  async openElementDocument(
    elementId: string,
    username: string,
    slug: string
  ): Promise<OpenElementDocument | null> {
    const connection = await this.requireConnection(elementId, username, slug);
    if (!connection) return null;
    return {
      ydoc: connection.ydoc,
      provider: connection.provider ?? null,
      onProvider: listener => {
        connection.providerListeners.add(listener);
        return () => connection.providerListeners.delete(listener);
      },
    };
  }

  private async requireConnection(
    elementId: string,
    username: string,
    slug: string
  ): Promise<WorldbuildingConnection | null> {
    await this.setupCollaboration(elementId, username, slug);
    return (
      this.connections.get(
        this.buildConnectionKey(elementId, username, slug)
      ) ?? null
    );
  }

  /** Write a shared schema into an element's schema map as its new base. */
  private writeSchemaCopy(
    schemaMap: Y.Map<unknown>,
    shared: ElementTypeSchema
  ): void {
    schemaMap.set(SCHEMA_SNAPSHOT_KEY, structuredClone(shared));
    schemaMap.set(SCHEMA_BASE_HASH_KEY, schemaContentHash(shared));
    schemaMap.set(SCHEMA_BASE_ID_KEY, shared.id);
  }

  private readSchemaCopy(schemaMap: Y.Map<unknown>): ElementTypeSchema | null {
    const raw = schemaMap.get(SCHEMA_SNAPSHOT_KEY);
    if (!raw || typeof raw !== 'object') return null;
    const copy = raw as ElementTypeSchema;
    return Array.isArray(copy.tabs) ? structuredClone(copy) : null;
  }

  private buildSchemaState(
    copy: ElementTypeSchema,
    shared: ElementTypeSchema | null,
    schemaMap: Y.Map<unknown>
  ): ElementSchemaState {
    const copyHash = schemaContentHash(copy);
    const base =
      (schemaMap.get(SCHEMA_BASE_HASH_KEY) as string | undefined) ?? copyHash;
    return {
      schema: copy,
      baseHash: base,
      sharedSchema: shared,
      isCustom: copyHash !== base,
      sharedUpdated: shared ? schemaContentHash(shared) !== base : false,
    };
  }

  /**
   * Get all schemas from the project's schema library as plain objects.
   * Uses the sync provider's schema cache.
   * @returns Array of all schemas in the library
   */
  getAllSchemas(): ElementTypeSchema[] {
    return [...this.schemasCache];
  }

  /**
   * Save a schema to the project's schema library.
   * Creates or updates the schema in the library via sync provider.
   * @param schema - The schema to save
   */
  saveSchemaToLibrary(schema: ElementTypeSchema): void {
    if (!this.syncProvider) {
      throw new Error('No sync provider available');
    }

    // Find existing or add new
    const existingIndex = this.schemasCache.findIndex(s => s.id === schema.id);
    const allSchemas = [...this.schemasCache];

    if (existingIndex >= 0) {
      allSchemas[existingIndex] = schema;
    } else {
      allSchemas.push(schema);
    }

    this.syncProvider.updateSchemas(allSchemas);
    // Update local cache immediately
    this.schemasCache = allSchemas;
    this.schemasCacheSignal.set(allSchemas);
  }

  /**
   * Save multiple schemas to the project's schema library.
   * Updates via sync provider.
   * @param schemas - Array of schemas to save
   */
  saveSchemasToLibrary(schemas: ElementTypeSchema[]): void {
    if (!this.syncProvider) {
      throw new Error('No sync provider available');
    }

    // Merge: update existing schemas and add new ones
    const schemaMap = new Map(this.schemasCache.map(s => [s.id, s]));
    for (const schema of schemas) {
      schemaMap.set(schema.id, schema);
    }

    const updatedSchemas = Array.from(schemaMap.values());
    this.syncProvider.updateSchemas(updatedSchemas);
    // Update local cache immediately
    this.schemasCache = updatedSchemas;
    this.schemasCacheSignal.set(updatedSchemas);
  }

  /**
   * Get a single schema from the library by ID.
   * Returns a plain object, not a Yjs type.
   * @param schemaId - The schema ID to retrieve
   * @returns The schema or null if not found
   */
  getSchema(schemaId: string): ElementTypeSchema | null {
    return this.schemasCache.find(s => s.id === schemaId) ?? null;
  }

  /**
   * Check if the schema library has any schemas.
   * @returns true if the library is empty
   */
  hasNoSchemas(): boolean {
    return this.schemasCache.length === 0;
  }
}
