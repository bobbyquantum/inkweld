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
  /** Drafts by project, so editing one project's page leaves another's be. */
  private readonly drafts = signal<ReadonlyMap<string, HomePageDraft>>(
    new Map()
  );

  private readonly projectKey = computed(() => {
    const project = this.projectState.project();
    return project ? `${project.username}/${project.slug}` : null;
  });

  /** The open project's draft. */
  private readonly draft = computed(() => {
    const projectKey = this.projectKey();
    return projectKey ? (this.drafts().get(projectKey) ?? null) : null;
  });

  /** Blocks of the open project's draft, or null when it isn't being edited. */
  readonly blocks = computed(() =>
    this.projectState.canWrite() ? (this.draft()?.blocks ?? null) : null
  );

  /** Start editing the open project's page, or carry on with its draft. */
  start(): void {
    if (!this.projectState.canWrite() || this.blocks()) return;
    const page = this.projectState.homePage();
    this.setDraft({
      base: snapshot(page),
      blocks: page?.blocks ?? defaultHomeBlocks(),
    });
  }

  update(change: (blocks: HomeBlock[]) => HomeBlock[]): void {
    const draft = this.draft();
    if (draft) this.setDraft({ ...draft, blocks: change(draft.blocks) });
  }

  cancel(): void {
    this.setDraft(null);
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
    this.setDraft(null);
  }

  /** Replace or drop the open project's draft. */
  private setDraft(draft: HomePageDraft | null): void {
    const projectKey = this.projectKey();
    if (!projectKey) return;
    this.drafts.update(drafts => {
      const next = new Map(drafts);
      if (draft) next.set(projectKey, draft);
      else next.delete(projectKey);
      return next;
    });
  }
}

function snapshot(page: HomePage | undefined): string {
  return stableStringify(page ?? null);
}
