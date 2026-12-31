import { inject, Injectable } from '@angular/core';
import { mapSequential } from '@inkweld/async';
import { type Project } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { CloudSyncAttemptsService } from '@services/cloud-sync/cloud-sync-attempts.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import {
  isUnsent,
  nameFailures,
} from '@services/cloud-sync/cloud-sync-failures';
import { projectJsonPath } from '@services/cloud-sync/cloud-sync-layout';
import { CloudSyncStateService } from '@services/cloud-sync/cloud-sync-state.service';
import { LoggerService } from '@services/core/logger.service';
import { type ProfileInfo } from '@services/core/profile-manager.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { addressKey, isAside } from '@services/local/copy-plan';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { PublishedFilesService } from '@services/publish/published-files.service';

import { type ConfirmationDialogData } from '../../dialogs/confirmation-dialog/confirmation-dialog.component';
import {
  type ProjectUploadResult,
  ProjectUploadService,
  type UploadScope,
} from './project-upload.service';

/** What has to be typed before something that exists only here is deleted. */
const TYPED_ANSWER = 'DELETE';

interface StoredProject {
  projectKey: string;
  title: string;
}

type SentProject = StoredProject & ProjectUploadResult;

/** What changes in the question, if anything. */
type QuestionChanges = Partial<ConfirmationDialogData>;

/**
 * The `check` of each question about deleting what this device holds. It
 * sends everything to the server or the cloud storage first. If all of it is
 * there, the question stays as it is; otherwise it names what may exist only
 * here and wants a typed answer. It never keeps anybody from deleting: the
 * server may be gone for good.
 */
