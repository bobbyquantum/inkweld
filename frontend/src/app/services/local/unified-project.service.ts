import { computed, inject, Injectable, Injector } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Element, type Project } from '@inkweld/index';
import { slugify } from '@utils/string-utils';

import { type ProjectArchive } from '../../models/project-archive';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import {
  isLocalOrCloudMode,
  type StorageConfigType,
} from '../core/storage-context.service';
import type { DocumentService } from '../project/document.service';
import { DocumentImportService } from '../project/document-import.service';
import {
  ProjectService,
  ProjectServiceError,
} from '../project/project.service';
import { ProjectTemplateService } from '../project/project-template.service';
import { UnifiedUserService } from '../user/unified-user.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { LocalStorageService } from './local-storage.service';
import { ProjectSyncService } from './project-sync.service';

@Injectable({
  providedIn: 'root',
})
export class UnifiedProjectService {
  private readonly setupService = inject(SetupService);
  private readonly projectService = inject(ProjectService);
  private readonly localProjectService = inject(LocalProjectService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly templateService = inject(ProjectTemplateService);
  private readonly documentImport = inject(DocumentImportService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly injector = inject(Injector);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly userService = inject(UnifiedUserService);
  private readonly logger = inject(LoggerService);

  // Lazily injected to break circular dependency:
  // ProjectStateService -> UnifiedProjectService -> DocumentService -> ProjectStateService
  // The module is also loaded on demand (dynamic import) because
  // DocumentService drags the whole ProseMirror editor stack with it and this
  // service is reachable from the app shell at bootstrap.
  private _documentService: DocumentService | null = null;

  private async getDocumentService(): Promise<DocumentService> {
    if (!this._documentService) {
      const { DocumentService } = await import('../project/document.service');
      // Lazy inject at runtime to break constructor-time circular dependency
      this._documentService = this.injector.get(DocumentService);
    }
    return this._documentService;
  }

  readonly projects = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localProjectService.projects();
    }
    return this.projectService.projects();
  });

  readonly isLoading = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localProjectService.isLoading();
    }
    return this.projectService.isLoading();
  });

  readonly hasProjects = computed(() => this.projects().length > 0);

  readonly initialized = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localProjectService.initialized();
    }
    return this.projectService.initialized();
  });

  readonly error = computed(() => {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return undefined; // Local mode doesn't have network errors
    }
    return this.projectService.error();
  });

  loadProjects(): Promise<void> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localProjectService.loadProjects();
    } else if (mode === 'server') {
      return this.projectService.loadAllProjects();
    }
    return Promise.resolve();
  }

  /**
   * Force a fresh read of the project list, for an explicit user-driven
   * refresh.
   *
   * Unlike {@link loadProjects} this does not short-circuit once the list is
   * loaded. That matters most in local and cloud mode, where `loadProjects()`
   * does nothing at all after the first call, so a refresh gesture wired to it
   * would never pick up work done in another tab.
   */
  reloadProjects(): Promise<void> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localProjectService.reloadProjects();
    } else if (mode === 'server') {
      return this.projectService.loadAllProjects();
    }
    return Promise.resolve();
  }

  getProject(username: string, slug: string): Promise<Project | null> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return Promise.resolve(
        this.localProjectService.getProject(username, slug)
      );
    } else if (mode === 'server') {
      return this.projectService.getProjectByUsernameAndSlug(username, slug);
    }
    return Promise.resolve(null);
  }

  /**
   * Create a new project with local-first behavior.
   *
   * In server mode, this will:
   * 1. Try to create on the server first
   * 2. If the server is unavailable, create locally and queue for sync
   * 3. Apply template if specified
   * 4. Sync all template documents to the server
   *
   * In local mode, this creates the project locally only.
   */
  async createProject(
    projectData: Partial<Project>,
    templateId?: string
  ): Promise<Project> {
    const mode = this.setupService.getMode();
    let project: Project;

    if (isLocalOrCloudMode(mode)) {
      project = await this.localProjectService.createProject(projectData);
    } else if (mode === 'server') {
      project = await this.createServerProjectWithFallback(
        projectData,
        templateId
      );
    } else {
      throw new Error('No mode configured');
    }

    // Apply template if specified. Local projects start with no elements, so
    // this is also where the 'empty' template's README comes from.
    if (templateId) {
      try {
        const { documentIds, worldbuildingIds } = await this.applyTemplate(
          project.username,
          project.slug,
          templateId
        );

        // Sync template data to server (only in server mode)
        if (mode === 'server') {
          const documentService = await this.getDocumentService();

          // Sync documents in background - don't block project creation
          if (documentIds.length > 0) {
            this.logger.info(
              'UnifiedProject',
              `Syncing ${documentIds.length} template documents to server...`
            );

            documentService
              .syncDocumentsToServer(documentIds)
              .then(result => {
                this.logger.info(
                  'UnifiedProject',
                  `Document sync complete: ${result.success.length} synced, ${result.failed.length} failed`
                );
              })
              .catch(error => {
                this.logger.error(
                  'UnifiedProject',
                  'Failed to sync template documents',
                  error
                );
              });
          }

          // Sync worldbuilding elements in background - don't block project creation
          if (worldbuildingIds.length > 0) {
            this.logger.info(
              'UnifiedProject',
              `Syncing ${worldbuildingIds.length} template worldbuilding elements to server...`
            );

            documentService
              .syncWorldbuildingToServerBatch(worldbuildingIds)
              .then(result => {
                this.logger.info(
                  'UnifiedProject',
                  `Worldbuilding sync complete: ${result.success.length} synced, ${result.failed.length} failed`
                );
              })
              .catch(error => {
                this.logger.error(
                  'UnifiedProject',
                  'Failed to sync template worldbuilding elements',
                  error
                );
              });
          }
        }
      } catch (error) {
        console.warn(
          `Failed to apply template '${templateId}', project created without template:`,
          error
        );
      }
    }

    return project;
  }

  /**
   * Create a project in server mode with local-first fallback.
   * If the server is unavailable, creates locally and queues for sync.
   */
  private async createServerProjectWithFallback(
    projectData: Partial<Project>,
    templateId?: string
  ): Promise<Project> {
    const currentUser = this.userService.currentUser();
    const username = projectData.username || currentUser?.username || 'unknown';
    const slug =
      projectData.slug ||
      this.generateSlug(projectData.title || 'untitled-project');
    const title = projectData.title || 'Untitled Project';
    const description = projectData.description || '';

    const fullProjectData: Project = {
      id: projectData.id || '',
      title,
      description,
      slug,
      username,
      createdDate: projectData.createdDate || new Date().toISOString(),
      updatedDate: projectData.updatedDate || new Date().toISOString(),
      ...projectData,
    };

    try {
      // Try to create on server first
      const project = await this.projectService.createProject(fullProjectData);
      this.logger.info(
        'UnifiedProject',
        `Project created on server: ${username}/${slug}`
      );
      return project;
    } catch (error) {
      // Check if this is a network/server error that we can recover from
      const isRecoverable =
        error instanceof ProjectServiceError &&
        (error.canUseCache || error.code === 'NETWORK_ERROR');

      if (!isRecoverable) {
        // Non-recoverable error (e.g., auth error, validation error)
        throw error;
      }

      // Server unavailable - create locally and queue for sync
      this.logger.warn(
        'UnifiedProject',
        `Server unavailable, creating project locally: ${username}/${slug}`
      );

      const localProject = await this.projectService.createLocalProject(
        { title, slug, description },
        username
      );

      // Queue for sync when server becomes available
      const projectKey = `${username}/${slug}`;
      await this.projectSync.markPendingCreation(
        projectKey,
        { title, slug, description },
        templateId
      );

      this.logger.info(
        'UnifiedProject',
        `Project created locally and queued for sync: ${projectKey}`
      );

      return localProject;
    }
  }

  /**
   * Generate a URL-safe slug from a title.
   */
  private generateSlug(title: string): string {
    return slugify(title) || 'untitled-project';
  }

  /**
   * Apply a template to a newly created project.
   * This imports elements, documents, schemas, relationships, etc.
   *
   * @returns Object containing document IDs and worldbuilding IDs for syncing
   */
  private async applyTemplate(
    username: string,
    slug: string,
    templateId: string
  ): Promise<{ documentIds: string[]; worldbuildingIds: string[] }> {
    const archive = await this.templateService.loadTemplate(templateId);
    const documentIds: string[] = [];
    const worldbuildingIds: string[] = [];

    // Import elements
    if (archive.elements.length > 0) {
      const fullElements: Element[] = archive.elements.map(ae => ({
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
      await this.localElements.saveElements(username, slug, fullElements);
    }

    // Import documents
    // Sequential: each write opens an IndexedDB-backed Yjs document, and the
    // ids are reported in archive order.
    await forEachSequential(archive.documents, async doc => {
      const documentId = `${username}:${slug}:${doc.elementId}`;
      await this.documentImport.writeDocumentContent(documentId, doc.content);
      documentIds.push(documentId);
    });

    // Import worldbuilding data
    await forEachSequential(archive.worldbuilding, async wb => {
      await this.documentImport.writeWorldbuildingData(wb, username, slug);
      // Track the bare worldbuilding ID for syncing (worldbuilding:username:slug:elementId);
      // the sync resolves the profile-scoped database name from it
      const worldbuildingId = `worldbuilding:${username}:${slug}:${wb.elementId}`;
      worldbuildingIds.push(worldbuildingId);
    });

    // Import schemas
    if (archive.schemas.length > 0) {
      await this.localElements.saveSchemas(username, slug, archive.schemas);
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

    // Import publish plans
    if (archive.publishPlans.length > 0) {
      await this.localElements.savePublishPlans(
        username,
        slug,
        archive.publishPlans
      );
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

    // Import custom tags from template
    if (archive.tags.length > 0) {
      await this.localElements.saveCustomTags(username, slug, archive.tags);
    }

    // Import element tag assignments from template
    if (archive.elementTags.length > 0) {
      await this.localElements.saveElementTags(
        username,
        slug,
        archive.elementTags
      );
    }

    // Import media tags, which link the template's pictures to its elements
    if (archive.mediaTags?.length) {
      await this.localElements.saveMediaTags(username, slug, archive.mediaTags);
    }

    await this.importTemplateMedia(username, slug, archive.media);
    await this.applyTemplateCover(username, slug, archive.media);

    return { documentIds, worldbuildingIds };
  }

  /** Whether a template media file is the project's cover. */
  private isCoverMedia(entry: ProjectArchive['media'][number]): boolean {
    return entry.mediaId.startsWith('cover-');
  }

  /**
   * Set the project's cover from the template's cover image, the way
   * choosing one in the project settings does: upload it (the server, or
   * local storage, names it) and record it as the project's cover.
   */
  private async applyTemplateCover(
    username: string,
    slug: string,
    media: ProjectArchive['media']
  ): Promise<void> {
    const cover = media.find(entry => this.isCoverMedia(entry) && entry.blob);
    if (!cover?.blob) return;
    try {
      const filename = await this.projectService.uploadProjectCover(
        username,
        slug,
        cover.blob
      );
      await this.localElements.saveProjectMeta(username, slug, {
        coverMediaId: filename.replace(/\.[^.]+$/, ''),
      });
    } catch (error) {
      // The project is usable without a cover; don't fail creation over it.
      this.logger.warn(
        'UnifiedProject',
        `Failed to set the template cover for ${username}/${slug}`,
        error
      );
    }
  }

  private async importTemplateMedia(
    username: string,
    slug: string,
    media: ProjectArchive['media']
  ): Promise<void> {
    if (media.length === 0) return;
    const projectKey = `${username}/${slug}`;
    // Sequential: one IndexedDB write at a time for large blobs.
    await forEachSequential(media, async entry => {
      // The cover is stored under the name the project gives it instead
      if (!entry.blob || this.isCoverMedia(entry)) return;
      await this.localStorage.saveMedia(
        projectKey,
        entry.mediaId,
        entry.blob,
        entry.filename
      );
    });
  }

  updateProject(
    username: string,
    slug: string,
    updates: Partial<Project>,
    options?: { queueIfOffline?: boolean }
  ): Promise<Project> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      // The local update is synchronous; callers still get a rejection
      try {
        return Promise.resolve(
          this.localProjectService.updateProject(username, slug, updates)
        );
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error))
        );
      }
    }
    if (mode === 'server') {
      // Only the changed fields are sent, so a partial update (such as
      // visibility alone) never overwrites other fields with stale values.
      return this.projectService.updateProject(
        username,
        slug,
        updates,
        options
      );
    }
    return Promise.reject(new Error('No mode configured'));
  }

  deleteProject(username: string, slug: string): Promise<void> {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localProjectService.deleteProject(username, slug);
      return Promise.resolve();
    } else if (mode === 'server') {
      return this.projectService.deleteProject(username, slug);
    }
    return Promise.resolve();
  }

  getProjectsByUsername(username: string): Project[] {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      return this.localProjectService.getProjectsByUsername(username);
    } else if (mode === 'server') {
      return this.projects().filter(p => p.username === username);
    }
    return [];
  }

  importProjects(importedProjects: Project[]): void {
    const mode = this.setupService.getMode();
    if (isLocalOrCloudMode(mode)) {
      this.localProjectService.importProjects(importedProjects);
    } else {
      // Server mode import would need to be implemented differently
      throw new Error('Import not yet supported in server mode');
    }
  }

  getMode(): StorageConfigType | null {
    return this.setupService.getMode();
  }
}
