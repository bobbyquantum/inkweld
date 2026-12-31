import { inject, Injectable, signal } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Element, type Project, ProjectsService } from '@inkweld/index';
import { parseCoverSource } from '@models/cover-source';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type Generator } from '@models/generator';
import { type HomePage, parseHomePage } from '@models/home-page';
import { type MediaTag } from '@models/media-tag.model';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import JSZip from '@progress/jszip-esm';
import { mediaIdFromReference } from '@utils/media-reference';
import { slugify, trimHyphens } from '@utils/string-utils';
import { firstValueFrom, from, timeout } from 'rxjs';

import {
  ARCHIVE_VERSION,
  type ArchiveDocumentContent,
  type ArchiveElement,
  type ArchiveManifest,
  type ArchiveMediaFile,
  type ArchiveProgress,
  type ArchiveSnapshot,
  type ArchiveWorldbuildingData,
  ImportPhase,
  type ProjectArchive,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { LoggerService } from '../core/logger.service';
import { LocalProjectService } from '../local/local-project.service';
import { LocalProjectDataService } from '../local/local-project-data.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import { LocalSnapshotService } from '../local/local-snapshot.service';
import { LocalStorageService } from '../local/local-storage.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { ProjectUploadService } from '../sync/project-upload.service';
import { UnifiedUserService } from '../user/unified-user.service';
import { coverTimestamp, resolveMediaType } from './archive-media';
import { DocumentImportService } from './document-import.service';
import { ProjectService } from './project.service';
import { isSlugTaken } from './project-service-error';

/** How long the address waits for the project list of a slow server */
const LIST_TIMEOUT_MS = 5000;

/**
 * Result of slug validation.
 */
export interface SlugValidationResult {
  valid: boolean;
  available: boolean;
  suggestion?: string;
  error?: string;
}

/**
 * Options for project import.
 */
export interface ImportOptions {
  /** Target slug for the imported project (user will be prompted if not provided) */
  slug?: string;
}

/**
 * Service for importing projects from archive files.
 *
 * Import behavior:
 * - Offline mode: Creates project locally using LocalProjectService
 * - Server mode: Creates project via API, imports on this device, then sends
 *   the whole project to the server
 *
 * The import process:
 * 1. Validate and extract archive
 * 2. Prompt user for slug (with availability check)
 * 3. Create project (offline or server)
 * 4. Import elements structure
 * 5. Import document contents
 * 6. Import worldbuilding data
 * 7. Import schemas, relationships, publish plans
 * 8. Import media files
 * 9. Send the project to the server (server mode)
 */
/** The sidebar pins an archive names, or undefined when it names none. */
function parsePinnedIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((id): id is string => typeof id === 'string');
}

