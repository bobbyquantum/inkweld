import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { type Project } from '@inkweld/index';
import { slugify } from '@utils/string-utils';
import { Subject } from 'rxjs';

import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { slugTakenError } from '../project/project-service-error';
import { addressKey, addressOf, isAside } from './copy-plan';
import { LocalProjectElementsService } from './local-project-elements.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

const LOCAL_PROJECTS_BASE_KEY = 'inkweld-local-projects';
const MIGRATED_PROJECTS_BASE_KEY = 'inkweld-migrated-projects';

/**
 * Track which projects have been migrated to which servers
 */
export interface MigratedProjectInfo {
  originalSlug: string;
  migratedSlug: string;
  serverUrl: string;
  migratedAt: string;
  migratedUsername: string;
}

/**
 * The date of a change that is made now. The later date wins in Cloud Sync, and
 * the last change may come from a device whose clock is ahead of this one, so
 * the date is always after that of the last change.
 */
function dateOfChange(project: Project | null): string {
  const lastChange = Date.parse(project?.updatedDate ?? '') || 0;
  return new Date(Math.max(Date.now(), lastChange + 1)).toISOString();
}

@Injectable({
  providedIn: 'root',
})
export class LocalProjectService {
  private readonly activation = inject(ProjectActivationService);
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly localElementsService = inject(LocalProjectElementsService);
  private readonly projectSyncService = inject(ProjectSyncService);

  readonly projects = signal<Project[]>([]);
  readonly migratedProjects = signal<MigratedProjectInfo[]>([]);
  readonly isLoading = signal(false);
  readonly initialized = signal(false);

  private readonly deletions = new Subject<string>();
  /** The address of a project that was deleted here, once that is noted. */
  readonly deleted$ = this.deletions.asObservable();

