import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import {
  type Element,
  ElementType,
  type Project,
  SnapshotsService,
} from '@inkweld/index';
import { canvasMetadataKey, parseCanvasId } from '@models/canvas-edit';
import JSZip from '@progress/jszip-esm';
import { mediaExtension } from '@utils/media-extension';
import { projectCoverUrl } from '@utils/project-cover-url';
import { readProseTabs } from '@utils/prose-tabs';
import { firstValueFrom } from 'rxjs';

import { DocumentSyncState } from '../../models/document-sync-state';
import {
  type ArchiveDocumentContent,
  type ArchiveElement,
  type ArchiveMediaFile,
  type ArchiveProgress,
  type ArchiveSnapshot,
  archiveVersionFor,
  type ArchiveWorldbuildingData,
  ExportPhase,
  type ProjectArchive,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import {
  LocalSnapshotService,
  snapshotElementId,
} from '../local/local-snapshot.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import { DocumentRefreshService } from '../sync/document-refresh.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { hasContent } from '../worldbuilding/entry-values';
import {
  type WorldbuildingIdentity,
  WorldbuildingService,
} from '../worldbuilding/worldbuilding.service';
import { packIdentity } from './archive-identity';
import { DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';
import { templateSnapshotDocumentId } from './template-snapshot.service';

/**
 * Worldbuilding element types that have their own Yjs documents.
 */
const WORLDBUILDING_TYPES = new Set<ElementType>([ElementType.Worldbuilding]);

/**
 * Check if an element type is a worldbuilding type.
 */
function isWorldbuildingType(type: ElementType): boolean {
  return WORLDBUILDING_TYPES.has(type);
}

/** What an export has to tell besides that it succeeded. */
export interface ProjectExportResult {
  /**
   * Names of the chapters and entries that the archive has no text of: it could
   * not be read, or isn't on this device and could not be fetched either.
   */
  missing: string[];
  /**
   * Whether other devices may have changed something that isn't in the archive,
   * because the server could not be asked for everything.
   */
  mayBeOutdated: boolean;
  /**
   * Whether the archive may lack media, because some of the project's files
   * could not be downloaded from the server.
   */
  mediaIncomplete: boolean;
}

/** What this device has once the server was asked for the rest. */
interface FetchedProject {
  /** Whether the server answered. */
  isReached: boolean;
  /** Whether the tree and the text of every chapter are as on the server. */
  isCurrent: boolean;
  /** Ids of chapters whose text is on the server only. */
  absent: ReadonlySet<string>;
  mediaIncomplete: boolean;
}

/** Without a server, this device has all there is of a project. */
const EVERYTHING_HERE: FetchedProject = {
  isReached: false,
  isCurrent: true,
  absent: new Set(),
  mediaIncomplete: false,
};

/**
 * Service for exporting projects to archive files.
 *
 * Export behavior:
 * - Server mode: Fetches newer texts and missing media from the server before packaging
 * - Offline mode: Everything is already local, just packages it up
 *
 * The export creates a ZIP file containing:
 * - manifest.json - Archive metadata
 * - project.json - Project info
 * - elements.json - Element tree
 * - documents.json - Document content (ProseMirror JSON)
 * - worldbuilding.json - Worldbuilding data
 * - schemas.json - Worldbuilding templates
 * - relationships.json - Element relationships
 * - relationship-types.json - Custom relationship types
 * - publish-plans.json - Publish plans
 * - media/ - Media files (cover, inline images)
 */
@Injectable({
  providedIn: 'root',
})
export class ProjectExportService {
  private readonly logger = inject(LoggerService);
  private readonly projectState = inject(ProjectStateService);
  private readonly documentService = inject(DocumentService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly syncFactory = inject(ElementSyncProviderFactory);
  private readonly documentRefresh = inject(DocumentRefreshService);
  private readonly http = inject(HttpClient);
  private readonly setupService = inject(SetupService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly snapshotsApi = inject(SnapshotsService);

  /** Current export progress */
  readonly progress = signal<ArchiveProgress>({
    phase: ExportPhase.Initializing,
    progress: 0,
    message: 'Ready',
  });

  /** Whether an export is in progress */
  readonly isExporting = signal(false);

  /** Error from last export attempt */
  readonly error = signal<string | undefined>(undefined);

  /**
   * Export the current project to a ZIP archive.
   *
   * @throws ProjectArchiveError if export fails
   */
  async exportProject(): Promise<ProjectExportResult> {
    const project = this.projectState.project();
    if (!project) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.ValidationFailed,
        'No project is currently loaded'
      );
    }

    const { username, slug } = project;
    if (!username || !slug) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.ValidationFailed,
        'Project must have username and slug'
      );
    }

    this.isExporting.set(true);
    this.error.set(undefined);

    try {
      const isOffline = this.syncFactory.isLocalMode();
      const projectKey = `${username}/${slug}`;

      // Phase 1: Gather all project data. What is held for the open project is
      // read before the slow steps: another one may be open by their end.
      this.updateProgress(
        ExportPhase.PackagingElements,
        5,
        'Packaging elements...'
      );
      const pinnedElementIds = this.projectState.pinnedElementIds();
      const coverSource = this.projectState.coverSource();
      const homePage = this.projectState.homePage();
      const trashedIds = [...this.projectState.trashedElementIds()];
      const lists = await this.readLists(username, slug);
      const { elements } = lists;
      // Elements in the Trash are not exported, so links and tags of theirs
      // are left out too, but not those of any element that is in the export
      // (an entry an older build's restore left behind).
      const exportedIds = new Set(elements.map(e => e.id));
      const trashed = new Set(trashedIds.filter(id => !exportedIds.has(id)));
      const relationships = lists.relationships.filter(
        r => !trashed.has(r.sourceElementId) && !trashed.has(r.targetElementId)
      );
      const elementTags = lists.elementTags.filter(
        t => !trashed.has(t.elementId)
      );
      const mediaTags = lists.mediaTags.filter(t => !trashed.has(t.elementId));

      // Phase 2: In server mode, fetch what this device doesn't have yet
      const fetched = isOffline
        ? EVERYTHING_HERE
        : await this.fetchFromServer(project, elements);

      this.updateProgress(
        ExportPhase.PackagingDocuments,
        35,
        'Packaging documents...'
      );
      const { documents, missing: missingChapters } =
        await this.getDocumentContent(elements, username, slug, fetched.absent);

      this.updateProgress(
        ExportPhase.PackagingWorldbuilding,
        50,
        'Packaging worldbuilding data...'
      );
      const { worldbuilding, missing: missingEntries } =
        await this.getWorldbuildingData(lists, username, slug);

      // Phase 3: Get snapshots
      this.updateProgress(
        ExportPhase.PackagingSnapshots,
        55,
        'Packaging snapshots...'
      );
      const { snapshots, isComplete: hasAllSnapshots } =
        await this.getSnapshots(
          project,
          { exportedIds, trashed },
          lists.schemas,
          fetched.isReached
        );

      // Phase 4: Get media files
      this.updateProgress(
        ExportPhase.PackagingMedia,
        65,
        'Packaging media files...'
      );
      const { mediaManifest, mediaBlobs } =
        await this.getMediaFiles(projectKey);

      // Phase 5: Create archive
      this.updateProgress(
        ExportPhase.CreatingArchive,
        80,
        'Creating archive...'
      );

      const archiveElements = elements.map(e => this.elementToArchive(e));
      const archive: ProjectArchive = {
        manifest: {
          version: archiveVersionFor({
            elements: archiveElements,
            worldbuilding,
          }),
          exportedAt: new Date().toISOString(),
          projectTitle: project.title,
          originalSlug: slug,
        },
        project: {
          title: project.title,
          description: project.description ?? undefined,
          slug: slug,
          hasCover: mediaManifest.some(m => m.mediaId.startsWith('cover')),
          pinnedElementIds,
          coverSource,
          homePage,
        },
        elements: archiveElements,
        documents,
        worldbuilding,
        schemas: lists.schemas,
        timeSystems: lists.timeSystems,
        generators: lists.generators,
        relationships,
        customRelationshipTypes: lists.customRelationshipTypes,
        tags: lists.tags,
        elementTags,
        mediaTags,
        publishPlans: lists.publishPlans,
        media: mediaManifest,
        snapshots,
      };

      // Create ZIP
      const zip = this.createZip(archive, mediaBlobs);

      // Generate filename and trigger download
      const timestamp = new Date()
        .toISOString()
        .replaceAll(/[:.]/g, '-')
        .replaceAll('T', '_')
        .split('.')[0];
      const filename = `${slug}_${timestamp}.inkweld.zip`;

      this.updateProgress(ExportPhase.Complete, 100, 'Export complete!');
      await this.downloadZip(zip, filename);

      this.logger.info(
        'ProjectExport',
        `Exported project ${projectKey} to ${filename}`
      );
      return {
        missing: [...missingChapters, ...missingEntries],
        mayBeOutdated: !fetched.isCurrent || !hasAllSnapshots,
        mediaIncomplete: fetched.mediaIncomplete,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed';
      this.error.set(message);
      this.logger.error('ProjectExport', 'Export failed', err);

      if (err instanceof ProjectArchiveError) {
        throw err;
      }
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.StorageError,
        message,
        err
      );
    } finally {
      this.isExporting.set(false);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Fetching from the Server (Server Mode Only)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Bring this device up to date, since the archive is packed from what is
   * stored here. What cannot be fetched does not stop the export.
   */
  private async fetchFromServer(
    project: Project,
    elements: Element[]
  ): Promise<FetchedProject> {
    const { username, slug } = project;
    const isTreeCurrent =
      this.projectState.getSyncState() === DocumentSyncState.Synced;

    this.updateProgress(
      ExportPhase.SyncingDocuments,
      10,
      'Syncing documents...'
    );
    const chapters = elements
      .filter(e => e.type === ElementType.Item)
      .map(({ id }) => id);
    const documentId = (id: string) => `${username}:${slug}:${id}`;
    const { reached, documents } = await this.documentRefresh.refresh(
      username,
      slug,
      chapters.map(documentId)
    );
    const stateOf = (id: string) => documents.get(documentId(id))?.state;

    const hasAllMedia =
      reached &&
      (await this.ensureMediaDownloaded(project, `${username}/${slug}`));
    return {
      isReached: reached,
      isCurrent:
        isTreeCurrent && chapters.every(id => stateOf(id) === 'current'),
      absent: new Set(chapters.filter(id => stateOf(id) === 'missing')),
      mediaIncomplete: !hasAllMedia,
    };
  }

  /**
   * Ensure all media is downloaded from server, since the archive is packed
   * from the local copies. A file that cannot be fetched does not stop the
   * export: resolves to whether all of it arrived.
   */
  private async ensureMediaDownloaded(
    project: Project,
    projectKey: string
  ): Promise<boolean> {
    let complete = true;
    this.updateProgress(ExportPhase.DownloadingMedia, 25, 'Checking media...');

    try {
      await this.mediaSync.checkSyncStatus(projectKey);
      await this.mediaSync.downloadAllFromServer(projectKey);
    } catch (err) {
      complete = false;
      this.logger.warn(
        'ProjectExport',
        'Some media could not be downloaded from the server',
        err
      );
    }

    // Determine cover media ID from the project's coverImage field
    const coverFilename = project.coverImage;
    if (!coverFilename) return complete;
    const coverMediaId = coverFilename.replace(/\.[^.]+$/, '');

    const hasCover = await this.localStorage.hasMedia(projectKey, coverMediaId);

    const serverUrl = this.setupService.getServerUrl();
    if (!hasCover && serverUrl) {
      this.updateProgress(
        ExportPhase.DownloadingMedia,
        27,
        'Downloading cover image...'
      );
      try {
        // Download cover from server
        const coverBlob = await firstValueFrom(
          this.http.get(
            projectCoverUrl(
              serverUrl,
              project.username,
              project.slug,
              coverMediaId
            ),
            { responseType: 'blob', withCredentials: true }
          )
        );
        if (coverBlob) {
          await this.localStorage.saveMedia(
            projectKey,
            coverMediaId,
            coverBlob,
            coverFilename
          );
          this.logger.debug(
            'ProjectExport',
            'Downloaded cover image from server'
          );
        }
      } catch {
        // Cover might not exist, that's OK
        this.logger.debug('ProjectExport', 'No cover image on server');
      }
    }
    return complete;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Data Gathering
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * The open project's lists, all read at the same moment: another project can
   * be opened during any wait, and the services show its lists from then on.
   */
  private async readLists(username: string, slug: string) {
    if (!this.syncFactory.isLocalMode()) return this.readListsFromProvider();

    const local = this.localElements;
    const isLoaded = await local
      .loadElements(username, slug)
      .catch(() => false);
    if (!isLoaded) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.StorageError,
        'The project could not be read, or another one was opened meanwhile'
      );
    }
    return {
      elements: local.elements(),
      schemas: local.schemas(),
      timeSystems: local.timeSystems(),
      generators: local.generators(),
      relationships: local.relationships(),
      customRelationshipTypes: local.customRelationshipTypes(),
      tags: local.customTags(),
      elementTags: local.elementTags(),
      mediaTags: local.mediaTags(),
      publishPlans: local.publishPlans(),
    };
  }

  /**
   * In server mode the provider holds the open project. localElements has a
   * copy of its own then, without what was added since that was opened.
   */
  private readListsFromProvider() {
    if (this.projectState.isLoading()) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.StorageError,
        'The project is still loading'
      );
    }
    const open = this.syncFactory.getProvider();
    return {
      elements: this.withLiveCanvases(this.projectState.elements()),
      schemas: open.getSchemas(),
      timeSystems: open.getTimeSystems(),
      generators: open.getGenerators(),
      relationships: open.getRelationships(),
      customRelationshipTypes: open.getCustomRelationshipTypes(),
      tags: open.getCustomTags(),
      elementTags: open.getElementTags(),
      mediaTags: open.getMediaTags(),
      publishPlans: open.getPublishPlans(),
    };
  }

  /**
   * The drawing of a canvas, or of a canvas tab, is copied to its element's
   * metadata, which archives read, a few seconds after an edit. Take the
   * drawings themselves.
   */
  private withLiveCanvases(elements: Element[]): Element[] {
    const drawings = new Map<string, Record<string, string>>();
    for (const canvasId of this.projectState.listCanvasIds()) {
      const contents = this.projectState.getCanvasContents(canvasId);
      // Imported and never drawn on: only the metadata holds the drawing.
      if (!contents?.layers.length && !contents?.objects.length) continue;
      const { elementId } = parseCanvasId(canvasId);
      drawings.set(elementId, {
        ...drawings.get(elementId),
        [canvasMetadataKey(canvasId)]: JSON.stringify(contents),
      });
    }
    return elements.map(element => {
      const drawn = drawings.get(element.id);
      return drawn
        ? { ...element, metadata: { ...element.metadata, ...drawn } }
        : element;
    });
  }

  /**
   * Get document content for all ITEM elements, and the names of those whose
   * content can't be had: the `absent` ones, and those that can't be read.
   */
  private async getDocumentContent(
    elements: Element[],
    username: string,
    slug: string,
    absent: ReadonlySet<string>
  ): Promise<{ documents: ArchiveDocumentContent[]; missing: string[] }> {
    const documents: ArchiveDocumentContent[] = [];
    const missing: string[] = [];
    const itemElements = elements.filter(e => e.type === ElementType.Item);

    // Sequential: progress is reported per document and each read opens the
    // document, so they are read one at a time in element order.
    await forEachSequential(itemElements, async (elem, i) => {
      this.updateProgress(
        ExportPhase.PackagingDocuments,
        35 + (15 * i) / itemElements.length,
        'Packaging documents...',
        `Document ${i + 1} of ${itemElements.length}`,
        i,
        itemElements.length
      );

      if (absent.has(elem.id)) {
        missing.push(elem.name);
        return;
      }
      const docId = `${username}:${slug}:${elem.id}`;
      try {
        const content = await this.documentService.getDocumentContent(docId);
        if (content !== null) {
          documents.push({
            elementId: elem.id,
            content,
          });
        }
      } catch (err) {
        this.logger.warn(
          'ProjectExport',
          `Failed to get content for document ${elem.id}`,
          err
        );
        missing.push(elem.name);
      }
    });

    return { documents, missing };
  }

  /**
   * Get worldbuilding data for all worldbuilding elements, and the names of
   * those whose data can't be had.
   */
  private async getWorldbuildingData(
    {
      elements,
      schemas,
    }: Pick<ProjectArchive, 'schemas'> & {
      elements: Element[];
    },
    username: string,
    slug: string
  ): Promise<{ worldbuilding: ArchiveWorldbuildingData[]; missing: string[] }> {
    const worldbuilding: ArchiveWorldbuildingData[] = [];
    const missing: string[] = [];
    const wbElements = elements.filter(e => isWorldbuildingType(e.type));

    // Sequential: progress is reported per element and each read opens the
    // element's document, so they are read one at a time in element order.
    await forEachSequential(wbElements, async (elem, i) => {
      this.updateProgress(
        ExportPhase.PackagingWorldbuilding,
        50 + (10 * i) / wbElements.length,
        'Packaging worldbuilding data...',
        `Element ${i + 1} of ${wbElements.length}`,
        i,
        wbElements.length
      );

      try {
        if (await this.isEntryOutOfReach(elem.id, username, slug)) {
          missing.push(elem.name);
          return;
        }
        const data = await this.worldbuildingService.getWorldbuildingData(
          elem.id,
          username,
          slug
        );
        if (data) {
          const schemaId = (data['schemaId'] as string) || elem.schemaId || '';
          const flatData = this.flattenYjsData(data);

          const schemaCopy =
            await this.worldbuildingService.getElementSchemaCopy(
              elem.id,
              username,
              slug
            );

          const identity = await this.readIdentity(elem.id, username, slug);
          const template =
            schemaCopy?.schema ?? schemas.find(({ id }) => id === schemaId);

          const doc = await this.worldbuildingService.openElementDocument(
            elem.id,
            username,
            slug
          );
          const prose = doc ? readProseTabs(doc.ydoc) : {};

          worldbuilding.push({
            elementId: elem.id,
            schemaId,
            ...(identity
              ? packIdentity(flatData, identity, template)
              : { data: flatData }),
            ...(schemaCopy
              ? {
                  schema: schemaCopy.schema,
                  schemaBaseHash: schemaCopy.baseHash,
                }
              : {}),
            ...(Object.keys(prose).length > 0 ? { prose } : {}),
          });
        }
      } catch (err) {
        this.logger.warn(
          'ProjectExport',
          `Failed to get worldbuilding data for ${elem.id}`,
          err
        );
        missing.push(elem.name);
      }
    });

    return { worldbuilding, missing };
  }

  /**
   * Whether an entry's content is not on this device and could not be fetched,
   * or this browser can't read its copy.
   */
  private async isEntryOutOfReach(
    elementId: string,
    username: string,
    slug: string
  ): Promise<boolean> {
    const entry = await this.worldbuildingService.openElementDocument(
      elementId,
      username,
      slug
    );
    // Asked for empty ones only: an entry stays connected once it was asked for.
    return (
      !!entry &&
      !hasContent(entry.ydoc) &&
      !(await this.worldbuildingService.isContentKnown(
        elementId,
        username,
        slug
      ))
    );
  }

  /** What an entry's Identity page holds. Failing to read it is only logged. */
  private async readIdentity(
    elementId: string,
    username: string,
    slug: string
  ): Promise<WorldbuildingIdentity | undefined> {
    try {
      return await this.worldbuildingService.getIdentityData(
        elementId,
        username,
        slug
      );
    } catch (identityErr) {
      this.logger.warn(
        'ProjectExport',
        `Failed to get identity data for ${elementId}`,
        identityErr
      );
      return undefined;
    }
  }

  /**
   * Flatten Yjs data to plain JSON.
   * Converts Y.Array to arrays and Y.Map to objects.
   */
  private flattenYjsData(
    data: Record<string, unknown>
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(data)) {
      if (value === null || value === undefined) {
        result[key] = value;
      } else if (Array.isArray(value)) {
        result[key] = value.map((item: unknown) =>
          typeof item === 'object' && item !== null
            ? this.flattenYjsData(item as Record<string, unknown>)
            : item
        );
      } else if (
        typeof value === 'object' &&
        'toArray' in value &&
        typeof (value as { toArray?: () => unknown[] }).toArray === 'function'
      ) {
        // Y.Array - use explicit cast to avoid unsafe function call
        const toArrayFn = (value as { toArray: () => unknown[] }).toArray.bind(
          value
        );
        result[key] = toArrayFn().map((item: unknown) =>
          typeof item === 'object' && item !== null
            ? this.flattenYjsData(item as Record<string, unknown>)
            : item
        );
      } else if (
        typeof value === 'object' &&
        'toJSON' in value &&
        typeof (value as { toJSON?: () => unknown }).toJSON === 'function'
      ) {
        // Y.Map or other Yjs type - use explicit cast to avoid unsafe function call
        const toJSONFn = (
          value as { toJSON: () => Record<string, unknown> }
        ).toJSON.bind(value);
        result[key] = this.flattenYjsData(toJSONFn());
      } else if (typeof value === 'object') {
        result[key] = this.flattenYjsData(value as Record<string, unknown>);
      } else {
        result[key] = value;
      }
    }

    return result;
  }

  /**
   * Get document snapshots for export.
   *
   * Local snapshots are the source of truth in Browser and Cloud Sync modes.
   * In Realtime mode the server may hold snapshots this device never saw
   * (taken elsewhere, or lost with cleared browser data), so those are
   * fetched and merged in too, if it answers; otherwise an archive silently
   * drops history the snapshot list shows.
   */
  private async getSnapshots(
    { username, slug }: Project,
    {
      exportedIds,
      trashed,
    }: { exportedIds: ReadonlySet<string>; trashed: ReadonlySet<string> },
    schemas: ProjectArchive['schemas'],
    isServerReached: boolean
  ): Promise<{ snapshots: ArchiveSnapshot[]; isComplete: boolean }> {
    const templateIds = new Set(
      schemas.map(({ id }) => templateSnapshotDocumentId(id))
    );
    // A snapshot holds the whole text, also of a chapter that is in the Trash
    // or was deleted for good. Whoever is given the file could read it. An
    // imported id can look like the address of another element.
    const isExported = ({ documentId }: { documentId: string }) =>
      exportedIds.has(documentId) ||
      templateIds.has(documentId) ||
      (!trashed.has(documentId) &&
        exportedIds.has(snapshotElementId(documentId)));
    const storedSnapshots = (
      await this.localSnapshots.getSnapshotsForExport(`${username}/${slug}`)
    ).filter(isExported);

    const archiveSnapshots: ArchiveSnapshot[] = storedSnapshots.map(s => ({
      documentId: s.documentId,
      name: s.name,
      description: s.description,
      // New format
      xmlContent: s.xmlContent,
      worldbuildingData: s.worldbuildingData,
      wordCount: s.wordCount,
      metadata: s.metadata,
      createdAt: s.createdAt,
    }));

    if (this.syncFactory.isLocalMode()) {
      return { snapshots: archiveSnapshots, isComplete: true };
    }
    if (!isServerReached) {
      return { snapshots: archiveSnapshots, isComplete: false };
    }

    const knownServerIds = new Set(
      storedSnapshots.map(s => s.serverId).filter((id): id is string => !!id)
    );
    let isComplete = true;
    try {
      const serverList = await firstValueFrom(
        this.snapshotsApi.listProjectSnapshots(username, slug)
      );
      // Sequential: one server request at a time; the first failure stops the
      // remaining requests (handled below).
      await forEachSequential(serverList.filter(isExported), async summary => {
        if (knownServerIds.has(summary.id)) return;
        const full = await firstValueFrom(
          this.snapshotsApi.getProjectSnapshot(username, slug, summary.id)
        );
        archiveSnapshots.push({
          documentId: full.documentId,
          name: full.name,
          description: full.description ?? undefined,
          xmlContent: full.xmlContent ?? '',
          worldbuildingData: full.worldbuildingData as
            Record<string, unknown> | undefined,
          wordCount: full.wordCount ?? undefined,
          metadata: full.metadata as Record<string, unknown> | undefined,
          createdAt: full.createdAt,
        });
      });
    } catch (error) {
      isComplete = false;
      this.logger.warn(
        'ProjectExport',
        'Could not fetch server snapshots; archive contains local snapshots only',
        error
      );
    }

    archiveSnapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { snapshots: archiveSnapshots, isComplete };
  }

  /**
   * Get media files from IndexedDB.
   */
  private async getMediaFiles(projectKey: string): Promise<{
    mediaManifest: ArchiveMediaFile[];
    mediaBlobs: Map<string, Blob>;
  }> {
    const mediaManifest: ArchiveMediaFile[] = [];
    const mediaBlobs = new Map<string, Blob>();

    // List all media for this project
    const mediaList = await this.localStorage.listMedia(projectKey);

    // Sequential: progress is reported per file, and blobs are large, so they
    // are read one at a time to bound memory use.
    await forEachSequential(mediaList, async (info, i) => {
      this.updateProgress(
        ExportPhase.PackagingMedia,
        65 + (15 * i) / mediaList.length,
        'Packaging media files...',
        `File ${i + 1} of ${mediaList.length}`,
        i,
        mediaList.length
      );

      const blob = await this.localStorage.getMedia(projectKey, info.mediaId);
      if (blob) {
        const archivePath = `media/${info.mediaId}.${mediaExtension(info.mimeType)}`;

        mediaManifest.push({
          mediaId: info.mediaId,
          mimeType: info.mimeType,
          size: info.size,
          filename: info.filename,
          archivePath,
        });

        mediaBlobs.set(archivePath, blob);
      }
    });

    return { mediaManifest, mediaBlobs };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Archive Creation
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Convert an Element to ArchiveElement.
   */
  private elementToArchive(element: Element): ArchiveElement {
    return {
      id: element.id,
      name: element.name,
      type: element.type,
      schemaId: element.schemaId,
      order: element.order,
      level: element.level,
      parentId: element.parentId ?? null,
      expandable: element.expandable,
      version: element.version,
      metadata: element.metadata || {},
    };
  }

  /**
   * Create the ZIP archive.
   */
  private createZip(
    archive: ProjectArchive,
    mediaBlobs: Map<string, Blob>
  ): JSZip {
    const zip = new JSZip();

    // Add JSON files
    zip.file('manifest.json', JSON.stringify(archive.manifest, null, 2));
    zip.file('project.json', JSON.stringify(archive.project, null, 2));
    zip.file('elements.json', JSON.stringify(archive.elements, null, 2));
    zip.file('documents.json', JSON.stringify(archive.documents, null, 2));
    zip.file(
      'worldbuilding.json',
      JSON.stringify(archive.worldbuilding, null, 2)
    );
    zip.file('schemas.json', JSON.stringify(archive.schemas, null, 2));
    zip.file('time-systems.json', JSON.stringify(archive.timeSystems, null, 2));
    zip.file(
      'generators.json',
      JSON.stringify(archive.generators ?? [], null, 2)
    );
    zip.file(
      'relationships.json',
      JSON.stringify(archive.relationships, null, 2)
    );
    zip.file(
      'relationship-types.json',
      JSON.stringify(archive.customRelationshipTypes, null, 2)
    );
    zip.file('tags.json', JSON.stringify(archive.tags, null, 2));
    zip.file('element-tags.json', JSON.stringify(archive.elementTags, null, 2));
    zip.file(
      'media-tags.json',
      JSON.stringify(archive.mediaTags ?? [], null, 2)
    );
    zip.file(
      'publish-plans.json',
      JSON.stringify(archive.publishPlans, null, 2)
    );
    zip.file('media-index.json', JSON.stringify(archive.media, null, 2));

    // Add snapshots if present
    if (archive.snapshots && archive.snapshots.length > 0) {
      zip.file('snapshots.json', JSON.stringify(archive.snapshots, null, 2));
    }

    // Add media files
    for (const [path, blob] of mediaBlobs) {
      zip.file(path, blob);
    }

    return zip;
  }

  /**
   * Download the ZIP file.
   */
  private async downloadZip(zip: JSZip, filename: string): Promise<void> {
    const blob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Update the progress signal.
   */
  private updateProgress(
    phase: ExportPhase,
    progress: number,
    message: string,
    detail?: string,
    currentItem?: number,
    totalItems?: number
  ): void {
    this.progress.set({
      phase,
      progress,
      message,
      detail,
      currentItem,
      totalItems,
    });
  }
}
