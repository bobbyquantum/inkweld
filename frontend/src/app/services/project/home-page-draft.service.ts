import { computed, inject, Injectable, signal } from '@angular/core';
import { changesOnTop } from '@inkweld/project-library';
import {
  defaultHomeBlocks,
  type HomeBlock,
  type HomePage,
  isDefaultHomePage,
  parseHomePage,
} from '@models/home-page';
import { compareKeys, stableStringify } from '@utils/schema-hash';

import { ProjectStateService } from './project-state.service';

interface HomePageDraft {
  /** The page the draft started from, to tell what was changed in it. */
  base: HomePage;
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
    const base = this.storedPage();
    this.setDraft({ base, blocks: base.blocks });
  }

  update(change: (blocks: HomeBlock[]) => HomeBlock[]): void {
    const draft = this.draft();
    if (draft) this.setDraft({ ...draft, blocks: change(draft.blocks) });
  }

  cancel(): void {
    this.setDraft(null);
  }

  /** Whether something changed here was changed by someone else meanwhile. */
  replacesOthers(): boolean {
    const draft = this.draft();
    if (!draft) return false;
    const { base, blocks } = draft;
    const mine = { blocks };
    const theirs = this.storedPage();
    // It only matters which change counts if they are about the same thing.
    return (
      contentOf(changesOnTop(base, mine, theirs)) !==
      contentOf(changesOnTop(base, theirs, mine))
    );
  }

  /**
   * Store what was changed in the draft, and stop editing. What others changed
   * since the draft was started stays. An empty page is not saved.
   */
  save(): void {
    const draft = this.draft();
    if (!draft || !this.projectState.canWrite()) return;
    const { base, blocks } = draft;
    const page = parseHomePage(
      changesOnTop(base, { blocks }, this.storedPage())
    );
    if (!page) return;
    this.projectState.setHomePage(
      isDefaultHomePage(page.blocks) ? undefined : page
    );
    this.setDraft(null);
  }

  private storedPage(): HomePage {
    return this.projectState.homePage() ?? { blocks: defaultHomeBlocks() };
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

/** What a page shows, whatever the sequence is, to compare two of them. */
function contentOf({ blocks }: HomePage): string {
  const contents = blocks.map(block => {
    if (block.type !== 'links') return stableStringify(block);
    const elementIds = [...block.elementIds];
    elementIds.sort(compareKeys);
    return stableStringify({ ...block, elementIds });
  });
  contents.sort(compareKeys);
  return contents.join('\n');
}