  constructor() {
    this.loadLocalProjects();
    this.loadMigratedProjects();

    // Reload whenever the storage-context prefix changes (setup completing,
    // switching between local and server configs). The lists were previously
    // read only once, at construction, so a prefix change left them pointing
    // at the OLD context's data — lookups then failed with "Project not
    // found" for projects that exist under the new prefix.
    effect(() => {
      this.storageContext.prefix();
      this.loadLocalProjects();
      this.loadMigratedProjects();
    });

    // Another tab changed a list of this profile. Only the others are told.
    const onStorage = ({ key }: StorageEvent): void => {
      if (key === this.storageKey || key === this.migratedStorageKey) {
        this.reloadProjects();
      }
    };
    globalThis.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      globalThis.removeEventListener('storage', onStorage)
    );
  }

  /**
   * Get the prefixed storage key for the current context
   */
  private get storageKey(): string {
    return this.storageContext.prefixKey(LOCAL_PROJECTS_BASE_KEY);
  }

  /**
   * Get the prefixed storage key for migrated projects
   */
  private get migratedStorageKey(): string {
    return this.storageContext.prefixKey(MIGRATED_PROJECTS_BASE_KEY);
  }

  /**
   * Load all local projects
   */
  loadProjects(): void {
    if (!this.initialized()) {
      this.loadLocalProjects();
      this.loadMigratedProjects();
      this.initialized.set(true);
    }
  }

  /**
   * Force reload of local projects from localStorage
   * Useful when projects have been added externally (e.g., in tests)
   */
  reloadProjects(): void {
    this.loadLocalProjects();
    this.loadMigratedProjects();
  }

  /**
   * Projects in one profile's list, whichever profile is active. The move
   * to a server reads its source profile this way, because the sign-in has
   * already switched the app to the target.
   */
  getProjectsInConfig(configId: string): Project[] {
    return this.readList<Project>(configId, LOCAL_PROJECTS_BASE_KEY);
  }

  /** Projects of one profile already moved to a server, whichever is active */
  getMigratedProjectsInConfig(configId: string): MigratedProjectInfo[] {
    return this.readList<MigratedProjectInfo>(
      configId,
      MIGRATED_PROJECTS_BASE_KEY
    );
  }

  /**
   * Remove a project from one profile's list, whichever profile is active.
   * Used to tidy the source profile after its projects moved to a server.
   */
  deleteProjectInConfig(
    configId: string,
    username: string,
    slug: string
  ): void {
    const key = `${this.storageContext.getPrefixForConfig(configId)}${LOCAL_PROJECTS_BASE_KEY}`;
    try {
      const stored = localStorage.getItem(key);
      if (!stored) return;

      const projects = JSON.parse(stored) as Project[];
      const updatedProjects = projects.filter(
        p => !(p.username === username && p.slug === slug)
      );
      localStorage.setItem(key, JSON.stringify(updatedProjects));

      if (this.storageContext.getActiveConfig()?.id === configId) {
        this.projects.set(updatedProjects);
      }
    } catch (error) {
      console.error('Failed to delete project from profile:', error);
    }
  }

  /**
   * Check if a project has been migrated
   */
  isProjectMigrated(slug: string): boolean {
    return this.migratedProjects().some(m => m.originalSlug === slug);
  }

  /**
   * Record in a profile that one of its projects moved to a server, so the
   * move doesn't offer it again. Written to that profile whichever is
   * active.
   */
  markProjectAsMigrated(
    configId: string,
    originalSlug: string,
    migratedSlug: string,
    serverUrl: string,
    migratedUsername: string
  ): void {
    const migrated = this.getMigratedProjectsInConfig(configId);
    const existing = migrated.findIndex(m => m.originalSlug === originalSlug);

    const info: MigratedProjectInfo = {
      originalSlug,
      migratedSlug,
      serverUrl,
      migratedUsername,
      migratedAt: new Date().toISOString(),
    };

    if (existing >= 0) {
      migrated[existing] = info;
    } else {
      migrated.push(info);
    }

    try {
      localStorage.setItem(
        `${this.storageContext.getPrefixForConfig(configId)}${MIGRATED_PROJECTS_BASE_KEY}`,
        JSON.stringify(migrated)
      );
    } catch (error) {
      console.error('Failed to save migrated projects:', error);
    }
    if (this.storageContext.getActiveConfig()?.id === configId) {
      this.migratedProjects.set([...migrated]);
    }
  }

  /** Read a JSON list stored under a profile's prefix */
  private readList<T>(configId: string, baseKey: string): T[] {
    const key = `${this.storageContext.getPrefixForConfig(configId)}${baseKey}`;
    try {
      const stored = localStorage.getItem(key);
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch (error) {
      console.error(`Failed to read ${key}:`, error);
      return [];
    }
  }

  /**
   * Get migration info for a project
   */
  getMigrationInfo(slug: string): MigratedProjectInfo | null {
    return this.migratedProjects().find(m => m.originalSlug === slug) ?? null;
  }

  private loadMigratedProjects(): void {
    try {
      const stored = localStorage.getItem(this.migratedStorageKey);
      this.migratedProjects.set(
        stored ? (JSON.parse(stored) as MigratedProjectInfo[]) : []
      );
    } catch (error) {
      console.error('Failed to load migrated projects:', error);
      this.migratedProjects.set([]);
    }
  }

  /**
   * Create a project entry in a specific config's storage.
   * Used during migration to create the project in server-mode storage
   * while still being able to read from local-mode storage.
   *
   * @param project - The project to create
   * @param targetConfigId - The config ID to create the project in (e.g., 'local' or server config ID)
   * @param targetUsername - The username for the project in the target context
   * @param targetSlug - Optional new slug if different from project.slug
   */
  createProjectInConfig(
    project: Project,
    targetConfigId: string,
    targetUsername: string,
    targetSlug?: string
  ): void {
    const prefix = this.storageContext.getPrefixForConfig(targetConfigId);
    const targetKey = `${prefix}${LOCAL_PROJECTS_BASE_KEY}`;

    // Load existing projects from target storage
    let existingProjects: Project[] = [];
    try {
      const stored = localStorage.getItem(targetKey);
      existingProjects = stored ? (JSON.parse(stored) as Project[]) : [];
    } catch (error) {
      console.error('Failed to load projects from target storage:', error);
    }

    const now = new Date().toISOString();
    const newProject: Project = {
      ...project,
      slug: targetSlug ?? project.slug,
      username: targetUsername,
      updatedDate: now,
    };

    // Check for duplicates
    const existingIndex = existingProjects.findIndex(
      p => p.slug === newProject.slug && p.username === newProject.username
    );

    if (existingIndex >= 0) {
      // Update existing
      existingProjects[existingIndex] = newProject;
    } else {
      // Add new
      existingProjects.push(newProject);
    }

    // Save to target storage
    try {
      localStorage.setItem(targetKey, JSON.stringify(existingProjects));
    } catch (error) {
      console.error('Failed to save project to target storage:', error);
      throw error;
    }
  }

  /**
   * Get a specific project
   */
  getProject(username: string, slug: string): Project | null {
    const projects = this.projects();
    return (
      projects.find(p => p.username === username && p.slug === slug) || null
    );
  }

  /**
   * Create a new project. It starts with no elements; the caller applies a
   * template (the 'empty' one adds a README) or imports an archive.
   */
  createProject(projectData: Partial<Project>): Promise<Project> {
    try {
      return Promise.resolve(this.addProject(projectData));
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error))
      );
    }
  }

  private addProject(projectData: Partial<Project>): Project {
    this.isLoading.set(true);

    const userProfile = this.setupService.getLocalUserProfile();
    if (!userProfile) {
      throw new Error('No local user profile found');
    }

    const now = new Date().toISOString();
    const project: Project = {
      id: projectData.id || `local-${crypto.randomUUID()}`,
      title: projectData.title || 'Untitled Project',
      description: projectData.description || '',
      slug:
        projectData.slug ||
        this.generateSlug(projectData.title || 'untitled-project'),
      username: userProfile.username,
      coverImage: null, // No cover by default
      createdDate: now,
      updatedDate: now,
      ...projectData,
    };

    try {
      this.changeProjects(projects => {
        // Check for duplicate slug
        const key = addressKey(project);
        const isTaken = projects.some(other => addressKey(other) === key);
        // What is left of a copy there would get into the new project
        if (isTaken || this.activation.isBeingLeft(key)) {
          throw slugTakenError();
        }
        return [...projects, project];
      });

      return project;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Update an existing project
   */
  updateProject(
    username: string,
    slug: string,
    updates: Partial<Project>
  ): Project {
    this.isLoading.set(true);

    try {
      const isThisProject = (project: Project): boolean =>
        project.username === username && project.slug === slug;
      const projects = this.changeProjects(current => {
        if (!current.some(isThisProject)) throw new Error('Project not found');
        return current.map(project =>
          isThisProject(project)
            ? { ...project, ...updates, updatedDate: dateOfChange(project) }
            : project
        );
      });

      return projects.find(isThisProject)!;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Delete a project and optionally create a tombstone to prevent re-sync.
   * @param username - The project owner's username
   * @param slug - The project slug
   * @param options - Optional settings for the delete operation
   * @param options.createTombstone - Whether to create a tombstone (default: true).
   *        Set to false when deleting due to discovering a tombstone from another device.
   */
  deleteProject(
    username: string,
    slug: string,
    options: { createTombstone?: boolean } = {}
  ): void {
    const { createTombstone = true } = options;
    this.isLoading.set(true);

    try {
      const projectKey = `${username}/${slug}`;
      const isThisProject = (project: Project): boolean =>
        project.username === username && project.slug === slug;
      let deletedAt = dateOfChange(this.getProject(username, slug));
      this.changeProjects(projects => {
        // Another window can have changed it since this one last looked
        const stored = projects.find(isThisProject);
        const storedAt = stored ? dateOfChange(stored) : deletedAt;
        if (storedAt > deletedAt) deletedAt = storedAt;
        return projects.filter(p => !isThisProject(p));
      });

      // Create a tombstone to prevent this project from being re-uploaded
      // from other offline devices (unless we're deleting due to an existing tombstone)
      if (createTombstone) {
        void this.projectSyncService
          .createTombstone(projectKey, deletedAt)
          .then(() => this.deletions.next(projectKey));
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * The copy of a project moves to another address, or is set aside there,
   * where it's no project that can be opened. Nothing in it changes, so it
   * keeps its date. Does nothing if another project is at `from` by now.
   */
  followCopy(projectId: string, from: string, to: string): void {
    this.reloadProjects();
    const isMoving = (project: Project): boolean =>
      project.id === projectId && addressKey(project) === from;
    if (!this.projects().some(isMoving)) return;
    this.changeProjects(projects =>
      projects.flatMap(project => {
        if (!isMoving(project)) return [project];
        return isAside(to) ? [] : [{ ...project, ...addressOf(to) }];
      })
    );
  }

  /**
   * Get projects by username
   */
  getProjectsByUsername(username: string): Project[] {
    return this.projects().filter(p => p.username === username);
  }

  /**
   * Import projects from an export
   */
  importProjects(importedProjects: Project[]): void {
    const userProfile = this.setupService.getLocalUserProfile();

    if (!userProfile) {
      throw new Error('No local user profile found');
    }

    // Update imported projects to use current user
    const updatedImports = importedProjects.map(project => ({
      ...project,
      username: userProfile.username,
      createdDate: project.createdDate || new Date().toISOString(),
      // Kept: a date of now would win over an earlier change or deletion that
      // Cloud Sync brings later
      updatedDate: project.updatedDate || new Date().toISOString(),
    }));

    // Merge with existing projects, avoiding duplicates
    this.changeProjects(projects => {
      const mergedProjects = [...projects];
      for (const importedProject of updatedImports) {
        const existingIndex = mergedProjects.findIndex(
          p =>
            p.slug === importedProject.slug &&
            p.username === importedProject.username
        );

        if (existingIndex >= 0) {
          // Update existing project
          mergedProjects[existingIndex] = importedProject;
        } else {
          // Add new project
          mergedProjects.push(importedProject);
        }
      }
      return mergedProjects;
    });
  }

  private loadLocalProjects(): void {
    this.projects.set(this.getStoredProjects() ?? []);
    this.initialized.set(true);
  }

  /** The list as it is stored now, or null if it can't be read. */
  private getStoredProjects(): Project[] | null {
    try {
      const stored = localStorage.getItem(this.storageKey);
      return stored ? (JSON.parse(stored) as Project[]) : [];
    } catch (error) {
      console.error('Failed to load local projects:', error);
      return null;
    }
  }

  /**
   * Change the list and save it. Always starts from what is stored: the copy
   * of this tab may lack a project that another tab has made since, and saving
   * it would take that project off the bookshelf for good. So nothing here may
   * wait between reading and saving.
   */
  private changeProjects(
    change: (projects: Project[]) => Project[]
  ): Project[] {
    const projects = change(this.getStoredProjects() ?? this.projects());
    this.saveProjects(projects);
    this.projects.set(projects);
    return projects;
  }

  private saveProjects(projects: Project[]): void {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(projects));
    } catch (error) {
      console.error('Failed to save local projects:', error);
      throw error;
    }
  }

  private generateSlug(title: string): string {
    return slugify(title) || 'untitled-project';
  }
}