@Injectable({
  providedIn: 'root',
})
export class ProjectImportService {
  private readonly logger = inject(LoggerService);
  private readonly syncFactory = inject(ElementSyncProviderFactory);
  private readonly localProject = inject(LocalProjectService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly projectsService = inject(ProjectsService);
  private readonly documentImport = inject(DocumentImportService);
  private readonly projectService = inject(ProjectService);
  private readonly projectUpload = inject(ProjectUploadService);
  private readonly projectActivation = inject(ProjectActivationService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly userService = inject(UnifiedUserService);

  /** Current import progress */
  readonly progress = signal<ArchiveProgress>({
    phase: ImportPhase.Initializing,
    progress: 0,
    message: 'Ready',
  });

  /** Whether an import is in progress */
  readonly isImporting = signal(false);

  /** Error from last import attempt */
  readonly error = signal<string | undefined>(undefined);

  /**
   * What the last import couldn't send to the server, as a line to show. The
   * project is complete on this device all the same.
   */
  readonly unsent = signal<string | undefined>(undefined);

  /**
   * Import a project from a ZIP archive file.
   *
   * @param file - The ZIP file to import
   * @param options - Import options (slug)
   * @returns The created project
   * @throws ProjectArchiveError if import fails
   */
  async importProject(
    file: File,
    options: ImportOptions = {}
  ): Promise<Project> {
    this.isImporting.set(true);
    this.error.set(undefined);
    this.unsent.set(undefined);

    try {
      // Phase 1: Load archive
      this.updateProgress(ImportPhase.LoadingArchive, 5, 'Loading archive...');
      const archive = await this.loadArchive(file);

      // Phase 2: Validate archive version and structure
      this.updateProgress(
        ImportPhase.ValidatingArchive,
        10,
        'Validating archive...'
      );
      this.validateArchive(archive);

      // Phase 3: Determine slug (must be provided via options for now)
      if (!options.slug) {
        throw new ProjectArchiveError(
          ProjectArchiveErrorType.ValidationFailed,
          'Slug must be provided for import. Use the dialog to select a slug.'
        );
      }

      const slug = options.slug;

      // Phase 4: Create the project
      this.updateProgress(
        ImportPhase.CreatingProject,
        15,
        'Creating project...'
      );
      const project = await this.createProject(archive, slug);
      const projectKey = `${project.username}/${project.slug}`;
      // What is here now isn't known to be left of a deleted project, so it has
      // to stay when the import fails.
      const hadContent = await this.localProjectData.hasContent(
        project.username,
        project.slug
      );

      try {
        // Phase 5: Import elements
        this.updateProgress(
          ImportPhase.ImportingElements,
          25,
          'Importing elements...'
        );
        await this.importElements(
          archive.elements,
          project.username,
          project.slug
        );

        // Phase 6: Import documents
        this.updateProgress(
          ImportPhase.ImportingDocuments,
          40,
          'Importing documents...'
        );
        await this.importDocuments(
          archive.documents,
          project.username,
          project.slug
        );

        // Phase 7: Import worldbuilding data
        this.updateProgress(
          ImportPhase.ImportingWorldbuilding,
          55,
          'Importing worldbuilding data...'
        );
        await this.importWorldbuilding(archive, project.username, project.slug);

        // Phase 8: Import additional project data
        this.updateProgress(
          ImportPhase.ImportingData,
          70,
          'Importing project data...'
        );
        await this.importProjectData(archive, project.username, project.slug);
        // Its tree is only in memory if there is no room for it
        await this.localElements.flush(project.username, project.slug);

        // Phase 9: Import snapshots
        if (archive.snapshots && archive.snapshots.length > 0) {
          this.updateProgress(
            ImportPhase.ImportingSnapshots,
            78,
            'Importing snapshots...'
          );
          await this.importSnapshots(archive.snapshots, projectKey);
        }

        // Phase 10: Import media
        this.updateProgress(
          ImportPhase.ImportingMedia,
          85,
          'Importing media...'
        );
        await this.importMedia(
          archive,
          file,
          projectKey,
          project.username,
          project.slug
        );
      } catch (err) {
        // Cleanup on failure - try to delete the partially created project
        this.logger.warn(
          'ProjectImport',
          `Import failed, attempting cleanup for ${projectKey}`,
          err
        );
        await this.cleanupFailedImport(
          project.username,
          project.slug,
          hadContent
        );
        throw err;
      }

      // Before it is sent, which can take minutes: whoever closes the window
      // meanwhile finds it on this device's bookshelf.
      await this.projectActivation
        .activate(projectKey, project.id)
        .catch(() => undefined);

      // Phase 11: Send it. No longer part of what can fail the import: the
      // project is here, and what the server doesn't get now it gets later.
      if (!this.syncFactory.isLocalMode()) {
        await this.sendToServer(projectKey, project.title);
      }

      this.updateProgress(ImportPhase.Complete, 100, 'Import complete!');
      this.logger.info(
        'ProjectImport',
        `Imported project ${projectKey} from ${file.name}`
      );

      return project;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Import failed';
      this.error.set(message);
      this.logger.error('ProjectImport', 'Import failed', err);

      if (err instanceof ProjectArchiveError) {
        throw err;
      }
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.StorageError,
        message,
        err
      );
    } finally {
      this.isImporting.set(false);
    }
  }

  private async sendToServer(projectKey: string, title: string): Promise<void> {
    const { reached, missing } = await this.projectUpload.send(
      projectKey,
      step => this.updateProgress(ImportPhase.Finalizing, 95, step)
    );
    if (!reached || missing.length > 0) {
      this.unsent.set(this.projectUpload.describe(title, missing));
    }
  }

  /**
   * Load the projects by which {@link validateSlug} knows what is taken. With
   * a server the list is as old as the last visit to the bookshelf: it lacks
   * what was imported in a project's settings or created elsewhere since then.
   */
  async loadTakenSlugs(): Promise<void> {
    const { initialized, projects } = this.projectService;
    // An empty bookshelf would show that it is loading, behind the window.
    const isEmptyShelf = initialized() && projects().length === 0;
    if (this.syncFactory.isLocalMode() || isEmptyShelf) return;
    try {
      await firstValueFrom(
        from(this.projectService.loadAllProjects()).pipe(
          timeout(LIST_TIMEOUT_MS)
        )
      );
    } catch (err) {
      this.logger.warn(
        'ProjectImport',
        'No project list; the server will say whether the address is taken',
        err
      );
    }
  }

  /**
   * Validate a slug for availability.
   *
   * @param slug - The slug to validate
   * @returns Validation result with availability status
   */
  validateSlug(slug: string): SlugValidationResult {
    // Basic format validation
    const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    if (!slugRegex.test(slug)) {
      return {
        valid: false,
        available: false,
        error: 'Slug must be lowercase letters, numbers, and hyphens only',
        suggestion: slugify(slug),
      };
    }

    if (slug.length < 3) {
      return {
        valid: false,
        available: false,
        error: 'Slug must be at least 3 characters',
      };
    }

    if (slug.length > 50) {
      return {
        valid: false,
        available: false,
        error: 'Slug must be 50 characters or less',
      };
    }

    // Check the projects already loaded; the server has the last word when
    // the project is created.
    const username = this.ownUsername();
    const taken = this.syncFactory.isLocalMode()
      ? this.localProject.getProject(username, slug) !== null
      : this.projectService
          .projects()
          .some(p => p.username === username && p.slug === slug);
    return {
      valid: true,
      available: !taken,
      error: taken ? 'A project with this slug already exists' : undefined,
    };
  }

  /** An import belongs to the person who does it, whoever owns the project
   * from which the window was opened. */
  private ownUsername(): string {
    return this.userService.currentUser()?.username ?? '';
  }

  /**
   * Generate a slug suggestion from a title. When that slug is taken, as it is
   * when a project is imported next to its original, the first free number is
   * added.
   */
  suggestSlug(title: string): string {
    const base = slugify(title);
    let suggestion = base;
    for (let copy = 2; copy < 100; copy++) {
      const { valid, available } = this.validateSlug(suggestion);
      if (!valid || available) break;
      suggestion = `${trimHyphens(base.slice(0, 46))}-${copy}`;
    }
    return suggestion;
  }

  /**
   * Extract and preview archive metadata without importing.
   */
  async previewArchive(file: File): Promise<{
    manifest: ArchiveManifest;
    project: ProjectArchive['project'];
    counts: {
      elements: number;
      documents: number;
      worldbuildingEntries: number;
      schemas: number;
      mediaFiles: number;
    };
  }> {
    const archive = await this.loadArchive(file);
    this.validateArchive(archive);
    return {
      manifest: archive.manifest,
      project: archive.project,
      counts: {
        elements: archive.elements.length,
        documents: archive.documents.length,
        worldbuildingEntries: archive.worldbuilding.length,
        schemas: archive.schemas.length,
        mediaFiles: archive.media.length,
      },
    };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Archive Loading & Validation
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Load and parse the archive from a file.
   */
  private async loadArchive(file: File): Promise<ProjectArchive> {
    const zip = await new JSZip().loadAsync(file);

    // Read required JSON files
    const manifestJson = await this.readJsonFile<ArchiveManifest>(
      zip,
      'manifest.json'
    );
    const projectJson = await this.readJsonFile<ProjectArchive['project']>(
      zip,
      'project.json'
    );
    const elementsJson = await this.readJsonFile<ArchiveElement[]>(
      zip,
      'elements.json'
    );
    const documentsJson = await this.readJsonFile<ArchiveDocumentContent[]>(
      zip,
      'documents.json'
    );
    const worldbuildingJson = await this.readJsonFile<
      ArchiveWorldbuildingData[]
    >(zip, 'worldbuilding.json');

    // Read optional JSON files
    const schemasJson = await this.readJsonFile<ElementTypeSchema[]>(
      zip,
      'schemas.json',
      []
    );
    const timeSystemsJson = await this.readJsonFile<TimeSystem[]>(
      zip,
      'time-systems.json',
      []
    );
    const generatorsJson = await this.readJsonFile<Generator[]>(
      zip,
      'generators.json',
      []
    );
    const relationshipsJson = await this.readJsonFile<ElementRelationship[]>(
      zip,
      'relationships.json',
      []
    );
    const customTypesJson = await this.readJsonFile<
      RelationshipTypeDefinition[]
    >(zip, 'relationship-types.json', []);
    const tagsJson = await this.readJsonFile<TagDefinition[]>(
      zip,
      'tags.json',
      []
    );
    const elementTagsJson = await this.readJsonFile<ElementTag[]>(
      zip,
      'element-tags.json',
      []
    );
    const mediaTagsJson = await this.readJsonFile<MediaTag[]>(
      zip,
      'media-tags.json',
      []
    );
    const publishPlansJson = await this.readJsonFile<PublishPlan[]>(
      zip,
      'publish-plans.json',
      []
    );
    const mediaIndexJson = await this.readJsonFile<ArchiveMediaFile[]>(
      zip,
      'media-index.json',
      []
    );

    // Read optional snapshots file
    const snapshotsJson = await this.readJsonFile<ArchiveSnapshot[]>(
      zip,
      'snapshots.json',
      []
    );

    return {
      manifest: manifestJson,
      project: projectJson,
      elements: elementsJson,
      documents: documentsJson,
      worldbuilding: worldbuildingJson,
      schemas: schemasJson,
      timeSystems: timeSystemsJson,
      generators: generatorsJson,
      relationships: relationshipsJson,
      customRelationshipTypes: customTypesJson,
      tags: tagsJson,
      elementTags: elementTagsJson,
      mediaTags: mediaTagsJson,
      publishPlans: publishPlansJson,
      media: mediaIndexJson,
      snapshots: snapshotsJson,
    };
  }

  /**
   * Read and parse a JSON file from the ZIP.
   */
  private async readJsonFile<T>(
    zip: JSZip,
    filename: string,
    defaultValue?: T
  ): Promise<T> {
    const file = zip.file(filename);
    if (!file) {
      if (defaultValue !== undefined) {
        return defaultValue;
      }
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.CorruptedArchive,
        `Missing required file: ${filename}`
      );
    }

    try {
      const content = await file.async('string');
      return JSON.parse(content) as T;
    } catch (err) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.CorruptedArchive,
        `Failed to parse ${filename}`,
        err
      );
    }
  }

  /**
   * Validate archive structure and version.
   */
  private validateArchive(archive: ProjectArchive): void {
    const archiveVersion = archive.manifest.version;
    if (archiveVersion > ARCHIVE_VERSION) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.UnsupportedVersion,
        `Archive version ${archiveVersion} is newer than supported version ${ARCHIVE_VERSION}. Please update Inkweld.`
      );
    }
    if (!Number.isInteger(archiveVersion) || archiveVersion < 1) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.VersionMismatch,
        `Archive version ${archiveVersion} is not supported. Expected version 1 to ${ARCHIVE_VERSION}.`
      );
    }

    // Validate required project fields
    if (!archive.project.title) {
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.ValidationFailed,
        'Archive project is missing title'
      );
    }

    // Validate elements have required fields
    for (const elem of archive.elements) {
      if (!elem.id || !elem.name || elem.type === undefined) {
        throw new ProjectArchiveError(
          ProjectArchiveErrorType.ValidationFailed,
          `Invalid element in archive: ${JSON.stringify(elem)}`
        );
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Creation
  // ─────────────────────────────────────────────────────────────────────────────

  /** Create the project, and say so if its address is taken by now. */
  private async createProject(
    archive: ProjectArchive,
    slug: string
  ): Promise<Project> {
    try {
      return await this.createEmptyProject(archive, slug);
    } catch (err) {
      if (!isSlugTaken(err)) throw err;
      throw new ProjectArchiveError(
        ProjectArchiveErrorType.SlugTaken,
        'A project with this slug already exists',
        err
      );
    }
  }

  /**
   * Create a new project (offline or server mode), without what a deleted one
   * has left at its address on this device.
   */
  private async createEmptyProject(
    archive: ProjectArchive,
    slug: string
  ): Promise<Project> {
    const request = {
      title: archive.project.title,
      description: archive.project.description ?? '',
      slug,
    };

    if (this.syncFactory.isLocalMode()) {
      const project = await this.localProject.createProject(request);
      await this.localProjectData.clearForNewProject(project.username, slug);
      return project;
    }

    const username = this.ownUsername();
    const isLeftBehind = await this.localProjectData.isLeftBehind(
      username,
      slug
    );
    const project = await firstValueFrom(
      this.projectsService.createProject(request)
    );
    if (isLeftBehind) {
      await this.localProjectData.removeDeleted(username, slug);
      await this.projectService.forgetCachedProject(username, slug);
    }
    return project;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Element Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import elements structure.
   */
  private async importElements(
    elements: ArchiveElement[],
    username: string,
    slug: string
  ): Promise<void> {
    // Convert archive elements to full Element objects
    const fullElements: Element[] = elements.map(ae => ({
      id: ae.id,
      name: ae.name,
      type: ae.type,
      schemaId: ae.schemaId ?? undefined,
      order: ae.order,
      level: ae.level,
      parentId: ae.parentId ?? null,
      expandable: ae.expandable ?? false,
      version: ae.version ?? 1,
      metadata: ae.metadata,
    }));

    // Save to offline storage (works for both modes as starting point)
    await this.localElements.saveElements(username, slug, fullElements);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Document Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import document contents.
   */
  private async importDocuments(
    documents: ArchiveDocumentContent[],
    username: string,
    slug: string
  ): Promise<void> {
    // Sequential: progress is reported per document and each write opens an
    // IndexedDB-backed Yjs document.
    await forEachSequential(documents, async (doc, i) => {
      this.updateProgress(
        ImportPhase.ImportingDocuments,
        40 + (15 * i) / documents.length,
        'Importing documents...',
        `Document ${i + 1} of ${documents.length}`,
        i,
        documents.length
      );

      const documentId = `${username}:${slug}:${doc.elementId}`;
      await this.documentImport.writeDocumentContent(documentId, doc.content);
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Worldbuilding Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import worldbuilding data.
   */
  private async importWorldbuilding(
    { worldbuilding, schemas }: ProjectArchive,
    username: string,
    slug: string
  ): Promise<void> {
    // Sequential: progress is reported per element and each write opens an
    // IndexedDB-backed Yjs document.
    await forEachSequential(worldbuilding, async (wb, i) => {
      this.updateProgress(
        ImportPhase.ImportingWorldbuilding,
        55 + (15 * i) / worldbuilding.length,
        'Importing worldbuilding data...',
        `Element ${i + 1} of ${worldbuilding.length}`,
        i,
        worldbuilding.length
      );

      await this.documentImport.writeWorldbuildingData(
        wb,
        username,
        slug,
        schemas
      );
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Additional Project Data Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import schemas, relationships, custom types, and publish plans.
   */
  private async importProjectData(
    archive: ProjectArchive,
    username: string,
    slug: string
  ): Promise<void> {
    // Import schemas
    if (archive.schemas.length > 0) {
      await this.localElements.saveSchemas(username, slug, archive.schemas);
    }

    // Import time systems
    if (archive.timeSystems.length > 0) {
      await this.localElements.saveTimeSystems(
        username,
        slug,
        archive.timeSystems
      );
    }

    // Import generators
    if (archive.generators && archive.generators.length > 0) {
      await this.localElements.saveGenerators(
        username,
        slug,
        archive.generators
      );
    }

    // Import relationships
    if (archive.relationships.length > 0) {
      await this.localElements.saveRelationships(
        username,
        slug,
        archive.relationships
      );
    }

    // Import custom relationship types
    if (archive.customRelationshipTypes.length > 0) {
      await this.localElements.saveCustomRelationshipTypes(
        username,
        slug,
        archive.customRelationshipTypes
      );
    }

    // Import tags
    if (archive.tags.length > 0) {
      await this.localElements.saveCustomTags(username, slug, archive.tags);
    }

    // Import element tag assignments
    if (archive.elementTags.length > 0) {
      await this.localElements.saveElementTags(
        username,
        slug,
        archive.elementTags
      );
    }

    // Import media tag assignments
    if (archive.mediaTags && archive.mediaTags.length > 0) {
      await this.localElements.saveMediaTags(username, slug, archive.mediaTags);
    }

    // Import publish plans
    if (archive.publishPlans.length > 0) {
      await this.localElements.savePublishPlans(
        username,
        slug,
        archive.publishPlans
      );
    }

    // Import the sidebar pins, the live cover link and the project's own home
    // page. The name goes with them: a server project reads no metadata from
    // the document until it has one.
    const pinnedElementIds = parsePinnedIds(archive.project.pinnedElementIds);
    const coverSource = parseCoverSource(archive.project.coverSource);
    const homePage = parseHomePage(archive.project.homePage);
    if (pinnedElementIds?.length || coverSource || homePage) {
      await this.localElements.saveProjectMeta(username, slug, {
        name: archive.project.title,
        description: archive.project.description,
        pinnedElementIds,
        ...(coverSource && { coverSource }),
        ...(homePage && { homePage }),
      });
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Snapshot Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import snapshots from the archive.
   */
  private async importSnapshots(
    snapshots: ArchiveSnapshot[],
    projectKey: string
  ): Promise<void> {
    // Sequential: progress is reported per snapshot and imports are ordered.
    await forEachSequential(snapshots, async (snapshot, i) => {
      this.updateProgress(
        ImportPhase.ImportingSnapshots,
        78 + (5 * i) / snapshots.length,
        'Importing snapshots...',
        `Snapshot ${i + 1} of ${snapshots.length}`,
        i,
        snapshots.length
      );

      try {
        await this.localSnapshots.importSnapshot(projectKey, {
          documentId: snapshot.documentId,
          name: snapshot.name,
          description: snapshot.description,
          // New format
          xmlContent: snapshot.xmlContent,
          worldbuildingData: snapshot.worldbuildingData,
          wordCount: snapshot.wordCount,
          metadata: snapshot.metadata,
          createdAt: snapshot.createdAt,
        });
      } catch (err) {
        this.logger.warn(
          'ProjectImport',
          `Failed to import snapshot for ${snapshot.documentId}`,
          err
        );
        // Continue with other snapshots
      }
    });

    this.logger.info('ProjectImport', `Imported ${snapshots.length} snapshots`);
  }

  /**
   * Convert base64 string to Uint8Array.
   */
  private base64ToUint8Array(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.codePointAt(i)!;
    }
    return bytes;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Import
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Import media files from the archive.
   *
   * Each file is stored with the media type the archive recorded for it
   * (sniffed from its bytes when the archive has none), since JSZip hands
   * back untyped blobs. The project's cover is set the way choosing one in
   * the project settings does, so the project card and project home show it.
   */
  private async importMedia(
    archive: ProjectArchive,
    file: File,
    projectKey: string,
    username: string,
    slug: string
  ): Promise<void> {
    if (archive.media.length === 0) {
      return;
    }

    const zip = await new JSZip().loadAsync(file);
    const cover = this.findCurrentCover(archive.media);

    // Sequential: progress is reported per file, and blobs are large.
    await forEachSequential(archive.media, async (media, i) => {
      this.updateProgress(
        ImportPhase.ImportingMedia,
        85 + (10 * i) / archive.media.length,
        'Importing media...',
        `File ${i + 1} of ${archive.media.length}`,
        i,
        archive.media.length
      );

      const mediaFile = zip.file(media.archivePath);
      if (!mediaFile) {
        this.logger.warn(
          'ProjectImport',
          `Media file not found in archive: ${media.archivePath}`
        );
        return;
      }

      const raw = await mediaFile.async('blob');
      const blob = raw.slice(0, raw.size, await resolveMediaType(media, raw));

      if (media === cover) {
        await this.applyCover(
          username,
          slug,
          blob,
          media.mediaId,
          parseHomePage(archive.project.homePage)
        );
        return;
      }

      await this.localStorage.saveMedia(
        projectKey,
        media.mediaId,
        blob,
        media.filename
      );
    });
  }

  /**
   * The archive's cover image. Archives list every cover blob the project
   * still held, so the newest (`cover-<timestamp>`) wins; `cover` is the id
   * covers had before they were timestamped.
   */
  private findCurrentCover(
    media: ArchiveMediaFile[]
  ): ArchiveMediaFile | undefined {
    let current: ArchiveMediaFile | undefined;
    let currentStamp = -1;
    for (const entry of media) {
      const stamp = coverTimestamp(entry.mediaId);
      if (stamp !== null && stamp > currentStamp) {
        current = entry;
        currentStamp = stamp;
      }
    }
    return current;
  }

  /**
   * Make an image the project's cover: upload it (the server, or local
   * storage, names it) and record it in the project's Yjs metadata. Images
   * on the home page that showed the cover follow it to its new name.
   */
  private async applyCover(
    username: string,
    slug: string,
    blob: Blob,
    archivedMediaId: string,
    homePage: HomePage | undefined
  ): Promise<void> {
    try {
      const filename = await this.projectService.uploadProjectCover(
        username,
        slug,
        blob
      );
      await this.localElements.saveProjectMeta(username, slug, {
        coverMediaId: filename.replace(/\.[^.]+$/, ''),
        ...(homePage && {
          homePage: {
            blocks: homePage.blocks.map(block =>
              block.type === 'image' &&
              block.image &&
              mediaIdFromReference(block.image) === archivedMediaId
                ? { ...block, image: `media://${filename}` }
                : block
            ),
          },
        }),
      });
    } catch (err) {
      // The project is usable without a cover; don't fail the import over it.
      this.logger.warn(
        'ProjectImport',
        `Failed to set the cover for ${username}/${slug}`,
        err
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Clean up a partially imported project on failure.
   */
  private async cleanupFailedImport(
    username: string,
    slug: string,
    hadContent: boolean
  ): Promise<void> {
    try {
      const isOffline = this.syncFactory.isLocalMode();
      if (isOffline) {
        this.localProject.deleteProject(username, slug);
      } else {
        await firstValueFrom(
          this.projectsService.deleteProject(username, slug)
        );
      }
      if (!hadContent) {
        await this.localProjectData.removeDeleted(username, slug);
      }
    } catch (err) {
      this.logger.warn(
        'ProjectImport',
        `Failed to cleanup project ${username}/${slug}`,
        err
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Update the progress signal.
   */
  private updateProgress(
    phase: ImportPhase,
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
