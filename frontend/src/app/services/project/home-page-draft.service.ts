import { computed, inject, Injectable, signal } from '@angular/core';
import {
  defaultHomeBlocks,
  type HomeBlock,
  type HomePage,
  isDefaultHomePage,
  parseHomePage,
} from '@models/home-page';
import { stableStringify } from '@utils/schema-hash';

import { ProjectStateService } from './project-state.service';

interface HomePageDraft {
  projectKey: string;
  /** The stored page the draft started from, to notice someone else's save. */
  base: string;
  blocks: HomeBlock[];
}

/**
 * The home page being edited. Kept here rather than in the Home tab, which is
 * destroyed when another tab opens, so looking something up mid-edit doesn't
 * lose the changes. It lasts until it is saved or cancelled, or the app
 * reloads.
 */
@Injectable({ providedIn: 'root' })
export class HomePageDraftService {
  private readonly projectState = inject(ProjectStateService);
  private readonly draft = signal<HomePageDraft | null>(null);

  private readonly projectKey = computed(() => {
    const project = this.projectState.project();
    return project ? `${project.username}/${project.slug}` : null;
  });

  /** Blocks of the open project's draft, or null when it isn't being edited. */
  readonly blocks = computed(() => {
    const draft = this.draft();
    return draft?.projectKey === this.projectKey() &&
      this.projectState.canWrite()
      ? draft.blocks
      : null;
  });

  /** Start editing the open project's page, or carry on with its draft. */
  start(): void {
    const projectKey = this.projectKey();
    if (!projectKey || !this.projectState.canWrite() || this.blocks()) return;
    const page = this.projectState.homePage();
    this.draft.set({
      projectKey,
      base: snapshot(page),
      blocks: page?.blocks ?? defaultHomeBlocks(),
    });
  }

  update(change: (blocks: HomeBlock[]) => HomeBlock[]): void {
    this.draft.update(
      draft => draft && { ...draft, blocks: change(draft.blocks) }
    );
  }

  cancel(): void {
    this.draft.set(null);
  }

  /** Whether the stored page was changed since the draft was started. */
  isOutdated(): boolean {
    const draft = this.draft();
    return !!draft && draft.base !== snapshot(this.projectState.homePage());
  }

  /** Store the draft and stop editing. An empty page is not saved. */
  save(): void {
    const page = parseHomePage({ blocks: this.blocks() });
    if (!page) return;
    this.projectState.setHomePage(
      isDefaultHomePage(page.blocks) ? undefined : page
    );
    this.draft.set(null);
  }
}

function snapshot(page: HomePage | undefined): string {
  return stableStringify(page ?? null);
}
