import { inject, Injectable, signal } from '@angular/core';
import { type Element, ElementType } from '@inkweld/index';
import { parseCoverSource, serializeCoverSource } from '@models/cover-source';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type Generator } from '@models/generator';
import { parseHomePage, serializeHomePage } from '@models/home-page';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import {
  readTrashEntries,
  TRASH_MAP_KEY,
  type TrashChange,
  type TrashEntry,
} from '@models/trash';
import { uniqueElementTags, uniqueTagDefinitions } from '@utils/unique-tags';
import { nanoid } from 'nanoid';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { ElementTreeService } from '../project/element-tree.service';
import { BroadcastSyncProvider } from '../sync/broadcast-sync.provider';
import { type ProjectMeta } from '../sync/element-sync-provider.interface';

/**
 * Connection to a single Yjs document for a project.
 *
 * All project metadata (elements, publish plans, relationships, custom types, schemas, tags)
 * is stored in the SAME Yjs document, matching the online YjsElementSyncProvider.
 */
interface YjsProjectConnection {
  doc: Y.Doc;
  provider: IndexeddbPersistence;
  /**
   * Mirrors this project's metadata between windows of the same browser, so a
   * rename or a new element in the main window reaches a popped-out document
   * window. Local mode has no WebSocket provider to do it.
   */
  broadcastProvider: BroadcastSyncProvider;
  elementsArray: Y.Array<Element>;
  publishPlansArray: Y.Array<PublishPlan>;
  relationshipsArray: Y.Array<ElementRelationship>;
  customTypesArray: Y.Array<RelationshipTypeDefinition>;
  schemasArray: Y.Array<ElementTypeSchema>;
  timeSystemsArray: Y.Array<TimeSystem>;
  generatorsArray: Y.Array<Generator>;
  elementTagsArray: Y.Array<ElementTag>;
  customTagsArray: Y.Array<TagDefinition>;
  mediaTagsArray: Y.Array<MediaTag>;
  mediaProjectTagsArray: Y.Array<MediaProjectTag>;
  trashMap: Y.Map<TrashEntry>;
  projectMetaMap: Y.Map<string>;
}

/**
 * Manages local project data using Yjs + IndexedDB
 *
 * This service provides CRDT-based storage for all project metadata in local mode:
 * - Elements (folders, items)
 * - Publish plans
 * - Element relationships
 * - Custom relationship types
 * - Worldbuilding schemas
 *
 * All data is stored in a SINGLE Yjs document per project, matching the structure
 * used by YjsElementSyncProvider for online mode. This ensures seamless transition
 * between local and online modes.
 *
 * Document ID format: `${prefix}${username}:${slug}:elements`
 * Arrays in document:
 * - 'elements' - project tree structure
 * - 'publishPlans' - publishing configuration
 * - 'relationships' - element references
 * - 'customRelationshipTypes' - user-defined relationship types
 * - 'schemas' - worldbuilding template schemas
 */
@Injectable({
  providedIn: 'root',
})
export class LocalProjectElementsService {
  private readonly logger = inject(LoggerService);
  private readonly storageContext = inject(StorageContextService);
  private readonly elementTree = inject(ElementTreeService);

  readonly elements = signal<Element[]>([]);
  readonly publishPlans = signal<PublishPlan[]>([]);
  readonly relationships = signal<ElementRelationship[]>([]);
  readonly customRelationshipTypes = signal<RelationshipTypeDefinition[]>([]);
  readonly schemas = signal<ElementTypeSchema[]>([]);
  readonly timeSystems = signal<TimeSystem[]>([]);
  readonly generators = signal<Generator[]>([]);
  readonly elementTags = signal<ElementTag[]>([]);
  readonly customTags = signal<TagDefinition[]>([]);
  readonly mediaTags = signal<MediaTag[]>([]);
  readonly mediaProjectTags = signal<MediaProjectTag[]>([]);
  readonly trash = signal<TrashEntry[]>([]);
  readonly projectMeta = signal<ProjectMeta | undefined>(undefined);
  readonly isLoading = signal(false);

  /**
   * The project the signals above show: the one loadElements() was last asked
   * for. Other projects are open here too, after an import or a sync pass, and
   * what changes in them must stay out of the signals. The open project's
   * provider passes those on as its own, and the next save would write them
   * over it. Undefined until the first load.
   */
  private shownProject?: string;

