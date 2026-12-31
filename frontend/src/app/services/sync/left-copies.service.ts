import { inject, Injectable } from '@angular/core';
import { chunk, firstResultSequential, mapSequential } from '@inkweld/async';
import { type Project, ProjectsService, UsersService } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import {
  addressesLike,
  addressKey,
  addressOf,
  type CopyMove,
  type SetAside,
} from '@services/local/copy-plan';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import { LocalSnapshotService } from '@services/local/local-snapshot.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  type AsideCopy,
  CopyGoneError,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { ProjectService } from '@services/project/project.service';
import { isSlugTaken } from '@services/project/project-service-error';
import { UnifiedSnapshotService } from '@services/project/unified-snapshot.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { firstValueFrom, type Observable, timeout } from 'rxjs';

import { ProjectUploadService } from './project-upload.service';

/** How long the server may take for an answer. */
const SERVER_TIMEOUT_MS = 15_000;

/** The most addresses that the server takes in one question. */
const MAX_ADDRESSES = 100;

/** A copy whose project the server doesn't have any more. */
export interface LeftCopy {
  aside: SetAside;
  /** The project was deleted, and the server had all that is in the copy. */
  mayGo: boolean;
}

/**
 * Looks after copies of projects that the server doesn't have any more: finds
 * out what became of the project, whether the copy holds something that never
 * got to the server, and makes a project of it again. The last also for the
 * copies that Cloud Sync set aside.
 */
