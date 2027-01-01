import { computed, inject, Injectable, signal } from '@angular/core';
import { type CollaboratedProject, CollaborationService } from '@inkweld/index';
import { addressKey, addressOf, isAside } from '@services/local/copy-plan';
import {
  projectCacheConfig,
  SHARED_PROJECTS_CACHE_KEY,
} from '@services/local/project-cache';
import {
  asListed,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { firstValueFrom } from 'rxjs';

import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { StorageService } from '../local/storage.service';
import { UserService } from '../user/user.service';

/** What a server last said about the projects that others share with a user. */
interface SharedList {
  username: string;
  projects: CollaboratedProject[];
}

const NONE: readonly CollaboratedProject[] = [];

/**
 * The projects that others share with the user. Like the list of the user's
 * own, the last one that the server gave is kept on this device: whoever
 * downloaded a shared project finds it on the bookshelf without a connection.
 */
@Injectable({ providedIn: 'root' })
export class SharedProjectsService {
  private readonly collaborationApi = inject(CollaborationService);
  private readonly logger = inject(LoggerService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly storage = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private readonly userService = inject(UserService);

  private readonly list = signal<SharedList | null>(null);

  /** Numbers the requests, so that a slow one can't undo a newer answer. */
  private asked = 0;
  private answered = 0;

  /** Empty until something is known, and for anybody but the user asked for. */
  readonly projects = computed(() => {
    const list = this.list();
    const { username } = this.userService.currentUser();
    if (list?.username !== username) return NONE;
    return list.projects.map(project => this.atItsAddress(project));
  });

  /** Show what this device knows, unless the server's list is shown already. */
  async showKnown(): Promise<void> {
    const { username } = this.userService.currentUser();
    const isShown = () => this.list()?.username === username;
    if (isShown() || !this.storage.isAvailable()) return;
    try {
      const db = await this.openCache();
      const stored = await this.storage.get<SharedList>(
        db,
        'projectsList',
        SHARED_PROJECTS_CACHE_KEY
      );
      // The server may have been faster
      if (stored && !isShown()) this.list.set(stored);
    } catch (error) {
      this.logger.warn(
        'SharedProjects',
        'Could not read which projects are shared',
        error
      );
    }
  }

  /**
   * Ask the server for the list. Rejects if it gives none; what is shown stays
   * as it is then.
   */
  async refresh(): Promise<void> {
    const request = ++this.asked;
    const { owner: username, askedAt } = this.projectCopies.asking();
    const projects = await firstValueFrom(
      this.collaborationApi.getCollaboratedProjects()
    );
    // Before the list is shown: it tells which projects are here
    await this.projectCopies.follow({
      projects: projects.map(asListed),
      askedAt,
    });
    if (request < this.answered) return;
    this.answered = request;
    this.list.set({ username, projects });
    await this.keep({ username, projects });
  }

  private async keep(list: SharedList): Promise<void> {
    if (!this.storage.isAvailable()) return;
    try {
      await this.storage.put(
        await this.openCache(),
        'projectsList',
        list,
        SHARED_PROJECTS_CACHE_KEY
      );
    } catch (error) {
      this.logger.warn(
        'SharedProjects',
        'Could not store which projects are shared',
        error
      );
    }
  }

  private openCache(): Promise<IDBDatabase> {
    return this.storage.initializeDatabase(
      projectCacheConfig(this.storageContext)
    );
  }

  /**
   * The copy on this device follows its project to a new address as soon as
   * that is known, which can be later than this list.
   */
  private atItsAddress(project: CollaboratedProject): CollaboratedProject {
    const listed = asListed(project);
    const copyKey = this.projectCopies.addressNow(
      addressKey(listed),
      listed.id
    );
    if (
      !copyKey ||
      isAside(copyKey) ||
      this.projectCopies.isMisplaced(copyKey)
    ) {
      return project;
    }
    const { username, slug } = addressOf(copyKey);
    return { ...project, ownerUsername: username, projectSlug: slug };
  }
}