  // Yjs connections per project (username:slug -> connection)
  private readonly yjsConnections = new Map<string, YjsProjectConnection>();

  // Connections that are still being opened, so nobody opens a second one
  private readonly openingConnections = new Map<
    string,
    Promise<YjsProjectConnection>
  >();

  /**
   * Load elements for a specific project using Yjs + IndexedDB.
   * Also sets up observers for all project data arrays.
   *
   * @returns Whether the signals show this project now. They don't when it
   * could not be opened, or when another one was asked for meanwhile.
   */
  async loadElements(username: string, slug: string): Promise<boolean> {
    const projectKey = `${username}:${slug}`;
    this.shownProject = projectKey;
    this.isLoading.set(true);
    try {
      const connection = await this.getOrCreateConnection(username, slug);
      // Another project was asked for meanwhile; the signals are its now.
      if (this.shownProject !== projectKey) return false;

      // Load all data from the unified Yjs document
      this.elements.set(connection.elementsArray.toArray());
      this.publishPlans.set(connection.publishPlansArray.toArray());
      this.relationships.set(connection.relationshipsArray.toArray());
      this.customRelationshipTypes.set(connection.customTypesArray.toArray());
      this.schemas.set(connection.schemasArray.toArray());
      this.timeSystems.set(connection.timeSystemsArray.toArray());
      this.generators.set(connection.generatorsArray.toArray());
      this.elementTags.set(
        uniqueElementTags(connection.elementTagsArray.toArray())
      );
      this.customTags.set(
        uniqueTagDefinitions(connection.customTagsArray.toArray())
      );
      this.mediaTags.set(connection.mediaTagsArray.toArray());
      this.mediaProjectTags.set(connection.mediaProjectTagsArray.toArray());
      this.trash.set(readTrashEntries(connection.trashMap.values()));
      this.projectMeta.set(this.extractProjectMeta(connection.projectMetaMap));

      this.logger.debug(
        'LocalProjectElements',
        `Loaded ${connection.elementsArray.length} elements, ` +
          `${connection.publishPlansArray.length} publish plans, ` +
          `${connection.relationshipsArray.length} relationships, ` +
          `${connection.schemasArray.length} schemas, ` +
          `${connection.customTagsArray.length} tags, ` +
          `${connection.mediaTagsArray.length} media tags ` +
          `for ${username}/${slug}`
      );
      return true;
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to load elements',
        error
      );
      if (this.shownProject !== projectKey) return false;
      // Fall back to empty arrays on error
      this.elements.set([]);
      this.publishPlans.set([]);
      this.relationships.set([]);
      this.customRelationshipTypes.set([]);
      this.schemas.set([]);
      this.timeSystems.set([]);
      this.generators.set([]);
      this.elementTags.set([]);
      this.customTags.set([]);
      this.mediaTags.set([]);
      this.mediaProjectTags.set([]);
      this.trash.set([]);
      this.projectMeta.set(undefined);
      return false;
    } finally {
      if (this.shownProject === projectKey) this.isLoading.set(false);
    }
  }

  /** Whether the signals show this project, or no project yet. */
  private isShown(username: string, slug: string): boolean {
    return !this.shownProject || this.shownProject === `${username}:${slug}`;
  }

  /**
   * Save elements for a specific project using Yjs
   */
  async saveElements(
    username: string,
    slug: string,
    elements: Element[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      // Update Yjs array transactionally
      connection.doc.transact(() => {
        connection.elementsArray.delete(0, connection.elementsArray.length);
        connection.elementsArray.insert(0, elements);
      });

      if (this.isShown(username, slug)) this.elements.set(elements);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${elements.length} elements for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save elements',
        error
      );
      throw error;
    }
  }

  /**
   * Add or drop Trash entries, and replace the element list when
   * `change.elements` is given, in one transaction.
   */
  async saveTrash(
    username: string,
    slug: string,
    change: TrashChange
  ): Promise<void> {
    const connection = await this.getOrCreateConnection(username, slug);
    connection.doc.transact(() => {
      if (change.elements) {
        connection.elementsArray.delete(0, connection.elementsArray.length);
        connection.elementsArray.insert(0, change.elements);
      }
      for (const id of change.remove ?? []) connection.trashMap.delete(id);
      for (const entry of change.put ?? []) {
        connection.trashMap.set(entry.id, entry);
      }
    });
    if (!this.isShown(username, slug)) return;
    if (change.elements) this.elements.set(change.elements);
    this.trash.set(readTrashEntries(connection.trashMap.values()));
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Publish Plans
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save publish plans for a specific project using Yjs
   */
  async savePublishPlans(
    username: string,
    slug: string,
    plans: PublishPlan[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.publishPlansArray.delete(
          0,
          connection.publishPlansArray.length
        );
        connection.publishPlansArray.insert(0, plans);
      });

      if (this.isShown(username, slug)) this.publishPlans.set(plans);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${plans.length} publish plans for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save publish plans',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Relationships
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save relationships for a specific project using Yjs
   */
  async saveRelationships(
    username: string,
    slug: string,
    relationships: ElementRelationship[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.relationshipsArray.delete(
          0,
          connection.relationshipsArray.length
        );
        connection.relationshipsArray.insert(0, relationships);
      });

      if (this.isShown(username, slug)) this.relationships.set(relationships);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${relationships.length} relationships for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save relationships',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Custom Relationship Types
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save custom relationship types for a specific project using Yjs
   */
  async saveCustomRelationshipTypes(
    username: string,
    slug: string,
    types: RelationshipTypeDefinition[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.customTypesArray.delete(
          0,
          connection.customTypesArray.length
        );
        connection.customTypesArray.insert(0, types);
      });

      if (this.isShown(username, slug)) this.customRelationshipTypes.set(types);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${types.length} custom relationship types for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save custom relationship types',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Worldbuilding Schemas
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save schemas for a specific project using Yjs
   */
  async saveSchemas(
    username: string,
    slug: string,
    schemas: ElementTypeSchema[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.schemasArray.delete(0, connection.schemasArray.length);
        connection.schemasArray.insert(0, schemas);
      });

      if (this.isShown(username, slug)) this.schemas.set(schemas);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${schemas.length} schemas for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save schemas',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Time Systems
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save time systems for a specific project using Yjs
   */
  async saveTimeSystems(
    username: string,
    slug: string,
    systems: TimeSystem[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.timeSystemsArray.delete(
          0,
          connection.timeSystemsArray.length
        );
        connection.timeSystemsArray.insert(0, systems);
      });

      if (this.isShown(username, slug)) this.timeSystems.set(systems);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${systems.length} time systems for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save time systems',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Random Generators
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save generators for a specific project using Yjs
   */
  async saveGenerators(
    username: string,
    slug: string,
    generators: Generator[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.generatorsArray.delete(0, connection.generatorsArray.length);
        connection.generatorsArray.insert(0, generators);
      });

      if (this.isShown(username, slug)) this.generators.set(generators);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${generators.length} generators for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save generators',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Element Tags
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save element tags for a specific project using Yjs
   */
  async saveElementTags(
    username: string,
    slug: string,
    tags: ElementTag[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.elementTagsArray.delete(
          0,
          connection.elementTagsArray.length
        );
        connection.elementTagsArray.insert(0, tags);
      });

      if (this.isShown(username, slug)) this.elementTags.set(tags);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${tags.length} element tags for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save element tags',
        error
      );
      throw error;
    }
  }

  /**
   * Save custom tag definitions for a specific project using Yjs
   */
  async saveCustomTags(
    username: string,
    slug: string,
    tags: TagDefinition[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.customTagsArray.delete(0, connection.customTagsArray.length);
        connection.customTagsArray.insert(0, tags);
      });

      if (this.isShown(username, slug)) this.customTags.set(tags);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${tags.length} custom tag definitions for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save custom tags',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Tags
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save media tags (media-to-element associations) for a specific project using Yjs
   */
  async saveMediaTags(
    username: string,
    slug: string,
    tags: MediaTag[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.mediaTagsArray.delete(0, connection.mediaTagsArray.length);
        connection.mediaTagsArray.insert(0, tags);
      });

      if (this.isShown(username, slug)) this.mediaTags.set(tags);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${tags.length} media tags for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save media tags',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Project Tags
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save media project tags (media-to-project-tag associations) for a specific project using Yjs
   */
  async saveMediaProjectTags(
    username: string,
    slug: string,
    tags: MediaProjectTag[]
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        connection.mediaProjectTagsArray.delete(
          0,
          connection.mediaProjectTagsArray.length
        );
        connection.mediaProjectTagsArray.insert(0, tags);
      });

      if (this.isShown(username, slug)) this.mediaProjectTags.set(tags);
      this.logger.debug(
        'LocalProjectElements',
        `Saved ${tags.length} media project tags for ${username}/${slug}`
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save media project tags',
        error
      );
      throw error;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Metadata
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save project metadata (name, description, coverMediaId) for a specific project using Yjs
   */
  async saveProjectMeta(
    username: string,
    slug: string,
    meta: Partial<ProjectMeta>
  ): Promise<void> {
    try {
      const connection = await this.getOrCreateConnection(username, slug);

      connection.doc.transact(() => {
        // Only write name/description if they're non-empty; avoid overwriting
        // an existing value (or the absence of one) with an empty placeholder.
        if (meta.name) {
          connection.projectMetaMap.set('name', meta.name);
        }
        if (meta.description !== undefined && meta.description !== '') {
          connection.projectMetaMap.set('description', meta.description);
        }
        if (meta.coverMediaId !== undefined) {
          connection.projectMetaMap.set('coverMediaId', meta.coverMediaId);
        }
        if (meta.pinnedElementIds !== undefined) {
          if (meta.pinnedElementIds.length === 0) {
            connection.projectMetaMap.delete('pinnedElementIds');
          } else {
            connection.projectMetaMap.set(
              'pinnedElementIds',
              JSON.stringify(meta.pinnedElementIds)
            );
          }
        }
        if ('coverSource' in meta) {
          setOrDelete(
            connection.projectMetaMap,
            'coverSource',
            meta.coverSource && serializeCoverSource(meta.coverSource)
          );
        }
        if ('homePage' in meta) {
          setOrDelete(
            connection.projectMetaMap,
            'homePage',
            meta.homePage && serializeHomePage(meta.homePage)
          );
        }
        connection.projectMetaMap.set('updatedAt', new Date().toISOString());
      });

      // Update signal with current values
      if (this.isShown(username, slug))
        this.projectMeta.set(
          this.extractProjectMeta(connection.projectMetaMap)
        );
      this.logger.debug(
        'LocalProjectElements',
        `Saved project meta for ${username}/${slug}`,
        meta
      );
    } catch (error) {
      this.logger.error(
        'LocalProjectElements',
        'Failed to save project meta',
        error
      );
      throw error;
    }
  }

  /**
   * Extract ProjectMeta from Y.Map
   */
  private extractProjectMeta(map: Y.Map<string>): ProjectMeta | undefined {
    // Return undefined only if the map has no meaningful content at all
    if (map.size === 0) return undefined;

    return {
      name: map.get('name') ?? '',
      description: map.get('description') || '',
      coverMediaId: map.get('coverMediaId'),
      coverSource: parseCoverSource(map.get('coverSource')),
      homePage: parseHomePage(map.get('homePage')),
      pinnedElementIds: (() => {
        const raw = map.get('pinnedElementIds');
        if (!raw) return undefined;
        try {
          return JSON.parse(raw) as string[];
        } catch {
          return undefined;
        }
      })(),
      updatedAt: map.get('updatedAt') || new Date().toISOString(),
    };
  }

  /**
   * Get or create a Yjs connection for a project.
   * Creates a single Yjs document with all project metadata arrays.
   */
  private getOrCreateConnection(
    username: string,
    slug: string
  ): Promise<YjsProjectConnection> {
    const projectKey = `${username}:${slug}`;

    // Return existing connection if available
    const existing = this.yjsConnections.get(projectKey);
    if (existing) return Promise.resolve(existing);

    let opening = this.openingConnections.get(projectKey);
    if (!opening) {
      opening = this.openConnection(username, slug).finally(() =>
        this.openingConnections.delete(projectKey)
      );
      this.openingConnections.set(projectKey, opening);
    }
    return opening;
  }

  private async openConnection(
    username: string,
    slug: string
  ): Promise<YjsProjectConnection> {
    const projectKey = `${username}:${slug}`;
    const baseDocId = `${username}:${slug}:elements`;
    // Prefix the document ID with the storage context for isolation
    const docId = this.storageContext.prefixDocumentId(baseDocId);

    // Create new Yjs document and IndexedDB provider
    const doc = new Y.Doc();
    const provider = new IndexeddbPersistence(docId, doc);

    // Wait for IndexedDB to sync before proceeding. That never ends when the
    // database can't be opened: let the next caller try again.
    provider._db.catch(() => this.openingConnections.delete(projectKey));
    await provider.whenSynced;

    // Get all arrays from the unified document
    const elementsArray = doc.getArray<Element>('elements');
    const publishPlansArray = doc.getArray<PublishPlan>('publishPlans');
    const relationshipsArray =
      doc.getArray<ElementRelationship>('relationships');
    const customTypesArray = doc.getArray<RelationshipTypeDefinition>(
      'customRelationshipTypes'
    );
    const schemasArray = doc.getArray<ElementTypeSchema>('schemas');
    const timeSystemsArray = doc.getArray<TimeSystem>('timeSystems');
    const generatorsArray = doc.getArray<Generator>('generators');
    const elementTagsArray = doc.getArray<ElementTag>('elementTags');
    const customTagsArray = doc.getArray<TagDefinition>('customTags');
    const mediaTagsArray = doc.getArray<MediaTag>('mediaTags');
    const mediaProjectTagsArray =
      doc.getArray<MediaProjectTag>('mediaProjectTags');
    const trashMap = doc.getMap<TrashEntry>(TRASH_MAP_KEY);
    const projectMetaMap = doc.getMap<string>('projectMeta');

    // Set up observers for all arrays
    const isShown = () => this.isShown(username, slug);
    elementsArray.observe(() => {
      if (isShown()) this.elements.set(elementsArray.toArray());
    });

    publishPlansArray.observe(() => {
      if (isShown()) this.publishPlans.set(publishPlansArray.toArray());
    });

    relationshipsArray.observe(() => {
      if (isShown()) this.relationships.set(relationshipsArray.toArray());
    });

    customTypesArray.observe(() => {
      if (isShown())
        this.customRelationshipTypes.set(customTypesArray.toArray());
    });

    schemasArray.observe(() => {
      if (isShown()) this.schemas.set(schemasArray.toArray());
    });

    timeSystemsArray.observe(() => {
      if (isShown()) this.timeSystems.set(timeSystemsArray.toArray());
    });

    generatorsArray.observe(() => {
      if (isShown()) this.generators.set(generatorsArray.toArray());
    });

    elementTagsArray.observe(() => {
      if (isShown())
        this.elementTags.set(uniqueElementTags(elementTagsArray.toArray()));
    });

    customTagsArray.observe(() => {
      if (isShown())
        this.customTags.set(uniqueTagDefinitions(customTagsArray.toArray()));
    });

    mediaTagsArray.observe(() => {
      if (isShown()) this.mediaTags.set(mediaTagsArray.toArray());
    });

    mediaProjectTagsArray.observe(() => {
      if (isShown()) this.mediaProjectTags.set(mediaProjectTagsArray.toArray());
    });

    trashMap.observe(() => {
      if (isShown()) this.trash.set(readTrashEntries(trashMap.values()));
    });

    projectMetaMap.observe(() => {
      if (isShown())
        this.projectMeta.set(this.extractProjectMeta(projectMetaMap));
    });

    const connection: YjsProjectConnection = {
      doc,
      provider,
      broadcastProvider: new BroadcastSyncProvider(docId, doc),
      elementsArray,
      publishPlansArray,
      relationshipsArray,
      customTypesArray,
      schemasArray,
      timeSystemsArray,
      generatorsArray,
      elementTagsArray,
      customTagsArray,
      mediaTagsArray,
      mediaProjectTagsArray,
      trashMap,
      projectMetaMap,
    };
    this.yjsConnections.set(projectKey, connection);

    this.logger.debug(
      'LocalProjectElements',
      `Created Yjs connection for ${docId}`
    );

    return connection;
  }

  /**
   * Update elements
   */
  async updateElements(
    username: string,
    slug: string,
    elements: Element[]
  ): Promise<void> {
    await this.saveElements(username, slug, elements);
  }

  /**
   * Add element
   */
  async addElement(
    username: string,
    slug: string,
    type: Element['type'],
    name: string,
    parentId?: string,
    metadata: Record<string, string> = {},
    schemaId?: string
  ): Promise<Element[]> {
    const elements = this.elements();
    const parentIndex = parentId
      ? elements.findIndex(e => e.id === parentId)
      : -1;
    const parentLevel = parentIndex >= 0 ? elements[parentIndex].level : -1;

    const newElement: Element = {
      id: nanoid(),
      name,
      type,
      schemaId: schemaId || undefined,
      level: parentLevel + 1,
      expandable: type === ElementType.Folder,
      order: elements.length,
      parentId: parentId ?? null,
      version: 0,
      metadata,
    };

    const newElements = [...elements];
    newElements.splice(parentIndex + 1, 0, newElement);
    const recomputedElements = this.recomputePositions(newElements);

    await this.saveElements(username, slug, recomputedElements);
    return recomputedElements;
  }

  /**
   * Delete element
   */
  async deleteElement(
    username: string,
    slug: string,
    elementId: string
  ): Promise<Element[]> {
    const elements = this.elements();
    const index = elements.findIndex(e => e.id === elementId);
    if (index === -1) return elements;

    const subtree = this.getSubtree(elements, index);
    const newElements = elements.filter(e => !subtree.includes(e));
    const recomputedElements = this.recomputePositions(newElements);

    await this.saveElements(username, slug, recomputedElements);
    return recomputedElements;
  }

  /**
   * Move element
   */
  async moveElement(
    username: string,
    slug: string,
    elementId: string,
    targetIndex: number,
    newLevel: number
  ): Promise<Element[]> {
    const recomputedElements = this.elementTree.moveElement(
      this.elements(),
      elementId,
      targetIndex,
      newLevel
    );
    await this.saveElements(username, slug, recomputedElements);
    return recomputedElements;
  }

  /**
   * Rename element
   */
  async renameElement(
    username: string,
    slug: string,
    elementId: string,
    newName: string
  ): Promise<Element[]> {
    const elements = this.elements();
    const index = elements.findIndex(e => e.id === elementId);
    if (index === -1) return elements;

    const newElements = [...elements];
    newElements[index] = { ...newElements[index], name: newName };

    await this.saveElements(username, slug, newElements);
    return newElements;
  }

  /**
   * Clean up Yjs connection for a project (call when project is closed)
   */
  async closeConnection(username: string, slug: string): Promise<void> {
    const projectKey = `${username}:${slug}`;
    const connection = this.yjsConnections.get(projectKey);

    if (connection) {
      try {
        // Forget it first: whoever opens the project again meanwhile must not
        // get a connection that no longer stores anything.
        this.yjsConnections.delete(projectKey);
        connection.broadcastProvider.destroy();
        await connection.provider.destroy();
        connection.doc.destroy();
        this.logger.debug(
          'LocalProjectElements',
          `Closed connection for ${projectKey}`
        );
      } catch (error) {
        this.logger.error(
          'LocalProjectElements',
          'Failed to close connection',
          error
        );
      }
    }
  }

  /** The project's elements doc if it is already open, without opening it */
  getOpenYjsDocument(username: string, slug: string): Y.Doc | null {
    return this.yjsConnections.get(`${username}:${slug}`)?.doc ?? null;
  }

  /**
   * Get Yjs document for a project (for integration with online mode)
   */
  async getYjsDocument(username: string, slug: string): Promise<Y.Doc> {
    const connection = await this.getOrCreateConnection(username, slug);
    return connection.doc;
  }

  private getSubtree(elements: Element[], startIndex: number): Element[] {
    const startLevel = elements[startIndex].level;
    const subtree = [elements[startIndex]];

    for (let i = startIndex + 1; i < elements.length; i++) {
      if (elements[i].level > startLevel) {
        subtree.push(elements[i]);
      } else {
        break;
      }
    }

    return subtree;
  }

  private recomputePositions(elements: Element[]): Element[] {
    return elements.map((element, index) => ({
      ...element,
      order: index,
    }));
  }
}

/** Store a value, or remove the key when there is none. */
function setOrDelete(
  map: Y.Map<string>,
  key: string,
  value: string | undefined
): void {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}
