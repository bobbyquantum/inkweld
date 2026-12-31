import { effect, inject, Injectable, untracked } from '@angular/core';
import {
  applyCanvasEdit as applyEdit,
  type CanvasContents,
  type CanvasEdit,
  canvasIdsInMetadata,
  canvasMetadataKey,
  emptyCanvasContents,
  parseCanvasContents,
  parseCanvasId,
  seedCanvasEdit,
} from '@inkweld/canvas';
import { type Element } from '@inkweld/index';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type Generator } from '@models/generator';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import {
  applyTrashChange,
  type TrashChange,
  type TrashEntry,
} from '@models/trash';
import {
  BehaviorSubject,
  distinctUntilChanged,
  EMPTY,
  filter,
  map,
  type Observable,
  Subject,
} from 'rxjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { LoggerService } from '../core/logger.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import {
  type ApplyCanvasEditOptions,
  type IElementSyncProvider,
  type LocalPresenceFields,
  type PresenceSession,
  type ProjectMeta,
  type SyncConnectionConfig,
  type SyncConnectionResult,
} from './element-sync-provider.interface';

/**
 * Local implementation of the element sync provider.
 *
 * Uses LocalProjectElementsService (Yjs + IndexedDB locally)
 * for local-only storage without server sync.
 *
 * All project metadata (elements, publish plans, relationships, custom types, schemas)
 * is stored in a SINGLE Yjs document, matching the online YjsElementSyncProvider.
 *
 * This provider:
 * - Always reports DocumentSyncState.Local
 * - Persists all data to IndexedDB via LocalProjectElementsService
 * - Does not require network connectivity
 */
@Injectable({
  providedIn: 'root',
})
export class LocalElementSyncProvider implements IElementSyncProvider {
  private readonly logger = inject(LoggerService);
  private readonly localService = inject(LocalProjectElementsService);

  // Connection state
  private connected = false;
  /**
   * Bumped on every connect and disconnect, so async work started for one
   * project can tell the provider has moved on (it is shared by all of them).
   */
  private session = 0;
  private currentUsername: string | null = null;
  private currentSlug: string | null = null;

  // State subjects
  private readonly syncStateSubject = new BehaviorSubject<DocumentSyncState>(
    DocumentSyncState.Unavailable
  );
  /** Nothing here has to be sent, so nobody follows this. */
  readonly localEdit$: Observable<void> = EMPTY;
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

  /**
   * Republishes the backing Yjs document whenever it changes underneath us.
   *
   * Local mode has no WebSocket provider, so historically these subjects were
   * only ever pushed to by this provider's own write methods. That was fine
   * while one window owned the document, but a popped-out document window
   * shares it: an element renamed or created in one window now arrives in the
   * other through BroadcastSyncProvider, and without this mirror the second
   * window would keep serving a stale list — and overwrite the first window's
   * change on its next whole-array write.
   *
   * Reference equality is the right check here, not a deep one: this
   * provider's own writes hand the caller's exact array to both the subject
   * and the service signal, so a self-echo compares equal and is dropped,
   * while a change arriving from the document always builds a fresh array.
   */
  private readonly mirrorDocumentState = effect(() => {
    // Every signal must be read before the connected guard, or the effect
    // stops tracking them the first time it bails out early.
    const elements = this.localService.elements();
    const publishPlans = this.localService.publishPlans();
    const relationships = this.localService.relationships();
    const customTypes = this.localService.customRelationshipTypes();
    const schemas = this.localService.schemas();
    const timeSystems = this.localService.timeSystems();
    const generators = this.localService.generators();
    const elementTags = this.localService.elementTags();
    const customTags = this.localService.customTags();
    const mediaTags = this.localService.mediaTags();
    const mediaProjectTags = this.localService.mediaProjectTags();
    const trash = this.localService.trash();
    const projectMeta = this.localService.projectMeta();

    if (!this.connected) return;

    // Untracked, and it must stay that way: next() runs its subscribers
    // synchronously, and they read and write signals of their own. Tracked,
    // those reads would become dependencies of this effect and their writes
    // would re-trigger it, spinning the window forever. The signals read
    // above are the only ones that should wake it.
    untracked(() => {
      // The Trash before the elements, as in YjsElementSyncProvider.
      this.republish(this.trashSubject, trash);
      this.republish(this.elementsSubject, elements);
      this.republish(this.publishPlansSubject, publishPlans);
      this.republish(this.relationshipsSubject, relationships);
      this.republish(this.customRelationshipTypesSubject, customTypes);
      this.republish(this.schemasSubject, schemas);
      this.republish(this.timeSystemsSubject, timeSystems);
      this.republish(this.generatorsSubject, generators);
      this.republish(this.elementTagsSubject, elementTags);
      this.republish(this.customTagsSubject, customTags);
      this.republish(this.mediaTagsSubject, mediaTags);
      this.republish(this.mediaProjectTagsSubject, mediaProjectTags);
      this.republish(this.projectMetaSubject, projectMeta);
    });
  });

