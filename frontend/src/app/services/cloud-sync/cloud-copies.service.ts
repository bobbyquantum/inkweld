import { inject, Injectable } from '@angular/core';
import { firstResultSequential } from '@inkweld/async';
import { type Element, type Project } from '@inkweld/index';
import { elementsIncludingTrash } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import {
  addressesLike,
  addressKey,
  asideKey,
  type SetAside,
} from '@services/local/copy-plan';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { LocalProjectService } from '@services/local/local-project.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import {
  LocalSnapshotService,
  snapshotUuid,
} from '@services/local/local-snapshot.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import type * as Y from 'yjs';

import {
  elementsPath,
  projectKeyOf,
  savedFilesPath,
} from './cloud-sync-layout';
import { CloudSyncStateService } from './cloud-sync-state.service';
import { elementDocument } from './element-document';
import { NoFreeAddressError } from './project-origin';
import { type AcquiredDoc, YDocAccessService } from './ydoc-access.service';

/** How long to wait for a browser that doesn't store what was just written. */
const STORING_LIMIT_MS = 5_000;

/**
 * Decides what becomes of the copy of a project on this device when the cloud
 * doesn't have that project any more: it was deleted on another device, or
 * another one is at its address by now.
 */
@Injectable({ providedIn: 'root' })
export class CloudCopiesService {
  private readonly docs = inject(YDocAccessService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly localProjects = inject(LocalProjectService);
  private readonly logger = inject(LoggerService);
  private readonly media = inject(LocalStorageService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly snapshots = inject(LocalSnapshotService);
  private readonly state = inject(CloudSyncStateService);

  /**
   * The project was deleted on another device, so its copy goes from this one
   * too. If it holds something that never got into the cloud it's set aside, for
   * the writer to decide.
   */
  async leave(project: Project): Promise<void> {
    if (await this.isAllSaved(project)) {
      await this.projectCopies.removeListed(project, {
        aside: this.asideOf(project, 'deleted'),
        mayGo: async () =>
          (await this.isAllStored()) && (await this.isAllSaved(project)),
      });
    } else {
      await this.setAside(project, 'deleted');
    }
  }

  /**
   * Another project has the address. If this one has been synced before, it was
   * deleted since, and its copy is set aside. One that was made on this device
   * and never synced goes on at a free address, which this resolves to.
   *
   * @param taken - The addresses in the project list of the cloud
   */
  async makeWay(
    project: Project,
    taken: ReadonlySet<string>
  ): Promise<string | null> {
    const { username, slug } = project;
    if (await this.state.get(elementsPath(username, slug))) {
      await this.setAside(project, 'replaced');
      return null;
    }
    const free = await this.findFreeAddress(project, taken);
    await this.projectCopies.moveListed(project, free);
    return free;
  }

  private setAside(
    project: Project,
    reason: SetAside['reason']
  ): Promise<void> {
    return this.projectCopies.moveListed(
      project,
      asideKey(addressKey(project), project.id),
      this.asideOf(project, reason)
    );
  }

  private asideOf(project: Project, reason: SetAside['reason']): SetAside {
    const { title, description } = project;
    return { projectKey: addressKey(project), title, description, reason };
  }

  /** Whether the browser has what was written until the page was closed. */
  private async isAllStored(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), STORING_LIMIT_MS);
    });
    const stored = this.documentStorage.storeAll().then(() => true);
    const isStored = await Promise.race([stored, limit]);
    clearTimeout(timer);
    return isStored;
  }

  private async findFreeAddress(
    { username, slug }: Project,
    taken: ReadonlySet<string>
  ): Promise<string> {
    // Sequential: each is only looked at when the one before is taken.
    const free = await firstResultSequential(
      addressesLike(slug),
      async other => {
        const key = projectKeyOf(username, other);
        const isTaken =
          taken.has(key) ||
          !!this.localProjects.getProject(username, other) ||
          (await this.localProjectData.hasContent(username, other));
        return isTaken ? undefined : key;
      }
    );
    if (!free) throw new NoFreeAddressError(projectKeyOf(username, slug));
    return free;
  }

  /**
   * Whether the cloud is known to have had everything that this device has of a
   * project. Asked when its files there are gone, so it goes by what the last
   * syncs noted.
   */
  private async isAllSaved({ username, slug }: Project): Promise<boolean> {
    try {
      return (
        (await this.areFilesSaved(username, slug)) &&
        (await this.areTextsSaved(username, slug))
      );
    } catch (error) {
      this.logger.warn('CloudCopies', `Could not read ${slug}`, error);
      return false;
    }
  }

  private async areFilesSaved(
    username: string,
    slug: string
  ): Promise<boolean> {
    const projectKey = projectKeyOf(username, slug);
    const record = await this.state.get(savedFilesPath(username, slug));
    const saved = new Set(record?.savedIds);
    const files = await this.media.listMedia(projectKey);
    if (files.some(({ mediaId }) => !saved.has(mediaId))) return false;

    const versions = await this.snapshots.listIdsForProject(projectKey);
    // Sequential: each holds a whole text. Usually there are none left.
    const missing = await firstResultSequential(
      versions.filter(id => !saved.has(snapshotUuid(id))),
      async id => {
        const version = await this.snapshots.getSnapshotById(id);
        // The app makes one whenever a chapter is left
        const isByWriter = version && !AutoSnapshotService.isMadeByApp(version);
        return isByWriter ? id : undefined;
      }
    );
    return !missing;
  }

  private async areTextsSaved(
    username: string,
    slug: string
  ): Promise<boolean> {
    let elements: Element[] = [];
    const isTreeSaved = await this.isSaved(
      elementsPath(username, slug),
      await this.docs.acquireElements(username, slug),
      doc => {
        elements = elementsIncludingTrash(doc);
      }
    );
    if (!isTreeSaved) return false;
    // Sequential: they are read from the browser one after the other.
    const missing = await firstResultSequential(elements, async element => {
      const document = elementDocument(this.docs, username, slug, element);
      if (!document || !(await document.exists())) return undefined;
      const { path, acquire } = document;
      return (await this.isSaved(path, await acquire())) ? undefined : path;
    });
    return !missing;
  }

  /** Whether the file in the cloud had all of a document when last seen */
  private async isSaved(
    path: string,
    { doc, release }: AcquiredDoc,
    look?: (doc: Y.Doc) => void
  ): Promise<boolean> {
    try {
      look?.(doc);
      const record = await this.state.get(path);
      return (
        doc.store.clients.size === 0 ||
        record?.snapshotDigest === yjsStateDigest(doc)
      );
    } finally {
      await release();
    }
  }
}
