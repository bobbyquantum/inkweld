import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';

import { projectFolder, projectKeyOf } from '../cloud-sync/cloud-sync-layout';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { ProjectService } from '../project/project.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { LocalSnapshotService } from './local-snapshot.service';
import { LocalStorageService } from './local-storage.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

type Step = () => Promise<unknown>;

/**
 * Clears projects from this device. What a project stores here is found by its
 * address alone (`username/slug`), so whatever is left of one gets into the
 * next project at that address.
 *
 * Nothing here rejects: a step that fails is logged, and the rest still runs.
 */
@Injectable({
  providedIn: 'root',
})
export class LocalProjectDataService {
  private readonly activation = inject(ProjectActivationService);
  private readonly cloudSyncState = inject(CloudSyncStateService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly logger = inject(LoggerService);
  private readonly projectService = inject(ProjectService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly worldbuilding = inject(WorldbuildingService);

  /** Deleted projects that are being removed: a new one has to wait. */
  private readonly removals = new Map<string, Promise<void>>();

  /**
   * Take the content of a project off this device: its tree, chapters and
   * entries, its files and versions, and the notes about what was synced.
   *
   * What only this device knows about the project stays, such as the list of
   * its published files, since the project can be downloaded again.
   */
  async removeContent(username: string, slug: string): Promise<void> {
    await this.run(
      projectKeyOf(username, slug),
      this.contentSteps(username, slug)
    );
  }

  /**
   * Close what this window has open of a project. A page that was left keeps
   * some of it for the next time.
   */
  async close(username: string, slug: string): Promise<void> {
    await this.run(
      projectKeyOf(username, slug),
      this.closingSteps(username, slug)
    );
  }

  /** Remove everything that this device has of a project that was deleted. */
  removeDeleted(username: string, slug: string): Promise<void> {
    const projectKey = projectKeyOf(username, slug);
    const removal = this.removeEverything(username, slug).finally(() => {
      if (this.removals.get(projectKey) === removal) {
        this.removals.delete(projectKey);
      }
    });
    this.removals.set(projectKey, removal);
    return removal;
  }

  /**
   * Clear the address of a project that was just moved there, or created there
   * without a server, before anything is stored in it. Earlier versions left
   * the content of a project behind when it was deleted in its settings.
   */
  async clearForNewProject(username: string, slug: string): Promise<void> {
    if (!(await this.isLeftBehind(username, slug))) return;
    await this.removeDeleted(username, slug);
    if (this.setupService.getMode() === 'server') {
      await this.projectService.forgetCachedProject(username, slug);
    }
  }

  /**
   * Whether what this device has at a free address is left of a project that
   * was deleted. One that got lost in another way may have its only copy here,
   * so it takes proof.
   *
   * Ask before a project is created on the server, which replaces the proof,
   * and clear the address after that, when it has turned out to be free.
   */
  async isLeftBehind(username: string, slug: string): Promise<boolean> {
    const projectKey = projectKeyOf(username, slug);
    await this.removals.get(projectKey);
    try {
      return this.setupService.getMode() === 'server'
        ? !(await this.projectService.keepsProjectAt(username, slug))
        : await this.projectSync.hasTombstone(projectKey);
    } catch (error) {
      this.warn(projectKey, error);
      return false;
    }
  }

  /**
   * Whether this device stores anything of a project at an address. Says yes
   * when that can't be found out.
   */
  async hasContent(username: string, slug: string): Promise<boolean> {
    const configId = this.storageContext.getActiveConfig()?.id;
    if (!configId) return false;
    try {
      return await this.storageContext.hasProjectInContext(
        configId,
        username,
        slug
      );
    } catch (error) {
      this.warn(projectKeyOf(username, slug), error);
      return true;
    }
  }

  private async removeEverything(
    username: string,
    slug: string
  ): Promise<void> {
    const projectKey = projectKeyOf(username, slug);
    const isRemoved = await this.run(projectKey, [
      () => this.activation.deactivate(projectKey),
      ...this.contentSteps(username, slug),
      ...this.inProfile(id => [
        () => this.storageContext.forgetProjectInContext(id, username, slug),
      ]),
    ]);
    // Cloud Sync still needs the record of the deletion for the files in the
    // cloud, and removes it itself (CloudSyncEngineService). Elsewhere it only
    // says that what is left here may go.
    if (isRemoved && this.setupService.getMode() !== 'cloud') {
      await this.run(projectKey, [
        () => this.projectSync.removeTombstone(projectKey),
      ]);
    }
  }

  private closingSteps(username: string, slug: string): Step[] {
    return [
      () => this.localElements.closeConnection(username, slug),
      () => this.worldbuilding.closeProject(username, slug),
    ];
  }

  private contentSteps(username: string, slug: string): Step[] {
    const projectKey = projectKeyOf(username, slug);
    const steps: Step[] = [
      // An open document would block the deletion of its database, and show
      // text that isn't stored any more.
      ...this.closingSteps(username, slug),
      ...this.inProfile(id => [
        () => this.storageContext.deleteProjectDatabases(id, username, slug),
      ]),
      () => this.localStorage.deleteProjectMedia(projectKey),
      () => this.localSnapshots.deleteAllForProject(projectKey),
      () => this.projectSync.deleteSyncState(projectKey),
    ];
    if (this.setupService.getMode() === 'cloud') {
      // Without this, downloading the project again would find records saying
      // that every file is current, pull nothing, and open an empty project.
      const folder = `${projectFolder(username, slug)}/`;
      steps.push(() => this.cloudSyncState.deleteByPrefix(folder));
    }
    return steps;
  }

  /** Steps in the profile that is active now, which may change meanwhile. */
  private inProfile(steps: (configId: string) => Step[]): Step[] {
    const configId = this.storageContext.getActiveConfig()?.id;
    return configId ? steps(configId) : [];
  }

  /**
   * Returns whether every step worked. Stops when another profile becomes
   * active, which may have a project at the same address.
   */
  private async run(projectKey: string, steps: Step[]): Promise<boolean> {
    const profileId = this.storageContext.getActiveConfig()?.id;
    let hasFailed = false;
    // Sequential: documents are closed before their databases are deleted.
    await forEachSequential(steps, async step => {
      if (this.storageContext.getActiveConfig()?.id !== profileId) {
        hasFailed = true;
        return;
      }
      try {
        await step();
      } catch (error) {
        hasFailed = true;
        this.warn(projectKey, error);
      }
    });
    return !hasFailed;
  }

  private warn(projectKey: string, error: unknown): void {
    this.logger.warn(
      'LocalProjectData',
      `Could not check or clear everything of ${projectKey}`,
      error
    );
  }
}