@Injectable({ providedIn: 'root' })
export class LeftCopiesService {
  private readonly activation = inject(ProjectActivationService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly logger = inject(LoggerService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly projectService = inject(ProjectService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly projectUpload = inject(ProjectUploadService);
  private readonly projects = inject(UnifiedProjectService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly publishedFiles = inject(PublishedFilesService);
  private readonly setupService = inject(SetupService);
  private readonly snapshots = inject(UnifiedSnapshotService);
  private readonly transloco = inject(TranslocoService);
  private readonly userService = inject(UnifiedUserService);
  private readonly usersApi = inject(UsersService);

  /**
   * What becomes of the copies that these moves would set aside, by their
   * address. `owner` is whose projects the server was asked for. Rejects when
   * it doesn't say more.
   */
  async judge(
    moves: readonly CopyMove[],
    owner: string | undefined
  ): Promise<Map<string, LeftCopy>> {
    const absent = moves.filter(({ reason }) => reason === 'absent');
    if (absent.length > 0) await this.requireSignedIn(owner);
    const deletions = await this.findDeletions(absent.map(({ from }) => from));
    // Sequential: each reads what is stored of a whole project.
    const judged = await mapSequential(moves, async move => {
      const copy = await this.judgeOne(move, deletions);
      return [move.from, copy] as const;
    });
    return new Map(judged);
  }

  /**
   * Somebody else may have signed in in another window, whose list says nothing
   * about these projects.
   */
  private async requireSignedIn(owner: string | undefined): Promise<void> {
    const { username } = await this.ask(this.usersApi.getCurrentUser());
    if (username !== owner) throw new Error(`Not signed in as ${owner}`);
  }

  /** When the projects at these addresses were deleted, by address. */
  private async findDeletions(
    projectKeys: string[]
  ): Promise<ReadonlyMap<string, string>> {
    // Sequential: a second question only for somebody with very many projects.
    const answers = await mapSequential(
      chunk(projectKeys, MAX_ADDRESSES),
      keys => this.ask(this.projectsApi.checkTombstones({ projectKeys: keys }))
    );
    return new Map(
      answers
        .flatMap(({ tombstones }) => tombstones)
        .map(t => [`${t.username}/${t.slug}`, t.deletedAt])
    );
  }

  private async judgeOne(
    { from, projectId, reason }: CopyMove,
    deletions: ReadonlyMap<string, string>
  ): Promise<LeftCopy> {
    const cached = await this.projectCopies.cachedProjects(from);
    const project = cached.find(({ id }) => id === projectId);
    const isDeleted = wasDeleted(project, deletions.get(from));
    const missing = isDeleted ? 'deleted' : 'missing';
    const aside: SetAside = {
      projectKey: from,
      title: project?.title ?? addressOf(from).slug,
      description: project?.description,
      reason: reason === 'replaced' ? reason : missing,
    };
    const mayGo =
      aside.reason === 'deleted' && (await this.isKnownAsSent(from));
    return { aside, mayGo };
  }

  /** Whether the server is known to have had all that is in a copy. */
  async isKnownAsSent(projectKey: string): Promise<boolean> {
    try {
      const state = await this.projectSync.readStored(projectKey);
      const isWaiting =
        state?.contentPending ||
        state?.pendingCreation ||
        state?.pendingMetadata ||
        state?.pendingUploads.length;
      if (isWaiting) return false;
      if (this.publishedFiles.countDeviceOnly(projectKey) > 0) return false;

      const snapshots = await this.snapshots.findUnsentSnapshots(projectKey);
      const byWriter = snapshots.filter(
        snapshot => !AutoSnapshotService.isMadeByApp(snapshot)
      );
      if (byWriter.length > 0) return false;

      const notesEdits = this.activation
        .copies()
        .some(copy => copy.projectKey === projectKey && copy.notesEdits);
      if (notesEdits) return true;
      const unsent = await this.projectUpload.findUnsentDocuments(projectKey);
      return unsent.length === 0;
    } catch (error) {
      this.logger.warn('LeftCopies', `Could not read ${projectKey}`, error);
      return false;
    }
  }

  /**
   * Make a project of the user's own from a copy that was set aside: under its
   * old name and address if they are free. Resolves once the copy belongs to
   * it; its content is sent after that. Rejects when the server can't be
   * reached or refuses the project, and leaves the copy where it is. If the
   * copy couldn't be brought there, the next try goes on with the same project.
   */
  async keep(copy: AsideCopy): Promise<Project> {
    // First, since it can fail, and then no project was created for nothing
    if (!this.isCloud()) {
      await this.localSnapshots.markAllUnsent(copy.projectKey);
    }
    const begun = this.findCreated(copy);
    const project = begun ?? (await this.createProject(copy.aside));
    try {
      if (this.isCloud()) {
        await this.projectCopies.bringBack(copy, project);
        void this.cloudSync.syncProject(addressKey(project));
      } else {
        await this.bringToServer(copy, project);
      }
    } catch (error) {
      const isForNothing = !begun && error instanceof CopyGoneError;
      if (isForNothing) await this.discard(project);
      throw error;
    }
    return project;
  }

  /** Remove a project again that was just created, and has nothing in it. */
  private async discard({ username, slug }: Project): Promise<void> {
    try {
      await this.projects.deleteProject(username, slug);
    } catch (error) {
      this.logger.warn('LeftCopies', `Left ${slug} empty`, error);
    }
  }

  /** The project that an earlier try created, if the copy is on its way there */
  private findCreated({ projectKey }: AsideCopy): Project | undefined {
    const begun = this.activation
      .copies()
      .find(copy => copy.isArriving && copy.movedFrom === projectKey);
    return this.projects
      .projects()
      .find(project => addressKey(project) === begun?.projectKey);
  }

  private async bringToServer(
    copy: AsideCopy,
    project: Project
  ): Promise<void> {
    const [cached] = await this.projectCopies.cachedProjects(copy.projectKey);
    await this.projectCopies.bringBack(copy, project);
    const cover = cached?.coverImage?.replace(/\.[^.]+$/, '');
    if (cover) {
      await this.projectSync.markPendingUpload(addressKey(project), cover);
    }
    void this.projectUpload.send(addressKey(project));
  }

  private async createProject(aside: SetAside): Promise<Project> {
    const { username } = this.userService.currentUser();
    // The one that has its address by now may not be listed yet
    const isOlder =
      aside.reason === 'replaced' ||
      this.projects.projects().some(({ title }) => title === aside.title);
    const title = isOlder
      ? this.transloco.translate('home.leftCopies.olderTitle', {
          title: aside.title,
        })
      : aside.title;
    // With a server not through UnifiedProjectService, which goes on without
    // an answer
    const creator = this.isCloud() ? this.projects : this.projectService;

    const slugs = addressesLike(addressOf(aside.projectKey).slug);
    // Sequential: the next address is only tried when one is taken.
    const project = await firstResultSequential(slugs, async slug => {
      // What is there would be mixed with the copy
      if (await this.localProjectData.hasContent(username, slug)) return;
      try {
        return await creator.createProject({
          title,
          slug,
          description: aside.description,
        });
      } catch (error) {
        if (isSlugTaken(error)) return;
        throw error;
      }
    });
    if (!project) throw new Error(`No free address for ${aside.projectKey}`);
    return project;
  }

  private isCloud(): boolean {
    return this.setupService.getMode() === 'cloud';
  }

  private ask<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request.pipe(timeout(SERVER_TIMEOUT_MS)));
  }
}

/** An older deletion was of an earlier project at the address. */
function wasDeleted(
  project: Project | undefined,
  deletedAt: string | undefined
): boolean {
  if (!project || !deletedAt) return false;
  return Date.parse(deletedAt) > Date.parse(project.createdDate);
}