@Injectable({ providedIn: 'root' })
export class LocalCopyCheckService {
  private readonly setupService = inject(SetupService);
  private readonly storageContext = inject(StorageContextService);
  private readonly projects = inject(UnifiedProjectService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly activation = inject(ProjectActivationService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly projectUpload = inject(ProjectUploadService);
  private readonly publishedFiles = inject(PublishedFilesService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private readonly cloudSyncAttempts = inject(CloudSyncAttemptsService);
  private readonly cloudSyncState = inject(CloudSyncStateService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  /**
   * Before the copy of a project is deleted, or only its `documents`. Never
   * rejects.
   */
  async checkProject(
    { username, slug, title }: Pick<Project, 'username' | 'slug' | 'title'>,
    onProgress: (step: string) => void,
    scope?: UploadScope
  ): Promise<QuestionChanges> {
    const project = { projectKey: `${username}/${slug}`, title };
    return this.questionAbout(await this.sendAll([project], onProgress, scope));
  }

  /** Before everything a profile stores here is deleted. Never rejects. */
  async checkProfile(
    profile: ProfileInfo,
    onProgress: (step: string) => void
  ): Promise<QuestionChanges> {
    // Whatever sends projects does it for the profile in use.
    if (!profile.isActive) return this.typedAnswer('otherProfile');
    try {
      const projects = await this.findStoredProjects(profile.config.id);
      return this.questionAbout(await this.sendAll(projects, onProgress));
    } catch (error) {
      this.logger.warn('LocalCopyCheck', 'Could not list the projects', error);
      const unknown = { projectKey: '', title: profile.name };
      return this.questionAbout([{ ...unknown, reached: false, missing: [] }]);
    }
  }

  private questionAbout(projects: SentProject[]): QuestionChanges {
    const unsafe = projects.filter(p => !p.reached || p.missing.length > 0);
    if (unsafe.length === 0) return {};

    let message = 'onlyHere';
    if (unsafe.some(({ reached }) => !reached)) {
      const isCloud = this.setupService.getMode() === 'cloud';
      message = isCloud ? 'cloudNotSaved' : 'serverNotReached';
    }
    return {
      ...this.typedAnswer(message),
      details: unsafe.map(p => this.projectUpload.describe(p.title, p.missing)),
    };
  }

  private typedAnswer(message: string): QuestionChanges {
    return {
      message: this.transloco.translate(`dialogs.localCopy.${message}`),
      requireConfirmationText: TYPED_ANSWER,
    };
  }

  private async sendAll(
    projects: StoredProject[],
    onProgress: (step: string) => void,
    scope?: UploadScope
  ): Promise<SentProject[]> {
    // There is no project that those could be sent to
    const aside = projects.filter(({ projectKey }) => isAside(projectKey));
    const others = projects.filter(project => !aside.includes(project));
    const sent = await this.send(others, onProgress, scope);
    return [...sent, ...this.onlyHere(aside)];
  }

  private send(
    projects: StoredProject[],
    onProgress: (step: string) => void,
    scope?: UploadScope
  ): Promise<SentProject[]> {
    switch (this.setupService.getMode()) {
      case 'server':
        return this.sendToServer(projects, onProgress, scope);
      case 'cloud':
        return this.saveToCloud(projects, onProgress);
      default:
        // A Browser profile: there is nowhere to send them.
        return Promise.resolve(this.onlyHere(projects));
    }
  }

  private onlyHere(projects: StoredProject[]): SentProject[] {
    const missing = [
      this.transloco.translate('dialogs.projectUpload.wholeProject'),
    ];
    return projects.map(project => ({ ...project, reached: true, missing }));
  }

  private async sendToServer(
    projects: StoredProject[],
    onProgress: (step: string) => void,
    scope?: UploadScope
  ): Promise<SentProject[]> {
    const sent = await this.projectUpload.sendAll(projects, onProgress, scope);
    if (scope === 'documents') return sent;
    // Nothing sends these later: a move leaves them here, and so does an
    // upload that failed.
    return sent.map(project => {
      const count = this.publishedFiles.countDeviceOnly(project.projectKey);
      if (count === 0) return project;
      const files = this.transloco.translate(
        'dialogs.localCopy.publishedFiles',
        { count }
      );
      return { ...project, missing: [...project.missing, files] };
    });
  }

  private async saveToCloud(
    projects: StoredProject[],
    onProgress: (step: string) => void
  ): Promise<SentProject[]> {
    const step = this.transloco.translate('dialogs.localCopy.savingToCloud');
    onProgress(step);
    // The latest edits wait for a timer. Left alone, it would go off after
    // the deletion and download the project again.
    await this.cloudSync.flushDirty();
    this.cloudSyncAttempts.retryAll();
    // Sequential: the engine syncs one project at a time.
    return mapSequential(projects, async project => {
      onProgress(`${project.title}: ${step}`);
      const { isDone, failures } = await this.cloudSync.syncProject(
        project.projectKey
      );
      const missing = isDone
        ? nameFailures(this.transloco, failures.filter(isUnsent))
        : [await this.notInCloud(project)];
      return { ...project, reached: isDone, missing };
    });
  }

  private async notInCloud({ projectKey }: StoredProject): Promise<string> {
    const [username, slug] = projectKey.split('/');
    // A sync gets to this file last, so with it all else was saved before.
    const lastFile = await this.cloudSyncState
      .get(projectJsonPath(username, slug))
      .catch(() => null);
    return this.transloco.translate(
      lastFile
        ? 'dialogs.localCopy.latestChanges'
        : 'dialogs.projectUpload.wholeProject'
    );
  }

  /**
   * Every project of the active profile that this device may hold something
   * of: those marked as downloaded, those with something that waits to be sent,
   * and those with a tree here, which older versions didn't mark.
   */
  private async findStoredProjects(configId: string): Promise<StoredProject[]> {
    await this.activation.initialize();
    // One that got a new address would look as if the server had lost it
    await this.projectCopies.checkAll();
    const copies = this.activation.copies();

    const prefix = this.storageContext.getPrefixForConfig(configId);
    const databases =
      await this.storageContext.listDatabasesForContext(configId);
    const trees = databases
      .map(name => name.slice(prefix.length).split(':'))
      .filter(parts => parts.length === 3 && parts[2] === 'elements');
    const waiting = await this.projectSync.getProjectsWithPendingCreations();
    const changed = await this.projectSync.getProjectsWithPendingChanges();

    const keys = new Set([
      ...copies.map(({ projectKey }) => projectKey),
      ...waiting.map(({ projectKey }) => projectKey),
      ...changed,
      ...trees.map(([username, slug]) => `${username}/${slug}`),
    ]);
    const aside = this.projectCopies.asideCopies();
    const titles = new Map([
      ...this.projects.projects().map(p => [addressKey(p), p.title] as const),
      ...aside.map(copy => [copy.projectKey, copy.aside.title] as const),
    ]);
    return Array.from(keys, projectKey => ({
      projectKey,
      title: titles.get(projectKey) ?? projectKey,
    }));
  }
}