  /** Emits on a subject only when the value is not the one it already holds. */
  private republish<T>(subject: BehaviorSubject<T>, value: T): void {
    if (subject.getValue() === value) return;
    subject.next(value);
  }
  // In local mode, there are no connection errors (we're always local)
  private readonly lastConnectionErrorSubject = new BehaviorSubject<
    string | null
  >(null);

  // Public observables
  readonly syncState$: Observable<DocumentSyncState> =
    this.syncStateSubject.asObservable();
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

  /** A local project has no server to change the user's access. */
  readonly recheckAccess$: Observable<void> = EMPTY;

  /**
   * Local-only provider has no real-time peers, so presence is always empty.
   */
  readonly remotePresence$: Observable<PresenceSession[]> = new BehaviorSubject<
    PresenceSession[]
  >([]).asObservable();

  /**
   * No-op for local-only mode (no peers to broadcast to).
   */
  setLocalPresence(_fields: LocalPresenceFields): void {
    // Intentionally empty: no remote peers in local-only mode.
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Canvas contents
  // ─────────────────────────────────────────────────────────────────────────────

  /** Canvases whose stream is muted because we are mid-write on them. */
  private readonly canvasEchoGuard = new Set<string>();

  /**
   * What was written to a canvas last, with the text it is stored as. Every
   * stroke of a drawing is an edit, and to read a map of thousands of strokes
   * again takes as long as to write it.
   */
  private lastWritten?: { stored: string; contents: CanvasContents };

  /**
   * Local mode has a single writer, so there is nothing to merge: the canvas
   * stays a JSON blob on its element, which is also what archives and the
   * media-usage scan read.
   */
  getCanvasContents(canvasId: string): CanvasContents | null {
    return parseCanvasContents(
      this.readStoredCanvas(this.elementsSubject.getValue(), canvasId)
    );
  }

  private contentsToEdit(
    elements: Element[],
    canvasId: string
  ): CanvasContents {
    const stored = this.readStoredCanvas(elements, canvasId);
    if (stored !== undefined && stored === this.lastWritten?.stored) {
      return this.lastWritten.contents;
    }
    return parseCanvasContents(stored) ?? emptyCanvasContents();
  }

  private readStoredCanvas(
    elements: Element[],
    canvasId: string
  ): string | undefined {
    const { elementId } = parseCanvasId(canvasId);
    const element = elements.find(e => e.id === elementId);
    return element?.metadata?.[canvasMetadataKey(canvasId)];
  }

  canvasContents$(canvasId: string): Observable<CanvasContents> {
    return this.elements$.pipe(
      map(elements => this.readStoredCanvas(elements, canvasId)),
      // A change of anything else in the project is no news of this canvas. An
      // editor would take it for somebody else's edit and drop its undo steps.
      distinctUntilChanged(),
      // Our own write is already reflected in the editor's state; echoing it
      // back would hand every object a new identity and make the next edit
      // look like the whole canvas changed.
      filter(() => !this.canvasEchoGuard.has(canvasId)),
      map(stored => parseCanvasContents(stored)),
      filter((contents): contents is CanvasContents => contents !== null)
    );
  }

  applyCanvasEdit(
    canvasId: string,
    edit: CanvasEdit,
    options?: ApplyCanvasEditOptions
  ): void {
    const { elementId } = parseCanvasId(canvasId);
    const elements = this.elementsSubject.getValue();
    const index = elements.findIndex(e => e.id === elementId);
    if (index === -1) {
      this.logger.warn(
        'OfflineSync',
        `Cannot edit canvas — element ${elementId} not found`
      );
      return;
    }

    const element = elements[index];
    const next = applyEdit(this.contentsToEdit(elements, canvasId), edit);
    const stored = JSON.stringify(next);
    this.lastWritten = { stored, contents: next };

    const updated = [...elements];
    updated[index] = {
      ...element,
      metadata: {
        ...element.metadata,
        [canvasMetadataKey(canvasId)]: stored,
      },
    };

    // An external writer's change must reach an open canvas tab, so only the
    // tab's own edits are muted.
    if (!options?.external) this.canvasEchoGuard.add(canvasId);
    try {
      this.updateElements(updated);
    } finally {
      this.canvasEchoGuard.delete(canvasId);
    }
  }

  seedCanvasContents(canvasId: string, contents: CanvasContents): void {
    if (this.getCanvasContents(canvasId)) return;
    this.applyCanvasEdit(canvasId, seedCanvasEdit(contents));
  }

  listCanvasIds(): string[] {
    return this.elementsSubject
      .getValue()
      .flatMap(e => canvasIdsInMetadata(e.id, e.metadata));
  }

  deleteCanvas(_canvasId: string): void {
    // Local mode keeps canvas contents on the element itself, so they are
    // removed along with the element.
  }

  /**
   * Connect to offline storage for a project.
   * Loads all project data from IndexedDB.
   */
  async connect(config: SyncConnectionConfig): Promise<SyncConnectionResult> {
    const { username, slug } = config;

    // Disconnect any existing session first
    this.disconnect();
    const session = ++this.session;

    this.logger.info(
      'OfflineSync',
      `🔌 Connecting to offline storage: ${username}/${slug}`
    );

    try {
      // Load all project data from the unified offline service
      await this.localService.loadElements(username, slug);

      // This provider serves every project in turn. When another one was
      // opened during the load, its lists are here now, not this project's.
      if (session !== this.session) {
        return { success: false, error: 'Another project was opened' };
      }

      this.currentUsername = username;
      this.currentSlug = slug;
      this.connected = true;

      // Update state from the unified service
      const elements = this.localService.elements();
      const publishPlans = this.localService.publishPlans();
      const relationships = this.localService.relationships();
      const customTypes = this.localService.customRelationshipTypes();
      const schemas = this.localService.schemas();
      const timeSystems = this.localService.timeSystems();
      const generators = this.localService.generators();
      const elementTags = this.localService.elementTags();
      const customTags = this.localService.customTags();
      const mediaTags = this.localService.mediaTags();
      const mediaProjectTags = this.localService.mediaProjectTags();
      const trash = this.localService.trash();
      const projectMeta = this.localService.projectMeta();

      // The Trash before the elements, as in YjsElementSyncProvider.
      this.trashSubject.next(trash);
      this.elementsSubject.next(elements);
      this.publishPlansSubject.next(publishPlans);
      this.relationshipsSubject.next(relationships);
      this.customRelationshipTypesSubject.next(customTypes);
      this.schemasSubject.next(schemas);
      this.timeSystemsSubject.next(timeSystems);
      this.generatorsSubject.next(generators);
      this.elementTagsSubject.next(elementTags);
      this.customTagsSubject.next(customTags);
      this.mediaTagsSubject.next(mediaTags);
      this.mediaProjectTagsSubject.next(mediaProjectTags);
      this.projectMetaSubject.next(projectMeta);
      this.syncStateSubject.next(DocumentSyncState.Local);

      this.logger.info(
        'OfflineSync',
        `✅ Connected with ${elements.length} elements, ` +
          `${publishPlans.length} publish plans, ${relationships.length} relationships, ` +
          `${schemas.length} schemas, ${elementTags.length} element tags`
      );

      return { success: true };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown offline error';
      this.logger.error('OfflineSync', 'Connection failed', error);
      this.errorsSubject.next(errorMessage);
      this.syncStateSubject.next(DocumentSyncState.Unavailable);

      return { success: false, error: errorMessage, cause: error };
    }
  }

  /**
   * Disconnect from offline storage.
   */
  disconnect(): void {
    if (!this.connected) return;

    this.logger.info(
      'OfflineSync',
      `🔌 Disconnecting from ${this.currentUsername}/${this.currentSlug}`
    );

    // Close the offline service connection
    if (this.currentUsername && this.currentSlug) {
      void this.localService.closeConnection(
        this.currentUsername,
        this.currentSlug
      );
    }

    this.currentUsername = null;
    this.currentSlug = null;
    this.connected = false;
    this.session++;
    this.lastWritten = undefined;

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
    return this.connected;
  }

  getSyncState(): DocumentSyncState {
    return this.syncStateSubject.getValue();
  }

  getElements(): Element[] {
    return this.elementsSubject.getValue();
  }

  /**
   * Update elements in offline storage.
   * Updates local state immediately (optimistic update) then persists to storage.
   */
  updateElements(elements: Element[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn('OfflineSync', 'Cannot update elements - not connected');
      return;
    }

    // Update local state immediately (optimistic update)
    this.elementsSubject.next(elements);

    // Save to offline service asynchronously
    void this.localService
      .saveElements(this.currentUsername, this.currentSlug, elements)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${elements.length} elements`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save elements', error);
        this.errorsSubject.next('Failed to save elements offline');
      });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Trash
  // ─────────────────────────────────────────────────────────────────────────────

  getTrash(): TrashEntry[] {
    return this.trashSubject.getValue();
  }

  /**
   * Write Trash entries (and the element list, when given) to offline
   * storage. Updates local state immediately, then persists; a failed save
   * puts the previous state back.
   */
  updateTrash(change: TrashChange): Promise<boolean> {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn('OfflineSync', 'Cannot update trash - not connected');
      return Promise.resolve(false);
    }

    const previousTrash = this.trashSubject.getValue();
    const previousElements = this.elementsSubject.getValue();
    const session = this.session;

    // The Trash first, as in YjsElementSyncProvider.updateTrash.
    this.trashSubject.next(applyTrashChange(previousTrash, change));
    if (change.elements) this.elementsSubject.next(change.elements);

    return this.localService
      .saveTrash(this.currentUsername, this.currentSlug, change)
      .then(() => true)
      .catch((error: unknown) => {
        this.logger.error('OfflineSync', 'Failed to save trash', error);
        // Roll back only into the project the change was made in: after a
        // switch the subjects hold another project's state.
        if (session === this.session) {
          this.trashSubject.next(previousTrash);
          if (change.elements) this.elementsSubject.next(previousElements);
          this.errorsSubject.next('Failed to save trash offline');
        }
        return false;
      });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Publish Plans
  // ─────────────────────────────────────────────────────────────────────────────

  getPublishPlans(): PublishPlan[] {
    return this.publishPlansSubject.getValue();
  }

  /**
   * Update publish plans in offline storage.
   */
  updatePublishPlans(plans: PublishPlan[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update publish plans - not connected'
      );
      return;
    }

    // Update local state immediately
    this.publishPlansSubject.next(plans);

    // Save to offline service asynchronously
    void this.localService
      .savePublishPlans(this.currentUsername, this.currentSlug, plans)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${plans.length} publish plans`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save publish plans', error);
        this.errorsSubject.next('Failed to save publish plans offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Relationships (centralized in project)
  // ───────────────────────────────────────────────────────────────────────────────

  getRelationships(): ElementRelationship[] {
    return this.relationshipsSubject.getValue();
  }

  /**
   * Update relationships in offline storage.
   */
  updateRelationships(relationships: ElementRelationship[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update relationships - not connected'
      );
      return;
    }

    // Update local state immediately
    this.relationshipsSubject.next(relationships);

    // Save to offline service asynchronously
    void this.localService
      .saveRelationships(this.currentUsername, this.currentSlug, relationships)
      .then(() => {
        this.logger.debug(
          'OfflineSync',
          `Saved ${relationships.length} relationships`
        );
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save relationships', error);
        this.errorsSubject.next('Failed to save relationships offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Custom Relationship Types (project-specific)
  // ───────────────────────────────────────────────────────────────────────────────

  getCustomRelationshipTypes(): RelationshipTypeDefinition[] {
    return this.customRelationshipTypesSubject.getValue();
  }

  /**
   * Update custom relationship types in offline storage.
   */
  updateCustomRelationshipTypes(types: RelationshipTypeDefinition[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update custom relationship types - not connected'
      );
      return;
    }

    // Update local state immediately
    this.customRelationshipTypesSubject.next(types);

    // Save to offline service asynchronously
    void this.localService
      .saveCustomRelationshipTypes(
        this.currentUsername,
        this.currentSlug,
        types
      )
      .then(() => {
        this.logger.debug(
          'OfflineSync',
          `Saved ${types.length} custom relationship types`
        );
      })
      .catch(error => {
        this.logger.error(
          'OfflineSync',
          'Failed to save custom relationship types',
          error
        );
        this.errorsSubject.next(
          'Failed to save custom relationship types offline'
        );
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Worldbuilding Schemas
  // ───────────────────────────────────────────────────────────────────────────────

  getSchemas(): ElementTypeSchema[] {
    return this.schemasSubject.getValue();
  }

  /**
   * Update schemas in offline storage.
   */
  updateSchemas(schemas: ElementTypeSchema[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn('OfflineSync', 'Cannot update schemas - not connected');
      return;
    }

    // Update local state immediately
    this.schemasSubject.next(schemas);

    // Save to offline service asynchronously
    void this.localService
      .saveSchemas(this.currentUsername, this.currentSlug, schemas)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${schemas.length} schemas`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save schemas', error);
        this.errorsSubject.next('Failed to save schemas offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Time Systems
  // ───────────────────────────────────────────────────────────────────────────────

  getTimeSystems(): TimeSystem[] {
    return this.timeSystemsSubject.getValue();
  }

  /**
   * Update time systems in offline storage.
   */
  updateTimeSystems(systems: TimeSystem[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update time systems - not connected'
      );
      return;
    }

    // Update local state immediately
    this.timeSystemsSubject.next(systems);

    // Save to offline service asynchronously
    void this.localService
      .saveTimeSystems(this.currentUsername, this.currentSlug, systems)
      .then(() => {
        this.logger.debug(
          'OfflineSync',
          `Saved ${systems.length} time systems`
        );
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save time systems', error);
        this.errorsSubject.next('Failed to save time systems offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Random Generators
  // ───────────────────────────────────────────────────────────────────────────────

  getGenerators(): Generator[] {
    return this.generatorsSubject.getValue();
  }

  /**
   * Update generators in offline storage.
   */
  updateGenerators(generators: Generator[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update generators - not connected'
      );
      return;
    }

    // Update local state immediately
    this.generatorsSubject.next(generators);

    // Save to offline service asynchronously
    void this.localService
      .saveGenerators(this.currentUsername, this.currentSlug, generators)
      .then(() => {
        this.logger.debug(
          'OfflineSync',
          `Saved ${generators.length} generators`
        );
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save generators', error);
        this.errorsSubject.next('Failed to save generators offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Element Tags (tag assignments)
  // ───────────────────────────────────────────────────────────────────────────────

  getElementTags(): ElementTag[] {
    return this.elementTagsSubject.getValue();
  }

  /**
   * Update element tags in offline storage.
   */
  updateElementTags(tags: ElementTag[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update element tags - not connected'
      );
      return;
    }

    // Update local state immediately
    this.elementTagsSubject.next(tags);

    // Save to offline service asynchronously
    void this.localService
      .saveElementTags(this.currentUsername, this.currentSlug, tags)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${tags.length} element tags`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save element tags', error);
        this.errorsSubject.next('Failed to save element tags offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Custom Tag Definitions (project-specific tag types)
  // ───────────────────────────────────────────────────────────────────────────────

  getCustomTags(): TagDefinition[] {
    return this.customTagsSubject.getValue();
  }

  /**
   * Update custom tag definitions in offline storage.
   */
  updateCustomTags(tags: TagDefinition[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update custom tags - not connected'
      );
      return;
    }

    // Update local state immediately
    this.customTagsSubject.next(tags);

    // Save to offline service asynchronously
    void this.localService
      .saveCustomTags(this.currentUsername, this.currentSlug, tags)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${tags.length} custom tags`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save custom tags', error);
        this.errorsSubject.next('Failed to save custom tags offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Media Tags (media-to-element associations)
  // ───────────────────────────────────────────────────────────────────────────────

  getMediaTags(): MediaTag[] {
    return this.mediaTagsSubject.getValue();
  }

  /**
   * Update media tags in offline storage.
   */
  updateMediaTags(tags: MediaTag[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update media tags - not connected'
      );
      return;
    }

    // Update local state immediately
    this.mediaTagsSubject.next(tags);

    // Save to offline service asynchronously
    void this.localService
      .saveMediaTags(this.currentUsername, this.currentSlug, tags)
      .then(() => {
        this.logger.debug('OfflineSync', `Saved ${tags.length} media tags`);
      })
      .catch(error => {
        this.logger.error('OfflineSync', 'Failed to save media tags', error);
        this.errorsSubject.next('Failed to save media tags offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Media Project Tags (media-to-project-tag associations)
  // ───────────────────────────────────────────────────────────────────────────────

  getMediaProjectTags(): MediaProjectTag[] {
    return this.mediaProjectTagsSubject.getValue();
  }

  /**
   * Update media project tags in offline storage.
   */
  updateMediaProjectTags(tags: MediaProjectTag[]): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update media project tags - not connected'
      );
      return;
    }

    // Update local state immediately
    this.mediaProjectTagsSubject.next(tags);

    // Save to offline service asynchronously
    void this.localService
      .saveMediaProjectTags(this.currentUsername, this.currentSlug, tags)
      .then(() => {
        this.logger.debug(
          'OfflineSync',
          `Saved ${tags.length} media project tags`
        );
      })
      .catch(error => {
        this.logger.error(
          'OfflineSync',
          'Failed to save media project tags',
          error
        );
        this.errorsSubject.next('Failed to save media project tags offline');
      });
  }

  // ───────────────────────────────────────────────────────────────────────────────
  // Project Metadata (name, description, cover - synced via Yjs for offline-first)
  // ───────────────────────────────────────────────────────────────────────────────

  getProjectMeta(): ProjectMeta | undefined {
    return this.projectMetaSubject.getValue();
  }

  /**
   * Update project metadata in offline storage.
   * Only updates the fields provided (partial update).
   */
  updateProjectMeta(meta: Partial<ProjectMeta>): void {
    if (!this.connected || !this.currentUsername || !this.currentSlug) {
      this.logger.warn(
        'OfflineSync',
        'Cannot update project metadata - not connected'
      );
      return;
    }

    // Merge with current values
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

    // Update local state immediately
    this.projectMetaSubject.next(updated);

    // The home page is only stored when it is what changed, so saving a new
    // title can't undo a page saved elsewhere or drop blocks it doesn't know.
    const { homePage, ...rest } = updated;
    const stored = 'homePage' in meta ? { ...rest, homePage } : rest;

    // Save to offline service asynchronously
    void this.localService
      .saveProjectMeta(this.currentUsername, this.currentSlug, stored)
      .then(() => {
        this.logger.debug('OfflineSync', 'Saved project metadata', updated);
      })
      .catch(error => {
        this.logger.error(
          'OfflineSync',
          'Failed to save project metadata',
          error
        );
        this.errorsSubject.next('Failed to save project metadata offline');
      });
  }
}
