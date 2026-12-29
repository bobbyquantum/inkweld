import { inject, Injectable } from '@angular/core';
import { firstResultSequential } from '@inkweld/async';
import { TranslocoService } from '@jsverse/transloco';
import { SetupService } from '@services/core/setup.service';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { mediaIdFromReference } from '@utils/media-reference';

import { imageForReaders } from './publish-image';

/** Finds the cover of the open project's book, in the same way for each format. */
@Injectable({ providedIn: 'root' })
export class BookCoverService {
  private readonly projectState = inject(ProjectStateService);
  private readonly coverSource = inject(CoverSourceService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly setup = inject(SetupService);
  private readonly transloco = inject(TranslocoService);

  /**
   * A live cover drawn afresh, or the image `chosen` in the plan, or the stored
   * cover of the project, or null when it has none. Adds to `warnings` if the
   * writer would miss something.
   */
  async load(warnings: string[], chosen?: string): Promise<Blob | null> {
    const project = this.projectState.project();
    if (!project) return null;

    const drawn = await this.coverSource.freshCoverBlob();
    if (drawn) return drawn;
    const isLive = !!this.coverSource.source();
    const failed = isLive && !!this.coverSource.lastError();

    // The stored picture of a live cover stands in for it before any other. An
    // empty id says that the cover was removed, which the record may not know.
    const sharedId = this.projectState.coverMediaId();
    const own = sharedId === '' ? [] : [sharedId, project.coverImage];
    const names = (isLive ? [...own, chosen] : [chosen, ...own]).filter(
      (name): name is string => !!name
    );
    const projectKey = `${project.username}/${project.slug}`;
    const stored = await firstResultSequential(names, name =>
      this.find(projectKey, name)
    );

    if (stored && failed) {
      warnings.push(this.transloco.translate('publish.complete.olderCover'));
    } else if (!stored && (failed || names.length > 0)) {
      warnings.push(this.transloco.translate('publish.complete.missingCover'));
    }
    return stored ? await imageForReaders(stored) : null;
  }

  /** An image of the project from this device, or else from the server. */
  private async find(
    projectKey: string,
    name: string
  ): Promise<Blob | undefined> {
    const id = mediaIdFromReference(name);
    const blob = await this.localStorage.getMedia(projectKey, id);
    if (blob) return blob;
    if (isLocalOrCloudMode(this.setup.getMode())) return undefined;
    if (!(await this.mediaSync.fetchMissingMediaById(projectKey, id))) {
      return undefined;
    }
    return (await this.localStorage.getMedia(projectKey, id)) ?? undefined;
  }
}
